import { db, audit, now } from '../db.js';
import { bus, emitSafe } from '../bus.js';
import { emitTo, emitToUsers } from '../realtime.js';
import { loadAccess, hasPrivilege } from '../perms.js';
import { createIncident, addIncidentLog, getIncident, openFlowIncidentForEvent, checkFlowClose, closeFlowIncident } from './incidents.js';
import { parseJson, normalizeSound, normalizeTimes, normalizeRecipients } from './alarmConfig.js';
import * as ops from './alarmOps.js';
import { exportToDisk } from './incidentExport.js';
import { isModuleEnabled } from './modules.js';

export const TRIGGER_TYPES = ['manual', 'device_status', 'mqtt_input'];
export const DEVICE_TRIGGER_STATUS = ['offline', 'fault', 'alarm'];

const ALARM_SELECT = `SELECT a.id, a.name, a.priority, a.description, a.protocol_id AS protocolId,
  p.name AS protocolName, a.enabled, a.trigger_type AS triggerType, a.trigger_config AS triggerConfig,
  a.camera_ids AS cameraIds, a.created_at AS createdAt, a.allow_manual AS allowManual, a.icon, a.color, a.sound,
  a.category_id AS categoryId, (SELECT c.name FROM alarm_categories c WHERE c.id = a.category_id) AS categoryName,
  a.auto_close_minutes AS autoCloseMinutes, a.auto_open AS autoOpen, a.times, a.recipients,
  a.kind, a.export_on_close AS exportOnClose, a.export_format AS exportFormat
  FROM alarms a LEFT JOIN protocols p ON p.id = a.protocol_id`;

/** Subalarmas (ids, en orden) de una alarma colaborativa. */
export const subAlarmIdsOf = (alarmId) =>
  db.prepare('SELECT child_alarm_id AS id FROM alarm_sub_alarms WHERE parent_alarm_id = ? ORDER BY sort, child_alarm_id').all(alarmId).map((r) => r.id);

/** Reemplaza las subalarmas de una alarma colaborativa (lista ordenada; vacía si es simple). */
export function setSubAlarms(alarmId, ids) {
  db.prepare('DELETE FROM alarm_sub_alarms WHERE parent_alarm_id = ?').run(alarmId);
  const ins = db.prepare('INSERT INTO alarm_sub_alarms(parent_alarm_id, child_alarm_id, sort) VALUES (?,?,?)');
  ids.forEach((id, i) => ins.run(alarmId, id, i));
}

export const shapeAlarm = (a) => {
  if (!a) return a;
  const ids = parseJson(a.cameraIds);
  return {
    ...a,
    kind: a.kind === 'collaborative' ? 'collaborative' : 'simple',
    subAlarmIds: a.kind === 'collaborative' ? subAlarmIdsOf(a.id) : [],
    exportOnClose: !!a.exportOnClose,
    exportFormat: a.exportFormat || 'pdf',
    enabled: !!a.enabled,
    triggerConfig: parseJson(a.triggerConfig),
    cameraIds: Array.isArray(ids) ? ids.map(Number).filter(Number.isInteger) : [],
    allowManual: !!a.allowManual,
    icon: a.icon ?? null,
    color: a.color ?? null,
    sound: normalizeSound(a.sound),
    autoCloseMinutes: a.autoCloseMinutes ?? null,
    autoOpen: !!a.autoOpen,
    times: normalizeTimes(a.times),
    recipients: normalizeRecipients(a.recipients),
  };
};
export const getAlarm = (id) => shapeAlarm(db.prepare(`${ALARM_SELECT} WHERE a.id = ?`).get(id));
export const listAlarms = () => db.prepare(`${ALARM_SELECT} ORDER BY a.priority DESC, a.name`).all().map(shapeAlarm);

// Estado del incidente: clave de `alarm_events.status`; las filas antiguas sin `status` se derivan de `state`.
export const STATUS_SQL = `COALESCE(e.status, CASE e.state WHEN 'active' THEN 'new' WHEN 'acknowledged' THEN 'in_progress' ELSE 'closed' END)`;
/** `state` (compatibilidad) derivado de la clave de estado: new -> active, closed -> closed, cualquier otro -> acknowledged. */
export const stateOf = (status) => (status === 'new' ? 'active' : status === 'closed' ? 'closed' : 'acknowledged');

