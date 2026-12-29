// Cámaras Yoosee (1.23.1) con el servidor real: migración sin reconfigurar MediaMTX, alta con detección, PTZ con parada
// automática, posiciones no soportadas, "auto", NVR anterior (409) y actual (agente real), y que la contraseña no salga en
// respuestas ni registros. Todo en 127.0.0.1 y puertos efímeros.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { yooseeSim } from './yoosee-sim.mjs';
import { createAgent } from '../../nvr-agent/src/app.js';
import { loadConfig } from '../../nvr-agent/src/config.js';
import { verifyRequest, generateKey } from '../../nvr-agent/src/sign.js';
import { ADMIN_INITIAL_PASSWORD } from './initial-code.mjs';

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-yoosee-'));
const DB = path.join(WORK, 'yoosee.db');
const PW = `Yo${crypto.randomBytes(8).toString('hex')}`;
const SECRET = crypto.randomBytes(24).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const freePort = async () => {
  const s = net.createServer();
  const p = await listen(s);
  await new Promise((r) => s.close(r));
  return p;
};
async function waitFor(fn, ms = 15000, step = 80) {
  const t0 = Date.now();
  for (;;) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timeout esperando condición');
    await sleep(step);
  }
}

/** API de control de un MediaMTX falso (guarda paths y anota las escrituras). */
function fakeMtx() {
  const paths = new Map();
  const writes = [];
  let lists = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const json = (s, d) => res.writeHead(s, { 'Content-Type': 'application/json' }).end(JSON.stringify(d));
      const u = new URL(req.url, 'http://x');
      if (u.pathname.endsWith('/list')) {
        lists++;
        return json(200, { pageCount: 1, items: [...paths].map(([name, c]) => ({ name, ...c })) });
      }
      const m = /^\/v3\/config\/paths\/(add|replace|delete)\/(\w+)$/.exec(u.pathname);
      if (!m) return json(404, {});
      writes.push(`${m[1]} ${m[2]}`);
      if (m[1] === 'delete') return json(paths.delete(m[2]) ? 200 : 404, {});
      if (m[1] === 'replace' && !paths.has(m[2])) return json(404, {});
      paths.set(m[2], JSON.parse(body));
      json(200, {});
    });
  });
  return { server, paths, writes, lists: () => lists };
}

/** Agente anterior a 1.23.1: no anuncia capacidades. */
function oldAgent(key) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (!verifyRequest(key, { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) }).ok) return res.writeHead(401).end('{}');
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(req.url === '/status' ? { version: '1.23.0', mediamtx: true, cameras: 0, disk: { total: 100, free: 90 } } : { cameras: [] }));
    });
  });
  return server;
}

let base;
let env;
let proc;
let log = '';
let token;
const seen = [];
const mtx = fakeMtx();
const nodeMtx = fakeMtx();
let cam; // Yoosee solo UDP
let camTcp;
let agent;
let old;
const KEY_OLD = generateKey();
const KEY_NEW = generateKey();

async function api(method, url, body) {
  const r = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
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
  const r = await api(method, url, body);
  assert.ok(r.status < 300, `${method} ${url} -> ${r.status} ${r.text}`);
  return r.data;
};

