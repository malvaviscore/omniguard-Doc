// Estado de puerta (abrir/liberar/bloquear/normal) y decisión 'puerta_bloqueada'. Servidor temporal con puertos y base propios.
// Variables: OMNI_TEST_DIR (carpeta temporal). Las contraseñas se generan y no se imprimen.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADMIN_INITIAL_PASSWORD } from './initial-code.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(here, '..');
const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-door-'));
fs.mkdirSync(WORK, { recursive: true });

const freePort = () => new Promise((res) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => res(p));
  });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 15000, step = 150) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timeout esperando condición');
    await sleep(step);
  }
}

let ports;
let base;
let token;
let proc;
const adminPw = `Aa1-${crypto.randomBytes(9).toString('base64url')}`;
const mqttPw = crypto.randomBytes(12).toString('base64url');

async function http(method, url, body, tok = token) {
  const r = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* sin cuerpo */
  }
  return { status: r.status, data, text };
}
const ok = async (method, url, body) => {
  const r = await http(method, url, body);
  assert.ok(r.status < 300, `${method} ${url} -> ${r.status} ${r.text}`);
  return r.data;
};

before(async () => {
  ports = { http: await freePort(), mqtt: await freePort(), ws: await freePort() };
  base = `http://127.0.0.1:${ports.http}`;
  const db = path.join(WORK, 'door-test.db');
  for (const f of [db, `${db}-wal`, `${db}-shm`]) fs.rmSync(f, { force: true });
  proc = spawn(process.execPath, ['test/_servidor-con-licencia.mjs'], {
    cwd: SERVER,
    env: {
      ...process.env, PORT: String(ports.http), MQTT_PORT: String(ports.mqtt), MQTT_WS_PORT: String(ports.ws), DB_FILE: db,
      SESSION_SECRET: crypto.randomBytes(24).toString('hex'), TRUST_PROXY: 'false', MEDIAMTX_API: 'http://127.0.0.1:1', HEALTH_TIMEOUT_SEC: '120',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  await waitFor(async () => (await fetch(`${base}/api/auth/me`)).status === 401, 20000).catch((e) => {
    throw new Error(`${e.message}\n${log}`);
  });
  const initialCode = ADMIN_INITIAL_PASSWORD;
  const l = await (await fetch(`${base}/api/auth/desktop/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: initialCode }) })).json();
  token = l.token;
  assert.ok(token);
  assert.equal((await http('POST', '/api/auth/change-password', { currentPassword: initialCode, newPassword: adminPw })).status, 200);
});

after(async () => {
  try {
    proc?.kill();
  } catch {
    /* ya terminó */
  }
  await sleep(300);
});

test('endpoint door: permisos, validaciones, 409 y modos persistidos', async () => {
  const acc = await ok('POST', '/api/devices', { name: 'Puerta 1', category: 'access', mqttUsername: 'door1', mqttPassword: mqttPw });
  const gen = await ok('POST', '/api/devices', { name: 'Genérico', category: 'generic', mqttUsername: 'gen1', mqttPassword: mqttPw });
  assert.equal(acc.doorMode, 'normal');

  // sin sesión -> 401; usuario sin capacidad de operar -> 403
  assert.equal((await http('POST', `/api/devices/${acc.id}/door`, { action: 'open' }, null)).status, 401);
  const roles = await ok('GET', '/api/roles');
  const viewer = (Array.isArray(roles) ? roles : roles.roles).find((r) => r.name === 'Operador');
  assert.ok(viewer, 'rol Operador');
  await ok('PUT', `/api/roles/${viewer.id}/permissions`, { permissions: { access: 'none' } }); // sin acceso al módulo: no puede operar
  const vPw = `Vi1-${crypto.randomBytes(9).toString('base64url')}`;
  await ok('POST', '/api/users', { username: 'viewer1', password: vPw, roleIds: [viewer.id] });
  const lg = await (await fetch(`${base}/api/auth/desktop/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'viewer1', password: vPw }) })).json();
  assert.equal((await http('POST', '/api/auth/change-password', { currentPassword: vPw, newPassword: `${vPw}z` }, lg.token)).status, 200);
  assert.equal((await http('POST', `/api/devices/${acc.id}/door`, { action: 'open' }, lg.token)).status, 403);

  // validaciones
  assert.equal((await http('POST', `/api/devices/${acc.id}/door`, { action: 'xx' })).status, 400);
  assert.equal((await http('POST', `/api/devices/${gen.id}/door`, { action: 'open' })).status, 400);
  assert.equal((await http('POST', '/api/devices/99999/door', { action: 'open' })).status, 404);

  // modos
  let d = await ok('POST', `/api/devices/${acc.id}/door`, { action: 'open' });
  assert.equal(d.doorMode, 'normal');
  d = await ok('POST', `/api/devices/${acc.id}/door`, { action: 'release' });
  assert.equal(d.doorMode, 'released');
  assert.equal(d.doorModeBy, 'admin');
  assert.ok(d.doorModeAt);
  d = await ok('POST', `/api/devices/${acc.id}/door`, { action: 'lock' });
  assert.equal(d.doorMode, 'locked');
  const r = await http('POST', `/api/devices/${acc.id}/door`, { action: 'open' });
  assert.equal(r.status, 409);
  assert.equal(r.data.message, 'La puerta está bloqueada.');
  assert.equal((await ok('GET', `/api/devices/${acc.id}`)).doorMode, 'locked'); // persistido
  assert.ok((await ok('GET', '/api/devices')).find((x) => x.id === acc.id).doorMode === 'locked');
  d = await ok('POST', `/api/devices/${acc.id}/door`, { action: 'normal' });
  assert.equal(d.doorMode, 'normal');
  await ok('POST', `/api/devices/${acc.id}/door`, { action: 'open' });
});


