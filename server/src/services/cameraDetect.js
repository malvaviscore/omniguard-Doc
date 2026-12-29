import net from 'node:net';
import crypto from 'node:crypto';
import { describeRtsp, probeTransport } from './rtsp.js';
import { readOnvif, withTimeout } from './video.js';
import { OnvifLite, soapPost } from './onvifLite.js';

// Detección automática de streams: ONVIF (puertos habituales, perfiles + URIs + PTZ) y, si no hay ONVIF, un diccionario
// de rutas RTSP de los fabricantes más comunes (DESCRIBE con las credenciales). Nunca devuelve credenciales.

export const ONVIF_PORTS = [80, 8000, 8080, 8899, 5000, 2020, 888];
const ONVIF_PORT_TIMEOUT_MS = 4000;
const RTSP_PROBE_TIMEOUT_MS = 3000;
const RTSP_AUTH_TIMEOUT_MS = 7000; // comprobación de la clave: algunas cámaras demoran unos segundos el rechazo
const RTSP_CONCURRENCY = 2; // familias a la vez (cada una prueba principal + secundario = 4 conexiones)

/** Familias de rutas RTSP: principal y secundario (null = sin secundario). */
export const RTSP_FAMILIES = [
  { id: 'hikvision', name: 'Hikvision', main: '/Streaming/Channels/101', sub: '/Streaming/Channels/102' },
  { id: 'hikvision-h264', name: 'Hikvision (antiguo)', main: '/h264/ch1/main/av_stream', sub: '/h264/ch1/sub/av_stream' },
  { id: 'dahua', name: 'Dahua / Amcrest', main: '/cam/realmonitor?channel=1&subtype=0', sub: '/cam/realmonitor?channel=1&subtype=1' },
  { id: 'hisilicon', name: 'HiSilicon / XMeye / Jortan', main: '/11', sub: '/12' },
  { id: 'hisilicon-live', name: 'HiSilicon (live)', main: '/live/ch00_0', sub: '/live/ch00_1' },
  { id: 'uniview', name: 'Uniview', main: '/media/video1', sub: '/media/video2' },
  { id: 'uniview-unicast', name: 'Uniview (unicast)', main: '/unicast/c1/s0/live', sub: '/unicast/c1/s1/live' },
  { id: 'reolink', name: 'Reolink', main: '/h264Preview_01_main', sub: '/h264Preview_01_sub' },
  { id: 'tapo', name: 'TP-Link Tapo', main: '/stream1', sub: '/stream2' },
  { id: 'yoosee', name: 'Yoosee', main: '/onvif1', sub: '/onvif2' },
  { id: 'foscam', name: 'Foscam', main: '/videoMain', sub: '/videoSub' },
  { id: 'axis', name: 'Axis', main: '/axis-media/media.amp', sub: '/axis-media/media.amp?resolution=640x360' },
  { id: 'vivotek', name: 'Vivotek', main: '/live1s1.sdp', sub: '/live1s2.sdp' },
  { id: 'generic-12', name: 'Genérica', main: '/1', sub: '/2' },
  { id: 'generic-ch0', name: 'Genérica', main: '/ch0_0.h264', sub: '/ch0_1.h264' },
  { id: 'generic-live', name: 'Genérica', main: '/live', sub: null },
  { id: 'generic-stream', name: 'Genérica', main: '/stream', sub: null },
  { id: 'generic-h264', name: 'Genérica', main: '/h264', sub: null },
  { id: 'generic-video1', name: 'Genérica', main: '/video1', sub: null },
];
// Nota: la familia "/user=<u>&password=<p>&channel=1&stream=0.sdp" no se incluye: llevaría la contraseña dentro de la
// URL guardada. Las cámaras HiSilicon/XMeye/Jortan se detectan por /11 y /12.

export class DetectError extends Error {
  constructor(code, message, warnings = []) {
    super(message);
    this.code = code; // AUTH | NOT_FOUND | UNREACHABLE | INVALID
    this.warnings = warnings;
  }
}

const px = (s) => (s?.width ?? 0) * (s?.height ?? 0);

/** Los streams que WebRTC transporta (H.264, H.265…); si no hay ninguno, todos. Devuelve una lista nueva. */
export function preferLive(list, codecOf) {
  const ok = list.filter((s) => !/^(M-?JPEG|JPEG|MPEG-?4)/i.test(String(codecOf(s) ?? '')));
  return ok.length ? ok : [...list];
}

