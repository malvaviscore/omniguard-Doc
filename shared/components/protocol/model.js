// Modelo del diagrama de protocolos (cliente): tipos de bloque, puertos, valores por defecto, normalización,
// ordenamiento automático y validación en vivo (replica las reglas del servidor: server/src/services/protocolGraph.js).

export const MAX_NODES = 300;
export const MAX_EDGES = 800;
export const KEY_RE = /^[A-Za-z0-9_-]{1,40}$/;
export const ID_RE = /^[A-Za-z0-9_-]{1,20}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const MAX_ANSWERS = 10;
export const MAX_LINKS = 10;
export const MAX_SECONDS = 604800;
export const PRIORITY_NAMES = { 1: 'Muy baja', 2: 'Baja', 3: 'Media', 4: 'Alta', 5: 'Crítica' };
export const DAY_NAMES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
export const DOOR_ACTIONS = { open: 'Abrir (pulso)', release: 'Liberar (mantener abierta)', lock: 'Bloquear', normal: 'Modo normal' };
export const OUTPUT_ACTIONS = { on: 'Encender', off: 'Apagar', pulse: 'Pulso' };
export const AUTO_KINDS = {
  door: 'Puerta', output: 'Salida de dispositivo', ptz_preset: 'Preset PTZ de cámara', alarm: 'Activar alarma',
  ack_alarm: 'Reconocer la alarma', set_description: 'Definir descripción de la incidencia', ptz_home: 'Cámara PTZ a posición de inicio', close: 'Cerrar la incidencia y la alarma',
};
// Acciones del catálogo compartido que ya cubren las acciones clásicas de arriba (no se repiten en «Más acciones»).
export const AUTO_LEGACY_DUPLICATES = new Set(['trigger_alarm', 'mqtt_output', 'door', 'ptz_preset', 'ptz_home', 'set_description', 'delay']);
// Etiquetas de respaldo (el selector usa las del servidor) para resumir en el diagrama las acciones nuevas del catálogo.
export const CATALOG_ACTION_LABELS = {
  open_incident: 'Abrir incidencia', set_status: 'Cambiar estado', set_priority: 'Cambiar prioridad', forward: 'Reenviar', transfer: 'Transferir', reminder: 'Recordatorio',
  close_event: 'Cerrar incidente', export_event: 'Exportar incidente', add_sub_incident: 'Agregar subincidente', show_camera: 'Mostrar cámara a operadores', play_sound: 'Reproducir sonido',
};
export const INPUT_KINDS = { text: 'Texto', number: 'Número', date: 'Fecha', list: 'Lista de opciones' };
export const COND_KINDS = { priority: 'Prioridad de la alarma', schedule: 'Día y horario', device: 'Dispositivo de origen', input: 'Dato ingresado' };
export const INPUT_OPS = { eq: 'es igual a', ne: 'es distinto de', gt: 'es mayor que', gte: 'es mayor o igual que', lt: 'es menor que', lte: 'es menor o igual que', contains: 'contiene' };
export const NUMERIC_OPS = ['gt', 'gte', 'lt', 'lte'];
export const WAIT_MODES = {
  duration: 'Un tiempo', until_time: 'Hasta una hora del día', event: 'Un evento', state: 'Un estado de la alarma', priority: 'Una prioridad', procedure: 'Una respuesta del procedimiento',
};
export const WAIT_SOURCES = { access: 'Control de acceso', device: 'Estado de un dispositivo', alarm: 'Alarmas', mqtt: 'Entradas de dispositivos (MQTT)' };
export const EVENT_TYPE_NAMES = {
  granted: 'Acceso concedido', denied: 'Acceso denegado', manual_open: 'Apertura manual', manual_release: 'Liberación manual', manual_lock: 'Bloqueo manual', manual_normal: 'Modo normal manual',
  online: 'En línea', offline: 'Sin conexión', fault: 'Falla', alarm: 'Alarma', activated: 'Alarma activada', acknowledged: 'Alarma reconocida', closed: 'Alarma cerrada',
};
export const FALLBACK_EVENT_TYPES = {
  access: ['granted', 'denied', 'manual_open', 'manual_release', 'manual_lock', 'manual_normal'],
  device: ['online', 'offline', 'fault', 'alarm'],
  alarm: ['activated', 'acknowledged', 'closed'],
  mqtt: [],
};
export const FALLBACK_VARIABLES = [
  { name: 'alarma', token: '{alarma}', description: 'Nombre de la alarma' },
  { name: 'prioridad', token: '{prioridad}', description: 'Prioridad (texto)' },
  { name: 'prioridad_num', token: '{prioridad_num}', description: 'Prioridad (número 1 a 5)' },
  { name: 'evento', token: '{evento}', description: 'Tipo de evento' },
  { name: 'detalle', token: '{detalle}', description: 'Detalle del evento' },
  { name: 'dispositivo', token: '{dispositivo}', description: 'Dispositivo de origen' },
  { name: 'grupo', token: '{grupo}', description: 'Grupo del dispositivo' },
  { name: 'mapa', token: '{mapa}', description: 'Mapa asociado' },
  { name: 'fecha', token: '{fecha}', description: 'Fecha actual' },
  { name: 'hora', token: '{hora}', description: 'Hora actual' },
  { name: 'operador', token: '{operador}', description: 'Operador que atiende' },
  { name: 'incidencia', token: '{incidencia}', description: 'Número de incidencia' },
];
// Categorías (color de acento): se resuelven con variables CSS en styles.css (.pf-cat-*).
export const TYPES = {
  start: { label: 'Inicio', cat: 'flow', icon: 'play', desc: 'Punto de partida del procedimiento. Solo puede haber uno.' },
  action: { label: 'Instrucción', cat: 'ask', icon: 'check', desc: 'Pide al operador hacer algo y marcarlo como hecho.' },
  question: { label: 'Pregunta', cat: 'ask', icon: 'help', desc: 'Pregunta con 2 a 10 respuestas; cada una puede llevar a un camino distinto o validarse sola.' },
  call: { label: 'Llamar', cat: 'ask', icon: 'phone', desc: 'Pide al operador llamar a un intercomunicador, operador o número; sale por «Contestada» o «No contestada».' },
  input: { label: 'Entrada de datos', cat: 'ask', icon: 'edit', desc: 'Pide un dato al operador: texto, número, fecha o una opción de lista.' },
  wait: { label: 'Espera', cat: 'logic', icon: 'clock', desc: 'Pausa el camino durante un tiempo, hasta una hora, un evento, un estado, una prioridad o una respuesta.' },
  auto_action: { label: 'Acción automática', cat: 'auto', icon: 'bolt', desc: 'Abre una puerta, activa una salida, mueve una cámara, reconoce o activa una alarma, cambia la descripción o cierra la incidencia.' },
  priority: { label: 'Prioridad', cat: 'danger', icon: 'flag', desc: 'Cambia la prioridad de la alarma asociada.' },
  show_camera: { label: 'Mostrar cámara', cat: 'auto', icon: 'camera', desc: 'Enfoca una cámara en la pantalla del operador.' },
  condition: { label: 'Condición', cat: 'logic', icon: 'split', desc: 'Elige el camino según la prioridad, el horario, el dispositivo de origen o un dato ingresado.' },
  subprotocol: { label: 'Subprotocolo', cat: 'logic', icon: 'layers', desc: 'Ejecuta otro protocolo como parte de este.' },
  join: { label: 'Unión', cat: 'logic', icon: 'merge', desc: 'Espera a que lleguen todas las ramas paralelas (o solo la primera) antes de continuar.' },
  note: { label: 'Nota', cat: 'note', icon: 'note', desc: 'Comentario para quien edita el diagrama. No se ejecuta ni se conecta.' },
  end: { label: 'Fin', cat: 'end', icon: 'stop', desc: 'Termina el procedimiento. Puede registrar un resultado y cerrar la alarma.' },
};
export const TYPE_ORDER = ['start', 'action', 'question', 'call', 'input', 'wait', 'auto_action', 'priority', 'show_camera', 'condition', 'subprotocol', 'join', 'note', 'end'];
export const NODE_LABEL = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [k, v.label]));
export const TEXT_REQUIRED = new Set(['action', 'question', 'input', 'call', 'note']);
export const INTERACTIVE = new Set(['action', 'question', 'input', 'call']);

