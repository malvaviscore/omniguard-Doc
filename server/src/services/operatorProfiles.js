// Perfiles de operador (filtros de alarmas por categoría, alarma, prioridad y mapa) y disponibilidad. Con ellos se despachan los
// incidentes de las alarmas con destinatarios en modo 'profiles' o 'auto_assign' (ver alarmOps.resolveRecipients).
//  - operator_profiles(id, name, description, filter, allowed): filter = { categoryIds, alarmIds, minPriority, mapIds };
//    allowed = { mode: 'everyone'|'users', userIds, roleIds }. Un criterio vacío no filtra; todos vacíos = todo.
//  - user_profiles(user_id, profile_id): perfiles activos de cada usuario. users.available: disponibilidad (por omisión 1).
import { db, audit, now } from '../db.js';
import { emitAdmin, emitToUsers, connectedUserIds, isUserConnected } from '../realtime.js';
import { loadAccess, isAdminUser } from '../perms.js';
import * as ops from './alarmOps.js'; // ciclo de importación: solo se usa dentro de funciones

const E = (status, error, message) => ({ status, error, message });
const int = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN);
const MAX_LIST = 200;

const parseJson = (s, d = null) => {
  try {
    return s ? JSON.parse(s) : d;
  } catch {
    return d;
  }
};
const intArr = (v) => (Array.isArray(v) ? [...new Set(v.map(int).filter((n) => Number.isInteger(n) && n > 0))] : []);

export const normalizeFilter = (raw) => {
  const o = typeof raw === 'string' ? parseJson(raw, {}) : (raw ?? {});
  const mp = int(o.minPriority);
  return {
    categoryIds: intArr(o.categoryIds),
    alarmIds: intArr(o.alarmIds),
    minPriority: Number.isInteger(mp) && mp >= 1 && mp <= 5 ? mp : null,
    mapIds: intArr(o.mapIds),
  };
};
export const normalizeAllowed = (raw) => {
  const o = typeof raw === 'string' ? parseJson(raw, {}) : (raw ?? {});
  return { mode: o.mode === 'users' ? 'users' : 'everyone', userIds: intArr(o.userIds), roleIds: intArr(o.roleIds) };
};

const shapeProfile = (p) => p && { id: p.id, name: p.name, description: p.description, filter: normalizeFilter(p.filter), allowed: normalizeAllowed(p.allowed), createdAt: p.created_at };
export const getProfile = (id) => shapeProfile(db.prepare('SELECT * FROM operator_profiles WHERE id = ?').get(id));
const allProfiles = () => db.prepare('SELECT * FROM operator_profiles ORDER BY name COLLATE NOCASE, id').all().map(shapeProfile);

/** ¿Puede el usuario (objeto de req.user) usar el perfil? Todos si es 'everyone'; si no, por usuario o rol. El Administrador, siempre. */
export function allowedForUser(profile, user) {
  if (!user) return false;
  if (profile.allowed.mode === 'everyone' || isAdminUser(user)) return true;
  return profile.allowed.userIds.includes(user.id) || (user.roleIds ?? []).some((r) => profile.allowed.roleIds.includes(r));
}

/** Todos los perfiles, con `allowedForMe` para el usuario. */
export const listProfiles = (user) => allProfiles().map((p) => ({ ...p, allowedForMe: allowedForUser(p, user) }));

// ---------------------------------------------------------------------------------------------------------------------
// Validación (estricta)
// ---------------------------------------------------------------------------------------------------------------------
const allExist = (ids, sql) => ids.every((id) => db.prepare(sql).get(id));

