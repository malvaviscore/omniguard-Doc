// DetecciÃ³n ONVIF + PTZ contra el simulador (tools/onvif-sim, en este mismo proceso y en puertos aleatorios) y el servidor real.
// Cubre: detecciÃ³n y alta con asignaciÃ³n automÃ¡tica, PTZ (mover, hombre muerto, presets), permisos, auditorÃ­a y que
// ninguna respuesta lleve la contraseÃ±a de la cÃ¡mara. ContraseÃ±as generadas; no se imprimen.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ADMIN_INITIAL_PASSWORD } from './initial-code.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(here, '..');
const SIM = path.resolve(here, '../../tools/onvif-sim/src');
const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-ptz-'));
fs.mkdirSync(WORK, { recursive: true });

const freePort = () => new Promise((res) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => res(p));
  });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 15000, step = 100) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timeout esperando condiciÃ³n');
    await sleep(step);
  }
}

let ports;
let base;
let token;
let proc;
let sim; // { server, ptz, port }
const adminPw = `Aa1-${crypto.randomBytes(9).toString('base64url')}`;
const camPw = `Cp${crypto.randomBytes(9).toString('base64url')}`; // contraseÃ±a de la cÃ¡mara simulada
const seen = []; // todo el texto que devolviÃ³ la API (para verificar que no lleva la contraseÃ±a de la cÃ¡mara)

