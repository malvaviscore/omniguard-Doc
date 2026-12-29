import { Router } from 'express';
import { hash as hashPassword } from '../services/passwordHash.js';
import { checkPassword } from '../services/passwordPolicy.js';
import { db, audit, now } from '../db.js';
import { config } from '../config.js';
import crypto from 'node:crypto';
import { requireAnyPerm, requireOperate, requirePrivilege } from '../middleware.js';
import { hasPerm, canOperate } from '../perms.js';
import { validateIntercomConfig, readConfig, writeConfig, publicConfig, randomSipSecret, parseSipPassword } from '../services/telephony/intercomConfig.js';
import { syncIntercom, removeIntercom } from '../services/telephony/index.js';
import { emitDeviceUpdate, emitDeviceConfig } from '../realtime.js';
import { sendOutput, OUTPUT_ACTIONS } from '../outputs.js';
import { DOOR_ACTIONS, lockOutputOf, setDoorMode, recordManualDoor } from '../services/door.js';
import { purgeMapRefs } from '../services/mapRefs.js';
import { parseDeviceIcon } from '../deviceIcons.js';
import { getInputStates, getLastCommands, getOutputStates, forgetDevice } from '../services/ioConfig.js';
import { isModuleEnabled } from '../services/modules.js';
import { moduleDisabled } from './modules.js';

const router = Router();

const CATEGORIES = ['generic', 'access', 'intercom'];
// Los NVR (category 'nvr') son filas espejo de nvr_nodes: se crean, editan y borran por /api/nvr.
const NVR_MANAGED = { error: 'USE_NVR_API', message: 'Los NVR se administran desde «Agregar NVR» (/api/nvr).' };
const moduleFor = (category) => (category === 'access' ? 'access' : 'devices');
const READERS = ['monitor', 'devices', 'access', 'alarms', 'automations'];

const COLS = `id, name, type, location, mqtt_username AS mqttUsername, status,
  last_payload AS lastPayload, last_seen AS lastSeen, created_at AS createdAt,
  ack_at AS ackAt, ack_by AS ackBy, category, kind, info_payload AS infoPayload,
  info_at AS infoAt, firmware, inputs, outputs, io_config AS ioConfig,
  icon, door_mode AS doorMode, door_mode_by AS doorModeBy, door_mode_at AS doorModeAt, group_id AS groupId, config,
  (SELECT n.id FROM nvr_nodes n WHERE n.device_id = devices.id) AS nvrId,
  (SELECT g.name FROM device_groups g WHERE g.id = devices.group_id) AS groupName`;

const parseJson = (s) => {
  if (s == null) return null;
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
};

export function shapeDevice(d) {
  if (!d) return d;
  // `config` (intercomunicadores) nunca incluye la contraseña SIP: solo `hasSipSecret`.
  const cfg = parseJson(d.config);
  return {
    ...d,
    lastPayload: parseJson(d.lastPayload),
    infoPayload: parseJson(d.infoPayload),
    ioConfig: parseJson(d.ioConfig),
    config: cfg && typeof cfg === 'object' ? publicConfig(cfg) : null,
  };
}
export const getDevice = (id) => shapeDevice(db.prepare(`SELECT ${COLS} FROM devices WHERE id = ?`).get(id));

// Quien solo lee "access" ve únicamente dispositivos de Control de Acceso; el resto de los lectores ve todos.
const FULL_READERS = READERS.filter((m) => m !== 'access');
const seesAll = (user) => FULL_READERS.some((m) => hasPerm(user, m, 'read'));
export const canSeeDevice = (user, d) => !!d && (seesAll(user) || d.category === 'access');

router.get('/', requireAnyPerm(READERS), (req, res) => {
  const sql = seesAll(req.user)
    ? `SELECT ${COLS} FROM devices ORDER BY name`
    : `SELECT ${COLS} FROM devices WHERE category = 'access' ORDER BY name`;
  res.json(db.prepare(sql).all().map(shapeDevice));
});

router.get('/:id', requireAnyPerm(READERS), (req, res) => {
  const d = getDevice(req.params.id);
  if (!canSeeDevice(req.user, d)) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(d);
});

