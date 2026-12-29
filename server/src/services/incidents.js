import { db, audit, now } from '../db.js';
import { bus } from '../bus.js';
import { emitTo } from '../realtime.js';
import { setEventPriority, closeEventRow, getEvent } from './alarms.js';
import { autoExecutors } from './protocolActions.js';
import { DEFAULT_ANSWERS, MAX_SUBPROTOCOL_DEPTH } from './protocolGraph.js';
import { buildTemplateCtx, renderTemplate, lastInputValue } from './protocolTemplate.js';
import { isModuleEnabled } from './modules.js';

export { autoExecutors };

const MAX_AUTO_ARRIVALS = 100;
const INTERACTIVE = new Set(['action', 'question', 'input', 'call']);

const parseJson = (s, d = null) => {
  try {
    return s == null || s === '' ? d : JSON.parse(s);
  } catch {
    return d;
  }
};
const typeOf = (n) => (n.type === 'decision' ? 'question' : n.type);
const cfgOf = (n) => {
  const c = parseJson(n.config, null);
  if (c && typeof c === 'object') return c;
  return n.type === 'decision' ? { answers: DEFAULT_ANSWERS } : {};
};

const stepShape = (s) => {
  const type = typeOf(s);
  return {
    id: s.id,
    stepId: s.step_id,
    ord: s.ord,
    key: s.key,
    type,
    text: s.text,
    required: !!s.required,
    priority: s.priority,
    answer: s.answer,
    done: !!s.done,
    doneAt: s.done_at,
    doneBy: s.done_by,
    note: s.note,
    config: cfgOf(s),
    value: type === 'join' || type === 'auto_action' ? null : (s.value ?? null),
    running: type === 'auto_action' && s.value === 'running',
    result: type === 'auto_action' && s.value !== 'running' ? (s.value ?? null) : null,
    dueAt: s.due_at ?? null,
    overdueAt: s.overdue_at ?? null,
    overdue: !!s.overdued,
    visits: s.visits ?? 0,
  };
};

const logShape = (l) => ({ id: l.id, key: l.key, type: l.type, text: l.text, result: l.result, note: l.note, value: l.value ?? null, by: l.actor, at: l.at });

const INCIDENT_SELECT = `SELECT i.id, i.alarm_event_id AS alarmEventId, i.protocol_id AS protocolId,
  p.name AS protocolName, i.title, i.state, i.opened_at AS openedAt, i.opened_by AS openedBy,
  i.closed_at AS closedAt, i.closed_by AS closedBy, i.flow, i.current_key AS currentKey, i.close_reason AS closeReason,
  i.active_keys AS activeKeysRaw, i.focus_camera_id AS focusCameraId, i.focus_seq AS focusSeq, i.outcome,
  i.description, COALESCE(i.focus_mode, 'live') AS focusMode, i.focus_from AS focusFrom,
  (SELECT COUNT(*) FROM incident_steps s WHERE s.incident_id = i.id AND s.type IN ('action','question','input','decision','call')) AS stepCount,
  (SELECT COUNT(*) FROM incident_steps s WHERE s.incident_id = i.id AND s.type IN ('action','question','input','decision','call') AND s.done = 1) AS doneCount,
  (SELECT COUNT(*) FROM incident_steps s WHERE s.incident_id = i.id AND s.required = 1 AND s.done = 0 AND i.flow = 0) AS pendingRequired
  FROM incidents i LEFT JOIN protocols p ON p.id = i.protocol_id`;

const shapeIncident = (i) => {
  if (!i) return i;
  const { activeKeysRaw, ...rest } = i;
  const parsed = parseJson(activeKeysRaw, null);
  const activeKeys = Array.isArray(parsed) ? parsed : i.flow && i.currentKey && i.state === 'open' ? [i.currentKey] : [];
  return { ...rest, flow: !!i.flow, activeKeys };
};

/** Las actualizaciones de incidencias las reciben Incidencias y Alarmas (la pestaña de alarma muestra el protocolo). */
const emitIncident = (inc) => emitTo(['incidents', 'alarms'], 'incident:update', inc);

export function listIncidents(state) {
  const rows = state
    ? db.prepare(`${INCIDENT_SELECT} WHERE i.state = ? ORDER BY i.id DESC LIMIT 500`).all(state)
    : db.prepare(`${INCIDENT_SELECT} ORDER BY i.id DESC LIMIT 500`).all();
  return rows.map(shapeIncident);
}

export function getIncident(id) {
  const i = shapeIncident(db.prepare(`${INCIDENT_SELECT} WHERE i.id = ?`).get(id));
  if (!i) return null;
  // Plantillas {variable}: se renderizan al leer; el texto original no se altera.
  let tctx = null;
  const rd = (s) => (typeof s === 'string' && s.includes('{') ? renderTemplate(s, (tctx ??= buildTemplateCtx(id))) : s);
  const since = new Map(
    db.prepare(`SELECT key, MAX(at) AS at FROM incident_path WHERE incident_id = ? AND undone = 0 AND state = 'active' GROUP BY key`).all(id).map((r) => [r.key, r.at])
  );
  const steps = db
    .prepare('SELECT * FROM incident_steps WHERE incident_id = ? ORDER BY ord, id')
    .all(id)
    .map((row) => {
      const s = stepShape(row);
      s.textRendered = rd(s.text);
      s.answersRendered = s.type === 'question' || s.type === 'call' ? (s.config.answers ?? []).map((a) => ({ id: a.id, label: rd(a.label) })) : null;
      s.linksRendered = Array.isArray(s.config.links) ? s.config.links.map((l) => ({ label: rd(l.label), url: l.url })) : null;
      s.outcomeRendered = s.type === 'end' && s.config.outcome ? rd(s.config.outcome) : null;
      s.activeSince = since.get(s.key) ?? null;
      return s;
    });
  const edges = db.prepare('SELECT from_key AS "from", to_key AS "to", branch FROM incident_edges WHERE incident_id = ? ORDER BY id').all(id);
  const log = db.prepare('SELECT * FROM incident_log WHERE incident_id = ? ORDER BY id').all(id).map(logShape);
  const rows = db.prepare('SELECT key, from_key, port FROM incident_path WHERE incident_id = ? AND undone = 0 ORDER BY id').all(id);
  return {
    ...i,
    steps,
    edges,
    log,
    path: rows.map((r) => r.key),
    pathEdges: rows.filter((r) => r.from_key).map((r) => ({ from: r.from_key, to: r.key, branch: r.port })),
  };
}

/** Línea de tiempo de la incidencia (cada pasada por un nodo queda registrada). */
export function addIncidentLog(incidentId, { key = null, type, text = '', result, note = '', by = null, value = null }) {
  // La bitácora guarda el texto ya con las variables resueltas ({alarma}, {prioridad}…).
  if (typeof text === 'string' && text.includes('{')) {
    try { text = renderTemplate(text, buildTemplateCtx(incidentId)); } catch { /* deja el texto original */ }
  }
  db.prepare('INSERT INTO incident_log(incident_id, key, type, text, result, note, actor, at, value) VALUES (?,?,?,?,?,?,?,?,?)').run(
    incidentId, key, type, String(text).slice(0, 500), result, String(note ?? '').slice(0, 1000), by, now(), value == null ? null : String(value).slice(0, 1000)
  );
}

const stepByKey = (incidentId, key) => db.prepare('SELECT * FROM incident_steps WHERE incident_id = ? AND key = ?').get(incidentId, key);
const edgesFrom = (incidentId, key, port) =>
  db.prepare('SELECT to_key FROM incident_edges WHERE incident_id = ? AND from_key = ? AND branch IS ? ORDER BY id').all(incidentId, key, port ?? null).map((r) => r.to_key);

/** Keys con token activo (esperando al operador, un temporizador o la ejecución de una acción automática). */
function activeKeysOf(inc) {
  const a = parseJson(inc.active_keys, null);
  if (Array.isArray(a)) return a;
  if (inc.flow && inc.current_key) {
    const t = db.prepare('SELECT type FROM incident_steps WHERE incident_id = ? AND key = ?').get(inc.id, inc.current_key);
    return t && t.type !== 'end' ? [inc.current_key] : [];
  }
  return [];
}

