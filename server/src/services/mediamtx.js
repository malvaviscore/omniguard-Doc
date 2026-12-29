import crypto from 'node:crypto';
import { db } from '../db.js';
import { config } from '../config.js';
import { decryptSecret } from '../secrets.js';
import { normToken } from '../tokenNorm.js';
import { agentRequest } from './nvrClient.js';
import { getVideoSettings, isRecording } from './videoSettings.js';
import { autoDays, DEFAULT_RETENTION_DAYS } from './retentionAuto.js';

// Integración con MediaMTX (binario aparte): hasta dos "paths" por cámara, bajo demanda:
//   cam<id>  = calidad principal (perfil de mayor resolución / de grabación)
//   cam<id>s = calidad liviana (perfil de visualización, menor resolución); solo si la cámara tiene dos perfiles distintos.
// Las credenciales de la cámara se descifran aquí y viajan solo servidor -> MediaMTX (loopback).

const PATH_RE = /^cam\d+s?$/;
export const pathFor = (id) => `cam${id}`;
export const subPathFor = (id) => `cam${id}s`;
/** cam<id>a / cam<id>sa: otro stream de la cámara, en H.264, para los equipos que no pueden mostrar el elegido (altStream.js). */
export const altPathFor = (id, quality) => `${quality === 'main' ? pathFor(id) : subPathFor(id)}a`;
const ALT_RE = /^cam(\d+)s?a$/;
/**
 * cam12s -> cam12 (path principal de la misma cámara). También las rutas de conversión (services/transcode.js):
 * cam12c, cam12sc, cam12n y cam12sn. PATH_RE no las incluye, así que la sincronización no las borra.
 */
export const basePath = (p) => String(p).replace(/^(cam\d+)(?:s?[cna]|s)$/, '$1');

const pixels = (p) => (p?.width ?? 0) * (p?.height ?? 0);

/**
 * Elige los streams de una cámara. Acepta la fila de la DB (snake_case) o la cámara ya formateada (camelCase).
 * Devuelve { main, sub } con { uri, width, height, codec } (sub = null si no hay una segunda calidad distinta).
 * main = el de mayor resolución entre el perfil de grabación y el de visualización; sub = el otro.
 * Si los perfiles traen `role` ('main'/'sub', cámaras RTSP directo) se respeta ese rol.
 */
export function streamsOf(r) {
  let profiles = r.profiles ?? [];
  if (typeof profiles === 'string') {
    try {
      profiles = JSON.parse(profiles);
    } catch {
      profiles = [];
    }
  }
  if (!Array.isArray(profiles)) profiles = [];
  const liveTok = r.live_profile_token ?? r.liveProfileToken ?? null;
  const recTok = r.record_profile_token ?? r.recordProfileToken ?? null;
  const liveUri = r.live_uri ?? r.liveUri ?? null;
  const recUri = r.record_uri ?? r.recordUri ?? null;
  const shape = (p, uri) => ({ uri, width: p?.width ?? null, height: p?.height ?? null, codec: p?.encoding ?? null });
  const lt = normToken(liveTok);
  const rt = normToken(recTok);
  const livePr = lt == null ? undefined : profiles.find((p) => normToken(p.token) === lt);
  const recPr = rt == null ? undefined : profiles.find((p) => normToken(p.token) === rt);
  const live = liveUri ? shape(livePr, liveUri) : null;
  const rec = recUri ? shape(recPr, recUri) : null;
  if (!live && !rec) return { main: null, sub: null };
  if (!live) return { main: rec, sub: null };
  if (!rec || rec.uri === live.uri) return { main: live, sub: null };
  // Perfiles con rol explícito (cámaras RTSP directo): main = principal y sub = secundario aunque la resolución sea desconocida.
  if (livePr?.role || recPr?.role) {
    const liveIsSub = livePr?.role === 'sub' || recPr?.role === 'main';
    return liveIsSub ? { main: rec, sub: live } : { main: live, sub: rec };
  }
  const pl = pixels(live);
  const pr = pixels(rec);
  if (pl === pr) return { main: rec, sub: null }; // misma resolución (o desconocida): no vale la pena una segunda calidad
  return pr > pl ? { main: rec, sub: live } : { main: live, sub: rec };
}