// Estado actual conocido: entradas (último evento) y salidas (último comando enviado; el dispositivo no reporta su estado).
router.get('/:id/io-state', requireAnyPerm(READERS), (req, res) => {
  const d = getDevice(req.params.id);
  if (!canSeeDevice(req.user, d)) return res.status(404).json({ error: 'NOT_FOUND' });
  const inputs = {};
  const inputsDetail = {};
  // Respaldo: último evento guardado por entrada (sobrevive a reinicios del servidor).
  const rows = db
    .prepare(
      `SELECT input, state, reason, ts FROM access_events WHERE id IN
         (SELECT MAX(id) FROM access_events WHERE device_id = ? GROUP BY input)`
    )
    .all(d.id);
  for (const r of rows) inputsDetail[r.input] = { state: r.state, reason: r.reason, ts: r.ts };
  Object.assign(inputsDetail, getInputStates(d.id));
  for (const [n, v] of Object.entries(inputsDetail)) inputs[n] = v.state;
  const outputs = {};
  for (const [n, v] of Object.entries(getLastCommands(d.id))) outputs[n] = { lastCommand: v.action, ts: v.ts };
  for (const [n, v] of Object.entries(getOutputStates(d.id))) outputs[n] = { ...(outputs[n] ?? {}), state: v.state, stateTs: v.ts };
  for (const o of Object.values(outputs)) o.state ??= null;
  res.json({ inputs, inputsDetail, outputs });
});

router.get('/:id/history',requireAnyPerm(READERS), (req, res) => {
  const limit = Math.min(1000, Math.max(1, parseInt(req.query.limit) || 100));
  if (!canSeeDevice(req.user, db.prepare('SELECT category FROM devices WHERE id = ?').get(req.params.id)))
    return res.status(404).json({ error: 'NOT_FOUND' });
  const rows = db
    .prepare('SELECT id, status, payload, ts FROM device_health_log WHERE device_id = ? ORDER BY id DESC LIMIT ?')
    .all(req.params.id, limit);
  res.json(rows.map((r) => ({ ...r, payload: parseJson(r.payload) })));
});

// Reconocer alarma de dispositivo: Administrador y Operador (o quien tenga write en monitoreo).
router.post('/:id/ack', requireOperate('monitor'), (req, res) => {
  const d = getDevice(req.params.id);
  if (!d) return res.status(404).json({ error: 'NOT_FOUND' });
  if (d.status !== 'alarm' && d.status !== 'fault')
    return res.status(409).json({ error: 'NOTHING_TO_ACK', message: 'El dispositivo no tiene alarmas activas.' });
  db.prepare('UPDATE devices SET ack_at = ?, ack_by = ? WHERE id = ?').run(now(), req.user.username, d.id);
  db.prepare('INSERT INTO device_health_log(device_id, status, payload, ts) VALUES (?,?,?,?)').run(
    d.id,
    d.status,
    JSON.stringify({ event: 'ack', by: req.user.username }),
    now()
  );
  audit(req.user.id, 'alarm_ack', { deviceId: d.id, name: d.name, status: d.status });
  const updated = getDevice(d.id);
  emitDeviceUpdate(updated);
  res.json(updated);
});

// Comando de salida (MQTT .../commands). Requiere poder "operar" el módulo del dispositivo:
// Administrador/Operador con al menos read, o cualquier usuario con write (ver perms.canOperate).
router.post('/:id/command', async (req, res) => {
  const d = getDevice(req.params.id);
  if (!d) return res.status(404).json({ error: 'NOT_FOUND' });
  if (d.category === 'access' && !isModuleEnabled('access')) return moduleDisabled(res, 'access');
  if (!canOperate(req.user, moduleFor(d.category)))
    return res.status(403).json({ error: 'FORBIDDEN', message: 'No tiene permiso para esta acción.' });
  const output = Number(req.body?.output);
  const action = String(req.body?.action ?? '');
  if (!Number.isInteger(output) || output < 1 || output > 1024)
    return res.status(400).json({ error: 'VALIDATION', message: 'Salida inválida (entero >= 1).' });
  if (d.outputs != null && output > d.outputs)
    return res.status(400).json({ error: 'VALIDATION', message: `El dispositivo tiene ${d.outputs} salidas.` });
  if (!OUTPUT_ACTIONS.includes(action))
    return res.status(400).json({ error: 'VALIDATION', message: 'Acción inválida (on, off, pulse).' });
  try {
    const payload = await sendOutput(d.id, output, action);
    audit(req.user.id, 'device_command', { deviceId: d.id, name: d.name, output, action });
    res.json({ ok: true, topic: `omnicontrol/devices/${d.id}/commands`, payload: JSON.parse(payload) });
  } catch (e) {
    res.status(502).json({ error: 'MQTT_ERROR', message: e.message });
  }
});

