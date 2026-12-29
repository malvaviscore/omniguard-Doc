import { db } from './db.js';
import { loadAccess, hasPerm, canOperate, isAdminUser, hasPrivilege } from './perms.js';
import { verifyToken, bearerFrom } from './tokens.js';
import { totpInfo } from './services/totp.js';
export { ADMIN, SUPERVISOR, OPERATOR } from './constants.js';

const ALLOWED_WHEN_MUST_CHANGE = new Set([
  'GET /api/auth/me',
  'POST /api/auth/logout',
  'POST /api/auth/desktop/logout',
  'POST /api/auth/change-password',
]);

const ALLOWED_WHEN_MUST_SETUP = new Set([
  ...ALLOWED_WHEN_MUST_CHANGE,
  'GET /api/auth/totp',
  'POST /api/auth/totp/setup',
  'POST /api/auth/totp/enable',
]);

export function loadUser(userId) {
  return db
    .prepare(
      `SELECT u.id, u.username, u.active, u.must_change_password, u.session_version, r.name AS role
       FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`
    )
    .get(userId);
}

/** Objeto de usuario para req.user (incluye roles y permisos efectivos). */
export function buildUser(u) {
  return {
    id: u.id,
    username: u.username,
    role: u.role, // rol "principal" (legado)
    mustChangePassword: !!u.must_change_password,
    ...loadAccess(u.id),
  };
}

/** Valida la sesión contra la DB (usuario activo, roles vigentes) y adjunta req.user. */
export function sessionAuth(req, res, next) {
  // Token Bearer (app de escritorio): si hay cabecera Authorization se usa solo el token (sin caer a la cookie).
  if (req.headers.authorization !== undefined) {
    const t = verifyToken(bearerFrom(req));
    const u = t && loadUser(t.userId);
    if (!u || !u.active) return res.status(401).json({ error: 'UNAUTHENTICATED' });
    req.user = buildUser(u);
    req.tokenId = t.id;
    req.legacyClient = t.legacy;
    return next();
  }
  const sid = req.session?.userId;
  if (!sid) return res.status(401).json({ error: 'UNAUTHENTICATED' });
  const u = loadUser(sid);
  if (!u || !u.active || (req.session.sessionVersion ?? 0) !== u.session_version) {
    return req.session.destroy(() => res.status(401).json({ error: 'UNAUTHENTICATED' }));
  }
  req.user = buildUser(u);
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

/**
 * Segundo factor exigido por el rol y plazo de alta vencido: solo me, cerrar sesión, contraseña y alta.
 * Excepción: tokens de escritorios anteriores (no pueden dar de alta).
 */
export function totpGate(req, res, next) {
  if (req.user && !req.legacyClient && !ALLOWED_WHEN_MUST_SETUP.has(`${req.method} ${req.baseUrl}${req.path}`.replace(/\/$/, ''))) {
    if (totpInfo(req.user.id).mustSetup) {
      return res.status(403).json({ error: 'TOTP_SETUP_REQUIRED', message: 'Tiene que activar el segundo factor para continuar.' });
    }
  }
  next();
}

const forbidden = (res) => res.status(403).json({ error: 'FORBIDDEN', message: 'No tiene permiso para esta acción.' });

/** Exige nivel >= level sobre el módulo. */
export const requirePerm = (module, level = 'read') => (req, res, next) =>
  hasPerm(req.user, module, level) ? next() : forbidden(res);

/** Exige al menos nivel 'read' (o el indicado) en alguno de los módulos. */
export const requireAnyPerm = (modules, level = 'read') => (req, res, next) =>
  modules.some((m) => hasPerm(req.user, m, level)) ? next() : forbidden(res);

/** Exige poder "operar" el módulo (ver perms.canOperate). */
export const requireOperate = (module) => (req, res, next) => (canOperate(req.user, module) ? next() : forbidden(res));

/** Exige un privilegio granular (perms.hasPrivilege). */
export const requirePrivilege = (key) => (req, res, next) =>
  hasPrivilege(req.user, key) ? next() : res.status(403).json({ error: 'FORBIDDEN', message: 'No tiene permiso para esta acción.', privilege: key });

/** Exige el rol Administrador. */
export const requireAdminRole = (req, res, next) => (isAdminUser(req.user) ? next() : forbidden(res));
