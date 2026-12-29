// Protocolos como diagrama de flujo: validación del grafo (v2: tipos de bloque con config y varias conexiones por puerto),
// conversión desde pasos lineales y linealización.
import { PROTOCOL_NEW_ACTIONS, validateProtocolAction, existsIn } from './actionDefs.js';

export const NODE_TYPES = [
  'start', 'end', 'action', 'question', 'input', 'wait', 'auto_action', 'priority', 'show_camera', 'condition', 'subprotocol', 'join', 'note', 'call',
];
/** Respuestas fijas del nodo «Llamar» (se comporta como una pregunta con estas dos salidas). */
export const CALL_ANSWERS = [{ id: 'answered', label: 'Contestada' }, { id: 'no_answer', label: 'No contestada' }];
export const MAX_NODES = 300;
export const MAX_EDGES = 800;
export const MAX_SUBPROTOCOL_DEPTH = 3;
const KEY_RE = /^[A-Za-z0-9_-]{1,40}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,20}$/;
const DEFAULT_TEXT = {
  start: 'Inicio', end: 'Fin', priority: 'Cambiar prioridad', wait: 'Espera', auto_action: 'Acción automática',
  show_camera: 'Mostrar cámara', condition: 'Condición', subprotocol: 'Subprotocolo', join: 'Unión',
};
const TEXT_REQUIRED = new Set(['action', 'question', 'input', 'note', 'call']);
const TYPE_LABEL = {
  start: 'inicio', end: 'fin', action: 'instrucción', question: 'pregunta', input: 'entrada de datos', wait: 'espera',
  auto_action: 'acción automática', priority: 'prioridad', show_camera: 'cámara', condition: 'condición', subprotocol: 'subprotocolo',
  join: 'unión', note: 'nota', call: 'llamada',
};
export const DOOR_ACTION_IDS = ['open', 'release', 'lock', 'normal'];
export const OUTPUT_ACTION_IDS = ['on', 'off', 'pulse'];
export const DEFAULT_ANSWERS = [{ id: 'yes', label: 'Sí' }, { id: 'no', label: 'No' }];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const MAX_SECONDS = 86400 * 7;
export const MAX_ANSWERS = 10;
export const MAX_LINKS = 10;
export const INPUT_OPS = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains'];
export const CONDITION_BY = ['priority', 'schedule', 'device', 'input'];
export const WAIT_MODES = ['duration', 'until_time', 'event', 'state', 'priority', 'procedure'];
export const AUTO_ACTIONS = ['door', 'output', 'ptz_preset', 'alarm', 'ack_alarm', 'set_description', 'ptz_home', 'close', ...PROTOCOL_NEW_ACTIONS];
/** Estados de incidente que acepta una espera por estado ('acknowledged' = alias de 'in_progress'); también las claves de estados personalizados. */
export const WAIT_STATES = ['acknowledged', 'in_progress', 'on_hold', 'resolved', 'closed'];
export const WAIT_SOURCES =['access', 'device', 'alarm', 'mqtt'];
/**
 * Tipos de evento por origen para las esperas de modo 'event' (filtro `eventTypes`; vacío/ausente = cualquiera):
 *  - access: lo que emite el control de acceso ('access:card'): 'granted' / 'denied' (tarjeta) y 'manual_open', 'manual_release',
 *    'manual_lock', 'manual_normal' (acciones manuales de puerta). Filtro de dispositivo = lector/puerta.
 *  - device: cambios de estado del dispositivo ('device:status'): 'online', 'offline', 'fault', 'alarm'.
 *  - alarm: eventos de alarma: 'activated' (se activó una alarma), 'acknowledged', 'closed'. Filtro de dispositivo = origen del evento;
 *    filtro adicional `alarmIds`.
 *  - mqtt: entradas de dispositivos ('mqtt:input', incluye puertas abierta/cerrada y sensores): el tipo es el estado tal como lo
 *    informa el dispositivo (texto libre ≤32, p.ej. 'active', 'inactive', 'open', 'closed'); filtro adicional `inputs` (n.º de entrada).
 */
export const EVENT_TYPES = {
  access: ['granted', 'denied', 'manual_open', 'manual_release', 'manual_lock', 'manual_normal'],
  device: ['online', 'offline', 'fault', 'alarm'],
  alarm: ['activated', 'acknowledged', 'closed'],
  mqtt: [],
};

const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const int = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN);

/** Convierte pasos lineales ({text, required}) en un diagrama Inicio -> pasos -> Fin. */
export function linearToGraph(steps) {
  const nodes = [{ key: 'start', type: 'start', text: 'Inicio', required: false, priority: null, x: 0, y: 0, config: {} }];
  steps.forEach((s, i) =>
    nodes.push({ key: `a${i + 1}`, type: 'action', text: s.text, required: !!s.required, priority: null, x: 0, y: (i + 1) * 120, config: {} })
  );
  nodes.push({ key: 'end', type: 'end', text: 'Fin', required: false, priority: null, x: 0, y: (steps.length + 1) * 120, config: {} });
  const edges = [];
  for (let i = 0; i < nodes.length - 1; i++) edges.push({ from: nodes[i].key, to: nodes[i + 1].key, branch: null });
  return { nodes, edges };
}

