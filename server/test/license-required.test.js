// Licencia obligatoria (1.26.1) con el servidor real: sin licencia todo bloqueado, cargarla desbloquea sin reiniciar,
// quitarla bloquea al instante y una base que venía de la demostración queda bloqueada con sus datos.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { SERVER, request, startServer, setupAdmin, freePort, waitFor, sleep } from './server123.mjs';
import { newKey, makeLic } from './_licencia-prueba.mjs';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
const { WebSocket } = require('ws');

const KEY = newKey();
const PASSWORD = 'Clave-Segura-9x';
const ENV = {
  OMNI_TEST_PUBKEY: JSON.stringify(KEY.pub), SESSION_SECRET: crypto.randomBytes(24).toString('hex'),
  MEDIAMTX_API: 'http://127.0.0.1:1', MEDIAMTX_PLAYBACK: 'http://127.0.0.1:1', MEDIAMTX_WEBRTC_INTERNAL: 'http://127.0.0.1:1',
};
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-lic-req-'));
const start = () => startServer({ dir: WORK, env: ENV, args: ['--sin-licencia'] });

let srv;
let video; // MediaMTX simulado (WHEP): anota los pedidos que recibe
const videoSeen = [];
let token;
let adminPw;
const call = (method, url, body, tok = token) => request(srv.port, method, url, { body, token: tok });
const ok = async (method, url, body) => {
  const r = await call(method, url, body);
  assert.ok(r.status < 300, `${method} ${url} -> ${r.status} ${r.text}`);
  return r.data;
};
const lic = (over) => ({ fileName: 'cliente.lic', fileBase64: makeLic(KEY, over).toString('base64') });
const loadLicense = (over) => ok('POST', '/api/license', lic(over));
const removeLicense = () => ok('DELETE', '/api/license');
const assertLocked = (r, what) => {
  assert.equal(r.status, 403, `${what} -> ${r.status} ${r.text}`);
  assert.equal(r.data?.error, 'LICENSE_REQUIRED', what);
};
async function login(username, password) {
  const r = await request(srv.port, 'POST', '/api/auth/desktop/login', { body: { username, password, totp: true } });
  assert.equal(r.status, 200, r.text);
  return r.data;
}
const query = (fn) => {
  const db = new Database(srv.db);
  try {
    return fn(db);
  } finally {
    db.close();
  }
};

before(async () => {
  video = http.createServer((q, res) => {
    videoSeen.push(`${q.method} ${q.url}`);
    q.resume();
    res.writeHead(q.method === 'POST' ? 201 : 200, q.method === 'POST' ? { 'Content-Type': 'application/sdp', Location: `${q.url}/sesion-1` } : {}).end('v=0');
  });
  await new Promise((r) => video.listen(0, '127.0.0.1', r));
  ENV.MEDIAMTX_WEBRTC_INTERNAL = `http://127.0.0.1:${video.address().port}`;
  srv = await start();
  adminPw = await setupAdmin(srv);
  token = (await login('admin', adminPw)).token;
});
after(async () => {
  await srv?.stop();
  video?.close();
  fs.rmSync(WORK, { recursive: true, force: true, maxRetries: 5 });
});

