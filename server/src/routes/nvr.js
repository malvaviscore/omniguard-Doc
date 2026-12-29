import crypto from 'node:crypto';
import { Router } from 'express';
import { hash as hashPassword } from '../services/passwordHash.js';
import { db, audit, now } from '../db.js';
import { requirePerm, requireAdminRole } from '../middleware.js';
import { encryptSecret, decryptSecret } from '../secrets.js';
import { emitDeviceUpdate, emitDeviceConfig, emitConfig } from '../realtime.js';
import { getDevice } from './devices.js';
import { probeAgent, normalizeKey, NvrError } from '../services/nvrClient.js';
import { publicNode, listNodes, getNode, pollNode, assignCameras, moveCamera, checkTcp } from '../services/nvr.js';
import { syncNode, nodeSupportsUdp, NVR_UDP_MESSAGE } from '../services/mediamtx.js';
import { purgeMapRefs } from '../services/mapRefs.js';

// /api/nvr — nodos NVR. Leer: permiso 'devices' (lectura). Crear, editar, borrar, probar y asignar cámaras: solo Administrador.
// Ninguna respuesta incluye la clave del nodo ni contraseñas de cámaras.
const router = Router();

const bad = (res, message) => res.status(400).json({ error: 'VALIDATION', message });

function validate(body, cur = null) {
  const name = String(body?.name ?? cur?.name ?? '').trim();
  if (!name) return { error: 'El nombre es requerido.' };
  if (name.length > 120) return { error: 'Nombre demasiado largo.' };
  const host = String(body?.host ?? cur?.host ?? '').trim();
  if (!host || host.length > 253 || !/^[A-Za-z0-9.\-:[\]_]+$/.test(host)) return { error: 'La dirección del NVR es inválida.' };
  const int = (v, def, min, max, label) => {
    const n = v === undefined || v === null || v === '' ? def : Number(v);
    return Number.isInteger(n) && n >= min && n <= max ? { n } : { error: `${label} inválido (${min}-${max}).` };
  };
  const ap = int(body?.agentPort, cur?.agent_port ?? 9810, 1, 65535, 'Puerto del agente');
  if (ap.error) return ap;
  const wp = int(body?.webrtcPort, cur?.webrtc_port ?? 8889, 1, 65535, 'Puerto WebRTC');
  if (wp.error) return wp;
  const mc = int(body?.maxCameras, cur?.max_cameras ?? 150, 1, 5000, 'Capacidad máxima');
  if (mc.error) return mc;
  const rd = int(body?.defaultRetentionDays, cur?.default_retention_days ?? 15, 1, 3650, 'Retención');
  if (rd.error) return rd;
  const location = String(body?.location ?? '').trim();
  if (location.length > 200) return { error: 'Ubicación demasiado larga.' };
  let groupId = body?.groupId === undefined ? undefined : body.groupId;
  if (groupId === '') groupId = null;
  if (groupId != null) {
    if (!Number.isInteger(groupId) || !db.prepare('SELECT 1 FROM device_groups WHERE id = ?').get(groupId)) return { error: 'El grupo no existe.' };
  }
  let key = body?.key;
  if (key !== undefined && key !== null && key !== '') {
    key = normalizeKey(key);
    if (key.length < 16 || key.length > 128) return { error: 'La clave de emparejamiento es inválida (cópiela tal cual la muestra el NVR).' };
  } else key = null;
  return { value: { name, host, agentPort: ap.n, webrtcPort: wp.n, maxCameras: mc.n, defaultRetentionDays: rd.n, location, groupId, key } };
}

/** Nodo + sus cámaras (id, nombre, estado, grabación): sin credenciales. */
function detail(id) {
  const n = getNode(id);
  if (!n) return null;
  const cameras = db
    .prepare(`SELECT id, name, host, status, record_mode AS recordMode, retention_days AS retentionDays, group_id AS groupId FROM cameras WHERE nvr_id = ? ORDER BY name COLLATE NOCASE`)
    .all(id);
  return { ...publicNode(n), cameras };
}

router.get('/', requirePerm('devices', 'read'), (req, res) => res.json(listNodes()));

router.get('/:id', requirePerm('devices', 'read'), (req, res) => {
  const d = detail(Number(req.params.id));
  if (!d) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(d);
});

/** Resumen legible de un /status del agente (lo que ve el formulario al probar). */
const summary = (s) => ({
  version: s?.version ?? null,
  cpuPercent: s?.cpuPercent ?? null,
  memPercent: s?.memPercent ?? null,
  diskTotal: s?.disk?.total ?? null,
  diskFree: s?.disk?.free ?? null,
  recordingsDir: s?.disk?.path ?? null,
  mediamtx: s?.mediamtx !== false,
  cameras: s?.cameras ?? 0,
  platform: s?.platform ?? null,
});