/** Pasos lineales (solo acciones) en orden de recorrido desde el inicio: compatibilidad con clientes antiguos. */
export function linearizeActions(nodes, edges) {
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const out = [];
  const seen = new Set();
  const start = nodes.find((n) => n.type === 'start');
  let cur = start?.key;
  const queue = cur ? [cur] : [];
  while (queue.length) {
    cur = queue.shift();
    if (seen.has(cur)) continue;
    seen.add(cur);
    const n = byKey.get(cur);
    if (n?.type === 'action') out.push({ key: n.key, text: n.text, required: !!n.required });
    const outs = edges.filter((e) => e.from === cur).sort((a, b) => (a.branch === 'yes' ? -1 : b.branch === 'yes' ? 1 : 0));
    for (const e of outs) queue.push(e.to);
  }
  return out;
}

/** Puertos de salida de un nodo (ids de branch). `null` = puerto único sin nombre. */
export function portsOf(node) {
  switch (node.type) {
    case 'end':
    case 'note':
      return [];
    case 'question':
      return (node.config?.answers ?? []).map((a) => a.id);
    case 'call':
      return CALL_ANSWERS.map((a) => a.id);
    case 'auto_action':
      return node.config?.action === 'close' ? [] : ['ok', 'error'];
    case 'condition':
      return [...(node.config?.rules ?? []).map((r) => r.id), 'else'];
    case 'wait':
      return node.config?.timeoutSeconds ? [null, 'timeout'] : [null];
    default:
      return [null];
  }
}

function validateEscalate(cfg, q) {
  if (cfg.escalate === undefined || cfg.escalate === null) return { value: undefined };
  const e = cfg.escalate;
  if (!isObj(e)) return { error: `El escalamiento del nodo ${q} es inválido.` };
  const minutes = int(e.minutes);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return { error: `El escalamiento del nodo ${q} debe tener entre 1 y 1440 minutos.` };
  if (e.do !== 'priority' && e.do !== 'notify') return { error: `El escalamiento del nodo ${q} debe subir la prioridad o notificar.` };
  const out = { minutes, do: e.do };
  if (e.do === 'priority') {
    const p = int(e.priority);
    if (!Number.isInteger(p) || p < 1 || p > 5) return { error: `El escalamiento del nodo ${q} debe indicar una prioridad de 1 a 5.` };
    out.priority = p;
  }
  return { value: out };
}

/**
 * Valida el cuerpo de una condición (la misma forma para las reglas de un nodo 'condition' y para answers[i].auto):
 *  priority {min,max} | schedule {days,from,to} | device {deviceIds} | input {key, op, value}.
 * `who` = frase para los mensajes. Devuelve { value: campos } o { error }.
 */
function validateCondBody(by, r, who, lookup) {
  if (by === 'priority') {
    const min = int(r?.min);
    const max = int(r?.max);
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max > 5 || min > max)
      return { error: `${who} debe tener un rango de prioridad de 1 a 5 (mínimo ≤ máximo).` };
    return { value: { min, max } };
  }
  if (by === 'schedule') {
    const days = Array.isArray(r?.days) ? [...new Set(r.days.map(int))] : null;
    if (!days || !days.length || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return { error: `${who} debe indicar días de la semana (0 a 6).` };
    if (!HHMM.test(String(r?.from)) || !HHMM.test(String(r?.to))) return { error: `${who} debe tener horas con formato HH:MM.` };
    return { value: { days: days.sort((a, b) => a - b), from: r.from, to: r.to } };
  }
  if (by === 'device') {
    const ids = Array.isArray(r?.deviceIds) ? [...new Set(r.deviceIds.map(int))] : null;
    if (!ids || !ids.length || ids.length > 200 || ids.some((d) => !Number.isInteger(d) || d < 1)) return { error: `${who} debe indicar al menos un dispositivo.` };
    if (lookup?.device && ids.some((d) => !lookup.device(d))) return { error: `${who} usa un dispositivo inexistente.` };
    return { value: { deviceIds: ids } };
  }
  if (by === 'input') {
    const key = String(r?.key ?? '');
    if (!KEY_RE.test(key)) return { error: `${who} debe indicar el nodo de entrada de datos a evaluar.` };
    if (!INPUT_OPS.includes(r?.op)) return { error: `${who} tiene una comparación inválida (${INPUT_OPS.join(', ')}).` };
    const v = r?.value;
    if (typeof v !== 'string' && typeof v !== 'number') return { error: `${who} debe indicar el valor a comparar.` };
    const value = String(v).trim();
    if (!value || value.length > 200) return { error: `${who} debe tener un valor a comparar de 1 a 200 caracteres.` };
    if (['gt', 'gte', 'lt', 'lte'].includes(r.op) && !Number.isFinite(Number(value))) return { error: `${who} debe comparar contra un número.` };
    return { value: { key, op: r.op, value } };
  }
  return { error: `${who} evalúa un criterio inválido.` };
}

