// Operación de incidentes (paridad con Mission Control, fase 2): estados, propiedad, destinatarios, tiempos de respuesta y
// resolución, vínculos, recordatorios y temporizadores persistentes. Los datos viven en alarm_events y tablas auxiliares.
import { db, audit, now } from '../db.js';
import { bus, emitSafe } from '../bus.js';
import { emitToUsers, emitTo, connectedUserIds } from '../realtime.js';
import { hasPrivilege, isAdminUser, loadAccess } from '../perms.js';
import { OWNERSHIP_TIMEOUT_MS, HOLD_MIN_MINUTES, HOLD_MAX_MINUTES, BUILTIN_STATE_KEYS } from '../constants.js';
import { parseJson } from './alarmConfig.js';
import { matchCond, openFlowIncidentForEvent, checkFlowClose, closeFlowIncident } from './incidents.js';
import { getEvent, getAlarm, canSeeEvent, filterVisible, publishEvent, logEvent, stateOf, closeEvent, closeEventRow, activateAlarm, childrenOfEvent, EVENT_SELECT_SQL, shapeEventRow } from './alarms.js';
import { profileCandidates, poolCandidates, userMatchesEvent, isAvailable, eventMatchInfo, emitOperatorChanged } from './operatorProfiles.js';

const E = (status, error, message, extra = {}) => ({ status, error, message, ...extra });
const iso = (ms) => new Date(ms).toISOString();
const userRef = (id) => (id == null ? null : db.prepare('SELECT id, username FROM users WHERE id = ?').get(id) ?? { id, username: `#${id}` });
const int = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN);
const placeholders = (a) => a.map(() => '?').join(',');

/** Ids de usuarios activos que tienen alguno de los roles. */
export function usersOfRoles(roleIds) {
  if (!roleIds?.length) return [];
  return db
    .prepare(`SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id WHERE u.active = 1 AND ur.role_id IN (${placeholders(roleIds)}) ORDER BY u.id`)
    .all(...roleIds)
    .map((r) => r.id);
}
const activeUsers = (ids) =>
  ids.length ? db.prepare(`SELECT id FROM users WHERE active = 1 AND id IN (${placeholders(ids)})`).all(...ids).map((r) => r.id) : [];

// ---------------------------------------------------------------------------------------------------------------------
// Temporizadores persistentes (alarm_event_timers). Se reprograman al arrancar; processDueTimers(nowMs) fuerza los vencidos.
// ---------------------------------------------------------------------------------------------------------------------
const mem = new Map();

function schedule(id, dueIso) {
  if (mem.has(id)) clearTimeout(mem.get(id));
  const delay = Math.min(Math.max(0, Date.parse(dueIso) - Date.now()), 2 ** 31 - 1);
  const t = setTimeout(() => {
    mem.delete(id);
    try {
      fireTimer(id, false);
    } catch (e) {
      console.error('[alarmas] error al vencer un temporizador:', e);
    }
  }, delay);
  t.unref?.();
  mem.set(id, t);
}

function addTimer(eventId, kind, dueIso, ref = null) {
  removeTimers(eventId, [kind], ref);
  const id = Number(db.prepare('INSERT INTO alarm_event_timers(event_id, kind, ref, due_at) VALUES (?,?,?,?)').run(eventId, kind, ref, dueIso).lastInsertRowid);
  schedule(id, dueIso);
  return id;
}

function removeTimers(eventId, kinds = null, ref = undefined) {
  const rows = db.prepare('SELECT id, kind, ref FROM alarm_event_timers WHERE event_id = ?').all(eventId).filter((r) => (!kinds || kinds.includes(r.kind)) && (ref === undefined || r.ref === ref));
  for (const r of rows) {
    if (mem.has(r.id)) (clearTimeout(mem.get(r.id)), mem.delete(r.id));
    db.prepare('DELETE FROM alarm_event_timers WHERE id = ?').run(r.id);
  }
}

/** Procesa los temporizadores vencidos a `nowMs` (también sirve para forzarlos en pruebas). Devuelve cuántos disparó. */
export function processDueTimers(nowMs = Date.now()) {
  const rows = db.prepare('SELECT id FROM alarm_event_timers WHERE due_at <= ? ORDER BY due_at, id').all(iso(nowMs));
  for (const r of rows) fireTimer(r.id, true);
  return rows.length;
}

function fireTimer(id, force) {
  const row = db.prepare('SELECT * FROM alarm_event_timers WHERE id = ?').get(id);
  if (!row) return;
  if (!force && Date.parse(row.due_at) > Date.now() + 100) return schedule(id, row.due_at); // el retardo se había recortado
  db.prepare('DELETE FROM alarm_event_timers WHERE id = ?').run(id);
  mem.delete(id);
  const ev = getEvent(row.event_id);
  if (!ev) return;
  if (row.kind === 'ownership') return resolveRequest(row.ref, 'timeout');
  if (ev.state === 'closed') return;
  if (row.kind === 'hold') return onHoldExpired(ev);
  if (row.kind === 'response') return onTtr(ev, 'response');
  if (row.kind === 'resolution_max') return onTtr(ev, 'resolution_max');
  if (row.kind === 'resolution_min') return onTtr(ev, 'resolution_min');
  if (row.kind === 'auto_close') return onAutoClose(ev);
  if (row.kind === 'reminder') return onReminder(ev);
}

/** Al arrancar: reprograma los temporizadores guardados y procesa los vencidos. Idempotente. */
let runtimeStarted = false;
export function initAlarmRuntime() {
  for (const r of db.prepare('SELECT id, due_at FROM alarm_event_timers').all()) schedule(r.id, r.due_at);
  // Solicitudes de propiedad pendientes sin temporizador (p. ej. si se perdió): se resuelven por tiempo.
  for (const r of db.prepare(`SELECT id, event_id, expires_at FROM ownership_requests WHERE status = 'pending'`).all()) {
    if (!db.prepare(`SELECT 1 FROM alarm_event_timers WHERE kind = 'ownership' AND ref = ?`).get(r.id)) addTimer(r.event_id, 'ownership', r.expires_at, r.id);
  }
  if (!runtimeStarted) {
    runtimeStarted = true;
    bus.on('user:connected', ({ userId }) => {
      onOperatorAvailable(userId);
      emitOperatorChanged(userId);
    });
    bus.on('user:disconnected', ({ userId }) => {
      onOperatorGone(userId);
      emitOperatorChanged(userId);
    });
  }
  processDueTimers();
  runAssignQueue();
}

/** Arma los temporizadores de una alarma recién activada (respuesta, resolución mínima/máxima, cierre automático). */
export function armActivationTimers(eventId, alarm, { responseDue, resolutionDue, resolutionMin }) {
  if (responseDue) addTimer(eventId, 'response', responseDue);
  if (resolutionDue) addTimer(eventId, 'resolution_max', resolutionDue);
  if (resolutionMin) addTimer(eventId, 'resolution_min', resolutionMin);
  if (alarm.autoCloseMinutes) addTimer(eventId, 'auto_close', iso(Date.now() + alarm.autoCloseMinutes * 60000));
}

/** Limpieza al cerrar un evento: temporizadores, recordatorio y solicitudes de propiedad pendientes. */
export function clearOnClose(eventId) {
  removeTimers(eventId);
  db.prepare('UPDATE alarm_event_reminders SET active = 0, next_at = NULL WHERE event_id = ?').run(eventId);
  cancelRequests(eventId, null, 'cancelled');
}

// ---- vencimientos ----
function ttrPayload(ev, kind, dueAt) {
  return { eventId: ev.id, kind, alarmId: ev.alarmId, alarmName: ev.alarmName, priority: ev.priority, dueAt, at: now() };
}
function audienceUsers(ev) {
  const ids = new Set();
  if (ev.ownerUserId != null) ids.add(ev.ownerUserId);
  for (const r of db.prepare('SELECT user_id, role_id FROM alarm_event_recipients WHERE event_id = ?').all(ev.id)) {
    if (r.user_id != null) ids.add(r.user_id);
    if (r.role_id != null) for (const u of usersOfRoles([r.role_id])) ids.add(u);
  }
  return [...ids];
}
/** Emite a dueño y destinatarios; si el incidente es visible para todos y no tiene ninguno, a quienes leen alarmas. */
function emitToAudience(ev, event, payload) {
  const users = audienceUsers(ev);
  if (users.length) emitToUsers(users, event, payload);
  if (ev.visibleAll && !users.length) emitTo(['alarms'], event, payload);
  else if (!ev.visibleAll) emitToUsers(audienceViewAll(), event, payload);
}
const audienceViewAll = () =>
  db
    .prepare(
      `SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
       LEFT JOIN role_privileges rp ON rp.role_id = r.id AND rp.key = 'view_all_alarms' WHERE u.active = 1 AND (r.name = 'Administrador' OR rp.key IS NOT NULL)`
    )
    .all()
    .map((r) => r.id);

