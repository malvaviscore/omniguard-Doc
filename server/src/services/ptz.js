import crypto from 'node:crypto';
import { db } from '../db.js';
import { newOnvif, passwordOf, withTimeout } from './video.js';
import { OnvifLite, liteCamera, isSocketCut } from './onvifLite.js';
import { normToken } from '../tokenNorm.js';

// Control PTZ ONVIF. Un cliente ONVIF por cámara (se conecta al primer uso y se reutiliza), comandos en orden por
// cámara y "hombre muerto": cada movimiento tiene una concesión corta (lease) que el cliente renueva mientras mantiene
// el botón; si no se renueva, el servidor detiene la cámara.

export const LEASE_MS = 700; // sin renovación en este tiempo = stop automático
export const RESEND_MS = 1000; // el mismo movimiento solo se reenvía a la cámara cada tanto (renueva su timeout propio)
const CAMERA_TIMEOUT = 'PT3S'; // timeout del ContinuousMove en la cámara (seguridad si el servidor se cae)
const IDLE_MS = 5 * 60 * 1000;
const SOAP_MS = 8000;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const NO_PRESETS = 'La cámara no admite posiciones guardadas ni posición de inicio.';

export class PtzError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // PTZ_NO_SOPORTADO | PTZ_ERROR
  }
}

const ctls = new Map(); // camId -> ctl

function loadRow(id) {
  const r = db
    .prepare(
      `SELECT id, protocol, host, port, onvif_port, username, password, ptz_supported, ptz_presets, ptz_profile_token, profiles
       FROM cameras WHERE id = ?`
    )
    .get(id);
  // Los tokens ONVIF pueden ser "0": siempre texto (y nunca se descartan por falsy).
  if (r) r.ptz_profile_token = normToken(r.ptz_profile_token);
  return r;
}

const tokenStr = normToken;

const fingerprint = (r, port) =>
  crypto.createHash('sha1').update(JSON.stringify([r.host, port, r.username, r.password, r.ptz_profile_token])).digest('hex');

function onvifPortOf(r) {
  return r.protocol === 'onvif' ? r.onvif_port || r.port : r.onvif_port;
}

function firstProfileToken(r) {
  try {
    return tokenStr(JSON.parse(r.profiles ?? '[]')[0]?.token);
  } catch {
    return null;
  }
}

function rangesOf(node) {
  const s = node?.supportedPTZSpaces ?? {};
  const rng = (r) => ({ min: Number(r?.min ?? -1), max: Number(r?.max ?? 1) });
  const pt = s.continuousPanTiltVelocitySpace;
  const z = s.continuousZoomVelocitySpace;
  return { x: rng(pt?.XRange), y: rng(pt?.YRange), zoom: rng(z?.XRange) };
}

/** Escala -1..1 al rango de la cámara (positivo * max, negativo * |min|). */
export function scaleToRange(v, r) {
  const x = clamp(v, -1, 1);
  const out = x >= 0 ? x * (Number.isFinite(r?.max) ? r.max : 1) : x * Math.abs(Number.isFinite(r?.min) ? r.min : -1);
  return Math.round(out * 1000) / 1000;
}

// Incluye el motivo del fault SOAP (la librería lo trae en el mensaje) y el subcódigo si existe; nunca credenciales.
const cleanMsg = (e) => {
  const sub = e?.faultSubcode ? ` [${String(e.faultSubcode)}]` : '';
  return (String(e?.message ?? e) + sub).replace(/\s+/g, ' ').slice(0, 240);
};

/** Vector de velocidad solo con los componentes en uso (la librería omite lo ausente). Ya formateado: { panTilt?, zoom? }. */
export function buildVelocity(v, ranges) {
  const out = {};
  if (v.x || v.y) out.panTilt = { x: scaleToRange(v.x, ranges.x), y: scaleToRange(v.y, ranges.y) };
  if (v.zoom) out.zoom = { x: scaleToRange(v.zoom, ranges.zoom) };
  return out;
}