function validateAnswers(raw, q, lookup) {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > MAX_ANSWERS) return { error: `La pregunta ${q} debe tener entre 2 y ${MAX_ANSWERS} respuestas.` };
  const seen = new Set();
  const answers = [];
  for (const a of raw) {
    const id = String(a?.id ?? '');
    if (!ID_RE.test(id)) return { error: `La pregunta ${q} tiene una respuesta con identificador inválido.` };
    if (seen.has(id)) return { error: `La pregunta ${q} tiene respuestas con identificador repetido.` };
    seen.add(id);
    const label = String(a?.label ?? '').trim();
    if (!label || label.length > 40) return { error: `Las respuestas de la pregunta ${q} deben tener un texto de 1 a 40 caracteres.` };
    const out = { id, label };
    if (a?.auto !== undefined && a?.auto !== null) {
      if (!isObj(a.auto) || !CONDITION_BY.includes(a.auto.by)) return { error: `La respuesta «${label}» de la pregunta ${q} tiene una validación automática inválida.` };
      const c = validateCondBody(a.auto.by, a.auto, `La validación automática de la respuesta «${label}» de la pregunta ${q}`, lookup);
      if (c.error) return c;
      out.auto = { by: a.auto.by, ...c.value };
    }
    answers.push(out);
  }
  return { value: answers };
}

function validateRules(by, raw, q, lookup) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 8) return { error: `La condición ${q} debe tener entre 1 y 8 reglas.` };
  const seen = new Set();
  const rules = [];
  for (const r of raw) {
    const id = String(r?.id ?? '');
    if (!ID_RE.test(id) || id === 'else') return { error: `La condición ${q} tiene una regla con identificador inválido.` };
    if (seen.has(id)) return { error: `La condición ${q} tiene reglas con identificador repetido.` };
    seen.add(id);
    const label = String(r?.label ?? '').trim();
    if (!label || label.length > 40) return { error: `Las reglas de la condición ${q} deben tener un texto de 1 a 40 caracteres.` };
    const c = validateCondBody(by, r, `La regla «${label}» de la condición ${q}`, lookup);
    if (c.error) return c;
    rules.push({ id, label, ...c.value });
  }
  return { value: rules };
}

const secondsOpt = (v, q, what) => {
  const n = int(v);
  if (!Number.isInteger(n) || n < 0 || n > MAX_SECONDS) return { error: `${what} del nodo ${q} debe estar entre 0 y ${MAX_SECONDS} segundos.` };
  return { value: n };
};

/**
 * Opciones comunes de los pasos operables (action, question, input): escalamiento, forceComment, skippable (+ skipAnswer en
 * preguntas), links, minSeconds, maxSeconds. Solo se devuelven las claves con valor.
 */
function validateOperable(cfg, q, { type, required, answers }) {
  const out = {};
  const esc = validateEscalate(cfg, q);
  if (esc.error) return esc;
  if (esc.value) out.escalate = esc.value;
  if (cfg.forceComment) out.forceComment = true;
  if (cfg.skippable) {
    if (required) return { error: `El paso obligatorio ${q} no puede ser omitible.` };
    out.skippable = true;
    if (type === 'question') {
      if (!answers.some((a) => a.id === cfg.skipAnswer)) return { error: `La pregunta omitible ${q} debe indicar la respuesta que se sigue al omitirla (skipAnswer).` };
      out.skipAnswer = cfg.skipAnswer;
    }
  }
  if (cfg.links !== undefined && cfg.links !== null) {
    if (!Array.isArray(cfg.links) || cfg.links.length > MAX_LINKS) return { error: `El nodo ${q} admite hasta ${MAX_LINKS} enlaces.` };
    const links = [];
    for (const l of cfg.links) {
      const label = String(l?.label ?? '').trim();
      const url = String(l?.url ?? '').trim();
      if (!label || label.length > 60) return { error: `Los enlaces del nodo ${q} deben tener un texto de 1 a 60 caracteres.` };
      let u = null;
      try {
        u = new URL(url);
      } catch {
        /* inválida */
      }
      if (!url || url.length > 500 || !u || (u.protocol !== 'http:' && u.protocol !== 'https:'))
        return { error: `El enlace «${label}» del nodo ${q} debe ser una dirección http o https de hasta 500 caracteres.` };
      links.push({ label, url });
    }
    if (links.length) out.links = links;
  }
  let min;
  let max;
  if (cfg.minSeconds !== undefined && cfg.minSeconds !== null) {
    const r = secondsOpt(cfg.minSeconds, q, 'El tiempo mínimo');
    if (r.error) return r;
    min = r.value;
  }
  if (cfg.maxSeconds !== undefined && cfg.maxSeconds !== null) {
    const r = secondsOpt(cfg.maxSeconds, q, 'El tiempo máximo');
    if (r.error) return r;
    max = r.value;
  }
  if (min !== undefined && max !== undefined && min > max) return { error: `El tiempo mínimo del nodo ${q} no puede superar al máximo.` };
  if (min) out.minSeconds = min;
  if (max) out.maxSeconds = max;
  return { value: out };
}