// Estado de la puerta (solo dispositivos de acceso): open (pulso), release (liberar), lock (bloquear), normal.
router.post('/:id/door', async (req, res) => {
  const d = getDevice(req.params.id);
  if (!d) return res.status(404).json({ error: 'NOT_FOUND' });
  if (d.category === 'access' && !isModuleEnabled('access')) return moduleDisabled(res, 'access');
  if (!canOperate(req.user, moduleFor(d.category)))
    return res.status(403).json({ error: 'FORBIDDEN', message: 'No tiene permiso para esta acción.' });
  if (d.category !== 'access')
    return res.status(400).json({ error: 'VALIDATION', message: 'Solo los dispositivos de control de acceso tienen puerta.' });
  const action = String(req.body?.action ?? '');
  if (!DOOR_ACTIONS.includes(action))
    return res.status(400).json({ error: 'VALIDATION', message: 'Acción inválida (open, release, lock, normal).' });
  if (action === 'open' && d.doorMode === 'locked')
    return res.status(409).json({ error: 'DOOR_LOCKED', message: 'La puerta está bloqueada.' });
  const output = lockOutputOf(d.id);
  try {
    if (action === 'open') {
      if (d.doorMode !== 'released') await sendOutput(d.id, output, 'pulse'); // liberada: ya está abierta (un pulso la cerraría)
    } else {
      await sendOutput(d.id, output, action === 'release' ? 'on' : 'off');
      setDoorMode(d.id, action === 'release' ? 'released' : action === 'lock' ? 'locked' : 'normal', req.user.username);
    }
  } catch (e) {
    return res.status(502).json({ error: 'MQTT_ERROR', message: e.message });
  }
  audit(req.user.id, `door_${action}`, { deviceId: d.id, name: d.name, output });
  recordManualDoor(d, action, req.user.username);
  const updated = getDevice(d.id);
  if (action !== 'open') emitDeviceUpdate(updated);
  res.json(updated);
});

function validate(body, { creating }) {
  const name = String(body?.name ?? '').trim();
  if (!name) return 'El nombre es requerido.';
  if (name.length > 120) return 'Nombre demasiado largo.';
  const u = String(body?.mqttUsername ?? '').trim();
  if (creating && !u) return 'Usuario MQTT requerido.';
  if (u && !/^[A-Za-z0-9._-]+$/.test(u)) return 'Usuario MQTT: solo letras, números, . _ -';
  // Solo se revisa una contraseña que se envía: las guardadas siguen sirviendo.
  if (creating || body.mqttPassword) {
    const weak = checkPassword(body.mqttPassword);
    if (weak) return `Contraseña MQTT: ${weak}`;
  }
  return null;
}

const forbid = (res) => res.status(403).json({ error: 'FORBIDDEN', message: 'No tiene permiso para esta acción.' });

/** Alta de un intercomunicador SIP: no usa MQTT (credenciales internas aleatorias); la contraseña SIP es la escrita
 * (`sipPassword`) o una generada, que se devuelve una sola vez. */
