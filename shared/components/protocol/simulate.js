// Simulador local del diagrama (no llama a la API): replica el motor de tokens del servidor
// (ramas paralelas, uniones todas/cualquiera, condiciones, esperas por condición, auto-respuestas, omitir y cierre automático)
// con "volver" por instantáneas. Las acciones automáticas y las condiciones se eligen a mano.
import { CALL_ANSWERS, PRIORITY_NAMES, WAIT_MODES, WAIT_SOURCES, EVENT_TYPE_NAMES, isCloser, waitHasTimeout } from './model.js';

const WAITS = new Set(['action', 'question', 'input', 'call', 'wait', 'auto_action', 'condition']);
const MAX_AUTO = 200;
const clone = (s) => JSON.parse(JSON.stringify(s));

const idx = (flow) => new Map(flow.nodes.map((n) => [n.key, n]));

/** Valores de ejemplo para las variables del texto de los pasos. */
export const SIM_SAMPLE = {
  alarma: 'Alarma de ejemplo', evento: 'Evento de ejemplo', detalle: 'Detalle de ejemplo', dispositivo: 'Puerta principal', grupo: 'Grupo de ejemplo', mapa: 'Planta baja',
  operador: 'operador', incidencia: '#0',
};

/** Reemplaza {variables} por valores de ejemplo; {input:KEY} usa el dato ingresado en la simulación. */
export function renderSim(text, st) {
  if (typeof text !== 'string' || !text.includes('{')) return text;
  const prio = st?.env?.priority ?? 3;
  const now = new Date();
  const vars = {
    ...SIM_SAMPLE,
    prioridad: PRIORITY_NAMES[prio] ?? String(prio),
    prioridad_num: String(prio),
    fecha: now.toLocaleDateString('es-CL'),
    hora: now.toLocaleTimeString('es-CL', { hourCycle: 'h23' }),
  };
  return text.replace(/\{(input:[A-Za-z0-9_-]+|[a-z_]+)\}/g, (m, name) => {
    if (name.startsWith('input:')) {
      const v = st?.values?.[name.slice(6)];
      return v == null || v === '' ? '(sin dato)' : String(v);
    }
    return vars[name] ?? m;
  });
}

/** Paso con los textos ya renderizados (misma forma que los pasos del servidor) para mostrarlo en StepCard. */
export function simStep(node, st, tok) {
  const c = node.config ?? {};
  const r = (s) => renderSim(s, st);
  return {
    ...node,
    textRendered: r(node.text),
    answersRendered: node.type === 'question' ? (c.answers ?? []).map((a) => ({ id: a.id, label: r(a.label) })) : node.type === 'call' ? CALL_ANSWERS() : null,
    linksRendered: Array.isArray(c.links) ? c.links.map((l) => ({ label: r(l.label), url: l.url })) : null,
    minMet: !c.minSeconds || !!tok?.minMet,
    deviceAutos: tok?.deviceAutos ?? [],
  };
}

/** Estado inicial: el token entra por el nodo de inicio y avanza hasta el primer paso interactivo. `env`: { priority } de la alarma simulada. */
export function simStart(flow, env = {}) {
  const st = {
    tokens: [], parked: {}, queue: [], visited: [], pathEdges: [], log: [], done: false, outcome: null, closeAlarm: false, autos: 0, seq: 1, stack: [], error: null,
    values: {}, answers: {}, joinDone: {}, description: null, env: { priority: 3, ...env },
  };
  const start = flow.nodes.find((n) => n.type === 'start');
  if (!start) return { ...st, done: true, error: 'El diagrama no tiene inicio.' };
  st.queue.push({ key: start.key, from: null, port: null, snap: null });
  drain(flow, st);
  return st;
}

function pushLog(st, entry) {
  st.log.push({ id: st.seq++, at: new Date().toISOString(), by: 'simulador', note: '', value: null, ...entry });
}
function mark(st, key) {
  if (!st.visited.includes(key)) st.visited.push(key);
}
function addPath(st, from, to, branch) {
  if (!st.pathEdges.some((p) => p.from === from && p.to === to && (p.branch ?? null) === (branch ?? null))) st.pathEdges.push({ from, to, branch: branch ?? null });
}
function emit(flow, st, key, port) {
  for (const e of flow.edges) {
    if (e.from === key && (e.branch ?? null) === (port ?? null)) {
      st.queue.push({ key: e.to, from: key, port: port ?? null, snap: st.curSnap ?? null });
      addPath(st, e.from, e.to, e.branch);
    }
  }
}

