import { Readable } from 'node:stream';
import { Router } from 'express';
import { db, audit } from '../db.js';
import { requirePerm, requirePrivilege, loadUser, buildUser } from '../middleware.js';
import { hasPerm, hasPrivilege } from '../perms.js';
import { makePlaybackToken, parsePlaybackToken, PLAYBACK_TTL_SEC } from '../services/mediamtx.js';
import { nodeAt } from '../services/nvr.js';
import { transcoder, TranscodeError } from '../services/transcode.js';
import { isLocked, rejectLocked } from '../license.js';
import { listRecordings, openPlayback, parseInstant, MAX_CLIP_SEC, MAX_VIEW_SEC, MAX_LIST_SPAN_MS } from '../services/playback.js';

// Reproducción de grabaciones (permiso video:playback, "Ver grabaciones").
//   GET /api/video/cameras/:id/recordings?from&to       tramos grabados (une el historial de NVR)
//   GET /api/video/cameras/:id/playback?start&duration  URL del central con ticket corto (5 min)
//   GET /api/video/cameras/:id/clip?start&duration      descarga del MP4 (máx. 30 min), auditada
//   GET /api/video/playback/:ticket                     streaming del MP4 con Range (sin sesión: lo autoriza el ticket)
export const playbackRouter = Router();
export const playbackStreamRouter = Router();

const bad = (res, message) => res.status(400).json({ error: 'VALIDATION', message });
/** Fila completa de la cámara (perfiles) para la conversión. */
const cameraRow = (id) => db.prepare('SELECT * FROM cameras WHERE id = ?').get(id) ?? { id };

function cameraOr404(req, res) {
  const c = db.prepare('SELECT id, name, nvr_id AS nvrId FROM cameras WHERE id = ?').get(Number(req.params.id));
  if (!c) res.status(404).json({ error: 'NOT_FOUND' });
  return c ?? null;
}

const canPlayback = requirePrivilege('video:playback');

playbackRouter.get('/cameras/:id/recordings', requirePerm('video', 'read'), canPlayback, async (req, res, next) => {
  try {
    const cam = cameraOr404(req, res);
    if (!cam) return;
    const to = parseInstant(req.query.to) ?? new Date();
    const from = parseInstant(req.query.from) ?? new Date(to.getTime() - 24 * 3600 * 1000);
    if (from >= to) return bad(res, 'El rango es inválido (from debe ser anterior a to).');
    if (to - from > MAX_LIST_SPAN_MS) return bad(res, 'El rango máximo es de 7 días.');
    res.json({ cameraId: cam.id, from: from.toISOString(), to: to.toISOString(), ...(await listRecordings(cam.id, from, to, req.user.id)) });
  } catch (e) {
    next(e);
  }
});

// Una auditoría "Vio grabación" por usuario y cámara cada 5 minutos (no por cada ventana de reproducción).
const viewed = new Map();
const VIEW_AUDIT_MS = 5 * 60 * 1000;
function auditView(user, cam, start, durationSec) {
  const key = `${user.id}:${cam.id}`;
  const t = Date.now();
  if (t - (viewed.get(key) ?? 0) < VIEW_AUDIT_MS) return;
  viewed.set(key, t);
  if (viewed.size > 2000) for (const [k, v] of viewed) if (t - v > VIEW_AUDIT_MS) viewed.delete(k);
  audit(user.id, 'playback_viewed', { id: cam.id, name: cam.name, start, durationSec });
}

/** start/duration comunes de playback y clip. Devuelve { start (ISO), duration } o responde 400 y devuelve null. */
function parseWindow(req, res, { max, def }) {
  const s = parseInstant(req.query.start);
  if (!s) {
    bad(res, 'start es requerido (fecha y hora ISO).');
    return null;
  }
  const duration = req.query.duration === undefined || req.query.duration === '' ? def : Number(req.query.duration);
  if (!Number.isFinite(duration) || duration < 1) {
    bad(res, 'duration debe ser un número de segundos mayor que 0.');
    return null;
  }
  if (duration > max) {
    bad(res, `La duración máxima es de ${Math.round(max / 60)} minutos.`);
    return null;
  }
  return { start: s.toISOString(), duration: Math.round(duration * 10) / 10 };
}

const nvrOffline = (nodeId) => {
  if (nodeId == null) return null;
  const n = db.prepare('SELECT name, status FROM nvr_nodes WHERE id = ?').get(nodeId);
  return n && n.status === 'offline' ? n.name : null;
};

playbackRouter.get('/cameras/:id/playback', requirePerm('video', 'read'), canPlayback, (req, res) => {
  const cam = cameraOr404(req, res);
  if (!cam) return;
  const w = parseWindow(req, res, { max: MAX_VIEW_SEC, def: 600 });
  if (!w) return;
  const nodeId = nodeAt(cam.id, w.start);
  const off = nvrOffline(nodeId);
  if (off) return res.status(503).json({ error: 'NVR_OFFLINE', message: `El NVR «${off}» está sin conexión: no se puede reproducir esta grabación ahora.` });
  // ?compat=1: el equipo no puede mostrar el original y el tramo se entrega convertido (se comprueba antes de dar el ticket).
  const compat = req.query.compat === '1';
  if (compat) {
    try {
      transcoder.checkClip(cameraRow(cam.id), `${req.user.id}:${cam.id}`);
    } catch (e) {
      if (!(e instanceof TranscodeError)) throw e;
      return res.status(503).json({ error: e.code, message: e.message });
    }
  }
  auditView(req.user, cam, w.start, w.duration);
  const ticket = makePlaybackToken({ u: req.user.id, c: cam.id, n: nodeId, s: w.start, d: w.duration, ...(compat ? { x: 1 } : {}) });
  res.json({ url: `/api/video/playback/${ticket}`, expiresIn: PLAYBACK_TTL_SEC, start: w.start, duration: w.duration, nodeId });
});

