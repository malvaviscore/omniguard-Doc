import onvifPkg from 'onvif';
import { decryptSecret } from '../secrets.js';
import { OnvifLite, isSocketCut } from './onvifLite.js';

const { Onvif, Discovery } = onvifPkg;

export function withTimeout(promise, ms, label) {
  let t;
  const timeout = new Promise((_, rej) => {
    t = setTimeout(() => rej(new Error(`Tiempo de espera agotado (${label})`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

/** Quita credenciales embebidas de una URI (rtsp://user:pass@host/...). */
export function stripCredentials(uri) {
  if (!uri) return uri;
  try {
    const u = new URL(uri);
    u.username = '';
    u.password = '';
    return u.toString();
  } catch {
    return String(uri).replace(/\/\/[^/@]*@/, '//');
  }
}

/** WS-Discovery (UDP multicast). Nunca lanza: devuelve [] ante cualquier error. */
export async function discoverCameras(timeout = 5000) {
  try {
    const devs = await withTimeout(Discovery.probe({ timeout }), timeout + 5000, 'discovery');
    return (Array.isArray(devs) ? devs : [])
      .map((d) => ({
        host: d.hostname ?? d.host ?? null,
        port: Number(d.port) || 80,
        urn: d.urn ?? null,
        name: d.name ?? d.hardware ?? null,
      }))
      .filter((d) => d.host);
  } catch (e) {
    console.error('[video] discovery:', e.message);
    return [];
  }
}

/** Cliente ONVIF. preserveAddress: se usa host:puerto del usuario aunque la cámara anuncie su IP interna. */
export function newOnvif({ host, port, username, password, timeout = 8000 }) {
  return new Onvif({
    hostname: host,
    port,
    username: username || undefined,
    password: password || undefined,
    timeout,
    preserveAddress: true,
  });
}

/** La URI de video conserva puerto y ruta pero usa el host indicado por el usuario si la cámara anuncia otro. */
export function withUserHost(uri, host) {
  if (!uri || !host) return uri;
  try {
    const u = new URL(uri);
    const h = String(host).includes(':') && !String(host).startsWith('[') ? `[${host}]` : String(host);
    if (u.hostname.toLowerCase() === h.toLowerCase()) return uri;
    u.hostname = h;
    return u.toString();
  } catch {
    return uri;
  }
}

const pixelsOf = (p) => (p?.width ?? 0) * (p?.height ?? 0);

/** PTZ de un cliente ONVIF ya conectado: { supported, profileToken, xaddr }. Prefiere el perfil de mayor resolución. */
export function ptzInfoOf(cam, profiles = null) {
  const xaddr = cam.uri?.ptz?.href ?? cam.capabilities?.ptz?.xaddr ?? cam.capabilities?.PTZ?.XAddr ?? null;
  const list = (cam.profiles ?? []).filter((p) => p.PTZConfiguration ?? p.ptzConfiguration);
  if (!xaddr || list.length === 0) return { supported: false, profileToken: null, xaddr: xaddr ? stripCredentials(String(xaddr)) : null };
  const px = (p) => {
    const mine = profiles?.find((x) => String(x.token) === String(p.token));
    const ve = p.videoEncoderConfiguration?.resolution;
    return mine ? pixelsOf(mine) : (ve?.width ?? 0) * (ve?.height ?? 0);
  };
  const best = [...list].sort((a, b) => px(b) - px(a))[0];
  return { supported: true, profileToken: String(best.token), xaddr: stripCredentials(String(xaddr)) };
}

/** Misma lectura que readOnvif con el cliente mínimo (cámaras que cortan la conexión ante la librería). */
async function readOnvifLite({ host, port, username, password }) {
  const lite = new OnvifLite({ host, port, username, password });
  let info = {};
  try {
    info = await lite.getDeviceInformation();
  } catch (e) {
    if (e.code === 'AUTH') throw e;
  }
  const profiles = [];
  for (const p of await lite.getProfiles()) {
    let uri = null;
    try {
      uri = withUserHost(stripCredentials(await lite.getStreamUri(p.token)), host);
    } catch (e) {
      if (e.code === 'AUTH') throw e;
    }
    profiles.push({ ...p, uri });
  }
  const best = profiles.filter((p) => p.ptz).sort((a, b) => pixelsOf(b) - pixelsOf(a))[0];
  let presets = null; // null = no se sabe
  if (best) {
    try {
      await lite.getPresets(best.token);
      presets = true;
    } catch (e) {
      // Solo se da por "no admite" si cortó (o lo rechazó como no soportado) habiendo respondido las otras consultas.
      if (isSocketCut(e) || /ActionNotSupported|NotSupported/i.test(e.message)) presets = false;
    }
  }
  const h = String(host).includes(':') && !String(host).startsWith('[') ? `[${host}]` : host;
  return {
    manufacturer: info.manufacturer ?? null,
    model: info.model ?? null,
    firmware: info.firmwareVersion ?? null,
    serial: info.serialNumber ?? null,
    profiles: profiles.map(({ ptz, ...p }) => p),
    ptz: best
      ? { supported: true, profileToken: String(best.token), xaddr: `http://${h}:${port}/onvif/ptz_service`, presets }
      : { supported: false, profileToken: null, xaddr: null, presets: null },
  };
}

/**
 * Conecta por ONVIF y lee información, perfiles, URIs RTSP (sin credenciales) y capacidad PTZ.
 * `opts` = { host, port, username, password }. Lanza Error con mensaje legible.
 */
export async function readOnvif(opts) {
  const cam = newOnvif(opts);
  try {
    try {
      await withTimeout(cam.connect(), 20000, 'conexión ONVIF');
    } catch (e) {
      // Solo ante un corte de la conexión (no por credenciales malas ni puerto cerrado).
      if (!isSocketCut(e)) throw e;
      return await readOnvifLite(opts);
    }
    let info = {};
    try {
      info = (await withTimeout(cam.device.getDeviceInformation(), 10000, 'información')) ?? {};
    } catch {
      info = cam.deviceInformation ?? {};
    }
    // connect() no propaga el error de GetProfiles (p. ej. credenciales malas): se vuelve a pedir para ver la causa real.
    if (!cam.profiles?.length) {
      const list = await withTimeout(cam.media.getProfiles(), 10000, 'GetProfiles');
      if (list?.length) cam.profiles = list;
    }
    const profiles = [];
    for (const p of cam.profiles ?? []) {
      const ve = p.videoEncoderConfiguration;
      let uri = null;
      try {
        const s = await withTimeout(cam.media.getStreamUri({ profileToken: p.token, protocol: 'RTSP' }), 10000, 'GetStreamUri');
        uri = withUserHost(stripCredentials(s?.uri ?? null), opts.host);
      } catch {
        /* perfil sin URI */
      }
      profiles.push({
        // El parser convierte tokens "0","1" en números: se normalizan siempre a texto.
        token: String(p.token),
        name: p.name != null ? String(p.name) : String(p.token),
        encoding: ve?.encoding ?? null,
        width: ve?.resolution?.width ?? null,
        height: ve?.resolution?.height ?? null,
        fps: ve?.rateControl?.frameRateLimit ?? null,
        uri,
      });
    }
    return {
      // El parser XML convierte valores como 9.9 o 12345 en números: se guardan siempre como texto.
      manufacturer: info.manufacturer != null ? String(info.manufacturer) : null,
      model: info.model != null ? String(info.model) : null,
      firmware: info.firmwareVersion != null ? String(info.firmwareVersion) : null,
      serial: info.serialNumber != null ? String(info.serialNumber) : null,
      profiles,
      ptz: ptzInfoOf(cam, profiles),
    };
  } finally {
    try {
      await cam.close?.();
    } catch {
      /* ignorar */
    }
  }
}

/** Contraseña descifrada de una fila de cámara ('' si no tiene). Lanza Error legible si no se puede descifrar. */
export function passwordOf(row) {
  if (!row.password) return '';
  try {
    return decryptSecret(row.password);
  } catch {
    throw new Error('No se pudo descifrar la contraseña guardada (¿cambió el secreto del servidor?). Vuelva a guardarla.');
  }
}

/** Lee por ONVIF una cámara guardada (fila de la DB). */
export function probeCamera(row) {
  return readOnvif({ host: row.host, port: row.onvif_port || row.port, username: row.username, password: passwordOf(row) });
}