// ---------------------------------------------------------------------------------------------------------------------
// Temporizadores (esperas y escalamiento). Persisten en incident_steps.due_at; se reprograman al arrancar el servidor.
// ---------------------------------------------------------------------------------------------------------------------
const timers = new Map();
// Cada paso puede tener dos temporizadores: 'due' (espera / escalamiento / cierre diferido) y 'overdue' (tiempo máximo).
const tkey = (i, k, kind = 'due') => `${i}:${k}${kind === 'overdue' ? '#o' : ''}`;
function clearTimer(incId, key) {
  for (const kind of ['due', 'overdue']) {
    const t = timers.get(tkey(incId, key, kind));
    if (t) clearTimeout(t);
    timers.delete(tkey(incId, key, kind));
  }
}
function clearIncidentTimers(incId) {
  for (const k of [...timers.keys()]) if (k.startsWith(`${incId}:`)) (clearTimeout(timers.get(k)), timers.delete(k));
}
function armTimer(incId, key, dueIso, kind = 'due') {
  const tk = tkey(incId, key, kind);
  if (timers.has(tk)) (clearTimeout(timers.get(tk)), timers.delete(tk));
  const delay = Math.max(0, Date.parse(dueIso) - Date.now());
  const t = setTimeout(() => {
    timers.delete(tk);
    try {
      if (kind === 'overdue') handleOverdue(incId, key);
      else handleDue(incId, key);
    } catch (e) {
      console.error('[protocolo] error al vencer un paso:', e);
    }
  }, Math.min(delay, 2 ** 31 - 1));
  t.unref?.();
  timers.set(tk, t);
}

// Incidencias dentro de una transacción del motor: los avisos del bus que les lleguen se difieren (evita reentrada).
const working = new Set();
function whenFree(incId, fn) {
  if (!working.has(incId)) return fn();
  const p = new Promise((r) => setImmediate(r))
    .then(() => whenFree(incId, fn))
    .catch((e) => console.error('[protocolo] error:', e))
    .finally(() => inflight.delete(p));
  inflight.add(p);
}

// ---------------------------------------------------------------------------------------------------------------------
// Motor: tokens sobre el diagrama copiado en la incidencia.
// ---------------------------------------------------------------------------------------------------------------------
const loopError = () => Object.assign(new Error('El protocolo entró en un bucle automático y se detuvo.'), { code: 'FLOW_LOOP' });
const inflight = new Set();
/** Espera a que terminen las acciones automáticas en curso (útil en pruebas). */
export async function whenIdle() {
  while (inflight.size) await Promise.allSettled([...inflight]);
}

function makeCtx(inc, actor, userId) {
  return {
    id: inc.id,
    title: inc.title ?? '',
    eventId: inc.alarm_event_id ?? null,
    actor,
    userId,
    active: [...activeKeysOf(inc)],
    queue: [],
    after: [],
    arm: [],
    autos: 0,
    closeReq: null,
  };
}

const insPath = (ctx, a, state) =>
  Number(
    db
      .prepare('INSERT INTO incident_path(incident_id, key, from_key, port, parent_id, state, at) VALUES (?,?,?,?,?,?,?)')
      .run(ctx.id, a.key, a.from ?? null, a.port ?? null, a.parent ?? null, state, now()).lastInsertRowid
  );
const takeRow = (incId, key) =>
  db.prepare(`SELECT * FROM incident_path WHERE incident_id = ? AND key = ? AND undone = 0 AND state = 'active' ORDER BY id DESC LIMIT 1`).get(incId, key);
const parkedRows = (incId, key) =>
  db.prepare(`SELECT * FROM incident_path WHERE incident_id = ? AND key = ? AND undone = 0 AND state = 'parked' ORDER BY id`).all(incId, key);

const resetStep = (id) =>
  db
    .prepare(`UPDATE incident_steps SET done=0, answer=NULL, note='', value=NULL, done_at=NULL, done_by=NULL, due_at=NULL, overdue_at=NULL, overdued=0, escalated=0, visits=COALESCE(visits,0)+1 WHERE id=?`)
    .run(id);

/** Vencimiento de una espera: duración, próxima hora del día, o el tiempo máximo (timeoutSeconds) de las esperas por condición. */
function waitDue(cfg) {
  const mode = cfg.mode ?? 'duration';
  if (mode === 'duration') return new Date(Date.now() + cfg.seconds * 1000).toISOString();
  if (mode === 'until_time') {
    const [h, m] = String(cfg.time).split(':').map(Number);
    const d = new Date();
    d.setHours(h, m, 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1); // si ya pasó hoy, mañana
    return d.toISOString();
  }
  return cfg.timeoutSeconds ? new Date(Date.now() + cfg.timeoutSeconds * 1000).toISOString() : null;
}

/** Deja un paso pendiente con su vencimiento (espera, escalamiento, cierre diferido) y su tiempo máximo, y los registra para programar los temporizadores. */
function activateStep(ctx, n, type, cfg) {
  resetStep(n.id);
  let due = null;
  if (type === 'wait') due = waitDue(cfg);
  else if (type === 'auto_action' && cfg.action === 'close') due = new Date(Date.now() + (cfg.delaySeconds ?? 0) * 1000).toISOString();
  else if (cfg.escalate) due = new Date(Date.now() + cfg.escalate.minutes * 60000).toISOString();
  if (due) {
    db.prepare('UPDATE incident_steps SET due_at = ? WHERE id = ?').run(due, n.id);
    ctx.arm.push([ctx.id, n.key, due, 'due']);
  }
  if (INTERACTIVE.has(type) && cfg.maxSeconds) {
    const od = new Date(Date.now() + cfg.maxSeconds * 1000).toISOString();
    db.prepare('UPDATE incident_steps SET overdue_at = ? WHERE id = ?').run(od, n.id);
    ctx.arm.push([ctx.id, n.key, od, 'overdue']);
  }
}

/** El token sale del nodo `key` por el puerto `port`: encola una llegada por cada conexión de ese puerto. */
function leave(ctx, key, port) {
  const row = takeRow(ctx.id, key);
  if (row) db.prepare(`UPDATE incident_path SET state = 'passed', actor = ? WHERE id = ?`).run(ctx.actor, row.id);
  ctx.active = ctx.active.filter((k) => k !== key);
  clearTimer(ctx.id, key);
  db.prepare('UPDATE incident_steps SET due_at = NULL, overdue_at = NULL WHERE incident_id = ? AND key = ?').run(ctx.id, key);
  for (const to of edgesFrom(ctx.id, key, port)) ctx.queue.push({ key: to, from: key, port: port ?? null, parent: row?.id ?? null });
}

const inSchedule = (r, date) => {
  const [fh, fm] = r.from.split(':').map(Number);
  const [th, tm] = r.to.split(':').map(Number);
  const from = fh * 60 + fm;
  const to = th * 60 + tm;
  const t = date.getHours() * 60 + date.getMinutes();
  const day = date.getDay();
  if (from <= to) return r.days.includes(day) && t >= from && t <= to;
  // Cruza la medianoche: la ventana pertenece al día en que empieza.
  return (t >= from && r.days.includes(day)) || (t <= to && r.days.includes((day + 6) % 7));
};

/** Compara un valor ingresado: numéricas (gt/gte/lt/lte) exigen números; eq/ne comparan números si ambos lo son, si no texto sin distinguir mayúsculas. */
export function compareInput(actual, op, expected) {
  const a = actual == null ? '' : String(actual).trim();
  const e = String(expected ?? '').trim();
  const bothNum = a !== '' && e !== '' && Number.isFinite(Number(a)) && Number.isFinite(Number(e));
  if (op === 'gt' || op === 'gte' || op === 'lt' || op === 'lte') {
    if (!bothNum) return false;
    const x = Number(a);
    const y = Number(e);
    return op === 'gt' ? x > y : op === 'gte' ? x >= y : op === 'lt' ? x < y : x <= y;
  }
  const same = bothNum ? Number(a) === Number(e) : a.toLowerCase() === e.toLowerCase();
  if (op === 'eq') return same;
  if (op === 'ne') return !same;
  return a.toLowerCase().includes(e.toLowerCase()); // contains
}

/** ¿Coincide una condición {by, ...} con el entorno {priority, deviceId, date, input(key)}? */
export function matchCond(by, r, { priority = null, deviceId = null, date = new Date(), input = () => null } = {}) {
  if (by === 'priority') return priority != null && priority >= r.min && priority <= r.max;
  if (by === 'schedule') return inSchedule(r, date);
  if (by === 'device') return deviceId != null && r.deviceIds.includes(Number(deviceId));
  if (by === 'input') {
    const v = input(r.key);
    return v != null && v !== '' && compareInput(v, r.op, r.value);
  }
  return false;
}

/** Evalúa una condición: devuelve el id de la primera regla que coincide o 'else'. `input(key)` da el valor de un nodo de entrada. */
export function evalCondition(cfg, env = {}) {
  for (const r of cfg.rules ?? []) if (matchCond(cfg.by, r, env)) return r.id;
  return 'else';
}

const envOf = (ctx) => {
  const ev = ctx.eventId ? getEvent(ctx.eventId) : null;
  return { priority: ev?.priority ?? null, deviceId: ev?.deviceId ?? null, date: new Date(), input: (k) => lastInputValue(ctx.id, k) };
};