/** main = mayor resolución; sub = la menor distinta. Un solo stream (o resoluciones iguales): solo principal. */
export function classifyStreams(streams) {
  const list = streams.map((s) => ({ ...s, role: null }));
  if (list.length === 0) return list;
  // Los que ningún equipo puede ver en vivo (MJPEG, MPEG-4) solo se eligen si la cámara no ofrece otros.
  const order = preferLive(list, (s) => s.codec).sort((a, b) => px(b) - px(a));
  const main = order[0];
  main.role = 'main';
  if (order.length > 1) {
    const last = order[order.length - 1];
    const known = px(main) > 0 && px(last) > 0;
    // Con resolución desconocida en ambos no se puede distinguir: el segundo declarado es el secundario.
    if (known ? px(last) < px(main) : last !== main) last.role = 'sub';
  }
  return list;
}

// ---------- ONVIF ----------

const SOAP_TIME =
  '<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body>' +
  '<GetSystemDateAndTime xmlns="http://www.onvif.org/ver10/device/wsdl"/></s:Body></s:Envelope>';

const SOAP_OTHER = ['GetDeviceInformation', 'GetCapabilities'].map((op) => SOAP_TIME.replace('GetSystemDateAndTime', op));

/**
 * ¿Responde un servicio ONVIF en host:port? Primero GetSystemDateAndTime (no requiere autenticación). Algunas cámaras
 * (Yoosee) cortan esa consulta: entonces se prueban otras, donde un 401 o un Fault SOAP también cuentan. Un puerto
 * cerrado o sin respuesta no repite la espera.
 */
export async function onvifAnswers(host, port, timeoutMs = ONVIF_PORT_TIMEOUT_MS) {
  const ask = (body) => soapPost({ host, port, path: '/onvif/device_service', body, timeoutMs, maxBytes: 64 * 1024 });
  try {
    const { text } = await ask(SOAP_TIME);
    return /Envelope/i.test(text) && /(GetSystemDateAndTime|Fault|onvif)/i.test(text);
  } catch (e) {
    if (e.code !== 'CUT') return false;
  }
  for (const body of SOAP_OTHER) {
    try {
      const r = await ask(body);
      if (r.status === 401) return true;
      if (/Envelope/i.test(r.text) && /(Response|Fault|onvif)/i.test(r.text)) return true;
    } catch (e) {
      if (e.code !== 'CUT') return false;
    }
  }
  return false;
}

// ---------- Yoosee ----------

const YOOSEE_PORT = 5000;
const isYooseeToken = (t) => /^IPCProfilesToken/i.test(String(t));

/** Marca "Posible Yoosee" en los dispositivos hallados por WS-Discovery (consulta corta; un fallo da null). */
export async function withBrandHints(devices, { ports = [YOOSEE_PORT], limit = 4, timeoutMs = 2500 } = {}) {
  const out = devices.map((d) => ({ ...d, brandHint: null }));
  const queue = out.filter((d) => ports.includes(d.port) && validHost(d.host)).slice(0, 32);
  const worker = async () => {
    for (let d = queue.shift(); d; d = queue.shift()) {
      try {
        const profiles = await new OnvifLite({ host: d.host, port: d.port, timeoutMs }).getProfiles();
        if (profiles.some((p) => isYooseeToken(p.token))) d.brandHint = 'yoosee';
      } catch {
        /* sin marca */
      }
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
  return out;
}

const authMessage = (yoosee) =>
  `La cámara respondió, pero la contraseña no es correcta.${yoosee ? ' En las cámaras Yoosee es la contraseña del dispositivo (conexión NVR), no la de la cuenta.' : ''}`;
const rtspClosedMessage = (port) =>
  `El puerto de video RTSP ${port} de la cámara está cerrado o no responde. Active ONVIF/RTSP en la app de la cámara y verifique la IP.`;

/** Agrega a un resultado el transporte que de verdad entrega video (null = no se pudo comprobar: se conserva TCP). */
async function addTransport(result, url, credentials) {
  result.rtspTransport = await probeTransport(url, credentials);
  if (!result.rtspTransport) result.warnings.push('No se pudo comprobar la recepción de video (TCP ni UDP); se usará TCP.');
  return result;
}

/** Primer puerto de la lista que responde ONVIF (en paralelo); null si ninguno. */
export async function findOnvifPort(host, ports = ONVIF_PORTS, timeoutMs = ONVIF_PORT_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let pending = ports.length;
    let done = false;
    for (const p of ports) {
      onvifAnswers(host, p, timeoutMs).then((ok) => {
        if (done) return;
        if (ok) {
          done = true;
          resolve(p);
        } else if (--pending === 0) resolve(null);
      });
    }
  });
}

