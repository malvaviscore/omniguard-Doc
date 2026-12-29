// Íconos de dispositivos: validación y persistencia de cameras.icon_type y devices.icon (null = automático).
// Base temporal (nunca server/data); monta solo los routers con un usuario simulado.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-ico-'));
fs.mkdirSync(WORK, { recursive: true });
const dbFile = path.join(WORK, 'icons-test.db');
for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
process.env.DB_FILE = dbFile;
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex');

const { db, migrate } = await import('../src/db.js');
const { default: express } = await import('express');
const { default: videoRouter } = await import('../src/routes/video.js');
const { default: devicesRouter } = await import('../src/routes/devices.js');
migrate();

const adminId = db.prepare(`SELECT id FROM users WHERE username = 'admin'`).get().id;
const FULL = { devices: 'write', access: 'write', video: 'write' };
let server;
let base;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = { id: adminId, username: 'admin', permissions: FULL };
    next();
  });
  app.use('/api/video', videoRouter);
  app.use('/api/devices', devicesRouter);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

async function call(method, url, body) {
  const r = await fetch(base + url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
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

test('migración idempotente: columnas icon_type e icon', () => {
  migrate();
  assert.ok(db.prepare('PRAGMA table_info(cameras)').all().some((c) => c.name === 'icon_type'));
  assert.ok(db.prepare('PRAGMA table_info(devices)').all().some((c) => c.name === 'icon'));
});

test('cámara RTSP: iconType se valida, persiste, se edita y se conserva si no viene', async () => {
  const bad = await call('POST', '/api/video/cameras', { protocol: 'rtsp', name: 'C1', mainUrl: 'rtsp://10.0.0.9:554/1', iconType: 'nvr' });
  assert.equal(bad.status, 400);
  const ok = await call('POST', '/api/video/cameras', { protocol: 'rtsp', name: 'C1', mainUrl: 'rtsp://10.0.0.9:554/1', iconType: 'camara-domo' });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.iconType, 'camara-domo');
  const id = ok.data.id;
  assert.equal((await call('PUT', `/api/video/cameras/${id}`, { name: 'C1b' })).data.iconType, 'camara-domo');
  assert.equal((await call('PUT', `/api/video/cameras/${id}`, { iconType: 'camara-ptz' })).data.iconType, 'camara-ptz');
  assert.equal((await call('PUT', `/api/video/cameras/${id}`, { iconType: 'zzz' })).status, 400);
  assert.equal((await call('PUT', `/api/video/cameras/${id}`, { iconType: '' })).data.iconType, null);
  const list = (await call('GET', '/api/video/cameras')).data;
  assert.equal(list.find((c) => c.id === id).iconType, null);
  const auds = db.prepare(`SELECT detail FROM audit_log WHERE action = 'camera_updated'`).all().map((r) => JSON.parse(r.detail));
  assert.ok(auds.some((a) => a.iconType === 'camara-ptz'));
  const none = await call('POST', '/api/video/cameras', { protocol: 'rtsp', name: 'C2', mainUrl: 'rtsp://10.0.0.10:554/1' });
  assert.equal(none.data.iconType, null);
});

test('cámara ONVIF: iconType se valida y persiste en alta y edición', async () => {
  assert.equal((await call('POST', '/api/video/cameras', { name: 'O1', host: '10.0.0.20', iconType: 'x' })).status, 400);
  const ok = await call('POST', '/api/video/cameras', { name: 'O1', host: '10.0.0.20', iconType: 'camara-360' });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.iconType, 'camara-360');
  assert.equal((await call('PUT', `/api/video/cameras/${ok.data.id}`, { iconType: 'camara-bala' })).data.iconType, 'camara-bala');
  assert.equal((await call('PUT', `/api/video/cameras/${ok.data.id}`, { iconType: 'puerta' })).status, 400);
  assert.equal((await call('GET', `/api/video/cameras/${ok.data.id}`)).data.iconType, 'camara-bala');
});

test('dispositivo: icon se valida, persiste, se edita y se limpia', async () => {
  const body = { name: 'Sensor', mqttUsername: 'sens1', mqttPassword: 'icono-prueba-41' };
  assert.equal((await call('POST', '/api/devices', { ...body, icon: 'nada' })).status, 400);
  const ok = await call('POST', '/api/devices', { ...body, icon: 'sirena' });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.icon, 'sirena');
  const id = ok.data.id;
  assert.equal((await call('PUT', `/api/devices/${id}`, { name: 'Sensor 2' })).data.icon, 'sirena');
  assert.equal((await call('PUT', `/api/devices/${id}`, { name: 'Sensor 2', icon: 'camara-ptz' })).data.icon, 'camara-ptz');
  assert.equal((await call('PUT', `/api/devices/${id}`, { name: 'Sensor 2', icon: 'x' })).status, 400);
  assert.equal((await call('PUT', `/api/devices/${id}`, { name: 'Sensor 2', icon: null })).data.icon, null);
  const auto = await call('POST', '/api/devices', { name: 'Otro', mqttUsername: 'sens2', mqttPassword: 'icono-prueba-41' });
  assert.equal(auto.data.icon, null);
  assert.equal((await call('GET', '/api/devices')).data.find((d) => d.id === id).icon, null);
});
