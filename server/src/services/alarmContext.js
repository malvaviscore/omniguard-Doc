// Contexto de un evento de alarma para la pestaña "Alarma": cámaras, mapa y estado del protocolo.
import { db } from '../db.js';
import { hasPerm } from '../perms.js';
import { getEvent, getAlarm, listEventLog } from './alarms.js';
import { listRecipients, listLinks, getReminder, getRequest } from './alarmOps.js';
import { getIncident } from './incidents.js';

/**
 * Cámaras del evento: las asignadas a la alarma (las que aún existen); si no hay, las del mismo grupo que el
 * dispositivo de origen (si tiene grupo); si no, ninguna. No filtra por permisos.
 */
export function resolveEventCameras(event) {
  const alarm = getAlarm(event.alarmId);
  const cams = db.prepare('SELECT id, name, group_id AS groupId FROM cameras ORDER BY id').all();
  const assigned = alarm?.cameraIds ?? [];
  if (assigned.length) {
    const byId = new Map(cams.map((c) => [c.id, c]));
    return assigned.filter((id) => byId.has(id)).map((id) => ({ id, name: byId.get(id).name }));
  }
  if (event.deviceId != null) {
    const g = db.prepare('SELECT group_id AS g FROM devices WHERE id = ?').get(event.deviceId)?.g;
    if (g != null) return cams.filter((c) => c.groupId === g).map((c) => ({ id: c.id, name: c.name }));
  }
  return [];
}

/** Mapa a mostrar: el primero que contiene al dispositivo de origen; si no, el primero con alguna de las cámaras. */
export function resolveEventMap(event, cameraIds) {
  if (event.deviceId != null) {
    const r = db
      .prepare(`SELECT map_id AS id, x, y FROM map_items WHERE kind = 'device' AND ref_id = ? ORDER BY map_id, id LIMIT 1`)
      .get(event.deviceId);
    if (r) return { id: r.id, focus: { x: r.x, y: r.y } };
  }
  if (cameraIds.length) {
    const r = db
      .prepare(`SELECT map_id AS id, x, y FROM map_items WHERE kind = 'camera' AND ref_id IN (${cameraIds.map(() => '?').join(',')}) ORDER BY map_id, id LIMIT 1`)
      .get(...cameraIds);
    if (r) return { id: r.id, focus: { x: r.x, y: r.y } };
  }
  return null;
}

/** Contexto completo para el usuario (cámaras solo con permiso de video; mapa solo con permiso de mapas). */
export function getEventContext(id, user) {
  const ev = getEvent(id);
  if (!ev) return null;
  const alarm = getAlarm(ev.alarmId);
  const device =
    ev.deviceId != null ? db.prepare('SELECT id, name, location, category FROM devices WHERE id = ?').get(ev.deviceId) ?? null : null;
  const allCams = resolveEventCameras(ev);
  const cameras = hasPerm(user, 'video', 'read') ? allCams : [];
  const map = hasPerm(user, 'maps', 'read') ? resolveEventMap(ev, allCams.map((c) => c.id)) : null;
  const run = ev.incidentId ? getIncident(ev.incidentId) : null;
  const pending = db.prepare(`SELECT id FROM ownership_requests WHERE event_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1`).get(id);
  return {
    event: { ...ev, protocolName: alarm?.protocolName ?? null, description: alarm?.description ?? '', device },
    device,
    cameras,
    map,
    run,
    // Operación del incidente (fase 2): destinatarios, vínculos, recordatorio, bitácora y solicitud de propiedad pendiente.
    recipients: listRecipients(id),
    links: listLinks(id, user),
    reminder: getReminder(id),
    eventLog: listEventLog(id),
    pendingRequest: pending ? getRequest(pending.id) : null,
  };
}
