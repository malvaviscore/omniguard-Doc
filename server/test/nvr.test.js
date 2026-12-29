// Nodos NVR (1.21.0): alta/prueba/edición de NVR, estado y alarma técnica, asignación de cámaras con capacidad e historial,
// sincronización por nodo, video en vivo por el nodo, reproducción de grabaciones (lista, ticket, streaming con Range, clip) y que
// la clave del nodo o las contraseñas de cámaras nunca salgan en una respuesta. Usa agentes NVR falsos que verifican la firma con el
// mismo código del agente real (nvr-agent/src/sign.js) y un MediaMTX local falso. Corre el servidor real como subproceso.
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
import { verifyRequest, signRequest, parseTicket, generateKey, formatKey } from '../../nvr-agent/src/sign.js';
import { ADMIN_INITIAL_PASSWORD } from './initial-code.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(here, '..');
const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-nvr-'));
fs.mkdirSync(WORK, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => res(p));
  });
});
async function waitFor(fn, ms = 15000, step = 80) {
  const t0 = Date.now();
  for (;;) {
    const v = await Promise.resolve(fn()).catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timeout esperando condición');
    await sleep(step);
  }
}

const SECRET = crypto.randomBytes(24).toString('hex');
const CAM_PW = `Cam${crypto.randomBytes(6).toString('hex')}Pw`; // contraseña de las cámaras: no debe salir en ninguna respuesta
const KEY_A = generateKey();
const KEY_B = generateKey();
const SDP_ANSWER = 'v=0\r\no=- 1 1 IN IP4 10.9.9.9\r\ns=-\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n';

/** Agente NVR falso: verifica la firma HMAC con el código del agente real y guarda lo que recibe. */
class FakeAgent {
  constructor(key) {
    this.key = key;
    this.down = false;
    this.cams = new Map();
    this.calls = [];
    this.badSig = [];
    this.disk = { total: 1_000_000_000_000, free: 600_000_000_000 };
    this.segments = [];
    this.server = http.createServer((req, res) => this.handle(req, res));
  }

  async listen() {
    this.port = await new Promise((r) => this.server.listen(0, '127.0.0.1', () => r(this.server.address().port)));
  }

  handle(req, res) {
    if (this.down) return req.socket.destroy();
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const v = verifyRequest(this.key, { method: req.method, url: req.url, headers: req.headers, body });
      if (!v.ok) {
        this.badSig.push(v.reason);
        return res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'UNAUTHORIZED', reason: v.reason }));
      }
      const u = new URL(req.url, 'http://x');
      this.calls.push({ method: req.method, path: u.pathname, query: u.search, headers: req.headers, body: body.toString('utf8') });
      const json = (s, d) => res.writeHead(s, { 'Content-Type': 'application/json' }).end(JSON.stringify(d));
      let m;
      if (req.method === 'GET' && u.pathname === '/status')
        return json(200, { version: '1.21.0-fake', cpuPercent: 12.5, memPercent: 40, disk: { path: '/rec', ...this.disk }, mediamtx: true, cameras: [...this.cams.values()].filter((c) => c.record).length, platform: 'fake' });
      if (req.method === 'GET' && u.pathname === '/cameras')
        return json(200, { cameras: [...this.cams].map(([p, c]) => ({ path: p, sourceHash: crypto.createHash('sha256').update(c.source).digest('hex'), record: c.record, retentionDays: c.retentionDays, ready: true })) });
      if ((m = /^\/cameras\/(cam\d+s?)$/.exec(u.pathname))) {
        if (req.method === 'PUT') {
          this.cams.set(m[1], JSON.parse(body.toString('utf8')));
          return json(200, { ok: true, applied: true });
        }
        if (req.method === 'DELETE') {
          this.cams.delete(m[1]);
          return json(200, { ok: true });
        }
      }
      if (u.pathname.startsWith('/whep/')) {
        if (req.method === 'POST') return res.writeHead(201, { 'Content-Type': 'application/sdp', Location: `/${u.pathname.split('/')[2]}/whep/sess-${this.port}` }).end(SDP_ANSWER);
        return res.writeHead(200).end();
      }
      if (u.pathname === '/playback/list') return json(200, { segments: this.segments });
      if (u.pathname === '/playback/get') {
        if (req.headers.range) return res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Range': 'bytes 2-5/10', 'Content-Length': '4', 'Accept-Ranges': 'bytes' }).end('cdef');
        return res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': '10', 'Accept-Ranges': 'bytes' }).end('NODE-MP4-!');
      }
      json(404, { error: 'NOT_FOUND' });
    });
  }

  find(method, p) {
    return this.calls.filter((c) => c.method === method && (p instanceof RegExp ? p.test(c.path) : c.path === p));
  }
}

let base;
let proc;
let log = '';
let adminTok;
let supTok;
let opTok;
let localMtx;
let localPaths; // MediaMTX local falso: nombre -> conf
let localCalls;
let localSegments = [];
let A;
let B;
const bodies = []; // todas las respuestas, para comprobar que no filtran claves ni contraseñas
const adminPw = `Aa1-${crypto.randomBytes(9).toString('base64url')}`;

async function api(method, url, { body, tok = adminTok, headers = {}, raw = false } = {}) {
  const r = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}), ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...headers },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  const text = await r.text();
  bodies.push(`${method} ${url}\n${text}`);
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* no es JSON */
  }
  return { status: r.status, data, text, headers: r.headers };
}
const ok = async (method, url, opts) => {
  const r = await api(method, url, opts);
  assert.ok(r.status < 300, `${method} ${url} -> ${r.status} ${r.text}`);
  return r.data;
};
const dbq = (sql, ...args) => {
  const d = new Database(path.join(WORK, 'nvr-test.db'), { readonly: true });
  try {
    return d.prepare(sql).all(...args);
  } finally {
    d.close();
  }
};