async function sendMoveTo(c, token, velocity) {
  const send = (withTimeout) =>
    c.cam.ptz.continuousMove({ profileToken: token, velocity, ...(withTimeout ? { timeout: CAMERA_TIMEOUT } : {}) });
  if (c.noTimeout) return send(false);
  try {
    await send(true);
  } catch (e) {
    // Algunas cámaras rechazan el elemento Timeout: se reintenta sin él y se recuerda.
    try {
      await send(false);
    } catch {
      throw e;
    }
    c.noTimeout = true;
  }
}

/** ContinuousMove con tolerancia: sin Timeout si la cámara no lo acepta y, de fallar, prueba otros perfiles con PTZ. */
async function sendMove(c, velocity) {
  try {
    await sendMoveTo(c, c.profileToken, velocity);
    return;
  } catch (e) {
    if (c.altTried) throw e;
    c.altTried = true;
    for (const t of c.ptzProfiles ?? []) {
      if (t === c.profileToken) continue;
      try {
        await sendMoveTo(c, t, velocity);
      } catch {
        continue;
      }
      c.profileToken = t;
      try {
        db.prepare('UPDATE cameras SET ptz_profile_token = ? WHERE id = ?').run(t, c.id);
      } catch {
        /* opcional */
      }
      return;
    }
    throw e;
  }
}

/** Stop; si la cámara rechaza PanTilt/Zoom explícitos, reintenta sin ellos (detiene todo). */
async function sendStop(c, panTilt = true, zoom = true) {
  try {
    await c.cam.ptz.stop({ profileToken: c.profileToken, panTilt: !!panTilt, zoom: !!zoom });
  } catch (e) {
    try {
      await c.cam.ptz.request({ Stop: { ProfileToken: c.profileToken } });
    } catch {
      throw e;
    }
  }
}

function drop(ctl) {
  if (!ctl) return;
  if (ctls.get(ctl.id) === ctl) ctls.delete(ctl.id);
  clearTimeout(ctl.lease);
  ctl.lease = null;
  ctl.closed = true;
  Promise.resolve(ctl.cam?.close?.()).catch(() => {});
}

/** Descarta el cliente de una cámara (cambió su configuración o se eliminó). */
export function dropCamera(id) {
  drop(ctls.get(Number(id)));
}

async function connect(id) {
  const r = loadRow(id);
  if (!r || !r.ptz_supported) throw new PtzError('PTZ_NO_SOPORTADO', 'La cámara no tiene PTZ.');
  const port = onvifPortOf(r);
  if (!port) throw new PtzError('PTZ_NO_SOPORTADO', 'La cámara no tiene un puerto ONVIF para PTZ.');
  const fp = fingerprint(r, port);
  const cur = ctls.get(id);
  if (cur && !cur.closed && cur.fp === fp) return cur;
  if (cur) drop(cur);
  let password;
  try {
    password = passwordOf(r);
  } catch (e) {
    throw new PtzError('PTZ_ERROR', e.message);
  }
  const ctl = { id, fp, cam: null, profileToken: null, ranges: null, chain: Promise.resolve(), active: null, moving: false, lease: null, userId: null, lastUse: Date.now(), uses: 0, closed: false, noTimeout: false, altTried: false, ptzProfiles: [] };
  ctl.ready = (async () => {
    let cam = newOnvif({ host: r.host, port, username: r.username, password, timeout: SOAP_MS });
    ctl.cam = cam;
    try {
      await withTimeout(cam.connect(), 15000, 'conexión ONVIF');
    } catch (e) {
      // Cámaras que cortan las consultas de la librería (Yoosee): cliente mínimo con la misma interfaz.
      if (!isSocketCut(e)) throw e;
      Promise.resolve(cam.close?.()).catch(() => {});
      const lite = new OnvifLite({ host: r.host, port, username: r.username, password });
      cam = liteCamera(lite, await lite.getProfiles());
      ctl.cam = cam;
    }
    ctl.profileToken = r.ptz_profile_token ?? firstProfileToken(r) ?? tokenStr(cam.profiles?.[0]?.token);
    ctl.ptzProfiles = (cam.profiles ?? []).filter((p) => p.PTZConfiguration ?? p.ptzConfiguration).map((p) => tokenStr(p.token)).filter((t) => t != null);
    try {
      ctl.ranges = rangesOf((await withTimeout(cam.ptz.getNodes(), 6000, 'PTZ GetNodes'))?.[0]);
    } catch {
      ctl.ranges = rangesOf(null);
    }
  })();
  ctls.set(id, ctl);
  ctl.ready.catch(() => drop(ctl));
  return ctl;
}