test('sin licencia: todo lo montado después de la sesión responde 403 (lista leída de index.js)', async () => {
  const source = fs.readFileSync(path.join(SERVER, 'src/index.js'), 'utf8');
  assert.equal(/app\.(get|post|put|patch|delete|all)\(\s*['"`]\/api/.test(source), false, 'ruta declarada sin app.use: agregarla a esta prueba');
  const session = source.indexOf("app.use('/api', sessionAuth");
  assert.ok(session > 0);
  const mounts = [...source.matchAll(/app\.use\(\s*'(\/api\/[^']+)',\s*(?!express\.json)(\w+)/g)];
  const open = mounts.filter((m) => m.index < session).map((m) => m[1]).sort();
  assert.deepEqual(open, ['/api/auth', '/api/internal', '/api/tls', '/api/video/playback'], 'rutas anteriores a la sesión');
  const routes = [...new Set(mounts.filter((m) => m.index > session).map((m) => m[1]))].filter((r) => r !== '/api/license');
  assert.ok(routes.length >= 30, routes.join(' '));
  for (const route of routes)
    for (const method of ['GET', 'POST', 'PUT', 'DELETE']) assertLocked(await call(method, route, method === 'GET' ? undefined : {}), `${method} ${route}`);
  for (const url of ['/API/Devices', '/api/DEVICES/1', '/api//devices', '/api/video/cameras/1/live', '/api/me/sip', '/api/no-existe'])
    assertLocked(await call('GET', url), url);
  // Con doble barra inicial Express no entra en /api: nunca llega a un router (404 o la página web).
  for (const url of ['//api/devices', '//API/Devices']) {
    const r = await call('GET', url);
    assert.ok([403, 404, 200].includes(r.status) && !Array.isArray(r.data), `${url} -> ${r.status} ${r.text.slice(0, 80)}`);
    if (r.status === 200) assert.match(r.headers['content-type'], /text\/html/);
  }

  // Lo que sigue disponible: licencia, sesión y contraseña.
  assert.deepEqual([(await ok('GET', '/api/license')).type, (await ok('GET', '/API/License/status')).locked], ['none', true]);
  assert.deepEqual((await ok('GET', '/api/auth/me')).user.modules, []);
  assert.equal((await call('GET', '/api/license', undefined, null)).status, 401);
});

test('cargar la licencia desbloquea sin reiniciar y respeta la elección de módulos; quitarla bloquea al instante', async () => {
  // Elección guardada antes (instalador o 1.26.0): solo algunos módulos.
  await srv.stop();
  fs.writeFileSync(path.join(WORK, 'modulos.json'), JSON.stringify({ modules: ['alarms', 'access', 'reports', 'telephony'] }));
  srv = await start();
  const active = () => fs.readFileSync(path.join(WORK, 'modulos-activos.txt'), 'utf8');
  assert.equal(active(), 'alarms,access,reports,telephony');

  const status = await loadLicense({ modules: ['alarms', 'automations', 'reports', 'telephony'] });
  assert.deepEqual([status.type, status.locked, status.readOnly], ['full', false, false]);
  await ok('GET', '/api/devices');
  assert.deepEqual((await ok('GET', '/api/auth/me')).user.modules, ['alarms', 'reports', 'telephony']); // elegidos y licenciados
  assert.equal((await call('GET', '/api/access/events')).data.error, 'MODULE_DISABLED');

  await removeLicense();
  assertLocked(await call('GET', '/api/devices'), 'tras quitar');
  assert.equal(active(), 'alarms,access,reports,telephony');
  await loadLicense();
  assert.deepEqual((await ok('GET', '/api/auth/me')).user.modules, ['alarms', 'access', 'reports', 'telephony']);
});

test('usuario no administrador: ve el estado público y nada más', async () => {
  const roles = await ok('GET', '/api/roles');
  const role = (Array.isArray(roles) ? roles : roles.roles).find((r) => r.name === 'Operador');
  const pw = `Op1-${crypto.randomBytes(9).toString('base64url')}`;
  await ok('POST', '/api/users', { username: 'operador1', password: pw, roleIds: [role.id] });
  const op = await login('operador1', pw);
  assert.equal((await call('POST', '/api/auth/change-password', { currentPassword: pw, newPassword: PASSWORD }, op.token)).status, 200);
  await removeLicense();
  const s = await call('GET', '/api/license/status', undefined, op.token);
  assert.deepEqual([s.status, s.data.locked, s.data.type, s.data.state], [200, true, 'none', 'none']);
  assert.equal((await call('GET', '/api/license', undefined, op.token)).status, 403);
  assert.equal((await call('POST', '/api/license', lic(), op.token)).status, 403);
  assertLocked(await call('GET', '/api/devices', undefined, op.token), 'operador');
});

test('boletos de reproducción, intermediario SIP y avisos en vivo quedan cerrados sin licencia', async () => {
  await loadLicense();
  const cam = await ok('POST', '/api/video/cameras', { protocol: 'rtsp', name: 'Cámara de prueba', mainUrl: 'rtsp://127.0.0.1:1/live' });
  const playback = await ok('GET', `/api/video/cameras/${cam.id}/playback?start=${encodeURIComponent(new Date(Date.now() - 60_000).toISOString())}&duration=10`);
  assert.notEqual((await call('GET', playback.url, undefined, null)).status, 403); // con licencia el boleto se admite

  // Intermediario SIP: un «Asterisk» que no contesta mantiene la conexión abierta mientras se negocia.
  const silent = net.createServer((s) => s.on('error', () => {}));
  await new Promise((r) => silent.listen(0, '127.0.0.1', r));
  await ok('PUT', '/api/telephony/settings', { enabled: true, ariUrl: 'http://127.0.0.1:1', ariPassword: 'x', wssPort: silent.address().port, certFingerprint: 'a'.repeat(64) });
  const web = await request(srv.port, 'POST', '/api/auth/login', { body: { username: 'admin', password: adminPw } });
  assert.equal(web.status, 200, web.text);
  const sip = () =>
    new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/sip`, 'sip', { headers: { Cookie: web.cookie, Origin: `http://127.0.0.1:${srv.port}` } });
      ws.once('open', () => resolve({ status: 101, ws }));
      ws.once('unexpected-response', (_q, res) => resolve({ status: res.statusCode, ws }));
      ws.on('error', () => {});
    });
  const before = await sip();
  assert.equal(before.status, 101);

  // Sesión de video en vivo abierta por el intermediario WHEP.
  const whep = await fetch(`http://127.0.0.1:${srv.port}/api/video/whep/cam${cam.id}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/sdp' }, body: 'v=0' });
  assert.equal(whep.status, 201);

  // Socket.IO: las salas se comprueban por lo que recibe el cliente.
  const { io } = await import(pathToFileURL(path.resolve(SERVER, '../client/node_modules/socket.io-client/build/esm/index.js')).href);
  const seen = [];
  const socket = io(`http://127.0.0.1:${srv.port}`, { auth: { token }, transports: ['websocket'], forceNew: true });
  socket.onAny((event, payload) => seen.push({ event, payload }));
  await new Promise((r, j) => {
    socket.once('connect', r);
    socket.once('connect_error', j);
  });
  const deviceEvents = () => seen.filter((e) => e.event === 'config:changed' && e.payload.module === 'devices').length;
  const touch = (name) => ok('POST', '/api/devices', { name, category: 'generic', mqttUsername: `mq-${name.length}`, mqttPassword: PASSWORD });
  await touch('Antes');
  await waitFor(() => deviceEvents() === 1, 5000);

  const closed = new Promise((r) => before.ws.once('close', r));
  await removeLicense();
  await Promise.race([closed, sleep(3000).then(() => assert.fail('la conexión SIP sigue abierta'))]);
  assert.equal((await sip()).status, 403);
  await waitFor(() => videoSeen.includes(`DELETE /cam${cam.id}/whep/sesion-1`), 5000); // se corta el video abierto
  await waitFor(() => seen.some((e) => e.event === 'license:status' && e.payload.locked), 5000);
  assertLocked(await call('GET', playback.url, undefined, null), 'boleto ya emitido');
  assertLocked(await call('GET', '/api/video/playback/cualquiera', undefined, null), 'boleto inválido');

  // Cargar vuelve a unir las salas sin reconectar.
  seen.length = 0;
  await loadLicense();
  await waitFor(() => seen.some((e) => e.event === 'license:status' && !e.payload.locked), 5000);
  await touch('Después');
  await waitFor(() => deviceEvents() >= 1, 5000);
  await removeLicense();
  // Un socket que se conecta estando bloqueado tampoco queda en ninguna sala de lectura; los avisos de licencia sí llegan.
  const late = io(`http://127.0.0.1:${srv.port}`, { auth: { token }, transports: ['websocket'], forceNew: true });
  const lateSeen = [];
  late.onAny((event, payload) => lateSeen.push({ event, payload }));
  await new Promise((r) => late.once('connect', r));
  await loadLicense();
  await waitFor(() => lateSeen.some((e) => e.event === 'license:status'), 5000);
  socket.close();
  late.close();
  silent.close();
  await ok('PUT', '/api/telephony/settings', { enabled: false });
});

test('base que venía de la demostración (1.26.0) sin archivo: bloqueada con los datos intactos; con licencia sigue igual', async () => {
  await loadLicense();
  const devices = (await ok('GET', '/api/devices')).map((d) => d.name).sort();
  assert.ok(devices.length > 0);
  await removeLicense();
  await srv.stop();
  query((db) => db.prepare(`UPDATE license SET demo_started_at = '2026-12-01T00:00:00.000Z', demo_expires_at = '2027-03-01T00:00:00.000Z' WHERE id = 1`).run());
  srv = await start();
  assertLocked(await call('GET', '/api/devices'), 'demo 1.26.0');
  assert.equal((await ok('GET', '/api/license')).type, 'none');
  assert.equal(query((db) => db.prepare('SELECT demo_expires_at AS d FROM license').get().d), '2027-03-01T00:00:00.000Z');
  assert.ok(query((db) => db.prepare('SELECT COUNT(*) AS n FROM cameras').get().n) > 0);

  await loadLicense();
  await srv.stop();
  srv = await start(); // con licencia ya cargada, el arranque sigue igual
  assert.deepEqual((await ok('GET', '/api/devices')).map((d) => d.name).sort(), devices);
  assert.deepEqual((await ok('GET', '/api/auth/me')).user.modules, ['alarms', 'access', 'reports', 'telephony']); // la elección anterior
});
