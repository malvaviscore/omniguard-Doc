// Automatizaciones v2: disparadores, condiciones if/else anidables, esperas y acciones del catálogo común (actionCatalog.js).
// Zona horaria: el programador (disparador 'schedule') y la condición 'schedule' usan America/Santiago, la misma zona que los
// informes (reports/format.js), y no la hora local del servidor.
// Antibucles: cada ejecución propaga su profundidad (AsyncLocalStorage); cualquier cadena de disparadores se corta en
// MAX_DEPTH, y cada regla admite como máximo RATE_LIMIT ejecuciones por minuto.
// Esperas (delay): no bloquean el servidor, pero viven solo en memoria: si el servidor se reinicia durante una espera, el
// resto de esa ejecución se pierde (queda anotada como no finalizada en el historial).
import { AsyncLocalStorage } from 'node:async_hooks';
import { db, audit, now } from '../db.js';
import { bus } from '../bus.js';
import { emitTo } from '../realtime.js';
import { validateNodes, existsIn, DEVICE_STATUSES, toInt, catalog } from './actionDefs.js';
import { runNodes, chileDayMinutes, sleep } from './actionCatalog.js';
import { isModuleEnabled } from './modules.js';

export const TRIGGER_TYPES = ['alarm_activated', 'device_status', 'mqtt_input', 'schedule', 'incident_state', 'access_event', 'door_alarm', 'intercom_call'];
export { ACTION_TYPES } from './actionDefs.js';
export const MAX_DEPTH = 3; // profundidad máxima de cadenas (automatización -> alarma/estado/salida -> automatización)
export const RATE_LIMIT = 20; // ejecuciones por regla por minuto
const RUNS_KEPT = 200;

const depthStore = new AsyncLocalStorage();
/** Profundidad de lo que se dispara ahora: mayor entre la indicada y la de la ejecución que lo provoca (+1). */
const depthNow = (given = 0) => Math.max(given, depthStore.getStore() ? depthStore.getStore().depth + 1 : 0);

const parseJson = (s, def = null) => {
  try {
    return s ? JSON.parse(s) : def;
  } catch {
    return def;
  }
};

const SELECT = `SELECT id, name, enabled, trigger_type AS triggerType, trigger_config AS triggerConfig,
  actions, last_run_at AS lastRunAt, last_result AS lastResult, created_at AS createdAt FROM automations`;
export const shapeAutomation = (a) =>
  a && { ...a, enabled: !!a.enabled, triggerConfig: parseJson(a.triggerConfig), actions: parseJson(a.actions, []) };
export const getAutomation = (id) => shapeAutomation(db.prepare(`${SELECT} WHERE id = ?`).get(id));
export const listAutomations = () => db.prepare(`${SELECT} ORDER BY name`).all().map(shapeAutomation);

export const automationCatalog = () => catalog();

const optId = (v, exist, msg) => {
  if (v === null || v === undefined || v === '') return { value: null };
  const id = toInt(v);
  return exist(id) ? { value: id } : { error: msg };
};

function validateTrigger(type, cfg) {
  if (!TRIGGER_TYPES.includes(type)) return { error: 'Tipo de disparador inválido.' };
  cfg = cfg && typeof cfg === 'object' && !Array.isArray(cfg) ? cfg : {};
  if (type === 'alarm_activated') {
    const r = optId(cfg.alarmId, existsIn.alarm, 'Alarma inexistente.');
    return r.error ? r : { config: { alarmId: r.value } };
  }
  if (type === 'schedule') {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(cfg.time ?? ''))) return { error: 'Hora inválida (HH:MM).' };
    const days = Array.isArray(cfg.days) ? [...new Set(cfg.days.map(Number))] : [];
    if (days.length === 0 || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6))
      return { error: 'Días inválidos (lista de 0 a 6, 0 = domingo).' };
    return { config: { time: cfg.time, days: days.sort() } };
  }
  if (type === 'incident_state') {
    const a = optId(cfg.alarmId, existsIn.alarm, 'Alarma inexistente.');
    if (a.error) return a;
    let status = null;
    if (cfg.status !== null && cfg.status !== undefined && cfg.status !== '') {
      status = String(cfg.status).trim();
      if (!existsIn.state(status)) return { error: 'Estado de incidente inexistente.' };
    }
    return { config: { alarmId: a.value, status } };
  }
  if (type === 'access_event') {
    const result = cfg.result ?? null;
    if (result !== null && result !== '' && result !== 'granted' && result !== 'denied') return { error: 'Resultado inválido (granted o denied).' };
    const d = optId(cfg.doorId, existsIn.door, 'Puerta inexistente (debe ser un dispositivo de control de acceso).');
    return d.error ? d : { config: { result: result || null, doorId: d.value } };
  }
  if (type === 'door_alarm') {
    const kind = cfg.kind ?? null;
    if (kind !== null && kind !== '' && kind !== 'forced' && kind !== 'held') return { error: 'Tipo inválido (forced o held).' };
    const d = optId(cfg.doorId, existsIn.door, 'Puerta inexistente (debe ser un dispositivo de control de acceso).');
    return d.error ? d : { config: { kind: kind || null, doorId: d.value } };
  }
  if (type === 'intercom_call') {
    const d = optId(cfg.deviceId, existsIn.device, 'Dispositivo inexistente.');
    return d.error ? d : { config: { deviceId: d.value } };
  }
  const deviceId = toInt(cfg.deviceId);
  if (!existsIn.device(deviceId)) return { error: 'Dispositivo inexistente.' };
  if (type === 'device_status') {
    if (!DEVICE_STATUSES.includes(cfg.status)) return { error: 'Estado inválido.' };
    return { config: { deviceId, status: cfg.status } };
  }
  const input = Number(cfg.input);
  if (!Number.isInteger(input) || input < 0) return { error: 'Entrada inválida.' };
  const state = String(cfg.state ?? 'active').trim().slice(0, 32);
  if (!state) return { error: 'Estado de entrada requerido.' };
  return { config: { deviceId, input, state } };
}

