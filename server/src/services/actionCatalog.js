// Ejecutores del catálogo común de acciones (automatizaciones v2 y nodo «Acción automática» de los procedimientos) y
// evaluación de condiciones. Las definiciones y la validación viven en actionDefs.js.
// Contexto de ejecución (ctx): { eventId, incidentId, actor, userId, depth, source, autoName, sleep }.
//  - eventId: incidente (alarm_event) sobre el que operan las acciones «con incidente»; lo fija el disparador o una acción
//    trigger_alarm previa. Sin él, esas acciones fallan (se registra el error y se continúa).
import { db } from '../db.js';
import { emitTo, emitToUsers } from '../realtime.js';
import { sendOutput } from '../outputs.js';
import { getInputStates } from './ioConfig.js';
import { chileParts } from './reports/format.js';
import { ACTION_DEFS, EVENT_CONDS } from './actionDefs.js';
import { activateAlarm, getEvent, setEventPriority, eventAudience } from './alarms.js';
import { changeStatus, forwardSystem, transferSystem, reminderSystem, addSubEvent, usersOfRoles } from './alarmOps.js';
import { createIncident } from './incidents.js';
import { renderTemplate, buildTemplateCtx, PRIORITY_NAMES } from './protocolTemplate.js';
import { autoExecutors } from './protocolActions.js';
import { exportToDisk } from './incidentExport.js';

let sleepImpl = (ms) =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  });
/** Solo para pruebas: reemplaza la espera (delay) por una función propia. */
export const __setSleepForTests = (fn) => {
  sleepImpl = fn ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
};
export const sleep = (ms) => sleepImpl(ms);

// ---------------------------------------------------------------------------------------------------------------------
// Horario en hora de Chile (la misma zona que los informes: reports/format.js TZ)
// ---------------------------------------------------------------------------------------------------------------------
/** { day (0 = domingo), minutes (desde las 00:00) } de un instante, en hora de Chile. */
export function chileDayMinutes(date = new Date()) {
  const p = chileParts(date);
  return { day: new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay(), minutes: p.h * 60 + p.mi, hhmm: `${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`, stamp: `${p.y}-${p.m}-${p.d}` };
}

/** ¿Cae el instante dentro del horario {days, from, to}? Si from > to cruza la medianoche (la ventana es del día en que empieza). */
export function inChileSchedule(c, date = new Date()) {
  const [fh, fm] = c.from.split(':').map(Number);
  const [th, tm] = c.to.split(':').map(Number);
  const from = fh * 60 + fm;
  const to = th * 60 + tm;
  const { day, minutes: t } = chileDayMinutes(date);
  if (from <= to) return c.days.includes(day) && t >= from && t <= to;
  return (t >= from && c.days.includes(day)) || (t <= to && c.days.includes((day + 6) % 7));
}

// ---------------------------------------------------------------------------------------------------------------------
// Condiciones
// ---------------------------------------------------------------------------------------------------------------------
function categoryTree(rootId) {
  const rows = db.prepare('SELECT id, parent_id AS p FROM alarm_categories').all();
  const set = new Set([rootId]);
  for (let grew = true, n = 0; grew && n < 50; n++) {
    grew = false;
    for (const r of rows) if (r.p != null && set.has(r.p) && !set.has(r.id)) (set.add(r.id), (grew = true));
  }
  return set;
}