function validateWait(cfg, q, lookup) {
  const mode = cfg.mode === undefined || cfg.mode === null || cfg.mode === '' ? 'duration' : cfg.mode;
  if (!WAIT_MODES.includes(mode)) return { error: `El modo de la espera ${q} es inválido.` };
  const out = {};
  if (mode !== 'duration') out.mode = mode;
  const skip = cfg.skippable !== undefined ? { skippable: !!cfg.skippable } : {};
  if (mode === 'duration') {
    const seconds = int(cfg.seconds);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86400) return { error: `La espera ${q} debe durar entre 1 y 86400 segundos.` };
    return { value: { seconds, ...skip } };
  }
  if (mode === 'until_time') {
    if (!HHMM.test(String(cfg.time))) return { error: `La espera ${q} debe indicar la hora con formato HH:MM.` };
    return { value: { mode, time: cfg.time, ...skip } };
  }
  let timeout;
  if (cfg.timeoutSeconds !== undefined && cfg.timeoutSeconds !== null && cfg.timeoutSeconds !== '') {
    const t = int(cfg.timeoutSeconds);
    if (!Number.isInteger(t) || t < 1 || t > MAX_SECONDS) return { error: `El tiempo de espera máximo de ${q} debe estar entre 1 y ${MAX_SECONDS} segundos.` };
    timeout = t;
  }
  if (mode === 'event') {
    if (!WAIT_SOURCES.includes(cfg.source)) return { error: `La espera ${q} debe esperar eventos de acceso, dispositivo, alarma o MQTT.` };
    out.source = cfg.source;
    if (cfg.deviceIds !== undefined && cfg.deviceIds !== null) {
      const ids = Array.isArray(cfg.deviceIds) ? [...new Set(cfg.deviceIds.map(int))] : null;
      if (!ids || ids.length > 200 || ids.some((d) => !Number.isInteger(d) || d < 1)) return { error: `Los dispositivos de la espera ${q} son inválidos.` };
      if (lookup?.device && ids.some((d) => !lookup.device(d))) return { error: `La espera ${q} usa un dispositivo inexistente.` };
      if (ids.length) out.deviceIds = ids;
    }
    if (cfg.eventTypes !== undefined && cfg.eventTypes !== null) {
      const t = Array.isArray(cfg.eventTypes) ? [...new Set(cfg.eventTypes.map((x) => String(x ?? '').trim()))] : null;
      if (!t || t.length > 20 || t.some((x) => !x || x.length > 32)) return { error: `Los tipos de evento de la espera ${q} son inválidos.` };
      const known = EVENT_TYPES[cfg.source];
      if (known.length && t.some((x) => !known.includes(x))) return { error: `La espera ${q} tiene un tipo de evento inválido para «${cfg.source}» (${known.join(', ')}).` };
      if (t.length) out.eventTypes = t;
    }
    if (cfg.source === 'alarm' && cfg.alarmIds !== undefined && cfg.alarmIds !== null) {
      const ids = Array.isArray(cfg.alarmIds) ? [...new Set(cfg.alarmIds.map(int))] : null;
      if (!ids || ids.length > 100 || ids.some((d) => !Number.isInteger(d) || d < 1)) return { error: `Las alarmas de la espera ${q} son inválidas.` };
      if (lookup?.alarm && ids.some((d) => !lookup.alarm(d))) return { error: `La espera ${q} usa una alarma inexistente.` };
      if (ids.length) out.alarmIds = ids;
    }
    if (cfg.source === 'mqtt' && cfg.inputs !== undefined && cfg.inputs !== null) {
      const ids = Array.isArray(cfg.inputs) ? [...new Set(cfg.inputs.map(int))] : null;
      if (!ids || ids.length > 100 || ids.some((d) => !Number.isInteger(d) || d < 0)) return { error: `Las entradas de la espera ${q} son inválidas.` };
      if (ids.length) out.inputs = ids;
    }
  } else if (mode === 'state') {
    if (!WAIT_STATES.includes(cfg.state) && !(typeof cfg.state === 'string' && /^[a-z][a-z0-9_]{1,31}$/.test(cfg.state) && lookup?.state?.(cfg.state)))
      return { error: `La espera ${q} debe esperar el estado reconocida o cerrada (o en curso, en espera, resuelta o un estado personalizado existente).` };
    out.state = cfg.state;
  } else if (mode === 'priority') {
    const p = int(cfg.priority);
    if (!['gte', 'lte', 'eq'].includes(cfg.op) || !Number.isInteger(p) || p < 1 || p > 5) return { error: `La espera ${q} debe indicar una comparación (gte, lte, eq) y una prioridad de 1 a 5.` };
    Object.assign(out, { op: cfg.op, priority: p });
  } else if (mode === 'procedure') {
    const key = String(cfg.key ?? '');
    const ans = Array.isArray(cfg.answers) ? [...new Set(cfg.answers.map((a) => String(a ?? '')))] : null;
    if (!KEY_RE.test(key) || !ans || !ans.length || ans.length > MAX_ANSWERS || ans.some((a) => !ID_RE.test(a)))
      return { error: `La espera ${q} debe indicar la pregunta y las respuestas que espera.` };
    Object.assign(out, { key, answers: ans });
  }
  if (timeout) out.timeoutSeconds = timeout;
  return { value: { ...out, ...skip } };
}