test('acción manual de puerta: se registra, se emite en vivo y aparece en card-events con nombre de puerta y operador', async () => {
  const { createRequire } = await import('node:module');
  const req = createRequire(path.resolve(here, '../../client/package.json'));
  const { io } = req('socket.io-client');
  const dev = await ok('POST', '/api/devices', { name: 'Controlador 7', category: 'access', mqttUsername: 'door7', mqttPassword: mqttPw });
  // Entrada tipo puerta con nombre propio asociada a la salida de la cerradura (se escribe en la base del servidor de prueba).
  const { default: Database } = await import('better-sqlite3');
  const raw = new Database(path.join(WORK, 'door-test.db'));
  raw.prepare('UPDATE devices SET io_config = ? WHERE id = ?').run(JSON.stringify({
    inputs: [{ n: 1, name: 'Puerta principal', type: 'door', output: 1 }], outputs: [{ n: 1, name: 'Cerradura', type: 'lock' }],
  }), dev.id);
  raw.close();

  const s = io(base, { auth: { token }, transports: ['websocket'], reconnection: false });
  const got = [];
  s.on('access:card', (e) => got.push(e));
  await waitFor(async () => s.connected, 10000);
  await sleep(300); // salas unidas
  const expected = { open: 'Apertura manual', release: 'Liberación manual', lock: 'Bloqueo manual', normal: 'Vuelta a modo normal' };
  for (const action of ['open', 'release', 'lock', 'normal']) await ok('POST', `/api/devices/${dev.id}/door`, { action });
  await waitFor(async () => got.length >= 4, 8000);
  s.close();
  assert.deepEqual(got.map((e) => e.action), ['open', 'release', 'lock', 'normal']);
  for (const e of got) {
    assert.equal(e.kind, 'manual');
    assert.equal(e.granted, true);
    assert.equal(e.operator, 'admin');
    assert.equal(e.deviceId, dev.id);
    assert.equal(e.deviceName, 'Controlador 7');
    assert.equal(e.doorName, 'Puerta principal');
    assert.equal(e.message, expected[e.action]);
    assert.ok(e.ts && e.id);
  }
  // Un 409 (puerta bloqueada) no registra nada: el estado terminó en normal, se bloquea y se intenta abrir.
  await ok('POST', `/api/devices/${dev.id}/door`, { action: 'lock' });
  assert.equal((await http('POST', `/api/devices/${dev.id}/door`, { action: 'open' })).status, 409);
  const rows = await ok('GET', `/api/access/card-events?deviceId=${dev.id}&limit=50`);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map((r) => r.action).reverse(), ['open', 'release', 'lock', 'normal', 'lock']);
  const last = rows[0];
  assert.deepEqual([last.kind, last.operator, last.doorName, last.message, last.granted], ['manual', 'admin', 'Puerta principal', 'Bloqueo manual', true]);
  // Sin nombre propio de la entrada, se usa el nombre del dispositivo.
  const dev2 = await ok('POST', '/api/devices', { name: 'Controlador 8', category: 'access', mqttUsername: 'door8', mqttPassword: mqttPw });
  await ok('POST', `/api/devices/${dev2.id}/door`, { action: 'open' });
  const r2 = await ok('GET', `/api/access/card-events?deviceId=${dev2.id}`);
  assert.equal(r2[0].doorName, 'Controlador 8');
});