/** Valida el cuerpo de un perfil. Devuelve {value} o {error}. */
export function validateProfile(body, cur = null) {
  if (body !== undefined && (body === null || typeof body !== 'object' || Array.isArray(body))) return { error: 'Cuerpo inválido.' };
  const name = String(body?.name ?? cur?.name ?? '').trim();
  if (!name || name.length > 80) return { error: 'El nombre es requerido (hasta 80 caracteres).' };
  const description = String(body?.description ?? cur?.description ?? '').trim();
  if (description.length > 300) return { error: 'Descripción demasiado larga (hasta 300 caracteres).' };
  const rawF = body?.filter === undefined ? cur?.filter : body.filter;
  if (rawF !== undefined && rawF !== null && (typeof rawF !== 'object' || Array.isArray(rawF))) return { error: 'Filtro inválido.' };
  for (const k of ['categoryIds', 'alarmIds', 'mapIds']) {
    const v = rawF?.[k];
    if (v !== undefined && v !== null && (!Array.isArray(v) || v.length > MAX_LIST)) return { error: `Filtro: ${k} debe ser una lista (hasta ${MAX_LIST}).` };
  }
  const mpRaw = rawF?.minPriority;
  if (mpRaw !== undefined && mpRaw !== null && mpRaw !== '') {
    const mp = int(mpRaw);
    if (!Number.isInteger(mp) || mp < 1 || mp > 5) return { error: 'Filtro: la prioridad mínima debe ser de 1 a 5.' };
  }
  const filter = normalizeFilter(rawF);
  if (!allExist(filter.categoryIds, 'SELECT 1 FROM alarm_categories WHERE id = ?')) return { error: 'Filtro: categoría inexistente.' };
  if (!allExist(filter.alarmIds, 'SELECT 1 FROM alarms WHERE id = ?')) return { error: 'Filtro: alarma inexistente.' };
  if (!allExist(filter.mapIds, 'SELECT 1 FROM maps WHERE id = ?')) return { error: 'Filtro: mapa inexistente.' };
  const rawA = body?.allowed === undefined ? cur?.allowed : body.allowed;
  if (rawA !== undefined && rawA !== null && (typeof rawA !== 'object' || Array.isArray(rawA))) return { error: 'Permitidos inválidos.' };
  if (rawA?.mode !== undefined && rawA.mode !== 'everyone' && rawA.mode !== 'users') return { error: 'Permitidos: modo inválido (everyone o users).' };
  const allowed = normalizeAllowed(rawA);
  if (allowed.mode === 'everyone') {
    allowed.userIds = [];
    allowed.roleIds = [];
  } else {
    if (!allowed.userIds.length && !allowed.roleIds.length) return { error: 'Permitidos: indique al menos un usuario o rol.' };
    if (!allExist(allowed.userIds, 'SELECT 1 FROM users WHERE id = ? AND active = 1')) return { error: 'Permitidos: usuario inexistente o inactivo.' };
    if (!allExist(allowed.roleIds, 'SELECT 1 FROM roles WHERE id = ?')) return { error: 'Permitidos: rol inexistente.' };
  }
  return { value: { name, description, filter, allowed } };
}

export function createProfile(v) {
  const id = Number(db.prepare('INSERT INTO operator_profiles(name, description, filter, allowed, created_at) VALUES (?,?,?,?,?)').run(v.name, v.description, JSON.stringify(v.filter), JSON.stringify(v.allowed), now()).lastInsertRowid);
  return getProfile(id);
}
export function updateProfile(id, v) {
  db.prepare('UPDATE operator_profiles SET name = ?, description = ?, filter = ?, allowed = ? WHERE id = ?').run(v.name, v.description, JSON.stringify(v.filter), JSON.stringify(v.allowed), id);
  return getProfile(id);
}
/** Elimina el perfil; los usuarios que lo tenían lo pierden (ON DELETE CASCADE). Devuelve los usuarios afectados. */
export function deleteProfile(id) {
  const users = db.prepare('SELECT user_id AS id FROM user_profiles WHERE profile_id = ?').all(id).map((r) => r.id);
  db.prepare('DELETE FROM operator_profiles WHERE id = ?').run(id);
  return users;
}

// ---------------------------------------------------------------------------------------------------------------------
// Coincidencia y candidatos
// ---------------------------------------------------------------------------------------------------------------------
/** La categoría y todas sus descendientes. */
export function categoryTree(rootId) {
  const rows = db.prepare('SELECT id, parent_id AS p FROM alarm_categories').all();
  const set = new Set([rootId]);
  for (let grew = true, n = 0; grew && n < 50; n++) {
    grew = false;
    for (const r of rows) if (r.p != null && set.has(r.p) && !set.has(r.id)) (set.add(r.id), (grew = true));
  }
  return set;
}