const log = (...a) => console.log('[mediamtx]', ...a);
let lastOk = null; // para no repetir el mismo error en cada ciclo

export async function mtx(method, url, body) {
  const res = await fetch(`${config.mediamtxApi}${url}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error(`HTTP ${res.status} ${text.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json().catch(() => null);
}

const TRACK_CODEC = { H264: 'H264', H265: 'H265', AV1: 'AV1', VP8: 'VP8', VP9: 'VP9', 'M-JPEG': 'JPEG' };
/** Códec de video que la cámara entrega de verdad, según MediaMTX (null si todavía no se sabe). */
export function videoCodecOf(item) {
  const names = [...(item.tracks2 ?? []).map((t) => t?.codec), ...(item.tracks ?? [])];
  return names.map((n) => TRACK_CODEC[n]).find(Boolean) ?? null;
}

/**
 * Estado en vivo de las paths del MediaMTX local: Map nombre -> { ready, bytesReceived, readers }.
 * null = estado desconocido (MediaMTX no respondió). Nunca lanza.
 */
export async function runtimePaths() {
  try {
    const out = new Map();
    for (let page = 0; ; page++) {
      const r = await mtx('GET', `/v3/paths/list?page=${page}&itemsPerPage=500`);
      if (!Array.isArray(r?.items)) return null;
      for (const it of r.items) out.set(it.name, { ready: !!it.ready, bytesReceived: Number(it.bytesReceived) || 0, readers: it.readers?.length ?? 0, codec: videoCodecOf(it) });
      if (page + 1 >= (r.pageCount ?? 1)) return out;
    }
  } catch {
    return null;
  }
}

/** URI RTSP con credenciales insertadas (solo para MediaMTX). null si la cámara no tiene live_uri. */
export function sourceFor(row, uri = row.live_uri) {
  if (!uri) return null;
  let u;
  try {
    u = new URL(uri);
  } catch {
    return null;
  }
  if (!/^rtsps?:$/.test(u.protocol)) return null;
  if (row.username && !u.username) {
    let password = '';
    if (row.password) {
      try {
        password = decryptSecret(row.password);
      } catch {
        log(`cámara #${row.id}: no se pudo descifrar la contraseña`);
      }
    }
    u.username = row.username; // el setter codifica los caracteres especiales
    u.password = password;
  }
  return u.toString();
}

const CAM_COLS = 'id, username, password, live_uri, record_uri, profiles, live_profile_token, record_profile_token, nvr_id, record_mode, retention_days, rtsp_transport';

/** Transporte RTSP de una cámara (fila de la DB o ya formateada). */
export const transportOf = (row) => ((row?.rtsp_transport ?? row?.rtspTransport) === 'udp' ? 'udp' : 'tcp');

export { DEFAULT_RETENTION_DAYS };

/** Duración de MediaMTX ("15d", "360h", "1h0m0s", "10m") en segundos; NaN si no se entiende. */
export function durationSec(s) {
  const str = String(s ?? '').trim();
  if (!str) return NaN;
  const re = /(\d+(?:\.\d+)?)(ms|d|h|m|s)/g;
  const mult = { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400 };
  let total = 0;
  let used = 0;
  for (const m of str.matchAll(re)) {
    total += Number(m[1]) * mult[m[2]];
    used += m[0].length;
  }
  return used === str.length ? total : NaN;
}

// Pausa de la grabación LOCAL por disco casi lleno. Solo en memoria: no cambia record_mode ni la configuración guardada.
let recordingPaused = false;
export function setRecordingPaused(v) {
  recordingPaused = !!v;
}

const retentionOf = (row, fallback = DEFAULT_RETENTION_DAYS) => {
  const d = Number(row.retention_days);
  return Number.isInteger(d) && d >= 1 ? d : fallback;
};

/** Campos de grabación de MediaMTX (fMP4, segmentos de 10 min, borrado por retención). */
export const recordConf = (days) => ({
  record: true,
  recordFormat: 'fmp4',
  recordPartDuration: '1s',
  recordSegmentDuration: '10m',
  recordDeleteAfter: `${Math.max(1, days) * 24}h`,
});

/**
 * Configuración de una path en el MediaMTX local. `record` solo en el path principal (cam<id>): grabar exige
 * mantener la cámara conectada (sin "bajo demanda"); sin grabación se conecta solo cuando alguien mira.
 */
const confOf = (row, uri, record = false, alwaysOn = false, paused = false) => {
  // Sin retención propia: la calculada según el almacenamiento (retentionAuto); hasta el primer cálculo, 15 días.
  const days = retentionOf(row, autoDays() ?? DEFAULT_RETENTION_DAYS);
  const source = sourceFor(row, uri);
  if (!source) return null;
  // Disco casi lleno (diskMonitor): solo se apaga `record`; la retención y el resto quedan igual.
  const rtspTransport = transportOf(row);
  if (record) return { source, sourceOnDemand: false, rtspTransport, ...recordConf(days), record: !paused };
  // Sin grabar también se envía la retención: si falta, MediaMTX aplica 1d y borra el historial ya grabado.
  return { source, sourceOnDemand: !alwaysOn, rtspTransport, record: false, recordDeleteAfter: recordConf(days).recordDeleteAfter };
};

/** Configuración deseada por path de una cámara: { cam<id>: conf, cam<id>s?: conf }. Vacío si no hay stream. */
export function confsFor(row, { quickStart = getVideoSettings().quickStart, centralNvr = getVideoSettings().centralNvr, paused = recordingPaused } = {}) {
  const { main, sub } = streamsOf(row);
  const out = {};
  const m = main && confOf(row, main.uri, isRecording(row, centralNvr), false, paused);
  if (!m) return out;
  out[pathFor(row.id)] = m;
  // "Inicio rápido": la calidad SD queda siempre conectada (la principal solo si graba; sin SD, la principal sigue a demanda).
  const s = sub && confOf(row, sub.uri, false, quickStart);
  if (s) out[subPathFor(row.id)] = s;
  return out;
}

/** ¿La path existente en MediaMTX ya tiene lo que se quiere? (compara solo lo estable: no reemplazar sin necesidad, corta la grabación). */
function sameConf(cur, conf) {
  if (cur.source !== conf.source || cur.rtspTransport !== conf.rtspTransport) return false;
  if (!!cur.sourceOnDemand !== !!conf.sourceOnDemand) return false;
  if (!!cur.record !== !!conf.record) return false;
  // La retención se compara siempre (también sin grabar): corrige las paths que quedaron con el 1d por defecto.
  if (durationSec(cur.recordDeleteAfter) !== durationSec(conf.recordDeleteAfter)) return false;
  return true;
}

async function deletePath(name) {
  try {
    await mtx('DELETE', `/v3/config/paths/delete/${name}`);
  } catch (e) {
    if (e.status !== 404) log(`no se pudo eliminar ${name}: ${e.message}`);
  }
}

const deleteAltPaths = async (id) => {
  for (const q of ['main', 'sub']) await deletePath(altPathFor(id, q));
};

// ---------- Nodos NVR ----------

/** Descripción para el agente de un nodo: { cam<id>: { source, record, retentionDays, alwaysOn } } (la sub-calidad nunca graba; alwaysOn = inicio rápido). */
export function nodeDescsFor(row, node, { quickStart = getVideoSettings().quickStart } = {}) {
  const { main, sub } = streamsOf(row);
  const out = {};
  const mSource = main && sourceFor(row, main.uri);
  if (!mSource) return out;
  out[pathFor(row.id)] = { source: mSource, record: row.record_mode !== 'off', retentionDays: retentionOf(row, node?.default_retention_days ?? DEFAULT_RETENTION_DAYS), alwaysOn: false };
  const sSource = sub && sourceFor(row, sub.uri);
  if (sSource) out[subPathFor(row.id)] = { source: sSource, record: false, retentionDays: retentionOf(row, node?.default_retention_days ?? DEFAULT_RETENTION_DAYS), alwaysOn: quickStart };
  // Solo se envía si no es TCP: así los agentes anteriores a 1.23.1 reciben exactamente lo de siempre.
  if (transportOf(row) === 'udp') for (const d of Object.values(out)) d.transport = 'udp';
  return out;
}

export const sourceHash = (source) => crypto.createHash('sha256').update(String(source)).digest('hex');

// ---------- Capacidades del agente ----------

export const NVR_UDP_MESSAGE = 'Actualice este NVR a la versión 1.23.1 para usar cámaras por UDP.';

/** ¿El agente del nodo admite elegir transporte? Según lo último que informó (también si está sin conexión). */
export function nodeSupportsUdp(nodeOrId) {
  const id = typeof nodeOrId === 'object' ? nodeOrId?.id : nodeOrId;
  try {
    return JSON.parse(db.prepare('SELECT features FROM nvr_nodes WHERE id = ?').get(id)?.features ?? '[]').includes('rtspTransport');
  } catch {
    return false;
  }
}

const nodeById = (id) => db.prepare('SELECT * FROM nvr_nodes WHERE id = ?').get(id);
const nodeLogged = new Map(); // id -> true si el último ciclo salió bien (para no repetir el mismo error)

/** Ejecuta fn sobre los elementos con a lo sumo `limit` en paralelo. */
async function pool(items, limit, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const it = items[i++];
      await fn(it);
    }
  });
  await Promise.all(workers);
}

