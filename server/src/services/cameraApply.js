import { db, audit, now, logCameraStatus } from '../db.js';
import { emitConfig } from '../realtime.js';
import { probeCamera, passwordOf } from './video.js';
import { syncCamera, streamsOf, transportOf, nodeSupportsUdp, NVR_UDP_MESSAGE } from './mediamtx.js';
import { probeTransport } from './rtsp.js';
import { preferLive } from './cameraDetect.js';
import { dropCamera } from './ptz.js';
import { learnMac } from './cameraMac.js';
import { normToken } from '../tokenNorm.js';

// Aplica resultados de detección / lectura ONVIF a una cámara guardada y asigna los streams automáticamente.

/** Perfiles guardados a partir de los streams detectados (sin credenciales en las URL). */
export function profilesFromDetection(result) {
  return result.streams.map((s) => ({
    token: String(s.token),
    name: s.name ?? String(s.token),
    ...(result.method === 'rtsp' ? { role: s.role } : {}),
    encoding: s.codec ?? null,
    width: s.width ?? null,
    height: s.height ?? null,
    fps: s.fps ?? null,
    ...(result.method === 'rtsp' ? { audio: s.audio ?? null } : {}),
    uri: s.url,
  }));
}

/** Perfil de visualización = sub (o principal); grabación = principal. `preserve`: mantiene los tokens guardados si siguen existiendo. */
export function chooseTokens(result, { liveToken, recordToken, cur = null } = {}) {
  const tokens = new Set(result.streams.map((s) => normToken(s.token)));
  const main = normToken(result.streams.find((s) => s.role === 'main')?.token ?? result.streams[0]?.token);
  const sub = normToken(result.streams.find((s) => s.role === 'sub')?.token);
  const ok = (t) => {
    const n = normToken(t);
    return n != null && tokens.has(n) ? n : null;
  };
  // La guardada no se conserva para ver en vivo si es MJPEG o MPEG-4 y la cámara ofrece otra que sí se puede mostrar.
  const usable = new Set(preferLive(result.streams, (s) => s.codec).map((s) => normToken(s.token)));
  const saved = ok(cur?.live);
  const live = ok(liveToken) ?? (usable.has(saved) ? saved : null) ?? sub ?? main;
  const rec = ok(recordToken) ?? ok(cur?.record) ?? main;
  return { live, rec };
}

const presetsColumn = (ptz) => (ptz?.supported && ptz.presets != null ? (ptz.presets ? 1 : 0) : null);

/** Datos de una detección listos para columnas de la tabla cameras. */
export function columnsFromDetection(result, choice = {}) {
  const profiles = profilesFromDetection(result);
  const { live, rec } = chooseTokens(result, choice);
  const uriOf = (t) => profiles.find((p) => p.token === (t == null ? t : String(t)))?.uri ?? null;
  const isOnvif = result.method === 'onvif';
  return {
    protocol: result.method,
    port: isOnvif ? result.onvifPort : result.rtspPort,
    onvif_port: result.onvifPort ?? null,
    profiles: JSON.stringify(profiles),
    live_profile_token: live,
    record_profile_token: rec,
    live_uri: uriOf(live),
    record_uri: uriOf(rec),
    ptz_supported: result.ptz?.supported ? 1 : 0,
    ptz_profile_token: result.ptz?.supported && result.ptz.profileToken != null ? String(result.ptz.profileToken) : null,
    ptz_xaddr: result.ptz?.supported ? result.ptz.xaddr : null,
    ptz_presets: presetsColumn(result.ptz),
    // Sin prueba de transporte concluyente se conserva el que tenía; el usuario solo si se completó por omisión.
    ...(result.rtspTransport ? { rtsp_transport: result.rtspTransport } : {}),
    ...(result.username ? { username: result.username } : {}),
    manufacturer: result.device?.manufacturer ?? null,
    model: result.device?.model ?? null,
    firmware: result.device?.firmware ?? null,
    serial: result.device?.serial ?? null,
    detected_at: now(),
  };
}