async function createIntercom(req, res) {
  const name = String(req.body?.name ?? '').trim();
  if (!name) return res.status(400).json({ error: 'VALIDATION', message: 'El nombre es requerido.' });
  if (name.length > 120) return res.status(400).json({ error: 'VALIDATION', message: 'Nombre demasiado largo.' });
  const cv = validateIntercomConfig(req.body?.config, {});
  if (cv.error) return res.status(400).json({ error: 'VALIDATION', message: cv.error });
  const ic = parseDeviceIcon(req.body?.icon);
  if (ic.error) return res.status(400).json({ error: 'VALIDATION', message: ic.error });
  const pw = parseSipPassword(req.body?.sipPassword, cv.value.extension);
  if (pw.error) return res.status(400).json({ error: 'VALIDATION', message: pw.error });
  const { type = '', location = '' } = req.body;
  const secret = pw.value ?? randomSipSecret();
  const hash = await hashPassword(crypto.randomBytes(24).toString('hex'), 4); // credencial MQTT inutilizable
  const id = Number(
    db
      .prepare(
        `INSERT INTO devices(name, type, location, mqtt_username, mqtt_password_hash, status, created_at, category, icon)
         VALUES (?,?,?,?,?,'unknown',?,'intercom',?)`
      )
      .run(name, String(type).trim(), String(location).trim(), `sip-${crypto.randomBytes(6).toString('hex')}`, hash, now(), ic.skip ? null : ic.value).lastInsertRowid
  );
  writeConfig(id, cv.value, { secretPlain: secret });
  audit(req.user.id, 'device_created', { id, name, category: 'intercom', extension: cv.value.extension, icon: ic.skip ? null : ic.value });
  const d = getDevice(id);
  emitDeviceUpdate(d);
  emitDeviceConfig(d, 'created', req.user.username);
  syncIntercom(id).catch(() => {});
  return res.status(201).json(pw.value ? d : { ...d, sipSecretPlain: secret });
}

// Cambia la contraseña SIP de un intercomunicador por la escrita (`password`) o por una generada, que se devuelve una sola vez.
router.post('/:id/sip-secret', requirePrivilege('manage_telephony'), async (req, res) => {
  const cur = getDevice(req.params.id);
  if (!cur || cur.category !== 'intercom') return res.status(404).json({ error: 'NOT_FOUND' });
  const { sipSecret, ...cfg } = readConfig(cur.id);
  const pw = parseSipPassword(req.body?.password, cfg.extension);
  if (pw.error) return res.status(400).json({ error: 'VALIDATION', message: pw.error });
  const secret = pw.value ?? randomSipSecret();
  writeConfig(cur.id, cfg, { secretPlain: secret });
  audit(req.user.id, 'sip_secret_regenerated', { deviceId: cur.id, name: cur.name, ...(pw.value ? { manual: true } : {}) });
  syncIntercom(cur.id).catch(() => {});
  res.json({ ok: true, extension: cfg.extension, ...(pw.value ? {} : { sipSecretPlain: secret }) });
});

router.post('/', async (req, res) => {
  const category = req.body?.category ?? 'generic';
  if (!CATEGORIES.includes(category))
    return res.status(400).json({ error: 'VALIDATION', message: 'Categoría inválida (generic|access|intercom).' });
  if (!hasPerm(req.user, moduleFor(category), 'write')) return forbid(res);
  if (category === 'intercom' && !isModuleEnabled('telephony')) return moduleDisabled(res, 'telephony');
  if (category === 'intercom') return createIntercom(req, res);
  const err = validate(req.body, { creating: true });
  if (err) return res.status(400).json({ error: 'VALIDATION', message: err });
  const ic = parseDeviceIcon(req.body?.icon);
  if (ic.error) return res.status(400).json({ error: 'VALIDATION', message: ic.error });
  const { name, type = '', location = '', mqttUsername, mqttPassword } = req.body;
  if (db.prepare('SELECT 1 FROM devices WHERE mqtt_username = ?').get(mqttUsername.trim()))
    return res.status(409).json({ error: 'DUPLICATE', message: 'El usuario MQTT ya existe.' });
  const hash = await hashPassword(mqttPassword, config.bcryptCost);
  const info = db
    .prepare(
      `INSERT INTO devices(name, type, location, mqtt_username, mqtt_password_hash, status, created_at, category, icon)
       VALUES (?,?,?,?,?,'unknown',?,?,?)`
    )
    .run(name.trim(), String(type).trim(), String(location).trim(), mqttUsername.trim(), hash, now(), category, ic.skip ? null : ic.value);
  audit(req.user.id, 'device_created', { id: info.lastInsertRowid, name, mqttUsername, category, icon: ic.skip ? null : ic.value });
  const d = getDevice(info.lastInsertRowid);
  emitDeviceUpdate(d);
  emitDeviceConfig(d, 'created', req.user.username);
  res.status(201).json(d);
});

