import { db } from './db.js';

const ALLOWED_WHEN_MUST_CHANGE = new Set([
  'GET /api/auth/me',
  'POST /api/auth/logout',
  'POST /api/auth/change-password',
]);

export function loadUser(userId) {
  return db
    .prepare(
      `SELECT u.id, u.username, u.active, u.must_change_password, r.name AS role
       FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`
    )
    .get(userId);
}

/** Valida la sesión contra la DB (usuario activo, rol vigente) y adjunta req.user. */
export function sessionAuth(req, res, next) {
  const sid = req.session?.userId;
  if (!sid) return res.status(401).json({ error: 'UNAUTHENTICATED' });
  const u = loadUser(sid);
  if (!u || !u.active) {
    return req.session.destroy(() => res.status(401).json({ error: 'UNAUTHENTICATED' }));
  }
  req.user = {
    id: u.id,
    username: u.username,
    role: u.role,
    mustChangePassword: !!u.must_change_password,
  };
  next();
}

/** Bloquea la API si la contraseña debe cambiarse (salvo me/logout/change-password). */
export function passwordGate(req, res, next) {
  if (req.user?.mustChangePassword) {
    const key = `${req.method} ${req.baseUrl}${req.path}`;
    if (!ALLOWED_WHEN_MUST_CHANGE.has(key)) {
      return res.status(403).json({ error: 'PASSWORD_CHANGE_REQUIRED' });
    }
  }
  next();
}

export const requireRole =
  (...roles) =>
  (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'FORBIDDEN' });
    }
    next();
  };

export const ADMIN = 'Administrador';
export const OPERATOR = 'Operador';
export const VIEWER = 'Visor';
