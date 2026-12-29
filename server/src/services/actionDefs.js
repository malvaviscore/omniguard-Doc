// Catálogo compartido (definiciones y validación, sin ejecutores) de las acciones y condiciones de las automatizaciones v2
// y de las acciones automáticas de los procedimientos. Solo depende de la base: protocolGraph.js lo importa sin ciclos.
// Los ejecutores viven en actionCatalog.js. Los parámetros de cada acción se llaman igual en ambos usos (en un nodo de
// procedimiento la configuración es { action: <tipo>, ...parámetros }).
import { db } from '../db.js';

export const MAX_NODES = 50;
export const MAX_NODE_DEPTH = 5;
export const MAX_CONDITIONS = 10;
export const MAX_RECIPIENTS = 50;
export const EXPORT_FORMATS = ['pdf', 'html', 'xml', 'zip'];
export const SOUNDS = ['alarm', 'chime', 'beep', 'siren'];
export const DEVICE_STATUSES = ['online', 'offline', 'alarm', 'fault'];
export const DOOR_ACTIONS = ['open', 'release', 'lock', 'normal'];
export const OUTPUT_ACTIONS = ['on', 'off', 'pulse'];
export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const toInt = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN);
const E = (error) => ({ error });
const V = (value) => ({ value });

const exists = {
  device: (id) => Number.isInteger(id) && !!db.prepare('SELECT 1 FROM devices WHERE id = ?').get(id),
  door: (id) => Number.isInteger(id) && !!db.prepare(`SELECT 1 FROM devices WHERE id = ? AND category = 'access'`).get(id),
  intercom: (id) => Number.isInteger(id) && !!db.prepare(`SELECT 1 FROM devices WHERE id = ? AND category = 'intercom'`).get(id),
  sound: (id) => Number.isInteger(id) && !!db.prepare('SELECT 1 FROM sip_sounds WHERE id = ?').get(id),
  camera: (id) => Number.isInteger(id) && !!db.prepare('SELECT 1 FROM cameras WHERE id = ?').get(id),
  alarm: (id) => Number.isInteger(id) && !!db.prepare('SELECT 1 FROM alarms WHERE id = ?').get(id),
  protocol: (id) => Number.isInteger(id) && !!db.prepare('SELECT 1 FROM protocols WHERE id = ?').get(id),
  category: (id) => Number.isInteger(id) && !!db.prepare('SELECT 1 FROM alarm_categories WHERE id = ?').get(id),
  user: (id) => Number.isInteger(id) && !!db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1').get(id),
  role: (id) => Number.isInteger(id) && !!db.prepare('SELECT 1 FROM roles WHERE id = ?').get(id),
  state: (key) => typeof key === 'string' && !!db.prepare('SELECT 1 FROM incident_states WHERE key = ?').get(key),
};
export const existsIn = exists;

/** Lista de enteros únicos (hasta MAX_RECIPIENTS) de usuarios o roles existentes. Devuelve {value} o {error}. */
function idList(raw, kind, label) {
  if (raw === undefined || raw === null) return V([]);
  if (!Array.isArray(raw) || raw.length > MAX_RECIPIENTS) return E(`${label}: lista inválida (hasta ${MAX_RECIPIENTS}).`);
  const ids = [...new Set(raw.map(toInt))];
  for (const id of ids) if (!exists[kind](id)) return E(`${label}: ${kind === 'user' ? 'usuario' : 'rol'} inexistente o inactivo.`);
  return V(ids);
}

function recipientsOf(a, q) {
  const u = idList(a.userIds, 'user', `${q}: usuarios`);
  if (u.error) return u;
  const r = idList(a.roleIds, 'role', `${q}: roles`);
  if (r.error) return r;
  return V({ userIds: u.value, roleIds: r.value });
}

const text = (v, max) => String(v ?? '').trim().slice(0, max);