const DEFAULT_TEXT = {
  start: 'Inicio', end: 'Fin', priority: 'Cambiar prioridad', wait: 'Espera', auto_action: 'Acción automática',
  show_camera: 'Mostrar cámara', condition: 'Condición', subprotocol: 'Subprotocolo', join: 'Unión',
};
export const DEFAULT_ANSWERS = () => [{ id: 'yes', label: 'Sí' }, { id: 'no', label: 'No' }];
/** Salidas fijas del paso «Llamar». */
export const CALL_ANSWERS = () => [{ id: 'answered', label: 'Contestada' }, { id: 'no_answer', label: 'No contestada' }];

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export function defaultConfig(type) {
  switch (type) {
    case 'question': return { answers: DEFAULT_ANSWERS() };
    case 'input': return { kind: 'text' };
    case 'call': return { target: { type: 'device', id: null }, timeoutSec: 30 };
    case 'wait': return { mode: 'duration', seconds: 60, skippable: false };
    case 'auto_action': return { action: 'door', deviceId: null, doorAction: 'open' };
    case 'condition': return { by: 'priority', rules: [{ id: 'alta', label: 'Prioridad alta', min: 4, max: 5 }] };
    case 'end': return { outcome: '', closeAlarm: false };
    case 'show_camera': return { cameraId: null };
    case 'subprotocol': return { protocolId: null };
    default: return {};
  }
}

export function newNode(type, key, x = 0, y = 0) {
  return {
    key, type, text: DEFAULT_TEXT[type] ?? '', required: false, priority: type === 'priority' ? 5 : null,
    x: Math.round(x), y: Math.round(y), config: defaultConfig(type),
  };
}

/** Diagrama vacío: Inicio -> Fin. */
export function emptyFlow() {
  return {
    nodes: [newNode('start', 'start', 0, 0), newNode('end', 'end', 0, 200)],
    edges: [{ from: 'start', to: 'end', branch: null }],
  };
}

/** ¿La acción automática es un cierre (sin salidas, cuenta como fin)? */
export const isCloser = (n) => n?.type === 'auto_action' && n.config?.action === 'close';
/** Esperas que dependen de una condición externa y admiten tiempo máximo (puerto «Tiempo agotado»). */
export const waitHasTimeout = (c) => !!c && !!c.mode && c.mode !== 'duration' && c.mode !== 'until_time' && Number(c.timeoutSeconds) > 0;
export const LIVE_WAIT_MODES = ['event', 'state', 'priority', 'procedure'];

/** Copia editable. Los protocolos antiguos con 'decision' se leen como preguntas Sí/No. */
export function cloneFlow(p) {
  return {
    nodes: (p.nodes ?? []).map((n) => {
      const type = n.type === 'decision' ? 'question' : n.type;
      const config = n.type === 'decision' ? { answers: DEFAULT_ANSWERS() } : { ...defaultConfig(type), ...clone(n.config ?? {}) };
      return {
        key: n.key, type, text: n.text ?? '', required: !!n.required, priority: n.priority ?? null,
        x: Math.round(n.x ?? 0), y: Math.round(n.y ?? 0), config,
      };
    }),
    edges: (p.edges ?? []).map((e) => ({ from: e.from, to: e.to, branch: e.branch ?? null })),
  };
}

