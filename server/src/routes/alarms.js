import { Router } from 'express';
import { db, audit, now } from '../db.js';
import { requirePerm, requireAnyPerm, requireOperate, requirePrivilege } from '../middleware.js';
import { hasPrivilege } from '../perms.js';
import { emitConfig } from '../realtime.js';
import { ALARM_ICONS, ALARM_SOUNDS, SOUND_MODES } from '../constants.js';
import {
  getAlarm, listAlarms, validateTrigger, activateAlarm, ackEvent, closeEvent, getEvent, listActiveEvents, listHistory, setEventPriority, canSeeEvent, listEventLog, setSubAlarms,
} from '../services/alarms.js';
import { validateRecipients, validateSound, validateTimes, validIcon, validColor, RECIPIENT_MODES, ALARM_KINDS, EXPORT_FORMATS } from '../services/alarmConfig.js';
import {
  changeStatus, takeEvent, releaseEvent, forwardEvent, transferEvent, linkEvents, unlinkEvents, listLinks, similarEvents, SIMILAR_WINDOWS,
  setReminder, deleteReminder, getReminder, listAssignees, listRecipients, addSubEvent,
} from '../services/alarmOps.js';
import { getEventContext } from '../services/alarmContext.js';
import { buildExport, FORMATS as EXPORT_FILE_FORMATS } from '../services/incidentExport.js';

export const alarmsRouter = Router();
export const alarmEventsRouter = Router();

// Definiciones de alarma: las leen los módulos alarms y automations.
const notify = (req, id, action) =>
  emitConfig({ module: 'alarms', entity: 'alarm', id, action, by: req.user.username, rooms: ['alarms', 'automations'] });

const intOrNull = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