// La prioridad es la del evento (puede cambiar durante el protocolo); si no la tiene, la de la alarma.
const EVENT_SELECT = `SELECT e.id, e.alarm_id AS alarmId, a.name AS alarmName, COALESCE(e.priority, a.priority) AS priority,
  a.priority AS alarmPriority, a.protocol_id AS protocolId, e.device_id AS deviceId, e.camera_id AS cameraId, e.map_id AS mapId, e.state, ${STATUS_SQL} AS status,
  COALESCE((SELECT s.name FROM incident_states s WHERE s.key = ${STATUS_SQL}), ${STATUS_SQL}) AS statusName,
  (SELECT s.color FROM incident_states s WHERE s.key = ${STATUS_SQL}) AS statusColor,
  e.source, e.detail, e.activated_at AS activatedAt, e.activated_by AS activatedBy, e.ack_at AS ackAt, e.ack_by AS ackBy,
  e.closed_at AS closedAt, e.closed_by AS closedBy, e.close_reason AS closeReason,
  e.hold_until AS holdUntil, e.hold_prev_status AS holdPrevStatus,
  e.resolved_at AS resolvedAt, e.resolved_by AS resolvedBy, e.resolve_reason AS resolveReason,
  COALESCE(e.response_at, e.ack_at) AS responseAt,
  e.owner_user_id AS ownerUserId, (SELECT u.username FROM users u WHERE u.id = e.owner_user_id) AS ownerName, e.owner_since AS ownerSince,
  e.visible_all AS visibleAll, e.response_due_at AS responseDueAt, e.resolution_due_at AS resolutionDueAt, e.resolution_min_at AS resolutionMinAt,
  e.response_overdue AS responseOverdue, e.resolution_overdue AS resolutionOverdue,
  EXISTS(SELECT 1 FROM alarm_event_reminders r WHERE r.event_id = e.id AND r.active = 1) AS hasReminder,
  (SELECT r.next_at FROM alarm_event_reminders r WHERE r.event_id = e.id AND r.active = 1) AS nextReminderAt,
  a.icon AS icon, a.color AS color, a.sound AS soundRaw, a.category_id AS categoryId,
  (SELECT c.name FROM alarm_categories c WHERE c.id = a.category_id) AS categoryName,
  (SELECT i.id FROM incidents i WHERE i.alarm_event_id = e.id LIMIT 1) AS incidentId,
  a.kind AS kind, e.parent_event_id AS parentEventId
  FROM alarm_events e JOIN alarms a ON a.id = e.alarm_id`;

/** Subincidentes de un incidente colaborativo (resumen). */
export const childrenOfEvent = (parentId) =>
  db
    .prepare(
      `SELECT e.id, e.alarm_id AS alarmId, a.name AS alarmName, ${STATUS_SQL} AS status, COALESCE(e.priority, a.priority) AS priority,
         e.owner_user_id AS ownerId, (SELECT u.username FROM users u WHERE u.id = e.owner_user_id) AS ownerName
       FROM alarm_events e JOIN alarms a ON a.id = e.alarm_id WHERE e.parent_event_id = ? ORDER BY e.id`
    )
    .all(parentId);

const shapeEvent = (r) => {
  if (!r) return r;
  const { soundRaw, ...rest } = r;
  const kind = r.kind === 'collaborative' ? 'collaborative' : 'simple';
  const extra = { kind, parentEventId: r.parentEventId ?? null, parent: null };
  if (r.parentEventId != null) {
    extra.parent = db
      .prepare(`SELECT e.id, a.name AS alarmName, ${STATUS_SQL} AS status FROM alarm_events e JOIN alarms a ON a.id = e.alarm_id WHERE e.id = ?`)
      .get(r.parentEventId) ?? null;
  }
  if (kind === 'collaborative') extra.children = childrenOfEvent(r.id);
  return {
    ...rest,
    ...extra,
    visibleAll: !!r.visibleAll,
    responseOverdue: !!r.responseOverdue,
    resolutionOverdue: !!r.resolutionOverdue,
    hasReminder: !!r.hasReminder,
    icon: r.icon ?? null,
    color: r.color ?? null,
    sound: normalizeSound(soundRaw),
  };
};