export const flowFingerprint = (f) =>
  JSON.stringify([
    (f.nodes ?? []).map((n) => [n.key, n.type, n.text, !!n.required, n.priority ?? null, Math.round(n.x ?? 0), Math.round(n.y ?? 0), n.config ?? {}]),
    (f.edges ?? []).map((e) => [e.from, e.to, e.branch ?? null]),
  ]);

/** Cantidad de pasos que ve el operador (instrucciones, preguntas y entradas). */
export const flowStepCount = (p) => (p.nodes ?? []).filter((n) => n.type === 'action' || n.type === 'question' || n.type === 'input' || n.type === 'call' || n.type === 'decision').length;

const toInt = (v) => (v === '' || v === null || v === undefined ? null : Number.isFinite(Number(v)) ? Number(v) : null);

function cleanEscalate(e) {
  if (!e) return undefined;
  const out = { minutes: toInt(e.minutes) ?? 0, do: e.do };
  if (e.do === 'priority') out.priority = toInt(e.priority) ?? 0;
  return out;
}

const strList = (v) => (Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean) : []);
const intList = (v) => (Array.isArray(v) ? v.map(Number).filter((x) => Number.isFinite(x)) : []);

/** Cuerpo de una condición (reglas de «condition» y validación automática de una respuesta). */
function cleanCondBody(by, r) {
  if (by === 'priority') return { min: toInt(r.min), max: toInt(r.max) };
  if (by === 'schedule') return { days: [...(r.days ?? [])], from: r.from, to: r.to };
  if (by === 'input') return { key: r.key ?? '', op: r.op, value: String(r.value ?? '').trim() };
  return { deviceIds: (r.deviceIds ?? []).map(Number) };
}

/** Opciones comunes de los pasos operables: escalamiento, comentario obligatorio, omitible, enlaces y tiempos mínimo/máximo. */
function cleanOperable(n, c) {
  const out = {};
  const esc = cleanEscalate(c.escalate);
  if (esc) out.escalate = esc;
  if (c.forceComment) out.forceComment = true;
  if (c.skippable && !((n.type === 'action' || n.type === 'input') && n.required)) {
    out.skippable = true;
    if (n.type === 'question') out.skipAnswer = c.skipAnswer;
  }
  const links = (c.links ?? []).map((l) => ({ label: String(l.label ?? '').trim(), url: String(l.url ?? '').trim() }));
  if (links.length) out.links = links;
  const min = toInt(c.minSeconds);
  const max = toInt(c.maxSeconds);
  if (min) out.minSeconds = min;
  if (max) out.maxSeconds = max;
  return out;
}

function cleanWait(c) {
  const mode = c.mode ?? 'duration';
  const skip = { skippable: !!c.skippable };
  if (mode === 'duration') return { seconds: toInt(c.seconds) ?? 0, ...skip };
  if (mode === 'until_time') return { mode, time: c.time, ...skip };
  const out = { mode };
  if (mode === 'event') {
    out.source = c.source;
    const dev = intList(c.deviceIds);
    if (dev.length) out.deviceIds = dev;
    const types = strList(c.eventTypes);
    if (types.length) out.eventTypes = types;
    if (c.source === 'alarm') {
      const al = intList(c.alarmIds);
      if (al.length) out.alarmIds = al;
    }
    if (c.source === 'mqtt') {
      const ins = intList(c.inputs);
      if (ins.length) out.inputs = ins;
    }
  } else if (mode === 'state') out.state = c.state;
  else if (mode === 'priority') Object.assign(out, { op: c.op, priority: toInt(c.priority) });
  else if (mode === 'procedure') Object.assign(out, { key: c.key ?? '', answers: strList(c.answers) });
  const t = toInt(c.timeoutSeconds);
  if (t) out.timeoutSeconds = t;
  return { ...out, ...skip };
}