// Prueba de conexión: con datos del formulario ({host, agentPort, webrtcPort, key}) o de un NVR guardado ({id} + opcionales).
router.post('/test', requireAdminRole, async (req, res) => {
  const b = req.body ?? {};
  let cur = null;
  if (b.id != null) {
    cur = getNode(Number(b.id));
    if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  }
  const v = validate({ name: 'prueba', ...b }, cur);
  if (v.error) return bad(res, v.error);
  const key = v.value.key ?? (cur ? decryptSecret(cur.key_enc) : null);
  if (!key) return bad(res, 'Ingrese la clave de emparejamiento del NVR.');
  try {
    const s = await probeAgent({ host: v.value.host, agentPort: v.value.agentPort, key });
    const webrtc = await checkTcp(v.value.host, v.value.webrtcPort);
    res.json({
      ok: true,
      ...summary(s),
      webrtc: { ok: webrtc, port: v.value.webrtcPort, message: webrtc ? 'Puerto WebRTC accesible.' : `El puerto WebRTC ${v.value.webrtcPort} no responde (revise el firewall del NVR).` },
    });
  } catch (e) {
    if (!(e instanceof NvrError)) throw e;
    res.status(502).json({ error: 'NVR_TEST_FAILED', code: e.code, message: e.message });
  }
});

router.post('/', requireAdminRole, async (req, res) => {
  const v = validate(req.body);
  if (v.error) return bad(res, v.error);
  const c = v.value;
  if (!c.key) return bad(res, 'La clave de emparejamiento es requerida.');
  if (req.body?.autoAssign !== undefined && typeof req.body.autoAssign !== 'boolean') return bad(res, 'autoAssign debe ser verdadero o falso.');
  const autoAssign = req.body?.autoAssign !== false; // por defecto, el NVR nuevo toma las cámaras que graba el servidor
  if (db.prepare('SELECT 1 FROM nvr_nodes WHERE host = ? AND agent_port = ?').get(c.host, c.agentPort))
    return res.status(409).json({ error: 'DUPLICATE', message: 'Ya hay un NVR con esa dirección y puerto.' });
  const hash = await hashPassword(crypto.randomBytes(24).toString('hex'), 4); // credencial MQTT inutilizable (el NVR no usa MQTT)
  let nodeId;
  db.transaction(() => {
    const deviceId = Number(
      db
        .prepare(
          `INSERT INTO devices(name, type, location, mqtt_username, mqtt_password_hash, status, created_at, category, icon, group_id)
           VALUES (?,?,?,?,?,'unknown',?,'nvr','nvr',?)`
        )
        .run(c.name, 'NVR', c.location, `nvr-${crypto.randomBytes(6).toString('hex')}`, hash, now(), c.groupId ?? null).lastInsertRowid
    );
    nodeId = Number(
      db
        .prepare(
          `INSERT INTO nvr_nodes(device_id, name, host, agent_port, webrtc_port, key_enc, max_cameras, default_retention_days, auto_assign, status, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,'unknown',?)`
        )
        .run(deviceId, c.name, c.host, c.agentPort, c.webrtcPort, encryptSecret(c.key), c.maxCameras, c.defaultRetentionDays, autoAssign ? 1 : 0, now()).lastInsertRowid
    );
  })();
  audit(req.user.id, 'nvr_created', { id: nodeId, name: c.name, host: c.host, agentPort: c.agentPort });
  const n = getNode(nodeId);
  const d = getDevice(n.device_id);
  emitDeviceUpdate(d);
  emitDeviceConfig(d, 'created', req.user.username);
  emitConfig({ module: 'devices', entity: 'nvr', id: nodeId, action: 'created', by: req.user.username });
  pollNode(n).catch(() => {}); // primer estado sin esperar el ciclo
  res.status(201).json(detail(nodeId));
});