/** Completa una espera (por vencer, por condición cumplida o por evento): puerto null = cumplida, 'timeout' = tiempo máximo agotado. */
function completeWait(ctx, n, port, note) {
  db.prepare('UPDATE incident_steps SET done=1, done_at=?, done_by=?, due_at=NULL WHERE id=?').run(now(), 'protocolo', n.id);
  addIncidentLog(ctx.id, { key: n.key, type: 'wait', text: n.text, result: port === 'timeout' ? 'timeout' : 'done', note, by: 'protocolo' });
  leave(ctx, n.key, port);
}

/** ¿Se cumple hoy la condición de una espera por estado, prioridad o procedimiento? */
function waitCondMet(ctx, n, cfg) {
  if (cfg.mode === 'procedure') {
    const t = stepByKey(ctx.id, cfg.key);
    return !!t && !!t.done && cfg.answers.includes(t.answer);
  }
  const ev = ctx.eventId ? getEvent(ctx.eventId) : null;
  if (!ev) return false;
  if (cfg.mode === 'state') {
    // Claves de estado del incidente; 'acknowledged' es alias de 'in_progress' (cualquier estado posterior a «Nuevo»).
    const st = ev.status ?? (ev.state === 'active' ? 'new' : ev.state === 'closed' ? 'closed' : 'in_progress');
    const left = ev.state !== 'active' || st !== 'new';
    if (cfg.state === 'acknowledged' || cfg.state === 'in_progress') return left;
    if (cfg.state === 'on_hold') return st === 'on_hold';
    if (cfg.state === 'resolved') return st === 'resolved' || st === 'closed';
    if (cfg.state === 'closed') return st === 'closed' || ev.state === 'closed';
    return st === cfg.state; // estado personalizado
  }
  if (cfg.mode === 'priority') return cfg.op === 'gte' ? ev.priority >= cfg.priority : cfg.op === 'lte' ? ev.priority <= cfg.priority : ev.priority === cfg.priority;
  return false;
}

/** Completa las esperas por estado/prioridad/procedimiento cuya condición ya se cumple. Devuelve true si completó alguna. */
function checkWaits(ctx) {
  let any = false;
  for (const key of [...ctx.active]) {
    const n = stepByKey(ctx.id, key);
    if (!n || typeOf(n) !== 'wait') continue;
    const cfg = cfgOf(n);
    if (!['state', 'priority', 'procedure'].includes(cfg.mode) || !waitCondMet(ctx, n, cfg)) continue;
    if (++ctx.autos > MAX_AUTO_ARRIVALS) throw loopError();
    completeWait(ctx, n, null, 'Condición cumplida');
    any = true;
  }
  return any;
}

/** ¿`from` está aguas abajo de `joinKey` (la llegada viene de un ciclo)? */
function isLoopback(incId, joinKey, from) {
  if (!from) return false;
  const seen = new Set();
  const stack = [joinKey];
  while (stack.length) {
    const k = stack.pop();
    for (const r of db.prepare('SELECT to_key FROM incident_edges WHERE incident_id = ? AND from_key = ?').all(incId, k)) {
      if (r.to_key === from) return true;
      if (!seen.has(r.to_key)) (seen.add(r.to_key), stack.push(r.to_key));
    }
  }
  return false;
}

function fireJoin(ctx, key) {
  const rows = parkedRows(ctx.id, key);
  if (!rows.length) return;
  if (++ctx.autos > MAX_AUTO_ARRIVALS) throw loopError();
  const last = rows[rows.length - 1];
  const others = rows.slice(0, -1).map((r) => r.id);
  db.prepare(`UPDATE incident_path SET state = 'passed', actor = 'protocolo' WHERE incident_id = ? AND key = ? AND undone = 0 AND state = 'parked'`).run(ctx.id, key);
  if (others.length) db.prepare('UPDATE incident_path SET merged = ? WHERE id = ?').run(JSON.stringify(others), last.id);
  const n = stepByKey(ctx.id, key);
  db.prepare('UPDATE incident_steps SET done=1, done_at=?, done_by=? WHERE id=?').run(now(), 'protocolo', n.id);
  addIncidentLog(ctx.id, { key, type: 'join', text: n.text, result: 'done', note: `${rows.length} rama(s)`, by: 'protocolo' });
  for (const to of edgesFrom(ctx.id, key, null)) ctx.queue.push({ key: to, from: key, port: null, parent: last.id });
}

function tryFireJoin(ctx, key) {
  const incoming = db.prepare('SELECT DISTINCT from_key, branch FROM incident_edges WHERE incident_id = ? AND to_key = ?').all(ctx.id, key);
  const have = new Set(parkedRows(ctx.id, key).map((r) => `${r.from_key}|${r.port ?? ''}`));
  if (incoming.every((e) => have.has(`${e.from_key}|${e.branch ?? ''}`))) fireJoin(ctx, key);
}

/** Procesa la llegada de un token a un nodo. */
function arrive(ctx, a) {
  const n = stepByKey(ctx.id, a.key);
  if (!n) return;
  const type = typeOf(n);
  if (type === 'note') return;
  const cfg = cfgOf(n);
  const waits = INTERACTIVE.has(type) || type === 'wait' || type === 'auto_action';
  if (waits && ctx.active.includes(a.key)) return; // ya hay un token en este nodo: las ramas se funden
  if (!waits && type !== 'end' && ++ctx.autos > MAX_AUTO_ARRIVALS) throw loopError();
  const passThrough = (rowId) => {
    for (const to of edgesFrom(ctx.id, a.key, null)) ctx.queue.push({ key: to, from: a.key, port: null, parent: rowId });
  };
  const markDone = (by = 'protocolo') => db.prepare('UPDATE incident_steps SET done=1, done_at=?, done_by=? WHERE id=?').run(now(), by, n.id);

  switch (type) {
    case 'action':
    case 'question':
    case 'call':
    case 'input':
    case 'wait': {
      activateStep(ctx, n, type, cfg);
      insPath(ctx, a, 'active');
      ctx.active.push(a.key);
      if (type === 'question') {
        // Validación automática: la primera respuesta cuya condición se cumple se responde sola.
        const env = envOf(ctx);
        const hit = (cfg.answers ?? []).find((x) => x.auto && matchCond(x.auto.by, x.auto, env));
        if (hit) {
          if (++ctx.autos > MAX_AUTO_ARRIVALS) throw loopError();
          db.prepare('UPDATE incident_steps SET done=1, answer=?, done_at=?, done_by=?, due_at=NULL WHERE id=?').run(hit.id, now(), 'protocolo', n.id);
          addIncidentLog(ctx.id, { key: n.key, type: 'auto_answer', text: n.text, result: hit.id, note: hit.label, by: 'protocolo' });
          leave(ctx, n.key, hit.id);
        }
      }
      return;
    }
    case 'auto_action': {
      if (cfg.action === 'close') {
        // Cierre (diferido) de la incidencia y su alarma: sin salidas.
        const delay = cfg.delaySeconds ?? 0;
        if (delay <= 0) {
          resetStep(n.id);
          markDone();
          insPath(ctx, a, 'passed');
          const outcome = cfg.outcome ? renderTemplate(cfg.outcome, buildTemplateCtx(ctx.id)) : null;
          addIncidentLog(ctx.id, { key: n.key, type: 'auto_action', text: n.text, result: 'ok', note: 'Cierre automático', by: 'protocolo' });
          ctx.closeReq = { outcome, key: n.key };
          return;
        }
        activateStep(ctx, n, type, cfg);
        db.prepare(`UPDATE incident_steps SET value = 'scheduled' WHERE id = ?`).run(n.id);
        insPath(ctx, a, 'active');
        ctx.active.push(a.key);
        addIncidentLog(ctx.id, { key: n.key, type: 'auto_action', text: n.text, result: 'scheduled', note: `Cierre automático en ${delay} s`, by: 'protocolo' });
        return;
      }
      resetStep(n.id);
      db.prepare(`UPDATE incident_steps SET value = 'running' WHERE id = ?`).run(n.id);
      insPath(ctx, a, 'active');
      ctx.active.push(a.key);
      ctx.after.push(() => runAuto(ctx.id, a.key, ctx.actor, ctx.userId));
      return;
    }
    case 'priority': {
      resetStep(n.id);
      let result = 'skipped';
      if (ctx.eventId) {
        setEventPriority(ctx.eventId, n.priority, { by: 'protocolo', userId: ctx.userId, node: n.text });
        result = `priority:${n.priority}`;
      }
      addIncidentLog(ctx.id, { key: n.key, type: 'priority', text: n.text, result, by: 'protocolo' });
      markDone();
      return passThrough(insPath(ctx, a, 'passed'));
    }
    case 'show_camera': {
      resetStep(n.id);
      // Reproducción: focusFrom = instante del disparo + desfase. (Si no hay grabaciones la UI cae a vivo.)
      const playback = cfg.mode === 'playback';
      let from = null;
      if (playback) {
        const base = ctx.eventId ? Date.parse(getEvent(ctx.eventId)?.activatedAt ?? '') : NaN;
        from = new Date((Number.isFinite(base) ? base : Date.now()) + (cfg.offsetSeconds ?? 0) * 1000).toISOString();
      }
      db.prepare('UPDATE incidents SET focus_camera_id = ?, focus_seq = focus_seq + 1, focus_mode = ?, focus_from = ? WHERE id = ?').run(
        cfg.cameraId, playback ? 'playback' : 'live', from, ctx.id
      );
      addIncidentLog(ctx.id, { key: n.key, type: 'show_camera', text: n.text, result: `camera:${cfg.cameraId}`, note: playback ? `Reproducción desde ${from}` : '', by: 'protocolo' });
      markDone();
      return passThrough(insPath(ctx, a, 'passed'));
    }
    case 'condition': {
      resetStep(n.id);
      const port = evalCondition(cfg, envOf(ctx));
      const label = port === 'else' ? 'Otro caso' : (cfg.rules.find((r) => r.id === port)?.label ?? port);
      addIncidentLog(ctx.id, { key: n.key, type: 'condition', text: n.text, result: port, note: label, by: 'protocolo' });
      markDone();
      const row = insPath(ctx, a, 'passed');
      for (const to of edgesFrom(ctx.id, a.key, port)) ctx.queue.push({ key: to, from: a.key, port, parent: row });
      return;
    }
    case 'join': {
      if (cfg.mode === 'any') {
        // 'any': continúa la primera rama; las que lleguen después en la misma visita se descartan. Un ciclo (llegada desde un nodo
        // aguas abajo de la unión) o volver atrás abre una visita nueva.
        if (n.done && !isLoopback(ctx.id, a.key, a.from)) {
          addIncidentLog(ctx.id, { key: n.key, type: 'join', text: n.text, result: 'discarded', note: `Rama descartada (llegó desde «${a.from ?? 'inicio'}»)`, by: 'protocolo' });
          return;
        }
        resetStep(n.id);
        markDone();
        addIncidentLog(ctx.id, { key: n.key, type: 'join', text: n.text, result: 'done', note: `Primera rama (desde «${a.from ?? 'inicio'}»)`, by: 'protocolo' });
        return passThrough(insPath(ctx, a, 'passed'));
      }
      if (!parkedRows(ctx.id, a.key).length) {
        resetStep(n.id);
      }
      insPath(ctx, a, 'parked');
      return tryFireJoin(ctx, a.key);
    }
    case 'subprotocol': {
      // Los subprotocolos se expanden al crear la incidencia; si no se pudo expandir, se atraviesa sin hacer nada.
      resetStep(n.id);
      markDone();
      return passThrough(insPath(ctx, a, 'passed'));
    }
    case 'end': {
      resetStep(n.id);
      markDone(ctx.actor);
      insPath(ctx, a, 'passed');
      addIncidentLog(ctx.id, { key: n.key, type: 'end', text: n.text, result: 'done', note: cfg.outcome ?? '', by: ctx.actor });
      if (cfg.closeAlarm) ctx.closeReq = { outcome: cfg.outcome ?? null, key: n.key };
      return;
    }
    default: {
      // start y cualquier otro: atraviesa
      resetStep(n.id);
      markDone(ctx.actor);
      return passThrough(insPath(ctx, a, 'passed'));
    }
  }
}