// ---------------------------------------------------------------------------------------------------------------------
// ParamDef: { key, label, kind, options?, min?, max?, required? }
// ---------------------------------------------------------------------------------------------------------------------
const P = (key, label, kind, extra = {}) => ({ key, label, kind, ...extra });
const opts = (pairs) => pairs.map(([value, label]) => ({ value, label }));
const SOUND_OPTS = opts([['alarm', 'Alarma'], ['chime', 'Campanilla'], ['beep', 'Pitido'], ['siren', 'Sirena']]);
const FORMAT_OPTS = opts([['pdf', 'PDF'], ['html', 'HTML'], ['xml', 'XML'], ['zip', 'ZIP (XML + PDF + HTML)']]);
const DOOR_OPTS = opts([['open', 'Abrir'], ['release', 'Liberar'], ['lock', 'Bloquear'], ['normal', 'Modo normal']]);
const OUT_OPTS = opts([['on', 'Encender'], ['off', 'Apagar'], ['pulse', 'Pulso']]);
const DEV_STATUS_OPTS = opts([['online', 'En línea'], ['offline', 'Fuera de línea'], ['alarm', 'Alarma'], ['fault', 'Falla']]);

// ---------------------------------------------------------------------------------------------------------------------
// Acciones
// ---------------------------------------------------------------------------------------------------------------------
export const ACTION_DEFS = {
  trigger_alarm: {
    label: 'Activar alarma',
    needsEvent: false,
    params: [P('alarmId', 'Alarma', 'alarm', { required: true })],
    validate(a) {
      const alarmId = toInt(a.alarmId);
      if (!exists.alarm(alarmId)) return E('Acción: alarma inexistente.');
      return V({ alarmId });
    },
  },
  mqtt_output: {
    label: 'Accionar salida de dispositivo',
    needsEvent: false,
    params: [
      P('deviceId', 'Dispositivo', 'device', { required: true }),
      P('output', 'Salida', 'number', { min: 1, max: 1024, required: true }),
      P('action', 'Acción', 'select', { options: OUT_OPTS, required: true }),
    ],
    validate(a) {
      const deviceId = toInt(a.deviceId);
      const output = toInt(a.output);
      if (!exists.device(deviceId)) return E('Acción: dispositivo inexistente.');
      if (!Number.isInteger(output) || output < 1 || output > 1024) return E('Acción: salida inválida.');
      if (!OUTPUT_ACTIONS.includes(a.action)) return E('Acción: on, off o pulse.');
      return V({ deviceId, output, action: a.action });
    },
  },
  open_incident: {
    label: 'Abrir incidencia con procedimiento',
    needsEvent: false,
    params: [P('protocolId', 'Procedimiento', 'protocol', { required: true }), P('title', 'Título', 'text')],
    validate(a) {
      const protocolId = toInt(a.protocolId);
      if (!exists.protocol(protocolId)) return E('Acción: protocolo inexistente.');
      return V({ protocolId, title: text(a.title, 200) });
    },
  },
  set_status: {
    label: 'Cambiar estado',
    needsEvent: true,
    params: [P('status', 'Estado', 'status', { required: true })],
    validate(a) {
      const status = text(a.status, 40);
      if (!exists.state(status)) return E('Acción: estado de incidente inexistente.');
      if (status === 'new') return E('Acción: no se puede volver al estado «Nuevo».');
      if (status === 'closed') return E('Acción: para cerrar use «Resolver o cerrar incidente».');
      return V({ status });
    },
  },
  set_priority: {
    label: 'Cambiar prioridad',
    needsEvent: true,
    params: [P('priority', 'Prioridad', 'number', { min: 1, max: 5, required: true })],
    validate(a) {
      const priority = toInt(a.priority);
      if (!Number.isInteger(priority) || priority < 1 || priority > 5) return E('Acción: prioridad inválida (1 a 5).');
      return V({ priority });
    },
  },
  set_description: {
    label: 'Fijar descripción',
    needsEvent: true,
    params: [P('text', 'Descripción (admite {alarma}, {prioridad}…)', 'text', { required: true, max: 500 })],
    validate(a) {
      const t = text(a.text, 501);
      if (!t || t.length > 500) return E('Acción: la descripción debe tener de 1 a 500 caracteres.');
      return V({ text: t });
    },
  },
  forward: {
    label: 'Reenviar incidente',
    needsEvent: true,
    params: [P('userIds', 'Usuarios', 'users'), P('roleIds', 'Roles', 'roles')],
    validate(a) {
      const r = recipientsOf(a, 'Acción reenviar');
      if (r.error) return r;
      if (r.value.userIds.length + r.value.roleIds.length === 0) return E('Acción reenviar: indique al menos un usuario o rol.');
      return r;
    },
  },
  transfer: {
    label: 'Transferir incidente',
    needsEvent: true,
    params: [P('userId', 'Usuario', 'user', { required: true })],
    validate(a) {
      const userId = toInt(a.userId);
      if (!exists.user(userId)) return E('Acción transferir: usuario inexistente o inactivo.');
      return V({ userId });
    },
  },
  reminder: {
    label: 'Programar recordatorio',
    needsEvent: true,
    params: [P('minutes', 'Minutos', 'number', { min: 1, max: 10080, required: true }), P('message', 'Mensaje', 'text', { required: true, max: 300 })],
    validate(a) {
      const minutes = toInt(a.minutes);
      const message = text(a.message, 301);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10080) return E('Acción recordatorio: minutos de 1 a 10080.');
      if (!message || message.length > 300) return E('Acción recordatorio: el mensaje debe tener de 1 a 300 caracteres.');
      return V({ minutes, message });
    },
  },
  close_event: {
    label: 'Resolver o cerrar incidente',
    needsEvent: true,
    params: [
      P('status', 'Resultado', 'select', { options: opts([['resolved', 'Resuelto'], ['closed', 'Cerrado']]), required: true }),
      P('reason', 'Motivo', 'text', { max: 500 }),
    ],
    validate(a) {
      if (a.status !== 'resolved' && a.status !== 'closed') return E('Acción: el resultado debe ser resolved o closed.');
      const reason = text(a.reason, 501);
      if (reason.length > 500) return E('Acción: motivo demasiado largo (500).');
      return V({ status: a.status, reason });
    },
  },
  export_event: {
    label: 'Exportar incidente',
    needsEvent: true,
    params: [P('format', 'Formato', 'select', { options: FORMAT_OPTS, required: true })],
    validate(a) {
      if (!EXPORT_FORMATS.includes(a.format)) return E(`Acción exportar: formato inválido (${EXPORT_FORMATS.join(', ')}).`);
      return V({ format: a.format });
    },
  },
  add_sub_incident: {
    label: 'Agregar subincidente',
    needsEvent: true,
    params: [P('alarmId', 'Alarma del subincidente', 'alarm', { required: true })],
    validate(a) {
      const alarmId = toInt(a.alarmId);
      if (!exists.alarm(alarmId)) return E('Acción subincidente: alarma inexistente.');
      if (db.prepare(`SELECT kind FROM alarms WHERE id = ?`).get(alarmId).kind !== 'simple') return E('Acción subincidente: solo se admiten alarmas simples.');
      return V({ alarmId });
    },
  },
  door: {
    label: 'Puerta',
    needsEvent: false,
    params: [P('doorId', 'Puerta', 'door', { required: true }), P('action', 'Acción', 'select', { options: DOOR_OPTS, required: true })],
    validate(a) {
      const doorId = toInt(a.doorId);
      if (!exists.door(doorId)) return E('Acción puerta: la puerta no existe o no es un dispositivo de control de acceso.');
      if (!DOOR_ACTIONS.includes(a.action)) return E('Acción puerta: open, release, lock o normal.');
      return V({ doorId, action: a.action });
    },
  },
  ptz_preset: {
    label: 'Mover cámara PTZ a un preset',
    needsEvent: false,
    params: [P('cameraId', 'Cámara', 'camera', { required: true }), P('preset', 'Preset', 'text', { required: true, max: 100 })],
    validate(a) {
      const cameraId = toInt(a.cameraId);
      const preset = text(a.preset, 101);
      if (!exists.camera(cameraId)) return E('Acción PTZ: cámara inexistente.');
      if (!preset || preset.length > 100) return E('Acción PTZ: indique el preset (hasta 100 caracteres).');
      return V({ cameraId, preset });
    },
  },
  ptz_home: {
    label: 'Mover cámara PTZ a inicio',
    needsEvent: false,
    params: [P('cameraId', 'Cámara', 'camera', { required: true })],
    validate(a) {
      const cameraId = toInt(a.cameraId);
      if (!exists.camera(cameraId)) return E('Acción PTZ: cámara inexistente.');
      return V({ cameraId });
    },
  },
  show_camera: {
    label: 'Mostrar cámara al operador',
    needsEvent: false,
    params: [P('cameraId', 'Cámara', 'camera', { required: true }), P('userIds', 'Usuarios', 'users'), P('roleIds', 'Roles', 'roles')],
    validate(a) {
      const cameraId = toInt(a.cameraId);
      if (!exists.camera(cameraId)) return E('Acción mostrar cámara: cámara inexistente.');
      const r = recipientsOf(a, 'Acción mostrar cámara');
      if (r.error) return r;
      return V({ cameraId, ...r.value });
    },
  },
  play_sound: {
    label: 'Reproducir sonido al operador',
    needsEvent: false,
    params: [P('sound', 'Sonido', 'select', { options: SOUND_OPTS, required: true }), P('userIds', 'Usuarios', 'users'), P('roleIds', 'Roles', 'roles')],
    validate(a) {
      if (!SOUNDS.includes(a.sound)) return E(`Acción sonido: inválido (${SOUNDS.join(', ')}).`);
      const r = recipientsOf(a, 'Acción sonido');
      if (r.error) return r;
      return V({ sound: a.sound, ...r.value });
    },
  },
  play_audio: {
    label: 'Reproducir audio en intercomunicadores',
    needsEvent: false,
    params: [
      P('deviceIds', 'Zonas de megafonía (intercomunicadores)', 'intercoms', { required: true }),
      P('soundId', 'Audio', 'sound', { required: true }),
      P('repeat', 'Repeticiones', 'number', { min: 1, max: 5 }),
    ],
    validate(a) {
      if (!Array.isArray(a.deviceIds) || !a.deviceIds.length || a.deviceIds.length > MAX_RECIPIENTS) return E(`Acción audio: indique de 1 a ${MAX_RECIPIENTS} intercomunicadores.`);
      const deviceIds = [...new Set(a.deviceIds.map(toInt))];
      if (deviceIds.some((id) => !exists.intercom(id))) return E('Acción audio: hay un intercomunicador inexistente.');
      const soundId = toInt(a.soundId);
      if (!exists.sound(soundId)) return E('Acción audio: el audio no existe.');
      const repeat = a.repeat === undefined || a.repeat === null || a.repeat === '' ? 1 : toInt(a.repeat);
      if (!Number.isInteger(repeat) || repeat < 1 || repeat > 5) return E('Acción audio: las repeticiones deben estar entre 1 y 5.');
      return V({ deviceIds, soundId, repeat });
    },
  },
  delay: {
    label: 'Esperar',
    needsEvent: false,
    params: [P('seconds', 'Segundos', 'number', { min: 1, max: 3600, required: true })],
    validate(a) {
      const seconds = toInt(a.seconds);
      if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) return E('Espera: de 1 a 3600 segundos.');
      return V({ seconds });
    },
  },
};

