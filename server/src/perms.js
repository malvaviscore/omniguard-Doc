import { db } from './db.js';
import { ADMIN, SUPERVISOR, OPERATOR, MODULES, RANK, PRIVILEGE_KEYS } from './constants.js';
import { isModuleEnabled } from './services/modules.js';

/** Roles (nombres) de un usuario. Si no hay filas en user_roles, cae al role_id legado. */
export function getUserRoles(userId) {
  let rows = db
    .prepare(`SELECT r.id, r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? ORDER BY r.id`)
    .all(userId);
  if (rows.length === 0) {
    rows = db.prepare(`SELECT r.id, r.name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`).all(userId);
  }
  return rows;
}

/**
 * Permiso efectivo = nivel máximo entre los roles del usuario.
 * El rol Administrador es siempre 'write' en todo (independiente de la tabla).
 * Un módulo desactivado (services/modules.js) queda en 'none' para todos; lo guardado en la tabla no se toca.
 */
export function computePermissions(roles) {
  const perms = Object.fromEntries(MODULES.map((m) => [m, 'none']));
  if (roles.some((r) => r.name === ADMIN)) {
    for (const m of MODULES) if (isModuleEnabled(m)) perms[m] = 'write';
    return perms;
  }
  if (roles.length === 0) return perms;
  const ids = roles.map((r) => r.id);
  const rows = db
    .prepare(`SELECT module, level FROM role_permissions WHERE role_id IN (${ids.map(() => '?').join(',')})`)
    .all(...ids);
  for (const { module, level } of rows) {
    if (module in perms && isModuleEnabled(module) && (RANK[level] ?? 0) > RANK[perms[module]]) perms[module] = level;
  }
  return perms;
}

/** Privilegios granulares efectivos (unión de los de sus roles). El Administrador tiene todos. */
export function computePrivileges(roles) {
  if (roles.some((r) => r.name === ADMIN)) return PRIVILEGE_KEYS.filter(isModuleEnabled);
  if (roles.length === 0) return [];
  const ids = roles.map((r) => r.id);
  const rows = db.prepare(`SELECT DISTINCT key FROM role_privileges WHERE role_id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  return rows.map((r) => r.key).filter((k) => PRIVILEGE_KEYS.includes(k) && isModuleEnabled(k)).sort((a, b) => PRIVILEGE_KEYS.indexOf(a) - PRIVILEGE_KEYS.indexOf(b));
}

/** Privilegios de un rol tal como están en la tabla (lista de claves). */
export function rolePrivileges(roleId) {
  return db.prepare('SELECT key FROM role_privileges WHERE role_id = ?').all(roleId).map((r) => r.key).filter((k) => PRIVILEGE_KEYS.includes(k))
    .sort((a, b) => PRIVILEGE_KEYS.indexOf(a) - PRIVILEGE_KEYS.indexOf(b));
}

/**
 * ¿Tiene el usuario el privilegio? Administrador: siempre. Si el objeto de usuario no trae `privileges` (usuarios
 * simulados de las pruebas; en producción loadAccess siempre lo entrega) se usa la capacidad "operar".
 */
export const hasPrivilege = (user, key) => {
  if (!user || !isModuleEnabled(key)) return false;
  if (isAdminUser(user)) return true;
  if (!Array.isArray(user.privileges)) return !!user.operator;
  return user.privileges.includes(key);
};

export function loadAccess(userId) {
  const roles = getUserRoles(userId);
  return {
    roles: roles.map((r) => r.name),
    roleIds: roles.map((r) => r.id),
    permissions: computePermissions(roles),
    privileges: computePrivileges(roles),
    // Capacidad "operar" (comandos de salida, reconocer/cerrar alarmas, operar incidencias): Administrador, Supervisor u Operador.
    operator: roles.some((r) => r.name === ADMIN || r.name === SUPERVISOR || r.name === OPERATOR),
    // Capacidad especial del Supervisor: restablecer contraseñas de usuarios Operador.
    manageOperatorPasswords: roles.some((r) => r.name === SUPERVISOR),
  };
}

export const hasPerm = (user, module, level = 'read') =>
  !!user && (RANK[user.permissions?.[module]] ?? 0) >= RANK[level];

/** Puede "operar" un módulo: rol Administrador/Operador o permiso write sobre el módulo. */
export const canOperate = (user, module) => !!user && hasPerm(user, module, 'read') && (user.operator || hasPerm(user, module, 'write'));

export const isAdminUser = (user) => !!user?.roles?.includes(ADMIN);

/** Supervisor "restringido": puede gestionar contraseñas de Operadores, pero no tiene users write ni es Administrador. */
export const isRestrictedSupervisor = (user) =>
  !!user?.manageOperatorPasswords && !isAdminUser(user) && !hasPerm(user, 'users', 'write');

/** Permisos y privilegios de unos roles tal como están en la tabla (sin filtrar por módulos activos). */
function storedGrants(roleIds) {
  const levels = Object.fromEntries(MODULES.map((m) => [m, 0]));
  const privileges = new Set();
  for (const id of roleIds) {
    for (const [m, l] of Object.entries(rolePermissions(id))) levels[m] = Math.max(levels[m], RANK[l] ?? 0);
    for (const k of rolePrivileges(id)) privileges.add(k);
  }
  return { levels, privileges };
}

/** ¿Todo lo que dan esos roles lo tiene también quien actúa? El rol Administrador solo está al alcance de un Administrador. */
function rolesWithin(actor, roles) {
  if (isAdminUser(actor)) return true;
  if (!actor || roles.some((r) => r.name === ADMIN)) return false;
  const mine = storedGrants(actor.roleIds ?? []);
  const theirs = storedGrants(roles.map((r) => r.id));
  return MODULES.every((m) => theirs.levels[m] <= mine.levels[m]) && [...theirs.privileges].every((k) => mine.privileges.has(k));
}

/** ¿Puede `actor` modificar, restablecer o eliminar al usuario `target` ({ id })? */
export const canManageUser = (actor, target) => rolesWithin(actor, getUserRoles(target.id));

/** ¿Puede `actor` asignar el rol `role` ({ id, name })? */
export const canAssignRole = (actor, role) => rolesWithin(actor, [role]);

/** Permisos de un rol tal como están en la tabla ({module: level}). */
export function rolePermissions(roleId) {
  const perms = Object.fromEntries(MODULES.map((m) => [m, 'none']));
  for (const r of db.prepare('SELECT module, level FROM role_permissions WHERE role_id = ?').all(roleId)) {
    if (r.module in perms) perms[r.module] = r.level;
  }
  return perms;
}