/** Evalúa una condición. env = { event (o null), date }. Las que dependen del incidente son falsas si no hay. */
export function evalCond(c, env = {}) {
  const ev = env.event ?? null;
  if (EVENT_CONDS.includes(c.kind) && !ev) return false;
  switch (c.kind) {
    case 'priority':
      return c.op === '>=' ? ev.priority >= c.value : c.op === '<=' ? ev.priority <= c.value : ev.priority === c.value;
    case 'schedule':
      return inChileSchedule(c, env.date ?? new Date());
    case 'device_status':
      return db.prepare('SELECT status FROM devices WHERE id = ?').get(c.deviceId)?.status === c.status;
    case 'input_state':
      return String(getInputStates(c.deviceId)[String(c.input)]?.state ?? '') === c.state;
    case 'alarm_category':
      return ev.categoryId != null && categoryTree(c.categoryId).has(ev.categoryId);
    case 'event_status':
      return ev.status === c.status;
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Ejecutores
// ---------------------------------------------------------------------------------------------------------------------
const fail = (r, def) => {
  throw new Error(r?.message ?? r?.error ?? def);
};

function needEvent(ctx) {
  const ev = ctx.eventId ? getEvent(ctx.eventId) : null;
  if (!ev) throw new Error('Esta acción requiere un incidente en el contexto (no hay ninguno).');
  return ev;
}

/** Usuarios destino de show_camera/play_sound: los indicados; si no hay, los del incidente en el contexto. */
function audienceOf(a, ctx) {
  const ids = new Set([...(a.userIds ?? []), ...usersOfRoles(a.roleIds ?? [])]);
  if (ids.size) return { all: false, userIds: [...ids] };
  const ev = ctx.eventId ? getEvent(ctx.eventId) : null;
  if (!ev) throw new Error('Indique usuarios o roles destinatarios (no hay incidente en el contexto).');
  return eventAudience(ev);
}
const sendTo = (aud, event, payload) => (aud.all ? emitTo(['alarms'], event, payload) : emitToUsers(aud.userIds, event, payload));

/** Descripción del incidente (con variables de plantilla): la de su incidencia abierta o, si no hay, el detalle del evento. */
function describeEvent(ev, textTpl) {
  const inc = db.prepare('SELECT id FROM incidents WHERE alarm_event_id = ? ORDER BY id DESC LIMIT 1').get(ev.id);
  if (inc) {
    const out = String(renderTemplate(textTpl, buildTemplateCtx(inc.id))).slice(0, 500);
    db.prepare('UPDATE incidents SET description = ? WHERE id = ?').run(out, inc.id);
    return `descripción de la incidencia #${inc.id} actualizada`;
  }
  const vars = {
    alarma: ev.alarmName, prioridad: PRIORITY_NAMES[ev.priority] ?? String(ev.priority), prioridad_num: ev.priority, evento: ev.id, detalle: ev.detail ?? '',
    dispositivo: ev.deviceId != null ? (db.prepare('SELECT name FROM devices WHERE id = ?').get(ev.deviceId)?.name ?? '') : '',
  };
  const out = String(renderTemplate(textTpl, { vars, input: () => null })).slice(0, 500);
  db.prepare('UPDATE alarm_events SET detail = ? WHERE id = ?').run(out, ev.id);
  return `detalle del incidente #${ev.id} actualizado`;
}

const EXEC = {
  trigger_alarm(a, ctx) {
    const r = activateAlarm(a.alarmId, { source: ctx.source === 'protocol' ? 'protocol' : 'automation', by: ctx.actor, userId: ctx.userId, detail: ctx.actor, depth: ctx.depth + 1 });
    if (r.event && (r.duplicate || !r.error)) ctx.eventId = r.event.id; // el incidente creado pasa a ser el contexto
    if (r.duplicate) return `alarma #${a.alarmId} ya estaba activa (incidente #${r.event.id})`;
    if (r.error) fail(r, `alarma #${a.alarmId}: ${r.error}`);
    return `alarma #${a.alarmId} activada (incidente #${r.event.id})`;
  },
  async mqtt_output(a) {
    await sendOutput(a.deviceId, a.output, a.action);
    return `salida ${a.output} ${a.action} -> dispositivo #${a.deviceId}`;
  },
  open_incident(a, ctx) {
    const inc = createIncident({ protocolId: a.protocolId, title: a.title || ctx.autoName || 'Incidencia automática', by: ctx.actor });
    return `incidencia #${inc.id} abierta`;
  },
  set_status(a, ctx) {
    const ev = needEvent(ctx);
    const r = changeStatus(ev.id, a.status, { by: ctx.actor, userId: ctx.userId, reason: `Por ${ctx.actor}`, holdMinutes: a.status === 'on_hold' ? 60 : null });
    if (r.error) fail(r, 'No se pudo cambiar el estado.');
    return `incidente #${ev.id} -> ${a.status}`;
  },
  set_priority(a, ctx) {
    const ev = needEvent(ctx);
    const r = setEventPriority(ev.id, a.priority, { by: ctx.actor, userId: ctx.userId });
    if (r.error) fail(r, 'No se pudo cambiar la prioridad.');
    return `incidente #${ev.id} prioridad ${a.priority}`;
  },
  set_description(a, ctx) {
    return describeEvent(needEvent(ctx), a.text);
  },
  forward(a, ctx) {
    const ev = needEvent(ctx);
    const r = forwardSystem(ev.id, { userIds: a.userIds, roleIds: a.roleIds }, ctx.actor);
    if (r.error) fail(r, 'No se pudo reenviar.');
    return `incidente #${ev.id} reenviado a ${r.added.join(', ') || 'los mismos destinatarios'}`;
  },
  transfer(a, ctx) {
    const ev = needEvent(ctx);
    const r = transferSystem(ev.id, a.userId, ctx.actor);
    if (r.error) fail(r, 'No se pudo transferir.');
    return `incidente #${ev.id} transferido al usuario #${a.userId}`;
  },
  reminder(a, ctx) {
    const ev = needEvent(ctx);
    const r = reminderSystem(ev.id, { minutes: a.minutes, message: a.message }, ctx.actor);
    if (r.error) fail(r, 'No se pudo programar el recordatorio.');
    return `recordatorio en ${a.minutes} min en el incidente #${ev.id}`;
  },
  close_event(a, ctx) {
    const ev = needEvent(ctx);
    const reason = a.reason || `Por ${ctx.actor}`;
    const r = changeStatus(ev.id, a.status, { by: ctx.actor, userId: ctx.userId, reason, force: true });
    if (r.error) fail(r, 'No se pudo cerrar el incidente.');
    return `incidente #${ev.id} ${a.status === 'resolved' ? 'resuelto' : 'cerrado'}`;
  },
  async export_event(a, ctx) {
    const ev = needEvent(ctx);
    const f = await exportToDisk(ev.id, a.format, ctx.actor);
    return `incidente #${ev.id} exportado (${a.format}): ${f.filename}`;
  },
  add_sub_incident(a, ctx) {
    const ev = needEvent(ctx);
    const r = addSubEvent(ev.id, a.alarmId, { by: ctx.actor, userId: ctx.userId });
    if (r.error) fail(r, 'No se pudo agregar el subincidente.');
    return `subincidente #${r.event.id} agregado al incidente #${ev.id}`;
  },
  async door(a, ctx) {
    await autoExecutors.door({ deviceId: a.doorId, doorAction: a.action }, { actor: ctx.actor, userId: ctx.userId });
    return `puerta #${a.doorId}: ${a.action}`;
  },
  async ptz_preset(a) {
    const ptz = await import('./ptz.js');
    await ptz.gotoPreset(a.cameraId, a.preset);
    return `cámara #${a.cameraId} -> preset ${a.preset}`;
  },
  async ptz_home(a) {
    const ptz = await import('./ptz.js');
    await ptz.gotoHome(a.cameraId);
    return `cámara #${a.cameraId} -> inicio`;
  },
  show_camera(a, ctx) {
    const aud = audienceOf(a, ctx);
    const ev = ctx.eventId ? getEvent(ctx.eventId) : null;
    const title = ev?.alarmName ?? db.prepare('SELECT name FROM cameras WHERE id = ?').get(a.cameraId)?.name ?? 'Cámara';
    sendTo(aud, 'operator:show_camera', { cameraId: a.cameraId, alarmEventId: ev?.id ?? null, title });
    return `cámara #${a.cameraId} mostrada a ${aud.all ? 'todos los operadores' : `${aud.userIds.length} usuario(s)`}`;
  },
  async play_audio(a, ctx) {
    const { pageDevices } = await import('./telephony/paging.js');
    const { results, sound } = await pageDevices({ deviceIds: a.deviceIds, soundId: a.soundId, repeat: a.repeat ?? 1, userId: ctx.userId, by: ctx.actor });
    const ok = results.filter((r) => r.ok);
    if (!ok.length) throw new Error(results.map((r) => `${r.name ?? `#${r.deviceId}`}: ${r.error}`).join('; ') || 'No hay zonas a las que reproducir.');
    const failed = results.length - ok.length;
    return `audio «${sound.name}» en ${ok.length} zona(s)${failed ? `; ${failed} sin reproducir (${results.filter((r) => !r.ok).map((r) => r.name ?? `#${r.deviceId}`).join(', ')})` : ''}`;
  },
  play_sound(a, ctx) {
    const aud = audienceOf(a, ctx);
    sendTo(aud, 'operator:play_sound', { sound: a.sound });
    return `sonido ${a.sound} para ${aud.all ? 'todos los operadores' : `${aud.userIds.length} usuario(s)`}`;
  },
};

/** Ejecuta una acción validada. Puede lanzar error. Devuelve el texto del resultado. */
export async function execAction(node, ctx) {
  const fn = EXEC[node.type];
  if (!fn || !ACTION_DEFS[node.type]) throw new Error('Acción desconocida.');
  return String(await fn(node, ctx));
}

const MAX_LOG = 300;
const errText = (e) => String(e?.message ?? e).slice(0, 300);

/**
 * Ejecuta una lista de nodos (acciones, if/else y esperas) y anota cada paso en `log`:
 *  { level, kind: 'action'|'condition'|'if'|'delay', type, ok, result?, error? }. Un error no detiene la ejecución.
 */
export async function runNodes(nodes, ctx, log, level = 0) {
  for (const n of nodes) {
    if (log.length >= MAX_LOG) return;
    if (n.type === 'if') {
      const results = n.conditions.map((c) => {
        let value = false;
        let error;
        try {
          value = !!evalCond(c, { event: ctx.eventId ? getEvent(ctx.eventId) : null, date: new Date() });
        } catch (e) {
          error = errText(e);
        }
        log.push({ level, kind: 'condition', type: c.kind, ok: !error, result: value, ...(error ? { error } : {}) });
        return value;
      });
      const pass = n.match === 'any' ? results.some(Boolean) : results.every(Boolean);
      log.push({ level, kind: 'if', type: 'if', ok: true, result: pass ? 'entonces' : 'si no' });
      await runNodes(pass ? n.then : n.else, ctx, log, level + 1);
    } else if (n.type === 'delay') {
      log.push({ level, kind: 'delay', type: 'delay', ok: true, result: `espera de ${n.seconds} s` });
      await ctx.sleep(n.seconds * 1000);
    } else {
      try {
        log.push({ level, kind: 'action', type: n.type, ok: true, result: await execAction(n, ctx) });
      } catch (e) {
        log.push({ level, kind: 'action', type: n.type, ok: false, error: errText(e) });
      }
    }
  }
}

/** Ejecutor para el nodo «Acción automática» de un procedimiento (acciones nuevas): config = { action, ...parámetros }. */
export async function execProtocolAction(cfg, { incidentId = null, eventId = null, actor = null, userId = null } = {}) {
  const { action, ...params } = cfg;
  await execAction({ type: action, ...params }, { eventId, incidentId, actor: actor ?? 'protocolo', userId, depth: 0, source: 'protocol', autoName: 'Procedimiento', sleep });
}