function validate(body, cur = null) {
  const name = String(body?.name ?? cur?.name ?? '').trim();
  if (!name) return { error: 'El nombre es requerido.' };
  if (name.length > 120) return { error: 'Nombre demasiado largo.' };
  const priority = body?.priority === undefined ? (cur?.priority ?? 3) : Number(body.priority);
  if (!Number.isInteger(priority) || priority < 1 || priority > 5) return { error: 'Prioridad inválida (1 a 5).' };
  const description = String(body?.description ?? cur?.description ?? '').slice(0, 1000);
  let protocolId = body?.protocolId === undefined ? (cur?.protocolId ?? null) : body.protocolId;
  if (protocolId === '' || protocolId === null) protocolId = null;
  else {
    protocolId = Number(protocolId);
    if (!db.prepare('SELECT 1 FROM protocols WHERE id = ?').get(protocolId)) return { error: 'Protocolo inexistente.' };
  }
  const enabled = body?.enabled === undefined ? (cur ? cur.enabled : true) : !!body.enabled;
  const triggerType = body?.triggerType ?? cur?.triggerType ?? 'manual';
  const t = validateTrigger(triggerType, body?.triggerConfig !== undefined ? body.triggerConfig : cur?.triggerConfig);
  if (t.error) return { error: t.error };
  let cameraIds = body?.cameraIds === undefined ? (cur?.cameraIds ?? []) : body.cameraIds;
  if (cameraIds === null) cameraIds = [];
  if (!Array.isArray(cameraIds) || cameraIds.length > 50) return { error: 'Cámaras inválidas.' };
  cameraIds = [...new Set(cameraIds.map(Number))];
  for (const c of cameraIds) if (!Number.isInteger(c) || !db.prepare('SELECT 1 FROM cameras WHERE id = ?').get(c)) return { error: 'Cámara inexistente.' };

  // Activación manual: por omisión, las alarmas manuales nuevas la admiten (compatibilidad); las demás no.
  const allowManual = body?.allowManual === undefined ? (cur ? cur.allowManual : triggerType === 'manual') : !!body.allowManual;
  const icon = body?.icon === undefined ? (cur?.icon ?? null) : body.icon === '' ? null : body.icon;
  if (!validIcon(icon)) return { error: `Icono inválido (${ALARM_ICONS.join(', ')}).` };
  const color = body?.color === undefined ? (cur?.color ?? null) : body.color === '' ? null : body.color;
  if (!validColor(color)) return { error: 'Color inválido (#RRGGBB).' };
  const sound = validateSound(body?.sound === undefined ? cur?.sound : body.sound);
  if (sound.error) return { error: sound.error };
  let categoryId = body?.categoryId === undefined ? (cur?.categoryId ?? null) : intOrNull(body.categoryId);
  if (categoryId !== null && (!Number.isInteger(categoryId) || !db.prepare('SELECT 1 FROM alarm_categories WHERE id = ?').get(categoryId))) return { error: 'Categoría inexistente.' };
  let autoClose = body?.autoCloseMinutes === undefined ? (cur?.autoCloseMinutes ?? null) : intOrNull(body.autoCloseMinutes);
  if (autoClose !== null && (!Number.isInteger(autoClose) || autoClose < 1 || autoClose > 43200)) return { error: 'Cierre automático inválido (1 a 43200 minutos).' };
  const autoOpen = body?.autoOpen === undefined ? (cur ? cur.autoOpen : false) : !!body.autoOpen;
  const times = validateTimes(body?.times === undefined ? cur?.times : body.times);
  if (times.error) return { error: times.error };
  // Fase 3A: alarmas colaborativas (con subalarmas simples) y exportación automática al cerrar.
  const kind = body?.kind === undefined ? (cur?.kind ?? 'simple') : body.kind;
  if (!ALARM_KINDS.includes(kind)) return { error: 'Tipo de alarma inválido (simple o collaborative).' };
  let subAlarmIds = [];
  if (kind === 'collaborative') {
    const raw = body?.subAlarmIds === undefined ? (cur?.subAlarmIds ?? []) : body.subAlarmIds;
    if (!Array.isArray(raw) || raw.length < 1 || raw.length > 20) return { error: 'Una alarma colaborativa necesita entre 1 y 20 subalarmas (subAlarmIds).' };
    subAlarmIds = [...new Set(raw.map((v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN)))];
    if (subAlarmIds.length !== raw.length) return { error: 'Subalarmas repetidas o inválidas.' };
    for (const sid of subAlarmIds) {
      if (!Number.isInteger(sid)) return { error: 'Subalarma inválida.' };
      if (cur && sid === cur.id) return { error: 'Una alarma colaborativa no puede contenerse a sí misma.' };
      const s = db.prepare('SELECT kind FROM alarms WHERE id = ?').get(sid);
      if (!s) return { error: 'Subalarma inexistente.' };
      if (s.kind !== 'simple') return { error: 'Solo se admiten alarmas simples como subalarmas.' };
    }
    if (cur && cur.kind !== 'collaborative' && db.prepare('SELECT 1 FROM alarm_sub_alarms WHERE child_alarm_id = ?').get(cur.id))
      return { error: 'La alarma es subalarma de una colaborativa: quítela de ahí antes de volverla colaborativa.' };
  }
  const exportOnClose = body?.exportOnClose === undefined ? (cur?.exportOnClose ?? false) : body.exportOnClose;
  if (typeof exportOnClose !== 'boolean') return { error: 'exportOnClose debe ser true o false.' };
  const exportFormat = body?.exportFormat === undefined ? (cur?.exportFormat ?? 'pdf') : body.exportFormat;
  if (!EXPORT_FORMATS.includes(exportFormat)) return { error: `Formato de exportación inválido (${EXPORT_FORMATS.join(', ')}).` };
  let recipientsIn = body?.recipients === undefined ? cur?.recipients : body.recipients;
  // Una alarma colaborativa sin destinatarios propios se despacha por omisión a los roles Supervisor y Administrador.
  if (kind === 'collaborative' && body?.recipients === undefined && (!cur || (cur.kind !== 'collaborative' && cur.recipients.mode === 'everyone'))) {
    const ids = db.prepare(`SELECT id FROM roles WHERE name IN ('Supervisor','Administrador')`).all().map((r) => r.id);
    recipientsIn = { mode: 'roles', roleIds: ids };
  }
  const recipients = validateRecipients(recipientsIn);
  if (recipients.error) return { error: recipients.error };
  return {
    value: {
      name, priority, description, protocolId, enabled, triggerType, triggerConfig: t.config, cameraIds, allowManual, icon, color,
      sound: sound.value, categoryId, autoCloseMinutes: autoClose, autoOpen, times: times.value, recipients: recipients.value,
      kind, subAlarmIds, exportOnClose, exportFormat,
    },
  };
}