router.put('/:id', requireAdminRole, async (req, res) => {
  const cur = getNode(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  const v = validate(req.body, cur);
  if (v.error) return bad(res, v.error);
  const c = v.value;
  if (db.prepare('SELECT 1 FROM nvr_nodes WHERE host = ? AND agent_port = ? AND id != ?').get(c.host, c.agentPort, cur.id))
    return res.status(409).json({ error: 'DUPLICATE', message: 'Ya hay otro NVR con esa dirección y puerto.' });
  db.transaction(() => {
    db.prepare(
      `UPDATE nvr_nodes SET name = ?, host = ?, agent_port = ?, webrtc_port = ?, max_cameras = ?, default_retention_days = ?${c.key ? ', key_enc = ?' : ''} WHERE id = ?`
    ).run(...[c.name, c.host, c.agentPort, c.webrtcPort, c.maxCameras, c.defaultRetentionDays, ...(c.key ? [encryptSecret(c.key)] : []), cur.id]);
    if (cur.device_id) {
      db.prepare('UPDATE devices SET name = ?, location = ? WHERE id = ?').run(c.name, c.location, cur.device_id);
      if (c.groupId !== undefined) db.prepare('UPDATE devices SET group_id = ? WHERE id = ?').run(c.groupId, cur.device_id);
    }
  })();
  audit(req.user.id, 'nvr_updated', { id: cur.id, name: c.name, keyChanged: !!c.key });
  const d = cur.device_id ? getDevice(cur.device_id) : null;
  if (d) {
    emitDeviceUpdate(d);
    emitDeviceConfig(d, 'updated', req.user.username);
  }
  emitConfig({ module: 'devices', entity: 'nvr', id: cur.id, action: 'updated', by: req.user.username });
  pollNode(getNode(cur.id)).catch(() => {});
  // La retención por defecto pudo cambiar: se reconcilian sus cámaras.
  syncNode(getNode(cur.id)).catch(() => {});
  res.json(detail(cur.id));
});

router.delete('/:id', requireAdminRole, (req, res) => {
  const cur = getNode(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  // Las cámaras del NVR vuelven al servidor local (grabación automática; las de 'off' siguen en 'off'); lo ya grabado queda en el equipo del NVR.
  const ids = db.prepare('SELECT id FROM cameras WHERE nvr_id = ?').all(cur.id).map((r) => r.id);
  for (const id of ids) moveCamera(id, null, { recordOn: 'local-auto' });
  const dev = cur.device_id ? getDevice(cur.device_id) : null;
  db.transaction(() => {
    db.prepare('DELETE FROM nvr_nodes WHERE id = ?').run(cur.id);
    if (cur.device_id) db.prepare('DELETE FROM devices WHERE id = ?').run(cur.device_id);
  })();
  if (cur.device_id) purgeMapRefs('device', cur.device_id, req.user.username);
  audit(req.user.id, 'nvr_deleted', { id: cur.id, name: cur.name, cameras: ids.length });
  if (dev) {
    emitDeviceUpdate(dev, 'device:removed');
    emitDeviceConfig(dev, 'deleted', req.user.username);
  }
  emitConfig({ module: 'devices', entity: 'nvr', id: cur.id, action: 'deleted', by: req.user.username });
  for (const id of ids) emitConfig({ module: 'video', entity: 'camera', id, action: 'updated', by: req.user.username });
  res.json({ ok: true, cameras: ids.length });
});

// Asignación masiva: deja exactamente `cameraIds` en este nodo o, con add: true, las suma a las que ya tiene. Si supera la capacidad responde 409 OVER_CAPACITY
// (con los números) salvo que se envíe force: true. `record` (por defecto true) activa la grabación continua en las que estaban en 'off'.
router.put('/:id/cameras', requireAdminRole, (req, res) => {
  const node = getNode(Number(req.params.id));
  if (!node) return res.status(404).json({ error: 'NOT_FOUND' });
  const ids = req.body?.cameraIds;
  if (!Array.isArray(ids) || ids.length > 5000 || ids.some((i) => !Number.isInteger(i) || i < 1)) return bad(res, 'cameraIds debe ser una lista de ids de cámara.');
  const add = req.body?.add === true;
  const present = add ? db.prepare('SELECT id FROM cameras WHERE nvr_id = ?').all(node.id).map((r) => r.id) : [];
  const unique = [...new Set([...present, ...ids])];
  const known = new Set(db.prepare(`SELECT id FROM cameras WHERE id IN (${unique.map(() => '?').join(',') || 'NULL'})`).all(...unique).map((r) => r.id));
  if (unique.some((i) => !known.has(i))) return res.status(404).json({ error: 'NOT_FOUND', message: 'Alguna cámara ya no existe.' });
  if (unique.length > node.max_cameras && unique.length > present.length && req.body?.force !== true) {
    return res.status(409).json({
      error: 'OVER_CAPACITY',
      message: `El NVR admite ${node.max_cameras} cámaras y se están asignando ${unique.length}. Confirme para continuar de todos modos.`,
      capacity: node.max_cameras,
      requested: unique.length,
    });
  }
  const udpNew = unique.length && db.prepare(`SELECT 1 FROM cameras WHERE rtsp_transport = 'udp' AND (nvr_id IS NULL OR nvr_id != ?) AND id IN (${unique.map(() => '?').join(',')})`).get(node.id, ...unique);
  if (udpNew && !nodeSupportsUdp(node)) return res.status(409).json({ error: 'NVR_UPDATE_REQUIRED', message: NVR_UDP_MESSAGE });
  const r = assignCameras(node, unique, { record: req.body?.record !== false, add });
  audit(req.user.id, 'nvr_cameras_assigned', { id: node.id, name: node.name, added: r.added, removed: r.removed, overCapacity: r.overCapacity });
  for (const id of unique) emitConfig({ module: 'video', entity: 'camera', id, action: 'updated', by: req.user.username });
  emitConfig({ module: 'devices', entity: 'nvr', id: node.id, action: 'updated', by: req.user.username });
  res.json({ ...r, warning: r.overCapacity ? `Se superó la capacidad configurada (${r.total}/${r.maxCameras}).` : null, nvr: detail(node.id) });
});

export default router;