/** Guarda una detección en una cámara existente (re-detección o alta con detección previa). Devuelve nada; sincroniza MediaMTX. */
export function applyDetection(id, result, { userId = null, preserve = true, name = null, liveToken, recordToken, log = true } = {}) {
  const row = db.prepare('SELECT id, name, live_profile_token, record_profile_token, manufacturer, model, firmware, serial, nvr_id, rtsp_transport FROM cameras WHERE id = ?').get(id);
  if (!row) return false;
  const cols = columnsFromDetection(result, {
    liveToken,
    recordToken,
    cur: preserve ? { live: row.live_profile_token, record: row.record_profile_token } : null,
  });
  // Su NVR no admite UDP: se deja el transporte anterior y se avisa (no se rompe la detección).
  if (cols.rtsp_transport === 'udp' && row.rtsp_transport !== 'udp' && row.nvr_id && !nodeSupportsUdp(row.nvr_id)) {
    delete cols.rtsp_transport;
    result.rtspTransport = row.rtsp_transport;
    result.warnings?.push(NVR_UDP_MESSAGE);
  }
  cancelAutoTransport(id);
  // Sin datos de dispositivo (RTSP sin ONVIF) se conservan los que ya había.
  for (const k of ['manufacturer', 'model', 'firmware', 'serial']) if (cols[k] == null) cols[k] = row[k];
  const keys = Object.keys(cols);
  db.prepare(`UPDATE cameras SET ${keys.map((k) => `${k}=?`).join(', ')}, status='online', last_error=NULL, last_check=? WHERE id=?`).run(
    ...keys.map((k) => cols[k]),
    now(),
    id
  );
  logCameraStatus(id, 'online');
  dropCamera(id);
  syncCamera(id);
  learnMac(id, { onvif: false });
  emitConfig({ module: 'video', entity: 'camera', id, action: 'updated', by: null });
  if (log) {
    audit(userId, 'camera_detected', {
      id,
      name: name ?? row.name,
      method: result.method,
      streams: result.streams.length,
      ptz: !!result.ptz?.supported,
    });
  }
  return true;
}

const px = (p) => (p.width ?? 0) * (p.height ?? 0);

/**
 * Lectura ONVIF de una cámara guardada (protocolo onvif): perfiles, URIs, PTZ. Asigna visualización = menor resolución y
 * grabación = mayor resolución cuando faltan (conserva las elegidas si siguen existiendo). Lanza si la cámara no responde.
 */
export async function probeOnvifAndStore(row) {
  const info = await probeCamera(row);
  // MJPEG y MPEG-4 no se pueden ver en vivo: solo se asignan si la cámara no ofrece otros.
  const usable = preferLive(info.profiles, (p) => p.encoding);
  const sorted = [...usable].sort((a, b) => px(a) - px(b));
  const keep = (t) => {
    const n = normToken(t);
    return n != null && info.profiles.some((p) => normToken(p.token) === n) ? n : null;
  };
  const keptLive = keep(row.live_profile_token);
  const live = (keptLive != null && usable.some((p) => normToken(p.token) === keptLive) ? keptLive : null) ?? (sorted[0] ? String(sorted[0].token) : null);
  const rec = keep(row.record_profile_token) ?? (sorted.length ? String(sorted[sorted.length - 1].token) : null);
  const uriOf = (t) => info.profiles.find((p) => String(p.token) === String(t))?.uri ?? null;
  const ptz = info.ptz ?? { supported: false };
  db.prepare(
    `UPDATE cameras SET manufacturer=?, model=?, firmware=?, serial=?, profiles=?, live_profile_token=?,
       record_profile_token=?, live_uri=?, record_uri=?, ptz_supported=?, ptz_profile_token=?, ptz_xaddr=?, ptz_presets=?,
       status='online', last_error=NULL, last_check=? WHERE id=?`
  ).run(
    info.manufacturer, info.model, info.firmware, info.serial, JSON.stringify(info.profiles), live, rec, uriOf(live), uriOf(rec),
    ptz.supported ? 1 : 0, ptz.supported && ptz.profileToken != null ? String(ptz.profileToken) : null, ptz.supported ? ptz.xaddr : null, presetsColumn(ptz), now(), row.id
  );
  logCameraStatus(row.id, 'online');
  dropCamera(row.id);
  syncCamera(row.id);
  learnMac(row.id, { onvif: false });
  return { info };
}