export const getEvent = (id) => shapeEvent(db.prepare(`${EVENT_SELECT} WHERE e.id = ?`).get(id));
export const EVENT_SELECT_SQL = EVENT_SELECT;
export const shapeEventRow = shapeEvent;

// ---------------------------------------------------------------------------------------------------------------------
// Visibilidad: un incidente es visible para sus destinatarios, su dueño, los reenviados y quien tenga 'view_all_alarms'.
// Los incidentes de alarmas con destinatarios «todos» (o anteriores a esta función) son visibles para todos.
// ---------------------------------------------------------------------------------------------------------------------
export function canSeeEvent(user, ev, recips = null) {
  if (!user || !ev) return false;
  if (hasPrivilege(user, 'view_all_alarms')) return true;
  if (ev.visibleAll) return true;
  if (ev.ownerUserId != null && ev.ownerUserId === user.id) return true;
  const rows = recips ?? db.prepare('SELECT user_id, role_id FROM alarm_event_recipients WHERE event_id = ?').all(ev.id);
  const roleIds = user.roleIds ?? [];
  return rows.some((r) => (r.user_id != null && r.user_id === user.id) || (r.role_id != null && roleIds.includes(r.role_id)));
}

/** Filtra una lista de eventos por visibilidad (carga los destinatarios de una sola vez). */
export function filterVisible(user, events) {
  if (!user) return [];
  if (hasPrivilege(user, 'view_all_alarms')) return events;
  const restricted = events.filter((e) => !e.visibleAll && e.ownerUserId !== user.id).map((e) => e.id);
  const byEvent = new Map();
  for (let i = 0; i < restricted.length; i += 500) {
    const part = restricted.slice(i, i + 500);
    for (const r of db.prepare(`SELECT event_id, user_id, role_id FROM alarm_event_recipients WHERE event_id IN (${part.map(() => '?').join(',')})`).all(...part))
      (byEvent.get(r.event_id) ?? byEvent.set(r.event_id, []).get(r.event_id)).push(r);
  }
  return events.filter((e) => canSeeEvent(user, e, byEvent.get(e.id) ?? []));
}

/** Lista de incidentes abiertos (cualquier estado menos cerrado). Con `user`, solo los visibles para él. */
export function listActiveEvents(user = null) {
  const rows = db.prepare(`${EVENT_SELECT} WHERE e.state IN ('active','acknowledged') ORDER BY COALESCE(e.priority, a.priority) DESC, e.id DESC`).all().map(shapeEvent);
  return user ? filterVisible(user, rows) : rows;
}
export function listHistory(limit, user = null) {
  if (!user || hasPrivilege(user, 'view_all_alarms')) return db.prepare(`${EVENT_SELECT} ORDER BY e.id DESC LIMIT ?`).all(limit).map(shapeEvent);
  const out = [];
  const batch = Math.max(limit * 2, 200);
  for (let offset = 0; out.length < limit && offset < 20000; offset += batch) {
    const rows = db.prepare(`${EVENT_SELECT} ORDER BY e.id DESC LIMIT ? OFFSET ?`).all(batch, offset).map(shapeEvent);
    if (!rows.length) break;
    out.push(...filterVisible(user, rows));
  }
  return out.slice(0, limit);
}

// ---------------------------------------------------------------------------------------------------------------------
// Publicación por socket (solo a quien puede ver el incidente) y bitácora del evento
// ---------------------------------------------------------------------------------------------------------------------
const usersWithPrivilege = (key) =>
  db
    .prepare(
      `SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
       LEFT JOIN role_privileges rp ON rp.role_id = r.id AND rp.key = ?
       WHERE u.active = 1 AND (r.name = 'Administrador' OR rp.key IS NOT NULL)`
    )
    .all(key)
    .map((r) => r.id);