function leave(flow, st, key, port) {
  st.tokens = st.tokens.filter((t) => t.key !== key);
  emit(flow, st, key, port ?? null);
}

function fireJoin(flow, st, key) {
  const n = idx(flow).get(key);
  const rows = st.parked[key] ?? [];
  if (!rows.length) return;
  delete st.parked[key];
  mark(st, key);
  pushLog(st, { key, type: 'join', text: n.text, result: 'done', note: `${rows.length} rama(s)`, by: 'protocolo' });
  emit(flow, st, key, null);
}

// --- Evaluación de condiciones (misma semántica que el servidor) ---
function inSchedule(r, date) {
  const [fh, fm] = String(r.from).split(':').map(Number);
  const [th, tm] = String(r.to).split(':').map(Number);
  const from = fh * 60 + fm;
  const to = th * 60 + tm;
  const t = date.getHours() * 60 + date.getMinutes();
  const day = date.getDay();
  if (from <= to) return (r.days ?? []).includes(day) && t >= from && t <= to;
  return (t >= from && (r.days ?? []).includes(day)) || (t <= to && (r.days ?? []).includes((day + 6) % 7));
}
export function compareInput(actual, op, expected) {
  const a = actual == null ? '' : String(actual).trim();
  const e = String(expected ?? '').trim();
  const bothNum = a !== '' && e !== '' && Number.isFinite(Number(a)) && Number.isFinite(Number(e));
  if (['gt', 'gte', 'lt', 'lte'].includes(op)) {
    if (!bothNum) return false;
    const x = Number(a);
    const y = Number(e);
    return op === 'gt' ? x > y : op === 'gte' ? x >= y : op === 'lt' ? x < y : x <= y;
  }
  const same = bothNum ? Number(a) === Number(e) : a.toLowerCase() === e.toLowerCase();
  if (op === 'eq') return same;
  if (op === 'ne') return !same;
  return a.toLowerCase().includes(e.toLowerCase());
}
/** true/false, o null si no se puede evaluar en el simulador (dispositivo de origen: se elige a mano). */
function matchAuto(a, st) {
  if (a.by === 'priority') return st.env.priority >= a.min && st.env.priority <= a.max;
  if (a.by === 'schedule') return inSchedule(a, new Date());
  if (a.by === 'input') {
    const v = st.values[a.key];
    return v != null && v !== '' && compareInput(v, a.op, a.value);
  }
  return null;
}

function reachableFrom(flow, key) {
  const seen = new Set();
  const stack = [key];
  while (stack.length) {
    const k = stack.pop();
    for (const e of flow.edges) if (e.from === k && !seen.has(e.to)) (seen.add(e.to), stack.push(e.to));
  }
  return seen;
}

function closeNow(st, n, note) {
  pushLog(st, { key: n.key, type: 'auto_action', text: n.text, result: 'ok', note, by: 'protocolo' });
  st.closeAlarm = true;
  st.outcome = n.config?.outcome ? renderSim(n.config.outcome, st) : st.outcome;
  st.done = true;
  st.tokens = [];
  st.queue = [];
}