const colsOf = (a) => [
  a.name, a.priority, a.description, a.protocolId, a.enabled ? 1 : 0, a.triggerType, a.triggerConfig ? JSON.stringify(a.triggerConfig) : null,
  a.cameraIds.length ? JSON.stringify(a.cameraIds) : null, a.allowManual ? 1 : 0, a.icon, a.color, a.sound.mode === 'none' ? null : JSON.stringify(a.sound),
  a.categoryId, a.autoCloseMinutes, a.autoOpen ? 1 : 0,
  a.times.responseMaxMin || a.times.resolutionMinMin || a.times.resolutionMaxMin ? JSON.stringify(a.times) : null,
  a.recipients.mode === 'everyone' && !a.recipients.autoAssign && !a.recipients.onlyAvailable && a.recipients.fallback.mode == null ? null : JSON.stringify(a.recipients),
  a.kind, a.exportOnClose ? 1 : 0, a.exportFormat,
];

alarmsRouter.get('/', requireAnyPerm(['alarms', 'automations']), (req, res) => res.json(listAlarms()));

// Listas fijas para el editor de tipos de alarma.
alarmsRouter.get('/catalog', requireAnyPerm(['alarms', 'automations']), (req, res) =>
  res.json({ icons: ALARM_ICONS, sounds: ALARM_SOUNDS, soundModes: SOUND_MODES, recipientModes: RECIPIENT_MODES, kinds: ALARM_KINDS, exportFormats: EXPORT_FORMATS })
);

// Alarmas que el usuario puede activar a mano (privilegio 'alarm_manual_trigger' + alarma habilitada con activación manual permitida).
alarmsRouter.get('/manual', (req, res) => {
  if (!hasPrivilege(req.user, 'alarm_manual_trigger')) return res.json([]);
  res.json(
    listAlarms()
      .filter((a) => a.enabled && a.allowManual)
      .map((a) => ({ id: a.id, name: a.name, priority: a.priority, icon: a.icon, color: a.color, categoryId: a.categoryId, category: a.categoryName ?? null }))
  );
});

alarmsRouter.get('/:id', requireAnyPerm(['alarms', 'automations']), (req, res) => {
  const a = getAlarm(req.params.id);
  if (!a) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(a);
});

