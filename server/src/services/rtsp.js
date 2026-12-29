import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import { decryptSecret } from '../secrets.js';

// Cámaras por RTSP directo: validación de URLs y prueba de conexión (DESCRIBE con auth Digest/Basic + lectura del SDP).

const MAX_URL = 1024;
export const RTSP_TIMEOUT_MS = 8000;

/**
 * Valida una URL RTSP. Devuelve { value: { url, host, port, username, password } } con la URL SIN credenciales
 * (usuario/clave embebidos, decodificados, van aparte) o { error }.
 */
export function parseRtspUrl(raw, label = 'La URL') {
  const s = String(raw ?? '').trim();
  if (!s) return { error: `${label} es requerida.` };
  if (s.length > MAX_URL) return { error: `${label} es demasiado larga.` };
  let u;
  try {
    u = new URL(s);
  } catch {
    return { error: `${label} no es válida (ej.: rtsp://192.168.1.2:554/11).` };
  }
  if (u.protocol !== 'rtsp:' && u.protocol !== 'rtsps:') return { error: `${label} debe empezar con rtsp:// o rtsps://.` };
  if (!u.hostname || u.hostname.length > 253) return { error: `${label} no tiene un host válido.` };
  const port = u.port ? Number(u.port) : u.protocol === 'rtsps:' ? 322 : 554;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: `${label}: puerto inválido.` };
  let username = '';
  let password = '';
  try {
    username = decodeURIComponent(u.username);
    password = decodeURIComponent(u.password);
  } catch {
    return { error: `${label}: usuario o clave con codificación inválida.` };
  }
  u.username = '';
  u.password = '';
  return { value: { url: u.toString(), host: u.hostname, port, username, password } };
}

// ---------- SDP ----------

const AUDIO_NAMES = { 'MPEG4-GENERIC': 'AAC', AAC: 'AAC', 'MP4A-LATM': 'AAC', PCMA: 'PCMA', PCMU: 'PCMU', OPUS: 'Opus', G726: 'G726', L16: 'L16' };
const VIDEO_NAMES = { H264: 'H264', H265: 'H265', HEVC: 'H265', JPEG: 'MJPEG', MJPEG: 'MJPEG', 'MP4V-ES': 'MPEG4', VP8: 'VP8', VP9: 'VP9', AV1: 'AV1' };

class Bits {
  constructor(buf) {
    this.b = buf;
    this.p = 0;
  }
  u(n = 1) {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = this.b[this.p >> 3];
      if (byte === undefined) throw new Error('SPS truncado');
      v = (v << 1) | ((byte >> (7 - (this.p & 7))) & 1);
      this.p++;
    }
    return v;
  }
  skip(n) {
    this.p += n;
  }
  ue() {
    let z = 0;
    while (this.u() === 0) if (++z > 32) throw new Error('SPS inválido');
    return z ? 2 ** z - 1 + this.u(z) : 0;
  }
  se() {
    const k = this.ue();
    return k & 1 ? (k + 1) / 2 : -k / 2;
  }
}

/** RBSP de un NAL: sin las header bytes de cabecera ni los bytes de emulation prevention (00 00 03). */
function rbspOf(nal, header) {
  const rbsp = [];
  for (let i = header; i < nal.length; i++) {
    if (i >= 3 && nal[i] === 3 && nal[i - 1] === 0 && nal[i - 2] === 0) continue;
    rbsp.push(nal[i]);
  }
  return Buffer.from(rbsp);
}

