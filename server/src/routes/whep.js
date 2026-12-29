import express, { Router } from 'express';
import { db } from '../db.js';
import { requirePerm } from '../middleware.js';
import { config } from '../config.js';
import { makeTicket } from '../services/mediamtx.js';
import { agentBase, makeNodeTicket, nodeKey, signRequest } from '../services/nvrClient.js';

// Intermediario de señalización WHEP: el navegador (o la app de escritorio) envía la oferta SDP al servidor de OmniGuard
// y este la reenvía a MediaMTX con un ticket propio. El video sigue yendo directo de MediaMTX al puesto (UDP 8189).
// Elimina el CORS de MediaMTX y el contenido mixto (web por HTTPS -> WHEP http).
const router = Router();

// cam<id>, cam<id>s y sus versiones convertidas (cam<id>c, cam<id>sc), que están siempre en el MediaMTX local.
const PATH_RE = /^cam(\d+)(?:s?[ca]|s)?$/;
const SESSION_RE = /^[A-Za-z0-9-]+$/;
const TIMEOUT_MS = 10_000;
const SESSION_TTL_MS = 6 * 60 * 60 * 1000;

// sesión WHEP (path/sesión) -> usuario que la creó. Solo ese usuario puede cerrarla o modificarla.
const sessions = new Map();
function sweep() {
  const t = Date.now();
  for (const [k, v] of sessions) if (v.exp < t) sessions.delete(k);
}
const sweeper = setInterval(sweep, 10 * 60 * 1000);
sweeper.unref?.();

/**
 * Destino de la señalización: el MediaMTX local (cámaras sin NVR) o el agente del nodo NVR de la cámara, que la reenvía a su
 * MediaMTX. Con NVR el pedido va firmado con la clave del nodo y el ticket de lectura también.
 */
function target(path, extra, { method, body = '', userId }) {
  const cam = db.prepare('SELECT nvr_id FROM cameras WHERE id = ?').get(Number(PATH_RE.exec(path)[1]));
  if (!cam?.nvr_id || /[ca]$/.test(path)) return { url: `${config.mediamtxWebrtcInternal}/${path}/whep${extra}`, headers: { Authorization: `Bearer ${makeTicket(userId, path)}` } };
  const node = db.prepare('SELECT * FROM nvr_nodes WHERE id = ?').get(cam.nvr_id);
  if (!node) return { error: { status: 409, body: { error: 'NVR_MISSING', message: 'El NVR de esta cámara ya no existe.' } } };
  if (node.status === 'offline')
    return { error: { status: 503, body: { error: 'NVR_OFFLINE', message: `No disponible (NVR «${node.name}» sin conexión).` } } };
  const key = nodeKey(node);
  const pathQuery = `/whep/${path}${extra}`;
  return {
    url: agentBase(node) + pathQuery,
    headers: { Authorization: `Bearer ${makeNodeTicket(key, { userId, path, action: 'read' })}`, ...signRequest(key, method, pathQuery, body) },
  };
}

/** Valida el path (cam<id> / cam<id>s) y que la cámara exista. Devuelve el path o null (ya respondió). */
function checkPath(req, res) {
  const m = PATH_RE.exec(req.params.path);
  if (!m) {
    res.status(400).json({ error: 'VALIDATION', message: 'Ruta de video inválida.' });
    return null;
  }
  if (!db.prepare('SELECT 1 FROM cameras WHERE id = ?').get(Number(m[1]))) {
    res.status(404).json({ error: 'NOT_FOUND' });
    return null;
  }
  return req.params.path;
}

function sendUpstream(res, up, text) {
  res.status(up.status);
  const ct = up.headers.get('content-type');
  res.setHeader('Content-Type', ct && /^application\/sdp/i.test(ct) ? 'application/sdp' : 'text/plain; charset=utf-8');
  res.send(text);
}

const badGateway = (res, e) =>
  res.status(502).json({ error: 'VIDEO_UNAVAILABLE', message: `Servidor de video no disponible (${e?.name === 'TimeoutError' ? 'tiempo agotado' : 'sin conexión'}).` });