/** Procesa las llegadas pendientes; si no queda ningún token activo, dispara las uniones que esperaban (anti-bloqueo). */
function drain(ctx) {
  for (;;) {
    while (ctx.queue.length) arrive(ctx, ctx.queue.shift());
    if (!ctx.closeReq && checkWaits(ctx)) continue; // esperas por estado/prioridad/procedimiento ya cumplidas
    if (ctx.active.length || ctx.closeReq) break;
    const parked = db.prepare(`SELECT key FROM incident_path WHERE incident_id = ? AND undone = 0 AND state = 'parked' ORDER BY id LIMIT 1`).get(ctx.id);
    if (!parked) break;
    fireJoin(ctx, parked.key);
  }
}

/** Persiste los tokens, deja el estado "completo" (current_key = fin) y cierra si un fin lo pide. */
function finish(ctx) {
  const endRow = () =>
    db
      .prepare(
        `SELECT p.key FROM incident_path p JOIN incident_steps s ON s.incident_id = p.incident_id AND s.key = p.key
         WHERE p.incident_id = ? AND p.undone = 0 AND s.type = 'end' ORDER BY p.id DESC LIMIT 1`
      )
      .get(ctx.id);
  if (ctx.closeReq) {
    ctx.after = [];
    for (const k of ctx.active) clearTimer(ctx.id, k);
    ctx.active = [];
    db.prepare(`UPDATE incident_steps SET due_at = NULL, overdue_at = NULL WHERE incident_id = ?`).run(ctx.id);
    db.prepare(`UPDATE incidents SET active_keys = '[]', current_key = ? WHERE id = ?`).run(ctx.closeReq.key, ctx.id);
    // El resultado puede llevar plantillas: se renderiza al cerrar (queda fijo en la incidencia).
    const outcome = ctx.closeReq.outcome ? renderTemplate(ctx.closeReq.outcome, buildTemplateCtx(ctx.id)) : null;
    closeFlowIncident({ id: ctx.id, title: ctx.title }, ctx.actor, ctx.userId, null, { outcome });
    if (ctx.eventId && getEvent(ctx.eventId)?.state !== 'closed') closeEventRow(ctx.eventId, ctx.actor, ctx.userId, { outcome, via: 'protocol' });
    return;
  }
  let current = ctx.active[0] ?? null;
  if (!current) current = endRow()?.key ?? null;
  db.prepare('UPDATE incidents SET active_keys = ?, current_key = COALESCE(?, current_key) WHERE id = ?').run(JSON.stringify(ctx.active), current, ctx.id);
}

function runAfter(ctx) {
  for (const [i, k, due, kind] of ctx.arm) {
    // Solo si el paso sigue pendiente con ese vencimiento (puede haberse resuelto en la misma pasada).
    const s = db.prepare('SELECT due_at, overdue_at FROM incident_steps WHERE incident_id = ? AND key = ?').get(i, k);
    if ((kind === 'overdue' ? s?.overdue_at : s?.due_at) === due) armTimer(i, k, due, kind);
  }
  for (const f of ctx.after) {
    const p = Promise.resolve()
      .then(f)
      .catch((e) => console.error('[protocolo] error:', e))
      .finally(() => inflight.delete(p));
    inflight.add(p);
  }
}

/** Ejecuta `fn` + avance de tokens dentro de una transacción. Devuelve {} o un error controlado. */
function work(ctx, fn) {
  working.add(ctx.id);
  try {
    db.transaction(() => {
      fn();
      drain(ctx);
      finish(ctx);
    })();
  } catch (e) {
    if (e.code === 'FLOW_LOOP') return { status: 409, error: 'FLOW_LOOP', message: e.message };
    throw e;
  } finally {
    working.delete(ctx.id);
  }
  runAfter(ctx);
  return {};
}

/** Ejecuta la acción automática en el servidor y continúa por 'ok' o 'error'. */
async function runAuto(incId, key, actor, userId) {
  const inc = db.prepare('SELECT * FROM incidents WHERE id = ?').get(incId);
  const n = inc && stepByKey(incId, key);
  if (!inc || inc.state !== 'open' || !n || n.value !== 'running') return;
  const cfg = cfgOf(n);
  let ok = true;
  let err = '';
  try {
    // Incidencia abierta de antes de desactivar el módulo: ya no acciona equipos (sigue por la rama «error»).
    if (!isModuleEnabled('alarms')) throw new Error('El módulo Alarmas está desactivado.');
    const fn = autoExecutors[cfg.action];
    if (!fn) throw new Error('Acción automática desconocida.');
    await fn(cfg, { incidentId: incId, eventId: inc.alarm_event_id, actor, userId, text: n.text });
  } catch (e) {
    ok = false;
    err = String(e?.message ?? e).slice(0, 300);
  }
  completeAuto(incId, key, ok, err, actor, userId);
}

