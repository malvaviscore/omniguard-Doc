import { db, now, logCameraStatus } from '../db.js';
import { emitConfig } from '../realtime.js';
import { runtimePaths, confsFor, streamsOf, pathFor, subPathFor } from './mediamtx.js';
import { describeRtsp } from './rtsp.js';
import { getVideoSettings, isRecording } from './videoSettings.js';
import { passwordOf } from './video.js';
import { agentRequest } from './nvrClient.js';
import { createMacFiller } from './cameraMac.js';
import { raiseSystemAlarm, resolveSystemAlarm, hasOpenSystemAlarm, autoResolveEvent } from './alarms.js';

// Vigilancia de salud de las cámaras (1.22.1). Cada ciclo:
//  - Central, con conexión permanente (grabando o inicio rápido): estado en vivo de MediaMTX, una consulta por ciclo.
//  - Central bajo demanda: sonda RTSP directa, escalonada y en rotación (máx. 10 por minuto).
//  - De un NVR: lo que informa el agente. Con el nodo caído no se sondea ni se alarma (lo cubre «Nodo NVR sin conexión»).
// Una cámara queda sin conexión tras 2 ciclos fallidos seguidos y vuelve al primer éxito.
// Estado: se reutiliza cameras.status = 'error' (no un 'offline' nuevo) porque la interfaz y los informes ya lo muestran como
// sin conexión; last_error distingue el origen (empieza con «Vigilancia:»).

export const HEALTH_MS = Number(process.env.CAMERA_HEALTH_MS) || 60_000;
export const FAILS_TO_OFFLINE = 2;
export const MAX_PROBES_PER_MINUTE = 10;
const PROBE_PARALLEL = 3;
// Clave rechazada: no re-sondear en cada ciclo. Algunas cámaras (p. ej. Yoosee/Jortan) bloquean el acceso ante
// intentos repetidos con una clave mala; se reintenta como mucho cada 10 min por si se corrige.
const AUTH_BACKOFF_MS = 10 * 60_000;

const CAM_COLS = `c.id, c.name, c.status, c.username, c.password, c.live_uri, c.record_uri, c.profiles, c.live_profile_token,
  c.record_profile_token, c.nvr_id, c.record_mode, c.retention_days, c.rtsp_transport`;

/** Nombre comparable de un códec: H.264 = H264, HEVC = H265, MJPEG = JPEG. */
const sameCodec = (c) => {
  const n = String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return { HEVC: 'H265', MJPEG: 'JPEG' }[n] ?? n;
};

// Debe grabar y se puede exigir: una cámara en 'auto' todavía sin streams configurados no cuenta.
const expectsVideo = (c) => isRecording(c) && (c.record_mode === 'continuous' || !!(c.live_uri || c.record_uri));

const probeDirect = async (row) => {
  const uri = streamsOf(row).main?.uri;
  return describeRtsp(uri, { username: row.username || '', password: passwordOf(row) });
};