playbackRouter.get('/cameras/:id/clip', requirePerm('video', 'read'), canPlayback, async (req, res, next) => {
  try {
    const cam = cameraOr404(req, res);
    if (!cam) return;
    const w = parseWindow(req, res, { max: MAX_CLIP_SEC, def: 60 });
    if (!w) return;
    const nodeId = nodeAt(cam.id, w.start);
    const off = nvrOffline(nodeId);
    if (off) return res.status(503).json({ error: 'NVR_OFFLINE', message: `El NVR «${off}» está sin conexión: no se puede descargar este clip ahora.` });
    audit(req.user.id, 'clip_downloaded', { id: cam.id, name: cam.name, start: w.start, durationSec: w.duration });
    const safe = String(cam.name).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60) || `camara-${cam.id}`;
    const stamp = w.start.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    await stream(req, res, { cameraId: cam.id, nodeId, start: w.start, duration: w.duration, userId: req.user.id, filename: `${safe}-${stamp}.mp4` });
  } catch (e) {
    next(e);
  }
});

// ---------- Streaming (sin sesión: el ticket firmado por el servidor autoriza) ----------

/** Como `stream`, pero pasando el tramo por FFmpeg (MP4 fragmentado H.264 + AAC, sin Range). */
async function streamConverted(res, { cameraId, nodeId, start, duration, userId }) {
  const ctrl = new AbortController();
  let job = null;
  res.on('close', () => {
    ctrl.abort();
    job?.stop();
  });
  let up;
  try {
    up = await openPlayback({ cameraId, nodeId, start, duration, signal: ctrl.signal, userId, format: 'fmp4' });
  } catch (e) {
    if (res.headersSent || res.destroyed) return;
    return res.status(502).json({ error: 'PLAYBACK_UNAVAILABLE', message: e?.message ?? 'No se pudo abrir la grabación.' });
  }
  if (!up.ok || !up.body) {
    await up.body?.cancel().catch(() => {});
    if (up.status === 404) return res.status(404).json({ error: 'NO_RECORDING', message: 'No hay grabación en ese momento.' });
    return res.status(502).json({ error: 'PLAYBACK_UNAVAILABLE', message: `El origen de la grabación respondió con error ${up.status}.` });
  }
  if (res.destroyed) return up.body.cancel().catch(() => {});
  const src = Readable.fromWeb(up.body);
  src.on('error', () => {});
  try {
    job = transcoder.startClip(cameraRow(cameraId), { key: `${userId}:${cameraId}`, input: src });
  } catch (e) {
    src.destroy();
    if (!(e instanceof TranscodeError)) throw e;
    return res.status(503).json({ error: e.code, message: e.message });
  }
  res.status(200);
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Cache-Control', 'no-store');
  job.stdout.on('error', () => res.destroy());
  job.stdout.pipe(res, { end: false });
  // Si FFmpeg falla o se lo reemplaza, se corta la conexión (no se da el tramo por terminado).
  job.done.then((ok) => (ok ? res.end() : res.destroy()));
}

const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges'];

/** Retransmite el MP4 del origen al cliente, con Range (se reenvía) y cancelación al cerrar el cliente. */
async function stream(req, res, { cameraId, nodeId, start, duration, userId, filename = null }) {
  const ctrl = new AbortController();
  res.on('close', () => ctrl.abort());
  let up;
  try {
    up = await openPlayback({ cameraId, nodeId, start, duration, range: req.headers.range, signal: ctrl.signal, userId });
  } catch (e) {
    if (res.headersSent) return;
    return res.status(502).json({ error: 'PLAYBACK_UNAVAILABLE', message: e?.message ?? 'No se pudo abrir la grabación.' });
  }
  if (!up.ok) {
    await up.body?.cancel().catch(() => {});
    if (up.status === 404) return res.status(404).json({ error: 'NO_RECORDING', message: 'No hay grabación en ese momento.' });
    if (up.status === 416) return res.status(416).end();
    return res.status(502).json({ error: 'PLAYBACK_UNAVAILABLE', message: `El origen de la grabación respondió con error ${up.status}.` });
  }
  res.status(up.status);
  for (const h of PASS_HEADERS) {
    const v = up.headers.get(h);
    if (v) res.setHeader(h, v);
  }
  if (!up.headers.get('content-type')) res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Cache-Control', 'no-store');
  if (filename) res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  if (!up.body) return res.end();
  const src = Readable.fromWeb(up.body);
  src.on('error', () => res.destroy());
  src.pipe(res);
}

playbackStreamRouter.get('/:ticket', async (req, res, next) => {
  try {
    if (isLocked()) return rejectLocked(res); // los boletos ya emitidos no valen sin licencia
    const t = parsePlaybackToken(req.params.ticket);
    if (!t) return res.status(401).json({ error: 'UNAUTHENTICATED', message: 'El enlace de reproducción venció. Vuelva a abrirlo.' });
    const u = loadUser(t.u);
    if (!u || !u.active || u.must_change_password) return res.status(401).json({ error: 'UNAUTHENTICATED' });
    const user = buildUser(u);
    if (!hasPerm(user, 'video', 'read') || !hasPrivilege(user, 'video:playback')) return res.status(403).json({ error: 'FORBIDDEN' });
    const clip = { cameraId: t.c, nodeId: t.n ?? null, start: t.s, duration: t.d, userId: t.u };
    if (t.x === 1) await streamConverted(res, clip);
    else await stream(req, res, clip);
  } catch (e) {
    next(e);
  }
});
