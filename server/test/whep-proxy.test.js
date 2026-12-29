// Intermediario WHEP (POST/DELETE/PATCH /api/video/whep/...) contra un MediaMTX falso (http.createServer).
// Cubre: reenvío del SDP, ticket HMAC válido en Authorization, reescritura de Location, permisos (401/403),
// validación de path (400), cámara inexistente (404) y cierre de sesión solo por el usuario que la creó.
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
import { ADMIN_INITIAL_PASSWORD } from './initial-code.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(here, '..');
const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-whep-'));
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
    if (Date.now() - t0 > ms) throw new Error('timeout esperando condición');
    await sleep(step);
  }
}

const SECRET = crypto.randomBytes(24).toString('hex');
const ANSWER = 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n';
const OFFER = 'v=0\r\no=- 2 2 IN IP4 0.0.0.0\r\ns=-\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n';
const SESSION = 'b5f1c3e2-1111-4222-8333-444455556666';

let base;
let proc;
let fake;
let calls = []; // peticiones recibidas por el MediaMTX falso
let adminTok;
let camId;
const adminPw = `Aa1-${crypto.randomBytes(9).toString('base64url')}`;

async function api(method, url, { body, tok = adminTok, headers = {}, raw = false } = {}) {
  const r = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}), ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...headers },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  const text = await r.text();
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
const sdp = (url, tok = adminTok) => api('POST', url, { body: OFFER, raw: true, tok, headers: { 'Content-Type': 'application/sdp' } });