/** Valida el cuerpo de una automatización. Devuelve {value} o {error}. */
export function validateAutomation(body) {
  const name = String(body?.name ?? '').trim();
  if (!name) return { error: 'El nombre es requerido.' };
  if (name.length > 120) return { error: 'Nombre demasiado largo.' };
  const t = validateTrigger(body?.triggerType, body?.triggerConfig);
  if (t.error) return { error: t.error };
  const a = validateNodes(body?.actions);
  if (a.error) return { error: a.error };
  return { value: { name, enabled: body?.enabled === undefined ? true : !!body.enabled, triggerType: body.triggerType, triggerConfig: t.config, actions: a.value } };
}

// ---------------------------------------------------------------------------------------------------------------------
// Ejecución
// ---------------------------------------------------------------------------------------------------------------------
const recent = new Map(); // automationId -> instantes (ms) de las últimas ejecuciones
const skipNoted = new Map(); // automationId -> último aviso de límite (ms)

function rateExceeded(id) {
  const t = Date.now();
  const list = (recent.get(id) ?? []).filter((x) => t - x < 60_000);
  if (list.length >= RATE_LIMIT) {
    recent.set(id, list);
    return true;
  }
  list.push(t);
  recent.set(id, list);
  return false;
}

function pruneRuns(automationId) {
  db.prepare(`DELETE FROM automation_runs WHERE automation_id = ? AND id NOT IN (SELECT id FROM automation_runs WHERE automation_id = ? ORDER BY id DESC LIMIT ?)`).run(automationId, automationId, RUNS_KEPT);
}

function noteSkip(auto, reason, trigger) {
  const t = Date.now();
  if (t - (skipNoted.get(auto.id) ?? 0) < 60_000) return; // un registro por minuto como máximo (evita inundar auditoría e historial)
  skipNoted.set(auto.id, t);
  audit(null, 'automation_skipped', { id: auto.id, name: auto.name, reason });
  db.prepare('INSERT INTO automation_runs(automation_id, at, trigger_summary, ok, log) VALUES (?,?,?,?,?)').run(
    auto.id, now(), String(trigger ?? '').slice(0, 300), 0, JSON.stringify([{ level: 0, kind: 'skip', type: 'skip', ok: false, error: reason }])
  );
  pruneRuns(auto.id);
}

const summarize = (log) =>
  log
    .filter((e) => e.kind === 'action' || e.kind === 'delay' || (e.kind === 'condition' && e.ok === false))
    .map((e) => (e.ok ? e.result : `${e.type}: error ${e.error}`))
    .join('; ')
    .slice(0, 1000);

/**
 * Ejecuta una automatización. `opts.eventId`: incidente en el contexto (disparadores alarm_activated / incident_state).
 * Registra la ejecución en automation_runs y en last_result.
 */
export async function runAutomation(auto, reason, depth = 0, { eventId = null } = {}) {
  if (!isModuleEnabled('automations')) return;
  if (depth >= MAX_DEPTH) return noteSkip(auto, 'profundidad máxima (posible bucle)', reason);
  if (rateExceeded(auto.id)) return noteSkip(auto, `límite de ${RATE_LIMIT} ejecuciones por minuto`, reason);
  const runId = Number(
    db.prepare('INSERT INTO automation_runs(automation_id, at, trigger_summary, ok, log) VALUES (?,?,?,NULL,?)').run(auto.id, now(), String(reason ?? '').slice(0, 300), '[]').lastInsertRowid
  );
  const log = [];
  const by = `automatización "${auto.name}"`;
  const ctx = { eventId, incidentId: null, actor: by, userId: null, depth, source: 'automation', autoName: auto.name, sleep };
  try {
    await depthStore.run({ depth }, () => runNodes(auto.actions, ctx, log));
  } catch (e) {
    log.push({ level: 0, kind: 'action', type: 'run', ok: false, error: String(e?.message ?? e).slice(0, 300) });
  }
  const ok = log.every((e) => e.ok !== false);
  const result = summarize(log);
  db.prepare('UPDATE automation_runs SET ok = ?, log = ? WHERE id = ?').run(ok ? 1 : 0, JSON.stringify(log), runId);
  pruneRuns(auto.id);
  db.prepare('UPDATE automations SET last_run_at = ?, last_result = ? WHERE id = ?').run(now(), result, auto.id);
  audit(null, 'automation_run', { id: auto.id, name: auto.name, trigger: reason, result });
  emitTo(['automations'], 'automation:update', getAutomation(auto.id));
}