function arrive(flow, st, a) {
  const n = idx(flow).get(a.key);
  if (!n || n.type === 'note') return;
  const cfg = n.config ?? {};
  const delayedClose = isCloser(n) && Number(cfg.delaySeconds) > 0;
  const waits = WAITS.has(n.type) && !(isCloser(n) && !delayedClose);
  if (waits && st.tokens.some((t) => t.key === a.key)) return; // las ramas se funden
  if (!waits && n.type !== 'end' && ++st.autos > MAX_AUTO) {
    st.error = 'El protocolo entró en un bucle automático y se detuvo.';
    st.done = true;
    st.queue = [];
    return;
  }
  mark(st, a.key);
  if (waits) {
    const tok = { key: a.key, snap: a.snap, since: st.seq, minMet: !cfg.minSeconds };
    if (n.type === 'question') {
      // Validación automática: la primera respuesta cuya condición se cumple se responde sola.
      const deviceAutos = [];
      for (const ans of cfg.answers ?? []) {
        if (!ans.auto) continue;
        const m = matchAuto(ans.auto, st);
        if (m === null) deviceAutos.push(ans.id);
        else if (m) {
          if (++st.autos > MAX_AUTO) break;
          st.answers[a.key] = ans.id;
          pushLog(st, { key: a.key, type: 'auto_answer', text: n.text, result: ans.id, note: ans.label, by: 'protocolo' });
          emit(flow, st, a.key, ans.id);
          return;
        }
      }
      if (deviceAutos.length) tok.deviceAutos = deviceAutos;
    }
    st.tokens.push(tok);
    return;
  }
  switch (n.type) {
    case 'join': {
      if (cfg.mode === 'any') {
        // 'any': continúa la primera rama; las que lleguen después en la misma visita se descartan (un ciclo abre una visita nueva).
        if (st.joinDone[a.key] && !(a.from && reachableFrom(flow, a.key).has(a.from))) {
          pushLog(st, { key: a.key, type: 'join', text: n.text, result: 'discarded', note: `Rama descartada (llegó desde «${a.from ?? 'inicio'}»)`, by: 'protocolo' });
          return;
        }
        st.joinDone[a.key] = true;
        pushLog(st, { key: a.key, type: 'join', text: n.text, result: 'done', note: `Primera rama (desde «${a.from ?? 'inicio'}»)`, by: 'protocolo' });
        emit(flow, st, a.key, null);
        return;
      }
      const rows = (st.parked[a.key] ??= []);
      if (!rows.some((r) => r.from === a.from && r.port === a.port)) rows.push({ from: a.from, port: a.port });
      const need = new Set(flow.edges.filter((e) => e.to === a.key).map((e) => `${e.from}|${e.branch ?? ''}`));
      if ([...need].every((k) => rows.some((r) => `${r.from}|${r.port ?? ''}` === k))) fireJoin(flow, st, a.key);
      return;
    }
    case 'end':
      pushLog(st, { key: n.key, type: 'end', text: n.text, result: 'done', note: cfg.outcome ? renderSim(cfg.outcome, st) : '' });
      st.ended = (st.ended ?? 0) + 1;
      if (cfg.closeAlarm) {
        st.closeAlarm = true;
        st.outcome = cfg.outcome ? renderSim(cfg.outcome, st) : null;
        st.done = true;
        st.tokens = [];
        st.queue = [];
      } else if (cfg.outcome) st.outcome = renderSim(cfg.outcome, st);
      return;
    case 'auto_action':
      if (isCloser(n)) return closeNow(st, n, 'Cierre automático');
      break;
    case 'priority':
      st.env.priority = n.priority;
      pushLog(st, { key: n.key, type: 'priority', text: n.text, result: `priority:${n.priority}`, by: 'protocolo' });
      break;
    case 'show_camera':
      pushLog(st, {
        key: n.key, type: 'show_camera', text: n.text, result: `camera:${cfg.cameraId ?? ''}`, by: 'protocolo',
        note: cfg.mode === 'playback' ? 'Reproducción no disponible: se mostraría en vivo' : '',
      });
      break;
    default:
      break; // start, subprotocol
  }
  emit(flow, st, a.key, null);
}

/** Esperas por procedimiento: si la pregunta de otra rama ya tiene una de las respuestas esperadas, la espera se cumple. */
function settleProcedure(flow, st) {
  for (const t of st.tokens) {
    const n = idx(flow).get(t.key);
    if (n?.type !== 'wait' || n.config?.mode !== 'procedure') continue;
    if ((n.config.answers ?? []).includes(st.answers[n.config.key])) {
      pushLog(st, { key: n.key, type: 'wait', text: n.text, result: 'done', note: 'Condición cumplida en otra rama', by: 'protocolo' });
      leave(flow, st, n.key, null);
      return true;
    }
  }
  return false;
}

function drain(flow, st) {
  for (;;) {
    while (st.queue.length && !st.done) arrive(flow, st, st.queue.shift());
    if (st.done) break;
    if (settleProcedure(flow, st)) continue;
    if (st.tokens.length) break;
    const parked = Object.keys(st.parked)[0]; // anti-bloqueo: sin tokens, las uniones pendientes se disparan
    if (!parked) break;
    fireJoin(flow, st, parked);
  }
  if (!st.done && !st.tokens.length && !st.queue.length && !Object.keys(st.parked).length) st.done = true;
}

/**
 * Aplica una acción sobre el token `key`. `choice`: id de respuesta/regla/'ok'/'error' o 'done'; 'skip' (con opts.reason) omite el paso;
 * 'timeout' agota el tiempo de una espera. `value` para entradas; opts = { note, reason }. Devuelve el mismo estado si la acción no es válida
 * (comentario obligatorio sin escribir o tiempo mínimo sin cumplir).
 */