async function ensure(id) {
  const ctl = await connect(id);
  try {
    await ctl.ready;
  } catch (e) {
    throw e instanceof PtzError ? e : new PtzError('PTZ_ERROR', `No se pudo conectar con la cámara: ${cleanMsg(e)}`);
  }
  ctl.lastUse = Date.now();
  return ctl;
}

/** Ejecuta `task(ctl)` en orden con los demás comandos de la cámara. Si falla con un cliente ya usado, reconecta y reintenta una vez. */
async function exec(id, task) {
  for (let attempt = 0; ; attempt++) {
    const ctl = await ensure(id);
    const reused = ctl.uses++ > 0;
    const run = ctl.chain.then(() => (ctl.closed ? Promise.reject(new Error('sesión cerrada')) : withTimeout(task(ctl), SOAP_MS * 3, 'PTZ')));
    ctl.chain = run.catch(() => {});
    try {
      return await run;
    } catch (e) {
      if (e instanceof PtzError) throw e; // la cámara respondió: no hay que reconectar
      drop(ctl);
      if (attempt === 0 && reused) continue;
      throw e instanceof PtzError ? e : new PtzError('PTZ_ERROR', `La cámara rechazó el comando PTZ: ${cleanMsg(e)}`);
    }
  }
}

function armLease(ctl) {
  clearTimeout(ctl.lease);
  ctl.lease = setTimeout(() => {
    ctl.lease = null;
    if (ctl.closed || !ctl.moving) return;
    ctl.moving = false;
    ctl.active = null;
    ctl.chain = ctl.chain.then(() => sendStop(ctl)).catch(() => {});
  }, LEASE_MS);
  ctl.lease.unref?.();
}

/**
 * Movimiento continuo. x (pan), y (tilt) y zoom en -1..1; speed 0..1 (por defecto 1) los multiplica.
 * Cada llamada renueva la concesión; sin renovación en LEASE_MS la cámara se detiene sola.
 */
export async function continuousMove(id, { x = 0, y = 0, zoom = 0, speed = 1 } = {}, userId = null) {
  const sp = clamp(Number.isFinite(Number(speed)) ? Number(speed) : 1, 0.05, 1);
  const v = { x: clamp(Number(x) || 0, -1, 1) * sp, y: clamp(Number(y) || 0, -1, 1) * sp, zoom: clamp(Number(zoom) || 0, -1, 1) * sp };
  if (!v.x && !v.y && !v.zoom) return stop(id, {}, userId);
  const key = `${v.x.toFixed(3)}|${v.y.toFixed(3)}|${v.zoom.toFixed(3)}`;
  const ctl = await ensure(id);
  ctl.userId = userId;
  ctl.moving = true;
  armLease(ctl);
  if (ctl.active?.key === key && Date.now() - ctl.active.sentAt < RESEND_MS) return { ok: true, sent: false };
  const res = await exec(id, async (c) => {
    await sendMove(c, buildVelocity(v, c.ranges));
    c.active = { key, sentAt: Date.now() };
    return { ok: true, sent: true };
  });
  return res;
}

export async function stop(id, { panTilt = true, zoom = true } = {}, userId = null) {
  const ctl = ctls.get(id);
  if (ctl) {
    clearTimeout(ctl.lease);
    ctl.lease = null;
    ctl.moving = false;
    ctl.active = null;
    ctl.userId = userId ?? ctl.userId;
  }
  return exec(id, async (c) => {
    c.active = null;
    await sendStop(c, panTilt, zoom);
    return { ok: true };
  });
}

