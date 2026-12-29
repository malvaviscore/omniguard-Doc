// Grupos de dispositivos: CRUD, mover en lote, permisos por módulo y borrado (los elementos quedan sin grupo).
// Base temporal (nunca server/data); monta solo el router con un usuario simulado.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-grp-'));
fs.mkdirSync(WORK, { recursive: true });
const dbFile = path.join(WORK, 'groups-test.db');
for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
process.env.DB_FILE = dbFile;
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex');

const { db, migrate } = await import('../src/db.js');
const { default: express } = await import('express');
const { default: groupsRouter } = await import('../src/routes/deviceGroups.js');
migrate();

const adminId = db.prepare(`SELECT id FROM users WHERE username = 'admin'`).get().id;
const FULL = { devices: 'write', access: 'write', video: 'write' };
let server;
let base;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const h = req.headers['x-test-user'];
    if (h) req.user = { id: adminId, username: 'admin', permissions: JSON.parse(h) };
    next();
  });
  app.use('/api/device-groups', groupsRouter);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

async function call(method, url, body, perms = FULL) {
  const r = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(perms ? { 'x-test-user': JSON.stringify(perms) } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* sin cuerpo */
  }
  return { status: r.status, data };
}

const iso = () => new Date().toISOString();
const insDev = db.prepare(`INSERT INTO devices(name, mqtt_username, mqtt_password_hash, created_at, category) VALUES (?,?,?,?,?)`);
const gen = Number(insDev.run('Sensor', 's1', 'x', iso(), 'generic').lastInsertRowid);
const acc = Number(insDev.run('Lector', 'l1', 'x', iso(), 'access').lastInsertRowid);
const cam = Number(db.prepare(`INSERT INTO cameras(name, host, port, created_at) VALUES ('Cámara 1', '10.0.0.5', 554, ?)`).run(iso()).lastInsertRowid);
const groupOf = (table, id) => db.prepare(`SELECT group_id AS g FROM ${table} WHERE id = ?`).get(id).g;
const audits = (action) => db.prepare('SELECT detail FROM audit_log WHERE action = ? ORDER BY id').all(action).map((r) => JSON.parse(r.detail));

test('migración idempotente: columnas y tablas de grupos', () => {
  migrate();
  for (const t of ['devices', 'cameras']) assert.ok(db.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === 'group_id'), t);
  assert.ok(db.prepare(`SELECT 1 FROM sqlite_master WHERE name IN ('device_groups','camera_status_log') GROUP BY 1`).get());
});

test('CRUD: crear, validar nombre, duplicados (sin distinguir mayúsculas), renombrar y listar con conteos', async () => {
  const a = await call('POST', '/api/device-groups', { name: '  Planta baja ' });
  assert.equal(a.status, 201);
  assert.equal(a.data.name, 'Planta baja');
  assert.equal((await call('POST', '/api/device-groups', { name: '' })).status, 400);
  assert.equal((await call('POST', '/api/device-groups', { name: 'x'.repeat(81) })).status, 400);
  assert.equal((await call('POST', '/api/device-groups', { name: 'x'.repeat(80) })).status, 201);
  assert.equal((await call('POST', '/api/device-groups', { name: 'PLANTA BAJA' })).status, 409);
  const b = await call('POST', '/api/device-groups', { name: 'Piso 1' });
  assert.equal((await call('PUT', `/api/device-groups/${b.data.id}`, { name: 'planta baja' })).status, 409);
  assert.equal((await call('PUT', `/api/device-groups/${b.data.id}`, { name: '' })).status, 400);
  assert.equal((await call('PUT', '/api/device-groups/9999', { name: 'Z' })).status, 404);
  const r = await call('PUT', `/api/device-groups/${b.data.id}`, { name: 'Piso 2' });
  assert.equal(r.data.name, 'Piso 2');
  const list = (await call('GET', '/api/device-groups')).data;
  assert.deepEqual(list.map((g) => g.name), ['Planta baja', 'x'.repeat(80), 'Piso 2']);
  assert.deepEqual(list[0], { id: a.data.id, name: 'Planta baja', sortOrder: list[0].sortOrder, deviceCount: 0, cameraCount: 0, total: 0 });
  // Auditoría con nombres
  assert.deepEqual(audits('device_group_create')[0], { id: a.data.id, name: 'Planta baja' });
  assert.deepEqual(audits('device_group_rename')[0], { id: b.data.id, from: 'Piso 1', to: 'Piso 2' });
  // limpieza para los demás tests
  db.prepare('DELETE FROM device_groups').run();
});