export function createCameraHealth({
  runtime = runtimePaths,
  probe = probeDirect,
  nodeCameras = (node) => agentRequest(node, 'GET', '/cameras'),
  intervalMs = HEALTH_MS,
} = {}) {
  const fails = new Map(); // id -> ciclos seguidos sin conexión
  const recFails = new Map(); // id -> ciclos seguidos sin grabar
  const authBad = new Map(); // id -> ts (Date.now) hasta el que no se vuelve a sondear tras rechazar la contraseña
  const raised = new Set(); // `${clave}:${id}` ya avisado (para no repetir el aviso en cada ciclo)
  const bytes = new Map(); // path -> bytesReceived del ciclo anterior
  const perCycle = Math.min(MAX_PROBES_PER_MINUTE, Math.max(1, Math.floor((MAX_PROBES_PER_MINUTE * intervalMs) / 60_000)));
  let cursor = 0; // id de la última cámara sondeada en la rotación
  let running = false;

  // ---------- Alarmas ----------
  const subject = (cam) => ({ source: 'camera', cameraId: cam.id });

  function raise(key, cam, detail) {
    const mark = `${key}:${cam.id}`;
    if (raised.has(mark)) return;
    if (hasOpenSystemAlarm(key, subject(cam))) return void raised.add(mark);
    const r = raiseSystemAlarm(key, { ...subject(cam), detail });
    if (r?.event) raised.add(mark); // deshabilitada: se reintenta en el ciclo siguiente
  }
  function resolve(key, cam, text) {
    raised.delete(`${key}:${cam.id}`);
    resolveSystemAlarm(key, { ...subject(cam), text });
  }

  // ---------- Resultado de cada cámara ----------
  /** La fila vigente, o null si se eliminó o cambió de NVR mientras se comprobaba. */
  const current = (cam) => {
    const row = db.prepare('SELECT id, name, status, nvr_id, record_mode, live_uri, record_uri FROM cameras WHERE id = ?').get(cam.id);
    return row && (row.nvr_id ?? null) === (cam.nvr_id ?? null) ? row : null;
  };

  function setStatus(id, status, error) {
    db.prepare('UPDATE cameras SET status = ?, last_error = ?, last_check = ? WHERE id = ?').run(status, error, now(), id);
    logCameraStatus(id, status);
    emitConfig({ module: 'video', entity: 'camera', id, action: 'updated', by: null });
  }

  function connection(cam, ok, reason) {
    const row = current(cam);
    if (!row) return;
    if (ok) {
      fails.delete(row.id);
      if (row.status !== 'online') setStatus(row.id, 'online', null);
      resolve('camera_offline', row, `La cámara «${row.name}» volvió a estar en línea`);
      return;
    }
    const n = (fails.get(row.id) ?? 0) + 1;
    fails.set(row.id, n);
    if (n < FAILS_TO_OFFLINE) return;
    if (row.status !== 'error') setStatus(row.id, 'error', `Vigilancia: ${reason}`.slice(0, 300));
    raise('camera_offline', row, `Cámara «${row.name}»: ${reason}`);
  }

  // Clave rechazada: marca sin conexión de inmediato (es determinista), avisa una vez y espacia el reintento,
  // para no repetir la clave mala en cada ciclo.
  function rejectAuth(cam) {
    authBad.set(cam.id, Date.now() + AUTH_BACKOFF_MS);
    const row = current(cam);
    if (!row) return;
    fails.set(row.id, FAILS_TO_OFFLINE);
    if (row.status !== 'error') setStatus(row.id, 'error', 'Vigilancia: la cámara rechazó la contraseña');
    raise('camera_offline', row, `Cámara «${row.name}»: rechazó la contraseña (revise usuario y clave)`);
  }

  function recording(cam, ok) {
    const row = current(cam);
    if (!row || !expectsVideo(row)) return;
    if (ok) {
      recFails.delete(row.id);
      resolve('camera_not_recording', row, `La cámara «${row.name}» volvió a entregar video para grabar`);
      return;
    }
    const n = (recFails.get(row.id) ?? 0) + 1;
    recFails.set(row.id, n);
    if (n >= FAILS_TO_OFFLINE) raise('camera_not_recording', row, `Cámara «${row.name}»: el servidor no está recibiendo video para grabar`);
  }

  /** Cierra alarmas cuyo sujeto ya no existe, o «sin grabar» de cámaras que ya no deben grabar en el central. */
  function reconcile() {
    const rows = db
      .prepare(
        `SELECT e.id, a.system_key AS key, e.camera_id AS cameraId FROM alarm_events e JOIN alarms a ON a.id = e.alarm_id
         LEFT JOIN cameras c ON c.id = e.camera_id
         WHERE e.state IN ('active','acknowledged') AND (
           (e.source = 'camera' AND a.system_key IN ('camera_offline','camera_not_recording') AND c.id IS NULL)
           OR (e.source = 'camera' AND a.system_key = 'camera_not_recording' AND (c.nvr_id IS NOT NULL OR NOT (c.record_mode = 'continuous' OR (c.record_mode = 'auto' AND ? AND (COALESCE(c.live_uri, '') != '' OR COALESCE(c.record_uri, '') != '')))))
           OR (e.source = 'nvr' AND a.system_key = 'node_offline' AND (e.device_id IS NULL OR e.device_id NOT IN (SELECT device_id FROM nvr_nodes WHERE device_id IS NOT NULL))))`
      )
      .all(getVideoSettings().centralNvr ? 1 : 0);
    for (const r of rows) {
      raised.delete(`${r.key}:${r.cameraId}`);
      recFails.delete(r.cameraId);
      autoResolveEvent(r.id, 'La condición vigilada ya no aplica (se quitó el equipo o dejó de grabar)');
    }
  }

  /**
   * Corrige el códec guardado con el que la cámara entrega de verdad: el servicio ONVIF que se consulta no contempla H.265
   * y algunas cámaras (p. ej. Bosch) informan H264 aunque envíen H.265.
   */
  function learnCodec(cam, quality, codec) {
    if (!codec) return;
    const uri = streamsOf(cam)[quality]?.uri;
    const row = uri && db.prepare('SELECT profiles FROM cameras WHERE id = ?').get(cam.id);
    if (!row?.profiles) return;
    let profiles;
    try {
      profiles = JSON.parse(row.profiles);
    } catch {
      return;
    }
    if (!Array.isArray(profiles)) return;
    const wrong = profiles.filter((p) => p?.uri === uri && sameCodec(p.encoding) !== sameCodec(codec));
    if (!wrong.length) return;
    for (const p of wrong) p.encoding = codec;
    db.prepare('UPDATE cameras SET profiles = ? WHERE id = ?').run(JSON.stringify(profiles), cam.id);
    emitConfig({ module: 'video', entity: 'camera', id: cam.id, action: 'updated', by: null });
  }

  // ---------- Grupos ----------
  async function checkLive(cams) {
    const map = await runtime();
    if (!map) return; // MediaMTX no responde: estado desconocido, no se cambia nada
    for (const { cam, path } of cams) {
      learnCodec(cam, 'main', map.get(pathFor(cam.id))?.codec);
      learnCodec(cam, 'sub', map.get(subPathFor(cam.id))?.codec);
      const p = path ? map.get(path) : null;
      const prev = bytes.get(path);
      const ok = !!p?.ready && (prev === undefined || p.bytesReceived !== prev);
      if (p?.ready) bytes.set(path, p.bytesReceived);
      else bytes.delete(path);
      if (path) connection(cam, ok, 'no llega video desde la cámara');
      recording(cam, ok);
    }
  }

  /** Primero las que fallaron una vez (para confirmar a tiempo) y después, en rotación por id. */
  function pickProbes(cams) {
    const nap = Date.now();
    const ready = cams.filter((c) => !(authBad.get(c.id) > nap)); // las de clave rechazada esperan su reintento
    const suspects = ready.filter((c) => fails.get(c.id) > 0 && fails.get(c.id) < FAILS_TO_OFFLINE).slice(0, perCycle);
    const rest = ready.filter((c) => !suspects.includes(c));
    const rotated = [...rest.filter((c) => c.id > cursor), ...rest.filter((c) => c.id <= cursor)].slice(0, perCycle - suspects.length);
    if (rotated.length) cursor = rotated[rotated.length - 1].id;
    return [...suspects, ...rotated];
  }

  async function checkProbes(cams) {
    const queue = pickProbes(cams);
    const worker = async () => {
      for (let cam = queue.shift(); cam; cam = queue.shift()) {
        try {
          const r = await probe(cam);
          if (r?.authRejected) {
            rejectAuth(cam);
            continue;
          }
          if (r?.ok) authBad.delete(cam.id);
          if (r?.ok) learnCodec(cam, 'main', r.video?.codec);
          connection(cam, !!r?.ok, r?.message ?? 'no responde');
        } catch (e) {
          console.warn(`[salud] cámara #${cam.id}: ${e.message}`); // p. ej. contraseña ilegible: estado desconocido
        }
      }
    };
    await Promise.all(Array.from({ length: PROBE_PARALLEL }, worker));
  }

  async function checkNode(node, cams) {
    if (node.status === 'offline') {
      for (const c of cams) fails.delete(c.id); // al volver el nodo se cuenta desde cero
      return;
    }
    if (node.status !== 'online' && node.status !== 'fault') return;
    let listed;
    try {
      listed = await nodeCameras(node);
    } catch {
      return; // sin respuesta: lo decide el monitor de NVR
    }
    const have = new Map((listed?.cameras ?? []).map((c) => [c.path, c]));
    for (const cam of cams) {
      // Solo las paths que el agente mantiene conectadas dicen algo: bajo demanda y sin espectadores es normal no estar lista.
      const main = have.get(pathFor(cam.id));
      const sub = have.get(subPathFor(cam.id));
      const entry = main?.record ? main : sub?.alwaysOn ? sub : null;
      if (entry) connection(cam, !!entry.ready, 'el NVR no recibe video de la cámara');
    }
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      reconcile();
      const live = [];
      const onDemand = [];
      const byNode = new Map();
      for (const cam of db.prepare(`SELECT ${CAM_COLS} FROM cameras c ORDER BY c.id`).all()) {
        if (cam.nvr_id) {
          (byNode.get(cam.nvr_id) ?? byNode.set(cam.nvr_id, []).get(cam.nvr_id)).push(cam);
          continue;
        }
        const confs = confsFor(cam);
        const records = expectsVideo(cam);
        const permanent = records ? pathFor(cam.id) : Object.keys(confs).find((p) => !confs[p].sourceOnDemand);
        if (records) live.push({ cam, path: confs[permanent] ? permanent : null });
        else if (permanent) live.push({ cam, path: permanent });
        else if (streamsOf(cam).main) onDemand.push(cam);
      }
      const nodes = db.prepare('SELECT * FROM nvr_nodes').all();
      await Promise.all([
        live.length ? checkLive(live) : null,
        checkProbes(onDemand),
        ...nodes.filter((n) => byNode.has(n.id)).map((n) => checkNode(n, byNode.get(n.id))),
      ]);
    } finally {
      running = false;
    }
  }

  return { tick };
}

export function startCameraHealth() {
  const health = createCameraHealth();
  const fillMacs = createMacFiller();
  // Sin ciclo inmediato: al arrancar, MediaMTX todavía no tiene las cámaras conectadas.
  setInterval(() => fillMacs().catch((e) => console.warn(`[salud] MAC: ${e.message}`)), HEALTH_MS).unref?.();
  setInterval(() => health.tick().catch((e) => console.warn(`[salud] ${e.message}`)), HEALTH_MS).unref?.();
}