// ---------- Transporte "Automático" ----------

const autoSeq = new Map(); // id -> generación; una elección posterior anula la prueba en curso

export function cancelAutoTransport(id) {
  autoSeq.set(Number(id), (autoSeq.get(Number(id)) ?? 0) + 1);
}

/** Prueba en segundo plano qué transporte entrega video y lo guarda. Mientras tanto se conserva el actual. Nunca lanza. */
export async function autoTransport(id) {
  cancelAutoTransport(id);
  const seq = autoSeq.get(Number(id));
  try {
    const row = db.prepare('SELECT * FROM cameras WHERE id = ?').get(id);
    const uri = row && streamsOf(row).main?.uri;
    if (!uri) return;
    const found = await probeTransport(uri, { username: row.username || '', password: passwordOf(row) });
    const cur = db.prepare('SELECT nvr_id, rtsp_transport FROM cameras WHERE id = ?').get(id);
    if (!cur || autoSeq.get(Number(id)) !== seq) return;
    let warning = null;
    if (!found) warning = `Transporte automático: no se pudo comprobar la recepción de video; se mantiene ${transportOf(cur).toUpperCase()}.`;
    else if (found === 'udp' && cur.rtsp_transport !== 'udp' && cur.nvr_id && !nodeSupportsUdp(cur.nvr_id)) warning = NVR_UDP_MESSAGE;
    if (warning) db.prepare('UPDATE cameras SET last_error=? WHERE id=?').run(warning, id);
    else if (found === cur.rtsp_transport) return;
    else {
      db.prepare('UPDATE cameras SET rtsp_transport=? WHERE id=?').run(found, id);
      syncCamera(id);
    }
    emitConfig({ module: 'video', entity: 'camera', id: Number(id), action: 'updated', by: null });
  } catch {
    /* la cámara se eliminó o su contraseña no se puede leer */
  }
}

export function markCameraError(id, msg) {
  db.prepare(`UPDATE cameras SET status='error', last_error=?, last_check=? WHERE id=?`).run(msg, now(), id);
  logCameraStatus(id, 'error');
}

// ---------- Asignación automática ----------

const RETRY_MS = 10 * 60 * 1000;
const lastTry = new Map(); // id -> ts
const inflight = new Set();

/** Intenta (una vez cada 10 min por cámara) leer los perfiles de cámaras ONVIF sin perfil de visualización o grabación. */
export async function autoAssignMissing() {
  const rows = db
    .prepare(`SELECT * FROM cameras WHERE protocol = 'onvif' AND (live_profile_token IS NULL OR record_profile_token IS NULL)`)
    .all();
  for (const row of rows) {
    if (inflight.has(row.id) || Date.now() - (lastTry.get(row.id) ?? 0) < RETRY_MS) continue;
    await autoAssignOne(row);
  }
}

/** Lectura automática de una cámara ONVIF (alta sin detección o perfiles faltantes). Nunca lanza. */
export async function autoAssignOne(row) {
  if (inflight.has(row.id)) return false;
  inflight.add(row.id);
  lastTry.set(row.id, Date.now());
  try {
    await probeOnvifAndStore(row);
    emitConfig({ module: 'video', entity: 'camera', id: row.id, action: 'updated', by: null });
    return true;
  } catch (e) {
    markCameraError(row.id, String(e?.message ?? e).slice(0, 300));
    emitConfig({ module: 'video', entity: 'camera', id: row.id, action: 'updated', by: null });
    return false;
  } finally {
    inflight.delete(row.id);
  }
}

let timer = null;
export function startAutoAssign() {
  const tick = () => autoAssignMissing().catch(() => {});
  setTimeout(tick, 5000).unref?.();
  timer = setInterval(tick, 60_000);
  timer.unref?.();
}