/** Datos de un incidente para decidir qué perfiles lo reciben. */
export const eventMatchInfo = (ev, alarm) => ({ alarm, priority: ev.priority ?? alarm.priority, deviceId: ev.deviceId ?? null, mapId: ev.mapId ?? null });

function mapsOfInfo(info) {
  const set = new Set();
  if (info.mapId != null) set.add(info.mapId);
  if (info.deviceId != null)
    for (const r of db.prepare(`SELECT map_id FROM map_items WHERE kind = 'device' AND ref_id = ?`).all(info.deviceId)) set.add(r.map_id);
  const cams = info.alarm?.cameraIds ?? [];
  if (cams.length) for (const r of db.prepare(`SELECT map_id FROM map_items WHERE kind = 'camera' AND ref_id IN (${cams.map(() => '?').join(',')})`).all(...cams)) set.add(r.map_id);
  return set;
}

/** ¿Un filtro de perfil coincide con el incidente/alarma? (los criterios con lista vacía no filtran). */
export function filterMatches(f, info) {
  const alarm = info.alarm;
  if (f.alarmIds.length && !f.alarmIds.includes(alarm.id)) return false;
  if (f.categoryIds.length && (alarm.categoryId == null || !f.categoryIds.some((c) => categoryTree(c).has(alarm.categoryId)))) return false;
  if (f.minPriority != null && !(info.priority >= f.minPriority)) return false;
  if (f.mapIds.length) {
    const maps = mapsOfInfo(info);
    if (!f.mapIds.some((m) => maps.has(m))) return false;
  }
  return true;
}

export const profileIdsOf = (userId) => db.prepare('SELECT profile_id AS id FROM user_profiles WHERE user_id = ? ORDER BY profile_id').all(userId).map((r) => r.id);

function userProfileFilters(userId) {
  return db
    .prepare('SELECT p.filter FROM user_profiles up JOIN operator_profiles p ON p.id = up.profile_id WHERE up.user_id = ?')
    .all(userId)
    .map((r) => normalizeFilter(r.filter));
}

/** Disponible = activo y marcado como disponible (users.available). */
export const isAvailable = (userId) => {
  const r = db.prepare('SELECT active, available FROM users WHERE id = ?').get(userId);
  return !!r && r.active === 1 && r.available === 1;
};

function eligible(userId, requireTake) {
  if (!isAvailable(userId)) return false;
  const a = loadAccess(userId);
  return (a.permissions.alarms === 'read' || a.permissions.alarms === 'write') && (!requireTake || a.privileges.includes('take'));
}

/** ¿Recibiría este usuario el incidente? Conectado no se exige (lo usa el despacho tardío al conectarse). */
export function userMatchesEvent(userId, info, { requireTake = false } = {}) {
  if (!eligible(userId, requireTake)) return false;
  return userProfileFilters(userId).some((f) => filterMatches(f, info));
}

/** Usuarios conectados y disponibles con al menos un perfil que coincida. */
export const profileCandidates = (info, { requireTake = false } = {}) => connectedUserIds().filter((u) => userMatchesEvent(u, info, { requireTake }));

/** Usuarios conectados y disponibles del grupo explícito {roleIds, userIds}. */
export function poolCandidates(pool, { requireTake = false } = {}) {
  const ids = new Set(pool.userIds ?? []);
  if (pool.roleIds?.length)
    for (const r of db.prepare(`SELECT DISTINCT user_id FROM user_roles WHERE role_id IN (${pool.roleIds.map(() => '?').join(',')})`).all(...pool.roleIds)) ids.add(r.user_id);
  return connectedUserIds().filter((u) => ids.has(u) && eligible(u, requireTake));
}

// ---------------------------------------------------------------------------------------------------------------------
// Estado del operador (disponibilidad + perfiles)
// ---------------------------------------------------------------------------------------------------------------------
export function getOperatorState(userId) {
  const r = db.prepare('SELECT available FROM users WHERE id = ?').get(userId);
  return { available: r?.available !== 0, profileIds: profileIdsOf(userId) };
}