function onTtr(ev, kind) {
  if (kind === 'response') {
    if (ev.status !== 'new') return;
    db.prepare('UPDATE alarm_events SET response_overdue = 1 WHERE id = ?').run(ev.id);
    logEvent(ev.id, 'ttr', 'Venció el tiempo máximo de respuesta', 'sistema');
    emitToAudience(ev, 'alarm:ttr', ttrPayload(ev, 'response', ev.responseDueAt));
  } else if (kind === 'resolution_max') {
    if (ev.status === 'resolved') return;
    db.prepare('UPDATE alarm_events SET resolution_overdue = 1 WHERE id = ?').run(ev.id);
    logEvent(ev.id, 'ttr', 'Venció el tiempo máximo de resolución', 'sistema');
    emitToAudience(ev, 'alarm:ttr', ttrPayload(ev, 'resolution_max', ev.resolutionDueAt));
  } else {
    logEvent(ev.id, 'ttr', 'Se cumplió el tiempo mínimo de resolución: ya se puede resolver', 'sistema');
    emitToAudience(ev, 'alarm:ttr', ttrPayload(ev, 'resolution_min', ev.resolutionMinAt));
  }
  const out = getEvent(ev.id);
  publishEvent(out);
}

function onAutoClose(ev) {
  if (ev.status !== 'new') return;
  const alarm = getAlarm(ev.alarmId);
  const reason = `Cerrada automáticamente: nadie la tomó en ${alarm?.autoCloseMinutes ?? '?'} min`;
  const inc = openFlowIncidentForEvent(ev.id);
  db.transaction(() => {
    closeEventRow(ev.id, 'sistema', null, { reason });
    if (inc) closeFlowIncident(inc, 'sistema', null, reason);
  })();
}

// ---------------------------------------------------------------------------------------------------------------------
// Estados de incidente
// ---------------------------------------------------------------------------------------------------------------------
const shapeState = (s) =>
  s && { id: s.id, key: s.key, name: s.name, color: s.color, builtin: !!s.builtin, allowedRoles: parseJson(s.allowed_roles, null), acceptedFrom: parseJson(s.accepted_from, []), ord: s.ord };
export const listStates = () => db.prepare('SELECT * FROM incident_states ORDER BY ord, id').all().map(shapeState);
export const getState = (key) => shapeState(db.prepare('SELECT * FROM incident_states WHERE key = ?').get(key));

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const KEY_RE = /^[a-z][a-z0-9_]{1,31}$/;

/** Crea (cur = null) o modifica un estado. Devuelve {state} o {status, error, message}. */
export function saveState(body, cur = null) {
  const name = String(body?.name ?? cur?.name ?? '').trim();
  if (!name || name.length > 40) return E(400, 'VALIDATION', 'El nombre es requerido (hasta 40 caracteres).');
  const color = body?.color === undefined ? (cur?.color ?? '#607d8b') : String(body.color);
  if (!COLOR_RE.test(color)) return E(400, 'VALIDATION', 'Color inválido (#RRGGBB).');
  let allowed = body?.allowedRoles === undefined ? (cur?.allowedRoles ?? null) : body.allowedRoles;
  if (allowed !== null) {
    if (!Array.isArray(allowed)) return E(400, 'VALIDATION', 'allowedRoles debe ser una lista de roles o null (todos).');
    allowed = [...new Set(allowed.map(Number))];
    for (const r of allowed) if (!Number.isInteger(r) || !db.prepare('SELECT 1 FROM roles WHERE id = ?').get(r)) return E(400, 'VALIDATION', 'Rol inexistente.');
  }
  let accepted = cur?.builtin ? cur.acceptedFrom : body?.acceptedFrom === undefined ? (cur?.acceptedFrom ?? []) : body.acceptedFrom;
  if (!Array.isArray(accepted)) return E(400, 'VALIDATION', 'acceptedFrom debe ser una lista de estados.');
  accepted = [...new Set(accepted.map(String))];
  if (!cur?.builtin) {
    const keys = new Set(listStates().map((s) => s.key));
    for (const k of accepted) if (!keys.has(k) || k === 'closed' || k === cur?.key) return E(400, 'VALIDATION', `Estado de origen inválido: ${k}.`);
  }
  if (!cur) {
    const key = String(body?.key ?? '').trim();
    if (!KEY_RE.test(key)) return E(400, 'VALIDATION', 'Clave inválida (minúsculas, números y guion bajo, 2 a 32 caracteres).');
    if (getState(key)) return E(409, 'DUPLICATE', 'Ya existe un estado con esa clave.');
    const ord = (db.prepare('SELECT COALESCE(MAX(ord), 0) AS m FROM incident_states').get().m ?? 0) + 1;
    db.prepare('INSERT INTO incident_states(key, name, color, builtin, allowed_roles, accepted_from, ord) VALUES (?,?,?,0,?,?,?)').run(
      key, name, color, allowed ? JSON.stringify(allowed) : null, JSON.stringify(accepted), ord
    );
    return { state: getState(key) };
  }
  if (body?.key !== undefined && body.key !== cur.key) return E(400, 'VALIDATION', 'La clave de un estado no se puede cambiar.');
  const ord = body?.ord === undefined ? cur.ord : Number(body.ord);
  if (!Number.isInteger(ord)) return E(400, 'VALIDATION', 'Orden inválido.');
  db.prepare('UPDATE incident_states SET name=?, color=?, allowed_roles=?, accepted_from=?, ord=? WHERE key=?').run(
    name, color, allowed ? JSON.stringify(allowed) : null, JSON.stringify(accepted), ord, cur.key
  );
  return { state: getState(cur.key) };
}

export function deleteState(key) {
  const cur = getState(key);
  if (!cur) return E(404, 'NOT_FOUND');
  if (cur.builtin) return E(409, 'BUILTIN', 'Los estados predefinidos no se pueden eliminar.');
  const used = db.prepare(`SELECT COUNT(*) AS n FROM alarm_events e WHERE e.state != 'closed' AND e.status = ?`).get(key).n;
  if (used) return E(409, 'IN_USE', `Hay ${used} incidente(s) abiertos en este estado.`);
  db.transaction(() => {
    db.prepare('DELETE FROM incident_states WHERE key = ?').run(key);
    for (const s of listStates()) {
      if (s.acceptedFrom.includes(key)) db.prepare('UPDATE incident_states SET accepted_from = ? WHERE key = ?').run(JSON.stringify(s.acceptedFrom.filter((k) => k !== key)), s.key);
    }
  })();
  return { ok: true };
}

/** ¿Se puede pasar de `from` a `to`? (reglas de transición; los permisos y requisitos se validan aparte). */
function transitionAllowed(from, to, toState) {
  if (from === to || from === 'closed' || to === 'new') return false;
  if (from === 'new') return true; // desde «Nuevo» se puede ir a cualquiera
  if (toState.builtin) return toState.acceptedFrom.includes(from) || !BUILTIN_STATE_KEYS.includes(from); // los personalizados llegan a los predefinidos
  const acc = toState.acceptedFrom;
  return !acc.length || acc.includes(from);
}

function userAllowedFor(user, toState) {
  if (!user || isAdminUser(user)) return true;
  if (!toState.allowedRoles) return true;
  return (user.roleIds ?? []).some((r) => toState.allowedRoles.includes(r));
}