async function putNodePath(node, path, desc) {
  await agentRequest(node, 'PUT', `/cameras/${path}`, { json: desc });
}
async function deleteNodePath(node, path) {
  try {
    await agentRequest(node, 'DELETE', `/cameras/${path}`);
  } catch (e) {
    if (e.status !== 404) throw e;
  }
}

/** Reconcilia un nodo: lo que graba/sirve el agente contra las cámaras asignadas. Nunca lanza. */
export async function syncNode(nodeOrId) {
  const node = typeof nodeOrId === 'object' ? nodeOrId : nodeById(nodeOrId);
  if (!node) return;
  try {
    const listed = await agentRequest(node, 'GET', '/cameras');
    const have = new Map((listed?.cameras ?? []).map((c) => [c.path, c]));
    const rows = db.prepare(`SELECT ${CAM_COLS} FROM cameras WHERE nvr_id = ?`).all(node.id);
    const want = new Map();
    for (const row of rows) for (const [p, d] of Object.entries(nodeDescsFor(row, node))) want.set(p, d);
    const todo = [];
    const udpOk = nodeSupportsUdp(node);
    for (const [p, d] of want) {
      const cur = have.get(p);
      // La retención importa aunque no grabe (protege lo ya grabado). Un agente viejo que no la informe no provoca reenvíos en bucle.
      if (!cur || cur.sourceHash !== sourceHash(d.source) || !!cur.record !== d.record || (cur.retentionDays != null && cur.retentionDays !== d.retentionDays) || ('alwaysOn' in cur && !!cur.alwaysOn !== !!d.alwaysOn) || (udpOk && (cur.transport ?? 'tcp') !== (d.transport ?? 'tcp'))) todo.push(() => putNodePath(node, p, d));
    }
    for (const p of have.keys()) if (PATH_RE.test(p) && !want.has(p)) todo.push(() => deleteNodePath(node, p));
    await pool(todo, 6, (f) => f());
    if (nodeLogged.get(node.id) !== true) log(`NVR "${node.name}" sincronizado (${rows.length} cámaras)`);
    nodeLogged.set(node.id, true);
  } catch (e) {
    if (nodeLogged.get(node.id) !== false) log(`NVR "${node.name}" no disponible: ${e.message}`);
    nodeLogged.set(node.id, false);
  }
}