/** Profundidad de anidamiento de subprotocolos de un protocolo guardado (sin subprotocolos = 1). Tolera ciclos. */
function depthOf(pid, lookup, stack = []) {
  if (stack.includes(pid) || stack.length > 6) return 99;
  const subs = lookup.subprotocolIds(pid);
  let d = 1;
  for (const s of subs) d = Math.max(d, 1 + depthOf(s, lookup, [...stack, pid]));
  return d;
}

/** ¿Desde `from` se llega (por subprotocolos guardados) a `target`? */
function reaches(from, target, lookup, seen = new Set()) {
  if (from === target) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  return lookup.subprotocolIds(from).some((s) => reaches(s, target, lookup, seen));
}

/** Valida y normaliza la config de un nodo (tipo ya normalizado). Devuelve { value } o { error }. */
function validateConfig(type, raw, text, opts, required = false) {
  const q = `«${text}»`;
  const lookup = opts.lookup;
  const cfg = isObj(raw) ? raw : {};
  if (raw !== undefined && raw !== null && !isObj(raw)) return { error: `La configuración del nodo ${q} es inválida.` };
  switch (type) {
    case 'end': {
      const out = {};
      if (cfg.outcome !== undefined && cfg.outcome !== null && cfg.outcome !== '') {
        const o = String(cfg.outcome).trim();
        if (o.length > 80) return { error: `El resultado del fin ${q} es demasiado largo (máximo 80 caracteres).` };
        if (o) out.outcome = o;
      }
      if (cfg.closeAlarm !== undefined) out.closeAlarm = !!cfg.closeAlarm;
      return { value: out };
    }
    case 'question': {
      const a = validateAnswers(cfg.answers, q, lookup);
      if (a.error) return a;
      const op = validateOperable(cfg, q, { type: 'question', required: false, answers: a.value });
      if (op.error) return op;
      return { value: { answers: a.value, ...op.value } };
    }
    case 'call': {
      // Llamar: { target: {type:'device'|'user'|'extension', id|number}, timeoutSec }; salidas fijas answered / no_answer.
      const t = cfg.target;
      if (!isObj(t)) return { error: `El bloque de llamada ${q} debe indicar a quién llamar.` };
      let target;
      if (t.type === 'device' || t.type === 'user') {
        const id = int(t.id);
        if (!Number.isInteger(id) || id < 1) return { error: `El bloque de llamada ${q} tiene un destino inválido.` };
        if (lookup && !(t.type === 'device' ? existsIn.intercom(id) : existsIn.user(id)))
          return { error: `El bloque de llamada ${q} llama a ${t.type === 'device' ? 'un intercomunicador' : 'un usuario'} inexistente.` };
        target = { type: t.type, id };
      } else if (t.type === 'extension') {
        const number = String(t.number ?? '').trim();
        if (!/^\d{2,8}$/.test(number)) return { error: `El bloque de llamada ${q} debe indicar una extensión de 2 a 8 dígitos.` };
        target = { type: 'extension', number };
      } else return { error: `El bloque de llamada ${q} debe llamar a un intercomunicador, un usuario o una extensión.` };
      let timeoutSec = 30;
      if (cfg.timeoutSec !== undefined && cfg.timeoutSec !== null && cfg.timeoutSec !== '') {
        timeoutSec = int(cfg.timeoutSec);
        if (!Number.isInteger(timeoutSec) || timeoutSec < 5 || timeoutSec > 120) return { error: `El tiempo de espera del bloque de llamada ${q} debe estar entre 5 y 120 segundos.` };
      }
      const op = validateOperable(cfg, q, { type: 'question', required: false, answers: CALL_ANSWERS });
      if (op.error) return op;
      return { value: { target, timeoutSec, answers: CALL_ANSWERS, ...op.value } };
    }
    case 'action': {
      const op = validateOperable(cfg, q, { type: 'action', required });
      if (op.error) return op;
      return { value: op.value };
    }
    case 'input': {
      const kind = cfg.kind;
      if (!['text', 'number', 'date', 'list'].includes(kind)) return { error: `La entrada de datos ${q} debe ser de tipo texto, número, fecha o lista.` };
      const out = { kind };
      if (kind === 'list') {
        const opt = Array.isArray(cfg.options) ? cfg.options.map((o) => String(o ?? '').trim()) : null;
        if (!opt || opt.length < 2 || opt.length > 20 || opt.some((o) => !o || o.length > 60))
          return { error: `La lista ${q} debe tener entre 2 y 20 opciones de 1 a 60 caracteres.` };
        if (new Set(opt).size !== opt.length) return { error: `La lista ${q} tiene opciones repetidas.` };
        out.options = opt;
      }
      const op = validateOperable(cfg, q, { type: 'input', required });
      if (op.error) return op;
      return { value: { ...out, ...op.value } };
    }
    case 'wait':
      return validateWait(cfg, q, lookup);
    case 'join': {
      if (cfg.mode !== undefined && cfg.mode !== null && cfg.mode !== 'all' && cfg.mode !== 'any') return { error: `El modo de la unión ${q} debe ser «all» o «any».` };
      return { value: cfg.mode === 'any' ? { mode: 'any' } : {} };
    }
    case 'auto_action': {
      const a = cfg.action;
      if (a === 'door') {
        const deviceId = int(cfg.deviceId);
        if (!DOOR_ACTION_IDS.includes(cfg.doorAction)) return { error: `La acción automática ${q} tiene una acción de puerta inválida.` };
        if (!Number.isInteger(deviceId) || (lookup?.device && !lookup.device(deviceId))) return { error: `La acción automática ${q} usa un dispositivo inexistente.` };
        return { value: { action: 'door', deviceId, doorAction: cfg.doorAction } };
      }
      if (a === 'output') {
        const deviceId = int(cfg.deviceId);
        const output = int(cfg.output);
        if (!Number.isInteger(output) || output < 1 || output > 1024) return { error: `La acción automática ${q} tiene una salida inválida.` };
        if (!OUTPUT_ACTION_IDS.includes(cfg.outputAction)) return { error: `La acción automática ${q} tiene una acción de salida inválida (on, off o pulse).` };
        if (!Number.isInteger(deviceId) || (lookup?.device && !lookup.device(deviceId))) return { error: `La acción automática ${q} usa un dispositivo inexistente.` };
        return { value: { action: 'output', deviceId, output, outputAction: cfg.outputAction } };
      }
      if (a === 'ptz_preset') {
        const cameraId = int(cfg.cameraId);
        const presetToken = String(cfg.presetToken ?? '').trim();
        if (!presetToken || presetToken.length > 100) return { error: `La acción automática ${q} debe indicar un preset.` };
        if (!Number.isInteger(cameraId) || (lookup?.camera && !lookup.camera(cameraId))) return { error: `La acción automática ${q} usa una cámara inexistente.` };
        return { value: { action: 'ptz_preset', cameraId, presetToken } };
      }
      if (a === 'alarm') {
        const alarmId = int(cfg.alarmId);
        if (!Number.isInteger(alarmId) || (lookup?.alarm && !lookup.alarm(alarmId))) return { error: `La acción automática ${q} usa una alarma inexistente.` };
        return { value: { action: 'alarm', alarmId } };
      }
      if (a === 'ack_alarm') return { value: { action: 'ack_alarm' } };
      if (a === 'set_description') {
        const t = String(cfg.text ?? '').trim();
        if (!t || t.length > 500) return { error: `La acción automática ${q} debe tener una descripción de 1 a 500 caracteres.` };
        return { value: { action: 'set_description', text: t } };
      }
      if (a === 'ptz_home') {
        const cameraId = int(cfg.cameraId);
        if (!Number.isInteger(cameraId) || (lookup?.camera && !lookup.camera(cameraId))) return { error: `La acción automática ${q} usa una cámara inexistente.` };
        return { value: { action: 'ptz_home', cameraId } };
      }
      if (a === 'close') {
        const delaySeconds = cfg.delaySeconds === undefined || cfg.delaySeconds === null || cfg.delaySeconds === '' ? 0 : int(cfg.delaySeconds);
        if (!Number.isInteger(delaySeconds) || delaySeconds < 0 || delaySeconds > 86400) return { error: `El cierre automático ${q} debe demorar entre 0 y 86400 segundos.` };
        const out = { action: 'close', delaySeconds };
        if (cfg.outcome !== undefined && cfg.outcome !== null && cfg.outcome !== '') {
          const o = String(cfg.outcome).trim();
          if (o.length > 80) return { error: `El resultado del cierre automático ${q} es demasiado largo (máximo 80 caracteres).` };
          if (o) out.outcome = o;
        }
        return { value: out };
      }
      // Acciones del catálogo común (estado, prioridad, reenviar, transferir, recordatorio, resolver/cerrar, exportar, subincidente, cámara, sonido).
      if (PROTOCOL_NEW_ACTIONS.includes(a)) {
        const r = validateProtocolAction(cfg);
        return r.error ? { error: `La acción automática ${q}: ${r.error}` } : r;
      }
      return { error: `La acción automática ${q} debe ser de puerta, salida, preset PTZ, alarma, reconocer alarma, descripción, PTZ inicio o cierre, o una acción de incidente (estado, prioridad, reenviar, transferir, recordatorio, resolver o cerrar, exportar, subincidente, cámara, sonido).` };
    }
    case 'show_camera': {
      const cameraId = int(cfg.cameraId);
      if (!Number.isInteger(cameraId) || (lookup?.camera && !lookup.camera(cameraId))) return { error: `El nodo de cámara ${q} usa una cámara inexistente.` };
      const mode = cfg.mode === undefined || cfg.mode === null || cfg.mode === '' ? 'live' : cfg.mode;
      if (mode !== 'live' && mode !== 'playback') return { error: `El modo del nodo de cámara ${q} debe ser en vivo o reproducción.` };
      if (mode === 'live') return { value: { cameraId } };
      const off = cfg.offsetSeconds === undefined || cfg.offsetSeconds === null || cfg.offsetSeconds === '' ? 0 : int(cfg.offsetSeconds);
      if (!Number.isInteger(off) || off < -3600 || off > 0) return { error: `El desfase del nodo de cámara ${q} debe estar entre -3600 y 0 segundos.` };
      return { value: { cameraId, mode: 'playback', offsetSeconds: off } };
    }
    case 'condition': {
      if (!CONDITION_BY.includes(cfg.by)) return { error: `La condición ${q} debe evaluar prioridad, horario, dispositivo o dato ingresado.` };
      const rules = validateRules(cfg.by, cfg.rules, q, lookup);
      if (rules.error) return rules;
      return { value: { by: cfg.by, rules: rules.value } };
    }
    case 'subprotocol': {
      const protocolId = int(cfg.protocolId);
      if (!Number.isInteger(protocolId) || (lookup?.protocol && !lookup.protocol(protocolId))) return { error: `El subprotocolo ${q} usa un protocolo inexistente.` };
      if (opts.ownId != null && protocolId === Number(opts.ownId)) return { error: `El subprotocolo ${q} no puede ser el propio protocolo.` };
      if (lookup?.subprotocolIds) {
        if (opts.ownId != null && reaches(protocolId, Number(opts.ownId), lookup)) return { error: `El subprotocolo ${q} crea un ciclo entre protocolos.` };
        if (depthOf(protocolId, lookup) > MAX_SUBPROTOCOL_DEPTH) return { error: `El subprotocolo ${q} supera la profundidad máxima (${MAX_SUBPROTOCOL_DEPTH} niveles).` };
      }
      return { value: { protocolId } };
    }
    default:
      return { value: {} }; // start, priority, join, note
  }
}