/** Usuarios que deben recibir un incidente restringido: dueño, destinatarios (usuarios y miembros de roles) y 'view_all_alarms', con lectura de alarmas. */
export function eventAudience(ev, extraUserIds = []) {
  if (ev.visibleAll) return { all: true, userIds: [] };
  const ids = new Set(extraUserIds.map(Number));
  if (ev.ownerUserId != null) ids.add(ev.ownerUserId);
  for (const r of db.prepare('SELECT user_id, role_id FROM alarm_event_recipients WHERE event_id = ?').all(ev.id)) {
    if (r.user_id != null) ids.add(r.user_id);
    if (r.role_id != null) for (const u of ops.usersOfRoles([r.role_id])) ids.add(u);
  }
  for (const u of usersWithPrivilege('view_all_alarms')) ids.add(u);
  const userIds = [...ids].filter((id) => {
    const a = loadAccess(id);
    return a.permissions.alarms === 'read' || a.permissions.alarms === 'write';
  });
  return { all: false, userIds };
}

/** Emite 'alarm:event' solo a quienes pueden ver el evento. `alsoTo`: usuarios que lo perdieron de vista (para que lo quiten). */
export function publishEvent(ev, { alsoTo = [] } = {}) {
  if (!ev) return;
  const audience = eventAudience(ev, alsoTo);
  if (audience.all) emitTo(['alarms'], 'alarm:event', ev);
  else emitToUsers(audience.userIds, 'alarm:event', ev);
  emitSafe('alarm:published', { event: ev, audience });
}

/** Bitácora del evento (y, si tiene incidencia abierta, también su línea de tiempo). */
export function logEvent(eventId, type, text, actor = null) {
  db.prepare('INSERT INTO alarm_event_log(event_id, type, text, actor, at) VALUES (?,?,?,?,?)').run(eventId, type, String(text).slice(0, 500), actor, now());
  const inc = db.prepare('SELECT id, state FROM incidents WHERE alarm_event_id = ? ORDER BY id DESC LIMIT 1').get(eventId);
  if (inc && inc.state === 'open') addIncidentLog(inc.id, { type: 'alarm', text: String(text).replace(/[{}]/g, ''), result: type, by: actor });
}

export const listEventLog = (eventId) =>
  db.prepare('SELECT id, type, text, actor AS by, at FROM alarm_event_log WHERE event_id = ? ORDER BY id').all(eventId);

/** Valida y normaliza el disparador. Devuelve {config} o {error}. */
export function validateTrigger(type, cfg) {
  if (!TRIGGER_TYPES.includes(type)) return { error: 'Tipo de activación inválido.' };
  if (type === 'manual') return { config: null };
  if (!cfg || typeof cfg !== 'object') return { error: 'Configuración de activación requerida.' };
  const deviceId = Number(cfg.deviceId);
  if (!Number.isInteger(deviceId) || !db.prepare('SELECT 1 FROM devices WHERE id = ?').get(deviceId))
    return { error: 'Dispositivo inexistente.' };
  if (type === 'device_status') {
    if (!DEVICE_TRIGGER_STATUS.includes(cfg.status)) return { error: 'Estado inválido (offline, fault, alarm).' };
    return { config: { deviceId, status: cfg.status } };
  }
  const input = Number(cfg.input);
  if (!Number.isInteger(input) || input < 0) return { error: 'Entrada inválida.' };
  const state = String(cfg.state ?? 'active').trim().slice(0, 32);
  if (!state) return { error: 'Estado de entrada requerido.' };
  return { config: { deviceId, input, state } };
}

/**
 * Activa una alarma creando un alarm_event (estado 'new'). No duplica si ya hay uno abierto de la misma alarma, con el
 * mismo origen (`source`) y el mismo sujeto (dispositivo y cámara); la activación manual no duplica con ninguno abierto.
 * La reactivación queda en la bitácora del evento.
 * Resuelve los destinatarios, programa los tiempos de respuesta/resolución, abre la incidencia del protocolo y, si la
 * alarma lo pide, asigna un dueño. Devuelve {event, duplicate, error?}. No exige privilegios (automatizaciones y
 * protocolos pueden activar cualquier alarma); el permiso de activación manual se exige en la ruta.
 */