function completeAuto(incId, key, ok, err, actor, userId) {
  const inc = db.prepare('SELECT * FROM incidents WHERE id = ?').get(incId);
  if (!inc || inc.state !== 'open') return;
  const n = stepByKey(incId, key);
  if (!n || n.value !== 'running' || !activeKeysOf(inc).includes(key)) return;
  const cfg = cfgOf(n);
  const ctx = makeCtx(inc, actor, userId);
  const r = work(ctx, () => {
    db.prepare('UPDATE incident_steps SET done=1, done_at=?, done_by=?, value=? WHERE id=?').run(now(), actor, ok ? 'ok' : 'error', n.id);
    addIncidentLog(incId, { key, type: 'auto_action', text: n.text, result: ok ? 'ok' : 'error', note: ok ? '' : err, by: actor });
    const { action, deviceId, doorAction, output, outputAction, cameraId, presetToken, alarmId } = cfg;
    audit(userId, 'incident_auto_action', {
      incidentId: incId, title: inc.title, key, text: n.text, action, deviceId, doorAction, output, outputAction, cameraId, presetToken, alarmId,
      result: ok ? 'ok' : 'error', error: ok ? undefined : err, by: actor,
    });
    leave(ctx, key, ok ? 'ok' : 'error');
  });
  if (r.error) {
    console.error('[protocolo]', r.message);
    db.prepare(`UPDATE incident_steps SET value = ? WHERE id = ? AND value = 'running'`).run(ok ? 'ok' : 'error', n.id);
  }
  emitIncident(getIncident(incId));
}

/** Vence un paso con temporizador: una espera avanza sola; un paso con escalamiento sube la prioridad o notifica (una vez por visita). */
export function handleDue(incId, key, { force = false } = {}) {
  const inc = db.prepare('SELECT * FROM incidents WHERE id = ?').get(incId);
  if (!inc || inc.state !== 'open' || !inc.flow) return false;
  const n = stepByKey(incId, key);
  if (!n || !n.due_at) return false;
  if (!force && Date.parse(n.due_at) > Date.now()) {
    armTimer(incId, key, n.due_at);
    return false;
  }
  if (!activeKeysOf(inc).includes(key)) {
    db.prepare('UPDATE incident_steps SET due_at = NULL WHERE id = ?').run(n.id);
    return false;
  }
  const type = typeOf(n);
  const cfg = cfgOf(n);
  const ctx = makeCtx(inc, 'protocolo', null);
  if (type === 'wait') {
    // Esperas por tiempo: cumplida. Esperas por condición: venció su tiempo máximo -> salida 'timeout'.
    const port = ['duration', 'until_time'].includes(cfg.mode ?? 'duration') ? null : 'timeout';
    work(ctx, () => completeWait(ctx, n, port, port ? 'Tiempo de espera agotado' : 'Tiempo cumplido'));
  } else if (type === 'auto_action' && cfg.action === 'close') {
    work(ctx, () => {
      db.prepare('UPDATE incident_steps SET done=1, done_at=?, done_by=?, value=? WHERE id=?').run(now(), 'protocolo', 'ok', n.id);
      addIncidentLog(incId, { key, type: 'auto_action', text: n.text, result: 'ok', note: 'Cierre automático', by: 'protocolo' });
      leave(ctx, key, null);
      ctx.closeReq = { outcome: cfg.outcome ?? null, key };
    });
    return true; // el cierre ya emitió la incidencia
  } else {
    const esc = cfg.escalate;
    db.prepare('UPDATE incident_steps SET due_at = NULL, escalated = 1 WHERE id = ?').run(n.id);
    if (!esc || n.escalated) return false;
    if (esc.do === 'priority' && inc.alarm_event_id) setEventPriority(inc.alarm_event_id, esc.priority, { by: 'protocolo', userId: null, node: n.text });
    addIncidentLog(incId, { key, type: 'escalation', text: n.text, result: esc.do === 'priority' ? `priority:${esc.priority}` : 'notify', note: `Sin respuesta tras ${esc.minutes} min`, by: 'protocolo' });
    audit(null, 'incident_escalation', { incidentId: incId, title: inc.title, key, text: n.text, do: esc.do, priority: esc.priority, minutes: esc.minutes });
    if (esc.do === 'notify')
      emitTo(['alarms', 'incidents'], 'protocol:escalation', { incidentId: incId, alarmEventId: inc.alarm_event_id ?? null, key, text: n.text });
  }
  emitIncident(getIncident(incId));
  return true;
}

/** Un paso operable superó su tiempo máximo (maxSeconds): se registra una vez por visita y se avisa a supervisores. */
export function handleOverdue(incId, key, { force = false } = {}) {
  const inc = db.prepare('SELECT * FROM incidents WHERE id = ?').get(incId);
  if (!inc || inc.state !== 'open' || !inc.flow) return false;
  const n = stepByKey(incId, key);
  if (!n || !n.overdue_at) return false;
  if (!force && Date.parse(n.overdue_at) > Date.now()) {
    armTimer(incId, key, n.overdue_at, 'overdue');
    return false;
  }
  if (!activeKeysOf(inc).includes(key) || n.overdued) {
    db.prepare('UPDATE incident_steps SET overdue_at = NULL WHERE id = ?').run(n.id);
    return false;
  }
  const cfg = cfgOf(n);
  db.prepare('UPDATE incident_steps SET overdue_at = NULL, overdued = 1 WHERE id = ?').run(n.id);
  addIncidentLog(incId, { key, type: 'overdue', text: n.text, result: 'overdue', note: `Superó el tiempo máximo (${cfg.maxSeconds} s)`, by: 'protocolo' });
  const text = renderTemplate(n.text, buildTemplateCtx(incId));
  emitTo(['alarms', 'incidents'], 'protocol:overdue', { incidentId: incId, alarmEventId: inc.alarm_event_id ?? null, key, text });
  emitIncident(getIncident(incId));
  return true;
}

/** Procesa todos los pasos vencidos de incidencias abiertas (al arrancar y para pruebas). Devuelve cuántos procesó. */
export function processDueSteps(nowMs = Date.now()) {
  const iso = new Date(nowMs).toISOString();
  const rows = db
    .prepare(
      `SELECT s.incident_id AS id, s.key FROM incident_steps s JOIN incidents i ON i.id = s.incident_id
       WHERE i.state = 'open' AND i.flow = 1 AND s.due_at IS NOT NULL AND s.due_at <= ? ORDER BY s.due_at`
    )
    .all(iso);
  let c = 0;
  for (const r of rows) if (handleDue(r.id, r.key, { force: true })) c++;
  const late = db
    .prepare(
      `SELECT s.incident_id AS id, s.key FROM incident_steps s JOIN incidents i ON i.id = s.incident_id
       WHERE i.state = 'open' AND i.flow = 1 AND s.overdue_at IS NOT NULL AND s.overdue_at <= ? ORDER BY s.overdue_at`
    )
    .all(iso);
  for (const r of late) if (handleOverdue(r.id, r.key, { force: true })) c++;
  return c;
}

// ---------------------------------------------------------------------------------------------------------------------
// Esperas por evento / estado / prioridad. No hay suscripciones en memoria: ante cada aviso del bus se consultan las esperas
// pendientes en la base (así sobreviven a un reinicio sin reconstruir nada).
// ---------------------------------------------------------------------------------------------------------------------
const matchesEvent = (cfg, evt) =>
  cfg.source === evt.source &&
  (!cfg.deviceIds?.length || cfg.deviceIds.includes(Number(evt.deviceId))) &&
  (!cfg.eventTypes?.length || cfg.eventTypes.includes(evt.type)) &&
  (!cfg.alarmIds?.length || cfg.alarmIds.includes(Number(evt.alarmId))) &&
  (!cfg.inputs?.length || cfg.inputs.includes(Number(evt.input)));

function fulfilWait(incId, key, note) {
  const inc = db.prepare('SELECT * FROM incidents WHERE id = ?').get(incId);
  if (!inc || inc.state !== 'open' || !inc.flow || !activeKeysOf(inc).includes(key)) return;
  const n = stepByKey(incId, key);
  if (!n || typeOf(n) !== 'wait') return;
  const ctx = makeCtx(inc, 'protocolo', null);
  work(ctx, () => completeWait(ctx, n, null, note));
  emitIncident(getIncident(incId));
}

/** Entrega un evento a las esperas de modo 'event' pendientes. */
export function dispatchWaitEvent(evt) {
  const rows = db
    .prepare(
      `SELECT s.incident_id AS incId, s.key, s.config FROM incident_steps s JOIN incidents i ON i.id = s.incident_id
       WHERE i.state = 'open' AND i.flow = 1 AND s.type = 'wait' AND s.done = 0 AND s.config LIKE '%"mode":"event"%'`
    )
    .all();
  for (const w of rows) {
    const cfg = parseJson(w.config, {});
    if (cfg.mode !== 'event' || !matchesEvent(cfg, evt)) continue;
    whenFree(w.incId, () => fulfilWait(w.incId, w.key, `Evento «${evt.type}» (${evt.source})`));
  }
}