/** Resolución a partir de un SPS H.265 (NAL completo, con sus 2 bytes de cabecera). null si no se puede leer. */
export function hevcSpsResolution(nal) {
  try {
    const r = new Bits(rbspOf(nal, 2));
    r.skip(4); // sps_video_parameter_set_id
    const maxSub = r.u(3);
    r.skip(1); // temporal_id_nesting
    // profile_tier_level(1, maxSub): 96 bits generales
    r.skip(96);
    const subProfile = [];
    const subLevel = [];
    for (let i = 0; i < maxSub; i++) {
      subProfile.push(r.u());
      subLevel.push(r.u());
    }
    if (maxSub > 0) for (let i = maxSub; i < 8; i++) r.skip(2);
    for (let i = 0; i < maxSub; i++) {
      if (subProfile[i]) r.skip(88);
      if (subLevel[i]) r.skip(8);
    }
    r.ue(); // sps_seq_parameter_set_id
    const chroma = r.ue();
    if (chroma === 3) r.skip(1);
    const w = r.ue();
    const h = r.ue();
    let [cl, cr, ct, cb] = [0, 0, 0, 0];
    if (r.u()) [cl, cr, ct, cb] = [r.ue(), r.ue(), r.ue(), r.ue()];
    const subW = chroma === 1 || chroma === 2 ? 2 : 1;
    const subH = chroma === 1 ? 2 : 1;
    const width = w - subW * (cl + cr);
    const height = h - subH * (ct + cb);
    return width > 0 && height > 0 && width < 16384 && height < 16384 ? { width, height } : null;
  } catch {
    return null;
  }
}

/** Resolución a partir de un SPS H.264 (NAL completo, con el byte de cabecera). null si no se puede leer. */
export function spsResolution(nal) {
  try {
    const r = new Bits(rbspOf(nal, 1));
    const profile = r.u(8);
    r.u(8);
    r.u(8);
    r.ue();
    let chroma = 1;
    if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profile)) {
      chroma = r.ue();
      if (chroma === 3) r.u();
      r.ue();
      r.ue();
      r.u();
      if (r.u()) {
        for (let i = 0; i < (chroma !== 3 ? 8 : 12); i++) {
          if (!r.u()) continue;
          let last = 8;
          let next = 8;
          for (let j = 0; j < (i < 6 ? 16 : 64); j++) {
            if (next !== 0) next = (last + r.se() + 256) % 256;
            if (next !== 0) last = next;
          }
        }
      }
    }
    r.ue();
    const poc = r.ue();
    if (poc === 0) r.ue();
    else if (poc === 1) {
      r.u();
      r.se();
      r.se();
      const n = r.ue();
      for (let i = 0; i < n; i++) r.se();
    }
    r.ue();
    r.u();
    const wMbs = r.ue() + 1;
    const hMap = r.ue() + 1;
    const frameMbsOnly = r.u();
    if (!frameMbsOnly) r.u();
    r.u();
    let [cl, cr, ct, cb] = [0, 0, 0, 0];
    if (r.u()) [cl, cr, ct, cb] = [r.ue(), r.ue(), r.ue(), r.ue()];
    const subW = chroma === 1 || chroma === 2 ? 2 : 1;
    const subH = chroma === 1 ? 2 : 1;
    const cropX = chroma === 0 ? 1 : subW;
    const cropY = (chroma === 0 ? 1 : subH) * (2 - frameMbsOnly);
    const width = wMbs * 16 - cropX * (cl + cr);
    const height = (2 - frameMbsOnly) * hMap * 16 - cropY * (ct + cb);
    return width > 0 && height > 0 ? { width, height } : null;
  } catch {
    return null;
  }
}