router.put('/:id', async (req, res) => {
  const cur = getDevice(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  if (!hasPerm(req.user, moduleFor(cur.category), 'write')) return forbid(res);
  if (cur.category === 'nvr') return res.status(409).json(NVR_MANAGED);
  const intercom = cur.category === 'intercom';
  // Intercomunicador: el usuario/contraseña MQTT son internos y no se modifican desde la API.
  const body = { ...req.body, mqttUsername: intercom ? cur.mqttUsername : (req.body?.mqttUsername ?? cur.mqttUsername) };
  if (intercom) delete body.mqttPassword;
  const err = validate(body, { creating: false });
  if (err) return res.status(400).json({ error: 'VALIDATION', message: err });
  const ic = parseDeviceIcon(req.body?.icon);
  if (ic.error) return res.status(400).json({ error: 'VALIDATION', message: ic.error });
  let newCfg = null;
  const prevExt = intercom ? readConfig(cur.id)?.extension ?? null : null;
  if (intercom && req.body?.config !== undefined) {
    const { sipSecret, ...current } = readConfig(cur.id);
    const cv = validateIntercomConfig(req.body.config, { deviceId: cur.id, current });
    if (cv.error) return res.status(400).json({ error: 'VALIDATION', message: cv.error });
    newCfg = cv.value;
  }
  const mqttUsername = body.mqttUsername.trim();
  // Se calcula antes de guardar nada: si la verificación está ocupada no queda una modificación a medias.
  const newHash = body.mqttPassword ? await hashPassword(body.mqttPassword, config.bcryptCost) : null;
  if (db.prepare('SELECT 1 FROM devices WHERE mqtt_username = ? AND id != ?').get(mqttUsername, cur.id))
    return res.status(409).json({ error: 'DUPLICATE', message: 'El usuario MQTT ya existe.' });
  db.prepare('UPDATE devices SET name=?, type=?, location=?, mqtt_username=? WHERE id=?').run(
    body.name.trim(),
    String(body.type ?? cur.type).trim(),
    String(body.location ?? cur.location).trim(),
    mqttUsername,
    cur.id
  );
  if (!ic.skip) db.prepare('UPDATE devices SET icon=? WHERE id=?').run(ic.value, cur.id);
  let passwordChanged = false;
  if (newHash) {
    db.prepare('UPDATE devices SET mqtt_password_hash=? WHERE id=?').run(newHash, cur.id);
    passwordChanged = true;
  }
  if (newCfg) writeConfig(cur.id, newCfg);
  audit(req.user.id, 'device_updated', { id: cur.id, name: body.name, mqttPasswordChanged: passwordChanged, ...(ic.skip ? {} : { icon: ic.value }) });
  if (newCfg) syncIntercom(cur.id, { previousExtension: prevExt }).catch(() => {});
  const d = getDevice(cur.id);
  emitDeviceUpdate(d);
  emitDeviceConfig(d, 'updated', req.user.username);
  res.json(d);
});

router.delete('/:id', (req, res) => {
  const cur = getDevice(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  if (!hasPerm(req.user, moduleFor(cur.category), 'write')) return forbid(res);
  if (cur.category === 'nvr') return res.status(409).json(NVR_MANAGED);
  const ext = cur.category === 'intercom' ? readConfig(cur.id)?.extension : null;
  db.prepare('DELETE FROM devices WHERE id = ?').run(cur.id);
  if (ext) removeIntercom(ext).catch(() => {});
  forgetDevice(cur.id);
  purgeMapRefs('device', cur.id, req.user.username);
  audit(req.user.id, 'device_deleted', { id: cur.id, name: cur.name, category: cur.category });
  emitDeviceUpdate(cur, 'device:removed');
  emitDeviceConfig(cur, 'deleted', req.user.username);
  res.json({ ok: true });
});

export default router;