/** Reevalúa las esperas por estado/prioridad de la incidencia del evento de alarma (cambió su estado o prioridad). */
export function recheckEventWaits(eventId) {
  const incs = db
    .prepare(
      `SELECT DISTINCT i.id FROM incidents i JOIN incident_steps s ON s.incident_id = i.id
       WHERE i.alarm_event_id = ? AND i.state = 'open' AND i.flow = 1 AND s.type = 'wait' AND s.done = 0
         AND (s.config LIKE '%"mode":"state"%' OR s.config LIKE '%"mode":"priority"%')`
    )
    .all(eventId);
  for (const r of incs)
    whenFree(r.id, () => {
      const inc = db.prepare('SELECT * FROM incidents WHERE id = ?').get(r.id);
      if (!inc || inc.state !== 'open') return;
      work(makeCtx(inc, 'protocolo', null), () => {});
      emitIncident(getIncident(r.id));
    });
}

bus.on('device:status', ({ deviceId, status }) => dispatchWaitEvent({ source: 'device', type: String(status), deviceId }));
bus.on('mqtt:input', ({ deviceId, input, state }) => dispatchWaitEvent({ source: 'mqtt', type: String(state), deviceId, input }));
bus.on('access:card', (ev) => dispatchWaitEvent({ source: 'access', type: ev.type, deviceId: ev.deviceId }));
bus.on('alarm:activated', ({ event }) => dispatchWaitEvent({ source: 'alarm', type: 'activated', deviceId: event?.deviceId, alarmId: event?.alarmId }));
bus.on('alarm:state', ({ eventId, state, event }) => {
  if (state === 'acknowledged' || state === 'closed') dispatchWaitEvent({ source: 'alarm', type: state, deviceId: event?.deviceId, alarmId: event?.alarmId });
  recheckEventWaits(eventId);
});

/** Al arrancar el servidor: reprograma temporizadores, procesa vencidos y reanuda acciones automáticas interrumpidas. */
export function initProtocolRuntime() {
  const running = db
    .prepare(`SELECT s.incident_id AS id, s.key FROM incident_steps s JOIN incidents i ON i.id = s.incident_id WHERE i.state='open' AND i.flow=1 AND s.type='auto_action' AND s.value='running'`)
    .all();
  for (const r of running) completeAuto(r.id, r.key, false, 'Interrumpida por el reinicio del servidor', 'protocolo', null);
  const pending = db
    .prepare(`SELECT s.incident_id AS id, s.key, s.due_at FROM incident_steps s JOIN incidents i ON i.id = s.incident_id WHERE i.state='open' AND i.flow=1 AND s.due_at IS NOT NULL`)
    .all();
  for (const r of pending) armTimer(r.id, r.key, r.due_at);
  const late = db
    .prepare(`SELECT s.incident_id AS id, s.key, s.overdue_at FROM incident_steps s JOIN incidents i ON i.id = s.incident_id WHERE i.state='open' AND i.flow=1 AND s.overdue_at IS NOT NULL`)
    .all();
  for (const r of late) armTimer(r.id, r.key, r.overdue_at, 'overdue');
  // Las esperas por evento/estado/prioridad/procedimiento no necesitan suscripciones: se consultan en la base ante cada aviso.
  // Aquí solo se reevalúan por si su condición se cumplió mientras el servidor estaba detenido.
  const cond = db
    .prepare(
      `SELECT DISTINCT i.alarm_event_id AS eid FROM incidents i JOIN incident_steps s ON s.incident_id = i.id
       WHERE i.state='open' AND i.flow=1 AND i.alarm_event_id IS NOT NULL AND s.type='wait' AND s.done=0`
    )
    .all();
  for (const r of cond) recheckEventWaits(r.eid);
  processDueSteps();
}

// ---------------------------------------------------------------------------------------------------------------------
// Creación (con subprotocolos expandidos en línea)
// ---------------------------------------------------------------------------------------------------------------------
function loadGraph(protocolId) {
  if (!db.prepare('SELECT 1 FROM protocols WHERE id = ?').get(protocolId)) return null;
  const nodes = db
    .prepare('SELECT id, ord, text, required, type, key, priority, config FROM protocol_steps WHERE protocol_id = ? ORDER BY ord, id')
    .all(protocolId);
  const edges = db.prepare('SELECT from_key, to_key, branch FROM protocol_edges WHERE protocol_id = ? ORDER BY id').all(protocolId);
  return { nodes, edges };
}

/** Carga el diagrama del protocolo y expande los subprotocolos: copias con keys `s<n>_`, sin fin propio (hasta 3 niveles). */
function expandGraph(protocolId, stack, depth, counter) {
  const g = loadGraph(protocolId);
  if (!g) return null;
  let { nodes, edges } = g;
  for (const sn of g.nodes.filter((x) => x.type === 'subprotocol')) {
    const pid = Number(parseJson(sn.config, {})?.protocolId);
    if (!Number.isInteger(pid) || depth >= MAX_SUBPROTOCOL_DEPTH || stack.includes(pid)) continue;
    const sub = expandGraph(pid, [...stack, pid], depth + 1, counter);
    const subStart = sub?.nodes.find((x) => x.type === 'start');
    if (!sub || !subStart) continue;
    const prefix = `s${++counter.n}_`;
    const subEnds = new Set(sub.nodes.filter((x) => x.type === 'end').map((x) => x.key));
    const outs = edges.filter((e) => e.from_key === sn.key);
    edges = edges.filter((e) => e.from_key !== sn.key);
    edges.push({ from_key: sn.key, to_key: prefix + subStart.key, branch: null });
    nodes = nodes.concat(sub.nodes.filter((x) => !subEnds.has(x.key)).map((x) => ({ ...x, key: prefix + x.key })));
    for (const e of sub.edges) {
      if (subEnds.has(e.from_key)) continue;
      if (subEnds.has(e.to_key)) for (const o of outs) edges.push({ from_key: prefix + e.from_key, to_key: o.to_key, branch: e.branch });
      else edges.push({ from_key: prefix + e.from_key, to_key: prefix + e.to_key, branch: e.branch });
    }
    const seen = new Set();
    edges = edges.filter((e) => !seen.has(`${e.from_key}|${e.branch ?? ''}|${e.to_key}`) && seen.add(`${e.from_key}|${e.branch ?? ''}|${e.to_key}`));
  }
  return { nodes, edges };
}

