import { Router } from 'express';
import { db, audit, now } from '../db.js';
import { config } from '../config.js';
import { requirePerm, ADMIN, OPERATOR } from '../middleware.js';
import { isAdminUser, isRestrictedSupervisor, hasPerm, canManageUser, canAssignRole } from '../perms.js';
import { hash } from '../services/passwordHash.js';
import { checkPassword } from '../services/passwordPolicy.js';
import { refreshSocketRooms, emitConfig } from '../realtime.js';
import { revokeSessions } from '../services/sessions.js';
import { removeTotp } from '../services/totp.js';
import { syncUser, removeUserEndpoint } from '../services/telephony/index.js';

const router = Router();

const notify = (req, id, action) => emitConfig({ module: 'users', entity: 'user', id, action, by: req.user.username });

const SELECT = `SELECT u.id, u.username, u.role_id AS roleId, r.name AS role,
  u.must_change_password AS mustChangePassword, u.active, u.last_login AS lastLogin,
  u.created_at AS createdAt, (u.password_hash IS NOT NULL) AS hasPassword, u.sip_extension AS sipExtension,
  EXISTS(SELECT 1 FROM user_totp t WHERE t.user_id = u.id) AS totpEnabled
  FROM users u JOIN roles r ON r.id = u.role_id`;

function rolesOf(userId) {
  const rows = db
    .prepare(`SELECT r.id, r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? ORDER BY r.id`)
    .all(userId);
  return rows;
}

const shape = (u) => {
  if (!u) return u;
  const roles = rolesOf(u.id);
  return {
    ...u,
    mustChangePassword: !!u.mustChangePassword,
    active: !!u.active,
    hasPassword: !!u.hasPassword,
    totpEnabled: !!u.totpEnabled,
    roleIds: roles.map((r) => r.id),
    roles: roles.map((r) => r.name),
  };
};
const getUser = (id) => shape(db.prepare(`${SELECT} WHERE u.id = ?`).get(id));

/** Usuarios activos con rol Administrador, excluyendo opcionalmente a uno. */
const activeAdminCount = (excludingId = null) =>
  db
    .prepare(
      `SELECT COUNT(DISTINCT u.id) AS n FROM users u
       JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
       WHERE r.name = ? AND u.active = 1 AND u.id != ?`
    )
    .get(ADMIN, excludingId ?? -1).n;

const hasAdminRole = (u) => u.roles.includes(ADMIN);

const forbid = (res, message) => res.status(403).json({ error: 'FORBIDDEN', message });
const OUT_OF_REACH = 'No puede gestionar a un usuario con más permisos que los suyos.';
const ROLE_OUT_OF_REACH = 'No puede asignar un rol con más permisos que los suyos.';

/** Acepta roleIds[] (nuevo) o roleId (legado). Devuelve {roles:[{id,name}]} o {error}. */
function parseRoles(body, fallbackIds = null) {
  let ids = body?.roleIds ?? (body?.roleId != null ? [body.roleId] : fallbackIds);
  if (!Array.isArray(ids) || ids.length === 0) return { error: 'Debe asignarse al menos un rol.' };
  ids = [...new Set(ids.map(Number))];
  if (ids.some((n) => !Number.isInteger(n))) return { error: 'Rol inválido.' };
  const roles = ids.map((id) => db.prepare('SELECT id, name FROM roles WHERE id = ?').get(id));
  if (roles.some((r) => !r)) return { error: 'Rol inválido.' };
  return { roles };
}

/** Rol "principal" (legado en users.role_id): Administrador si está, si no el primero. */
const primaryRole = (roles) => roles.find((r) => r.name === ADMIN) ?? roles[0];

function setRoles(userId, roles) {
  db.prepare('DELETE FROM user_roles WHERE user_id = ?').run(userId);
  const ins = db.prepare('INSERT INTO user_roles(user_id, role_id) VALUES (?,?)');
  for (const r of roles) ins.run(userId, r.id);
  db.prepare('UPDATE users SET role_id = ? WHERE id = ?').run(primaryRole(roles).id, userId);
}

/** Usuario cuyo único rol es Operador (objetivo permitido del Supervisor). */
const isOperatorOnly = (u) => u.roles.length === 1 && u.roles[0] === OPERATOR;

/** Vista mínima para el Supervisor restringido. */
const minimal = (u) => ({
  id: u.id,
  username: u.username,
  active: u.active,
  lastLogin: u.lastLogin,
  roles: u.roles,
  hasPassword: u.hasPassword,
  mustChangePassword: u.mustChangePassword,
  sipExtension: u.sipExtension ?? null,
  totpEnabled: u.totpEnabled,
});

/** Agrega `manageable`: si quien consulta puede modificar a ese usuario (la interfaz oculta las acciones). */
const withReach = (actor, u) => ({ ...u, manageable: canManageUser(actor, u) });