const usersWithPrivilege = (key) =>
  db
    .prepare(
      `SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
       LEFT JOIN role_privileges rp ON rp.role_id = r.id AND rp.key = ?
       WHERE u.active = 1 AND (r.name = 'Administrador' OR rp.key IS NOT NULL)`
    )
    .all(key)
    .map((r) => r.id);

/** Socket 'operator:changed' { userId, available, profileIds, online }: al propio usuario, a los Administradores y a quienes tienen 'assign_profiles'. */
export function emitOperatorChanged(userId) {
  const st = getOperatorState(userId);
  const payload = { userId, available: st.available, profileIds: st.profileIds, online: isUserConnected(userId) };
  emitAdmin('operator:changed', payload);
  emitToUsers([...new Set([userId, ...usersWithPrivilege('assign_profiles')])], 'operator:changed', payload);
}

/**
 * Cambia la disponibilidad y/o los perfiles de un usuario. `self`: el propio usuario (solo perfiles permitidos para él);
 * si no, quien tiene 'assign_profiles' (cualquier perfil existente). Devuelve {state} o {status, error, message}.
 */
export function setOperator(targetId, body, { actor, self }) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return E(400, 'VALIDATION', 'Cuerpo inválido.');
  const target = db.prepare('SELECT id, username, active FROM users WHERE id = ?').get(targetId);
  if (!target || !target.active) return E(404, 'NOT_FOUND', 'Usuario inexistente o inactivo.');
  if (body.available !== undefined && typeof body.available !== 'boolean') return E(400, 'VALIDATION', 'available debe ser true o false.');
  let profileIds;
  if (body.profileIds !== undefined) {
    if (!Array.isArray(body.profileIds) || body.profileIds.length > MAX_LIST) return E(400, 'VALIDATION', 'profileIds debe ser una lista.');
    profileIds = [...new Set(body.profileIds.map(int))];
    for (const id of profileIds) {
      const p = Number.isInteger(id) ? getProfile(id) : null;
      if (!p) return E(400, 'VALIDATION', `Perfil inexistente (#${id}).`);
      if (self && !allowedForUser(p, actor)) return E(403, 'FORBIDDEN', `No puede usar el perfil «${p.name}».`);
    }
  }
  if (body.available === undefined && profileIds === undefined) return E(400, 'VALIDATION', 'Indique available y/o profileIds.');
  const before = getOperatorState(target.id);
  db.transaction(() => {
    if (body.available !== undefined) db.prepare('UPDATE users SET available = ? WHERE id = ?').run(body.available ? 1 : 0, target.id);
    if (profileIds !== undefined) {
      db.prepare('DELETE FROM user_profiles WHERE user_id = ?').run(target.id);
      const ins = db.prepare('INSERT INTO user_profiles(user_id, profile_id, assigned_by, assigned_at) VALUES (?,?,?,?)');
      for (const id of profileIds) ins.run(target.id, id, actor?.id ?? null, now());
    }
  })();
  const after = getOperatorState(target.id);
  audit(actor?.id ?? null, 'operator_changed', { userId: target.id, username: target.username, available: after.available, profiles: after.profileIds.length, by: actor?.username ?? null, self: !!self });
  emitOperatorChanged(target.id);
  // Efectos sobre los incidentes: quien deja de estar disponible suelta lo asignado automáticamente; quien vuelve (o cambia de perfiles) recibe lo que le corresponde.
  if (!after.available) ops.onOperatorGone(target.id);
  else if (!before.available || JSON.stringify(before.profileIds) !== JSON.stringify(after.profileIds)) ops.onOperatorAvailable(target.id);
  return { state: after };
}

/** Lista para la gestión: todos los usuarios activos con su conexión, disponibilidad y perfiles. */
export function listOperators() {
  const users = db.prepare('SELECT id, username, available FROM users WHERE active = 1 ORDER BY username COLLATE NOCASE').all();
  return users.map((u) => ({
    userId: u.id,
    username: u.username,
    fullName: null, // el sistema no guarda nombres completos: se muestra el usuario
    roles: db.prepare('SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? ORDER BY r.id').all(u.id).map((r) => r.name),
    online: isUserConnected(u.id),
    available: u.available !== 0,
    profileIds: profileIdsOf(u.id),
  }));
}

