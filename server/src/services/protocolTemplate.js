// Plantillas {variable} para los textos de los protocolos. El texto original nunca se modifica: se renderiza al leer la incidencia.
// El resultado es TEXTO PLANO (la UI debe mostrarlo como texto, no como HTML): no se escapa nada.
import { db } from '../db.js';

/** Variables disponibles (más {input:KEY}). `name` va entre llaves en el texto: {alarma}. */
export const TEMPLATE_VARS = [
  { name: 'alarma', description: 'Nombre de la alarma que originó la incidencia.' },
  { name: 'prioridad', description: 'Prioridad actual del evento, con nombre legible (Muy baja, Baja, Media, Alta, Crítica).' },
  { name: 'prioridad_num', description: 'Prioridad actual del evento como número (1 a 5).' },
  { name: 'evento', description: 'Identificador del evento de alarma.' },
  { name: 'detalle', description: 'Detalle del evento de alarma (qué lo disparó).' },
  { name: 'dispositivo', description: 'Nombre del dispositivo de origen del evento.' },
  { name: 'grupo', description: 'Grupo del dispositivo de origen (o su primera zona de acceso si no tiene grupo).' },
  { name: 'mapa', description: 'Nombre del primer mapa que contiene el dispositivo de origen (o una cámara de la alarma).' },
  { name: 'fecha', description: 'Fecha de activación de la alarma (hora local, DD/MM/AAAA).' },
  { name: 'hora', description: 'Hora de activación de la alarma (hora local, HH:MM:SS).' },
  { name: 'operador', description: 'Último usuario que avanzó el protocolo (si nadie lo hizo, quien abrió la incidencia).' },
  { name: 'incidencia', description: 'Número de la incidencia.' },
  { name: 'input:KEY', description: 'Último valor ingresado en el nodo de entrada de datos con identificador KEY (vacío si aún no tiene valor).' },
];

export const PRIORITY_NAMES = { 1: 'Muy baja', 2: 'Baja', 3: 'Media', 4: 'Alta', 5: 'Crítica' };
const VAR_RE = /\{([a-z_]+)(?::([A-Za-z0-9_-]{1,40}))?\}/g;
const pad = (n) => String(n).padStart(2, '0');

/**
 * Reemplaza {variable} y {input:KEY}. `ctx` = { vars: {nombre: valor}, input(key) }. Las variables desconocidas quedan literales.
 * Una variable conocida sin valor (p.ej. {dispositivo} sin dispositivo) se reemplaza por texto vacío.
 */
export function renderTemplate(text, ctx) {
  if (typeof text !== 'string' || !text.includes('{')) return text;
  return text.replace(VAR_RE, (whole, name, key) => {
    if (name === 'input') {
      if (!key) return whole;
      const v = ctx?.input?.(key);
      return v == null ? '' : String(v);
    }
    if (key !== undefined) return whole;
    const v = ctx?.vars?.[name];
    if (v === undefined) return whole;
    return v == null ? '' : String(v);
  });
}

/** Último valor ingresado en un nodo de entrada: el del paso si está vigente; si no, el último registrado en la línea de tiempo. */
export function lastInputValue(incidentId, key) {
  const s = db.prepare(`SELECT value, done FROM incident_steps WHERE incident_id = ? AND key = ? AND type = 'input'`).get(incidentId, key);
  if (!s) return null;
  if (s.done && s.value != null && s.value !== '') return s.value;
  const l = db
    .prepare(`SELECT value FROM incident_log WHERE incident_id = ? AND key = ? AND type = 'input' AND value IS NOT NULL AND value <> '' ORDER BY id DESC LIMIT 1`)
    .get(incidentId, key);
  return l?.value ?? null;
}

/** Contexto de plantillas de una incidencia. */
export function buildTemplateCtx(incidentId) {
  const inc = db.prepare('SELECT id, title, alarm_event_id, opened_by FROM incidents WHERE id = ?').get(incidentId);
  if (!inc) return { vars: {}, input: () => null };
  const ev = inc.alarm_event_id
    ? db
        .prepare(
          `SELECT e.id, e.detail, e.device_id AS deviceId, e.activated_at AS activatedAt, COALESCE(e.priority, a.priority) AS priority, a.name AS alarmName, a.camera_ids AS cameraIds
           FROM alarm_events e JOIN alarms a ON a.id = e.alarm_id WHERE e.id = ?`
        )
        .get(inc.alarm_event_id)
    : null;
  let device = null;
  let group = '';
  let map = '';
  if (ev?.deviceId != null) {
    device = db.prepare('SELECT d.name, g.name AS groupName FROM devices d LEFT JOIN device_groups g ON g.id = d.group_id WHERE d.id = ?').get(ev.deviceId);
    group = device?.groupName ?? db.prepare('SELECT z.name FROM zone_devices zd JOIN zones z ON z.id = zd.zone_id WHERE zd.device_id = ? ORDER BY z.number LIMIT 1').get(ev.deviceId)?.name ?? '';
    map = db.prepare(`SELECT m.name FROM map_items i JOIN maps m ON m.id = i.map_id WHERE i.kind = 'device' AND i.ref_id = ? ORDER BY m.id LIMIT 1`).get(ev.deviceId)?.name ?? '';
  }
  if (!map && ev?.cameraIds) {
    let ids = [];
    try {
      ids = JSON.parse(ev.cameraIds).map(Number).filter(Number.isInteger);
    } catch {
      /* sin cámaras */
    }
    if (ids.length) map = db.prepare(`SELECT m.name FROM map_items i JOIN maps m ON m.id = i.map_id WHERE i.kind = 'camera' AND i.ref_id IN (${ids.map(() => '?').join(',')}) ORDER BY m.id LIMIT 1`).get(...ids)?.name ?? '';
  }
  const at = ev?.activatedAt ? new Date(ev.activatedAt) : null;
  const valid = at && !Number.isNaN(at.getTime());
  const op = db.prepare(`SELECT actor FROM incident_log WHERE incident_id = ? AND actor IS NOT NULL AND actor <> 'protocolo' ORDER BY id DESC LIMIT 1`).get(incidentId)?.actor;
  return {
    vars: {
      alarma: ev?.alarmName ?? inc.title ?? '',
      prioridad: ev?.priority != null ? (PRIORITY_NAMES[ev.priority] ?? String(ev.priority)) : '',
      prioridad_num: ev?.priority ?? '',
      evento: ev?.id ?? '',
      detalle: ev?.detail ?? '',
      dispositivo: device?.name ?? '',
      grupo: group,
      mapa: map,
      fecha: valid ? `${pad(at.getDate())}/${pad(at.getMonth() + 1)}/${at.getFullYear()}` : '',
      hora: valid ? `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}` : '',
      operador: op ?? inc.opened_by ?? '',
      incidencia: inc.id,
    },
    input: (key) => lastInputValue(incidentId, key),
  };
}