/** Escribe un cambio de estado y todo lo que lo acompaña (respuesta, temporizadores, bitácora, auditoría y avisos). */
function applyStatus(ev, to, { by, userId = null, set = {}, text, auditExtra = {}, kind = null }) {
  const t = now();
  const cols = { status: to, state: stateOf(to), ...set };
  if (ev.status === 'new') {
    cols.response_at = t;
    cols.ack_at = ev.ackAt ?? t;
    cols.ack_by = ev.ackBy ?? by;
    if (ev.responseDueAt && t > ev.responseDueAt) cols.response_overdue = 1;
  }
  const keys = Object.keys(cols);
  db.prepare(`UPDATE alarm_events SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => cols[k]), ev.id);
  if (ev.status === 'new') removeTimers(ev.id, ['response', 'auto_close']);
  if (ev.status === 'on_hold') removeTimers(ev.id, ['hold']);
  if (to === 'resolved') removeTimers(ev.id, ['response', 'resolution_max', 'resolution_min', 'auto_close', 'hold']);
  logEvent(ev.id, 'status', text, by);
  if (kind !== 'ack') audit(userId, 'alarm_event_status', { eventId: ev.id, alarmId: ev.alarmId, from: ev.status, to, by, ...auditExtra });
  const out = getEvent(ev.id);
  publishEvent(out);
  emitSafe('alarm:state', { eventId: ev.id, state: out.state, status: out.status, event: out });
  emitSafe('incident:status', { eventId: ev.id, from: ev.status, to: out.status, event: out });
  syncCollab(ev.id);
  return out;
}

const stateName = (key) => getState(key)?.name ?? key;

/**
 * Cambia el estado de un incidente validando transiciones, permisos y requisitos.
 * opts: { by, userId, user (para permisos; sin él es una acción interna), reason, holdMinutes, force, kind }.
 * Errores: 404, 400 VALIDATION/REASON_REQUIRED, 403 FORBIDDEN, 409 INVALID_TRANSITION/PROCEDURE_INCOMPLETE/TOO_EARLY.
 */
export function changeStatus(id, to, { by = null, userId = null, user = null, reason = '', holdMinutes = null, force = false, kind = null } = {}) {
  const ev = getEvent(id);
  if (!ev) return E(404, 'NOT_FOUND');
  const target = typeof to === 'string' ? getState(to) : null;
  if (!target) return E(400, 'VALIDATION', 'Estado inexistente.');
  if (ev.state === 'closed') return E(409, 'INVALID_TRANSITION', 'El incidente ya está cerrado.');
  if (!userAllowedFor(user, target)) return E(403, 'FORBIDDEN', 'Su rol no puede pasar incidentes a este estado.');
  if (to !== 'closed' && (to === ev.status || !transitionAllowed(ev.status, to, target)))
    return E(409, 'INVALID_TRANSITION', `No se puede pasar de «${stateName(ev.status)}» a «${target.name}».`, { from: ev.status, to });
  const why = String(reason ?? '').trim().slice(0, 500);

  if (to === 'closed') {
    if (ev.status === 'resolved') return closeEvent(id, by, userId, { user });
    if (!force) return E(409, 'INVALID_TRANSITION', 'Para cerrar, el incidente debe estar resuelto.', { from: ev.status, to });
    if (user && !hasPrivilege(user, 'force_close')) return E(403, 'FORBIDDEN', 'No tiene permiso para forzar el cierre.', { privilege: 'force_close' });
    if (!why) return E(400, 'REASON_REQUIRED', 'Indique el motivo para cerrar sin resolver.');
    return closeEvent(id, by, userId, { force: true, reason: why, user });
  }

  if (to === 'on_hold') {
    if (user && !hasPrivilege(user, 'hold')) return E(403, 'FORBIDDEN', 'No tiene permiso para poner incidentes en espera.', { privilege: 'hold' });
    const m = int(holdMinutes);
    if (!Number.isInteger(m) || m < HOLD_MIN_MINUTES || m > HOLD_MAX_MINUTES)
      return E(400, 'VALIDATION', `La espera debe durar entre ${HOLD_MIN_MINUTES} minuto y ${HOLD_MAX_MINUTES / 60} horas (holdMinutes).`);
    const until = iso(Date.now() + m * 60000);
    const out = applyStatus(ev, to, {
      by, userId, set: { hold_until: until, hold_prev_status: ev.status }, text: `En espera por ${m} min${why ? `: ${why}` : ''}`, auditExtra: { holdMinutes: m, reason: why || undefined },
    });
    addTimer(ev.id, 'hold', until);
    return { event: out };
  }

  if (to === 'resolved') {
    const inc = openFlowIncidentForEvent(id);
    const incomplete = inc ? !!checkFlowClose(inc, {}).error : false;
    // El mínimo sigue vigente mientras su temporizador esté pendiente (al vencer se avisa y se elimina).
    const tooEarly =
      !!ev.resolutionMinAt && Date.now() < Date.parse(ev.resolutionMinAt) && !!db.prepare(`SELECT 1 FROM alarm_event_timers WHERE event_id = ? AND kind = 'resolution_min'`).get(id);
    let forced = false;
    if (incomplete || tooEarly) {
      if (!force) {
        return incomplete
          ? E(409, 'PROCEDURE_INCOMPLETE', 'El procedimiento no está completo.', { from: ev.status, to })
          : E(409, 'TOO_EARLY', 'Todavía no pasó el tiempo mínimo de resolución.', { resolutionMinAt: ev.resolutionMinAt });
      }
      if (user && !hasPrivilege(user, 'force_resolve')) return E(403, 'FORBIDDEN', 'No tiene permiso para forzar la resolución.', { privilege: 'force_resolve' });
      if (!why) return E(400, 'REASON_REQUIRED', 'Indique el motivo para resolver sin completar el procedimiento o antes del tiempo mínimo.');
      forced = true;
    }
    const t = now();
    const out = applyStatus(ev, to, {
      by, userId,
      set: {
        resolved_at: t, resolved_by: by, resolve_reason: forced ? why : null, hold_until: null,
        resolution_overdue: ev.resolutionDueAt && t > ev.resolutionDueAt ? 1 : ev.resolutionOverdue ? 1 : 0,
      },
      text: forced ? `Resuelto forzando: ${why}` : `Resuelto${why ? `: ${why}` : ''}`,
      auditExtra: { forced: forced || undefined, reason: why || undefined },
    });
    runAssignQueue(); // el dueño queda libre para otro incidente
    return { event: out };
  }

  // in_progress y estados personalizados. Salir de «Resuelto» lo reabre.
  const set = { hold_until: null };
  if (ev.status === 'resolved') Object.assign(set, { resolved_at: null, resolved_by: null, resolve_reason: null });
  const out = applyStatus(ev, to, { by, userId, set, text: `Estado: ${target.name}${why ? ` (${why})` : ''}`, auditExtra: { reason: why || undefined }, kind });
  runAssignQueue();
  return { event: out };
}

function onHoldExpired(ev) {
  if (ev.status !== 'on_hold') return;
  let to = ev.holdPrevStatus;
  if (!to || to === 'new' || to === 'on_hold' || to === 'closed' || !getState(to)) to = 'in_progress';
  applyStatus(ev, to, { by: 'sistema', set: { hold_until: null }, text: `Terminó la espera: vuelve a «${stateName(to)}»`, auditExtra: { reason: 'Espera vencida' } });
}

// ---------------------------------------------------------------------------------------------------------------------
// Destinatarios
// ---------------------------------------------------------------------------------------------------------------------
function ruleMatches(rule, { deviceId, mapId, date }) {
  const { deviceGroupIds, mapIds } = rule.areas;
  if (deviceGroupIds.length || mapIds.length) {
    let ok = false;
    if (deviceId != null && deviceGroupIds.length) {
      const g = db.prepare('SELECT group_id AS g FROM devices WHERE id = ?').get(deviceId)?.g;
      if (g != null && deviceGroupIds.includes(g)) ok = true;
    }
    if (!ok && mapIds.length) {
      if (mapId != null && mapIds.includes(mapId)) ok = true;
      else if (deviceId != null) {
        ok = !!db
          .prepare(`SELECT 1 FROM map_items WHERE kind = 'device' AND ref_id = ? AND map_id IN (${placeholders(mapIds)}) LIMIT 1`)
          .get(deviceId, ...mapIds);
      }
    }
    if (!ok) return false;
  }
  if (rule.schedule && !matchCond('schedule', rule.schedule, { date })) return false;
  return true;
}

/**
 * Resuelve los destinatarios de una alarma al activarse. Devuelve
 * { everyone, roleIds, userIds, pool (usuarios), restricted, usedFallback }.
 * onlyAvailable: se quedan solo los conectados (si no hay ninguno, todos los resueltos); sin resueltos, se usa el respaldo.
 */
export function resolveRecipients(alarm, { deviceId = null, mapId = null, date = new Date() } = {}) {
  const cfg = alarm.recipients;
  if (cfg.mode === 'everyone') return { everyone: true, roleIds: [], userIds: [], pool: [], restricted: false, usedFallback: false };
  let roleIds = [];
  let userIds = [];
  // Perfiles / asignación automática: usuarios conectados y disponibles con un perfil que coincida (o el grupo `pool`).
  // Si no hay nadie, se usa el respaldo (cfg.fallback; modo 'everyone' = visible para todos).
  let dispatchMode;
  if (cfg.mode === 'profiles' || cfg.mode === 'auto_assign') {
    dispatchMode = cfg.mode;
    const info = { alarm, priority: alarm.priority, deviceId, mapId };
    const cands = cfg.mode === 'auto_assign' && cfg.pool ? poolCandidates(cfg.pool, { requireTake: true }) : profileCandidates(info, { requireTake: cfg.mode === 'auto_assign' });
    if (cands.length) return { everyone: false, roleIds: [], userIds: [], pool: cands, restricted: true, usedFallback: false, dispatchMode };
    if (cfg.fallback.mode === 'everyone') return { everyone: true, roleIds: [], userIds: [], pool: [], restricted: false, usedFallback: true, dispatchMode };
    roleIds = cfg.fallback.roleIds;
    userIds = cfg.fallback.userIds;
    const fb = [...new Set([...usersOfRoles(roleIds), ...activeUsers(userIds)])];
    return { everyone: false, roleIds: [...new Set(roleIds)], userIds: [...new Set(userIds)], pool: fb, restricted: false, usedFallback: true, dispatchMode };
  }
  if (cfg.mode === 'roles') roleIds = cfg.roleIds;
  else if (cfg.mode === 'users') userIds = cfg.userIds;
  else {
    for (const r of cfg.rules) {
      if (!ruleMatches(r, { deviceId, mapId, date })) continue;
      roleIds = [...roleIds, ...r.roleIds];
      userIds = [...userIds, ...r.userIds];
    }
  }
  const expand = (roles, users) => [...new Set([...usersOfRoles(roles), ...activeUsers(users)])];
  let pool = expand(roleIds, userIds);
  let usedFallback = false;
  if (!pool.length) {
    if (cfg.fallback.mode === 'everyone') return { everyone: true, roleIds: [], userIds: [], pool: [], restricted: false, usedFallback: true };
    roleIds = cfg.fallback.roleIds;
    userIds = cfg.fallback.userIds;
    pool = expand(roleIds, userIds);
    usedFallback = true;
  }
  roleIds = [...new Set(roleIds)];
  userIds = [...new Set(userIds)];
  let restricted = false;
  if (cfg.onlyAvailable && pool.length) {
    const online = new Set(connectedUserIds().filter(isAvailable)); // conectados y marcados como disponibles
    const conn = pool.filter((u) => online.has(u));
    if (conn.length) {
      pool = conn;
      restricted = true;
    }
  }
  return { everyone: false, roleIds, userIds, pool, restricted, usedFallback };
}

/** Guarda los destinatarios resueltos (via 'dispatch'). Con onlyAvailable restringido se guardan solo los usuarios disponibles. */
export function persistRecipients(eventId, rec, by = null) {
  if (rec.everyone) return;
  const ins = db.prepare('INSERT INTO alarm_event_recipients(event_id, user_id, role_id, via, added_by, at) VALUES (?,?,?,?,?,?)');
  const at = now();
  if (rec.restricted) for (const u of rec.pool) ins.run(eventId, u, null, 'dispatch', by, at);
  else {
    for (const r of rec.roleIds) ins.run(eventId, null, r, 'dispatch', by, at);
    for (const u of activeUsers(rec.userIds)) ins.run(eventId, u, null, 'dispatch', by, at);
  }
}

export const listRecipients = (eventId) =>
  db
    .prepare(
      `SELECT r.id, r.user_id AS userId, u.username, r.role_id AS roleId, ro.name AS roleName, r.via, r.added_by AS addedBy, r.at
       FROM alarm_event_recipients r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN roles ro ON ro.id = r.role_id WHERE r.event_id = ? ORDER BY r.id`
    )
    .all(eventId);

// ---------------------------------------------------------------------------------------------------------------------
// Asignación automática (cola por prioridad)
// ---------------------------------------------------------------------------------------------------------------------
const busy = (userId) =>
  !!db.prepare(`SELECT 1 FROM alarm_events e WHERE e.owner_user_id = ? AND e.state != 'closed' AND ${'COALESCE(e.status, e.state)'} != 'resolved' LIMIT 1`).get(userId);

function candidatesFor(ev, alarm) {
  const online = connectedUserIds();
  let pool;
  const role = alarm.recipients.autoAssign?.roleId;
  if (role) pool = new Set(usersOfRoles([role]));
  else if (ev.visibleAll) pool = null; // todos los conectados
  else {
    pool = new Set();
    for (const r of db.prepare('SELECT user_id, role_id FROM alarm_event_recipients WHERE event_id = ?').all(ev.id)) {
      if (r.user_id != null) pool.add(r.user_id);
      if (r.role_id != null) for (const u of usersOfRoles([r.role_id])) pool.add(u);
    }
  }
  const ok = (uid) => {
    if (pool && !pool.has(uid)) return false;
    const a = loadAccess(uid);
    return (a.permissions.alarms === 'read' || a.permissions.alarms === 'write') && a.privileges.includes('take');
  };
  const list = online.filter(ok);
  if (!role && ev.visibleAll) {
    // Sin restricción: primero quienes no ven todo (operadores); los supervisores/administradores solo si no hay otros.
    const plain = list.filter((u) => !loadAccess(u).privileges.includes('view_all_alarms'));
    return [...plain, ...list.filter((u) => !plain.includes(u))];
  }
  return list;
}

/** Incidentes abiertos propios (no resueltos ni cerrados): la carga de un operador para la asignación automática por perfiles. */
const openLoad = (userId) =>
  db.prepare(`SELECT COUNT(*) AS n FROM alarm_events e WHERE e.owner_user_id = ? AND e.state != 'closed' AND COALESCE(e.status, e.state) != 'resolved'`).get(userId).n;

/** Candidatos del modo auto_assign: el grupo `pool` si existe; si no, los operadores con un perfil que coincida con el incidente. */
function autoAssignCandidates(ev, alarm, exclude = null) {
  const cfg = alarm.recipients;
  const list = cfg.pool ? poolCandidates(cfg.pool, { requireTake: true }) : profileCandidates(eventMatchInfo(ev, alarm), { requireTake: true });
  return list.filter((u) => u !== exclude);
}

/** Elige el candidato con menos incidentes abiertos propios; en un empate, por orden alfabético del usuario. */
function pickLeastLoaded(userIds) {
  if (!userIds.length) return null;
  const rows = userIds.map((id) => ({ id, n: openLoad(id), name: (userRef(id)?.username ?? '').toLowerCase() }));
  rows.sort((a, b) => a.n - b.n || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return rows[0].id;
}

function tryAssign(eventId) {
  const ev = getEvent(eventId);
  if (!ev || ev.status !== 'new' || ev.ownerUserId != null) return false;
  const alarm = getAlarm(ev.alarmId);
  if (!alarm) return false;
  const auto = alarm.recipients.mode === 'auto_assign';
  if (!auto && !(alarm.autoOpen || alarm.recipients.autoAssign)) return false;
  const cand = auto ? pickLeastLoaded(autoAssignCandidates(ev, alarm)) : candidatesFor(ev, alarm).find((u) => !busy(u));
  if (cand == null) return false;
  db.prepare('UPDATE alarm_events SET owner_user_id = ?, owner_since = ?, auto_owner = ? WHERE id = ?').run(cand, now(), auto ? 1 : 0, eventId);
  const u = userRef(cand);
  logEvent(eventId, 'owner', `Asignado automáticamente a ${u.username}`, 'sistema');
  audit(null, 'alarm_event_owner', { eventId, alarmId: ev.alarmId, op: 'auto_assign', to: u.username });
  const fresh = getEvent(eventId);
  if (alarm.autoOpen) applyStatus(fresh, 'in_progress', { by: 'sistema', text: `Abierto automáticamente por ${u.username}`, auditExtra: { reason: 'Apertura automática' } });
  else publishEvent(getEvent(eventId));
  return true;
}

/** Asigna dueño a los incidentes nuevos sin dueño (alarmas con autoAssign o auto_open), por prioridad y antigüedad. */
export function runAssignQueue() {
  const rows = db
    .prepare(
      `SELECT e.id FROM alarm_events e JOIN alarms a ON a.id = e.alarm_id
       WHERE e.state = 'active' AND e.owner_user_id IS NULL AND COALESCE(e.status, 'new') = 'new'
       ORDER BY COALESCE(e.priority, a.priority) DESC, e.id ASC`
    )
    .all();
  for (const r of rows) {
    try {
      tryAssign(r.id);
    } catch (e) {
      console.error('[alarmas] asignación automática:', e);
    }
  }
}
export const assignOnActivate = () => runAssignQueue();

// ---------------------------------------------------------------------------------------------------------------------
// Propiedad: tomar, liberar, reenviar, transferir (con consentimiento a 15 s)
// ---------------------------------------------------------------------------------------------------------------------
const openEvent = (id, user) => {
  const ev = getEvent(id);
  if (!ev) return { err: E(404, 'NOT_FOUND') };
  if (!canSeeEvent(user, ev)) return { err: E(404, 'NOT_FOUND') };
  if (ev.state === 'closed') return { err: E(409, 'INVALID_STATE', 'El incidente está cerrado.') };
  return { ev };
};

function setOwner(ev, newOwnerId, by, text, opType, { auto = false } = {}) {
  db.prepare('UPDATE alarm_events SET owner_user_id = ?, owner_since = ?, auto_owner = ? WHERE id = ?').run(newOwnerId, newOwnerId == null ? null : now(), auto && newOwnerId != null ? 1 : 0, ev.id);
  logEvent(ev.id, 'owner', text, by);
  audit(null, 'alarm_event_owner', { eventId: ev.id, alarmId: ev.alarmId, op: opType, by, from: userRef(ev.ownerUserId)?.username, to: userRef(newOwnerId)?.username });
  const out = getEvent(ev.id);
  publishEvent(out, { alsoTo: [ev.ownerUserId].filter((x) => x != null) });
  emitSafe('alarm:state', { eventId: ev.id, state: out.state, status: out.status, owner: newOwnerId, event: out });
  return out;
}

/** Tomar el incidente (sin dueño, o de otro operador con 'force' + 'take_override', o pidiendo consentimiento). */
export function takeEvent(id, user, { force = false } = {}) {
  if (!hasPrivilege(user, 'take')) return E(403, 'FORBIDDEN', 'No tiene permiso para tomar incidentes.', { privilege: 'take' });
  const { ev, err } = openEvent(id, user);
  if (err) return err;
  if (ev.ownerUserId === user.id) return { event: ev };
  const takeIt = (text, op) => {
    let out = setOwner(ev, user.id, user.username, text, op);
    if (out.status === 'new') {
      const r = changeStatus(id, 'in_progress', { by: user.username, userId: user.id, kind: 'take' });
      out = r.event ?? out;
    }
    cancelRequests(id, null, 'cancelled');
    return out;
  };
  if (ev.ownerUserId == null) return { event: takeIt(`${user.username} tomó el incidente`, 'take') };
  if (force) {
    if (!hasPrivilege(user, 'take_override')) return E(403, 'FORBIDDEN', 'No tiene permiso para tomar el incidente de otro operador.', { privilege: 'take_override' });
    const prev = ev.ownerUserId;
    const out = takeIt(`${user.username} tomó el incidente de ${ev.ownerName} (forzado)`, 'take_override');
    emitToUsers([prev], 'ownership:result', { requestId: null, eventId: id, kind: 'take', result: 'forced', transferred: true, owner: userRef(user.id) });
    return { event: out };
  }
  const r = createRequest({ ev, kind: 'take', fromUserId: ev.ownerUserId, toUserId: user.id, requestedBy: user });
  return r;
}

export function releaseEvent(id, user) {
  const { ev, err } = openEvent(id, user);
  if (err) return err;
  if (ev.ownerUserId == null) return E(409, 'NO_OWNER', 'El incidente no tiene dueño.');
  if (ev.ownerUserId !== user.id && !hasPrivilege(user, 'release_override'))
    return E(403, 'FORBIDDEN', 'No tiene permiso para liberar el incidente de otro operador.', { privilege: 'release_override' });
  cancelRequests(id, null, 'cancelled');
  const out = setOwner(ev, null, user.username, ev.ownerUserId === user.id ? `${user.username} liberó el incidente` : `${user.username} liberó el incidente de ${ev.ownerName}`, 'release');
  runAssignQueue();
  return { event: getEvent(out.id) };
}

/** Agrega destinatarios sin cambiar el dueño. */
export function forwardEvent(id, user, { userIds = [], roleIds = [] } = {}) {
  if (!hasPrivilege(user, 'forward')) return E(403, 'FORBIDDEN', 'No tiene permiso para reenviar incidentes.', { privilege: 'forward' });
  const { ev, err } = openEvent(id, user);
  if (err) return err;
  const us = Array.isArray(userIds) ? [...new Set(userIds.map(Number))] : null;
  const rs = Array.isArray(roleIds) ? [...new Set(roleIds.map(Number))] : null;
  if (!us || !rs || us.length + rs.length === 0 || us.length + rs.length > 50) return E(400, 'VALIDATION', 'Indique entre 1 y 50 usuarios o roles (userIds, roleIds).');
  for (const u of us) if (!Number.isInteger(u) || !db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1').get(u)) return E(400, 'VALIDATION', `Usuario inexistente o inactivo (#${u}).`);
  for (const r of rs) if (!Number.isInteger(r) || !db.prepare('SELECT 1 FROM roles WHERE id = ?').get(r)) return E(400, 'VALIDATION', `Rol inexistente (#${r}).`);
  const added = addRecipients(ev.id, us, rs, 'forward', user.username);
  logEvent(id, 'owner', `${user.username} reenvió el incidente a ${added.join(', ') || 'los mismos destinatarios'}`, user.username);
  audit(user.id, 'alarm_event_owner', { eventId: id, alarmId: ev.alarmId, op: 'forward', by: user.username, to: added.join(', ') });
  const out = getEvent(id);
  publishEvent(out);
  return { event: out };
}

function addRecipients(eventId, userIds, roleIds, via, by) {
  const names = [];
  const has = db.prepare('SELECT 1 FROM alarm_event_recipients WHERE event_id = ? AND user_id IS ? AND role_id IS ?');
  const ins = db.prepare('INSERT INTO alarm_event_recipients(event_id, user_id, role_id, via, added_by, at) VALUES (?,?,?,?,?,?)');
  for (const u of userIds) {
    if (has.get(eventId, u, null)) continue;
    ins.run(eventId, u, null, via, by, now());
    names.push(userRef(u).username);
  }
  for (const r of roleIds) {
    if (has.get(eventId, null, r)) continue;
    ins.run(eventId, null, r, via, by, now());
    names.push(`rol ${db.prepare('SELECT name FROM roles WHERE id = ?').get(r).name}`);
  }
  return names;
}

/** Transfiere: a un usuario (directo o con consentimiento de 15 s) o a un rol (queda sin dueño pero visible al rol). */
export function transferEvent(id, user, { userId = null, roleId = null, consent = false } = {}) {
  if (!hasPrivilege(user, 'transfer')) return E(403, 'FORBIDDEN', 'No tiene permiso para transferir incidentes.', { privilege: 'transfer' });
  const { ev, err } = openEvent(id, user);
  if (err) return err;
  const hasU = userId !== null && userId !== undefined && userId !== '';
  const hasR = roleId !== null && roleId !== undefined && roleId !== '';
  if (hasU === hasR) return E(400, 'VALIDATION', 'Indique un usuario (userId) o un rol (roleId).');
  if (hasR) {
    const rid = int(roleId);
    const role = Number.isInteger(rid) ? db.prepare('SELECT id, name FROM roles WHERE id = ?').get(rid) : null;
    if (!role) return E(400, 'VALIDATION', 'Rol inexistente.');
    if (consent) return E(400, 'VALIDATION', 'El consentimiento solo aplica al transferir a un usuario.');
    cancelRequests(id, null, 'cancelled');
    addRecipients(id, [], [role.id], 'transfer', user.username);
    const out = setOwner(ev, null, user.username, `${user.username} transfirió el incidente al rol ${role.name}`, 'transfer');
    runAssignQueue();
    return { event: getEvent(out.id) };
  }
  const uid = int(userId);
  if (!Number.isInteger(uid) || !db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1').get(uid)) return E(400, 'VALIDATION', 'Usuario inexistente o inactivo.');
  if (uid === ev.ownerUserId) return E(400, 'VALIDATION', 'El incidente ya es de ese usuario.');
  if (consent) return createRequest({ ev, kind: 'transfer', fromUserId: ev.ownerUserId, toUserId: uid, requestedBy: user });
  cancelRequests(id, null, 'cancelled');
  addRecipients(id, [uid], [], 'transfer', user.username);
  const out = setOwner(ev, uid, user.username, `${user.username} transfirió el incidente a ${userRef(uid).username}`, 'transfer');
  return { event: out };
}

function createRequest({ ev, kind, fromUserId, toUserId, requestedBy }) {
  const pending = db.prepare(`SELECT id FROM ownership_requests WHERE event_id = ? AND status = 'pending'`).get(ev.id);
  if (pending) return E(409, 'REQUEST_PENDING', 'Ya hay una solicitud de propiedad pendiente para este incidente.');
  const expiresAt = iso(Date.now() + OWNERSHIP_TIMEOUT_MS);
  const requestId = Number(
    db.prepare('INSERT INTO ownership_requests(event_id, kind, from_user_id, to_user_id, requested_by, status, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(ev.id, kind, fromUserId, toUserId, requestedBy.id, 'pending', now(), expiresAt).lastInsertRowid
  );
  addTimer(ev.id, 'ownership', expiresAt, requestId);
  const respondent = kind === 'take' ? fromUserId : toUserId;
  const payload = {
    requestId, eventId: ev.id, kind, alarmName: ev.alarmName, from: userRef(fromUserId), to: userRef(toUserId), requestedBy: userRef(requestedBy.id), expiresAt,
  };
  emitToUsers([respondent], 'ownership:request', payload);
  logEvent(ev.id, 'owner', kind === 'take' ? `${requestedBy.username} pidió tomar el incidente de ${userRef(fromUserId).username}` : `${requestedBy.username} ofreció transferir el incidente a ${userRef(toUserId).username}`, requestedBy.username);
  audit(requestedBy.id, 'alarm_event_owner', { eventId: ev.id, alarmId: ev.alarmId, op: `${kind}_request`, by: requestedBy.username, from: userRef(fromUserId)?.username, to: userRef(toUserId)?.username });
  return { status: 202, request: { requestId, expiresAt } };
}

const shapeRequest = (r) =>
  r && { requestId: r.id, eventId: r.event_id, kind: r.kind, status: r.status, from: userRef(r.from_user_id), to: userRef(r.to_user_id), requestedBy: userRef(r.requested_by), expiresAt: r.expires_at, createdAt: r.created_at };

/** Solicitudes pendientes que debe responder el usuario (para recuperarlas tras recargar). */
export function pendingRequestsFor(userId) {
  return db
    .prepare(`SELECT * FROM ownership_requests WHERE status = 'pending' AND ((kind = 'take' AND from_user_id = ?) OR (kind = 'transfer' AND to_user_id = ?)) ORDER BY id`)
    .all(userId, userId)
    .map(shapeRequest);
}
export const getRequest = (id) => shapeRequest(db.prepare('SELECT * FROM ownership_requests WHERE id = ?').get(id));

/** Respuesta del usuario a una solicitud. 403 si no es quien debe responder. */
export function respondRequest(requestId, user, accept) {
  const r = db.prepare('SELECT * FROM ownership_requests WHERE id = ?').get(requestId);
  if (!r) return E(404, 'NOT_FOUND');
  const respondent = r.kind === 'take' ? r.from_user_id : r.to_user_id;
  if (respondent !== user.id) return E(403, 'FORBIDDEN', 'La solicitud no es para usted.');
  if (r.status !== 'pending') return E(409, 'REQUEST_CLOSED', 'La solicitud ya no está pendiente.');
  return { result: resolveRequest(requestId, accept ? 'accepted' : 'rejected') };
}

/** Cierra una solicitud: 'accepted' | 'rejected' | 'timeout' | 'cancelled'. En 'take' el timeout transfiere (comportamiento Mission Control). */
function resolveRequest(requestId, result) {
  const r = db.prepare('SELECT * FROM ownership_requests WHERE id = ?').get(requestId);
  if (!r || r.status !== 'pending') return null;
  db.prepare('UPDATE ownership_requests SET status = ?, resolved_at = ? WHERE id = ?').run(result, now(), requestId);
  removeTimers(r.event_id, ['ownership'], requestId);
  let transferred = r.kind === 'take' ? result === 'accepted' || result === 'timeout' : result === 'accepted';
  const ev = getEvent(r.event_id);
  if (transferred && (!ev || ev.state === 'closed')) transferred = false;
  let owner = ev?.ownerUserId != null ? userRef(ev.ownerUserId) : null;
  if (transferred) {
    const to = userRef(r.to_user_id);
    const by = userRef(r.requested_by);
    if (r.kind === 'transfer') addRecipients(ev.id, [r.to_user_id], [], 'transfer', by.username);
    let out = setOwner(ev, r.to_user_id, by.username, r.kind === 'take'
      ? `${to.username} tomó el incidente (${result === 'timeout' ? 'el dueño no respondió en 15 s' : 'el dueño aceptó'})`
      : `${by.username} transfirió el incidente a ${to.username} (aceptado)`, r.kind);
    if (r.kind === 'take' && out.status === 'new') out = changeStatus(ev.id, 'in_progress', { by: to.username, userId: to.id, kind: 'take' }).event ?? out;
    owner = userRef(r.to_user_id);
  } else if (ev) {
    logEvent(ev.id, 'owner', result === 'cancelled' ? 'Solicitud de propiedad cancelada' : `Solicitud de propiedad ${result === 'rejected' ? 'rechazada' : 'sin respuesta: no se transfirió'}`, 'sistema');
  }
  const payload = { requestId, eventId: r.event_id, kind: r.kind, result, transferred, owner };
  emitToUsers([...new Set([r.from_user_id, r.to_user_id, r.requested_by].filter((x) => x != null))], 'ownership:result', payload);
  if (!transferred && ev) runAssignQueue();
  return payload;
}

function cancelRequests(eventId, exceptId, result) {
  for (const r of db.prepare(`SELECT id FROM ownership_requests WHERE event_id = ? AND status = 'pending'`).all(eventId)) if (r.id !== exceptId) resolveRequest(r.id, result);
}

/** Usuarios activos para elegir destinatarios/transferir: id, nombre, roles y si están conectados. */
export function listAssignees() {
  const online = new Set(connectedUserIds());
  return db.prepare('SELECT id, username FROM users WHERE active = 1 ORDER BY username COLLATE NOCASE').all().map((u) => ({
    ...u,
    roleIds: db.prepare('SELECT role_id FROM user_roles WHERE user_id = ?').all(u.id).map((r) => r.role_id),
    connected: online.has(u.id),
  }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Vínculos y similares
// ---------------------------------------------------------------------------------------------------------------------
const pairOf = (a, b) => (a < b ? [a, b] : [b, a]);

export function linkEvents(id, otherId, user) {
  if (!hasPrivilege(user, 'link')) return E(403, 'FORBIDDEN', 'No tiene permiso para vincular incidentes.', { privilege: 'link' });
  if (!Number.isInteger(otherId)) return E(400, 'VALIDATION', 'Incidente inválido.');
  if (id === otherId) return E(400, 'VALIDATION', 'No se puede vincular un incidente consigo mismo.');
  const a = getEvent(id);
  const b = getEvent(otherId);
  if (!a || !canSeeEvent(user, a) || !b || !canSeeEvent(user, b)) return E(404, 'NOT_FOUND');
  const [x, y] = pairOf(id, otherId);
  if (db.prepare('SELECT 1 FROM alarm_event_links WHERE a_id = ? AND b_id = ?').get(x, y)) return E(409, 'ALREADY_LINKED', 'Los incidentes ya están vinculados.');
  db.prepare('INSERT INTO alarm_event_links(a_id, b_id, by, at) VALUES (?,?,?,?)').run(x, y, user.username, now());
  logEvent(id, 'link', `${user.username} vinculó el incidente #${otherId}`, user.username);
  logEvent(otherId, 'link', `${user.username} vinculó el incidente #${id}`, user.username);
  audit(user.id, 'alarm_event_link', { eventId: id, otherId, op: 'link', by: user.username });
  return { links: listLinks(id, user) };
}

export function unlinkEvents(id, otherId, user) {
  if (!hasPrivilege(user, 'link')) return E(403, 'FORBIDDEN', 'No tiene permiso para vincular incidentes.', { privilege: 'link' });
  const [x, y] = pairOf(id, otherId);
  const a = getEvent(id);
  if (!a || !canSeeEvent(user, a)) return E(404, 'NOT_FOUND');
  if (!db.prepare('DELETE FROM alarm_event_links WHERE a_id = ? AND b_id = ?').run(x, y).changes) return E(404, 'NOT_FOUND', 'Los incidentes no están vinculados.');
  logEvent(id, 'link', `${user.username} desvinculó el incidente #${otherId}`, user.username);
  logEvent(otherId, 'link', `${user.username} desvinculó el incidente #${id}`, user.username);
  audit(user.id, 'alarm_event_link', { eventId: id, otherId, op: 'unlink', by: user.username });
  return { links: listLinks(id, user) };
}

const summary = (e) => ({ id: e.id, alarmId: e.alarmId, alarmName: e.alarmName, priority: e.priority, status: e.status, statusName: e.statusName, state: e.state, activatedAt: e.activatedAt, deviceId: e.deviceId });

export function listLinks(id, user) {
  const rows = db.prepare('SELECT a_id, b_id, by, at FROM alarm_event_links WHERE a_id = ? OR b_id = ? ORDER BY at, a_id').all(id, id);
  const out = [];
  for (const r of rows) {
    const other = getEvent(r.a_id === id ? r.b_id : r.a_id);
    if (other && canSeeEvent(user, other)) out.push({ ...summary(other), linkedBy: r.by, linkedAt: r.at });
  }
  return out;
}

const WINDOWS = { hour: 3600e3, day: 86400e3, week: 7 * 86400e3, month: 30 * 86400e3 };
export const SIMILAR_WINDOWS = Object.keys(WINDOWS);

/** Incidentes de la misma alarma o del mismo dispositivo, activados dentro de la ventana (± alrededor de la activación). Máx. 50. */
export function similarEvents(id, windowKey, user) {
  const ev = getEvent(id);
  if (!ev || !canSeeEvent(user, ev)) return E(404, 'NOT_FOUND');
  const w = WINDOWS[windowKey ?? 'day'];
  if (!w) return E(400, 'VALIDATION', 'Ventana inválida (hour, day, week, month).');
  const center = Date.parse(ev.activatedAt);
  const rows = db
    .prepare(
      `${EVENT_SELECT_SQL} WHERE e.id != ? AND e.activated_at >= ? AND e.activated_at <= ? AND (e.alarm_id = ? OR (? IS NOT NULL AND e.device_id = ?))
       ORDER BY e.id DESC LIMIT 200`
    )
    .all(id, iso(center - w), iso(center + w), ev.alarmId, ev.deviceId, ev.deviceId)
    .map(shapeEventRow);
  return { events: filterVisible(user, rows).slice(0, 50) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Recordatorios
// ---------------------------------------------------------------------------------------------------------------------
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
function nextDaily(time, fromMs) {
  const [, h, m] = HHMM.exec(time);
  const d = new Date(fromMs);
  d.setHours(Number(h), Number(m), 0, 0);
  if (d.getTime() <= fromMs) d.setDate(d.getDate() + 1);
  return d.toISOString();
}

const shapeReminder = (r) =>
  !r ? null : { eventId: r.event_id, message: r.message, mode: r.mode, at: r.at, everyMinutes: r.every_minutes, time: r.time, nextAt: r.next_at, active: !!r.active, createdBy: r.created_by, createdAt: r.created_at };
export const getReminder = (eventId) => shapeReminder(db.prepare('SELECT * FROM alarm_event_reminders WHERE event_id = ?').get(eventId));

export function setReminder(id, user, body) {
  if (!hasPrivilege(user, 'reminders')) return E(403, 'FORBIDDEN', 'No tiene permiso para programar recordatorios.', { privilege: 'reminders' });
  const { ev, err } = openEvent(id, user);
  if (err) return err;
  const message = String(body?.message ?? '').trim();
  if (!message || message.length > 300) return E(400, 'VALIDATION', 'El mensaje es requerido (hasta 300 caracteres).');
  const mode = body?.mode;
  const nowMs = Date.now();
  let at = null;
  let every = null;
  let time = null;
  let next;
  if (mode === 'once') {
    const ms = Date.parse(String(body?.at ?? ''));
    if (!Number.isFinite(ms)) return E(400, 'VALIDATION', 'Fecha y hora inválidas (at, formato ISO).');
    if (ms <= nowMs) return E(400, 'VALIDATION', 'La fecha del recordatorio debe ser futura.');
    at = iso(ms);
    next = at;
  } else if (mode === 'interval') {
    every = int(body?.everyMinutes);
    if (!Number.isInteger(every) || every < 1 || every > 1440) return E(400, 'VALIDATION', 'everyMinutes debe estar entre 1 y 1440.');
    next = iso(nowMs + every * 60000);
  } else if (mode === 'daily') {
    time = String(body?.time ?? '');
    if (!HHMM.test(time)) return E(400, 'VALIDATION', 'La hora debe tener el formato HH:MM.');
    next = nextDaily(time, nowMs);
  } else return E(400, 'VALIDATION', 'Modo inválido (once, interval, daily).');
  db.prepare(
    `INSERT INTO alarm_event_reminders(event_id, message, mode, at, every_minutes, time, next_at, created_by, active, created_at) VALUES (?,?,?,?,?,?,?,?,1,?)
     ON CONFLICT(event_id) DO UPDATE SET message = excluded.message, mode = excluded.mode, at = excluded.at, every_minutes = excluded.every_minutes,
       time = excluded.time, next_at = excluded.next_at, created_by = excluded.created_by, active = 1`
  ).run(id, message, mode, at, every, time, next, user.username, now());
  addTimer(id, 'reminder', next);
  logEvent(id, 'reminder', `${user.username} programó un recordatorio: ${message}`, user.username);
  audit(user.id, 'alarm_event_reminder', { eventId: id, alarmId: ev.alarmId, op: 'set', mode, by: user.username });
  const out = getEvent(id);
  publishEvent(out);
  return { reminder: getReminder(id), event: out };
}

export function deleteReminder(id, user) {
  if (!hasPrivilege(user, 'reminders')) return E(403, 'FORBIDDEN', 'No tiene permiso para programar recordatorios.', { privilege: 'reminders' });
  const ev = getEvent(id);
  if (!ev || !canSeeEvent(user, ev)) return E(404, 'NOT_FOUND');
  if (!db.prepare('DELETE FROM alarm_event_reminders WHERE event_id = ?').run(id).changes) return E(404, 'NOT_FOUND', 'El incidente no tiene recordatorio.');
  removeTimers(id, ['reminder']);
  logEvent(id, 'reminder', `${user.username} quitó el recordatorio`, user.username);
  audit(user.id, 'alarm_event_reminder', { eventId: id, alarmId: ev.alarmId, op: 'remove', by: user.username });
  const out = getEvent(id);
  publishEvent(out);
  return { event: out };
}

function onReminder(ev) {
  const r = db.prepare('SELECT * FROM alarm_event_reminders WHERE event_id = ? AND active = 1').get(ev.id);
  if (!r) return;
  emitToAudience(ev, 'alarm:reminder', { eventId: ev.id, message: r.message, alarmName: ev.alarmName, at: now() });
  logEvent(ev.id, 'reminder', `Recordatorio: ${r.message}`, 'sistema');
  const nowMs = Date.now();
  let next = null;
  if (r.mode === 'interval') next = iso(nowMs + r.every_minutes * 60000);
  else if (r.mode === 'daily') next = nextDaily(r.time, nowMs);
  db.prepare('UPDATE alarm_event_reminders SET next_at = ?, active = ? WHERE event_id = ?').run(next, next ? 1 : 0, ev.id);
  if (next) addTimer(ev.id, 'reminder', next);
  publishEvent(getEvent(ev.id));
}

// ---------------------------------------------------------------------------------------------------------------------
// Fase 3A: operaciones internas (sin usuario) usadas por automatizaciones y procedimientos
// ---------------------------------------------------------------------------------------------------------------------
/** Reenvía un incidente (agrega destinatarios) en nombre del sistema. Devuelve {event, added} o un error. */
export function forwardSystem(id, { userIds = [], roleIds = [] } = {}, by = 'sistema') {
  const ev = getEvent(id);
  if (!ev) return E(404, 'NOT_FOUND');
  if (ev.state === 'closed') return E(409, 'INVALID_STATE', 'El incidente está cerrado.');
  const us = [...new Set(userIds.map(Number))].filter((u) => activeUsers([u]).length);
  const rs = [...new Set(roleIds.map(Number))].filter((r) => db.prepare('SELECT 1 FROM roles WHERE id = ?').get(r));
  if (!us.length && !rs.length) return E(400, 'VALIDATION', 'Sin usuarios ni roles válidos.');
  const added = addRecipients(id, us, rs, 'forward', by);
  logEvent(id, 'owner', `${by} reenvió el incidente a ${added.join(', ') || 'los mismos destinatarios'}`, by);
  audit(null, 'alarm_event_owner', { eventId: id, alarmId: ev.alarmId, op: 'forward', by, to: added.join(', ') });
  const out = getEvent(id);
  publishEvent(out);
  return { event: out, added };
}

/** Transfiere un incidente a un usuario (sin consentimiento) en nombre del sistema. */
export function transferSystem(id, userId, by = 'sistema') {
  const ev = getEvent(id);
  if (!ev) return E(404, 'NOT_FOUND');
  if (ev.state === 'closed') return E(409, 'INVALID_STATE', 'El incidente está cerrado.');
  if (!activeUsers([userId]).length) return E(400, 'VALIDATION', 'Usuario inexistente o inactivo.');
  if (userId === ev.ownerUserId) return E(400, 'VALIDATION', 'El incidente ya es de ese usuario.');
  cancelRequests(id, null, 'cancelled');
  addRecipients(id, [userId], [], 'transfer', by);
  const out = setOwner(ev, userId, by, `${by} transfirió el incidente a ${userRef(userId).username}`, 'transfer');
  return { event: out };
}

/** Programa un recordatorio único dentro de `minutes` minutos en nombre del sistema. */
export function reminderSystem(id, { minutes, message }, by = 'sistema') {
  const ev = getEvent(id);
  if (!ev) return E(404, 'NOT_FOUND');
  if (ev.state === 'closed') return E(409, 'INVALID_STATE', 'El incidente está cerrado.');
  const next = iso(Date.now() + minutes * 60000);
  db.prepare(
    `INSERT INTO alarm_event_reminders(event_id, message, mode, at, every_minutes, time, next_at, created_by, active, created_at) VALUES (?,?,'once',?,NULL,NULL,?,?,1,?)
     ON CONFLICT(event_id) DO UPDATE SET message = excluded.message, mode = 'once', at = excluded.at, every_minutes = NULL, time = NULL, next_at = excluded.next_at, created_by = excluded.created_by, active = 1`
  ).run(id, String(message).slice(0, 300), next, next, by, now());
  addTimer(id, 'reminder', next);
  logEvent(id, 'reminder', `${by} programó un recordatorio: ${message}`, by);
  audit(null, 'alarm_event_reminder', { eventId: id, alarmId: ev.alarmId, op: 'set', mode: 'once', by });
  publishEvent(getEvent(id));
  return { reminder: getReminder(id) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Incidentes colaborativos: subincidentes y sincronización de estados
// ---------------------------------------------------------------------------------------------------------------------
/**
 * Agrega un subincidente (de una alarma simple) a un incidente colaborativo abierto. Con `user`: solo el dueño del padre o
 * quien tenga 'alarm_manual_trigger'. Devuelve {event: hijo} o un error.
 */
export function addSubEvent(parentId, alarmId, { by = null, userId = null, user = null } = {}) {
  const parent = getEvent(parentId);
  if (!parent) return E(404, 'NOT_FOUND');
  if (parent.kind !== 'collaborative') return E(409, 'NOT_COLLABORATIVE', 'El incidente no es colaborativo.');
  if (parent.state === 'closed') return E(409, 'INVALID_STATE', 'El incidente está cerrado.');
  if (user && parent.ownerUserId !== user.id && !hasPrivilege(user, 'alarm_manual_trigger'))
    return E(403, 'FORBIDDEN', 'Solo el dueño del incidente o quien puede activar alarmas manualmente puede agregar subincidentes.', { privilege: 'alarm_manual_trigger' });
  const id = int(alarmId);
  const alarm = Number.isInteger(id) ? getAlarm(id) : null;
  if (!alarm) return E(400, 'VALIDATION', 'Alarma inexistente.');
  if (alarm.kind !== 'simple') return E(400, 'VALIDATION', 'Solo se admiten alarmas simples como subincidente.');
  if (!alarm.enabled) return E(409, 'DISABLED', 'La alarma está deshabilitada.');
  const r = activateAlarm(id, { source: user ? 'manual' : 'automation', by, userId, detail: `Subincidente del incidente #${parentId}`, deviceId: parent.deviceId, mapId: parent.mapId, parentEventId: parentId });
  if (!r.event) return E(r.status ?? 409, r.error ?? 'ERROR', r.message);
  logEvent(parentId, 'sub', `${by ?? 'sistema'} agregó el subincidente #${r.event.id}: ${alarm.name}`, by ?? 'sistema');
  publishEvent(getEvent(parentId));
  return { event: r.event };
}

let syncing = 0; // >0 mientras se propaga un cambio (los cambios sincronizados no vuelven a propagarse)
const syncText = (id) => `Sincronizado desde el incidente #${id}`;

function syncTo(target, to, originId, holdMinutes = null) {
  if (target.state === 'closed' || target.status === to) return false;
  const why = syncText(originId);
  const r =
    to === 'closed'
      ? closeEvent(target.id, 'sistema', null, { force: true, reason: why })
      : changeStatus(target.id, to, { by: 'sistema', userId: null, reason: why, force: true, holdMinutes });
  if (r?.error) return false;
  logEvent(target.id, 'sync', why, 'sistema');
  return true;
}

/**
 * Sincroniza padre e hijos tras un cambio de estado (reglas de Mission Control):
 *  - el padre pasa a X (salvo «Nuevo»): los hijos no cerrados pasan a X;
 *  - un hijo deja «Nuevo» y el padre está en «Nuevo»: el padre pasa a «En curso»;
 *  - todos los hijos no cerrados están «Resueltos»: el padre se resuelve; todos cerrados: el padre se cierra.
 */
export function syncCollab(eventId) {
  if (syncing) return;
  const ev = getEvent(eventId);
  if (!ev) return;
  syncing++;
  try {
    if (ev.kind === 'collaborative') {
      if (ev.status === 'new') return;
      const hold = ev.status === 'on_hold' && ev.holdUntil ? Math.max(1, Math.ceil((Date.parse(ev.holdUntil) - Date.now()) / 60000)) : null;
      for (const c of childrenOfEvent(ev.id)) {
        const child = getEvent(c.id);
        if (child) syncTo(child, ev.status, ev.id, hold);
      }
    } else if (ev.parentEventId != null) {
      const parent = getEvent(ev.parentEventId);
      if (!parent || parent.state === 'closed') return;
      const open = childrenOfEvent(parent.id).filter((c) => c.status !== 'closed');
      let to = null;
      if (open.length === 0) to = 'closed';
      else if (open.every((c) => c.status === 'resolved')) to = 'resolved';
      else if (parent.status === 'new' && ev.status !== 'new') to = 'in_progress';
      if (to) syncTo(parent, to, ev.id);
    }
  } finally {
    syncing--;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Perfiles de operador: despacho tardío y reasignación (conexión y disponibilidad)
// ---------------------------------------------------------------------------------------------------------------------
const OPEN_DISPATCHED = `SELECT e.id FROM alarm_events e WHERE e.dispatch_mode IS NOT NULL AND e.state != 'closed' AND e.visible_all = 0 ORDER BY e.id`;

/** Agrega al usuario como destinatario de los incidentes abiertos despachados por perfiles que le correspondan. */
function addToOpenDispatched(userId) {
  for (const r of db.prepare(OPEN_DISPATCHED).all()) {
    const ev = getEvent(r.id);
    if (!ev || ev.ownerUserId === userId) continue;
    if (db.prepare('SELECT 1 FROM alarm_event_recipients WHERE event_id = ? AND user_id = ?').get(ev.id, userId)) continue;
    const alarm = getAlarm(ev.alarmId);
    if (!alarm || !userMatchesEvent(userId, eventMatchInfo(ev, alarm), { requireTake: alarm.recipients.mode === 'auto_assign' })) continue;
    addRecipients(ev.id, [userId], [], 'dispatch', 'sistema');
    publishEvent(getEvent(ev.id));
  }
}

/** El operador se conectó, volvió a estar disponible o cambió de perfiles: recibe lo que le corresponde y se reparte lo pendiente. */
export function onOperatorAvailable(userId) {
  try {
    if (isAvailable(userId)) addToOpenDispatched(userId);
  } catch (e) {
    console.error('[alarmas] despacho por perfiles:', e);
  }
  runAssignQueue();
}

/** Despacha al respaldo un incidente que quedó sin operadores (modo profiles/auto_assign). */
function dispatchToFallback(ev, alarm) {
  const fb = alarm.recipients.fallback;
  if (ev.visibleAll) return;
  if (fb.mode === 'everyone') db.prepare('UPDATE alarm_events SET visible_all = 1 WHERE id = ?').run(ev.id);
  else addRecipients(ev.id, activeUsers(fb.userIds), fb.roleIds, 'dispatch', 'sistema');
}

/**
 * El operador se desconectó o pasó a no disponible: sus incidentes asignados automáticamente y aún sin resolver se liberan y
 * se reasignan al siguiente candidato; si no hay, quedan sin dueño y se despachan al respaldo.
 */
export function onOperatorGone(userId) {
  const rows = db
    .prepare(
      `SELECT e.id FROM alarm_events e WHERE e.owner_user_id = ? AND e.auto_owner = 1 AND e.dispatch_mode = 'auto_assign'
         AND e.state != 'closed' AND COALESCE(e.status, e.state) != 'resolved' ORDER BY e.id`
    )
    .all(userId);
  for (const r of rows) {
    try {
      const ev = getEvent(r.id);
      const alarm = ev && getAlarm(ev.alarmId);
      if (!ev || !alarm) continue;
      const gone = userRef(userId)?.username ?? `#${userId}`;
      setOwner(ev, null, 'sistema', `${gone} se desconectó o no está disponible: incidente liberado`, 'release');
      const fresh = getEvent(r.id);
      const cand = pickLeastLoaded(autoAssignCandidates(fresh, alarm, userId));
      if (cand != null) {
        addRecipients(r.id, [cand], [], 'dispatch', 'sistema');
        setOwner(fresh, cand, 'sistema', `Asignado automáticamente a ${userRef(cand).username}`, 'auto_assign', { auto: true });
      } else {
        dispatchToFallback(fresh, alarm);
        logEvent(r.id, 'owner', 'Sin operadores disponibles: el incidente quedó sin dueño y se despachó al respaldo', 'sistema');
        publishEvent(getEvent(r.id), { alsoTo: [userId] });
      }
    } catch (e) {
      console.error('[alarmas] reasignación automática:', e);
    }
  }
}