export const ACTION_TYPES = Object.keys(ACTION_DEFS);
/** Acciones nuevas que también admite el nodo «Acción automática» de los procedimientos (las anteriores conservan su formato). */
export const PROTOCOL_NEW_ACTIONS = ['set_status', 'set_priority', 'forward', 'transfer', 'reminder', 'close_event', 'export_event', 'add_sub_incident', 'show_camera', 'play_sound', 'play_audio'];

/** Valida una acción suelta (sin anidar). Devuelve {value: {type, ...params}} o {error}. */
export function validateAction(a) {
  if (!isObj(a) || !Object.hasOwn(ACTION_DEFS, a.type)) return E('Tipo de acción inválido.');
  const r = ACTION_DEFS[a.type].validate(a);
  return r.error ? r : V({ type: a.type, ...r.value });
}

// ---------------------------------------------------------------------------------------------------------------------
// Condiciones
// ---------------------------------------------------------------------------------------------------------------------
export const COND_DEFS = {
  priority: {
    label: 'Prioridad',
    params: [P('op', 'Operador', 'select', { options: opts([['>=', 'Mayor o igual'], ['<=', 'Menor o igual'], ['=', 'Igual']]), required: true }), P('value', 'Prioridad', 'number', { min: 1, max: 5, required: true })],
    validate(c) {
      const value = toInt(c.value);
      if (!['>=', '<=', '='].includes(c.op)) return E('Condición prioridad: operador inválido (>=, <=, =).');
      if (!Number.isInteger(value) || value < 1 || value > 5) return E('Condición prioridad: valor de 1 a 5.');
      return V({ op: c.op, value });
    },
  },
  schedule: {
    label: 'Horario',
    params: [P('days', 'Días', 'days', { required: true }), P('from', 'Desde', 'time', { required: true }), P('to', 'Hasta', 'time', { required: true })],
    validate(c) {
      const days = Array.isArray(c.days) ? [...new Set(c.days.map(toInt))] : [];
      if (!days.length || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return E('Condición horario: días inválidos (0 a 6, 0 = domingo).');
      if (!HHMM.test(String(c.from ?? '')) || !HHMM.test(String(c.to ?? ''))) return E('Condición horario: horas inválidas (HH:MM).');
      return V({ days: days.sort(), from: c.from, to: c.to });
    },
  },
  device_status: {
    label: 'Estado de dispositivo',
    params: [P('deviceId', 'Dispositivo', 'device', { required: true }), P('status', 'Estado', 'select', { options: DEV_STATUS_OPTS, required: true })],
    validate(c) {
      const deviceId = toInt(c.deviceId);
      if (!exists.device(deviceId)) return E('Condición: dispositivo inexistente.');
      if (!DEVICE_STATUSES.includes(c.status)) return E('Condición: estado de dispositivo inválido.');
      return V({ deviceId, status: c.status });
    },
  },
  input_state: {
    label: 'Estado de una entrada',
    params: [P('deviceId', 'Dispositivo', 'device', { required: true }), P('input', 'Entrada', 'number', { min: 0, required: true }), P('state', 'Estado', 'text', { required: true, max: 32 })],
    validate(c) {
      const deviceId = toInt(c.deviceId);
      const input = toInt(c.input);
      const state = text(c.state, 33);
      if (!exists.device(deviceId)) return E('Condición: dispositivo inexistente.');
      if (!Number.isInteger(input) || input < 0) return E('Condición: entrada inválida.');
      if (!state || state.length > 32) return E('Condición: estado de entrada inválido (hasta 32 caracteres).');
      return V({ deviceId, input, state });
    },
  },
  alarm_category: {
    label: 'Categoría de la alarma',
    params: [P('categoryId', 'Categoría', 'category', { required: true })],
    validate(c) {
      const categoryId = toInt(c.categoryId);
      if (!exists.category(categoryId)) return E('Condición: categoría inexistente.');
      return V({ categoryId });
    },
  },
  event_status: {
    label: 'Estado del incidente',
    params: [P('status', 'Estado', 'status', { required: true })],
    validate(c) {
      const status = text(c.status, 40);
      if (!exists.state(status)) return E('Condición: estado de incidente inexistente.');
      return V({ status });
    },
  },
};
export const COND_KINDS = Object.keys(COND_DEFS);
/** Condiciones que necesitan un incidente en el contexto (si no hay, se evalúan como falsas). */
export const EVENT_CONDS = ['priority', 'alarm_category', 'event_status'];

function validateCond(c) {
  if (!isObj(c) || typeof c.kind !== 'string' || !Object.hasOwn(COND_DEFS, c.kind)) return E('Condición inválida.');
  const r = COND_DEFS[c.kind].validate(c);
  return r.error ? r : V({ kind: c.kind, ...r.value });
}

// ---------------------------------------------------------------------------------------------------------------------
// Árbol de nodos: acciones, if/else (anidable) y esperas
// ---------------------------------------------------------------------------------------------------------------------
/**
 * Valida una lista de nodos. Máximo MAX_NODES nodos en total (cuentan acciones y nodos 'if') y MAX_NODE_DEPTH niveles de
 * anidamiento. Devuelve {value: nodes} o {error}. Las reglas anteriores (lista plana de acciones) son válidas tal cual.
 */
export function validateNodes(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return E('Se requiere al menos una acción.');
  const count = { n: 0 };
  const walk = (list, depth) => {
    if (!Array.isArray(list)) return E('Lista de acciones inválida.');
    if (depth > MAX_NODE_DEPTH) return E(`Demasiado anidamiento (máximo ${MAX_NODE_DEPTH} niveles).`);
    const out = [];
    for (const n of list) {
      if (++count.n > MAX_NODES) return E(`Máximo ${MAX_NODES} nodos entre acciones y condiciones.`);
      if (!isObj(n)) return E('Tipo de acción inválido.');
      if (n.type === 'if') {
        const match = n.match === undefined ? 'all' : n.match;
        if (match !== 'all' && match !== 'any') return E('Condicional: match debe ser all o any.');
        if (!Array.isArray(n.conditions) || n.conditions.length === 0 || n.conditions.length > MAX_CONDITIONS)
          return E(`Condicional: de 1 a ${MAX_CONDITIONS} condiciones.`);
        const conditions = [];
        for (const c of n.conditions) {
          const r = validateCond(c);
          if (r.error) return r;
          conditions.push(r.value);
        }
        const th = walk(n.then ?? [], depth + 1);
        if (th.error) return th;
        const el = walk(n.else ?? [], depth + 1);
        if (el.error) return el;
        if (!th.value.length && !el.value.length) return E('Condicional: indique al menos una acción en «entonces» o en «si no».');
        out.push({ type: 'if', match, conditions, then: th.value, else: el.value });
      } else {
        const r = validateAction(n);
        if (r.error) return r;
        out.push(r.value);
      }
    }
    return V(out);
  };
  const r = walk(raw, 1);
  if (r.error) return r;
  return r;
}

/** ¿El árbol contiene alguna acción que necesite incidente? (informativo). */
export function nodesNeedEvent(nodes) {
  return nodes.some((n) => (n.type === 'if' ? nodesNeedEvent([...n.then, ...n.else]) : !!ACTION_DEFS[n.type]?.needsEvent));
}

// ---------------------------------------------------------------------------------------------------------------------
// Catálogos para las interfaces
// ---------------------------------------------------------------------------------------------------------------------
export const TRIGGER_DEFS = [
  { type: 'alarm_activated', label: 'Se activa una alarma', params: [P('alarmId', 'Alarma (vacío = cualquiera)', 'alarm')] },
  { type: 'device_status', label: 'Cambio de estado de un dispositivo', params: [P('deviceId', 'Dispositivo', 'device', { required: true }), P('status', 'Estado', 'select', { options: DEV_STATUS_OPTS, required: true })] },
  { type: 'mqtt_input', label: 'Entrada de un dispositivo', params: [P('deviceId', 'Dispositivo', 'device', { required: true }), P('input', 'Entrada', 'number', { min: 0, required: true }), P('state', 'Estado', 'text', { required: true, max: 32 })] },
  { type: 'schedule', label: 'Programada (horario)', params: [P('time', 'Hora', 'time', { required: true }), P('days', 'Días', 'days', { required: true })] },
  { type: 'incident_state', label: 'Cambio de estado de incidente', params: [P('alarmId', 'Alarma (vacío = cualquiera)', 'alarm'), P('status', 'Estado (vacío = cualquiera)', 'status')] },
  { type: 'access_event', label: 'Evento de control de acceso', params: [P('result', 'Resultado', 'select', { options: opts([['granted', 'Acceso concedido'], ['denied', 'Acceso denegado']]) }), P('doorId', 'Puerta (vacío = cualquiera)', 'door')] },
  { type: 'door_alarm', label: 'Alarma de puerta', params: [P('kind', 'Tipo', 'select', { options: opts([['forced', 'Puerta forzada'], ['held', 'Abierta demasiado tiempo']]) }), P('doorId', 'Puerta (vacío = cualquiera)', 'door')] },
  { type: 'intercom_call', label: 'Llamada de intercomunicador', params: [P('deviceId', 'Intercomunicador (vacío = cualquiera)', 'device')] },
];

export const catalog = () => ({
  triggers: TRIGGER_DEFS,
  conditions: COND_KINDS.map((kind) => ({ kind, label: COND_DEFS[kind].label, params: COND_DEFS[kind].params })),
  actions: ACTION_TYPES.map((type) => ({ type, label: ACTION_DEFS[type].label, needsEvent: ACTION_DEFS[type].needsEvent, params: ACTION_DEFS[type].params })),
});

// ---------------------------------------------------------------------------------------------------------------------
// Procedimientos: nodo «Acción automática»
// ---------------------------------------------------------------------------------------------------------------------
/** Acciones anteriores del nodo (formato propio) descritas con ParamDef, para el inspector del editor de procedimientos. */
const LEGACY_PROTOCOL = [
  { type: 'door', label: 'Puerta', needsEvent: false, params: [P('deviceId', 'Puerta (dispositivo de acceso)', 'door', { required: true }), P('doorAction', 'Acción', 'select', { options: DOOR_OPTS, required: true })] },
  { type: 'output', label: 'Salida de dispositivo', needsEvent: false, params: [P('deviceId', 'Dispositivo', 'device', { required: true }), P('output', 'Salida', 'number', { min: 1, max: 1024, required: true }), P('outputAction', 'Acción', 'select', { options: OUT_OPTS, required: true })] },
  { type: 'ptz_preset', label: 'Mover cámara PTZ a un preset', needsEvent: false, params: [P('cameraId', 'Cámara', 'camera', { required: true }), P('presetToken', 'Preset', 'text', { required: true, max: 100 })] },
  { type: 'ptz_home', label: 'Mover cámara PTZ a inicio', needsEvent: false, params: [P('cameraId', 'Cámara', 'camera', { required: true })] },
  { type: 'alarm', label: 'Activar alarma', needsEvent: false, params: [P('alarmId', 'Alarma', 'alarm', { required: true })] },
  { type: 'ack_alarm', label: 'Reconocer la alarma del incidente', needsEvent: true, params: [] },
  { type: 'set_description', label: 'Fijar descripción', needsEvent: false, params: [P('text', 'Descripción (admite {alarma}, {prioridad}…)', 'text', { required: true, max: 500 })] },
  { type: 'close', label: 'Cierre automático', needsEvent: false, params: [P('delaySeconds', 'Demora (s)', 'number', { min: 0, max: 86400 }), P('outcome', 'Resultado', 'text', { max: 80 })] },
];

/** Lista de acciones del nodo «Acción automática»: las anteriores y las nuevas del catálogo común (mismo formato ParamDef). */
export const protocolActionList = () => [
  ...LEGACY_PROTOCOL,
  ...PROTOCOL_NEW_ACTIONS.map((type) => ({ type, label: ACTION_DEFS[type].label, needsEvent: ACTION_DEFS[type].needsEvent, params: ACTION_DEFS[type].params })),
];

/** Valida la configuración de un nodo auto_action de tipo nuevo ({action, ...params}). Devuelve {value} o {error}. */
export function validateProtocolAction(cfg) {
  const r = validateAction({ ...cfg, type: cfg.action });
  if (r.error) return r;
  const { type, ...params } = r.value;
  return V({ action: type, ...params });
}