export function simAdvance(flow, prev, key, choice, value = null, opts = {}) {
  const tok = prev.tokens.find((t) => t.key === key);
  if (!tok || prev.done) return prev;
  const n = idx(flow).get(key);
  const cfg = n.config ?? {};
  const operable = ['action', 'question', 'input', 'call'].includes(n.type);
  const note = String(opts.note ?? '').trim();
  if (choice === 'skip') {
    if (!cfg.skippable || !['action', 'question', 'input', 'wait'].includes(n.type) || !String(opts.reason ?? '').trim()) return prev;
  } else {
    if (operable && cfg.minSeconds && !tok.minMet) return prev;
    if (operable && cfg.forceComment && !note) return prev;
  }
  const st = clone(prev);
  st.stack.push(clone({ ...prev, stack: [] })); // instantánea previa (para "Volver")
  st.curSnap = st.stack.length - 1;
  let port = null;
  const base = { key, text: n.text, by: 'simulador' };
  if (choice === 'skip') {
    port = n.type === 'question' ? (cfg.skipAnswer ?? null) : null;
    pushLog(st, { ...base, type: 'skip', result: 'skip', note: String(opts.reason).trim() });
    if (n.type === 'question') st.answers[key] = port;
  } else {
    switch (n.type) {
      case 'action':
        pushLog(st, { ...base, type: 'action', result: 'done', note });
        break;
      case 'question':
        port = choice;
        st.answers[key] = choice;
        pushLog(st, { ...base, type: 'question', result: choice, note });
        break;
      case 'call':
        port = choice === 'answered' ? 'answered' : 'no_answer';
        st.answers[key] = port;
        pushLog(st, { ...base, type: 'call', result: port, note });
        break;
      case 'input':
        st.values[key] = value == null ? '' : String(value);
        pushLog(st, { ...base, type: 'input', result: 'done', value: value == null ? null : String(value), note });
        break;
      case 'wait':
        if (choice === 'timeout' && waitHasTimeout(cfg)) {
          port = 'timeout';
          pushLog(st, { ...base, type: 'wait', result: 'timeout', note: 'Tiempo de espera agotado', by: 'protocolo' });
        } else pushLog(st, { ...base, type: 'wait', result: 'done', note: 'Condición cumplida', by: 'protocolo' });
        break;
      case 'auto_action':
        if (isCloser(n)) {
          closeNow(st, n, 'Cierre automático');
          delete st.curSnap;
          return st;
        }
        port = choice === 'error' ? 'error' : 'ok';
        if (port === 'ok' && cfg.action === 'set_description') st.description = renderSim(cfg.text, st);
        pushLog(st, { ...base, type: 'auto_action', result: port, note: port === 'error' ? 'Error simulado' : '', by: 'protocolo' });
        break;
      case 'condition': {
        port = choice;
        const label = choice === 'else' ? 'Otro caso' : (cfg.rules?.find((r) => r.id === choice)?.label ?? choice);
        pushLog(st, { ...base, type: 'condition', result: choice, note: label, by: 'protocolo' });
        break;
      }
      default:
        return prev;
    }
  }
  leave(flow, st, key, port);
  drain(flow, st);
  delete st.curSnap;
  return st;
}

/** El tiempo mínimo del paso `key` se da por cumplido. */
export function simMinMet(prev, key) {
  if (!prev.tokens.some((t) => t.key === key)) return prev;
  const st = clone(prev);
  st.tokens.find((t) => t.key === key).minMet = true;
  return st;
}

/** Vuelve al paso anterior del token `key` (deshace el avance que lo originó). */
export function simBack(prev, key) {
  const tok = prev.tokens.find((t) => t.key === key);
  if (!tok || tok.snap == null || !prev.stack[tok.snap]) return prev;
  const snap = clone(prev.stack[tok.snap]);
  snap.stack = prev.stack.slice(0, tok.snap);
  snap.log = [...snap.log, { id: prev.seq, at: new Date().toISOString(), by: 'simulador', key, type: 'back', text: 'Volver', result: 'back', note: 'Volvió un paso', value: null }];
  snap.seq = prev.seq + 1;
  return snap;
}

export const simCanBack = (st, key) => {
  const tok = st.tokens.find((t) => t.key === key);
  return !!tok && tok.snap != null && !!st.stack[tok.snap];
};