/**
 * Valida y normaliza {nodes, edges}. Devuelve { value: {nodes, edges} } o { error } (mensaje en español).
 * `opts.lookup` (opcional) permite verificar existencia: { device(id), camera(id), alarm(id), protocol(id), subprotocolIds(protocolId) }.
 * `opts.ownId`: id del protocolo que se guarda (para rechazar subprotocolos propios y ciclos).
 */
export function validateGraph(rawNodes, rawEdges, opts = {}) {
  if (!Array.isArray(rawNodes) || !Array.isArray(rawEdges)) return { error: 'El diagrama es inválido.' };
  if (rawNodes.length > MAX_NODES) return { error: `El diagrama tiene demasiados nodos (máximo ${MAX_NODES}).` };
  if (rawEdges.length > MAX_EDGES) return { error: `El diagrama tiene demasiadas conexiones (máximo ${MAX_EDGES}).` };

  const nodes = [];
  const byKey = new Map();
  for (const r of rawNodes) {
    const key = String(r?.key ?? '');
    if (!KEY_RE.test(key)) return { error: 'Hay un nodo con identificador inválido.' };
    if (byKey.has(key)) return { error: 'Hay nodos con identificador repetido.' };
    let type = String(r?.type ?? '');
    const legacyDecision = type === 'decision';
    if (legacyDecision) type = 'question';
    if (!NODE_TYPES.includes(type)) return { error: 'Hay un nodo con tipo inválido.' };
    let text = String(r?.text ?? '').trim();
    if (text.length > 500) return { error: 'El texto de un nodo es demasiado largo (máximo 500 caracteres).' };
    if (!text) {
      if (TEXT_REQUIRED.has(type)) return { error: `Todos los nodos de ${TYPE_LABEL[legacyDecision ? 'question' : type]} deben tener texto.` };
      text = DEFAULT_TEXT[type];
    }
    let priority = null;
    if (type === 'priority') {
      priority = Number(r?.priority);
      if (!Number.isInteger(priority) || priority < 1 || priority > 5) return { error: `El nodo de prioridad «${text}» debe tener una prioridad de 1 a 5.` };
    }
    const isReq = (type === 'action' || type === 'input') && !!r?.required;
    const c = validateConfig(type, legacyDecision ? { answers: DEFAULT_ANSWERS } : r?.config, text, opts, isReq);
    if (c.error) return { error: c.error };
    const n = { key, type, text, required: isReq, priority, x: num(r?.x) ?? 0, y: num(r?.y) ?? 0, config: c.value };
    nodes.push(n);
    byKey.set(key, n);
  }

  const label = (k) => {
    const n = byKey.get(k);
    return n ? `«${n.text}»` : `«${k}»`;
  };

  // Referencias entre nodos: condiciones/validaciones por dato ingresado y esperas por procedimiento.
  const needInput = (key, who) => (byKey.get(key)?.type === 'input' ? null : `${who} evalúa un nodo de entrada de datos inexistente («${key}»).`);
  for (const n of nodes) {
    if (n.type === 'question') {
      for (const a of n.config.answers) {
        if (a.auto?.by === 'input') {
          const e = needInput(a.auto.key, `La validación automática de la respuesta «${a.label}» de la pregunta ${label(n.key)}`);
          if (e) return { error: e };
        }
      }
    } else if (n.type === 'condition' && n.config.by === 'input') {
      for (const r of n.config.rules) {
        const e = needInput(r.key, `La regla «${r.label}» de la condición ${label(n.key)}`);
        if (e) return { error: e };
      }
    } else if (n.type === 'wait' && n.config.mode === 'procedure') {
      const t = byKey.get(n.config.key);
      if (t?.type !== 'question') return { error: `La espera ${label(n.key)} debe esperar una pregunta existente.` };
      if (n.config.key === n.key || n.config.answers.some((a) => !t.config.answers.some((x) => x.id === a)))
        return { error: `La espera ${label(n.key)} espera una respuesta que la pregunta ${label(t.key)} no tiene.` };
    }
  }

  const starts = nodes.filter((n) => n.type === 'start');
  if (starts.length !== 1) return { error: starts.length === 0 ? 'El diagrama debe tener un nodo de inicio.' : 'El diagrama debe tener un único nodo de inicio.' };
  const ends = nodes.filter((n) => n.type === 'end');
  // Un cierre automático (auto_action close) es un fin diferido: sin salidas.
  const closers = nodes.filter((n) => n.type === 'auto_action' && n.config.action === 'close');
  if (ends.length < 1 && !closers.length) return { error: 'El diagrama debe tener al menos un nodo de fin.' };

  const edges = [];
  const seenEdge = new Set();
  for (const r of rawEdges) {
    const from = String(r?.from ?? '');
    const to = String(r?.to ?? '');
    if (!byKey.has(from) || !byKey.has(to)) return { error: 'Hay una conexión que apunta a un nodo inexistente.' };
    if (from === to) return { error: `El nodo ${label(from)} no puede conectarse consigo mismo.` };
    const f = byKey.get(from);
    const t = byKey.get(to);
    if (f.type === 'end') return { error: `El nodo de fin ${label(from)} no puede tener conexiones de salida.` };
    if (f.type === 'note') return { error: `La nota ${label(from)} no puede tener conexiones.` };
    if (t.type === 'note') return { error: `La nota ${label(to)} no puede tener conexiones.` };
    if (t.type === 'start') return { error: 'El nodo de inicio no puede tener conexiones de entrada.' };
    if (f.type === 'auto_action' && f.config.action === 'close') return { error: `El cierre automático ${label(from)} no puede tener conexiones de salida.` };
    const ports = portsOf(f);
    let branch = r?.branch === undefined || r?.branch === '' ? null : r.branch;
    if (ports[0] === null) {
      if (branch !== null && !ports.includes(branch)) return { error: `El nodo ${label(from)} tiene una conexión con salida inválida.` };
      if (branch === null && !ports.includes(null)) return { error: `El nodo ${label(from)} tiene una conexión con salida inválida.` };
    } else if (typeof branch !== 'string' || !ports.includes(branch)) {
      return { error: `El nodo ${label(from)} tiene una conexión con una salida inexistente.` };
    }
    const id = `${from}|${branch ?? ''}|${to}`;
    if (seenEdge.has(id)) return { error: 'Hay conexiones repetidas.' };
    seenEdge.add(id);
    edges.push({ from, to, branch });
  }

  const outs = new Map(nodes.map((n) => [n.key, []]));
  const ins = new Map(nodes.map((n) => [n.key, []]));
  for (const e of edges) {
    outs.get(e.from).push(e);
    ins.get(e.to).push(e);
  }
  const portLabel = (n, p) => {
    if (p === null) return null;
    if (n.type === 'question' || n.type === 'call') return n.config.answers.find((a) => a.id === p)?.label ?? p;
    if (n.type === 'condition') return p === 'else' ? 'Otro caso' : (n.config.rules.find((r) => r.id === p)?.label ?? p);
    return p === 'ok' ? 'Correcto' : p === 'error' ? 'Error' : p === 'timeout' ? 'Tiempo agotado' : p;
  };
  for (const n of nodes) {
    const o = outs.get(n.key);
    for (const p of portsOf(n)) {
      if (!o.some((e) => e.branch === p))
        return {
          error:
            p === null
              ? `El nodo ${label(n.key)} debe tener al menos una conexión de salida.`
              : `El nodo ${label(n.key)} no tiene ninguna conexión en la salida «${portLabel(n, p)}».`,
        };
    }
    if (n.type === 'join' && ins.get(n.key).length < 2) return { error: `La unión ${label(n.key)} debe tener al menos 2 conexiones de entrada.` };
  }

  // Los nodos (salvo notas) deben ser alcanzables desde el inicio.
  const reach = new Set([starts[0].key]);
  let stack = [starts[0].key];
  while (stack.length) {
    const k = stack.pop();
    for (const e of outs.get(k)) if (!reach.has(e.to)) (reach.add(e.to), stack.push(e.to));
  }
  const unreachable = nodes.find((n) => n.type !== 'note' && !reach.has(n.key));
  if (unreachable) return { error: `El nodo ${label(unreachable.key)} no es alcanzable desde el inicio.` };

  // Todos los nodos deben poder llegar a algún fin (los ciclos están permitidos, pero deben tener salida).
  const canEnd = new Set([...ends, ...closers].map((n) => n.key));
  stack = [...canEnd];
  while (stack.length) {
    const k = stack.pop();
    for (const e of ins.get(k)) if (!canEnd.has(e.from)) (canEnd.add(e.from), stack.push(e.from));
  }
  const stuck = nodes.find((n) => n.type !== 'note' && !canEnd.has(n.key));
  if (stuck) return { error: `Desde el nodo ${label(stuck.key)} no se puede llegar a ningún fin.` };

  return { value: { nodes, edges } };
}