async function loginAs(username, password) {
  const l = await (await fetch(`${base}/api/auth/desktop/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).json();
  const np = `${password}z`;
  assert.equal((await api('POST', '/api/auth/change-password', { body: { currentPassword: password, newPassword: np }, tok: l.token })).status, 200);
  return l.token;
}

/** Verifica la firma HMAC del ticket con el mismo esquema que services/mediamtx.js. */
function checkTicket(ticket) {
  const [payload, sig] = ticket.split('.');
  const key = crypto.createHash('sha256').update(`omnicontrol-video-ticket:${SECRET}`).digest();
  assert.equal(sig, crypto.createHmac('sha256', key).update(payload).digest('base64url'), 'firma del ticket');
  const d = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  assert.ok(d.e > Date.now() / 1000, 'ticket vigente');
  return d;
}

before(async () => {
  // MediaMTX falso: WHEP en /<path>/whep (POST) y /<path>/whep/<sesión> (DELETE, PATCH)
  fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, ct: req.headers['content-type'], body });
      const m = /^\/(cam\d+s?)\/whep(?:\/([A-Za-z0-9-]+))?$/.exec(req.url);
      if (!m) return res.writeHead(404).end('no');
      if (req.method === 'POST' && !m[2]) {
        if (m[1] === 'cam9999') return res.writeHead(404, { 'Content-Type': 'text/plain' }).end('path not found');
        return res.writeHead(201, { 'Content-Type': 'application/sdp', Location: `/${m[1]}/whep/${SESSION}` }).end(ANSWER);
      }
      if (m[2] === SESSION && (req.method === 'DELETE' || req.method === 'PATCH')) return res.writeHead(req.method === 'DELETE' ? 200 : 204).end();
      return res.writeHead(404).end('no');
    });
  });
  const fakePort = await freePort();
  await new Promise((r) => fake.listen(fakePort, '127.0.0.1', r));

  const ports = { http: await freePort(), mqtt: await freePort(), ws: await freePort() };
  base = `http://127.0.0.1:${ports.http}`;
  const db = path.join(WORK, 'whep-test.db');
  for (const f of [db, `${db}-wal`, `${db}-shm`]) fs.rmSync(f, { force: true });
  proc = spawn(process.execPath, ['test/_servidor-con-licencia.mjs'], {
    cwd: SERVER,
    env: {
      ...process.env, PORT: String(ports.http), MQTT_PORT: String(ports.mqtt), MQTT_WS_PORT: String(ports.ws), DB_FILE: db,
      SESSION_SECRET: SECRET, TRUST_PROXY: 'false', MEDIAMTX_API: 'http://127.0.0.1:1', HEALTH_TIMEOUT_SEC: '120',
      MEDIAMTX_WEBRTC_INTERNAL: `http://127.0.0.1:${fakePort}`,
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
  adminTok = l.token;
  assert.equal((await api('POST', '/api/auth/change-password', { body: { currentPassword: initialCode, newPassword: adminPw } })).status, 200);
  const cam = await ok('POST', '/api/video/cameras', { body: { protocol: 'rtsp', name: 'Cámara falsa', mainUrl: 'rtsp://127.0.0.1:1/live' } });
  camId = cam.id;
});

after(async () => {
  try {
    proc?.kill();
  } catch {
    /* ya terminó */
  }
  await new Promise((r) => fake?.close(r));
  await sleep(300);
});

test('GET /cameras/:id/live añade proxyPath y conserva whepUrl y ticket', async () => {
  const live = await ok('GET', `/api/video/cameras/${camId}/live`);
  assert.equal(live.proxyPath, `/api/video/whep/cam${camId}`);
  assert.match(live.whepUrl, new RegExp(`/cam${camId}/whep$`));
  assert.ok(live.ticket);
});

test('POST reenvía la oferta SDP con un ticket válido y reescribe Location', async () => {
  calls = [];
  const r = await sdp(`/api/video/whep/cam${camId}`);
  assert.equal(r.status, 201, r.text);
  assert.match(r.headers.get('content-type'), /^application\/sdp/);
  assert.equal(r.text, ANSWER);
  assert.equal(r.headers.get('location'), `/api/video/whep/cam${camId}/${SESSION}`);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, `/cam${camId}/whep`);
  assert.equal(calls[0].ct, 'application/sdp');
  assert.equal(calls[0].body, OFFER);
  const ticket = /^Bearer (.+)$/.exec(calls[0].auth)?.[1];
  assert.ok(ticket, 'Authorization Bearer');
  const d = checkTicket(ticket);
  assert.equal(d.p, `cam${camId}`);
  assert.ok(Number.isInteger(d.u));
});

test('el path de la cámara secundaria (cam<id>s) también se acepta', async () => {
  const r = await sdp(`/api/video/whep/cam${camId}s`);
  assert.equal(r.status, 201, r.text);
  assert.equal(r.headers.get('location'), `/api/video/whep/cam${camId}s/${SESSION}`);
  assert.equal((await api('DELETE', `/api/video/whep/cam${camId}s/${SESSION}`)).status, 200);
});

test('validación: path inválido 400, cámara inexistente 404, sin oferta 400', async () => {
  for (const bad of ['foo', 'cam', 'cam1x', 'camx1', 'cam1ss']) assert.equal((await sdp(`/api/video/whep/${bad}`)).status, 400, bad);
  assert.equal((await sdp('/api/video/whep/cam9999')).status, 404);
  assert.equal((await api('POST', `/api/video/whep/cam${camId}`, { body: '{}', headers: { 'Content-Type': 'application/json' }, raw: true })).status, 400);
  assert.equal((await api('DELETE', `/api/video/whep/cam${camId}/ab_c`)).status, 400);
});

test('401 sin sesión y 403 sin permiso de Video', async () => {
  assert.equal((await sdp(`/api/video/whep/cam${camId}`, null)).status, 401);
  const roles = await ok('GET', '/api/roles');
  const op = (Array.isArray(roles) ? roles : roles.roles).find((r) => r.name === 'Operador');
  assert.ok(op, 'rol Operador');
  const pw = `Op1-${crypto.randomBytes(9).toString('base64url')}`;
  await ok('POST', '/api/users', { body: { username: 'oper-whep', password: pw, roleIds: [op.id] } });
  const otok = await loginAs('oper-whep', pw);
  globalThis.__opTok = otok;
  globalThis.__opId = op.id;

  await ok('PUT', `/api/roles/${op.id}/permissions`, { body: { permissions: { video: 'none' } } });
  assert.equal((await sdp(`/api/video/whep/cam${camId}`, otok)).status, 403);
  assert.equal((await api('DELETE', `/api/video/whep/cam${camId}/${SESSION}`, { tok: otok })).status, 403);

  await ok('PUT', `/api/roles/${op.id}/permissions`, { body: { permissions: { video: 'read' } } });
  const r = await sdp(`/api/video/whep/cam${camId}`, otok);
  assert.equal(r.status, 201, r.text);
  // la sesión del operador la cerra el propio operador
  assert.equal((await api('DELETE', `/api/video/whep/cam${camId}/${SESSION}`, { tok: otok })).status, 200);
});

test('DELETE y PATCH: solo el usuario que creó la sesión; sesión desconocida 404', async () => {
  const otok = globalThis.__opTok;
  const created = await sdp(`/api/video/whep/cam${camId}`); // la crea el administrador
  assert.equal(created.status, 201);
  const url = created.headers.get('location');
  assert.equal(url, `/api/video/whep/cam${camId}/${SESSION}`);

  // otro usuario (con permiso de video) no puede cerrarla ni modificarla
  calls = [];
  assert.equal((await api('DELETE', url, { tok: otok })).status, 403);
  assert.equal((await api('PATCH', url, { tok: otok, body: 'a=candidate', raw: true, headers: { 'Content-Type': 'application/trickle-ice-sdpfrag' } })).status, 403);
  assert.equal(calls.length, 0, 'no se reenvió nada a MediaMTX');

  // el dueño sí: PATCH reenvía el fragmento ICE, DELETE cierra
  const p = await api('PATCH', url, { body: 'a=candidate:1', raw: true, headers: { 'Content-Type': 'application/trickle-ice-sdpfrag' } });
  assert.equal(p.status, 204);
  assert.equal(calls.at(-1).method, 'PATCH');
  assert.equal(calls.at(-1).body, 'a=candidate:1');
  checkTicket(/^Bearer (.+)$/.exec(calls.at(-1).auth)[1]);
  const d = await api('DELETE', url);
  assert.equal(d.status, 200);
  assert.equal(calls.at(-1).method, 'DELETE');
  assert.equal(calls.at(-1).url, `/cam${camId}/whep/${SESSION}`);
  // ya cerrada: desconocida
  assert.equal((await api('DELETE', url)).status, 404);
});

test('MediaMTX caído: 502 con mensaje', async () => {
  await new Promise((r) => fake.close(r));
  const r = await sdp(`/api/video/whep/cam${camId}`);
  assert.equal(r.status, 502, r.text);
  assert.equal(r.data.error, 'VIDEO_UNAVAILABLE');
});
