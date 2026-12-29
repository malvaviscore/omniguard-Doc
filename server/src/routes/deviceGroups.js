// Grupos de dispositivos (un nivel, sin subgrupos). Agrupan equipos MQTT (devices) y cámaras (cameras); sin grupo = group_id NULL.
import { Router } from 'express';
import { db, audit, now } from '../db.js';
import { requireAnyPerm, requirePerm } from '../middleware.js';
import { hasPerm } from '../perms.js';
import { emitConfig, emitDeviceUpdate } from '../realtime.js';
import { getDevice } from './devices.js';

const router = Router();

const moduleFor = (category) => (category === 'access' ? 'access' : 'devices');
const READ_ROOMS = ['devices', 'video', 'monitor', 'access'];
const MAX_MOVE = 500;

const forbid = (res, message = 'No tiene permiso para esta acción.') => res.status(403).json({ error: 'FORBIDDEN', message });
const bad = (res, message) => res.status(400).json({ error: 'VALIDATION', message });

const getGroup = (id) => db.prepare('SELECT id, name, sort_order AS sortOrder, created_at AS createdAt FROM device_groups WHERE id = ?').get(id);

function cleanName(raw) {
  const name = String(raw ?? '').trim();
  if (!name) return { error: 'El nombre del grupo es requerido.' };
  if (name.length > 80) return { error: 'El nombre del grupo no puede superar los 80 caracteres.' };
  return { name };
}
const duplicate = (name, exceptId = 0) => !!db.prepare('SELECT 1 FROM device_groups WHERE name = ? COLLATE NOCASE AND id != ?').get(name, exceptId);

const groupChanged = (id, action, by) => emitConfig({ module: 'devices', entity: 'group', id, action, by, rooms: READ_ROOMS });

/** Avisa en vivo de los equipos y cámaras cuyo grupo cambió (los equipos MQTT por device:update, las cámaras por config:changed). */
function notifyMembers(deviceIds, cameraIds, by) {
  for (const id of deviceIds) {
    const d = getDevice(id);
    if (d) emitDeviceUpdate(d);
  }
  for (const id of cameraIds) emitConfig({ module: 'video', entity: 'camera', id, action: 'updated', by });
}

router.get('/', requireAnyPerm(['devices', 'video']), (req, res) => {
  res.json(
    db
      .prepare(
        `SELECT g.id, g.name, g.sort_order AS sortOrder,
           (SELECT COUNT(*) FROM devices d WHERE d.group_id = g.id) AS deviceCount,
           (SELECT COUNT(*) FROM cameras c WHERE c.group_id = g.id) AS cameraCount
         FROM device_groups g ORDER BY g.sort_order, g.name COLLATE NOCASE`
      )
      .all()
      .map((g) => ({ ...g, total: g.deviceCount + g.cameraCount }))
  );
});

router.post('/', requirePerm('devices', 'write'), (req, res) => {
  const v = cleanName(req.body?.name);
  if (v.error) return bad(res, v.error);
  if (duplicate(v.name)) return res.status(409).json({ error: 'DUPLICATE', message: 'Ya existe un grupo con ese nombre.' });
  const order = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM device_groups').get().n;
  const id = Number(db.prepare('INSERT INTO device_groups(name, sort_order, created_at) VALUES (?,?,?)').run(v.name, order, now()).lastInsertRowid);
  audit(req.user.id, 'device_group_create', { id, name: v.name });
  groupChanged(id, 'created', req.user.username);
  res.status(201).json({ ...getGroup(id), deviceCount: 0, cameraCount: 0, total: 0 });
});