/** Config limpia para enviar al servidor (solo los campos que corresponden al tipo; solo claves con valor). */
export function cleanConfig(n) {
  const c = n.config ?? {};
  switch (n.type) {
    case 'end': {
      const out = {};
      if (c.outcome && String(c.outcome).trim()) out.outcome = String(c.outcome).trim();
      out.closeAlarm = !!c.closeAlarm;
      return out;
    }
    case 'question':
      return {
        answers: (c.answers ?? []).map((a) => {
          const o = { id: a.id, label: String(a.label ?? '').trim() };
          if (a.auto?.by) o.auto = { by: a.auto.by, ...cleanCondBody(a.auto.by, a.auto) };
          return o;
        }),
        ...cleanOperable(n, c),
      };
    case 'action':
      return cleanOperable(n, c);
    case 'call': {
      const t = c.target ?? {};
      const target = t.type === 'extension' ? { type: 'extension', number: String(t.number ?? '').trim() } : { type: t.type === 'user' ? 'user' : 'device', id: toInt(t.id) };
      return { target, timeoutSec: toInt(c.timeoutSec) ?? 30, ...cleanOperable(n, c) };
    }
    case 'input':
      return { kind: c.kind, ...(c.kind === 'list' ? { options: (c.options ?? []).map((o) => String(o ?? '').trim()) } : {}), ...cleanOperable(n, c) };
    case 'wait':
      return cleanWait(c);
    case 'join':
      return c.mode === 'any' ? { mode: 'any' } : {};
    case 'auto_action':
      if (c.action === 'door') return { action: 'door', deviceId: toInt(c.deviceId), doorAction: c.doorAction };
      if (c.action === 'output') return { action: 'output', deviceId: toInt(c.deviceId), output: toInt(c.output), outputAction: c.outputAction };
      if (c.action === 'ptz_preset') return { action: 'ptz_preset', cameraId: toInt(c.cameraId), presetToken: c.presetToken ?? '' };
      if (c.action === 'ack_alarm') return { action: 'ack_alarm' };
      if (c.action === 'set_description') return { action: 'set_description', text: String(c.text ?? '').trim() };
      if (c.action === 'ptz_home') return { action: 'ptz_home', cameraId: toInt(c.cameraId) };
      if (c.action === 'close') {
        const out = { action: 'close', delaySeconds: toInt(c.delaySeconds) ?? 0 };
        if (c.outcome && String(c.outcome).trim()) out.outcome = String(c.outcome).trim();
        return out;
      }
      // Acción nueva del catálogo: sus parámetros se conservan tal cual los dejó el inspector (los valida el servidor).
      if (typeof c.action === 'string' && c.action !== 'alarm' && !(c.action in AUTO_KINDS)) return Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined));
      return { action: 'alarm', alarmId: toInt(c.alarmId) };
    case 'show_camera':
      return c.mode === 'playback' ? { cameraId: toInt(c.cameraId), mode: 'playback', offsetSeconds: toInt(c.offsetSeconds) ?? 0 } : { cameraId: toInt(c.cameraId) };
    case 'condition':
      return {
        by: c.by,
        rules: (c.rules ?? []).map((r) => ({ id: r.id, label: String(r.label ?? '').trim(), ...cleanCondBody(c.by, r) })),
      };
    case 'subprotocol':
      return { protocolId: toInt(c.protocolId) };
    default:
      return {};
  }
}
/** Cuerpo {nodes, edges} para POST/PUT /api/protocols. */
export function flowToPayload(flow) {
  return {
    nodes: flow.nodes.map((n) => ({
      key: n.key, type: n.type, text: n.text, required: (n.type === 'action' || n.type === 'input') && !!n.required,
      priority: n.type === 'priority' ? toInt(n.priority) : null, x: Math.round(n.x), y: Math.round(n.y), config: cleanConfig(n),
    })),
    edges: flow.edges.map((e) => ({ from: e.from, to: e.to, branch: e.branch ?? null })),
  };
}

/** Puertos de salida (ids de branch). `null` = puerto único sin nombre. */
export function portsOf(node) {
  switch (node.type) {
    case 'end':
    case 'note':
      return [];
    case 'question':
      return (node.config?.answers ?? []).map((a) => a.id);
    case 'call':
      return ['answered', 'no_answer'];
    case 'auto_action':
      return node.config?.action === 'close' ? [] : ['ok', 'error'];
    case 'condition':
      return [...(node.config?.rules ?? []).map((r) => r.id), 'else'];
    case 'wait':
      return waitHasTimeout(node.config) ? [null, 'timeout'] : [null];
    default:
      return [null];
  }
}

/** Etiqueta visible de un puerto. */
export function portLabel(node, port) {
  if (port === null || port === undefined) return node.type === 'action' || node.type === 'input' ? 'Hecho' : node.type === 'wait' ? (waitHasTimeout(node.config) ? 'Cumplida' : 'Listo') : '';
  if (node.type === 'call') return port === 'answered' ? 'Contestada' : port === 'no_answer' ? 'No contestada' : String(port);
  if (node.type === 'question') return node.config?.answers?.find((a) => a.id === port)?.label ?? port;
  if (node.type === 'condition') return port === 'else' ? 'Otro caso' : (node.config?.rules?.find((r) => r.id === port)?.label ?? port);
  return port === 'ok' ? 'Correcto' : port === 'error' ? 'Error' : port === 'timeout' ? 'Tiempo agotado' : String(port);
}

/** Tipo de arista para el color: ok / error / neutral. */
export const edgeKind = (e) => (e.branch === 'ok' ? 'ok' : e.branch === 'error' ? 'error' : 'plain');

export const edgeId = (e) => `${e.from}|${e.branch ?? ''}|${e.to}`;

export const hasInput = (n) => n.type !== 'start' && n.type !== 'note';

/** Identificador corto (<= 20 caracteres) a partir de un texto, único respecto de `used`. */
export function slugId(label, used = []) {
  const base =
    String(label ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 16) || 'op';
  const taken = new Set(used);
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base.slice(0, 16)}_${i}`;
  return id;
}

/** ¿Se puede crear la conexión? (mismas reglas que isValidConnection del editor y del servidor). */
export function canConnect(flow, source, target, branch) {
  if (!source || !target || source === target) return false;
  const s = flow.nodes.find((n) => n.key === source);
  const t = flow.nodes.find((n) => n.key === target);
  if (!s || !t) return false;
  if (t.type === 'start' || t.type === 'note' || s.type === 'end' || s.type === 'note' || isCloser(s)) return false;
  const b = branch ?? null;
  if (!portsOf(s).includes(b)) return false;
  return !flow.edges.some((e) => e.from === source && e.to === target && (e.branch ?? null) === b);
}

export function newKey(nodes, type) {
  const used = new Set(nodes.map((n) => n.key));
  const base = type === 'auto_action' ? 'auto' : type === 'show_camera' ? 'cam' : type === 'subprotocol' ? 'sub' : type;
  let i = 1;
  while (used.has(`${base}${i}`)) i++;
  return `${base}${i}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Ordenamiento automático (capas de arriba hacia abajo, varios puertos por nodo)