/** Crea una incidencia copiando el diagrama (o los pasos, en protocolos sin diagrama) del protocolo. */
export function createIncident({ protocolId, title, alarmEventId = null, by = null, userId = null }) {
  if (!isModuleEnabled('alarms')) throw Object.assign(new Error('El módulo Alarmas está desactivado.'), { code: 'VALIDATION' });
  const protocol = db.prepare('SELECT id, name FROM protocols WHERE id = ?').get(protocolId);
  if (!protocol) throw Object.assign(new Error('Protocolo inexistente.'), { code: 'VALIDATION' });
  const { nodes, edges } = expandGraph(protocol.id, [protocol.id], 0, { n: 0 });
  const start = nodes.find((n) => n.type === 'start');
  const finalTitle = String(title ?? '').trim().slice(0, 200) || protocol.name;
  let ctx = null;
  const id = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO incidents(alarm_event_id, protocol_id, title, state, opened_at, opened_by, flow, active_keys) VALUES (?,?,?,'open',?,?,?,?)`
      )
      .run(alarmEventId, protocol.id, finalTitle, now(), by, start ? 1 : 0, start ? '[]' : null);
    const incId = Number(info.lastInsertRowid);
    const ins = db.prepare(
      `INSERT INTO incident_steps(incident_id, step_id, ord, text, required, done, note, type, key, priority, config) VALUES (?,?,?,?,?,0,'',?,?,?,?)`
    );
    nodes.forEach((s, idx) => ins.run(incId, s.id, idx + 1, s.text, s.required, s.type, s.key, s.priority, s.config ?? null));
    if (start) {
      const insE = db.prepare('INSERT INTO incident_edges(incident_id, from_key, to_key, branch) VALUES (?,?,?,?)');
      for (const e of edges) insE.run(incId, e.from_key, e.to_key, e.branch);
      ctx = makeCtx({ id: incId, title: finalTitle, alarm_event_id: alarmEventId, active_keys: '[]', flow: 1 }, 'protocolo', userId);
      ctx.queue.push({ key: start.key, from: null, port: null, parent: null });
      working.add(incId);
      try {
        drain(ctx);
        finish(ctx);
      } finally {
        working.delete(incId);
      }
    }
    return incId;
  })();
  audit(userId, 'incident_opened', { id, protocolId: protocol.id, title: finalTitle, alarmEventId, by });
  if (ctx) runAfter(ctx);
  const inc = getIncident(id);
  emitIncident(inc);
  return inc;
}

/** Marca/desmarca un paso de una incidencia lineal (anterior al diagrama). */
export function setStep(incidentId, stepRowId, { done, note }, by, userId) {
  const inc = db.prepare('SELECT id, state, flow FROM incidents WHERE id = ?').get(incidentId);
  if (!inc) return { status: 404, error: 'NOT_FOUND' };
  if (inc.state !== 'open') return { status: 409, error: 'INCIDENT_CLOSED', message: 'La incidencia está cerrada.' };
  if (inc.flow) return { status: 409, error: 'FLOW_INCIDENT', message: 'Esta incidencia sigue un diagrama: avance el protocolo paso a paso.' };
  const step = db.prepare('SELECT * FROM incident_steps WHERE id = ? AND incident_id = ?').get(stepRowId, incidentId);
  if (!step) return { status: 404, error: 'NOT_FOUND' };
  const newDone = done === undefined ? !!step.done : !!done;
  const newNote = note === undefined ? step.note : String(note).slice(0, 1000);
  if (newDone && !step.done)
    db.prepare('UPDATE incident_steps SET done=1, done_at=?, done_by=?, note=? WHERE id=?').run(now(), by, newNote, step.id);
  else if (!newDone && step.done)
    db.prepare('UPDATE incident_steps SET done=0, done_at=NULL, done_by=NULL, note=? WHERE id=?').run(newNote, step.id);
  else db.prepare('UPDATE incident_steps SET note=? WHERE id=?').run(newNote, step.id);
  audit(userId, 'incident_step', { incidentId, stepId: step.id, done: newDone });
  const out = getIncident(incidentId);
  emitIncident(out);
  return { incident: out };
}

/** Valida el valor de un nodo de entrada de datos. Devuelve { value } o { error }. */
function checkInputValue(n, cfg, raw) {
  const q = `«${n.text}»`;
  const s = raw === undefined || raw === null ? '' : String(raw).trim();
  if (!s) return n.required ? { error: `Falta el valor de ${q}.` } : { value: '' };
  if (s.length > 1000) return { error: `El valor de ${q} es demasiado largo.` };
  switch (cfg.kind) {
    case 'number':
      return Number.isFinite(Number(s)) ? { value: String(Number(s)) } : { error: `El valor de ${q} debe ser un número.` };
    case 'date':
      return /^\d{4}-\d{2}-\d{2}/.test(s) && !Number.isNaN(Date.parse(s)) ? { value: s } : { error: `El valor de ${q} debe ser una fecha (AAAA-MM-DD).` };
    case 'list':
      return (cfg.options ?? []).includes(s) ? { value: s } : { error: `El valor de ${q} debe ser una de las opciones de la lista.` };
    default:
      return { value: s };
  }
}

function openFlow(incidentId) {
  const inc = db.prepare('SELECT * FROM incidents WHERE id = ?').get(incidentId);
  if (!inc) return { status: 404, error: 'NOT_FOUND' };
  if (inc.state !== 'open') return { status: 409, error: 'INCIDENT_CLOSED', message: 'La incidencia está cerrada.' };
  if (!inc.flow) return { status: 409, error: 'NOT_FLOW', message: 'Esta incidencia no sigue un diagrama de protocolo.' };
  return { inc };
}
const stale = (incidentId) => ({
  status: 409,
  error: 'STALE_STEP',
  message: 'El protocolo ya avanzó (otro operador pudo haber respondido). Se actualizó el estado.',
  incident: getIncident(incidentId),
});

/**
 * Avanza un token activo. action/input: result 'done' (input con `value`); question: id de la respuesta ('yes'/'no' en preguntas
 * antiguas); wait: 'done' solo si es omitible.
 */
export function advanceIncident(incidentId, { key, result, note, value }, by, userId) {
  const o = openFlow(incidentId);
  if (o.error) return o;
  const { inc } = o;
  const n = stepByKey(incidentId, key);
  if (n?.type === 'end' && !activeKeysOf(inc).length) return { status: 409, error: 'FLOW_COMPLETE', message: 'El protocolo ya está completo.' };
  if (!activeKeysOf(inc).includes(key)) return stale(incidentId);
  if (!n) return { status: 404, error: 'NOT_FOUND' };
  const type = typeOf(n);
  const cfg = cfgOf(n);
  const bad = (message, status = 400, error = 'VALIDATION') => ({ status, error, message });
  let port = null;
  let storedValue = null;
  if (type === 'action') {
    if (result !== 'done') return bad('Una acción solo puede marcarse como hecha.');
  } else if (type === 'question' || type === 'call') {
    if (!(cfg.answers ?? []).some((a) => a.id === result)) return bad('Respuesta inválida para la pregunta.');
    port = result;
  } else if (type === 'input') {
    if (result !== 'done') return bad('Una entrada de datos solo puede completarse.');
    const v = checkInputValue(n, cfg, value);
    if (v.error) return bad(v.error);
    storedValue = v.value;
  } else if (type === 'wait') {
    if (!cfg.skippable) return bad('Esta espera no se puede omitir.', 409, 'INVALID_STATE');
    if (result !== 'done') return bad('Una espera solo puede omitirse.');
  } else {
    return bad('El nodo actual no se puede avanzar.', 409, 'INVALID_STATE');
  }
  const cleanNote = String(note ?? '').trim().slice(0, 1000);
  if (type !== 'wait' && cfg.minSeconds) {
    const row = takeRow(incidentId, key);
    const elapsed = row ? (Date.now() - Date.parse(row.at)) / 1000 : Infinity;
    if (elapsed < cfg.minSeconds) {
      const remainingSeconds = Math.ceil(cfg.minSeconds - elapsed);
      return { status: 409, error: 'TOO_EARLY', message: `Todavía es pronto para avanzar este paso: faltan ${remainingSeconds} s.`, remainingSeconds };
    }
  }
  if (type !== 'wait' && cfg.forceComment && !cleanNote) return bad('Este paso requiere un comentario');
  const ctx = makeCtx(inc, by, userId);
  const r = work(ctx, () => {
    db.prepare('UPDATE incident_steps SET done=1, answer=?, note=?, value=?, done_at=?, done_by=?, due_at=NULL WHERE id=?').run(
      (type === 'question' || type === 'call') ? result : null, cleanNote, storedValue, now(), by, n.id
    );
    addIncidentLog(incidentId, { key: n.key, type, text: n.text, result, note: cleanNote, value: storedValue || null, by });
    audit(userId, 'incident_advance', {
      incidentId, title: inc.title, key: n.key, type, text: n.text, result, note: cleanNote || undefined, value: storedValue || undefined,
      answer: (type === 'question' || type === 'call') ? (cfg.answers.find((a) => a.id === result)?.label ?? result) : undefined,
    });
    leave(ctx, key, port);
  });
  if (r.error) return r;
  const out = getIncident(incidentId);
  emitIncident(out);
  return { incident: out };
}

/**
 * Omite un paso omitible (config.skippable): avanza por el puerto por defecto (action/input/wait: null; question: config.skipAnswer),
 * deja el motivo en la línea de tiempo (type 'skip'), lo audita y avisa a los supervisores ('protocol:skip').
 */
export function skipIncident(incidentId, { key, reason }, by, userId) {
  const o = openFlow(incidentId);
  if (o.error) return o;
  const { inc } = o;
  if (!activeKeysOf(inc).includes(key)) return stale(incidentId);
  const n = stepByKey(incidentId, key);
  if (!n) return { status: 404, error: 'NOT_FOUND' };
  const type = typeOf(n);
  const cfg = cfgOf(n);
  if (!['action', 'question', 'input', 'call', 'wait'].includes(type) || !cfg.skippable)
    return { status: 409, error: 'NOT_SKIPPABLE', message: 'Este paso no se puede omitir.' };
  const why = String(reason ?? '').trim();
  if (!why || why.length > 500) return { status: 400, error: 'VALIDATION', message: 'Indique el motivo para omitir el paso (1 a 500 caracteres).' };
  const port = type === 'question' || type === 'call' ? cfg.skipAnswer : null;
  const ctx = makeCtx(inc, by, userId);
  const r = work(ctx, () => {
    db.prepare('UPDATE incident_steps SET done=1, answer=?, note=?, done_at=?, done_by=?, due_at=NULL WHERE id=?').run(port, why, now(), by, n.id);
    addIncidentLog(incidentId, { key, type: 'skip', text: n.text, result: 'skip', note: why, by });
    audit(userId, 'incident_skip', { incidentId, title: inc.title, key, text: n.text, reason: why });
    leave(ctx, key, port);
  });
  if (r.error) return r;
  emitTo(['alarms', 'incidents'], 'protocol:skip', {
    incidentId, alarmEventId: inc.alarm_event_id ?? null, key, text: renderTemplate(n.text, buildTemplateCtx(incidentId)), reason: why, actor: by,
  });
  const out = getIncident(incidentId);
  emitIncident(out);
  return { incident: out };
}

/**
 * Vuelve atrás desde un token activo: deshace el último avance del operador que llevó a ese token (y todo lo que nació de él)
 * y deja el token otra vez en ese paso. No revierte acciones automáticas ya ejecutadas (queda registrado en el log).
 */
export function backIncident(incidentId, { key }, by, userId) {
  const o = openFlow(incidentId);
  if (o.error) return o;
  const { inc } = o;
  if (!activeKeysOf(inc).includes(key)) return stale(incidentId);
  const none = { status: 409, error: 'NO_PREVIOUS_STEP', message: 'No hay un paso anterior al que volver.' };
  const rows = db.prepare('SELECT * FROM incident_path WHERE incident_id = ? AND undone = 0 ORDER BY id').all(incidentId);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const cur = [...rows].reverse().find((r) => r.key === key && r.state === 'active');
  if (!cur) return none;
  const types = new Map(db.prepare('SELECT key, type FROM incident_steps WHERE incident_id = ?').all(incidentId).map((s) => [s.key, typeOf(s)]));
  const isOperatorStep = (r) => INTERACTIVE.has(types.get(r.key)) || (types.get(r.key) === 'wait' && r.actor && r.actor !== 'protocolo');
  let p = byId.get(cur.parent_id);
  while (p && !isOperatorStep(p)) p = byId.get(p.parent_id);
  if (!p) return none;
  // Descendientes del avance (siguiendo también las uniones que fundieron varias ramas).
  const children = new Map();
  for (const r of rows) for (const pid of [r.parent_id, ...(parseJson(r.merged, []) ?? [])]) if (pid != null) (children.get(pid) ?? children.set(pid, []).get(pid)).push(r.id);
  const desc = new Set();
  const stack = [p.id];
  while (stack.length) for (const c of children.get(stack.pop()) ?? []) if (!desc.has(c)) (desc.add(c), stack.push(c));
  // Una unión que fundió ramas de dentro y de fuera del avance se deshace también (sus ramas externas ya no cuentan).
  const ctx = makeCtx(inc, by, userId);
  const curStep = stepByKey(incidentId, key);
  const pStep = stepByKey(incidentId, p.key);
  const pType = typeOf(pStep);
  const r = work(ctx, () => {
    const undo = db.prepare('UPDATE incident_path SET undone = 1 WHERE id = ?');
    const gone = new Set();
    for (const id of desc) {
      undo.run(id);
      const row = byId.get(id);
      gone.add(row.key);
      if (row.state === 'active') {
        ctx.active = ctx.active.filter((k) => k !== row.key);
        clearTimer(incidentId, row.key);
      }
    }
    for (const k of gone) {
      const left = db.prepare('SELECT 1 FROM incident_path WHERE incident_id = ? AND key = ? AND undone = 0').get(incidentId, k);
      if (!left)
        db.prepare(`UPDATE incident_steps SET done=0, answer=NULL, note='', value=NULL, done_at=NULL, done_by=NULL, due_at=NULL, overdue_at=NULL, overdued=0, escalated=0 WHERE incident_id=? AND key=?`).run(incidentId, k);
    }
    db.prepare(`UPDATE incident_path SET state = 'active', actor = NULL WHERE id = ?`).run(p.id);
    if (!ctx.active.includes(p.key)) ctx.active.push(p.key);
    activateStep(ctx, pStep, pType, cfgOf(pStep));
    addIncidentLog(incidentId, { key: p.key, type: 'back', text: pStep.text, result: 'back', note: `Volvió desde «${curStep.text}»`, by });
    audit(userId, 'incident_back', { incidentId, title: inc.title, key: p.key, text: pStep.text, from: curStep.text });
  });
  if (r.error) return r;
  const out = getIncident(incidentId);
  emitIncident(out);
  return { incident: out };
}

/** Agrega un comentario a la línea de tiempo sin avanzar el protocolo. */
export function commentIncident(incidentId, note, by, userId) {
  const inc = db.prepare('SELECT id, title, state FROM incidents WHERE id = ?').get(incidentId);
  if (!inc) return { status: 404, error: 'NOT_FOUND' };
  if (inc.state !== 'open') return { status: 409, error: 'INCIDENT_CLOSED', message: 'La incidencia está cerrada.' };
  const text = String(note ?? '').trim();
  if (!text || text.length > 1000) return { status: 400, error: 'VALIDATION', message: 'El comentario debe tener entre 1 y 1000 caracteres.' };
  addIncidentLog(incidentId, { type: 'comment', text: 'Comentario', result: 'comment', note: text, by });
  audit(userId, 'incident_comment', { incidentId, title: inc.title, note: text });
  const out = getIncident(incidentId);
  emitIncident(out);
  return { incident: out };
}

/** Incidencia con diagrama abierta de un evento de alarma (fila cruda) o null. */
export const openFlowIncidentForEvent = (eventId) =>
  db.prepare(`SELECT id, title, current_key FROM incidents WHERE alarm_event_id = ? AND state = 'open' AND flow = 1 ORDER BY id DESC LIMIT 1`).get(eventId) ?? null;

/**
 * Un flujo se cierra normalmente al terminar todas sus ramas en un fin; si no, solo con { force: true } y un motivo obligatorio.
 * Devuelve { reason } (null si estaba completo) o { error, status, message }.
 */
export function checkFlowClose(inc, { force = false, reason = '' } = {}) {
  const row = db.prepare('SELECT id, flow, active_keys, current_key FROM incidents WHERE id = ?').get(inc.id) ?? inc;
  const cur = row.current_key ? db.prepare('SELECT type FROM incident_steps WHERE incident_id = ? AND key = ?').get(inc.id, row.current_key) : null;
  if (cur?.type === 'end' && activeKeysOf(row).length === 0) return { reason: null };
  if (!force)
    return { status: 409, error: 'FLOW_INCOMPLETE', message: 'El protocolo no está completo. Complételo o cierre sin completar indicando el motivo.' };
  const r = String(reason ?? '').trim();
  if (!r) return { status: 400, error: 'REASON_REQUIRED', message: 'Indique el motivo para cerrar sin completar el protocolo.' };
  return { reason: r.slice(0, 500) };
}

/** Cierra una incidencia con diagrama (sin tocar el evento de alarma). `reason` solo si se cierra sin completar. */
export function closeFlowIncident(inc, by, userId, reason = null, { outcome = null } = {}) {
  db.prepare(`UPDATE incidents SET state='closed', closed_at=?, closed_by=?, close_reason=?, outcome=? WHERE id=?`).run(now(), by, reason, outcome, inc.id);
  db.prepare('UPDATE incident_steps SET due_at = NULL, overdue_at = NULL WHERE incident_id = ?').run(inc.id);
  clearIncidentTimers(inc.id);
  if (reason) addIncidentLog(inc.id, { type: 'end', text: 'Cerrada sin completar', result: 'skipped', note: reason, by });
  audit(userId, 'incident_closed', { id: inc.id, title: inc.title, incomplete: !!reason, reason: reason ?? undefined, outcome: outcome ?? undefined });
  const out = getIncident(inc.id);
  emitIncident(out);
  return out;
}

export function closeIncident(incidentId, by, userId, { force = false, reason = '' } = {}) {
  const inc = getIncident(incidentId);
  if (!inc) return { status: 404, error: 'NOT_FOUND' };
  if (inc.state !== 'open') return { status: 409, error: 'INCIDENT_CLOSED', message: 'La incidencia ya está cerrada.' };
  if (inc.flow) {
    const c = checkFlowClose({ id: inc.id, current_key: inc.currentKey }, { force, reason });
    if (c.error) return c;
    const out = db.transaction(() => {
      const o = closeFlowIncident({ id: inc.id, title: inc.title }, by, userId, c.reason);
      // Cerrar la incidencia cierra también su evento de alarma.
      if (inc.alarmEventId && getEvent(inc.alarmEventId)?.state !== 'closed') closeEventRow(inc.alarmEventId, by, userId, { reason: c.reason });
      return o;
    })();
    return { incident: out };
  }
  const pending = inc.steps.filter((s) => s.required && !s.done);
  if (pending.length)
    return {
      status: 409,
      error: 'REQUIRED_STEPS_PENDING',
      message: `Hay ${pending.length} paso(s) obligatorio(s) pendiente(s).`,
      pending: pending.map((s) => s.text),
    };
  db.prepare(`UPDATE incidents SET state='closed', closed_at=?, closed_by=? WHERE id=?`).run(now(), by, incidentId);
  audit(userId, 'incident_closed', { id: incidentId, title: inc.title });
  const out = getIncident(incidentId);
  emitIncident(out);
  return { incident: out };
}