export function activateAlarm(alarmId, { source = 'manual', by = null, userId = null, detail = null, depth = 0, deviceId = null, cameraId = null, mapId = null, parentEventId = null } = {}) {
  // Único punto de creación de eventos: con Alarmas desactivado no se crea ninguno (la vigilancia sigue informando estados).
  if (!isModuleEnabled('alarms')) return { error: 'MODULE_DISABLED', status: 403, message: 'El módulo Alarmas está desactivado.' };
  const alarm = getAlarm(alarmId);
  if (!alarm) return { error: 'NOT_FOUND', status: 404 };
  if (!alarm.enabled) return { error: 'DISABLED', status: 409, message: 'La alarma está deshabilitada.' };
  // Dispositivo de origen: el del disparador, o el configurado en la alarma si lo hay.
  const srcDevice = Number(deviceId ?? alarm.triggerConfig?.deviceId);
  const srcDeviceId = Number.isInteger(srcDevice) && db.prepare('SELECT 1 FROM devices WHERE id = ?').get(srcDevice) ? srcDevice : null;
  const srcCamera = Number(cameraId);
  const srcCameraId = Number.isInteger(srcCamera) && db.prepare('SELECT 1 FROM cameras WHERE id = ?').get(srcCamera) ? srcCamera : null;
  // Los subincidentes (parentEventId) no se deduplican: cada incidente colaborativo trae los suyos. Un subincidente abierto
  // tampoco impide activar por separado la misma alarma simple.
  if (parentEventId == null) {
    // La activación manual conserva la regla de siempre: cualquier evento abierto de la alarma la bloquea.
    const same = source === 'manual' ? null : [source, srcDeviceId, srcCameraId];
    const open = db
      .prepare(
        `SELECT id FROM alarm_events WHERE alarm_id = ? AND parent_event_id IS NULL AND state IN ('active','acknowledged')
           ${same ? 'AND source = ? AND device_id IS ? AND camera_id IS ?' : ''} LIMIT 1`
      )
      .get(alarmId, ...(same ?? []));
    if (open) {
      logEvent(open.id, 'reactivation', `Nueva activación desde el mismo origen${detail ? `: ${detail}` : ''}`, by ?? source);
      return { event: getEvent(open.id), duplicate: true, error: 'ALREADY_ACTIVE', status: 409, message: 'La alarma ya está activa.' };
    }
  }
  const collaborative = alarm.kind === 'collaborative';

  const srcMap = Number(mapId);
  const srcMapId = Number.isInteger(srcMap) && db.prepare('SELECT 1 FROM maps WHERE id = ?').get(srcMap) ? srcMap : null;
  const rec = ops.resolveRecipients(alarm, { deviceId: srcDeviceId, mapId: srcMapId, date: new Date() });
  const t0 = Date.now();
  const due = (min) => (min ? new Date(t0 + min * 60000).toISOString() : null);
  // Un incidente colaborativo no tiene TTR propio: se ignoran sus tiempos de respuesta/resolución y el cierre automático.
  const tm = collaborative ? { responseMaxMin: null, resolutionMinMin: null, resolutionMaxMin: null } : alarm.times;
  const eventId = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO alarm_events(alarm_id, state, status, source, detail, activated_at, activated_by, priority, device_id, map_id, visible_all,
           response_due_at, resolution_due_at, resolution_min_at, parent_event_id, dispatch_mode, camera_id) VALUES (?,'active','new',?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(alarmId, source, detail == null ? null : String(detail).slice(0, 500), now(), by, alarm.priority, srcDeviceId, srcMapId, rec.everyone ? 1 : 0,
        due(tm.responseMaxMin), due(tm.resolutionMaxMin), due(tm.resolutionMinMin), parentEventId, rec.dispatchMode ?? null, srcCameraId);
    const id = Number(info.lastInsertRowid);
    ops.persistRecipients(id, rec, by);
    return id;
  })();
  audit(userId, 'alarm_activated', { eventId, alarmId, name: alarm.name, source, by, detail });
  ops.armActivationTimers(eventId, collaborative ? { ...alarm, autoCloseMinutes: null } : alarm, { responseDue: due(tm.responseMaxMin), resolutionDue: due(tm.resolutionMaxMin), resolutionMin: due(tm.resolutionMinMin) });

  if (alarm.protocolId) {
    try {
      createIncident({ protocolId: alarm.protocolId, title: `${alarm.name}`, alarmEventId: eventId, by: by ?? source, userId });
    } catch (e) {
      console.error('[alarms] no se pudo crear la incidencia:', e.message);
    }
  }
  ops.assignOnActivate(eventId);
  // Incidente colaborativo: un subincidente por cada subalarma (cada uno con sus destinatarios, procedimiento y tiempos).
  const children = [];
  if (collaborative) {
    for (const childId of alarm.subAlarmIds) {
      const child = getAlarm(childId);
      if (!child || !child.enabled || child.kind !== 'simple') {
        logEvent(eventId, 'sub', `Subalarma #${childId} omitida (${child ? 'deshabilitada' : 'inexistente'})`, 'sistema');
        continue;
      }
      const r = activateAlarm(childId, { source, by, userId, detail: `Subincidente del incidente #${eventId}`, depth, deviceId: srcDeviceId, mapId: srcMapId, parentEventId: eventId });
      if (r.event) {
        children.push(r.event);
        logEvent(eventId, 'sub', `Subincidente #${r.event.id}: ${child.name}`, 'sistema');
      }
    }
  }
  const event = getEvent(eventId);
  publishEvent(event);
  emitSafe('alarm:activated', { event, alarm, source, depth });
  return { event, duplicate: false, children };
}