const isAuthError = (e) => /not\s*authori[sz]ed|unauthori[sz]ed|\b401\b|authenticat|sender not/i.test(String(e?.message ?? e));

/** Detección por ONVIF en un puerto. Devuelve el resultado o lanza (code AUTH si las credenciales no sirven). */
async function detectOnvif({ host, port, username, password }) {
  let info;
  try {
    info = await readOnvif({ host, port, username, password });
  } catch (e) {
    if (isAuthError(e)) throw new DetectError('AUTH', 'ONVIF respondió pero rechazó el usuario o la contraseña.');
    throw new DetectError('NOT_FOUND', `ONVIF no pudo leer la cámara: ${String(e?.message ?? e).slice(0, 160)}`);
  }
  const streams = classifyStreams(
    info.profiles
      .filter((p) => p.uri)
      .map((p) => ({
        token: String(p.token),
        name: p.name,
        url: p.uri,
        width: p.width,
        height: p.height,
        codec: p.encoding,
        fps: p.fps,
      }))
  );
  return {
    device: { manufacturer: info.manufacturer, model: info.model, firmware: info.firmware, serial: info.serial },
    streams,
    ptz: info.ptz,
  };
}

// ---------- RTSP ----------

function tcpOpen(host, port, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const s = net.connect({ host: host.replace(/^\[|\]$/g, ''), port });
    const done = (ok) => {
      s.destroy();
      resolve(ok);
    };
    s.setTimeout(timeoutMs, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

const rtspUrl = (host, port, path) => `rtsp://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${port}${path}`;

function streamFromProbe(role, url, r) {
  return {
    token: role === 'main' ? 'rtsp_main' : 'rtsp_sub',
    name: role === 'main' ? 'Principal' : 'Secundario',
    url,
    width: r.video?.width ?? null,
    height: r.video?.height ?? null,
    codec: r.video?.codec ?? null,
    fps: r.video?.fps ?? null,
    audio: r.audio?.codec ?? null,
    role,
  };
}

/** Diccionario de rutas RTSP. Devuelve { streams, family, authFailed, connectionErrors, probes } */
export async function detectRtspDictionary({ host, port, username, password, families = RTSP_FAMILIES, timeoutMs = RTSP_PROBE_TIMEOUT_MS }) {
  const opts = { username, password, timeoutMs };
  const out = { found: null, authFailed: false, connectionErrors: 0, probes: 0 };
  let next = 0;
  let pairFound = false;
  const note = (r) => {
    out.probes++;
    if (r.status === 401 || r.status === 400) out.authFailed = true;
    else if (r.status == null) out.connectionErrors++;
  };
  async function worker() {
    while (!pairFound) {
      const f = families[next++];
      if (!f) return;
      const mainUrl = rtspUrl(host, port, f.main);
      const subUrl = f.sub ? rtspUrl(host, port, f.sub) : null;
      const [rm, rs] = await Promise.all([describeRtsp(mainUrl, opts), subUrl ? describeRtsp(subUrl, opts) : null]);
      note(rm);
      if (rs) note(rs);
      if (!rm.ok) continue;
      const streams = [streamFromProbe('main', mainUrl, rm)];
      // Mismo stream devuelto en ambas rutas (cámara que ignora la ruta): no es un secundario.
      if (rs?.ok && !(px(rs.video) === px(rm.video) && px(rm.video) > 0)) streams.push(streamFromProbe('sub', subUrl, rs));
      const cand = { family: f, streams };
      if (!out.found || (streams.length > out.found.streams.length && out.found.streams.length === 1)) out.found = cand;
      if (streams.length === 2) pairFound = true;
    }
  }
  await Promise.all(Array.from({ length: RTSP_CONCURRENCY }, worker));
  return out;
}

// ---------- API ----------

const validHost = (h) => h && h.length <= 253 && /^[A-Za-z0-9.\-:[\]_]+$/.test(h);
const validPort = (p) => Number.isInteger(p) && p >= 1 && p <= 65535;

/**
 * Detecta streams de una cámara. `only`: 'onvif' | 'rtsp' | undefined (ambos, en ese orden).
 * `brand`: 'yoosee' prefiere el puerto ONVIF 5000 y sus rutas RTSP.
 * Devuelve { method, onvifPort?, rtspPort?, device, streams, ptz, warnings, rtspTransport, brand, username? } o lanza
 * DetectError. `username` solo viene si se completó el usuario por omisión.
 */
export async function detect({ host, username = '', password = '', onvifPort = null, rtspPort = 554, only = null, brand = null } = {}) {
  host = String(host ?? '').trim();
  if (!validHost(host)) throw new DetectError('INVALID', 'Host inválido.');
  if (onvifPort != null && !validPort(onvifPort)) throw new DetectError('INVALID', 'Puerto ONVIF inválido (1-65535).');
  if (!validPort(rtspPort)) throw new DetectError('INVALID', 'Puerto RTSP inválido (1-65535).');
  username = String(username ?? '');
  password = String(password ?? '');
  const wantYoosee = brand === 'yoosee';
  let defaultUser = false;
  const yooseeUser = () => {
    if (!username && password) {
      username = 'admin';
      defaultUser = true;
    }
  };
  if (wantYoosee) yooseeUser();
  const extras = (yoosee) => ({ brand: yoosee ? 'yoosee' : null, ...(defaultUser ? { username } : {}) });
  const warnings = [];
  let authSeen = false;
  let onvifDevice = null;
  let onvifOk = null; // lectura ONVIF correcta (aunque sin streams utilizables)

  if (only !== 'rtsp') {
    const port = onvifPort ?? (wantYoosee && (await onvifAnswers(host, YOOSEE_PORT)) ? YOOSEE_PORT : await findOnvifPort(host));
    if (port == null) warnings.push('No se encontró un servicio ONVIF en los puertos habituales.');
    else {
      try {
        const r = await withTimeout(detectOnvif({ host, port, username, password }), 30000, 'detección ONVIF');
        onvifOk = { ...r, port };
        onvifDevice = r.device;
        if (r.streams.length > 0) {
          const yoosee = wantYoosee || r.streams.some((s) => isYooseeToken(s.token));
          if (yoosee) yooseeUser();
          const result = { method: 'onvif', onvifPort: port, device: r.device, streams: r.streams, ptz: r.ptz, warnings, rtspTransport: null, ...extras(yoosee) };
          // ONVIF puede contestar sin contraseña: las credenciales se comprueban contra el video.
          const main = r.streams.find((s) => s.role === 'main') ?? r.streams[0];
          const d = await describeRtsp(main.url, { username, password, timeoutMs: RTSP_AUTH_TIMEOUT_MS });
          if (d.ok) return await addTransport(result, main.url, { username, password });
          if (d.authRejected) throw new DetectError('AUTH', authMessage(yoosee), warnings);
          if (yoosee && d.credentialsSent) throw new DetectError('AUTH', 'La cámara respondió, pero no confirmó la contraseña. Revísela y vuelva a intentarlo.', warnings);
          if (yoosee && (d.code === 'ECONNREFUSED' || d.code === 'ETIMEDOUT'))
            throw new DetectError('UNREACHABLE', rtspClosedMessage(new URL(main.url).port || 554), warnings);
          warnings.push(`No se pudo comprobar el video por RTSP: ${d.message}.`);
          return result;
        }
        warnings.push('ONVIF respondió pero la cámara no entregó URLs de video.');
      } catch (e) {
        // Rechazo del video (no de ONVIF): es el resultado final, no se prueba el diccionario.
        if (e instanceof DetectError && (e.code === 'UNREACHABLE' || e.message.startsWith('La cámara respondió'))) throw e;
        if (e instanceof DetectError && e.code === 'AUTH') authSeen = true;
        warnings.push(e.message);
      }
    }
    if (only === 'onvif') {
      if (authSeen) throw new DetectError('AUTH', 'Credenciales incorrectas: la cámara rechazó el usuario o la contraseña.', warnings);
      throw new DetectError('NOT_FOUND', 'No se pudo detectar por ONVIF.', warnings);
    }
  }

  if (!(await tcpOpen(host, rtspPort))) {
    warnings.push(`El puerto RTSP ${rtspPort} no responde.`);
    // ONVIF contestó (la cámara está) pero rechazó las credenciales: ese es el problema real.
    if (authSeen) throw new DetectError('AUTH', 'Credenciales incorrectas: la cámara rechazó el usuario o la contraseña.', warnings);
    if (wantYoosee || onvifOk) throw new DetectError('UNREACHABLE', rtspClosedMessage(rtspPort), warnings);
    throw new DetectError('UNREACHABLE', `No se pudo conectar con la cámara (${host}, puertos ONVIF y RTSP ${rtspPort} sin respuesta).`, warnings);
  }
  const families = wantYoosee ? [...RTSP_FAMILIES].sort((a, b) => (b.id === 'yoosee') - (a.id === 'yoosee')) : RTSP_FAMILIES;
  const d = await detectRtspDictionary({ host, port: rtspPort, username, password, families });
  if (d.found) {
    if (d.found.streams.length === 1) warnings.push('Solo se encontró un stream (sin secundario).');
    if (d.found.family.id.startsWith('generic')) warnings.push('La cámara usa una ruta genérica; verifique que la imagen sea la esperada.');
    const result = {
      method: 'rtsp',
      rtspPort,
      onvifPort: onvifOk?.port ?? null,
      device: onvifDevice,
      streams: d.found.streams,
      ptz: onvifOk?.ptz ?? { supported: false, profileToken: null, xaddr: null },
      family: d.found.family.name,
      warnings,
      ...extras(wantYoosee || d.found.family.id === 'yoosee'),
    };
    return addTransport(result, (d.found.streams.find((s) => s.role === 'main') ?? d.found.streams[0]).url, { username, password });
  }
  if ((d.authFailed || authSeen) && onvifOk) throw new DetectError('AUTH', authMessage(wantYoosee), warnings);
  if (d.authFailed || authSeen)
    throw new DetectError('AUTH', 'Credenciales incorrectas: la cámara rechazó el usuario o la contraseña.', warnings);
  if (d.connectionErrors >= d.probes && d.probes > 0)
    throw new DetectError('UNREACHABLE', 'La cámara cortó o no respondió las conexiones RTSP.', warnings);
  throw new DetectError('NOT_FOUND', 'No se encontraron rutas de video conocidas (la ruta no existe). Use el modo manual.', warnings);
}

// ---------- Resultados de detección guardados en el servidor (para "Guardar" sin confiar en el cliente) ----------

const KEEP_MS = 15 * 60 * 1000;
const kept = new Map(); // id -> { userId, host, result, at }

export function keepDetection(userId, host, result) {
  const now = Date.now();
  for (const [k, v] of kept) if (now - v.at > KEEP_MS) kept.delete(k);
  while (kept.size >= 100) kept.delete(kept.keys().next().value);
  const id = crypto.randomBytes(12).toString('base64url');
  kept.set(id, { userId, host, result, at: now });
  return id;
}

export function takeDetection(id, userId) {
  const v = kept.get(String(id));
  if (!v || v.userId !== userId || Date.now() - v.at > KEEP_MS) return null;
  return v;
}

export function dropDetection(id) {
  kept.delete(String(id));
}

// ---------- Limitador simple por usuario ----------

const hits = new Map(); // userId -> [timestamps]
/** true si el usuario superó `max` detecciones en `windowMs`. */
export function rateLimited(userId, max = 12, windowMs = 60_000) {
  const now = Date.now();
  const arr = (hits.get(userId) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= max) {
    hits.set(userId, arr);
    return true;
  }
  arr.push(now);
  hits.set(userId, arr);
  return false;
}

let running = 0;
/** Limita detecciones simultáneas en todo el servidor. */
export async function withDetectSlot(fn, max = 4) {
  if (running >= max) throw new DetectError('BUSY', 'Hay demasiadas detecciones en curso. Reintente en unos segundos.');
  running++;
  try {
    return await fn();
  } finally {
    running--;
  }
}
