import { EventEmitter } from 'node:events';

/**
 * Bus interno compartido (desacopla mqtt / alarmas / incidencias / automatizaciones).
 * Eventos:
 *  - 'device:status'   { deviceId, status, prev }
 *  - 'mqtt:input'      { deviceId, input, state, payload }
 *  - 'alarm:activated' { event, alarm, source, depth }
 *  - 'alarm:state'     { eventId, state: 'acknowledged'|'closed'|<estado actual si cambió la prioridad>, priority?, event }
 *  - 'alarm:state' también lleva `status` (clave del estado del incidente: new, in_progress, on_hold, resolved, closed o personalizado)
 *  - 'alarm:published' { event, audience: {all, userIds} }  (cada vez que se emite 'alarm:event' por socket; útil para pruebas)
 *  - 'user:connected' / 'user:disconnected' { userId }  (primer socket / último socket del usuario)
 *  - 'access:card'     { ...evento de acceso, type: 'granted'|'denied'|'manual_open'|'manual_release'|'manual_lock'|'manual_normal' }
 */
export const bus = new EventEmitter();
bus.setMaxListeners(50);

/** Emite aislando errores de los listeners para que nunca tumben al emisor. */
export function emitSafe(name, payload) {
  for (const fn of bus.listeners(name)) {
    try {
      const r = fn(payload);
      if (r && typeof r.catch === 'function') r.catch((e) => console.error(`[bus:${name}]`, e));
    } catch (e) {
      console.error(`[bus:${name}]`, e);
    }
  }
}