/** Reconocer = pasar de «Nuevo» a «En curso» (compatibilidad con la API anterior). */
export function ackEvent(id, by, userId, { user = null } = {}) {
  const ev = getEvent(id);
  if (!ev) return { status: 404, error: 'NOT_FOUND' };
  if (ev.status !== 'new') return { status: 409, error: 'INVALID_STATE', message: 'Solo se pueden reconocer eventos activos.' };
  const r = ops.changeStatus(id, 'in_progress', { by, userId, user, kind: 'ack' });
  if (r.error) return r;
  audit(userId, 'alarm_event_ack', { eventId: id, alarmId: ev.alarmId });
  return { event: r.event };
}

/**
 * Cierra la fila del evento (sin tocar la incidencia). `reason` solo si el protocolo no se completó (cierre forzado).
 * `via: 'protocol'` = lo cerró el fin del procedimiento (queda resuelto y cerrado por 'protocolo').
 */
export function closeEventRow(id, by, userId, { reason = null, outcome = null, via = null, note = null } = {}) {
  const ev = getEvent(id);
  if (!ev) return null;
  if (ev.state === 'closed') return ev;
  const t = now();
  const viaProtocol = via === 'protocol';
  // `note`: motivo de un cierre forzado sobre un procedimiento completo (no marca el evento como resuelto).
  const autoResolve = !ev.resolvedAt && !note && (viaProtocol || !reason);
  db.prepare(
    `UPDATE alarm_events SET state='closed', status='closed', closed_at=?, closed_by=?, close_reason=?, hold_until=NULL,
       resolved_at = CASE WHEN ? THEN ? ELSE resolved_at END, resolved_by = CASE WHEN ? THEN ? ELSE resolved_by END,
       resolution_overdue = CASE WHEN resolution_due_at IS NOT NULL AND ? > resolution_due_at THEN 1 ELSE resolution_overdue END
     WHERE id=?`
  ).run(t, by, reason ?? note ?? null, autoResolve ? 1 : 0, t, autoResolve ? 1 : 0, viaProtocol ? 'protocolo' : by, ev.resolvedAt ?? t, id);
  ops.clearOnClose(id);
  audit(userId, 'alarm_event_closed', { eventId: id, alarmId: ev.alarmId, incomplete: !!reason, reason: reason ?? undefined, outcome: outcome || undefined });
  if (autoResolve) logEvent(id, 'status', viaProtocol ? 'Resuelto por el protocolo' : 'Resuelto al cerrar', viaProtocol ? 'protocolo' : by);
  logEvent(id, 'status', reason || note ? `Cerrado sin ${reason ? 'completar el procedimiento' : 'resolver'}: ${reason ?? note}` : viaProtocol ? 'Cerrado por el protocolo' : 'Cerrado', by);
  const out = getEvent(id);
  publishEvent(out);
  emitSafe('alarm:state', { eventId: id, state: 'closed', status: 'closed', event: out });
  emitSafe('incident:status', { eventId: id, from: ev.status, to: 'closed', event: out });
  ops.syncCollab(id); // incidentes colaborativos: cerrar el padre cierra los hijos; cerrar el último hijo cierra el padre
  // Exportación automática al cerrar (definición de la alarma): se escribe en la carpeta de exportaciones.
  const alarm = getAlarm(ev.alarmId);
  if (alarm?.exportOnClose) exportToDisk(id, alarm.exportFormat, 'sistema').catch((e) => console.error('[alarmas] exportación al cerrar:', e.message));
  ops.runAssignQueue();
  return out;
}