async function startServer() {
  proc = spawn(process.execPath, ['test/_servidor-con-licencia.mjs'], { cwd: SERVER, env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  await waitFor(async () => (await fetch(`${base}/api/auth/me`)).status === 401, 30000);
}
async function stopServer() {
  const gone = new Promise((r) => proc.once('exit', r));
  proc.kill();
  await gone;
}

before(async () => {
  cam = await yooseeSim({ password: PW, mode: 'udp461' });
  camTcp = await yooseeSim({ password: PW });
  const mport = await listen(mtx.server);
  const nport = await listen(nodeMtx.server);
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  env = {
    ...process.env, PORT: String(port), MQTT_PORT: String(await freePort()), MQTT_WS_PORT: String(await freePort()), DB_FILE: DB,
    SESSION_SECRET: SECRET, TRUST_PROXY: 'false', MEDIAMTX_API: `http://127.0.0.1:${mport}`, HEALTH_TIMEOUT_SEC: '120',
    MEDIAMTX_SYNC_MS: '400', NVR_POLL_MS: '300',
  };
  const mbase = `http://127.0.0.1:${nport}`;
  const cfg = {
    ...loadConfig({ NVR_DATA_DIR: path.join(WORK, 'nvr'), NVR_RECORDINGS_DIR: path.join(WORK, 'rec'), NVR_BIND: '127.0.0.1' }),
    port: 0, mediamtxApi: mbase, mediamtxWebrtc: mbase, mediamtxPlayback: mbase, reconcileMs: 300, janitorMs: 3_600_000,
  };
  agent = createAgent(cfg, { key: KEY_NEW, log: (m) => (log += `${m}\n`) });
  await agent.start();
  old = oldAgent(KEY_OLD);
  await listen(old);
  await startServer();
  const code = ADMIN_INITIAL_PASSWORD;
  const login = await ok('POST', '/api/auth/desktop/login', { username: 'admin', password: code });
  token = login.token;
  await ok('POST', '/api/auth/change-password', { currentPassword: code, newPassword: `Aa1-${crypto.randomBytes(9).toString('base64url')}` });
});

after(async () => {
  try {
    proc?.kill();
  } catch {
    /* ya terminó */
  }
  cam?.close();
  camTcp?.close();
  await agent?.stop();
  for (const s of [old, mtx.server, nodeMtx.server]) {
    s?.closeAllConnections();
    s?.close();
  }
  await sleep(300);
  fs.rmSync(WORK, { recursive: true, force: true });
});

let existing; // cámara "de antes" de la actualización

test('migración: las cámaras existentes quedan en TCP y no se reconfiguran (reconfigurar corta la grabación)', async () => {
  existing = await ok('POST', '/api/video/cameras', {
    protocol: 'rtsp', name: 'Antigua', mainUrl: `rtsp://127.0.0.1:${camTcp.rtspPort}/onvif1`, username: 'admin', password: PW, recordMode: 'continuous',
  });
  assert.equal(existing.rtspTransport, 'tcp');
  assert.equal(existing.ptzPresets, null);
  await waitFor(() => mtx.paths.has(`cam${existing.id}`));
  await stopServer();
  const db = new Database(DB); // base como la de 1.23.0: sin las columnas nuevas
  db.exec('ALTER TABLE cameras DROP COLUMN rtsp_transport');
  db.exec('ALTER TABLE cameras DROP COLUMN ptz_presets');
  db.close();
  mtx.writes.length = 0;
  const before = mtx.lists();
  await startServer();
  await waitFor(() => mtx.lists() >= before + 3);
  assert.deepEqual(mtx.writes, []);
  assert.equal((await ok('GET', `/api/video/cameras/${existing.id}`)).rtspTransport, 'tcp');
});

let udp; // Yoosee creada desde la detección (UDP)

test('API: detectar y guardar una Yoosee que solo entrega por UDP', async () => {
  const detectBody = { host: '127.0.0.1', password: PW, onvifPort: cam.port, brand: 'yoosee' };
  assert.equal((await api('POST', '/api/video/detect', { ...detectBody, brand: 'otra' })).status, 400);
  const wrong = await api('POST', '/api/video/detect', { ...detectBody, password: 'mala' });
  assert.equal(wrong.status, 422);
  assert.equal(wrong.data.error, 'DETECT_AUTH');
  assert.match(wrong.data.message, /contraseña no es correcta.*conexión NVR/);
  const d = await ok('POST', '/api/video/detect', detectBody);
  assert.equal(d.rtspTransport, 'udp');
  assert.equal(d.brand, 'yoosee');
  udp = await ok('POST', '/api/video/cameras', { detectionId: d.detectionId, name: 'Yoosee', host: '127.0.0.1', username: '', password: PW });
  assert.equal(udp.rtspTransport, 'udp');
  assert.equal(udp.username, 'admin');
  assert.equal(udp.ptzSupported, true);
  assert.equal(udp.ptzPresets, false);
  await waitFor(() => mtx.paths.get(`cam${udp.id}`)?.rtspTransport === 'udp' && mtx.paths.get(`cam${udp.id}s`)?.rtspTransport === 'udp');
  assert.equal((await api('PUT', `/api/video/cameras/${udp.id}`, { rtspTransport: 'sctp' })).status, 400);
});

test('PTZ: mueve con el cliente mínimo, para solo al vencer la concesión; posiciones no soportadas', async () => {
  cam.ops.length = 0;
  await ok('POST', `/api/video/cameras/${udp.id}/ptz/move`, { x: 0.5 });
  await waitFor(() => cam.ops.some((o) => o.op === 'Stop'), 5000);
  const move = cam.ops.find((o) => o.op === 'ContinuousMove');
  const stop = cam.ops.find((o) => o.op === 'Stop');
  assert.ok(move.xml.includes('IPCProfilesToken0') && move.xml.includes('x="0.5"') && move.path === '/onvif/ptz_service');
  assert.ok(stop.t - move.t >= 400 && stop.t - move.t < 2500, `parada a los ${stop.t - move.t} ms`);
  // Ya se sabe que no las admite: ni se consulta a la cámara.
  cam.ops.length = 0;
  const p = await api('GET', `/api/video/cameras/${udp.id}/ptz/presets`);
  assert.equal(p.status, 409);
  assert.equal(p.data.error, 'PTZ_NO_SOPORTADO');
  assert.equal(cam.ops.length, 0);
  // Sin saberlo: el corte, con la cámara respondiendo otra consulta, se recuerda.
  const db = new Database(DB);
  db.prepare('UPDATE cameras SET ptz_presets = NULL WHERE id = ?').run(udp.id);
  db.close();
  const q = await api('GET', `/api/video/cameras/${udp.id}/ptz/presets`);
  assert.equal(q.status, 409);
  assert.match(q.data.message, /no admite posiciones/);
  assert.equal((await ok('GET', `/api/video/cameras/${udp.id}`)).ptzPresets, false);
});

test('transporte "auto": se prueba en segundo plano y se guarda', async () => {
  const c = await ok('POST', '/api/video/cameras', {
    protocol: 'rtsp', name: 'Auto', mainUrl: `rtsp://127.0.0.1:${cam.rtspPort}/onvif1`, username: 'admin', password: PW, rtspTransport: 'auto',
  });
  assert.equal(c.rtspTransport, 'tcp');
  await waitFor(async () => (await ok('GET', `/api/video/cameras/${c.id}`)).rtspTransport === 'udp');
  await ok('DELETE', `/api/video/cameras/${c.id}`);
});

const addNvr = async (name, server, key) => {
  const n = await ok('POST', '/api/nvr', { name, host: '127.0.0.1', agentPort: server.address().port, key, autoAssign: false });
  await waitFor(async () => (await ok('GET', `/api/nvr/${n.id}`)).status === 'online');
  return n;
};
const refused = (r) => {
  assert.equal(r.status, 409, r.text);
  assert.deepEqual(r.data, { error: 'NVR_UPDATE_REQUIRED', message: 'Actualice este NVR a la versión 1.23.1 para usar cámaras por UDP.' });
};

test('NVR anterior: no se le asigna una cámara UDP por ninguna vía; la TCP va sin el campo nuevo', async () => {
  const n = await addNvr('Viejo', old, KEY_OLD);
  refused(await api('PUT', `/api/video/cameras/${udp.id}`, { nvrId: n.id }));
  refused(await api('POST', '/api/video/cameras', { name: 'x', host: '127.0.0.1', nvrId: n.id, rtspTransport: 'udp' }));
  refused(await api('PUT', `/api/nvr/${n.id}/cameras`, { cameraIds: [udp.id] }));
  await ok('PUT', `/api/nvr/${n.id}/cameras`, { cameraIds: [existing.id] });
  refused(await api('PUT', `/api/video/cameras/${existing.id}`, { rtspTransport: 'udp' }));
  // "auto" que daría UDP: no rompe, avisa y conserva TCP.
  await ok('PUT', `/api/video/cameras/${existing.id}`, { mainUrl: `rtsp://127.0.0.1:${cam.rtspPort}/onvif1`, rtspTransport: 'auto', password: PW }); // cambia el puerto: hay que escribirla de nuevo
  const c = await waitFor(async () => {
    const v = await ok('GET', `/api/video/cameras/${existing.id}`);
    return /Actualice este NVR/.test(v.lastError ?? '') && v;
  });
  assert.equal(c.rtspTransport, 'tcp');
  await ok('PUT', `/api/nvr/${n.id}/cameras`, { cameraIds: [] });
});

test('NVR actual (agente real): recibe el transporte UDP, lo guarda y lo aplica', async () => {
  const n = await addNvr('Nuevo', agent.server, KEY_NEW);
  await ok('PUT', `/api/video/cameras/${udp.id}`, { nvrId: n.id });
  await waitFor(() => nodeMtx.paths.get(`cam${udp.id}`)?.rtspTransport === 'udp');
  assert.equal(agent.state.paths[`cam${udp.id}`].transport, 'udp');
  // Cambiar solo el transporte (misma fuente) también llega al nodo.
  await ok('PUT', `/api/video/cameras/${udp.id}`, { rtspTransport: 'tcp' });
  await waitFor(() => nodeMtx.paths.get(`cam${udp.id}`)?.rtspTransport === 'tcp');
  assert.ok(!('transport' in agent.state.paths[`cam${udp.id}`]));
  // Estado estable: la reconciliación no reemplaza paths sin cambios.
  await sleep(700);
  nodeMtx.writes.length = 0;
  await sleep(900);
  assert.deepEqual(nodeMtx.writes, []);
});

test('la contraseña de la cámara no aparece en respuestas ni en registros', () => {
  assert.ok(!seen.join('\n').includes(PW));
  assert.ok(!log.includes(PW));
});