/** Sincroniza todos los nodos en paralelo. Nunca lanza. */
export async function syncNodes() {
  const nodes = db.prepare('SELECT * FROM nvr_nodes').all();
  await Promise.all(nodes.map((n) => syncNode(n)));
}

/** Quita las paths de una cámara de un nodo (reasignación o baja). Mejor esfuerzo: si el nodo no responde, el ciclo lo reconcilia. */
export async function removeFromNode(nodeId, cameraId) {
  const node = nodeById(nodeId);
  if (!node) return;
  for (const p of [pathFor(cameraId), subPathFor(cameraId)]) {
    try {
      await deleteNodePath(node, p);
    } catch (e) {
      log(`NVR "${node.name}": no se pudo quitar ${p}: ${e.message}`);
    }
  }
}

/** Crea/actualiza las paths de una cámara (y borra las que ya no corresponden). Nunca lanza. */
export async function syncCamera(id) {
  try {
    const row = db.prepare(`SELECT ${CAM_COLS} FROM cameras WHERE id = ?`).get(id);
    const node = row?.nvr_id ? nodeById(row.nvr_id) : null;
    if (node) {
      // Cámara de un NVR: va al agente del nodo; el MediaMTX local no la conserva.
      for (const name of [pathFor(id), subPathFor(id)]) await deletePath(name);
      const descs = nodeDescsFor(row, node);
      for (const [p, d] of Object.entries(descs)) await putNodePath(node, p, d);
      for (const p of [pathFor(id), subPathFor(id)]) if (!descs[p]) await deleteNodePath(node, p);
      return;
    }
    const confs = row ? confsFor(row) : {};
    for (const [name, conf] of Object.entries(confs)) {
      try {
        await mtx('POST', `/v3/config/paths/replace/${name}`, conf);
      } catch (e) {
        if (e.status !== 404) throw e;
        await mtx('POST', `/v3/config/paths/add/${name}`, conf);
      }
    }
    for (const name of [pathFor(id), subPathFor(id)]) if (!confs[name]) await deletePath(name);
    // Pudo cambiar la dirección o la clave: el stream alternativo se vuelve a crear cuando alguien lo pida.
    await deleteAltPaths(id);
  } catch (e) {
    log(`no se pudo sincronizar la cámara #${id}: ${e.message}`);
  }
}

