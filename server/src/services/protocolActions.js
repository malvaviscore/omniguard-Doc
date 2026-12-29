// Acciones automáticas de los protocolos (nodo auto_action). Cada ejecutor recibe (config, { incidentId, eventId, actor, userId })
// y devuelve una promesa: si rechaza, el protocolo sigue por el puerto 'error'. El objeto es mutable para poder sustituirlo en pruebas.
// Los imports son dinámicos para no cargar MQTT/ONVIF al importar el servicio de incidencias.
import { db, audit } from '../db.js';

export const autoExecutors = {
  /** Misma lógica que POST /api/devices/:id/door, con el protocolo como operador. */
  async door(cfg, { actor, userId }) {
    const d = db.prepare('SELECT id, name, category, door_mode AS doorMode FROM devices WHERE id = ?').get(cfg.deviceId);
    if (!d) throw new Error('El dispositivo ya no existe.');
    if (d.category !== 'access') throw new Error('Solo los dispositivos de control de acceso tienen puerta.');
    const action = cfg.doorAction;
    if (action === 'open' && d.doorMode === 'locked') throw new Error('La puerta está bloqueada.');
    const { sendOutput } = await import('../outputs.js');
    const door = await import('./door.js');
    const output = door.lockOutputOf(d.id);
    if (action === 'open') {
      if (d.doorMode !== 'released') await sendOutput(d.id, output, 'pulse');
    } else {
      await sendOutput(d.id, output, action === 'release' ? 'on' : 'off');
      door.setDoorMode(d.id, action === 'release' ? 'released' : action === 'lock' ? 'locked' : 'normal', actor);
    }
    audit(userId, `door_${action}`, { deviceId: d.id, name: d.name, output, by: actor });
    door.recordManualDoor(d, action, actor);
    if (action !== 'open') {
      const { getDevice } = await import('../routes/devices.js');
      const { emitDeviceUpdate } = await import('../realtime.js');
      emitDeviceUpdate(getDevice(d.id));
    }
  },

  async output(cfg) {
    const { sendOutput } = await import('../outputs.js');
    await sendOutput(cfg.deviceId, cfg.output, cfg.outputAction);
  },

  async ptz_preset(cfg) {
    const ptz = await import('./ptz.js');
    await ptz.gotoPreset(cfg.cameraId, cfg.presetToken);
  },

  async ptz_home(cfg) {
    const ptz = await import('./ptz.js');
    await ptz.gotoHome(cfg.cameraId);
  },

  /** Reconoce el evento de alarma de la incidencia (idempotente: si ya estaba reconocido o cerrado no falla). */
  async ack_alarm(cfg, { eventId, actor, userId }) {
    if (!eventId) throw new Error('La incidencia no tiene una alarma asociada.');
    const { ackEvent } = await import('./alarms.js');
    const r = ackEvent(eventId, actor ?? 'protocolo', userId);
    if (r.error && r.error !== 'INVALID_STATE') throw new Error(r.message ?? 'No se pudo reconocer la alarma.');
  },

  /** Fija la descripción de la incidencia (con plantillas renderizadas al momento de ejecutarse). */
  async set_description(cfg, { incidentId }) {
    const { buildTemplateCtx, renderTemplate } = await import('./protocolTemplate.js');
    const text = renderTemplate(cfg.text, buildTemplateCtx(incidentId)).slice(0, 500);
    db.prepare('UPDATE incidents SET description = ? WHERE id = ?').run(text, incidentId);
  },

  async alarm(cfg, { actor, userId }) {
    const { activateAlarm } = await import('./alarms.js');
    const r = activateAlarm(cfg.alarmId, { source: 'protocol', by: actor ?? 'protocolo', userId, detail: 'Activada por un protocolo' });
    if (r.error && r.error !== 'ALREADY_ACTIVE') throw new Error(r.message ?? 'No se pudo activar la alarma.');
  },
};

// Acciones del catálogo común (actionCatalog.js), también disponibles en las automatizaciones: el contexto es el incidente
// (y el evento de alarma) del procedimiento. Sin evento asociado, las que lo necesitan fallan y el flujo sigue por 'error'.
for (const name of ['set_status', 'set_priority', 'forward', 'transfer', 'reminder', 'close_event', 'export_event', 'add_sub_incident', 'show_camera', 'play_sound', 'play_audio']) {
  autoExecutors[name] = async (cfg, ctx) => {
    const { execProtocolAction } = await import('./actionCatalog.js');
    return execProtocolAction(cfg, ctx);
  };
}