test('mover en lote, conteos, permisos por módulo y borrar grupo deja los elementos sin grupo', async () => {
  const g = (await call('POST', '/api/device-groups', { name: 'Accesos' })).data;
  const bad = [
    [{ groupId: 9999, items: [{ kind: 'device', id: gen }] }, 404],
    [{ groupId: g.id, items: [] }, 400],
    [{ groupId: g.id, items: [{ kind: 'otro', id: 1 }] }, 400],
    [{ groupId: g.id, items: [{ kind: 'device', id: 9999 }] }, 404],
    [{ groupId: 'x', items: [{ kind: 'device', id: gen }] }, 400],
  ];
  for (const [body, status] of bad) assert.equal((await call('POST', '/api/device-groups/move', body)).status, status, JSON.stringify(body));

  const m = await call('POST', '/api/device-groups/move', { groupId: g.id, items: [{ kind: 'device', id: gen }, { kind: 'device', id: acc }, { kind: 'camera', id: cam }] });
  assert.equal(m.status, 200);
  assert.equal(m.data.moved, 3);
  assert.deepEqual([groupOf('devices', gen), groupOf('devices', acc), groupOf('cameras', cam)], [g.id, g.id, g.id]);
  const row = (await call('GET', '/api/device-groups')).data[0];
  assert.deepEqual([row.deviceCount, row.cameraCount, row.total], [2, 1, 3]);
  const mv = audits('device_group_move').at(-1);
  assert.deepEqual(mv, { groupId: g.id, group: 'Accesos', devices: ['Sensor', 'Lector'], cameras: ['Cámara 1'] });

  // Permisos: cada elemento exige write de su módulo; si uno no lo tiene, no se mueve nada.
  db.prepare('UPDATE devices SET group_id = NULL').run();
  db.prepare('UPDATE cameras SET group_id = NULL').run();
  const body = (items) => ({ groupId: g.id, items });
  assert.equal((await call('POST', '/api/device-groups/move', body([{ kind: 'camera', id: cam }]), { devices: 'write', video: 'read' })).status, 403);
  assert.equal((await call('POST', '/api/device-groups/move', body([{ kind: 'device', id: acc }]), { devices: 'write', access: 'read' })).status, 403);
  assert.equal((await call('POST', '/api/device-groups/move', body([{ kind: 'device', id: gen }, { kind: 'device', id: acc }]), { devices: 'write', access: 'read' })).status, 403);
  assert.equal(groupOf('devices', gen), null, 'no se movió nada parcialmente');
  assert.equal((await call('POST', '/api/device-groups/move', body([{ kind: 'device', id: acc }]), { access: 'write' })).status, 200);
  assert.equal((await call('POST', '/api/device-groups/move', body([{ kind: 'camera', id: cam }]), { video: 'write' })).status, 200);
  assert.equal((await call('POST', '/api/device-groups/move', body([{ kind: 'device', id: gen }]), null)).status, 403);

  // Mover a "Sin grupo"
  assert.equal((await call('POST', '/api/device-groups/move', { groupId: null, items: [{ kind: 'device', id: acc }] })).status, 200);
  assert.equal(groupOf('devices', acc), null);
  assert.equal(audits('device_group_move').at(-1).group, null);

  // Crear/renombrar/eliminar exigen write de Dispositivos; leer, devices o video.
  assert.equal((await call('POST', '/api/device-groups', { name: 'Otro' }, { devices: 'read', video: 'write' })).status, 403);
  assert.equal((await call('PUT', `/api/device-groups/${g.id}`, { name: 'Otro' }, { devices: 'read' })).status, 403);
  assert.equal((await call('DELETE', `/api/device-groups/${g.id}`, undefined, { video: 'write' })).status, 403);
  assert.equal((await call('GET', '/api/device-groups', undefined, { video: 'read' })).status, 200);
  assert.equal((await call('GET', '/api/device-groups', undefined, { devices: 'read' })).status, 200);
  assert.equal((await call('GET', '/api/device-groups', undefined, { monitor: 'read' })).status, 403);
  assert.equal((await call('GET', '/api/device-groups', undefined, null)).status, 403);

  // Borrar el grupo: los elementos quedan sin grupo (no se borran)
  await call('POST', '/api/device-groups/move', body([{ kind: 'device', id: gen }, { kind: 'camera', id: cam }]));
  assert.equal(groupOf('devices', gen), g.id);
  const del = await call('DELETE', `/api/device-groups/${g.id}`);
  assert.equal(del.status, 200);
  assert.equal(groupOf('devices', gen), null);
  assert.equal(groupOf('cameras', cam), null);
  assert.ok(db.prepare('SELECT 1 FROM devices WHERE id = ?').get(gen) && db.prepare('SELECT 1 FROM cameras WHERE id = ?').get(cam));
  assert.equal((await call('DELETE', `/api/device-groups/${g.id}`)).status, 404);
  assert.deepEqual(audits('device_group_delete').at(-1), { id: g.id, name: 'Accesos', devices: 1, cameras: 1 });
});