/** Elimina las paths de una cámara (en el MediaMTX local y, si se indica, en su NVR). Nunca lanza. */
export async function removeCamera(id, nvrId = null) {
  await deletePath(pathFor(id));
  await deletePath(subPathFor(id));
  await deleteAltPaths(id);
  if (nvrId) await removeFromNode(nvrId, id);
}

/** Reconcilia todas las paths cam<id> del MediaMTX local con las cámaras sin NVR. Nunca lanza. */
async function syncLocal() {
  try {
    const existing = new Map();
    let page = 0;
    for (;;) {
      const r = await mtx('GET', `/v3/config/paths/list?page=${page}&itemsPerPage=500`);
      for (const it of r?.items ?? []) existing.set(it.name, it);
      if (!r || page + 1 >= (r.pageCount ?? 1)) break;
      page++;
    }
    const cams = db.prepare(`SELECT ${CAM_COLS} FROM cameras WHERE nvr_id IS NULL`).all();
    const wanted = new Set();
    let ncams = 0;
    for (const row of cams) {
      const confs = confsFor(row);
      if (confs[pathFor(row.id)]) ncams++;
      for (const [name, conf] of Object.entries(confs)) {
        wanted.add(name);
        const cur = existing.get(name);
        if (cur && sameConf(cur, conf)) continue;
        await mtx('POST', `/v3/config/paths/${cur ? 'replace' : 'add'}/${name}`, conf);
      }
    }
    for (const name of existing.keys()) {
      const alt = ALT_RE.exec(name);
      if ((PATH_RE.test(name) && !wanted.has(name)) || (alt && !wanted.has(pathFor(alt[1])))) await mtx('DELETE', `/v3/config/paths/delete/${name}`);
    }
    if (lastOk !== true) log(`sincronizado (${ncams} cámaras, ${wanted.size} paths)`);
    lastOk = true;
  } catch (e) {
    if (lastOk !== false) log(`MediaMTX no disponible (${config.mediamtxApi}): ${e.message}`);
    lastOk = false;
  }
}