alarmsRouter.post('/', requirePerm('alarms', 'write'), (req, res) => {
  const v = validate(req.body);
  if (v.error) return res.status(400).json({ error: 'VALIDATION', message: v.error });
  const a = v.value;
  const info = db
    .prepare(
      `INSERT INTO alarms(name, priority, description, protocol_id, enabled, trigger_type, trigger_config, camera_ids, allow_manual, icon, color, sound,
         category_id, auto_close_minutes, auto_open, times, recipients, kind, export_on_close, export_format, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(...colsOf(a), now());
  setSubAlarms(Number(info.lastInsertRowid), a.subAlarmIds);
  audit(req.user.id, 'alarm_created', { id: info.lastInsertRowid, name: a.name, triggerType: a.triggerType });
  notify(req, Number(info.lastInsertRowid), 'created');
  res.status(201).json(getAlarm(info.lastInsertRowid));
});

alarmsRouter.put('/:id', requirePerm('alarms', 'write'), (req, res) => {
  const cur = getAlarm(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  const v = validate(req.body, cur);
  if (v.error) return res.status(400).json({ error: 'VALIDATION', message: v.error });
  const a = v.value;
  db.prepare(
    `UPDATE alarms SET name=?, priority=?, description=?, protocol_id=?, enabled=?, trigger_type=?, trigger_config=?, camera_ids=?, allow_manual=?, icon=?, color=?,
       sound=?, category_id=?, auto_close_minutes=?, auto_open=?, times=?, recipients=?, kind=?, export_on_close=?, export_format=? WHERE id=?`
  ).run(...colsOf(a), cur.id);
  setSubAlarms(cur.id, a.subAlarmIds);
  audit(req.user.id, 'alarm_updated', { id: cur.id, name: a.name, enabled: a.enabled, triggerType: a.triggerType });
  notify(req, cur.id, 'updated');
  res.json(getAlarm(cur.id));
});

alarmsRouter.delete('/:id', requirePerm('alarms', 'write'), (req, res) => {
  const cur = getAlarm(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  db.prepare('DELETE FROM alarms WHERE id = ?').run(cur.id);
  audit(req.user.id, 'alarm_deleted', { id: cur.id, name: cur.name });
  notify(req, cur.id, 'deleted');
  res.json({ ok: true });
});

// Activación manual: privilegio 'alarm_manual_trigger' (Administrador, Supervisor y Operador por defecto), alarma habilitada y con
// activación manual permitida. No exige acceso al módulo Alarmas. Las automatizaciones y protocolos activan alarmas sin este permiso.
alarmsRouter.post('/:id/trigger', requirePrivilege('alarm_manual_trigger'), (req, res) => {
  const alarm = getAlarm(req.params.id);
  if (!alarm) return res.status(404).json({ error: 'NOT_FOUND' });
  const raw = req.body?.comment ?? req.body?.detail;
  if (raw !== undefined && raw !== null && (typeof raw !== 'string' || raw.length > 500))
    return res.status(400).json({ error: 'VALIDATION', message: 'El comentario debe ser texto de hasta 500 caracteres.' });
  const comment = typeof raw === 'string' ? raw.trim() : '';
  let deviceId = null;
  if (req.body?.deviceId !== undefined && req.body.deviceId !== null && req.body.deviceId !== '') {
    deviceId = Number(req.body.deviceId);
    if (!Number.isInteger(deviceId) || !db.prepare('SELECT 1 FROM devices WHERE id = ?').get(deviceId)) return res.status(400).json({ error: 'VALIDATION', message: 'Dispositivo inexistente.' });
  }
  let mapId = null;
  if (req.body?.mapId !== undefined && req.body.mapId !== null && req.body.mapId !== '') {
    mapId = Number(req.body.mapId);
    if (!Number.isInteger(mapId) || !db.prepare('SELECT 1 FROM maps WHERE id = ?').get(mapId)) return res.status(400).json({ error: 'VALIDATION', message: 'Mapa inexistente.' });
  }
  if (!alarm.allowManual) return res.status(403).json({ error: 'MANUAL_NOT_ALLOWED', message: 'Esta alarma no admite activación manual.' });
  const r = activateAlarm(alarm.id, { source: 'manual', by: req.user.username, userId: req.user.id, detail: comment || 'Activación manual', deviceId, mapId });
  if (r.error) return res.status(r.status).json({ error: r.error, message: r.message, event: r.event });
  audit(req.user.id, 'alarm_manual_trigger', { eventId: r.event.id, alarmId: alarm.id, name: alarm.name, by: req.user.username, comment: comment || undefined, deviceId: deviceId ?? undefined });
  res.status(201).json(r.event);
});

// ---------------------------------------------------------------------------------------------------------------------
// Eventos (incidentes)
// ---------------------------------------------------------------------------------------------------------------------
alarmEventsRouter.get('/active', requirePerm('alarms', 'read'), (req, res) => res.json(listActiveEvents(req.user)));

alarmEventsRouter.get('/history', requirePerm('alarms', 'read'), (req, res) => {
  res.json(listHistory(Math.min(500, Math.max(1, parseInt(req.query.limit) || 100)), req.user));
});

// Usuarios a los que se puede reenviar/transferir (con su estado de conexión).
alarmEventsRouter.get('/assignees', requirePerm('alarms', 'read'), (req, res) => res.json(listAssignees()));

/** Carga el evento si existe y el usuario puede verlo; si no, responde 404. */
function visibleEvent(req, res) {
  const id = Number(req.params.id);
  const e = Number.isInteger(id) ? getEvent(id) : null;
  if (!e || !canSeeEvent(req.user, e)) {
    res.status(404).json({ error: 'NOT_FOUND' });
    return null;
  }
  return e;
}

alarmEventsRouter.get('/:id', requirePerm('alarms', 'read'), (req, res) => {
  const e = visibleEvent(req, res);
  if (e) res.json(e);
});

alarmEventsRouter.get('/:id/context', requirePerm('alarms', 'read'), (req, res) => {
  if (!visibleEvent(req, res)) return;
  const c = getEventContext(Number(req.params.id), req.user);
  if (!c) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(c);
});

alarmEventsRouter.get('/:id/log', requirePerm('alarms', 'read'), (req, res) => {
  if (visibleEvent(req, res)) res.json(listEventLog(Number(req.params.id)));
});

// Exportar el incidente: ?format=xml|pdf|html|zip (por omisión pdf). Privilegio 'export_incident' + visibilidad del incidente.
alarmEventsRouter.get('/:id/export', requirePerm('alarms', 'read'), requirePrivilege('export_incident'), async (req, res) => {
  const ev = visibleEvent(req, res);
  if (!ev) return;
  const format = req.query.format === undefined ? 'pdf' : String(req.query.format);
  if (!EXPORT_FILE_FORMATS.includes(format)) return res.status(400).json({ error: 'VALIDATION', message: `Formato inválido (${EXPORT_FILE_FORMATS.join(', ')}).` });
  let out;
  try {
    out = await buildExport(ev.id, format, { exportedBy: req.user.username });
  } catch (e) {
    if (e.code === 'TOO_LARGE') return res.status(413).json({ error: 'TOO_LARGE', message: e.message });
    throw e;
  }
  audit(req.user.id, 'alarm_event_export', { eventId: ev.id, format, by: req.user.username, to: 'download', file: out.filename });
  res
    .status(200)
    .set({
      'Content-Type': out.mime,
      'Content-Disposition': `attachment; filename="${out.filename}"`,
      'Content-Length': String(out.buffer.length),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    .send(out.buffer);
});

alarmEventsRouter.get('/:id/recipients', requirePerm('alarms', 'read'), (req, res) => {
  if (visibleEvent(req, res)) res.json(listRecipients(Number(req.params.id)));
});

alarmEventsRouter.get('/:id/links', requirePerm('alarms', 'read'), (req, res) => {
  if (visibleEvent(req, res)) res.json(listLinks(Number(req.params.id), req.user));
});

alarmEventsRouter.get('/:id/similar', requirePerm('alarms', 'read'), (req, res) => {
  const w = req.query.window === undefined ? 'day' : String(req.query.window);
  if (!SIMILAR_WINDOWS.includes(w)) return res.status(400).json({ error: 'VALIDATION', message: `Ventana inválida (${SIMILAR_WINDOWS.join(', ')}).` });
  const r = similarEvents(Number(req.params.id), w, req.user);
  if (r.error) return res.status(r.status).json({ error: r.error, message: r.message });
  res.json(r.events);
});

alarmEventsRouter.get('/:id/reminder', requirePerm('alarms', 'read'), (req, res) => {
  if (visibleEvent(req, res)) res.json(getReminder(Number(req.params.id)));
});

const reply = (res, r) => {
  if (r.error) {
    const { status, ...body } = r;
    return res.status(status).json(body);
  }
  if (r.status === 202) return res.status(202).json(r.request);
  return res.json(r.event);
};

/** Acciones sobre un incidente: exigen poder operar alarmas y ver el incidente. */
const act = (fn) => (req, res) => {
  if (!visibleEvent(req, res)) return;
  reply(res, fn(Number(req.params.id), req));
};

alarmEventsRouter.post('/:id/ack', requireOperate('alarms'), act((id, req) => ackEvent(id, req.user.username, req.user.id, { user: req.user })));
alarmEventsRouter.post(
  '/:id/close',
  requireOperate('alarms'),
  act((id, req) =>
    closeEvent(id, req.user.username, req.user.id, { force: req.body?.force === true, reason: typeof req.body?.reason === 'string' ? req.body.reason : '', user: req.user })
  )
);
alarmEventsRouter.post(
  '/:id/priority',
  requireOperate('alarms'),
  requirePrivilege('change_priority'),
  act((id, req) => setEventPriority(id, Number(req.body?.priority), { by: req.user.username, userId: req.user.id }))
);

// Cambio de estado: { status, reason?, holdMinutes?, force? }
alarmEventsRouter.post(
  '/:id/status',
  requireOperate('alarms'),
  act((id, req) => {
    const b = req.body ?? {};
    if (typeof b.status !== 'string') return { status: 400, error: 'VALIDATION', message: 'Indique el estado (status).' };
    if (b.reason !== undefined && typeof b.reason !== 'string') return { status: 400, error: 'VALIDATION', message: 'El motivo debe ser texto.' };
    return changeStatus(id, b.status, { by: req.user.username, userId: req.user.id, user: req.user, reason: b.reason ?? '', holdMinutes: b.holdMinutes, force: b.force === true });
  })
);

alarmEventsRouter.post('/:id/take', requireOperate('alarms'), act((id, req) => takeEvent(id, req.user, { force: req.body?.force === true })));
alarmEventsRouter.post('/:id/release', requireOperate('alarms'), act((id, req) => releaseEvent(id, req.user)));
alarmEventsRouter.post('/:id/forward', requireOperate('alarms'), act((id, req) => forwardEvent(id, req.user, { userIds: req.body?.userIds ?? [], roleIds: req.body?.roleIds ?? [] })));
alarmEventsRouter.post(
  '/:id/transfer',
  requireOperate('alarms'),
  act((id, req) => transferEvent(id, req.user, { userId: req.body?.userId ?? null, roleId: req.body?.roleId ?? null, consent: req.body?.consent === true }))
);

// Agrega un subincidente a un incidente colaborativo: { alarmId } (dueño del padre o privilegio alarm_manual_trigger). Devuelve el hijo.
alarmEventsRouter.post('/:id/sub-events', requireOperate('alarms'), (req, res) => {
  if (!visibleEvent(req, res)) return;
  const raw = req.body?.alarmId;
  if (!(typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '')) || !Number.isInteger(Number(raw)))
    return res.status(400).json({ error: 'VALIDATION', message: 'Indique la alarma del subincidente (alarmId).' });
  const r = addSubEvent(Number(req.params.id), Number(raw), { by: req.user.username, userId: req.user.id, user: req.user });
  if (r.error) return res.status(r.status).json({ error: r.error, message: r.message, privilege: r.privilege });
  res.status(201).json(r.event);
});

const linkReply = (res, r) => (r.error ? res.status(r.status).json({ error: r.error, message: r.message, privilege: r.privilege }) : res.json(r.links));
alarmEventsRouter.post('/:id/links/:otherId', requireOperate('alarms'), (req, res) => {
  if (visibleEvent(req, res)) linkReply(res, linkEvents(Number(req.params.id), Number(req.params.otherId), req.user));
});
alarmEventsRouter.delete('/:id/links/:otherId', requireOperate('alarms'), (req, res) => {
  if (visibleEvent(req, res)) linkReply(res, unlinkEvents(Number(req.params.id), Number(req.params.otherId), req.user));
});

alarmEventsRouter.put('/:id/reminder', requireOperate('alarms'), (req, res) => {
  if (!visibleEvent(req, res)) return;
  const r = setReminder(Number(req.params.id), req.user, req.body);
  if (r.error) return res.status(r.status).json({ error: r.error, message: r.message, privilege: r.privilege });
  res.json(r.reminder);
});
alarmEventsRouter.delete('/:id/reminder', requireOperate('alarms'), (req, res) => {
  if (!visibleEvent(req, res)) return;
  const r = deleteReminder(Number(req.params.id), req.user);
  if (r.error) return res.status(r.status).json({ error: r.error, message: r.message, privilege: r.privilege });
  res.json({ ok: true });
});