// ---------------------------------------------------------------------------------------------------------------------
export const nodeWidth = (n) => Math.max(230, portsOf(n).length * 78 + 24);
export const NODE_HEIGHT_EST = 130;

export function autoLayout(nodes, edges) {
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const out = new Map(nodes.map((n) => [n.key, []]));
  for (const e of edges) out.get(e.from)?.push(e);
  for (const [k, list] of out) {
    const ports = portsOf(byKey.get(k));
    list.sort((a, b) => ports.indexOf(a.branch ?? null) - ports.indexOf(b.branch ?? null));
  }
  const start = nodes.find((n) => n.type === 'start')?.key ?? nodes[0]?.key;
  const state = new Map();
  const back = new Set();
  const order = [];
  // DFS iterativa: marca las aristas de retorno (ciclos) y registra el orden de visita.
  const dfs = (root) => {
    const stack = [[root, 0]];
    state.set(root, 1);
    order.push(root);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const list = out.get(top[0]) ?? [];
      if (top[1] >= list.length) {
        state.set(top[0], 2);
        stack.pop();
        continue;
      }
      const e = list[top[1]++];
      if (state.get(e.to) === 1) back.add(`${e.from}>${e.to}`);
      else if (!state.has(e.to)) {
        state.set(e.to, 1);
        order.push(e.to);
        stack.push([e.to, 0]);
      }
    }
  };
  if (start) dfs(start);
  for (const n of nodes) if (!state.has(n.key) && n.type !== 'note') dfs(n.key);
  const depth = new Map(nodes.map((n) => [n.key, 0]));
  for (let pass = 0; pass < nodes.length; pass++) {
    let changed = false;
    for (const e of edges) {
      if (back.has(`${e.from}>${e.to}`)) continue;
      const d = (depth.get(e.from) ?? 0) + 1;
      if (d > (depth.get(e.to) ?? 0)) (depth.set(e.to, d), (changed = true));
    }
    if (!changed) break;
  }
  const layers = new Map();
  for (const k of order) {
    const d = depth.get(k) ?? 0;
    if (!layers.has(d)) layers.set(d, []);
    layers.get(d).push(k);
  }
  // Orden dentro de cada capa por el centro de sus padres (reduce cruces); la primera capa conserva el orden de visita.
  const pos = new Map();
  const GAP = 50;
  const maxD = Math.max(0, ...layers.keys());
  for (let d = 0; d <= maxD; d++) {
    const keys = layers.get(d) ?? [];
    if (d > 0) {
      const bary = (k) => {
        const ps = edges.filter((e) => e.to === k && pos.has(e.from) && !back.has(`${e.from}>${e.to}`));
        return ps.length ? ps.reduce((a, e) => a + pos.get(e.from).x, 0) / ps.length : 0;
      };
      keys.sort((a, b) => bary(a) - bary(b));
    }
    const widths = keys.map((k) => nodeWidth(byKey.get(k)));
    const total = widths.reduce((a, w) => a + w, 0) + GAP * Math.max(0, keys.length - 1);
    let x = -total / 2;
    keys.forEach((k, i) => {
      pos.set(k, { x: Math.round(x + widths[i] / 2), y: d * 180 });
      x += widths[i] + GAP;
    });
  }
  // Las notas quedan a la izquierda, fuera del recorrido.
  let noteY = 0;
  const minX = Math.min(0, ...[...pos.values()].map((p) => p.x)) - 360;
  return nodes.map((n) => {
    if (n.type === 'note' && !pos.has(n.key)) {
      const p = { x: minX, y: noteY };
      noteY += 160;
      return { ...n, x: p.x, y: p.y };
    }
    const p = pos.get(n.key);
    return p ? { ...n, x: p.x - nodeWidth(n) / 2, y: p.y } : n;
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Validación en vivo
// ---------------------------------------------------------------------------------------------------------------------
const isInt = (v) => v !== '' && v !== null && v !== undefined && Number.isInteger(Number(v));

function validateEscalateClient(c, q, add) {
  const e = c.escalate;
  if (e === undefined || e === null) return;
  const m = Number(e.minutes);
  if (!isInt(e.minutes) || m < 1 || m > 1440) add(`El escalamiento de ${q} debe tener entre 1 y 1440 minutos.`);
  if (e.do !== 'priority' && e.do !== 'notify') add(`El escalamiento de ${q} debe subir la prioridad o notificar.`);
  else if (e.do === 'priority' && (!isInt(e.priority) || Number(e.priority) < 1 || Number(e.priority) > 5)) add(`El escalamiento de ${q} debe indicar una prioridad de 1 a 5.`);
}

const secOk = (v, lo, hi) => isInt(v) && Number(v) >= lo && Number(v) <= hi;
const hasVal = (v) => v !== undefined && v !== null && v !== '';

/** Cuerpo de una condición: la misma regla para las reglas de «condition» y para answers[i].auto. */
function validateCondBodyClient(by, r, who, byKey, add) {
  if (by === 'priority') {
    if (!isInt(r.min) || !isInt(r.max) || r.min < 1 || r.max > 5 || Number(r.min) > Number(r.max)) add(`${who} debe tener un rango de prioridad de 1 a 5 (mínimo ≤ máximo).`);
  } else if (by === 'schedule') {
    if (!(r.days ?? []).length) add(`${who} debe indicar días de la semana.`);
    if (!HHMM.test(String(r.from)) || !HHMM.test(String(r.to))) add(`${who} debe tener horas con formato HH:MM.`);
  } else if (by === 'device') {
    if (!(r.deviceIds ?? []).length) add(`${who} debe indicar al menos un dispositivo.`);
  } else if (by === 'input') {
    if (!KEY_RE.test(String(r.key ?? '')) || byKey.get(r.key)?.type !== 'input') add(`${who} debe indicar el nodo de entrada de datos a evaluar.`);
    if (!INPUT_OPS[r.op]) add(`${who} tiene una comparación inválida.`);
    const v = String(r.value ?? '').trim();
    if (!v || v.length > 200) add(`${who} debe tener un valor a comparar de 1 a 200 caracteres.`);
    else if (NUMERIC_OPS.includes(r.op) && !Number.isFinite(Number(v))) add(`${who} debe comparar contra un número.`);
  } else add(`${who} evalúa un criterio inválido.`);
}

function validateOperableClient(n, q, add) {
  const c = n.config ?? {};
  validateEscalateClient(c, q, add);
  if (c.skippable) {
    if ((n.type === 'action' || n.type === 'input') && n.required) add(`El paso obligatorio ${q} no puede ser omitible.`);
    if (n.type === 'question' && !(c.answers ?? []).some((a) => a.id === c.skipAnswer)) add(`La pregunta omitible ${q} debe indicar la respuesta que se sigue al omitirla.`);
  }
  const links = c.links ?? [];
  if (links.length > MAX_LINKS) add(`El nodo ${q} admite hasta ${MAX_LINKS} enlaces.`);
  for (const l of links) {
    const label = String(l.label ?? '').trim();
    const url = String(l.url ?? '').trim();
    let u = null;
    try {
      u = new URL(url);
    } catch {
      /* inválida */
    }
    if (!label || label.length > 60) add(`Los enlaces de ${q} deben tener un texto de 1 a 60 caracteres.`);
    else if (!url || url.length > 500 || !u || (u.protocol !== 'http:' && u.protocol !== 'https:')) add(`El enlace «${label}» de ${q} debe ser una dirección http o https de hasta 500 caracteres.`);
  }
  const hasMin = hasVal(c.minSeconds);
  const hasMax = hasVal(c.maxSeconds);
  if (hasMin && !secOk(c.minSeconds, 0, MAX_SECONDS)) add(`El tiempo mínimo de ${q} debe estar entre 0 y ${MAX_SECONDS} segundos.`);
  if (hasMax && !secOk(c.maxSeconds, 0, MAX_SECONDS)) add(`El tiempo máximo de ${q} debe estar entre 0 y ${MAX_SECONDS} segundos.`);
  if (hasMin && hasMax && Number(c.minSeconds) > Number(c.maxSeconds) && secOk(c.minSeconds, 0, MAX_SECONDS) && secOk(c.maxSeconds, 0, MAX_SECONDS)) add(`El tiempo mínimo de ${q} no puede superar al máximo.`);
}

function validateWaitClient(n, q, add, byKey) {
  const c = n.config ?? {};
  const mode = c.mode ?? 'duration';
  if (!WAIT_MODES[mode]) return add(`El modo de la espera ${q} es inválido.`);
  if (mode === 'duration') {
    if (!secOk(c.seconds, 1, 86400)) add(`La espera ${q} debe durar entre 1 y 86400 segundos.`);
    return undefined;
  }
  if (mode === 'until_time') {
    if (!HHMM.test(String(c.time))) add(`La espera ${q} debe indicar la hora con formato HH:MM.`);
    return undefined;
  }
  if (hasVal(c.timeoutSeconds) && !secOk(c.timeoutSeconds, 1, MAX_SECONDS)) add(`El tiempo de espera máximo de ${q} debe estar entre 1 y ${MAX_SECONDS} segundos.`);
  if (mode === 'event') {
    if (!WAIT_SOURCES[c.source]) add(`La espera ${q} debe esperar eventos de acceso, dispositivo, alarma o MQTT.`);
    else {
      const known = FALLBACK_EVENT_TYPES[c.source] ?? [];
      const t = (c.eventTypes ?? []).map((x) => String(x ?? '').trim());
      if (t.length > 20 || t.some((x) => !x || x.length > 32) || (known.length && t.some((x) => !known.includes(x)))) add(`Los tipos de evento de la espera ${q} son inválidos.`);
      if (c.source === 'mqtt' && (c.inputs ?? []).some((x) => !isInt(x) || Number(x) < 0)) add(`Las entradas de la espera ${q} son inválidas.`);
    }
  } else if (mode === 'state') {
    if (!['acknowledged', 'closed'].includes(c.state)) add(`La espera ${q} debe esperar el estado reconocida o cerrada.`);
  } else if (mode === 'priority') {
    if (!['gte', 'lte', 'eq'].includes(c.op) || !secOk(c.priority, 1, 5)) add(`La espera ${q} debe indicar una comparación y una prioridad de 1 a 5.`);
  } else if (mode === 'procedure') {
    const t = byKey.get(c.key);
    const ans = c.answers ?? [];
    if (!t || t.type !== 'question' || c.key === n.key) add(`La espera ${q} debe esperar una pregunta existente.`);
    else if (!ans.length || ans.length > MAX_ANSWERS) add(`La espera ${q} debe indicar las respuestas que espera.`);
    else if (ans.some((a) => !(t.config?.answers ?? []).some((x) => x.id === a))) add(`La espera ${q} espera una respuesta que la pregunta «${t.text}» no tiene.`);
  }
  return undefined;
}

/** Devuelve [{ level: 'error'|'warn', key?: string, message }]. Replica las reglas de validateGraph del servidor. */
export function validateFlow(flow) {
  const problems = [];
  const { nodes, edges } = flow;
  const err = (message, key = null) => problems.push({ level: 'error', key, message });
  if (nodes.length > MAX_NODES) err(`El diagrama tiene demasiados nodos (máximo ${MAX_NODES}).`);
  if (edges.length > MAX_EDGES) err(`El diagrama tiene demasiadas conexiones (máximo ${MAX_EDGES}).`);
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const label = (n) => `«${n.text || DEFAULT_TEXT[n.type] || TYPES[n.type]?.label || n.key}»`;

  const starts = nodes.filter((n) => n.type === 'start');
  if (starts.length !== 1) err(starts.length === 0 ? 'El diagrama debe tener un nodo de inicio.' : 'El diagrama debe tener un único nodo de inicio.', starts[1]?.key ?? null);
  if (!nodes.some((n) => n.type === 'end' || isCloser(n))) err('El diagrama debe tener al menos un nodo de fin (o un cierre automático).');

  for (const n of nodes) {
    const q = label(n);
    const add = (m) => err(m, n.key);
    const c = n.config ?? {};
    if (!KEY_RE.test(n.key)) add('El identificador del nodo es inválido.');
    if (n.text.length > 500) add(`El texto de ${q} es demasiado largo (máximo 500 caracteres).`);
    if (!n.text.trim() && TEXT_REQUIRED.has(n.type)) add(`Falta el texto de ${TYPES[n.type].label.toLowerCase()}.`);
    switch (n.type) {
      case 'priority':
        if (!isInt(n.priority) || n.priority < 1 || n.priority > 5) add(`El nodo ${q} debe tener una prioridad de 1 a 5.`);
        break;
      case 'end':
        if (String(c.outcome ?? '').trim().length > 80) add(`El resultado del fin ${q} es demasiado largo (máximo 80 caracteres).`);
        break;
      case 'question': {
        const a = c.answers ?? [];
        if (a.length < 2 || a.length > MAX_ANSWERS) add(`La pregunta ${q} debe tener entre 2 y ${MAX_ANSWERS} respuestas.`);
        const seen = new Set();
        for (const r of a) {
          if (!ID_RE.test(String(r.id ?? ''))) add(`La pregunta ${q} tiene una respuesta con identificador inválido.`);
          if (seen.has(r.id)) add(`La pregunta ${q} tiene respuestas repetidas.`);
          seen.add(r.id);
          const l = String(r.label ?? '').trim();
          if (!l || l.length > 40) add(`Las respuestas de la pregunta ${q} deben tener un texto de 1 a 40 caracteres.`);
          if (r.auto) validateCondBodyClient(r.auto.by, r.auto, `La validación automática de la respuesta «${l}» de la pregunta ${q}`, byKey, add);
        }
        validateOperableClient(n, q, add);
        break;
      }
      case 'action':
        validateOperableClient(n, q, add);
        break;
      case 'call': {
        const t = c.target ?? {};
        if (t.type === 'extension') {
          if (!/^[0-9]{2,8}$/.test(String(t.number ?? '').trim())) add(`El paso de llamada ${q} debe indicar una extensión de 2 a 8 dígitos.`);
        } else if (t.type === 'device' || t.type === 'user') {
          if (!isInt(t.id)) add(`El paso de llamada ${q} debe indicar a quién llamar.`);
        } else add(`El paso de llamada ${q} debe indicar a quién llamar.`);
        if (hasVal(c.timeoutSec) && !secOk(c.timeoutSec, 5, 120)) add(`El tiempo de espera de la llamada ${q} debe estar entre 5 y 120 segundos.`);
        validateOperableClient(n, q, add);
        break;
      }
      case 'input': {
        if (!INPUT_KINDS[c.kind]) add(`La entrada de datos ${q} debe ser de tipo texto, número, fecha o lista.`);
        if (c.kind === 'list') {
          const o = (c.options ?? []).map((x) => String(x ?? '').trim());
          if (o.length < 2 || o.length > 20 || o.some((x) => !x || x.length > 60)) add(`La lista ${q} debe tener entre 2 y 20 opciones de 1 a 60 caracteres.`);
          else if (new Set(o).size !== o.length) add(`La lista ${q} tiene opciones repetidas.`);
        }
        validateOperableClient(n, q, add);
        break;
      }
      case 'wait':
        validateWaitClient(n, q, add, byKey);
        break;
      case 'join':
        if (hasVal(c.mode) && c.mode !== 'all' && c.mode !== 'any') add(`El modo de la unión ${q} debe ser «todas» o «cualquiera».`);
        break;
      case 'auto_action':
        if (c.action === 'door') {
          if (!isInt(c.deviceId)) add(`La acción automática ${q} debe indicar la puerta (dispositivo).`);
          if (!DOOR_ACTIONS[c.doorAction]) add(`La acción automática ${q} tiene una acción de puerta inválida.`);
        } else if (c.action === 'output') {
          if (!isInt(c.deviceId)) add(`La acción automática ${q} debe indicar el dispositivo.`);
          if (!isInt(c.output) || Number(c.output) < 1 || Number(c.output) > 1024) add(`La acción automática ${q} tiene una salida inválida (1 a 1024).`);
          if (!OUTPUT_ACTIONS[c.outputAction]) add(`La acción automática ${q} tiene una acción de salida inválida.`);
        } else if (c.action === 'ptz_preset') {
          if (!isInt(c.cameraId)) add(`La acción automática ${q} debe indicar la cámara.`);
          if (!String(c.presetToken ?? '').trim()) add(`La acción automática ${q} debe indicar un preset.`);
        } else if (c.action === 'alarm') {
          if (!isInt(c.alarmId)) add(`La acción automática ${q} debe indicar la alarma.`);
        } else if (c.action === 'ack_alarm') {
          /* sin parámetros */
        } else if (c.action === 'set_description') {
          const t = String(c.text ?? '').trim();
          if (!t || t.length > 500) add(`La acción automática ${q} debe tener una descripción de 1 a 500 caracteres.`);
        } else if (c.action === 'ptz_home') {
          if (!isInt(c.cameraId)) add(`La acción automática ${q} debe indicar la cámara.`);
        } else if (c.action === 'close') {
          if (hasVal(c.delaySeconds) && !secOk(c.delaySeconds, 0, 86400)) add(`El cierre automático ${q} debe demorar entre 0 y 86400 segundos.`);
          if (String(c.outcome ?? '').trim().length > 80) add(`El resultado del cierre automático ${q} es demasiado largo (máximo 80 caracteres).`);
        } else if (typeof c.action === 'string' && /^[a-z][a-z_]{1,39}$/.test(c.action) && !(c.action in AUTO_KINDS)) {
          /* acción del catálogo (p. ej. add_sub_incident): sus parámetros los valida el servidor al guardar */
        } else add(`La acción automática ${q} tiene una acción inválida.`);
        break;
      case 'show_camera':
        if (!isInt(c.cameraId)) add(`El nodo de cámara ${q} debe indicar una cámara.`);
        if (c.mode === 'playback' && hasVal(c.offsetSeconds) && !secOk(c.offsetSeconds, -3600, 0)) add(`El desfase del nodo de cámara ${q} debe estar entre -3600 y 0 segundos.`);
        break;
      case 'subprotocol':
        if (!isInt(c.protocolId)) add(`El subprotocolo ${q} debe indicar un protocolo.`);
        break;
      case 'condition': {
        if (!COND_KINDS[c.by]) add(`La condición ${q} debe evaluar prioridad, horario, dispositivo o dato ingresado.`);
        const rules = c.rules ?? [];
        if (rules.length < 1 || rules.length > 8) add(`La condición ${q} debe tener entre 1 y 8 reglas.`);
        const seen = new Set();
        for (const r of rules) {
          const l = String(r.label ?? '').trim();
          if (!ID_RE.test(String(r.id ?? '')) || r.id === 'else') add(`La condición ${q} tiene una regla con identificador inválido.`);
          if (seen.has(r.id)) add(`La condición ${q} tiene reglas repetidas.`);
          seen.add(r.id);
          if (!l || l.length > 40) add(`Las reglas de la condición ${q} deben tener un texto de 1 a 40 caracteres.`);
          if (COND_KINDS[c.by]) validateCondBodyClient(c.by, r, `La regla «${l}» de ${q}`, byKey, add);
        }
        break;
      }
      default:
    }
  }
  // Conexiones
  const seenEdge = new Set();
  const good = [];
  for (const e of edges) {
    const f = byKey.get(e.from);
    const t = byKey.get(e.to);
    if (!f || !t) {
      err('Hay una conexión que apunta a un nodo inexistente.');
      continue;
    }
    const id = edgeId(e);
    if (e.from === e.to) err(`El nodo ${label(f)} no puede conectarse consigo mismo.`, e.from);
    else if (f.type === 'end') err(`El nodo de fin ${label(f)} no puede tener conexiones de salida.`, e.from);
    else if (isCloser(f)) err(`El cierre automático ${label(f)} no puede tener conexiones de salida.`, e.from);
    else if (f.type === 'note') err(`La nota ${label(f)} no puede tener conexiones.`, e.from);
    else if (t.type === 'note') err(`La nota ${label(t)} no puede tener conexiones.`, e.to);
    else if (t.type === 'start') err('El nodo de inicio no puede tener conexiones de entrada.', e.to);
    else if (!portsOf(f).includes(e.branch ?? null)) err(`El nodo ${label(f)} tiene una conexión con una salida inexistente.`, e.from);
    else if (seenEdge.has(id)) err('Hay conexiones repetidas.', e.from);
    else {
      seenEdge.add(id);
      good.push(e);
    }
  }
  const outs = new Map(nodes.map((n) => [n.key, []]));
  const ins = new Map(nodes.map((n) => [n.key, []]));
  for (const e of good) {
    outs.get(e.from).push(e);
    ins.get(e.to).push(e);
  }
  for (const n of nodes) {
    const o = outs.get(n.key);
    for (const p of portsOf(n)) {
      if (!o.some((e) => (e.branch ?? null) === p))
        err(p === null ? `El nodo ${label(n)} debe tener al menos una conexión de salida.` : `El nodo ${label(n)} no tiene ninguna conexión en la salida «${portLabel(n, p)}».`, n.key);
    }
    if (n.type === 'join' && ins.get(n.key).length < 2) err(`La unión ${label(n)} debe tener al menos 2 conexiones de entrada.`, n.key);
  }
  if (starts.length >= 1) {
    const reach = new Set([starts[0].key]);
    let stack = [starts[0].key];
    while (stack.length) {
      const k = stack.pop();
      for (const e of outs.get(k) ?? []) if (!reach.has(e.to)) (reach.add(e.to), stack.push(e.to));
    }
    for (const n of nodes) if (n.type !== 'note' && !reach.has(n.key)) err(`El nodo ${label(n)} no es alcanzable desde el inicio.`, n.key);
    const canEnd = new Set(nodes.filter((n) => n.type === 'end' || isCloser(n)).map((n) => n.key));
    stack = [...canEnd];
    while (stack.length) {
      const k = stack.pop();
      for (const e of ins.get(k) ?? []) if (!canEnd.has(e.from)) (canEnd.add(e.from), stack.push(e.from));
    }
    for (const n of nodes) if (n.type !== 'note' && reach.has(n.key) && !canEnd.has(n.key)) err(`Desde el nodo ${label(n)} no se puede llegar a ningún fin.`, n.key);
  }
  return problems;
}