/** Reconcilia el MediaMTX local y cada nodo NVR (en paralelo, independientes entre sí). Nunca lanza. */
export async function syncAll() {
  await Promise.all([syncLocal(), syncNodes()]);
}

let timer = null;
export function startMediamtxSync() {
  syncAll();
  timer = setInterval(syncAll, Number(process.env.MEDIAMTX_SYNC_MS) || 60_000); // cada 60 s (MEDIAMTX_SYNC_MS solo para pruebas)
  timer.unref?.();
}

// --- Tickets de lectura (HMAC) ---
const TICKET_KEY = crypto.createHash('sha256').update(`omnicontrol-video-ticket:${config.sessionSecret}`).digest();
export const TICKET_TTL_SEC = 120;

const sign = (payload) => crypto.createHmac('sha256', TICKET_KEY).update(payload).digest('base64url');

/** Ticket compacto: base64url(JSON {u,p,e}) + "." + HMAC. */
export function makeTicket(userId, path, ttl = TICKET_TTL_SEC) {
  const payload = Buffer.from(JSON.stringify({ u: userId, p: path, e: Math.floor(Date.now() / 1000) + ttl })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

// --- Tickets de reproducción (HMAC, clave distinta a la de lectura: un ticket de un tipo no sirve para el otro) ---
const PLAYBACK_KEY = crypto.createHash('sha256').update(`omnicontrol-playback-ticket:${config.sessionSecret}`).digest();
export const PLAYBACK_TTL_SEC = 300;

/** Ticket corto del central para /api/video/playback/:ticket. `data`: { u, c (cámara), n (nodo o null), s (inicio ISO), d (segundos), dl? }. */
export function makePlaybackToken(data, ttl = PLAYBACK_TTL_SEC) {
  const payload = Buffer.from(JSON.stringify({ ...data, e: Math.floor(Date.now() / 1000) + ttl })).toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', PLAYBACK_KEY).update(payload).digest('base64url')}`;
}

export function parsePlaybackToken(ticket) {
  if (typeof ticket !== 'string' || ticket.length > 600) return null;
  const [payload, sig, ...rest] = ticket.split('.');
  if (!payload || !sig || rest.length) return null;
  const a = Buffer.from(sig);
  const b = Buffer.from(crypto.createHmac('sha256', PLAYBACK_KEY).update(payload).digest('base64url'));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!Number.isInteger(d.u) || !Number.isInteger(d.c) || typeof d.s !== 'string' || !Number.isFinite(d.d) || !(d.e > Date.now() / 1000)) return null;
    return d;
  } catch {
    return null;
  }
}

/** Devuelve {userId, path} si la firma y la expiración son válidas; si no, null. */
export function parseTicket(ticket) {
  if (typeof ticket !== 'string' || ticket.length > 400) return null;
  const [payload, sig, ...rest] = ticket.split('.');
  if (!payload || !sig || rest.length) return null;
  const expected = sign(payload);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!Number.isInteger(d.u) || typeof d.p !== 'string' || !(d.e > Date.now() / 1000)) return null;
    return { userId: d.u, path: d.p };
  } catch {
    return null;
  }
}