/**
 * Cierra el evento. Si tiene una incidencia con diagrama, solo se puede cerrar con el protocolo completo o con
 * { force: true } y un motivo (además del privilegio 'force_close'); la incidencia se cierra junto con el evento.
 * Un evento ya «Resuelto» se cierra sin más. Si no estaba resuelto, el cierre lo resuelve y lo cierra (API anterior).
 */
export function closeEvent(id, by, userId, { force = false, reason = '', user = null } = {}) {
  const ev = getEvent(id);
  if (!ev) return { status: 404, error: 'NOT_FOUND' };
  if (ev.state === 'closed') return { status: 409, error: 'INVALID_STATE', message: 'El evento ya está cerrado.' };
  const inc = openFlowIncidentForEvent(id);
  let why = null;
  if (inc) {
    let c = checkFlowClose(inc, { force, reason });
    if (c.error && ev.status === 'resolved') c = { reason: ev.resolveReason ?? null }; // ya se resolvió (con o sin forzar): solo se cierra
    if (c.error) return c;
    why = c.reason;
    if (why && ev.status !== 'resolved' && user && !hasPrivilege(user, 'force_close'))
      return { status: 403, error: 'FORBIDDEN', message: 'No tiene permiso para forzar el cierre.', privilege: 'force_close' };
  }
  const out = db.transaction(() => {
    const note = !why && force && ev.status !== 'resolved' && String(reason ?? '').trim() ? String(reason).trim().slice(0, 500) : null;
    const o = closeEventRow(id, by, userId, { reason: why, note });
    if (inc) closeFlowIncident(inc, by, userId, why);
    return o;
  })();
  return { event: out };
}

/**
 * Cambia la prioridad de un evento (1 a 5). `by`: nombre del usuario o 'protocolo' (nodo de prioridad, con `node`).
 * Queda auditado y, si hay incidencia, en su línea de tiempo.
 */
export function setEventPriority(id, priority, { by = null, userId = null, node = null } = {}) {
  const ev = getEvent(id);
  if (!ev) return { status: 404, error: 'NOT_FOUND' };
  if (!Number.isInteger(priority) || priority < 1 || priority > 5)
    return { status: 400, error: 'VALIDATION', message: 'Prioridad inválida (1 a 5).' };
  if (ev.state === 'closed') return { status: 409, error: 'INVALID_STATE', message: 'El evento ya está cerrado.' };
  if (ev.priority === priority) return { event: ev, changed: false };
  db.prepare('UPDATE alarm_events SET priority = ? WHERE id = ?').run(priority, id);
  const viaProtocol = by === 'protocolo';
  audit(userId, 'alarm_priority_change', {
    eventId: id, alarmId: ev.alarmId, from: ev.priority, to: priority, source: viaProtocol ? 'protocolo' : 'usuario', by: by ?? undefined, node: node ?? undefined,
  });
  // Los nodos de prioridad del protocolo ya quedan en la línea de tiempo (lo registra el avance del flujo).
  if (!viaProtocol) {
    const inc = db.prepare('SELECT id FROM incidents WHERE alarm_event_id = ? ORDER BY id DESC LIMIT 1').get(id);
    if (inc) {
      addIncidentLog(inc.id, { type: 'priority', text: 'Cambio manual de prioridad', result: `priority:${priority}`, note: `De ${ev.priority} a ${priority}`, by });
      emitTo(['incidents', 'alarms'], 'incident:update', getIncident(inc.id));
    }
  }
  const out = getEvent(id);
  publishEvent(out);
  emitSafe('alarm:state', { eventId: id, state: out.state, status: out.status, priority, event: out });
  ops.runAssignQueue(); // la cola de asignación automática se ordena por prioridad
  return { event: out, changed: true };
}

