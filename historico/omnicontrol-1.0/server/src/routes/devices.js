import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { db, audit, now } from '../db.js';
import { config } from '../config.js';
import { requireRole, ADMIN, OPERATOR } from '../middleware.js';
import { emitDeviceUpdate } from '../realtime.js';

const router = Router();

const COLS = `id, name, type, location, mqtt_username AS mqttUsername, status,
  last_payload AS lastPayload, last_seen AS lastSeen, created_at AS createdAt,
  ack_at AS ackAt, ack_by AS ackBy`;

export function shapeDevice(d) {
  if (!d) return d;
  let payload = d.lastPayload;
  try {
    payload = payload ? JSON.parse(payload) : null;
  } catch {
    /* se deja como texto */
  }
  return { ...d, lastPayload: payload };
}
export const getDevice = (id) => shapeDevice(db.prepare(`SELECT ${COLS} FROM devices WHERE id = ?`).get(id));

router.get('/', (req, res) => {
  res.json(db.prepare(`SELECT ${COLS} FROM devices ORDER BY name`).all().map(shapeDevice));
});

router.get('/:id', (req, res) => {
  const d = getDevice(req.params.id);
  if (!d) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(d);
});

router.get('/:id/history', (req, res) => {
  const limit = Math.min(1000, Math.max(1, parseInt(req.query.limit) || 100));
  if (!db.prepare('SELECT 1 FROM devices WHERE id = ?').get(req.params.id))
    return res.status(404).json({ error: 'NOT_FOUND' });
  const rows = db
    .prepare('SELECT id, status, payload, ts FROM device_health_log WHERE device_id = ? ORDER BY id DESC LIMIT ?')
    .all(req.params.id, limit);
  res.json(
    rows.map((r) => {
      let payload = r.payload;
      try {
        payload = payload ? JSON.parse(payload) : null;
      } catch {
        /* texto */
      }
      return { ...r, payload };
    })
  );
});

router.post('/:id/ack', requireRole(ADMIN, OPERATOR), (req, res) => {
  const d = getDevice(req.params.id);
  if (!d) return res.status(404).json({ error: 'NOT_FOUND' });
  if (d.status !== 'alarm' && d.status !== 'fault')
    return res.status(409).json({ error: 'NOTHING_TO_ACK', message: 'El dispositivo no tiene alarmas activas.' });
  db.prepare('UPDATE devices SET ack_at = ?, ack_by = ? WHERE id = ?').run(now(), req.user.username, d.id);
  audit(req.user.id, 'alarm_ack', { deviceId: d.id, name: d.name, status: d.status });
  const updated = getDevice(d.id);
  emitDeviceUpdate(updated);
  res.json(updated);
});

function validate(body, { creating }) {
  const name = String(body?.name ?? '').trim();
  if (!name) return 'El nombre es requerido.';
  const u = String(body?.mqttUsername ?? '').trim();
  if (creating && !u) return 'Usuario MQTT requerido.';
  if (u && !/^[A-Za-z0-9._-]+$/.test(u)) return 'Usuario MQTT: solo letras, números, . _ -';
  if (creating && (typeof body.mqttPassword !== 'string' || body.mqttPassword.length < 8))
    return 'Contraseña MQTT: mínimo 8 caracteres.';
  if (!creating && body.mqttPassword && body.mqttPassword.length < 8)
    return 'Contraseña MQTT: mínimo 8 caracteres.';
  return null;
}

router.post('/', requireRole(ADMIN), async (req, res) => {
  const err = validate(req.body, { creating: true });
  if (err) return res.status(400).json({ error: 'VALIDATION', message: err });
  const { name, type = '', location = '', mqttUsername, mqttPassword } = req.body;
  if (db.prepare('SELECT 1 FROM devices WHERE mqtt_username = ?').get(mqttUsername.trim()))
    return res.status(409).json({ error: 'DUPLICATE', message: 'El usuario MQTT ya existe.' });
  const hash = await bcrypt.hash(mqttPassword, config.bcryptCost);
  const info = db
    .prepare(
      `INSERT INTO devices(name, type, location, mqtt_username, mqtt_password_hash, status, created_at)
       VALUES (?,?,?,?,?,'unknown',?)`
    )
    .run(name.trim(), String(type).trim(), String(location).trim(), mqttUsername.trim(), hash, now());
  audit(req.user.id, 'device_created', { id: info.lastInsertRowid, name, mqttUsername });
  const d = getDevice(info.lastInsertRowid);
  emitDeviceUpdate(d);
  res.status(201).json(d);
});

router.put('/:id', requireRole(ADMIN), async (req, res) => {
  const cur = getDevice(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  const body = { ...req.body, mqttUsername: req.body?.mqttUsername ?? cur.mqttUsername };
  const err = validate(body, { creating: false });
  if (err) return res.status(400).json({ error: 'VALIDATION', message: err });
  const mqttUsername = body.mqttUsername.trim();
  if (db.prepare('SELECT 1 FROM devices WHERE mqtt_username = ? AND id != ?').get(mqttUsername, cur.id))
    return res.status(409).json({ error: 'DUPLICATE', message: 'El usuario MQTT ya existe.' });
  db.prepare('UPDATE devices SET name=?, type=?, location=?, mqtt_username=? WHERE id=?').run(
    body.name.trim(),
    String(body.type ?? cur.type).trim(),
    String(body.location ?? cur.location).trim(),
    mqttUsername,
    cur.id
  );
  let passwordChanged = false;
  if (body.mqttPassword) {
    const hash = await bcrypt.hash(body.mqttPassword, config.bcryptCost);
    db.prepare('UPDATE devices SET mqtt_password_hash=? WHERE id=?').run(hash, cur.id);
    passwordChanged = true;
  }
  audit(req.user.id, 'device_updated', { id: cur.id, name: body.name, mqttPasswordChanged: passwordChanged });
  const d = getDevice(cur.id);
  emitDeviceUpdate(d);
  res.json(d);
});

router.delete('/:id', requireRole(ADMIN), (req, res) => {
  const cur = getDevice(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  db.prepare('DELETE FROM devices WHERE id = ?').run(cur.id);
  audit(req.user.id, 'device_deleted', { id: cur.id, name: cur.name });
  emitDeviceUpdate(cur, 'device:removed');
  res.json({ ok: true });
});

export default router;