async function http(method, url, body, tok = token) {
  const r = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  seen.push(text);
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

async function loginAs(username, password) {
  const l = await (await fetch(`${base}/api/auth/desktop/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).json();
  const np = `${password}z`;
  assert.equal((await http('POST', '/api/auth/change-password', { currentPassword: password, newPassword: np }, l.token)).status, 200);
  return l.token;
}

const simLog = () => sim.ptz.log;
const countOps = (op) => simLog().filter((e) => e.op === op).length;

before(async () => {
  // CÃ¡mara simulada: onvif.js + ptz.js del simulador, sin ffmpeg ni MediaMTX (solo SOAP).
  process.env.SIM_RTSP_PORT = String(await freePort()); // puerto cerrado: la prueba no toca otros servicios del equipo
  const { crearServidorOnvif } = await import(pathToFileURL(path.join(SIM, 'onvif.js')).href);
  const { PtzState } = await import(pathToFileURL(path.join(SIM, 'ptz.js')).href);
  const port = await freePort();
  const cam = { id: 1, name: 'Sim PTZ', manufacturer: 'SimCo', model: 'PTZ-1', firmware: '9.9', serial: 'SN1', username: 'admin', password: camPw, onvifPort: port, rtspPath: 'sim1', uuid: crypto.randomUUID(), ptz: true };
  const ptz = new PtzState(1, { escribir: false });
  const video = { width: 1920, height: 1080, fps: 25, h264Profile: 'Main', gop: 50, bitrate: 2500, sub: { width: 640, height: 360, fps: 25, h264Profile: 'Main', gop: 50, bitrate: 900 } };
  const server = crearServidorOnvif(() => cam, () => video, () => ptz);
  await server.iniciar(port);
  sim = { server, ptz, port };

  ports = { http: await freePort(), mqtt: await freePort(), ws: await freePort() };
  base = `http://127.0.0.1:${ports.http}`;
  const db = path.join(WORK, 'ptz-test.db');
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
  assert.equal((await http('POST', '/api/auth/change-password', { currentPassword: initialCode, newPassword: adminPw })).status, 200);
});

after(async () => {
  try {
    proc?.kill();
  } catch {
    /* ya terminÃ³ */
  }
  await sim?.server.detener();
  await sleep(300);
});

let cam; // cÃ¡mara creada desde la detecciÃ³n

test('POST /detect: ONVIF encuentra 2 streams, los clasifica y detecta PTZ; sin credenciales en la respuesta', async () => {
  const bad = await http('POST', '/api/video/detect', { host: '127.0.0.1', username: 'admin', password: 'incorrecta', onvifPort: sim.port, only: 'onvif' });
  assert.equal(bad.status, 422);
  assert.equal(bad.data.error, 'DETECT_AUTH');
  assert.match(bad.data.message, /credenciales incorrectas/i);

  // Sin `only`: ONVIF rechaza las credenciales y el puerto RTSP está cerrado -> sigue siendo "credenciales incorrectas"
  const closed = await freePort();
  const bad2 = await http('POST', '/api/video/detect', { host: '127.0.0.1', username: 'admin', password: 'incorrecta', onvifPort: sim.port, rtspPort: closed });
  assert.equal(bad2.status, 422);
  assert.equal(bad2.data.error, 'DETECT_AUTH');
  // Nada que responda: inalcanzable (no "credenciales")
  const none = await http('POST', '/api/video/detect', { host: '127.0.0.1', username: 'admin', password: camPw, onvifPort: closed, rtspPort: closed });
  assert.equal(none.status, 422);
  assert.equal(none.data.error, 'DETECT_UNREACHABLE');
  const d = await ok('POST', '/api/video/detect', { host: '127.0.0.1', username: 'admin', password: camPw, onvifPort: sim.port });
  assert.equal(d.method, 'onvif');
  assert.equal(d.onvifPort, sim.port);
  assert.deepEqual(d.device, { manufacturer: 'SimCo', model: 'PTZ-1', firmware: '9.9', serial: 'SN1' }, JSON.stringify(d.device));
  assert.deepEqual(d.streams.map((s) => [s.token, s.role, s.width, s.height, s.codec, s.fps]), [
    ['profile_1', 'main', 1920, 1080, 'H264', 25],
    ['profile_2', 'sub', 640, 360, 'H264', 25],
  ]);
  assert.ok(d.streams.every((s) => /^rtsp:\/\/[^@]+$/.test(s.url)), 'URL sin credenciales');
  assert.equal(d.ptz.supported, true);
  assert.ok(d.detectionId);
  globalThis.__detection = d;

  // ValidaciÃ³n
  assert.equal((await http('POST', '/api/video/detect', { host: '' })).status, 400);
  assert.equal((await http('POST', '/api/video/detect', { host: '127.0.0.1', only: 'otra' })).status, 400);
});

test('POST /cameras con la detecciÃ³n: asigna visualizaciÃ³n=sub y grabaciÃ³n=main, PTZ y puerto sin pasos extra', async () => {
  const d = globalThis.__detection;
  const r = await http('POST', '/api/video/cameras', { name: 'Sim PTZ', host: '127.0.0.1', username: 'admin', password: camPw, detectionId: d.detectionId });
  assert.equal(r.status, 201, r.text);
  cam = r.data;
  assert.equal(cam.protocol, 'onvif');
  assert.equal(cam.port, sim.port);
  assert.equal(cam.liveProfileToken, 'profile_2');
  assert.equal(cam.recordProfileToken, 'profile_1');
  assert.ok(cam.liveUri && cam.recordUri && cam.liveUri !== cam.recordUri);
  assert.equal(cam.ptzSupported, true);
  assert.equal(cam.status, 'online');
  assert.equal(cam.manufacturer, 'SimCo');
  assert.equal(cam.hasPassword, true);
  assert.equal(cam.password, undefined);
  // La detecciÃ³n se consume: no se puede reutilizar
  assert.equal((await http('POST', '/api/video/cameras', { name: 'Otra', host: '127.0.0.1', username: 'admin', password: camPw, detectionId: d.detectionId })).status, 410);
  // La lista incluye ptzSupported
  const list = await ok('GET', '/api/video/cameras');
  assert.equal(list.find((c) => c.id === cam.id).ptzSupported, true);
});

test('PTZ: mover envÃ­a ContinuousMove escalado y el hombre muerto detiene la cÃ¡mara sin renovaciÃ³n', async () => {
  const before = countOps('Stop');
  const r = await ok('POST', `/api/video/cameras/${cam.id}/ptz/move`, { x: 1, y: -0.5, zoom: 0, speed: 0.5 });
  assert.equal(r.ok, true);
  assert.equal(r.leaseMs, 700);
  const mv = simLog().filter((e) => e.op === 'ContinuousMove').at(-1);
  assert.equal(mv.x, 0.5);
  assert.equal(mv.y, -0.25);
  assert.equal(sim.ptz.moveStatus.panTilt, 'MOVING');
  // Sin renovar, el servidor detiene la cÃ¡mara (lease 700 ms)
  await waitFor(async () => countOps('Stop') > before, 3000, 50);
  assert.equal(sim.ptz.moveStatus.panTilt, 'IDLE');
  assert.equal(sim.ptz.vel.x, 0);
});

test('PTZ: renovar cada 300 ms mantiene el movimiento sin reenviar a la cÃ¡mara; stop explÃ­cito es inmediato', async () => {
  const stops0 = countOps('Stop');
  const moves0 = countOps('ContinuousMove');
  for (let i = 0; i < 6; i++) {
    await ok('POST', `/api/video/cameras/${cam.id}/ptz/move`, { x: 0, y: 1, zoom: 0, speed: 1 });
    await sleep(300);
  }
  assert.equal(countOps('Stop'), stops0, 'no debe detenerse mientras se renueva');
  const sent = countOps('ContinuousMove') - moves0;
  assert.ok(sent >= 1 && sent <= 3, `el mismo movimiento no se reenvÃ­a en cada renovaciÃ³n (enviados: ${sent})`);
  assert.equal(sim.ptz.moveStatus.panTilt, 'MOVING');
  await ok('POST', `/api/video/cameras/${cam.id}/ptz/stop`, {});
  assert.equal(sim.ptz.moveStatus.panTilt, 'IDLE');
  assert.equal(countOps('Stop'), stops0 + 1);
  // El simulador integrÃ³ el movimiento
  assert.ok(sim.ptz.pos.y > 0.3, `tilt acumulado: ${sim.ptz.pos.y}`);
});

test('PTZ: validaciones de x/y/zoom/speed', async () => {
  const p = `/api/video/cameras/${cam.id}/ptz/move`;
  assert.equal((await http('POST', p, { x: 2 })).status, 400);
  assert.equal((await http('POST', p, { x: 'a' })).status, 400);
  assert.equal((await http('POST', p, { x: 0.5, speed: 0 })).status, 400);
  assert.equal((await http('POST', p, { x: 0.5, speed: 1.5 })).status, 400);
  assert.equal((await http('POST', '/api/video/cameras/9999/ptz/move', { x: 1 })).status, 404);
});

test('PTZ: presets (guardar, listar, ir, borrar) y errores del simulador', async () => {
  const created = await http('POST', `/api/video/cameras/${cam.id}/ptz/presets`, { name: 'Entrada' });
  assert.equal(created.status, 201, created.text);
  assert.ok(created.data.token);
  const list = await ok('GET', `/api/video/cameras/${cam.id}/ptz/presets`);
  assert.deepEqual(list.presets.map((p) => p.name), ['Entrada']);
  const before = countOps('GotoPreset');
  await ok('POST', `/api/video/cameras/${cam.id}/ptz/presets/${encodeURIComponent(created.data.token)}/goto`, {});
  assert.equal(countOps('GotoPreset'), before + 1);
  assert.equal((await http('POST', `/api/video/cameras/${cam.id}/ptz/presets`, { name: '' })).status, 400);
  await ok('DELETE', `/api/video/cameras/${cam.id}/ptz/presets/${encodeURIComponent(created.data.token)}`);
  assert.deepEqual((await ok('GET', `/api/video/cameras/${cam.id}/ptz/presets`)).presets, []);
  const gone = await http('POST', `/api/video/cameras/${cam.id}/ptz/presets/${encodeURIComponent(created.data.token)}/goto`, {});
  assert.equal(gone.status, 502);
  assert.equal(gone.data.error, 'PTZ_ERROR');
});

test('PTZ: cÃ¡mara sin PTZ responde 409 PTZ_NO_SOPORTADO', async () => {
  const c = await ok('POST', '/api/video/cameras', { protocol: 'rtsp', name: 'Fija', mainUrl: 'rtsp://127.0.0.1:9/11', username: 'u', password: 'p' });
  assert.equal(c.ptzSupported, false);
  for (const [m, u, b] of [['POST', 'ptz/move', { x: 1 }], ['POST', 'ptz/stop', {}], ['GET', 'ptz/presets']]) {
    const r = await http(m, `/api/video/cameras/${c.id}/${u}`, b);
    assert.equal(r.status, 409, `${m} ${u}`);
    assert.equal(r.data.error, 'PTZ_NO_SOPORTADO');
  }
});

test('permisos PTZ: sin acceso a Video no mueve; con lectura el Operador mueve pero no guarda ni borra presets', async () => {
  const roles = await ok('GET', '/api/roles');
  const op = (Array.isArray(roles) ? roles : roles.roles).find((r) => r.name === 'Operador');
  assert.ok(op, 'rol Operador');
  const pw = `Op1-${crypto.randomBytes(9).toString('base64url')}`;
  await ok('POST', '/api/users', { username: 'oper1', password: pw, roleIds: [op.id] });
  const otok = await loginAs('oper1', pw);
  const mv = (tok) => http('POST', `/api/video/cameras/${cam.id}/ptz/move`, { x: 1 }, tok);

  await ok('PUT', `/api/roles/${op.id}/permissions`, { permissions: { video: 'none' } });
  assert.equal((await mv(otok)).status, 403);
  assert.equal((await http('POST', `/api/video/cameras/${cam.id}/ptz/stop`, {}, otok)).status, 403);
  assert.equal((await http('GET', `/api/video/cameras/${cam.id}/ptz/presets`, undefined, otok)).status, 403);
  assert.equal((await http('POST', `/api/video/cameras/${cam.id}/ptz/move`, { x: 1 }, null)).status, 401);

  await ok('PUT', `/api/roles/${op.id}/permissions`, { permissions: { video: 'read' } });
  assert.equal((await mv(otok)).status, 200);
  assert.equal((await http('POST', `/api/video/cameras/${cam.id}/ptz/stop`, {}, otok)).status, 200);
  assert.equal((await http('GET', `/api/video/cameras/${cam.id}/ptz/presets`, undefined, otok)).status, 200);
  assert.equal((await http('POST', `/api/video/cameras/${cam.id}/ptz/presets`, { name: 'X' }, otok)).status, 403);
  assert.equal((await http('DELETE', `/api/video/cameras/${cam.id}/ptz/presets/preset_1`, undefined, otok)).status, 403);
  // detectar y re-detectar requieren escritura
  assert.equal((await http('POST', '/api/video/detect', { host: '127.0.0.1' }, otok)).status, 403);
  assert.equal((await http('POST', `/api/video/cameras/${cam.id}/detect`, {}, otok)).status, 403);
});

test('al desconectarse el usuario (socket) se detiene la cÃ¡mara sin esperar el vencimiento', async () => {
  const req = createRequire(path.resolve(here, '../../client/package.json'));
  const { io } = req('socket.io-client');
  const s = io(base, { auth: { token }, transports: ['websocket'], reconnection: false });
  await waitFor(async () => s.connected, 10000);
  await sleep(200);
  const stops0 = countOps('Stop');
  await ok('POST', `/api/video/cameras/${cam.id}/ptz/move`, { x: -1 });
  const t0 = Date.now();
  s.close();
  await waitFor(async () => countOps('Stop') > stops0, 3000, 25);
  assert.ok(Date.now() - t0 < 450, `stop por desconexiÃ³n en ${Date.now() - t0} ms (el vencimiento tardarÃ­a ~700 ms)`);
});

test('POST /cameras (ONVIF manual) asigna los perfiles solo; POST /cameras/:id/detect usa las credenciales guardadas', async () => {
  const c = await ok('POST', '/api/video/cameras', { name: 'Manual', host: '127.0.0.1', port: sim.port, username: 'admin', password: camPw });
  assert.equal(c.liveProfileToken, null); // al responder todavÃ­a no
  const done = await waitFor(async () => {
    const x = await ok('GET', `/api/video/cameras/${c.id}`);
    return x.liveProfileToken && x.recordProfileToken ? x : null;
  }, 15000);
  assert.equal(done.liveProfileToken, 'profile_2');
  assert.equal(done.recordProfileToken, 'profile_1');
  assert.equal(done.ptzSupported, true);
  assert.equal(done.status, 'online');

  // Re-detectar con las credenciales guardadas
  const r = await ok('POST', `/api/video/cameras/${c.id}/detect`, {});
  assert.equal(r.detection.method, 'onvif');
  assert.equal(r.detection.streams.length, 2);
  assert.equal(r.liveProfileToken, 'profile_2');
  assert.equal(r.ptzSupported, true);
  assert.equal((await http('POST', '/api/video/cameras/99999/detect', {})).status, 404);
});

test('auditorÃ­a: una sola sesiÃ³n PTZ por usuario y cÃ¡mara, presets registrados y textos legibles', async () => {
  const { default: Database } = await import('better-sqlite3');
  const raw = new Database(path.join(WORK, 'ptz-test.db'), { readonly: true });
  const rows = raw.prepare(`SELECT a.action, a.detail, u.username FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.action LIKE 'camera_%'`).all();
  raw.close();
  const by = (a) => rows.filter((r) => r.action === a);
  assert.equal(by('camera_ptz_session').filter((r) => r.username === 'admin' && JSON.parse(r.detail).id === cam.id).length, 1);
  assert.equal(by('camera_ptz_preset_set').length, 1);
  assert.equal(by('camera_ptz_preset_removed').length, 1);
  assert.ok(by('camera_detected').length >= 1);
  const { describeAudit } = await import('../src/auditText.js');
  for (const r of rows) {
    const t = describeAudit(r, {});
    assert.ok(t.detailText && !/[{}]|undefined|null/.test(t.detailText), `${r.action}: ${t.detailText}`);
  }
});

test('ninguna respuesta de la API incluye la contraseÃ±a de la cÃ¡mara', () => {
  assert.ok(seen.length > 30);
  for (const t of seen) assert.ok(!t.includes(camPw), 'la contraseÃ±a de la cÃ¡mara apareciÃ³ en una respuesta');
});