const isUnsupported = (e) => isSocketCut(e) || /ActionNotSupported|NotSupported|not implemented/i.test(cleanMsg(e));

/**
 * La cámara cortó o rechazó una función de posiciones. Si sigue respondiendo otra consulta, no la admite; si además
 * tampoco entrega la lista, se recuerda (ptz_presets = 0). Un fallo de red devuelve el error original.
 */
async function unsupported(c, err, isList) {
  try {
    await withTimeout(c.cam.device.getDeviceInformation(), 6000, 'información');
  } catch {
    return err;
  }
  if (!isList) {
    try {
      await withTimeout(c.cam.ptz.getPresets({ profileToken: c.profileToken }), 6000, 'PTZ GetPresets');
      return new PtzError('PTZ_NO_SOPORTADO', 'La cámara no admite esta función.');
    } catch (e) {
      if (!isUnsupported(e)) return err;
    }
  }
  db.prepare('UPDATE cameras SET ptz_presets = 0 WHERE id = ?').run(c.id);
  return Object.assign(new PtzError('PTZ_NO_SOPORTADO', NO_PRESETS), { presetsLearned: c.id });
}

/** Comando de posiciones/inicio. */
async function presetExec(id, task, isList = false) {
  if (loadRow(id)?.ptz_presets === 0) throw new PtzError('PTZ_NO_SOPORTADO', NO_PRESETS);
  return exec(id, async (c) => {
    try {
      return await task(c);
    } catch (e) {
      if (!isUnsupported(e)) throw e;
      throw await unsupported(c, e, isList);
    }
  });
}

export async function getPresets(id) {
  const list = await presetExec(id, (c) => c.cam.ptz.getPresets({ profileToken: c.profileToken }), true);
  return (list ?? []).map((p) => ({ token: String(p.token), name: String(p.name ?? p.token) }));
}

export async function gotoPreset(id, token, speed = null) {
  return presetExec(id, async (c) => {
    const s = speed == null ? undefined : clamp(Number(speed) || 1, 0.05, 1);
    await c.cam.ptz.gotoPreset({ profileToken: c.profileToken, presetToken: String(token), ...(s ? { speed: { x: s, y: s, zoom: s } } : {}) });
    c.active = null;
    return { ok: true };
  });
}

/** Lleva la cámara a su posición de inicio (ONVIF GotoHomePosition). */
export async function gotoHome(id) {
  return presetExec(id, async (c) => {
    await c.cam.ptz.gotoHomePosition({ profileToken: c.profileToken });
    c.active = null;
    return { ok: true };
  });
}

export async function setPreset(id, name, token = null) {
  return presetExec(id, async (c) => {
    const t = await c.cam.ptz.setPreset({ profileToken: c.profileToken, presetName: String(name), ...(token ? { presetToken: String(token) } : {}) });
    return { token: String(t) };
  });
}

export async function removePreset(id, token) {
  return presetExec(id, async (c) => {
    await c.cam.ptz.removePreset({ profileToken: c.profileToken, presetToken: String(token) });
    return { ok: true };
  });
}

/** Detiene las cámaras que movía este usuario (se cerró su última conexión en tiempo real). */
export function stopControlledBy(userId) {
  for (const ctl of ctls.values()) {
    if (ctl.moving && ctl.userId === userId && !ctl.closed) {
      clearTimeout(ctl.lease);
      ctl.lease = null;
      ctl.moving = false;
      ctl.active = null;
      ctl.chain = ctl.chain.then(() => sendStop(ctl)).catch(() => {});
    }
  }
}

/** Solo para pruebas unitarias. */
export const _internals = { sendMove, sendStop, loadRow, ctls };

/** Para pruebas / apagado: detiene todo y cierra los clientes. */
export function shutdownPtz() {
  for (const ctl of [...ctls.values()]) drop(ctl);
}

const sweeper = setInterval(() => {
  const now = Date.now();
  for (const ctl of [...ctls.values()]) if (!ctl.moving && now - ctl.lastUse > IDLE_MS) drop(ctl);
}, 60_000);
sweeper.unref?.();