// Crear sesión: cuerpo = oferta SDP (application/sdp). Responde 201 + SDP de respuesta + Location del recurso.
router.post('/:path', requirePerm('video', 'read'), express.text({ type: 'application/sdp', limit: '256kb' }), async (req, res) => {
  const path = checkPath(req, res);
  if (!path) return;
  if (typeof req.body !== 'string' || !req.body.trim())
    return res.status(400).json({ error: 'VALIDATION', message: 'Se esperaba una oferta SDP (Content-Type: application/sdp).' });
  try {
    const t = target(path, '', { method: 'POST', body: req.body, userId: req.user.id });
    if (t.error) return res.status(t.error.status).json(t.error.body);
    const up = await fetch(t.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/sdp', ...t.headers },
      body: req.body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await up.text();
    const loc = up.headers.get('location');
    if (loc) {
      let session = null;
      try {
        session = /^\/[^/]+\/whep\/([A-Za-z0-9-]+)\/?$/.exec(new URL(loc, config.mediamtxWebrtcInternal).pathname)?.[1] ?? null;
      } catch {
        /* Location inválido: se ignora */
      }
      if (session) {
        if (sessions.size > 20000) sweep();
        sessions.set(`${path}/${session}`, { userId: req.user.id, exp: Date.now() + SESSION_TTL_MS });
        res.setHeader('Location', `/api/video/whep/${path}/${session}`);
      }
    }
    sendUpstream(res, up, text);
  } catch (e) {
    badGateway(res, e);
  }
});

// Cerrar / modificar (ICE trickle) una sesión: solo el usuario que la creó.
function sessionHandler(method) {
  return async (req, res) => {
    const path = checkPath(req, res);
    if (!path) return;
    const { session } = req.params;
    if (!SESSION_RE.test(session) || session.length > 80)
      return res.status(400).json({ error: 'VALIDATION', message: 'Sesión inválida.' });
    const key = `${path}/${session}`;
    const owner = sessions.get(key);
    if (!owner || owner.exp < Date.now()) return res.status(404).json({ error: 'NOT_FOUND' });
    if (owner.userId !== req.user.id) return res.status(403).json({ error: 'FORBIDDEN', message: 'La sesión de video pertenece a otro usuario.' });
    try {
      const body = method === 'PATCH' && typeof req.body === 'string' ? req.body : '';
      const t = target(path, `/${session}`, { method, body, userId: req.user.id });
      if (t.error) return res.status(t.error.status).json(t.error.body);
      const init = { method, headers: t.headers, signal: AbortSignal.timeout(TIMEOUT_MS) };
      if (method === 'PATCH') {
        init.headers['Content-Type'] = req.headers['content-type'] ?? 'application/trickle-ice-sdpfrag';
        init.body = body;
      }
      const up = await fetch(t.url, init);
      const text = await up.text();
      if (method === 'DELETE') sessions.delete(key);
      else owner.exp = Date.now() + SESSION_TTL_MS;
      sendUpstream(res, up, text);
    } catch (e) {
      badGateway(res, e);
    }
  };
}
/** Cierra las sesiones de video abiertas por el intermediario (al bloquearse por licencia). Mejor esfuerzo. */
export async function closeAllWhep() {
  const open = [...sessions];
  sessions.clear();
  await Promise.all(
    open.map(async ([key, { userId }]) => {
      const [path, session] = key.split('/');
      try {
        const t = target(path, `/${session}`, { method: 'DELETE', userId });
        if (!t.error) await fetch(t.url, { method: 'DELETE', headers: t.headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
      } catch {
        /* el servidor de video no responde */
      }
    })
  );
}

router.delete('/:path/:session', requirePerm('video', 'read'), sessionHandler('DELETE'));
router.patch('/:path/:session', requirePerm('video', 'read'), express.text({ type: 'application/trickle-ice-sdpfrag', limit: '64kb' }), sessionHandler('PATCH'));

export default router;
