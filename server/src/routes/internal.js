import { Router } from 'express';
import { isLoopbackConn } from '../clientIp.js';
import { loadUser, buildUser } from '../middleware.js';
import { hasPerm, hasPrivilege } from '../perms.js';
import { parseTicket, basePath } from '../services/mediamtx.js';
import { parsePermit } from '../services/transcode.js';

// Endpoints internos: solo aceptados desde loopback (MediaMTX en el mismo servidor).
const router = Router();

const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// Una petición que llegó por un proxy/túnel (cloudflared conecta desde loopback) lleva estas cabeceras.
const viaProxy = (req) =>
  ['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'cf-connecting-ip', 'cf-ray'].some((h) => req.headers[h] !== undefined);

function tokenFrom(b) {
  if (typeof b.token === 'string' && b.token) return b.token;
  try {
    const t = new URLSearchParams(typeof b.query === 'string' ? b.query : '').get('token');
    if (t) return t;
  } catch {
    /* ignorar */
  }
  return typeof b.password === 'string' && b.password ? b.password : '';
}

// Autenticación HTTP de MediaMTX (authMethod: http). 200 = permitido, 401 = denegado.
router.post('/mediamtx/auth', (req, res) => {
  if (!isLoopbackConn(req) || viaProxy(req)) return res.status(403).json({ error: 'FORBIDDEN' });
  const b = req.body ?? {};
  const action = String(b.action ?? '');
  const path = String(b.path ?? '');
  const ok = () => res.status(200).json({});
  const deny = () => res.status(401).json({ error: 'UNAUTHORIZED' });

  // Administración y publicación: solo desde 127.0.0.1. Las rutas cam<id> y cam<id>s las crea MediaMTX por su cuenta
  // (on-demand), así que nadie puede publicar en ellas. En las de conversión (cam<id>c) solo publica FFmpeg con su permiso.
  if (action === 'api' || action === 'metrics' || action === 'pprof') return LOOPBACK_IPS.has(String(b.ip ?? '')) ? ok() : deny();
  // Permiso de trabajo de la conversión (services/transcode.js): solo su ruta y acción exactas, y desde loopback.
  const permit = parsePermit(tokenFrom(b));
  if (permit) return permit.action === action && permit.path === path && LOOPBACK_IPS.has(String(b.ip ?? '')) ? ok() : deny();
  if (action === 'publish') return LOOPBACK_IPS.has(String(b.ip ?? '')) && !/^cam\d+s?[cna]?$/.test(path) ? ok() : deny();

  if (action === 'read') {
    if (/^cam\d+s?n$/.test(path)) return deny(); // toma de un nodo NVR: solo la lee la conversión
    const t = parseTicket(tokenFrom(b));
    // Un ticket sirve para las dos calidades de la misma cámara (cam<id> y cam<id>s)
    if (!t || basePath(t.path) !== basePath(path)) return deny();
    const u = loadUser(t.userId);
    if (!u || !u.active || u.must_change_password) return deny();
    return hasPerm(buildUser(u), 'video', 'read') ? ok() : deny();
  }
  if (action === 'playback') {
    // Reproducción de grabaciones del MediaMTX local: solo el servidor la consulta (ticket propio, usuario con "Ver grabaciones").
    const t = parseTicket(tokenFrom(b));
    if (!t || basePath(t.path) !== basePath(path)) return deny();
    const u = loadUser(t.userId);
    if (!u || !u.active || u.must_change_password) return deny();
    const user = buildUser(u);
    return hasPerm(user, 'video', 'read') && hasPrivilege(user, 'video:playback') ? ok() : deny();
  }
  return deny(); // cualquier otra acción
});

export default router;