async function loginAs(username, password) {
  const l = await (await fetch(`${base}/api/auth/desktop/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).json();
  const np = `${password}z`;
  assert.equal((await api('POST', '/api/auth/change-password', { body: { currentPassword: password, newPassword: np }, tok: l.token })).status, 200);
  return l.token;
}

const nvrBody = (agent, extra = {}) => ({ name: 'NVR bodega', host: '127.0.0.1', agentPort: agent.port, webrtcPort: 18889, key: formatKey(agent.key), maxCameras: 2, defaultRetentionDays: 7, location: 'Sala técnica', ...extra });

before(async () => {
  A = new FakeAgent(KEY_A);
  B = new FakeAgent(KEY_B);
  await A.listen();
  await B.listen();
  localPaths = new Map();
  localCalls = [];
  // MediaMTX local falso: API de control, WHEP y reproducción en un solo servidor
  localMtx = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      localCalls.push({ method: req.method, path: u.pathname, query: u.searchParams, body });
      const json = (s, d) => res.writeHead(s, { 'Content-Type': 'application/json' }).end(JSON.stringify(d));
      let m;
      if (u.pathname === '/v3/config/paths/list') return json(200, { pageCount: 1, items: [...localPaths].map(([name, c]) => ({ name, ...c })) });
      if ((m = /^\/v3\/config\/paths\/(add|replace)\/(cam\d+s?)$/.exec(u.pathname))) {
        if (m[1] === 'replace' && !localPaths.has(m[2])) return json(404, { error: 'nf' });
        localPaths.set(m[2], JSON.parse(body));
        return json(200, {});
      }
      if ((m = /^\/v3\/config\/paths\/delete\/(cam\d+s?)$/.exec(u.pathname))) return localPaths.delete(m[1]) ? json(200, {}) : json(404, { error: 'nf' });
      if (u.pathname === '/list') return json(200, localSegments);
      if (u.pathname === '/get') return res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': '10' }).end('LOCAL-MP4!');
      if ((m = /^\/(cam\d+s?)\/whep$/.exec(u.pathname))) return res.writeHead(201, { 'Content-Type': 'application/sdp', Location: `/${m[1]}/whep/local-sess` }).end(SDP_ANSWER);
      res.writeHead(404).end();
    });
  });
  const lport = await new Promise((r) => localMtx.listen(0, '127.0.0.1', () => r(localMtx.address().port)));
  const lbase = `http://127.0.0.1:${lport}`;

  const ports = { http: await freePort(), mqtt: await freePort(), ws: await freePort() };
  base = `http://127.0.0.1:${ports.http}`;
  const dbFile = path.join(WORK, 'nvr-test.db');
  for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
  proc = spawn(process.execPath, ['test/_servidor-con-licencia.mjs'], {
    cwd: SERVER,
    env: {
      ...process.env, PORT: String(ports.http), MQTT_PORT: String(ports.mqtt), MQTT_WS_PORT: String(ports.ws), DB_FILE: dbFile, SESSION_SECRET: SECRET,
      TRUST_PROXY: 'false', HEALTH_TIMEOUT_SEC: '120', MEDIAMTX_API: lbase, MEDIAMTX_PLAYBACK: lbase, MEDIAMTX_WEBRTC_INTERNAL: lbase,
      NVR_POLL_MS: '300', MEDIAMTX_SYNC_MS: '700',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  await waitFor(async () => (await fetch(`${base}/api/auth/me`)).status === 401, 20000).catch((e) => {
    throw new Error(`${e.message}\n${log}`);
  });
  const initialCode = ADMIN_INITIAL_PASSWORD;
  const l = await (await fetch(`${base}/api/auth/desktop/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: initialCode }) })).json();
  adminTok = l.token;
  assert.equal((await api('POST', '/api/auth/change-password', { body: { currentPassword: initialCode, newPassword: adminPw } })).status, 200);

  const roles = (await ok('GET', '/api/roles')).roles ?? (await ok('GET', '/api/roles'));
  const role = (n) => roles.find((r) => r.name === n).id;
  for (const [name, r] of [['sup-nvr', 'Supervisor'], ['op-nvr', 'Operador']]) {
    const pw = `Pw1-${crypto.randomBytes(9).toString('base64url')}`;
    await ok('POST', '/api/users', { body: { username: name, password: pw, roleIds: [role(r)] } });
    if (name === 'sup-nvr') supTok = await loginAs(name, pw);
    else opTok = await loginAs(name, pw);
  }
});

after(async () => {
  try {
    proc?.kill();
  } catch {
    /* ya terminó */
  }
  await Promise.all([A, B].map((a) => new Promise((r) => a?.server.close(r))));
  await new Promise((r) => localMtx?.close(r));
  await sleep(300);
});

let nvrA;
let nvrB;
const cams = [];

test('migración: privilegio «Ver grabaciones» (Administrador y Supervisor, no Operador) y tablas nuevas', async () => {
  const sup = await ok('GET', '/api/auth/me', { tok: supTok });
  const op = await ok('GET', '/api/auth/me', { tok: opTok });
  assert.ok((sup.user?.privileges ?? sup.privileges).includes('video:playback'));
  assert.ok(!(op.user?.privileges ?? op.privileges).includes('video:playback'));
  const meta = dbq(`SELECT key FROM meta WHERE key = 'nvr_nodes_v1'`);
  assert.equal(meta.length, 1);
  assert.ok(dbq(`PRAGMA table_info(cameras)`).some((c) => c.name === 'nvr_id'));
});

test('prueba de conexión: datos del NVR, clave incorrecta (AUTH), agente inalcanzable y solo Administrador', async () => {
  const deadWebrtc = await freePort();
  const good = await api('POST', '/api/nvr/test', { body: { host: '127.0.0.1', agentPort: A.port, webrtcPort: deadWebrtc, key: formatKey(KEY_A) } });
  assert.equal(good.status, 200, good.text);
  assert.equal(good.data.ok, true);
  assert.equal(good.data.version, '1.21.0-fake');
  assert.equal(good.data.cpuPercent, 12.5);
  assert.equal(good.data.diskFree, 600_000_000_000);
  assert.equal(good.data.webrtc.ok, false, 'el puerto WebRTC de prueba no responde');
  assert.match(good.data.webrtc.message, new RegExp(String(deadWebrtc)));
  const wrong = await api('POST', '/api/nvr/test', { body: { host: '127.0.0.1', agentPort: A.port, key: generateKey() } });
  assert.equal(wrong.status, 502);
  assert.equal(wrong.data.code, 'AUTH');
  assert.ok(A.badSig.includes('bad-signature'));
  const dead = await api('POST', '/api/nvr/test', { body: { host: '127.0.0.1', agentPort: await freePort(), key: formatKey(KEY_A) } });
  assert.equal(dead.status, 502);
  assert.equal(dead.data.code, 'UNREACHABLE');
  assert.equal((await api('POST', '/api/nvr/test', { body: { host: '127.0.0.1', agentPort: A.port, key: formatKey(KEY_A) }, tok: supTok })).status, 403);
  assert.equal((await api('POST', '/api/nvr/test', { body: { host: '', key: 'x' } })).status, 400);
  // todo pedido que llegó al agente estaba bien firmado y vigente
  assert.ok(!A.badSig.includes('stale') && !A.badSig.includes('missing'));
});

test('el cliente firma con la marca de tiempo actual: un pedido viejo lo rechaza el agente', async () => {
  const old = signRequest(KEY_A, 'GET', '/status', '', Date.now() - 120_000);
  const r = await fetch(`http://127.0.0.1:${A.port}/status`, { headers: old });
  assert.equal(r.status, 401);
  assert.equal(A.badSig.at(-1), 'stale');
});

test('alta de NVR: validaciones, fila espejo en Dispositivos (categoría nvr), duplicado, permisos y auditoría', async () => {
  assert.equal((await api('POST', '/api/nvr', { body: nvrBody(A, { name: '' }) })).status, 400);
  assert.equal((await api('POST', '/api/nvr', { body: nvrBody(A, { key: '' }) })).status, 400);
  assert.equal((await api('POST', '/api/nvr', { body: nvrBody(A, { key: 'corta' }) })).status, 400);
  assert.equal((await api('POST', '/api/nvr', { body: nvrBody(A, { agentPort: 70000 }) })).status, 400);
  assert.equal((await api('POST', '/api/nvr', { body: nvrBody(A), tok: supTok })).status, 403);
  const r = await api('POST', '/api/nvr', { body: nvrBody(A) });
  assert.equal(r.status, 201, r.text);
  nvrA = r.data;
  assert.equal(nvrA.name, 'NVR bodega');
  assert.equal(nvrA.maxCameras, 2);
  assert.equal(nvrA.location, 'Sala técnica');
  assert.ok(!('key' in nvrA) && !('keyEnc' in nvrA) && !('key_enc' in nvrA));
  assert.equal((await api('POST', '/api/nvr', { body: nvrBody(A) })).status, 409);

  const devs = await ok('GET', '/api/devices');
  const mirror = devs.find((d) => d.id === nvrA.deviceId);
  assert.equal(mirror.category, 'nvr');
  assert.equal(mirror.icon, 'nvr');
  assert.equal(mirror.nvrId, nvrA.id);
  assert.equal((await api('PUT', `/api/devices/${mirror.id}`, { body: { name: 'x' } })).status, 409, 'se edita por /api/nvr');
  assert.equal((await api('DELETE', `/api/devices/${mirror.id}`)).status, 409);
  assert.equal((await api('GET', '/api/nvr', { tok: opTok })).status, 403, 'el Operador no tiene permiso de Dispositivos');
  const aud = dbq(`SELECT action FROM audit_log WHERE action = 'nvr_created'`);
  assert.equal(aud.length, 1);
});

test('estado: el nodo pasa a online con versión, CPU y disco; con disco al 90 % o más pasa a fault', async () => {
  const n = await waitFor(async () => {
    const x = await ok('GET', `/api/nvr/${nvrA.id}`);
    return x.status === 'online' ? x : null;
  });
  assert.equal(n.version, '1.21.0-fake');
  assert.equal(n.cpuPercent, 12.5);
  assert.equal(n.diskUsedPercent, 40);
  const dev = (await ok('GET', '/api/devices')).find((d) => d.id === nvrA.deviceId);
  assert.equal(dev.status, 'online');

  A.disk = { total: 1_000_000_000_000, free: 50_000_000_000 }; // 95 % usado
  await waitFor(async () => (await ok('GET', `/api/nvr/${nvrA.id}`)).status === 'fault');
  assert.equal((await ok('GET', '/api/devices')).find((d) => d.id === nvrA.deviceId).status, 'fault');
  A.disk = { total: 1_000_000_000_000, free: 600_000_000_000 };
  await waitFor(async () => (await ok('GET', `/api/nvr/${nvrA.id}`)).status === 'online');
});

test('edición del NVR: nombre, capacidad, retención y cambio de clave; auditado', async () => {
  const r = await api('PUT', `/api/nvr/${nvrA.id}`, { body: { name: 'NVR principal', maxCameras: 2, defaultRetentionDays: 10 } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.name, 'NVR principal');
  assert.equal(r.data.defaultRetentionDays, 10);
  assert.equal((await ok('GET', '/api/devices')).find((d) => d.id === nvrA.deviceId).name, 'NVR principal');
  assert.equal((await api('PUT', `/api/nvr/${nvrA.id}`, { body: { maxCameras: 0 } })).status, 400);
  assert.equal((await api('PUT', '/api/nvr/9999', { body: {} })).status, 404);
  assert.equal((await api('PUT', `/api/nvr/${nvrA.id}`, { body: { name: 'x' }, tok: supTok })).status, 403);
  assert.equal(dbq(`SELECT action FROM audit_log WHERE action = 'nvr_updated'`).length, 1);
});

async function mkCamera(name, i) {
  const c = await ok('POST', '/api/video/cameras', { body: { nvrId: null, protocol: 'rtsp', name, mainUrl: `rtsp://admin:${CAM_PW}@192.168.50.${10 + i}:554/11`, subUrl: `rtsp://admin:${CAM_PW}@192.168.50.${10 + i}:554/12` } });
  cams.push(c);
  return c;
}

test('grabación local: record_mode/retención llegan al MediaMTX local (conectada siempre, borrado por retención)', async () => {
  const c = await mkCamera('Cámara local', 1);
  await waitFor(() => localPaths.has(`cam${c.id}`));
  assert.equal(c.recordMode, 'auto');
  assert.equal(localPaths.get(`cam${c.id}`).record, true, 'sin NVR: el servidor graba por defecto');
  assert.equal(localPaths.get(`cam${c.id}`).sourceOnDemand, false);
  assert.equal(localPaths.get(`cam${c.id}s`).sourceOnDemand, false, 'inicio rápido (por defecto): la SD queda conectada');
  const u = await ok('PUT', `/api/video/cameras/${c.id}`, { body: { recordMode: 'continuous', retentionDays: 3 } });
  assert.equal(u.recordMode, 'continuous');
  assert.equal(u.retentionDays, 3);
  await waitFor(() => localPaths.get(`cam${c.id}`)?.recordDeleteAfter === '72h');
  const conf = localPaths.get(`cam${c.id}`);
  assert.equal(conf.sourceOnDemand, false);
  assert.equal(conf.recordFormat, 'fmp4');
  assert.equal(conf.recordDeleteAfter, '72h');
  assert.equal(localPaths.get(`cam${c.id}s`).record, false, 'la sub-calidad nunca graba');
  assert.equal((await api('PUT', `/api/video/cameras/${c.id}`, { body: { recordMode: 'siempre' } })).status, 400);
  assert.equal((await api('PUT', `/api/video/cameras/${c.id}`, { body: { retentionDays: 0 } })).status, 400);
  assert.equal((await api('PUT', `/api/video/cameras/${c.id}`, { body: { nvrId: 999 } })).status, 400);
});

test('ajuste «Inicio rápido»: apagarlo deja la SD a demanda, encenderlo la vuelve a conectar; la que graba no cambia', async () => {
  const c = cams[0];
  const { convertAvailable, ...ajustes } = await ok('GET', '/api/video/settings');
  assert.equal(typeof convertAvailable, 'boolean');
  assert.deepEqual(ajustes, { quickStart: true, centralNvr: true, convertVideo: true });
  const put = async (body) => {
    const { convertAvailable: _, ...r } = await ok('PUT', '/api/video/settings', { body });
    return r;
  };
  assert.equal((await api('PUT', '/api/video/settings', { body: { quickStart: 'si' } })).status, 400);
  assert.deepEqual(await put({ quickStart: false }), { quickStart: false, centralNvr: true, convertVideo: true });
  await waitFor(() => localPaths.get(`cam${c.id}s`)?.sourceOnDemand === true);
  assert.equal(localPaths.get(`cam${c.id}`).sourceOnDemand, false, 'la principal graba: sigue conectada');
  assert.equal(localPaths.get(`cam${c.id}`).record, true);
  assert.deepEqual(await put({ quickStart: true }), { quickStart: true, centralNvr: true, convertVideo: true });
  await waitFor(() => localPaths.get(`cam${c.id}s`)?.sourceOnDemand === false);
});

test('asignación masiva: capacidad (409 sin force), la cámara se va del MediaMTX local y llega firmada al agente', async () => {
  await mkCamera('Cámara 2', 2);
  await mkCamera('Cámara 3', 3);
  const ids = cams.map((c) => c.id);
  const over = await api('PUT', `/api/nvr/${nvrA.id}/cameras`, { body: { cameraIds: ids } });
  assert.equal(over.status, 409);
  assert.equal(over.data.error, 'OVER_CAPACITY');
  assert.equal(over.data.capacity, 2);
  assert.equal(over.data.requested, 3);
  assert.equal((await api('PUT', `/api/nvr/${nvrA.id}/cameras`, { body: { cameraIds: ['x'] } })).status, 400);
  assert.equal((await api('PUT', `/api/nvr/${nvrA.id}/cameras`, { body: { cameraIds: [99999] } })).status, 404);
  assert.equal((await api('PUT', `/api/nvr/${nvrA.id}/cameras`, { body: { cameraIds: ids }, tok: supTok })).status, 403);

  const r = await api('PUT', `/api/nvr/${nvrA.id}/cameras`, { body: { cameraIds: ids, force: true } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.added, 3);
  assert.equal(r.data.overCapacity, true);
  assert.match(r.data.warning, /3\/2/);
  assert.equal(r.data.nvr.cameras.length, 3);

  for (const c of cams) {
    await waitFor(() => A.cams.has(`cam${c.id}`) && A.cams.has(`cam${c.id}s`));
    const d = A.cams.get(`cam${c.id}`);
    assert.match(d.source, new RegExp(`^rtsp://admin:${CAM_PW}@192\\.168\\.50\\.`), 'la contraseña viaja solo dentro del pedido firmado al agente');
    assert.equal(d.record, true, 'asignar a un NVR activa la grabación continua');
    assert.equal(A.cams.get(`cam${c.id}s`).record, false);
    await waitFor(() => !localPaths.has(`cam${c.id}`) && !localPaths.has(`cam${c.id}s`));
  }
  assert.equal(A.cams.get(`cam${cams[0].id}`).retentionDays, 3, 'la cámara conserva su retención propia');
  assert.equal(A.cams.get(`cam${cams[1].id}`).retentionDays, 10, 'sin retención propia: la del NVR');
  assert.ok(A.badSig.every((x) => x !== 'missing'), 'todos los pedidos del servidor van firmados');

  const cam = await ok('GET', `/api/video/cameras/${cams[0].id}`);
  assert.equal(cam.nvrId, nvrA.id);
  assert.equal(cam.nvrName, 'NVR principal');
  assert.equal(cam.nvrStatus, 'online');
  assert.equal(dbq(`SELECT action FROM audit_log WHERE action = 'nvr_cameras_assigned'`).length, 1);
});

test('sincronización por nodo: el ciclo repone lo que le falta al agente y quita lo que sobra; un nodo caído no frena al otro', async () => {
  const id = cams[1].id;
  A.cams.delete(`cam${id}`);
  A.cams.set('cam777', { source: 'rtsp://x/y', record: false, retentionDays: 1 });
  await waitFor(() => A.cams.has(`cam${id}`) && !A.cams.has('cam777'));
  // nodo B fuera de línea: el local y A siguen sincronizando
  nvrB = await ok('POST', '/api/nvr', { body: nvrBody(B, { name: 'NVR 2', maxCameras: 10, autoAssign: false }) });
  B.down = true;
  const c4 = await mkCamera('Cámara 4', 4);
  await waitFor(() => localPaths.has(`cam${c4.id}`));
  A.cams.delete(`cam${cams[0].id}`);
  await waitFor(() => A.cams.has(`cam${cams[0].id}`));
  B.down = false;
});

test('reasignación: se quita del nodo viejo, el historial cierra y abre tramos y la cámara vuelve a sincronizarse en el nuevo', async () => {
  const id = cams[0].id;
  const r = await ok('PUT', `/api/video/cameras/${id}`, { body: { nvrId: nvrB.id } });
  assert.equal(r.nvrId, nvrB.id);
  await waitFor(() => B.cams.has(`cam${id}`) && !A.cams.has(`cam${id}`));
  assert.ok(A.find('DELETE', `/cameras/cam${id}`).length >= 1);
  const hist = dbq('SELECT nvr_id, from_at, to_at FROM camera_nvr_history WHERE camera_id = ? ORDER BY id', id);
  assert.deepEqual(hist.map((h) => h.nvr_id), [null, nvrA.id, nvrB.id]);
  assert.ok(hist[1].to_at && hist[1].to_at === hist[2].from_at);
  assert.equal(hist[2].to_at, null);
  // volver al servidor local
  await ok('PUT', `/api/video/cameras/${id}`, { body: { nvrId: null } });
  await waitFor(() => localPaths.has(`cam${id}`) && !B.cams.has(`cam${id}`));
  assert.equal(dbq('SELECT COUNT(*) AS c FROM camera_nvr_history WHERE camera_id = ?', id)[0].c, 4);
  // la cámara que se movió de NVR a local vuelve a su NVR para los siguientes tests
  await ok('PUT', `/api/nvr/${nvrA.id}/cameras`, { body: { cameraIds: cams.map((c) => c.id), force: true } });
  await waitFor(() => A.cams.has(`cam${id}`));
});

test('nodo caído: tras 3 consultas fallidas queda offline, dispara la alarma técnica (device_status) y vuelve a estar en línea', async () => {
  const alarm = await ok('POST', '/api/alarms', { body: { name: 'NVR sin conexión', priority: 4, enabled: true, triggerType: 'device_status', triggerConfig: { deviceId: nvrA.deviceId, status: 'offline' } } });
  assert.ok(alarm.id);
  A.down = true;
  await waitFor(async () => (await ok('GET', `/api/nvr/${nvrA.id}`)).status === 'offline', 10000);
  assert.equal((await ok('GET', '/api/devices')).find((d) => d.id === nvrA.deviceId).status, 'offline');
  const active = await waitFor(async () => {
    const list = await ok('GET', '/api/alarm-events/active');
    const arr = Array.isArray(list) ? list : list.events ?? [];
    return arr.find((e) => e.alarmId === alarm.id) ? arr : null;
  }, 8000);
  assert.ok(active.length >= 1);
  // sus cámaras: no hay video en vivo ni reproducción mientras esté offline
  const live = await api('GET', `/api/video/cameras/${cams[1].id}/live`);
  assert.equal(live.status, 503);
  assert.equal(live.data.error, 'NVR_OFFLINE');
  assert.match(live.data.message, /sin conexión/);
  assert.equal((await api('GET', `/api/video/cameras/${cams[1].id}/playback?start=${new Date().toISOString()}`)).status, 503);
  const camNow = await ok('GET', `/api/video/cameras/${cams[1].id}`);
  assert.equal(camNow.nvrStatus, 'offline');
  A.down = false;
  await waitFor(async () => (await ok('GET', `/api/nvr/${nvrA.id}`)).status === 'online', 10000);
  // y al volver se reconcilia sin esperar
  await waitFor(() => A.cams.has(`cam${cams[1].id}`));
});

test('video en vivo de una cámara de NVR: ticket firmado con la clave del nodo y señalización reenviada al agente', async () => {
  const c = cams[1];
  const live = await ok('GET', `/api/video/cameras/${c.id}/live?quality=main`);
  assert.equal(live.whepUrl, `http://127.0.0.1:18889/cam${c.id}/whep`, 'el video sale directo del MediaMTX del nodo');
  assert.equal(live.proxyPath, `/api/video/whep/cam${c.id}`);
  const t = parseTicket(KEY_A, live.ticket);
  assert.equal(t.path, `cam${c.id}`);
  assert.equal(t.action, 'read');
  assert.equal(parseTicket(KEY_B, live.ticket), null);
  // una cámara local sigue con el ticket del servidor (no es válido para el nodo)
  const local = await ok('POST', '/api/video/cameras', { body: { nvrId: null, protocol: 'rtsp', name: 'Solo local', mainUrl: 'rtsp://127.0.0.1:1/x' } });
  const lt = await ok('GET', `/api/video/cameras/${local.id}/live`);
  assert.equal(parseTicket(KEY_A, lt.ticket), null);

  A.calls.length = 0;
  const offer = 'v=0\r\no=- 2 2 IN IP4 0.0.0.0\r\ns=-\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n';
  const r = await api('POST', `/api/video/whep/cam${c.id}`, { body: offer, raw: true, headers: { 'Content-Type': 'application/sdp' } });
  assert.equal(r.status, 201, r.text);
  assert.equal(r.text, SDP_ANSWER);
  assert.equal(r.headers.get('location'), `/api/video/whep/cam${c.id}/sess-${A.port}`);
  const post = A.find('POST', `/whep/cam${c.id}`)[0];
  assert.ok(post, 'la señalización pasó por el agente');
  assert.equal(post.body, offer);
  const bearer = /^Bearer (.+)$/.exec(post.headers.authorization)?.[1];
  assert.equal(parseTicket(KEY_A, bearer).path, `cam${c.id}`);
  assert.equal((await api('DELETE', r.headers.get('location'))).status, 200);
  assert.equal(A.find('DELETE', new RegExp(`^/whep/cam${c.id}/sess-`)).length, 1);
  // la cámara local sigue yendo al MediaMTX local
  const lr = await api('POST', `/api/video/whep/cam${local.id}`, { body: offer, raw: true, headers: { 'Content-Type': 'application/sdp' } });
  assert.equal(lr.status, 201);
  assert.equal(lr.headers.get('location'), `/api/video/whep/cam${local.id}/local-sess`);
});

test('reproducción: privilegio «Ver grabaciones», lista de tramos que une local y NVR según el historial', async () => {
  const id = cams[0].id; // pasó local -> A -> B -> local -> A
  assert.equal((await api('GET', `/api/video/cameras/${id}/recordings`, { tok: opTok })).status, 403);
  const hist = dbq('SELECT nvr_id, from_at, to_at FROM camera_nvr_history WHERE camera_id = ? ORDER BY id', id);
  assert.equal(hist.length, 5);
  A.segments = [{ start: '2026-12-20T11:00:00.000Z', duration: 600 }, { start: '2026-12-20T10:00:00.000Z', duration: 600 }];
  localSegments = [{ start: '2026-12-20T09:00:00Z', duration: 300, url: 'http://127.0.0.1:1/get' }];
  B.segments = [{ start: '2026-12-20T09:30:00.000Z', duration: 120 }];
  // el rango pedido toca todos los tramos de la historia (los tramos de historia son de hoy; se usa un rango amplio)
  const from = new Date(Date.parse(hist[0].from_at) - 3600_000).toISOString();
  const to = new Date(Date.now() + 3600_000).toISOString();
  const r = await ok('GET', `/api/video/cameras/${id}/recordings?from=${from}&to=${to}`, { tok: supTok });
  const nodes = new Set(r.segments.map((s) => s.nodeId));
  assert.ok(nodes.has(null) && nodes.has(nvrA.id) && nodes.has(nvrB.id), `tramos de local, A y B: ${JSON.stringify(r.segments)}`);
  assert.deepEqual(r.segments.map((s) => s.start), [...r.segments.map((s) => s.start)].sort());
  assert.deepEqual(r.warnings, []);
  assert.ok(A.find('GET', '/playback/list').length >= 1 && B.find('GET', '/playback/list').length >= 1);
  assert.ok(localCalls.some((c) => c.path === '/list' && c.query.get('path') === `cam${id}` && c.query.get('token')), 'el local se consulta con un ticket propio');
  // un nodo que no responde: el resto de los tramos igual se entrega, con aviso
  B.down = true;
  const w = await ok('GET', `/api/video/cameras/${id}/recordings?from=${from}&to=${to}`);
  B.down = false;
  assert.equal(w.warnings.length, 1);
  assert.equal(w.warnings[0].nodeId, nvrB.id);
  assert.ok(w.segments.some((s) => s.nodeId === nvrA.id));
  assert.equal((await api('GET', `/api/video/cameras/${id}/recordings?from=${to}&to=${from}`)).status, 400);
  assert.equal((await api('GET', `/api/video/cameras/${id}/recordings?from=2026-01-01&to=2026-06-01`)).status, 400, 'máximo 7 días');
  assert.equal((await api('GET', '/api/video/cameras/99999/recordings')).status, 404);
});

test('reproducción: ticket corto, streaming con Range desde el nodo y desde el servidor local, sin sesión y con ticket inválido', async () => {
  const idNode = cams[1].id;
  const start = new Date(Date.now() - 600_000).toISOString();
  assert.equal((await api('GET', `/api/video/cameras/${idNode}/playback?start=${start}`, { tok: opTok })).status, 403);
  assert.equal((await api('GET', `/api/video/cameras/${idNode}/playback`)).status, 400);
  assert.equal((await api('GET', `/api/video/cameras/${idNode}/playback?start=${start}&duration=99999`)).status, 400);
  const p = await ok('GET', `/api/video/cameras/${idNode}/playback?start=${start}&duration=120`, { tok: supTok });
  assert.match(p.url, /^\/api\/video\/playback\/.+\..+/);
  assert.equal(p.nodeId, nvrA.id);
  assert.equal(p.expiresIn, 300);

  // el streaming no necesita sesión (un <video> no envía Bearer): lo autoriza el ticket
  A.calls.length = 0;
  const full = await fetch(base + p.url);
  assert.equal(full.status, 200);
  assert.equal(await full.text(), 'NODE-MP4-!');
  const get = A.find('GET', '/playback/get')[0];
  const q = new URLSearchParams(get.query);
  assert.equal(q.get('path'), `cam${idNode}`);
  assert.equal(q.get('start'), start);
  assert.equal(q.get('duration'), '120');
  const part = await fetch(base + p.url, { headers: { Range: 'bytes=2-5' } });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), 'cdef');
  assert.equal(part.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(A.find('GET', '/playback/get').at(-1).headers.range, 'bytes=2-5');

  assert.equal((await fetch(`${base}/api/video/playback/basura.firma`)).status, 401);
  const [pl, sig] = p.url.split('/').pop().split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(pl, 'base64url')), c: cams[2].id })).toString('base64url');
  assert.equal((await fetch(`${base}/api/video/playback/${forged}.${sig}`)).status, 401, 'ticket alterado');
  // un ticket de video en vivo no sirve como ticket de reproducción
  const live = await ok('GET', `/api/video/cameras/${idNode}/live`);
  assert.equal((await fetch(`${base}/api/video/playback/${live.ticket}`)).status, 401);

  // cámara local
  const local = (await ok('GET', '/api/video/cameras')).find((c) => c.name === 'Solo local');
  const lp = await ok('GET', `/api/video/cameras/${local.id}/playback?start=${start}&duration=60`);
  assert.equal(lp.nodeId, null);
  localCalls.length = 0;
  const lr = await fetch(base + lp.url);
  assert.equal(lr.status, 200);
  assert.equal(await lr.text(), 'LOCAL-MP4!');
  const lget = localCalls.find((c) => c.path === '/get');
  assert.equal(lget.query.get('path'), `cam${local.id}`);
  assert.equal(lget.query.get('format'), 'mp4');
  assert.ok(lget.query.get('token'));

  // permiso retirado después de emitir el ticket: el streaming vuelve a comprobarlo
  const roles = (await ok('GET', '/api/roles')).roles ?? (await ok('GET', '/api/roles'));
  const sup = roles.find((r) => r.name === 'Supervisor');
  const before = (await ok('GET', `/api/roles/${sup.id}/privileges`)).privileges;
  await ok('PUT', `/api/roles/${sup.id}/privileges`, { body: { privileges: before.filter((k) => k !== 'video:playback') } });
  assert.equal((await fetch(base + p.url)).status, 403);
  await ok('PUT', `/api/roles/${sup.id}/privileges`, { body: { privileges: before } });
  assert.equal((await fetch(base + p.url)).status, 200);
});

test('clip: máximo 30 minutos, descarga con nombre de archivo y auditoría; «Vio grabación» auditado', async () => {
  const id = cams[1].id;
  const start = new Date(Date.now() - 3600_000).toISOString();
  assert.equal((await api('GET', `/api/video/cameras/${id}/clip?start=${start}&duration=1801`)).status, 400);
  assert.equal((await api('GET', `/api/video/cameras/${id}/clip?duration=60`)).status, 400);
  assert.equal((await api('GET', `/api/video/cameras/${id}/clip?start=${start}&duration=60`, { tok: opTok })).status, 403);
  const r = await api('GET', `/api/video/cameras/${id}/clip?start=${start}&duration=1800`);
  assert.equal(r.status, 200);
  assert.equal(r.text, 'NODE-MP4-!');
  assert.match(r.headers.get('content-disposition'), /^attachment; filename="[A-Za-z0-9._-]+\.mp4"$/);
  assert.equal(dbq(`SELECT action FROM audit_log WHERE action = 'clip_downloaded'`).length, 1);
  assert.ok(dbq(`SELECT action FROM audit_log WHERE action = 'playback_viewed'`).length >= 1);
});

test('borrar un NVR: sus cámaras vuelven al servidor local en automático; se quita su fila de Dispositivos', async () => {
  const d = await ok('DELETE', `/api/nvr/${nvrB.id}`);
  assert.equal(d.ok, true);
  assert.equal((await api('GET', `/api/nvr/${nvrB.id}`)).status, 404);
  assert.ok(!(await ok('GET', '/api/devices')).some((x) => x.id === nvrB.deviceId));
  const n = await ok('POST', '/api/nvr', { body: nvrBody(B, { name: 'NVR temporal', maxCameras: 5, autoAssign: false }) });
  await ok('PUT', `/api/nvr/${n.id}/cameras`, { body: { cameraIds: [cams[2].id] } });
  await waitFor(() => B.cams.has(`cam${cams[2].id}`));
  const del = await ok('DELETE', `/api/nvr/${n.id}`);
  assert.equal(del.cameras, 1);
  const c = await ok('GET', `/api/video/cameras/${cams[2].id}`);
  assert.equal(c.nvrId, null);
  assert.equal(c.recordMode, 'auto');
  await waitFor(() => localPaths.has(`cam${cams[2].id}`) && !B.cams.has(`cam${cams[2].id}`));
  assert.equal(dbq(`SELECT action FROM audit_log WHERE action = 'nvr_deleted'`).length, 2);
});

test('NVR dedicado nuevo: al responder toma solo las cámaras del servidor; las nuevas van a él y lo cambiado a mano se respeta', async () => {
  const rec = async (id) => (await ok('GET', `/api/video/cameras/${id}`)).nvrId;
  await ok('PUT', `/api/nvr/${nvrA.id}/cameras`, { body: { cameraIds: [cams[1].id] } }); // cams[1] sigue en su NVR
  await ok('PUT', `/api/nvr/${nvrA.id}`, { body: { maxCameras: 1 } }); // A queda completo
  const nunca = await mkCamera('Sin grabar', 7);
  await ok('PUT', `/api/video/cameras/${nunca.id}`, { body: { recordMode: 'off' } });
  const server = (await ok('GET', '/api/video/cameras')).filter((c) => c.nvrId == null && c.recordMode !== 'off').map((c) => c.id).sort((a, b) => a - b);
  assert.ok(server.length >= 2);
  assert.equal((await api('POST', '/api/nvr', { body: nvrBody(B, { autoAssign: 'si' }) })).status, 400);

  // Mientras el NVR no responde, el servidor sigue grabando y las cámaras nuevas también quedan en él.
  B.down = true;
  const n = await ok('POST', '/api/nvr', { body: nvrBody(B, { name: 'NVR dedicado', maxCameras: server.length + 2 }) });
  assert.equal(n.autoAssign, true);
  await sleep(700);
  for (const id of server) assert.equal(await rec(id), null);
  const crear = (name, i, extra = {}) => ok('POST', '/api/video/cameras', { body: { protocol: 'rtsp', name, mainUrl: `rtsp://admin:${CAM_PW}@192.168.50.${10 + i}:554/11`, ...extra } });
  const antes = await crear('Antes de responder', 8);
  assert.equal(antes.nvrId, null);
  await waitFor(() => localPaths.get(`cam${antes.id}`)?.record === true);

  B.down = false;
  const pasan = [...server, antes.id];
  await waitFor(async () => (await Promise.all(pasan.map(rec))).every((x) => x === n.id));
  for (const id of pasan) await waitFor(() => B.cams.get(`cam${id}`)?.record === true && !localPaths.has(`cam${id}`));
  assert.equal(await rec(cams[1].id), nvrA.id, 'la de otro NVR no se mueve');
  assert.equal(await rec(nunca.id), null, '«Nunca» no se mueve');
  assert.deepEqual(dbq('SELECT nvr_id FROM camera_nvr_history WHERE camera_id = ? ORDER BY id', antes.id).map((h) => h.nvr_id), [null, n.id], 'lo grabado en el servidor queda en el historial');
  assert.equal(dbq(`SELECT COUNT(*) AS c FROM audit_log WHERE action = 'nvr_cameras_taken'`)[0].c, 1);
  assert.equal((await ok('GET', `/api/nvr/${n.id}`)).autoAssign, false);

  // Cámara nueva: va al NVR; con el servidor elegido a mano, queda en el servidor; sin lugar en ningún NVR, al servidor.
  assert.equal((await ok('GET', '/api/nvr')).find((x) => x.isDefault)?.id, n.id);
  const nueva = await crear('Nueva', 9);
  assert.equal(nueva.nvrId, n.id);
  await waitFor(() => B.cams.get(`cam${nueva.id}`)?.record === true);
  const local = await crear('Elegida en el servidor', 10, { nvrId: null });
  assert.equal(local.nvrId, null);
  assert.equal((await crear('Sin lugar', 11)).nvrId, null);

  // Devuelta a mano: no se la vuelve a llevar, ni aunque el NVR se caiga y vuelva.
  await ok('PUT', `/api/video/cameras/${antes.id}`, { body: { nvrId: null } });
  B.down = true;
  await waitFor(async () => (await ok('GET', `/api/nvr/${n.id}`)).status === 'offline');
  B.down = false;
  await waitFor(async () => (await ok('GET', `/api/nvr/${n.id}`)).status === 'online');
  await sleep(700);
  assert.equal(await rec(antes.id), null);
  assert.equal(await rec(local.id), null);
});

test('sumar cámaras a un NVR (arrastrar): conserva las que tenía, respeta «Nunca» y avisa si supera la capacidad', async () => {
  const put = (id, body, tok) => api('PUT', `/api/nvr/${id}/cameras`, { body, tok });
  const list = async () => ok('GET', '/api/video/cameras');
  const n = (await ok('GET', '/api/nvr')).find((x) => x.name === 'NVR dedicado');
  const before = (await list()).filter((c) => c.nvrId === n.id).map((c) => c.id);
  const never = (await list()).find((c) => c.name === 'Sin grabar');
  const local = (await list()).find((c) => c.name === 'Elegida en el servidor');
  await ok('PUT', `/api/nvr/${n.id}`, { body: { maxCameras: before.length + 2 } });
  assert.equal((await put(n.id, { cameraIds: [local.id], add: true }, supTok)).status, 403);
  const r = await put(n.id, { cameraIds: [local.id, never.id], add: true, record: false });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual([r.data.added, r.data.removed], [2, 0]);
  const after = await list();
  for (const id of [...before, local.id, never.id]) assert.equal(after.find((c) => c.id === id).nvrId, n.id);
  assert.equal(after.find((c) => c.id === never.id).recordMode, 'off');
  await waitFor(() => B.cams.get(`cam${local.id}`)?.record === true && B.cams.get(`cam${never.id}`)?.record === false);
  // Desde otro NVR y sin lugar: pide confirmar y no cambia nada; confirmando, pasa.
  const over = await put(n.id, { cameraIds: [cams[1].id], add: true, record: false });
  assert.deepEqual([over.status, over.data.error, over.data.requested], [409, 'OVER_CAPACITY', before.length + 3]);
  assert.equal((await list()).find((c) => c.id === cams[1].id).nvrId, nvrA.id);
  assert.equal((await put(n.id, { cameraIds: [cams[1].id], add: true, record: false, force: true })).status, 200);
  await waitFor(() => B.cams.has(`cam${cams[1].id}`) && !A.cams.has(`cam${cams[1].id}`));
  for (const id of [local.id, never.id]) await ok('PUT', `/api/video/cameras/${id}`, { body: { nvrId: null } });
  await ok('PUT', `/api/video/cameras/${cams[1].id}`, { body: { nvrId: nvrA.id } });
});

test('NVR nuevo con menos capacidad que cámaras: toma hasta completarla y el resto sigue en el servidor', async () => {
  const viejo = (await ok('GET', '/api/nvr')).find((x) => x.name === 'NVR dedicado');
  await ok('DELETE', `/api/nvr/${viejo.id}`);
  const total = (await ok('GET', '/api/video/cameras')).filter((c) => c.nvrId == null && c.recordMode !== 'off').length;
  const n = await ok('POST', '/api/nvr', { body: nvrBody(B, { name: 'NVR chico', maxCameras: 2 }) });
  await waitFor(async () => (await ok('GET', `/api/nvr/${n.id}`)).cameraCount === 2);
  await sleep(500);
  const cur = await ok('GET', '/api/video/cameras');
  assert.equal(cur.filter((c) => c.nvrId === n.id).length, 2);
  assert.equal(cur.filter((c) => c.nvrId == null && c.recordMode !== 'off').length, total - 2);
});

test('ninguna respuesta de la API incluye la clave del nodo ni contraseñas de cámaras', async () => {
  // recorrer los listados principales y el detalle, además de todo lo recibido hasta ahora
  for (const u of ['/api/nvr', `/api/nvr/${nvrA.id}`, '/api/devices', '/api/video/cameras', `/api/video/cameras/${cams[1].id}`]) await ok('GET', u);
  const keys = [KEY_A, KEY_B, formatKey(KEY_A), formatKey(KEY_B), CAM_PW, encodeURIComponent(CAM_PW)];
  for (const b of bodies) for (const k of keys) assert.ok(!b.includes(k), `una respuesta filtra un secreto: ${b.slice(0, 120)}`);
  // en la base la clave está cifrada
  const stored = dbq('SELECT key_enc FROM nvr_nodes').map((r) => r.key_enc).join('|');
  assert.match(stored, /^v1:/);
  assert.ok(!stored.includes(KEY_A));
  assert.ok(!/Cam[0-9a-f]{12}Pw/.test(log), 'el servidor no escribe contraseñas en sus logs');
  assert.ok(!log.includes(KEY_A));
});