// ---------------------------------------------------------------------------------------------------------------------
// Alarmas de sistema (cámara sin conexión / sin grabar, nodo NVR sin conexión). No usan un tipo de disparo propio: son
// definiciones 'manual' sin activación manual, marcadas con alarms.system_key, que activan y cierran los vigilantes.
// ---------------------------------------------------------------------------------------------------------------------
const openSystemEvents = (key, source, deviceId, cameraId) =>
  db
    .prepare(
      `SELECT e.id FROM alarm_events e JOIN alarms a ON a.id = e.alarm_id
       WHERE a.system_key = ? AND e.source = ? AND e.device_id IS ? AND e.camera_id IS ? AND e.state IN ('active','acknowledged')`
    )
    .all(key, source, deviceId, cameraId)
    .map((r) => r.id);

export const hasOpenSystemAlarm = (key, { source, deviceId = null, cameraId = null }) => openSystemEvents(key, source, deviceId, cameraId).length > 0;

/** Activa la alarma de sistema `key` para un sujeto. null si la definición no existe. */
export function raiseSystemAlarm(key, { source, deviceId = null, cameraId = null, detail = null }) {
  const a = db.prepare('SELECT id FROM alarms WHERE system_key = ?').get(key);
  if (!a) return null;
  return activateAlarm(a.id, { source, by: 'sistema', detail, deviceId, cameraId });
}

/** Cierra un evento de alarma de sistema porque la condición terminó (queda en su bitácora). */
export function autoResolveEvent(eventId, text) {
  const inc = openFlowIncidentForEvent(eventId);
  db.transaction(() => {
    logEvent(eventId, 'recovery', text, 'sistema');
    closeEventRow(eventId, 'sistema', null);
    if (inc) closeFlowIncident(inc, 'sistema', null, text);
  })();
}

export function resolveSystemAlarm(key, { source, deviceId = null, cameraId = null, text }) {
  const ids = openSystemEvents(key, source, deviceId, cameraId);
  for (const id of ids) autoResolveEvent(id, text);
  return ids.length;
}

/** Los disparadores no descartan el resultado: un duplicado queda en la bitácora del evento; el resto, en el registro. */
function fire(alarmId, opts) {
  const r = activateAlarm(alarmId, opts);
  if (r.error && !r.duplicate && r.error !== 'MODULE_DISABLED') console.warn(`[alarmas] la alarma #${alarmId} no se activó (${opts.by}): ${r.message ?? r.error}`);
}

/** Evalúa disparadores de alarmas ante eventos internos. */
export function initAlarmEngine() {
  const enabledByType = (type) =>
    db.prepare(`SELECT id, trigger_config AS cfg FROM alarms WHERE enabled = 1 AND trigger_type = ?`).all(type);

  bus.on('device:status', ({ deviceId, status, prev }) => {
    if (status === prev) return;
    for (const a of enabledByType('device_status')) {
      const cfg = parseJson(a.cfg);
      if (cfg && Number(cfg.deviceId) === deviceId && cfg.status === status)
        fire(a.id, { source: 'device', by: `dispositivo #${deviceId}`, detail: `Estado ${status} (antes ${prev})`, deviceId });
    }
  });

  bus.on('mqtt:input', ({ deviceId, input, state }) => {
    for (const a of enabledByType('mqtt_input')) {
      const cfg = parseJson(a.cfg);
      if (cfg && Number(cfg.deviceId) === deviceId && Number(cfg.input) === input && String(cfg.state) === String(state))
        fire(a.id, { source: 'mqtt', by: `dispositivo #${deviceId}`, detail: `Entrada ${input} = ${state}`, deviceId });
    }
  });
}