/** Parsea el SDP: { video: {codec, width, height}|null, audio: {codec}|null }. */
export function parseSdp(sdp) {
  const out = { video: null, audio: null };
  let cur = null; // { media, payloads:Set, codec, fmtp, dims }
  const media = [];
  for (const raw of String(sdp ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    const m = /^m=(\w+)\s+\d+\s+\S+\s+(.*)$/.exec(line);
    if (m) {
      cur = { media: m[1], payloads: m[2].split(/\s+/), rtpmap: {}, fmtp: {}, dims: null };
      media.push(cur);
      continue;
    }
    if (!cur) continue;
    let a = /^a=rtpmap:(\d+)\s+([^/\s]+)/i.exec(line);
    if (a) cur.rtpmap[a[1]] = a[2].toUpperCase();
    a = /^a=fmtp:(\d+)\s+(.*)$/i.exec(line);
    if (a) cur.fmtp[a[1]] = a[2];
    a = /^a=x-dimensions:\s*(\d+)\s*,\s*(\d+)/i.exec(line);
    if (a) cur.dims = { width: Number(a[1]), height: Number(a[2]) };
    a = /^a=(?:x-)?framerate:\s*([\d.]+)/i.exec(line);
    if (a && Number(a[1]) > 0 && Number(a[1]) < 240) cur.fps = Math.round(Number(a[1]));
    a = /^a=framesize:\d+\s+(\d+)-(\d+)/i.exec(line);
    if (a && !cur.dims) cur.dims = { width: Number(a[1]), height: Number(a[2]) };
  }
  const STATIC_AUDIO = { 0: 'PCMU', 8: 'PCMA' };
  for (const md of media) {
    const pt = md.payloads[0];
    if (md.media === 'video' && !out.video) {
      const name = md.rtpmap[pt] ?? (pt === '26' ? 'JPEG' : null);
      const v = { codec: name ? (VIDEO_NAMES[name] ?? name) : null, width: null, height: null, fps: null };
      if (v.codec === 'H264') {
        const sp = /sprop-parameter-sets=([^;\s]+)/i.exec(md.fmtp[pt] ?? '');
        for (const b64 of sp?.[1]?.split(',') ?? []) {
          const nal = Buffer.from(b64, 'base64');
          if (nal.length > 3 && (nal[0] & 0x1f) === 7) {
            const res = spsResolution(nal);
            if (res) Object.assign(v, res);
            break;
          }
        }
      } else if (v.codec === 'H265') {
        const sp = /sprop-sps=([^;\s]+)/i.exec(md.fmtp[pt] ?? '');
        if (sp) {
          const res = hevcSpsResolution(Buffer.from(sp[1], 'base64'));
          if (res) Object.assign(v, res);
        }
      }
      if (md.fps) v.fps = md.fps;
      if (v.width == null && md.dims) Object.assign(v, md.dims);
      out.video = v;
    } else if (md.media === 'audio' && !out.audio) {
      const name = md.rtpmap[pt] ?? STATIC_AUDIO[pt] ?? null;
      out.audio = { codec: name ? (AUDIO_NAMES[name] ?? name) : null };
    }
  }
  return out;
}

// ---------- DESCRIBE ----------

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

/**
 * Conexión RTSP que permite varias peticiones seguidas sobre el mismo socket. Muchas cámaras (p. ej. HiSilicon/Yoosee)
 * atan el nonce Digest a la conexión: reintentar con credenciales en una conexión nueva da "400 Bad Request".
 * `request(text, timeoutMs)` resuelve { status, statusText, headers, authenticate[], body }. Llamar `close()` al final.
 */
function rtspConnection({ host, port, secure, onFrame = null }) {
  const hostname = host.replace(/^\[|\]$/g, '');
  const sock = secure
    ? tls.connect({ host: hostname, port, rejectUnauthorized: false, servername: net.isIP(hostname) ? undefined : hostname })
    : net.connect({ host: hostname, port });
  let buf = Buffer.alloc(0);
  let pending = null; // { resolve, reject, timer }
  let failure = null;
  const ready = new Promise((resolve, reject) => {
    sock.once(secure ? 'secureConnect' : 'connect', resolve);
    sock.once('error', reject);
  });
  ready.catch(() => {});
  const fail = (err) => {
    failure = failure ?? err;
    if (pending) {
      const p = pending;
      pending = null;
      clearTimeout(p.timer);
      p.reject(err);
    }
  };
  sock.on('error', (e) => fail(e));
  sock.on('close', () => fail(Object.assign(new Error('Conexión cerrada por la cámara'), { code: 'ECLOSED' })));
  // Datos intercalados ($ + canal + largo): RTP/RTCP dentro de la conexión. false = falta completar uno.
  const drain = () => {
    while (buf.length && buf[0] === 0x24) {
      if (buf.length < 4 || buf.length < 4 + buf.readUInt16BE(2)) return false;
      const len = buf.readUInt16BE(2);
      const channel = buf[1];
      const payload = buf.subarray(4, 4 + len);
      buf = buf.subarray(4 + len);
      onFrame?.(channel, payload);
    }
    return true;
  };
  const tryParse = () => {
    if (onFrame && !drain()) return;
    if (!pending) return;
    if (buf.length > 256 * 1024) return fail(new Error('Respuesta demasiado grande'));
    const end = buf.indexOf('\r\n\r\n');
    if (end === -1) return;
    const head = buf.subarray(0, end).toString('utf8').split(/\r\n/);
    const sl = /^RTSP\/\d\.\d\s+(\d{3})\s*(.*)$/.exec(head[0]);
    if (!sl) return fail(Object.assign(new Error('Respuesta no RTSP'), { code: 'EPROTO' }));
    const headers = {};
    const authenticate = [];
    for (const h of head.slice(1)) {
      const i = h.indexOf(':');
      if (i < 1) continue;
      const k = h.slice(0, i).trim().toLowerCase();
      const v = h.slice(i + 1).trim();
      if (k === 'www-authenticate') authenticate.push(v);
      headers[k] = v;
    }
    const len = Number(headers['content-length'] ?? 0) || 0;
    if (buf.length - (end + 4) < len) return;
    const body = buf.subarray(end + 4, end + 4 + len).toString('utf8');
    buf = buf.subarray(end + 4 + len);
    const p = pending;
    pending = null;
    clearTimeout(p.timer);
    p.resolve({ status: Number(sl[1]), statusText: sl[2], headers, authenticate, body });
    if (onFrame) drain();
  };
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    tryParse();
  });
  return {
    async request(text, timeoutMs) {
      const t0 = Date.now();
      await Promise.race([
        ready,
        new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), timeoutMs)),
      ]);
      if (failure) throw failure;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => fail(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })),
          Math.max(500, timeoutMs - (Date.now() - t0))
        );
        pending = { resolve, reject, timer };
        sock.write(text);
        tryParse();
      });
    },
    remoteAddress: () => sock.remoteAddress,
    close() {
      if (pending) clearTimeout(pending.timer);
      pending = null;
      sock.destroy();
    },
  };
}