// Mover en lote. Va antes de las rutas con :id.
router.post('/move', (req, res) => {
  const groupId = req.body?.groupId ?? null;
  let group = null;
  if (groupId !== null) {
    if (!Number.isInteger(groupId)) return bad(res, 'Grupo inválido.');
    group = getGroup(groupId);
    if (!group) return res.status(404).json({ error: 'NOT_FOUND', message: 'El grupo no existe.' });
  }
  const items = req.body?.items;
  if (!Array.isArray(items) || items.length === 0) return bad(res, 'Indique al menos un elemento para mover.');
  if (items.length > MAX_MOVE) return bad(res, `No se pueden mover más de ${MAX_MOVE} elementos a la vez.`);
  const devices = [];
  const cameras = [];
  const seen = new Set();
  for (const it of items) {
    const kind = it?.kind;
    const id = it?.id;
    if ((kind !== 'device' && kind !== 'camera') || !Number.isInteger(id) || id < 1) return bad(res, 'Elemento inválido.');
    if (seen.has(`${kind}:${id}`)) continue;
    seen.add(`${kind}:${id}`);
    if (kind === 'device') {
      const d = db.prepare('SELECT id, name, category FROM devices WHERE id = ?').get(id);
      if (!d) return res.status(404).json({ error: 'NOT_FOUND', message: 'Un dispositivo ya no existe.' });
      if (!hasPerm(req.user, moduleFor(d.category), 'write')) return forbid(res, `No tiene permiso para mover «${d.name}».`);
      devices.push(d);
    } else {
      const c = db.prepare('SELECT id, name FROM cameras WHERE id = ?').get(id);
      if (!c) return res.status(404).json({ error: 'NOT_FOUND', message: 'Una cámara ya no existe.' });
      if (!hasPerm(req.user, 'video', 'write')) return forbid(res, `No tiene permiso para mover la cámara «${c.name}».`);
      cameras.push(c);
    }
  }
  db.transaction(() => {
    const ud = db.prepare('UPDATE devices SET group_id = ? WHERE id = ?');
    const uc = db.prepare('UPDATE cameras SET group_id = ? WHERE id = ?');
    for (const d of devices) ud.run(groupId, d.id);
    for (const c of cameras) uc.run(groupId, c.id);
  })();
  audit(req.user.id, 'device_group_move', {
    groupId, group: group?.name ?? null, devices: devices.map((d) => d.name), cameras: cameras.map((c) => c.name),
  });
  groupChanged(groupId, 'updated', req.user.username);
  notifyMembers(devices.map((d) => d.id), cameras.map((c) => c.id), req.user.username);
  res.json({ ok: true, moved: devices.length + cameras.length });
});

router.put('/:id', requirePerm('devices', 'write'), (req, res) => {
  const cur = getGroup(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND', message: 'El grupo no existe.' });
  const v = cleanName(req.body?.name);
  if (v.error) return bad(res, v.error);
  if (duplicate(v.name, cur.id)) return res.status(409).json({ error: 'DUPLICATE', message: 'Ya existe un grupo con ese nombre.' });
  db.prepare('UPDATE device_groups SET name = ? WHERE id = ?').run(v.name, cur.id);
  audit(req.user.id, 'device_group_rename', { id: cur.id, from: cur.name, to: v.name });
  groupChanged(cur.id, 'updated', req.user.username);
  notifyMembers(
    db.prepare('SELECT id FROM devices WHERE group_id = ?').all(cur.id).map((r) => r.id),
    db.prepare('SELECT id FROM cameras WHERE group_id = ?').all(cur.id).map((r) => r.id),
    req.user.username
  );
  res.json(getGroup(cur.id));
});

router.delete('/:id', requirePerm('devices', 'write'), (req, res) => {
  const cur = getGroup(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND', message: 'El grupo no existe.' });
  const deviceIds = db.prepare('SELECT id FROM devices WHERE group_id = ?').all(cur.id).map((r) => r.id);
  const cameraIds = db.prepare('SELECT id FROM cameras WHERE group_id = ?').all(cur.id).map((r) => r.id);
  db.transaction(() => {
    db.prepare('UPDATE devices SET group_id = NULL WHERE group_id = ?').run(cur.id);
    db.prepare('UPDATE cameras SET group_id = NULL WHERE group_id = ?').run(cur.id);
    db.prepare('DELETE FROM device_groups WHERE id = ?').run(cur.id);
  })();
  audit(req.user.id, 'device_group_delete', { id: cur.id, name: cur.name, devices: deviceIds.length, cameras: cameraIds.length });
  groupChanged(cur.id, 'deleted', req.user.username);
  notifyMembers(deviceIds, cameraIds, req.user.username);
  res.json({ ok: true });
});

export default router;