export function listRuns(automationId, limit = 50) {
  return db
    .prepare('SELECT id, automation_id AS automationId, at, trigger_summary AS triggerSummary, ok, log FROM automation_runs WHERE automation_id = ? ORDER BY id DESC LIMIT ?')
    .all(automationId, Math.min(200, Math.max(1, limit)))
    .map((r) => ({ ...r, ok: r.ok === null ? null : !!r.ok, log: parseJson(r.log, []) }));
}

const enabledOf = (type) => (isModuleEnabled('automations') ? listAutomations().filter((a) => a.enabled && a.triggerType === type) : []);
const fire = (a, reason, depth, opts) => runAutomation(a, reason, depth, opts).catch((e) => console.error('[automations]', e));

/** Dispara las reglas habilitadas de un tipo cuyo disparador cumple `match(triggerConfig)`. */
function dispatch(type, match, reason, { depth = 0, eventId = null } = {}) {
  const d = depthNow(depth);
  for (const a of enabledOf(type)) if (match(a.triggerConfig ?? {})) fire(a, reason, d, { eventId });
}

const anyOr = (cfgVal, actual) => cfgVal == null || cfgVal === '' || String(cfgVal) === String(actual);

/** Revisa el programador en el instante `date` (hora de Chile); dispara una vez por minuto coincidente. */
const fired = new Map();
export function tickSchedule(date = new Date()) {
  const { day, hhmm, stamp: dayStamp } = chileDayMinutes(date);
  const stamp = `${dayStamp} ${hhmm}`;
  for (const a of enabledOf('schedule')) {
    const c = a.triggerConfig;
    if (!c || c.time !== hhmm || !c.days?.includes(day)) continue;
    if (fired.get(a.id) === stamp) continue;
    fired.set(a.id, stamp);
    fire(a, `programación ${hhmm}`, depthNow(0), {});
  }
}

let started = false;
export function initAutomations() {
  if (!started) {
    started = true;
    bus.on('alarm:activated', ({ alarm, event, depth = 0 }) =>
      dispatch('alarm_activated', (c) => c.alarmId == null || Number(c.alarmId) === alarm.id, `alarma "${alarm.name}" activada`, { depth, eventId: event?.id ?? null })
    );
    bus.on('device:status', ({ deviceId, status, prev }) => {
      if (status === prev) return;
      dispatch('device_status', (c) => Number(c.deviceId) === deviceId && c.status === status, `dispositivo #${deviceId} -> ${status}`);
    });
    bus.on('mqtt:input', ({ deviceId, input, state, reason }) => {
      dispatch('mqtt_input', (c) => Number(c.deviceId) === deviceId && Number(c.input) === input && String(c.state) === String(state), `entrada ${input}=${state} de #${deviceId}`);
      // Alarmas de puerta: los dispositivos de acceso informan 'forced' (forzada) y 'held_open' (abierta demasiado tiempo).
      if (reason === 'forced' || reason === 'held_open') {
        const cat = db.prepare('SELECT category FROM devices WHERE id = ?').get(deviceId)?.category;
        if (cat === 'access') {
          const kind = reason === 'forced' ? 'forced' : 'held';
          dispatch('door_alarm', (c) => anyOr(c.kind, kind) && anyOr(c.doorId, deviceId), `puerta #${deviceId}: ${kind === 'forced' ? 'forzada' : 'abierta demasiado tiempo'}`);
        }
      }
    });
    bus.on('access:card', (ev) => {
      if (ev.type !== 'granted' && ev.type !== 'denied') return; // las acciones manuales de puerta no son decisiones de acceso
      dispatch('access_event', (c) => anyOr(c.result, ev.type) && anyOr(c.doorId, ev.deviceId), `acceso ${ev.type === 'granted' ? 'concedido' : 'denegado'} en #${ev.deviceId}`);
    });
    bus.on('incident:status', ({ eventId, from, to, event }) =>
      dispatch('incident_state', (c) => anyOr(c.alarmId, event?.alarmId) && anyOr(c.status, to), `incidente #${eventId}: ${from ?? '—'} -> ${to}`, { eventId })
    );
    // Llamada entrante de un intercomunicador SIP (services/telephony/calls.js).
    bus.on('intercom:call', ({ deviceId, depth = 0 }) => dispatch('intercom_call', (c) => anyOr(c.deviceId, deviceId), `llamada de intercomunicador${deviceId != null ? ` #${deviceId}` : ''}`, { depth }));
  }
  // Programador: cada 30 s (hora de Chile).
  const timer = setInterval(() => tickSchedule(new Date()), 30_000);
  timer.unref?.();
  return timer;
}