function authHeader(challenges, { username, password, method, uri, count = 1 }) {
  const digest = challenges.find((c) => /^digest\s/i.test(c));
  if (digest) {
    const p = {};
    for (const m of digest.replace(/^digest\s+/i, '').matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]*))/g)) p[m[1].toLowerCase()] = m[2] ?? m[3];
    const qop = p.qop ? p.qop.split(',').map((x) => x.trim()).find((x) => x === 'auth') ?? null : null;
    const ha1 = md5(`${username}:${p.realm}:${password}`);
    const ha2 = md5(`${method}:${uri}`);
    let response;
    let extra = '';
    if (qop) {
      const cnonce = crypto.randomBytes(8).toString('hex');
      const nc = count.toString(16).padStart(8, '0');
      response = md5(`${ha1}:${p.nonce}:${nc}:${cnonce}:${qop}:${ha2}`);
      extra = `, qop=${qop}, nc=${nc}, cnonce="${cnonce}"`;
    } else {
      response = md5(`${ha1}:${p.nonce}:${ha2}`);
    }
    const opaque = p.opaque ? `, opaque="${p.opaque}"` : '';
    return `Digest username="${username}", realm="${p.realm}", nonce="${p.nonce}", uri="${uri}", response="${response}"${extra}${opaque}`;
  }
  if (challenges.some((c) => /^basic/i.test(c))) return `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
  return null;
}

function friendly(e) {
  const c = e?.code;
  if (c === 'ETIMEDOUT' || c === 'ESOCKETTIMEDOUT') return 'No responde (tiempo agotado)';
  if (c === 'ECONNREFUSED') return 'Conexión rechazada';
  if (c === 'ENOTFOUND' || c === 'EAI_AGAIN') return 'No se encontró el host';
  if (c === 'EHOSTUNREACH' || c === 'ENETUNREACH') return 'Host inalcanzable';
  if (c === 'ECONNRESET' || c === 'ECLOSED') return 'La cámara cerró la conexión';
  return String(e?.message ?? e).slice(0, 200);
}

/**
 * DESCRIBE a una URL RTSP (sin credenciales embebidas). Nunca lanza.
 * Devuelve { ok:true, video, audio } o { ok:false, message, status?, authRejected?, code? } (authRejected = rechazó las
 * credenciales o las pide y no hay).
 */
export async function describeRtsp(url, { username = '', password = '', timeoutMs = RTSP_TIMEOUT_MS } = {}) {
  const parsed = parseRtspUrl(url);
  if (parsed.error) return { ok: false, message: parsed.error };
  const { host, port } = parsed.value;
  const uri = parsed.value.url;
  const secure = new URL(uri).protocol === 'rtsps:';
  const t0 = Date.now();
  const left = () => Math.max(1000, timeoutMs - (Date.now() - t0));
  const build = (cseq, auth) =>
    `DESCRIBE ${uri} RTSP/1.0\r\nCSeq: ${cseq}\r\nUser-Agent: OmniGuard\r\nAccept: application/sdp\r\n${auth ? `Authorization: ${auth}\r\n` : ''}\r\n`;
  const conn = rtspConnection({ host, port, secure });
  let credentialsSent = false;
  try {
    let res = await conn.request(build(1), left());
    if (res.status === 401) {
      const auth = username ? authHeader(res.authenticate, { username, password, method: 'DESCRIBE', uri }) : null;
      if (!auth) return { ok: false, status: 401, authRejected: !username, message: username ? 'La cámara pide un método de autenticación no soportado' : 'La cámara pide usuario y clave' };
      // Mismo socket: el nonce suele valer solo para esta conexión.
      credentialsSent = true;
      res = await conn.request(build(2, auth), left());
      // Varias cámaras HiSilicon/Yoosee responden 400 (no 401) cuando la clave no coincide.
      if (res.status === 401 || res.status === 400)
        return { ok: false, status: res.status, authRejected: true, message: `Usuario o clave incorrectos (la cámara respondió ${res.status})` };
    }
    if (res.status === 404) return { ok: false, status: 404, message: 'Ruta no encontrada (404)' };
    if (res.status === 403) return { ok: false, status: 403, message: 'Acceso denegado (403)' };
    if (res.status !== 200) return { ok: false, status: res.status, message: `Respuesta RTSP inesperada: ${res.status} ${res.statusText}`.trim() };
    const sdp = parseSdp(res.body);
    if (!sdp.video && !sdp.audio) return { ok: false, status: 200, message: 'La cámara respondió sin streams de video' };
    return { ok: true, status: 200, ...sdp };
  } catch (e) {
    // credentialsSent: el puerto sí contestó; se cortó o demoró al revisar la clave (muchas cámaras demoran el rechazo a propósito).
    return { ok: false, code: e?.code, credentialsSent, message: friendly(e) };
  } finally {
    conn.close();
  }
}

// ---------- Prueba de transporte (TCP intercalado o UDP) ----------

/** a=control de la sesión y del primer video del SDP. */
function sdpControls(sdp) {
  const out = { session: null, video: null };
  let section = 'session';
  let videoSeen = false;
  for (const line of String(sdp ?? '').split(/\r?\n/)) {
    const m = /^m=(\w+)/.exec(line.trim());
    if (m) {
      section = m[1] === 'video' && !videoSeen ? 'video' : 'other';
      if (section === 'video') videoSeen = true;
      continue;
    }
    const a = /^a=control:\s*(\S+)/i.exec(line.trim());
    if (a && section !== 'other') out[section] = a[1];
  }
  return { ...out, hasVideo: videoSeen };
}

export function resolveControl(base, control) {
  if (!control || control === '*') return base;
  if (/^rtsps?:\/\//i.test(control)) return control;
  if (control.startsWith('/')) return `${/^rtsps?:\/\/[^/]+/i.exec(base)?.[0] ?? base}${control}`;
  return base.endsWith('/') ? `${base}${control}` : `${base}/${control}`;
}

const isRtp = (b) => b.length >= 12 && b[0] >> 6 === 2;

/** Dos sockets UDP en puertos libres consecutivos (par para RTP, impar para RTCP). */
async function udpPair(family) {
  const bind = (port) =>
    new Promise((resolve, reject) => {
      const s = dgram.createSocket(family);
      s.once('error', (e) => {
        s.close();
        reject(e);
      });
      s.bind(port, () => {
        s.removeAllListeners('error');
        s.on('error', () => {});
        resolve(s);
      });
    });
  for (let i = 0; i < 20; i++) {
    const port = 20000 + 2 * crypto.randomInt(20000);
    let rtp = null;
    try {
      rtp = await bind(port);
      return { rtp, rtcp: await bind(port + 1), port };
    } catch {
      rtp?.close();
    }
  }
  throw new Error('Sin puertos UDP libres');
}

/** Un intento DESCRIBE+SETUP+PLAY. Devuelve 'ok' (llegó RTP), 'no' (ese transporte no sirve) o 'fail' (no se puede probar). */
async function tryTransport(url, mode, { username, password, stepMs, packetMs, deadline }) {
  const parsed = parseRtspUrl(url);
  if (parsed.error) return 'fail';
  const { host, port, url: uri } = parsed.value;
  const secure = new URL(uri).protocol === 'rtsps:';
  let got = false;
  let notify = () => {};
  const arrived = () => {
    got = true;
    notify();
  };
  let channel = 0;
  const conn = rtspConnection({
    host,
    port,
    secure,
    onFrame: (ch, payload) => mode === 'tcp' && ch === channel && isRtp(payload) && arrived(),
  });
  let cseq = 0;
  let challenges = null;
  let count = 0;
  let session = null;
  let aggregate = uri;
  let pair = null;
  const request = async (method, target, headers = [], timeoutMs = stepMs) => {
    const send = () => {
      const auth = challenges && username ? authHeader(challenges, { username, password, method, uri: target, count: ++count }) : null;
      const lines = [`${method} ${target} RTSP/1.0`, `CSeq: ${++cseq}`, 'User-Agent: OmniGuard', ...headers];
      if (session) lines.push(`Session: ${session}`);
      if (auth) lines.push(`Authorization: ${auth}`);
      return conn.request(`${lines.join('\r\n')}\r\n\r\n`, Math.max(500, Math.min(timeoutMs, deadline - Date.now())));
    };
    let res = await send();
    if (res.status === 401 && username && res.authenticate.length) {
      challenges = res.authenticate; // el nonce vale para esta conexión
      count = 0;
      res = await send();
    }
    return res;
  };
  try {
    const d = await request('DESCRIBE', uri, ['Accept: application/sdp']);
    if (d.status !== 200) return 'fail';
    const c = sdpControls(d.body);
    if (!c.hasVideo) return 'fail';
    const base = d.headers['content-base'] || d.headers['content-location'] || uri;
    aggregate = resolveControl(base, c.session);
    const track = resolveControl(base, c.video);
    let transport = 'RTP/AVP/TCP;unicast;interleaved=0-1';
    if (mode === 'udp') {
      pair = await udpPair(host.startsWith('[') || net.isIPv6(host) ? 'udp6' : 'udp4');
      transport = `RTP/AVP;unicast;client_port=${pair.port}-${pair.port + 1}`;
    }
    const s = await request('SETUP', track, [`Transport: ${transport}`]);
    if (s.status !== 200) return s.status === 461 || s.status === 400 ? 'no' : 'fail';
    session = String(s.headers.session ?? '').split(';')[0].trim() || null;
    const answer = String(s.headers.transport ?? '');
    if (mode === 'tcp') {
      if (answer && !/interleaved|RTP\/AVP\/TCP/i.test(answer)) return 'no';
      channel = Number(/interleaved=(\d+)/i.exec(answer)?.[1] ?? 0);
    } else {
      if (/interleaved|RTP\/AVP\/TCP/i.test(answer)) return 'no';
      const from = String(conn.remoteAddress() ?? '').replace(/^::ffff:/, '');
      pair.rtp.on('message', (msg, r) => r.address.replace(/^::ffff:/, '') === from && isRtp(msg) && arrived());
      // Un paquete vacío hacia los puertos de la cámara abre el paso en el cortafuegos local para la respuesta.
      const server = /server_port=(\d+)(?:-(\d+))?/i.exec(answer);
      if (server && from) {
        const punch = Buffer.alloc(4);
        punch[0] = 0x80;
        pair.rtp.send(punch, Number(server[1]), from, () => {});
        if (server[2]) pair.rtcp.send(punch, Number(server[2]), from, () => {});
      }
    }
    const p = await request('PLAY', aggregate, ['Range: npt=0.000-']).catch(() => null);
    if (!got && (!p || p.status !== 200)) return 'no';
    if (!got) {
      let timer;
      await new Promise((resolve) => {
        notify = resolve;
        timer = setTimeout(resolve, Math.max(500, Math.min(packetMs, deadline - Date.now())));
      });
      clearTimeout(timer);
    }
    return got ? 'ok' : 'no';
  } catch {
    return session ? 'no' : 'fail';
  } finally {
    if (session) await request('TEARDOWN', aggregate, [], 700).catch(() => {});
    conn.close();
    pair?.rtp.close();
    pair?.rtcp.close();
  }
}

/**
 * ¿Por qué transporte entrega video la cámara? 'tcp', 'udp' o null (no se pudo comprobar). Espera un paquete RTP real.
 * Nunca lanza ni registra credenciales.
 */
export async function probeTransport(url, { username = '', password = '', stepMs = 3000, packetMs = 4000, budgetMs = 10_000 } = {}) {
  const opts = { username, password, stepMs, packetMs, deadline: Date.now() + budgetMs };
  const tcp = await tryTransport(url, 'tcp', opts);
  if (tcp === 'ok') return 'tcp';
  if (tcp === 'fail' || /^rtsps:/i.test(url)) return null;
  return (await tryTransport(url, 'udp', opts)) === 'ok' ? 'udp' : null;
}

/**
 * Prueba la cámara RTSP (fila de la DB): principal y secundario si existe.
 * Devuelve { main, sub, warnings } donde cada uno es el resultado de describeRtsp (o null).
 */
export async function testRtspCamera(row, profiles) {
  let password = '';
  if (row.password) {
    try {
      password = decryptSecret(row.password);
    } catch {
      return { error: 'No se pudo descifrar la contraseña guardada (¿cambió el secreto del servidor?). Vuelva a guardarla.' };
    }
  }
  const main = profiles.find((p) => p.role === 'main');
  const sub = profiles.find((p) => p.role === 'sub');
  const opts = { username: row.username || '', password };
  const [rm, rs] = await Promise.all([main?.uri ? describeRtsp(main.uri, opts) : null, sub?.uri ? describeRtsp(sub.uri, opts) : null]);
  const warnings = [];
  for (const [label, r] of [['Principal', rm], ['Secundario', rs]]) {
    if (r?.ok && r.video?.codec === 'H265') warnings.push(`${label}: video H.265, puede no verse en vivo en el navegador.`);
  }
  return { main: rm, sub: rs, warnings };
}