/** Descripción corta de lo que haría una acción automática (para mostrarla en el simulador y en el panel). */
export function autoDescription(cfg, lookups = {}) {
  const dev = (id) => lookups.devices?.find((d) => d.id === Number(id))?.name ?? `dispositivo ${id}`;
  const cam = (id) => lookups.cameras?.find((c) => c.id === Number(id))?.name ?? id;
  if (cfg?.action === 'door') return `Puerta «${dev(cfg.deviceId)}»: ${{ open: 'abrir', release: 'liberar', lock: 'bloquear', normal: 'modo normal' }[cfg.doorAction] ?? cfg.doorAction}`;
  if (cfg?.action === 'output') return `Salida ${cfg.output} de «${dev(cfg.deviceId)}»: ${{ on: 'encender', off: 'apagar', pulse: 'pulso' }[cfg.outputAction] ?? cfg.outputAction}`;
  if (cfg?.action === 'ptz_preset') return `Mover cámara «${cam(cfg.cameraId)}» al preset ${cfg.presetToken}`;
  if (cfg?.action === 'alarm') return `Activar alarma «${lookups.alarms?.find((a) => a.id === Number(cfg.alarmId))?.name ?? cfg.alarmId}»`;
  if (cfg?.action === 'ack_alarm') return 'Reconocer la alarma';
  if (cfg?.action === 'set_description') return `Definir la descripción de la incidencia: «${cfg.text}»`;
  if (cfg?.action === 'ptz_home') return `Llevar la cámara «${cam(cfg.cameraId)}» a su posición de inicio`;
  if (cfg?.action === 'close') return `Cerrar la incidencia y la alarma${Number(cfg.delaySeconds) > 0 ? ` tras ${cfg.delaySeconds} s` : ''}`;
  return 'Acción automática';
}

const OPS_TEXT = { gte: 'mayor o igual a', lte: 'menor o igual a', eq: 'igual a' };

/** Texto descriptivo de una espera para el operador ("Esperando acceso concedido en Puerta X", "Esperando hasta 18:00"…). `nodes` = pasos/nodos. */
export function describeWait(cfg, lk = {}, nodes = []) {
  const mode = cfg?.mode ?? 'duration';
  if (mode === 'duration') return `Esperando ${cfg.seconds ?? '—'} s`;
  if (mode === 'until_time') return `Esperando hasta las ${cfg.time ?? '—'}`;
  if (mode === 'state') return cfg.state === 'closed' ? 'Esperando que la alarma sea cerrada' : 'Esperando que la alarma sea reconocida';
  if (mode === 'priority') return `Esperando que la prioridad de la alarma sea ${OPS_TEXT[cfg.op] ?? cfg.op} ${cfg.priority} · ${PRIORITY_NAMES[cfg.priority] ?? ''}`;
  if (mode === 'procedure') {
    const q = nodes.find((n) => n.key === cfg.key);
    const labels = (cfg.answers ?? []).map((id) => q?.config?.answers?.find((a) => a.id === id)?.label ?? id);
    return `Esperando la respuesta «${labels.join('» o «')}» en la pregunta «${q?.textRendered ?? q?.text ?? cfg.key}» de otra rama`;
  }
  if (mode === 'event') {
    const devs = (cfg.deviceIds ?? []).map((id) => lk.devices?.find((d) => d.id === Number(id))?.name ?? `dispositivo ${id}`);
    const where = devs.length ? ` en ${devs.join(', ')}` : '';
    const types = (cfg.eventTypes ?? []).map((t) => (EVENT_TYPE_NAMES[t] ?? t).toLowerCase());
    const what = types.length ? types.join(' o ') : 'cualquier evento';
    if (cfg.source === 'access') return `Esperando ${types.length ? types.join(' o ') : 'un evento de acceso'}${where}`;
    if (cfg.source === 'alarm') {
      const al = (cfg.alarmIds ?? []).map((id) => lk.alarms?.find((a) => a.id === Number(id))?.name ?? `alarma ${id}`);
      return `Esperando ${what}${al.length ? ` de ${al.join(', ')}` : ' de alarma'}${where}`;
    }
    if (cfg.source === 'mqtt') return `Esperando ${types.length ? `entrada ${types.join(' o ')}` : 'un cambio de entrada'}${(cfg.inputs ?? []).length ? ` (entrada ${cfg.inputs.join(', ')})` : ''}${where}`;
    return `Esperando ${what}${where} (${WAIT_SOURCES[cfg.source] ?? cfg.source})`;
  }
  return WAIT_MODES[mode] ?? 'Esperando';
}