// Supervisor sin users write: solo ve usuarios con exactamente el rol Operador y con campos mínimos.
router.get('/', requirePerm('users', 'read'), (req, res) => {
  const all = db.prepare(`${SELECT} ORDER BY u.username`).all().map(shape);
  res.json(isRestrictedSupervisor(req.user) ? all.filter(isOperatorOnly).map(minimal) : all.map((u) => withReach(req.user, u)));
});

router.get('/:id', requirePerm('users', 'read'), (req, res) => {
  const u = getUser(req.params.id);
  if (!u) return res.status(404).json({ error: 'NOT_FOUND' });
  if (isRestrictedSupervisor(req.user)) {
    if (!isOperatorOnly(u)) return res.status(404).json({ error: 'NOT_FOUND' });
    return res.json(minimal(u));
  }
  res.json(withReach(req.user, u));
});

router.post('/', requirePerm('users', 'write'), async (req, res) => {
  const { username, password } = req.body ?? {};
  const name = String(username ?? '').trim();
  if (!name) return res.status(400).json({ error: 'VALIDATION', message: 'Usuario requerido.' });
  if (name.length > 64) return res.status(400).json({ error: 'VALIDATION', message: 'Usuario demasiado largo.' });
  const parsed = parseRoles(req.body);
  if (parsed.error) return res.status(400).json({ error: 'VALIDATION', message: parsed.error });
  if (parsed.roles.some((r) => r.name === ADMIN) && !isAdminUser(req.user))
    return res.status(403).json({ error: 'FORBIDDEN', message: 'Solo un Administrador puede asignar el rol Administrador.' });
  if (parsed.roles.some((r) => !canAssignRole(req.user, r))) return forbid(res, ROLE_OUT_OF_REACH);
  const weak = checkPassword(password, { username: name, isAdmin: parsed.roles.some((r) => r.name === ADMIN) });
  if (weak) return res.status(400).json({ error: 'WEAK_PASSWORD', message: weak });
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(name))
    return res.status(409).json({ error: 'DUPLICATE', message: 'El usuario ya existe.' });
  const passwordHash = await hash(password, config.bcryptCost);
  const id = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO users(username, password_hash, role_id, must_change_password, active, created_at)
         VALUES (?,?,?,1,1,?)`
      )
      .run(name, passwordHash, primaryRole(parsed.roles).id, now());
    setRoles(info.lastInsertRowid, parsed.roles);
    return info.lastInsertRowid;
  })();
  audit(req.user.id, 'user_created', { id, username: name, roles: parsed.roles.map((r) => r.name) });
  syncUser(Number(id)).catch(() => {});
  notify(req, Number(id), 'created');
  res.status(201).json(withReach(req.user, getUser(id)));
});

router.put('/:id', requirePerm('users', 'write'), (req, res) => {
  const id = Number(req.params.id);
  const cur = getUser(id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  const parsed = parseRoles(req.body, cur.roleIds);
  if (parsed.error) return res.status(400).json({ error: 'VALIDATION', message: parsed.error });
  const active = req.body?.active ?? cur.active;
  const username = req.body?.username != null ? String(req.body.username).trim() : cur.username;
  if (!username) return res.status(400).json({ error: 'VALIDATION', message: 'Usuario requerido.' });
  const dup = db.prepare('SELECT id FROM users WHERE username = ? AND id != ?').get(username, id);
  if (dup) return res.status(409).json({ error: 'DUPLICATE', message: 'El usuario ya existe.' });

  const newHasAdmin = parsed.roles.some((r) => r.name === ADMIN);
  if (newHasAdmin !== hasAdminRole(cur) && !isAdminUser(req.user))
    return res.status(403).json({ error: 'FORBIDDEN', message: 'Solo un Administrador puede cambiar el rol Administrador.' });
  if (!canManageUser(req.user, cur)) return forbid(res, OUT_OF_REACH);
  if (!isAdminUser(req.user)) {
    const added = parsed.roles.filter((r) => !cur.roleIds.includes(r.id));
    if (id === req.user.id && (added.length || parsed.roles.length !== cur.roleIds.length))
      return forbid(res, 'No puede cambiar sus propios roles.');
    if (added.some((r) => !canAssignRole(req.user, r))) return forbid(res, ROLE_OUT_OF_REACH);
  }

  const willBeActiveAdmin = newHasAdmin && !!active;
  if (hasAdminRole(cur) && cur.active && !willBeActiveAdmin && activeAdminCount(id) === 0) {
    return res.status(409).json({ error: 'LAST_ADMIN', message: 'No se puede quitar o desactivar al último Administrador.' });
  }
  db.transaction(() => {
    db.prepare('UPDATE users SET username=?, active=? WHERE id=?').run(username, active ? 1 : 0, id);
    setRoles(id, parsed.roles);
  })();
  if (!active) revokeSessions(id);
  audit(req.user.id, 'user_updated', {
    id,
    before: { username: cur.username, roles: cur.roles, active: cur.active },
    after: { username, roles: parsed.roles.map((r) => r.name), active: !!active },
  });
  refreshSocketRooms();
  syncUser(id).catch(() => {}); // activo: asegura su endpoint SIP; inactivo: lo quita de Asterisk
  notify(req, id, 'updated');
  res.json(withReach(req.user, getUser(id)));
});

/** Regla del Supervisor sobre usuarios Operador (se conserva aunque la matriz de Operador se haya ampliado). */
const supervisorRule = (actor, target) => !!actor.manageOperatorPasswords && isOperatorOnly(target) && target.id !== actor.id;

// users write (como siempre) o Supervisor (capacidad manageOperatorPasswords) solo sobre usuarios Operador, nunca sobre sí mismo.
router.post('/:id/reset-password', async (req, res) => {
  const canWrite = hasPerm(req.user, 'users', 'write');
  if (!canWrite && !req.user?.manageOperatorPasswords)
    return res.status(403).json({ error: 'FORBIDDEN', message: 'No tiene permiso para esta acción.' });
  const id = Number(req.params.id);
  const cur = getUser(id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  if (!canWrite && (id === req.user.id || !isOperatorOnly(cur)))
    return res.status(403).json({ error: 'FORBIDDEN', message: 'Solo puede restablecer la contraseña de usuarios Operador.' });
  if (hasAdminRole(cur) && !isAdminUser(req.user))
    return res.status(403).json({ error: 'FORBIDDEN', message: 'Solo un Administrador puede restablecer a un Administrador.' });
  if (!supervisorRule(req.user, cur) && !canManageUser(req.user, cur)) return forbid(res, OUT_OF_REACH);
  const { password } = req.body ?? {};
  const weak = checkPassword(password, { username: cur.username, isAdmin: hasAdminRole(cur) });
  if (weak) return res.status(400).json({ error: 'WEAK_PASSWORD', message: weak });
  const passwordHash = await hash(password, config.bcryptCost);
  db.prepare('UPDATE users SET password_hash=?, must_change_password=1 WHERE id=?').run(passwordHash, id);
  revokeSessions(id);
  audit(req.user.id, 'password_reset', {
    id,
    username: cur.username,
    actor: req.user.username,
    actorId: req.user.id,
    target: cur.username,
  });
  notify(req, id, 'updated');
  res.json({ ok: true });
});

// Quita el segundo factor de otro usuario: mismo permiso y jerarquía que restablecer la contraseña.
router.post('/:id/totp/reset', (req, res) => {
  const canWrite = hasPerm(req.user, 'users', 'write');
  if (!canWrite && !req.user?.manageOperatorPasswords)
    return res.status(403).json({ error: 'FORBIDDEN', message: 'No tiene permiso para esta acción.' });
  const id = Number(req.params.id);
  const cur = getUser(id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  if (!canWrite && (id === req.user.id || !isOperatorOnly(cur)))
    return res.status(403).json({ error: 'FORBIDDEN', message: 'Solo puede restablecer el segundo factor de usuarios Operador.' });
  if (hasAdminRole(cur) && !isAdminUser(req.user))
    return res.status(403).json({ error: 'FORBIDDEN', message: 'Solo un Administrador puede restablecer a un Administrador.' });
  if (!supervisorRule(req.user, cur) && !canManageUser(req.user, cur)) return forbid(res, OUT_OF_REACH);
  // El propio se gestiona en "Cambiar contraseña", con contraseña y código: una sesión ajena abierta no debe poder quitarlo.
  if (id === req.user.id)
    return res.status(409).json({ error: 'TOTP_SELF_RESET', message: 'No puede restablecer su propio segundo factor desde aquí. Pídaselo a otro Administrador.' });
  removeTotp(id);
  revokeSessions(id);
  audit(req.user.id, 'totp_reset', { id, username: cur.username, target: cur.username });
  notify(req, id, 'updated');
  res.json({ ok: true });
});

router.delete('/:id', requirePerm('users', 'write'), (req, res) => {
  const id = Number(req.params.id);
  const cur = getUser(id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  if (id === req.user.id)
    return res.status(409).json({ error: 'SELF_DELETE', message: 'No puede eliminar su propio usuario.' });
  if (hasAdminRole(cur) && !isAdminUser(req.user))
    return res.status(403).json({ error: 'FORBIDDEN', message: 'Solo un Administrador puede eliminar a un Administrador.' });
  if (!canManageUser(req.user, cur)) return forbid(res, OUT_OF_REACH);
  if (hasAdminRole(cur) && cur.active && activeAdminCount(id) === 0)
    return res.status(409).json({ error: 'LAST_ADMIN', message: 'No se puede eliminar al último Administrador.' });
  revokeSessions(id); // antes de borrar: desconecta sus sockets y revoca sus tokens
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  removeUserEndpoint(cur.sipExtension).catch(() => {});
  audit(req.user.id, 'user_deleted', { id, username: cur.username });
  notify(req, id, 'deleted');
  res.json({ ok: true });
});

export default router;
