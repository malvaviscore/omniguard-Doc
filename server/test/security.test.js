// 1.22.0 de punta a punta con el servidor real: primer ingreso de admin (contraseña en blanco), espera ante fallos (429), revocación de
// sesiones y sockets, y permisos de /api/backup y /api/system/health. No imprime contraseñas.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { ADMIN_INITIAL_PASSWORD } from './initial-code.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(here, '..');
const { io } = createRequire(path.resolve(here, '../../client/package.json'))('socket.io-client');
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-security-'));
const DB = path.join(WORK, 'sec.db');
const CODE_FILE = path.join(WORK, 'codigo-inicial.txt');

const freePort = () => new Promise((res) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => res(p));
  });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 20000) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await sleep(100);
  }
}

let proc;
let base;
let env;
let log = '';
const seen = [];
const sockets = [];
const secrets = [];
const pw = () => {
  const p = `Aa1-${crypto.randomBytes(9).toString('base64url')}`;
  secrets.push(p);
  return p;
};
const adminPw = pw();

async function http(method, url, { body, token, cookie, headers = {} } = {}) {
  const r = await fetch(base + url, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  seen.push(text);
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* binario o vacío */
  }
  return { status: r.status, data, text, headers: r.headers, cookie: r.headers.get('set-cookie')?.split(';')[0] };
}
const login = (username, password, extra = {}) => http('POST', '/api/auth/desktop/login', { body: { username, password }, ...extra });
const webLogin = (username, password) => http('POST', '/api/auth/login', { body: { username, password } });

async function start() {
  proc = spawn(process.execPath, ['test/_servidor-con-licencia.mjs'], { cwd: SERVER, env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  await waitFor(async () => (await fetch(`${base}/api/auth/me`)).status === 401).catch((e) => {
    throw new Error(`${e.message}\n${log}`);
  });
}

function connect(opts) {
  const s = io(base, { transports: ['websocket'], reconnection: false, ...opts });
  sockets.push(s);
  return new Promise((resolve, reject) => {
    s.once('connect', () => resolve(s));
    s.once('connect_error', (e) => reject(e));
  });
}
const tokenSocket = (token) => connect({ auth: { token } });
const cookieSocket = (cookie) => connect({ extraHeaders: { Cookie: cookie } });
const gone = (s) => waitFor(async () => !s.connected, 3000);

before(async () => {
  const ports = { http: await freePort(), mqtt: await freePort(), ws: await freePort() };
  base = `http://127.0.0.1:${ports.http}`;
  env = {
    ...process.env, PORT: String(ports.http), MQTT_PORT: String(ports.mqtt), MQTT_WS_PORT: String(ports.ws), DB_FILE: DB,
    SESSION_SECRET: crypto.randomBytes(24).toString('hex'), TRUST_PROXY: 'loopback', LOGIN_RATE_MAX: '1000', MEDIAMTX_API: 'http://127.0.0.1:1',
  };
  await start();
});

after(async () => {
  for (const s of sockets) s.disconnect();
  proc?.kill();
  await sleep(300);
  fs.rmSync(WORK, { recursive: true, force: true });
});

let adminToken;

const noLeftovers = () => {
  assert.equal(fs.existsSync(CODE_FILE), false);
  const db = new Database(DB, { readonly: true });
  assert.equal(db.prepare(`SELECT 1 FROM meta WHERE key = 'initial_code_hash'`).get(), undefined);
  db.close();
};
const adminRow = () => {
  const db = new Database(DB, { readonly: true });
  const row = db.prepare(`SELECT password_hash, must_change_password FROM users WHERE username = 'admin'`).get();
  db.close();
  return row;
};

test('instalación nueva: no se genera código, y los restos de una versión anterior se borran al arrancar', async () => {
  noLeftovers();
  proc.kill();
  await sleep(500);
  const db = new Database(DB);
  db.prepare(`INSERT INTO meta(key, value) VALUES ('initial_code_hash', ?)`).run('0'.repeat(64));
  db.close();
  fs.writeFileSync(CODE_FILE, 'AAAA-BBBB-CCCC');
  await start();
  noLeftovers();
});

test('admin sin contraseña: entra con la contraseña en blanco, debe cambiarla y después la vacía ya no entra', async () => {
  assert.deepEqual(adminRow(), { password_hash: null, must_change_password: 1 });
  assert.equal((await login('admin', 'AAAA-BBBB-CCCC')).status, 401);
  assert.equal((await webLogin('admin', '')).status, 200);
  const r = await login('admin', '');
  assert.equal(r.status, 200);
  assert.equal(r.data.user.mustChangePassword, true);
  adminToken = r.data.token;
  assert.equal((await http('POST', '/api/auth/change-password', { token: adminToken, body: { currentPassword: 'otra-cosa', newPassword: adminPw } })).status, 400);
  assert.equal((await http('POST', '/api/auth/change-password', { token: adminToken, body: { currentPassword: '', newPassword: adminPw } })).status, 200);
  assert.equal(adminRow().must_change_password, 0);
  assert.equal((await login('admin', '')).status, 401);
  assert.equal((await webLogin('admin', '')).status, 401);
  assert.equal((await login('admin', adminPw)).status, 200);
  noLeftovers();
});

test('otro usuario sin hash no puede ingresar', async () => {
  const db = new Database(DB);
  const role = db.prepare(`SELECT id FROM roles WHERE name = 'Operador'`).get().id;
  db.prepare(`INSERT INTO users(username, password_hash, role_id, must_change_password, active, created_at) VALUES ('hueco', NULL, ?, 1, 1, ?)`).run(role, new Date().toISOString());
  db.close();
  for (const p of ['', 'cualquiera']) assert.equal((await login('hueco', p)).status, 401);
});

test('espera creciente: 429 con Retry-After, igual para usuarios inexistentes, auditado una sola vez', async () => {
  const from = { headers: { 'cf-connecting-ip': '203.0.113.9' } };
  for (const name of ['no-existe', 'admin']) {
    for (let i = 0; i < 4; i++) assert.equal((await login(name, 'mala-mala', from)).status, 401, `${name} ${i}`);
    for (let i = 0; i < 3; i++) {
      const r = await login(name, 'mala-mala', from);
      assert.equal(r.status, 429);
      assert.equal(r.data.error, 'TOO_MANY_ATTEMPTS');
      assert.ok(r.data.retryAfterSec >= 1 && r.data.retryAfterSec <= 2);
      assert.equal(r.headers.get('retry-after'), String(r.data.retryAfterSec));
      assert.ok(r.data.message);
    }
  }
  assert.equal((await login('admin', adminPw, from)).status, 429, 'durante la espera no se comprueba la contraseña');
  assert.equal((await login('admin', adminPw)).status, 200, 'otra IP no se ve afectada');
  const db = new Database(DB, { readonly: true });
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'login_throttled'`).get().n, 2);
  db.close();
  await sleep(2100);
  assert.equal((await login('admin', adminPw, from)).status, 200);
});

async function createUser(name, roleName) {
  const roles = (await http('GET', '/api/roles', { token: adminToken })).data;
  const role = (roles.roles ?? roles).find((r) => r.name === roleName).id;
  const initial = pw();
  const created = await http('POST', '/api/users', { token: adminToken, body: { username: name, password: initial, roleIds: [role] } });
  assert.equal(created.status, 201, created.text);
  const l = await login(name, initial);
  const own = pw();
  assert.equal((await http('POST', '/api/auth/change-password', { token: l.data.token, body: { currentPassword: initial, newPassword: own } })).status, 200);
  return { id: created.data.id, password: own, token: l.data.token, roleId: role };
}

test('cambiar la propia contraseña conserva solo la sesión o el token que la cambió (también los sockets)', async () => {
  adminToken = (await login('admin', adminPw)).data.token;
  const u = await createUser('ana', 'Operador');
  for (const via of ['token', 'cookie']) {
    const t1 = (await login('ana', u.password)).data.token;
    const t2 = (await login('ana', u.password)).data.token;
    const c1 = (await webLogin('ana', u.password)).cookie;
    const c2 = (await webLogin('ana', u.password)).cookie;
    const s = { t1: await tokenSocket(t1), t2: await tokenSocket(t2), c1: await cookieSocket(c1), c2: await cookieSocket(c2) };
    const next = pw();
    const auth = via === 'token' ? { token: t1 } : { cookie: c1 };
    assert.equal((await http('POST', '/api/auth/change-password', { ...auth, body: { currentPassword: u.password, newPassword: next } })).status, 200);
    u.password = next;
    const kept = via === 'token' ? 't1' : 'c1';
    for (const k of Object.keys(s)) if (k !== kept) await gone(s[k]);
    await sleep(200);
    assert.equal(s[kept].connected, true, `socket conservado (${via})`);
    assert.equal((await http('GET', '/api/auth/me', { token: t1 })).status, via === 'token' ? 200 : 401);
    assert.equal((await http('GET', '/api/auth/me', { token: t2 })).status, 401);
    assert.equal((await http('GET', '/api/auth/me', { cookie: c1 })).status, via === 'cookie' ? 200 : 401);
    assert.equal((await http('GET', '/api/auth/me', { cookie: c2 })).status, 401);
    await assert.rejects(cookieSocket(c2), /UNAUTHORIZED/);
  }
});

test('restablecer, desactivar y borrar cierran todas las sesiones, tokens y sockets', async () => {
  const u = await createUser('berta', 'Operador');
  let password = u.password;
  const open = async () => {
    const token = (await login('berta', password)).data.token;
    const cookie = (await webLogin('berta', password)).cookie;
    return { token, cookie, sockets: [await tokenSocket(token), await cookieSocket(cookie)] };
  };
  const closed = async (s) => {
    for (const x of s.sockets) await gone(x);
    assert.equal((await http('GET', '/api/auth/me', { token: s.token })).status, 401);
    assert.equal((await http('GET', '/api/auth/me', { cookie: s.cookie })).status, 401);
  };
  let s = await open();
  const reset = pw();
  assert.equal((await http('POST', `/api/users/${u.id}/reset-password`, { token: adminToken, body: { password: reset } })).status, 200);
  await closed(s);
  const l = await login('berta', reset);
  password = pw();
  assert.equal((await http('POST', '/api/auth/change-password', { token: l.data.token, body: { currentPassword: reset, newPassword: password } })).status, 200);

  s = await open();
  assert.equal((await http('PUT', `/api/users/${u.id}`, { token: adminToken, body: { active: false } })).status, 200);
  await closed(s);
  assert.equal((await http('PUT', `/api/users/${u.id}`, { token: adminToken, body: { active: true } })).status, 200);
  assert.equal((await http('GET', '/api/auth/me', { cookie: s.cookie })).status, 401, 'reactivar no revive sesiones');

  s = await open();
  assert.equal((await http('DELETE', `/api/users/${u.id}`, { token: adminToken })).status, 200);
  await closed(s);
});

test('/api/backup es solo del Administrador; salud del sistema con cifras solo para él', async () => {
  const sup = await createUser('sup', 'Supervisor');
  for (const [method, url] of [['GET', '/api/backup'], ['GET', '/api/backup/files'], ['PUT', '/api/backup/settings'], ['POST', '/api/backup/run'], ['POST', '/api/backup/test-folder'], ['GET', '/api/backup/files/x']]) {
    assert.equal((await http(method, url, { body: method === 'GET' ? undefined : {} })).status, 401, `${method} ${url} sin sesión`);
    assert.equal((await http(method, url, { token: sup.token, body: method === 'GET' ? undefined : {} })).status, 403, `${method} ${url} supervisor`);
  }
  const h = await http('GET', '/api/system/health', { token: sup.token });
  assert.equal(h.status, 200);
  assert.deepEqual(Object.keys(h.data).sort(), ['level', 'recordingPaused']);
  const ha = await http('GET', '/api/system/health', { token: adminToken });
  assert.ok(Array.isArray(ha.data.disks) && ha.data.backup);

  const view = await http('GET', '/api/backup', { token: adminToken });
  assert.equal(view.data.configured, false);
  assert.equal((await http('POST', '/api/backup/run', { token: adminToken, body: {} })).status, 409);
  const put = (body) => http('PUT', '/api/backup/settings', { token: adminToken, body });
  const bpw = pw();
  const ok = { password: bpw, passwordRepeat: bpw, currentPassword: adminPw, acknowledged: true };
  assert.equal((await put({ ...ok, password: 'corta', passwordRepeat: 'corta' })).status, 400);
  assert.equal((await put({ ...ok, passwordRepeat: `${bpw}x` })).status, 400);
  assert.equal((await put({ ...ok, acknowledged: false })).status, 400);
  assert.equal((await put({ ...ok, currentPassword: 'mala-mala-mala' })).status, 403);
  assert.equal((await put({ enabled: true })).status, 400);
  assert.equal((await put({ dir: 'relativa/x' })).status, 400);
  assert.equal((await put({ dir: path.join(WORK, 'recordings', 'x') })).status, 400);
  const dest = path.join(WORK, 'destino');
  const saved = await put({ ...ok, dir: dest, enabled: true });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.data.configured, true);
  const t = await http('POST', '/api/backup/test-folder', { token: adminToken, body: { dir: dest } });
  assert.equal(t.status, 200);
  assert.deepEqual(fs.readdirSync(dest), []);
  assert.equal((await http('POST', '/api/backup/run', { token: adminToken, body: {} })).status, 202);
  await waitFor(async () => (await http('GET', '/api/backup', { token: adminToken })).data.status.running === false);
  const files = (await http('GET', '/api/backup/files', { token: adminToken })).data;
  assert.equal(files.length, 1);
  assert.match(files[0].name, /^omniguard-respaldo-\d{8}-\d{6}-manual\.ogbak$/);
  const dl = await fetch(`${base}/api/backup/files/${files[0].name}`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(dl.status, 200);
  assert.equal((await dl.arrayBuffer()).byteLength, files[0].size);
  assert.equal((await http('GET', '/api/backup/files/..%2Fsec.db', { token: adminToken })).status, 404);
  assert.deepEqual(fs.readdirSync(dest), [files[0].name], 'sin temporales');
  assert.equal(fs.readdirSync(WORK).some((f) => f.startsWith('.respaldo-tmp-')), false);
});

test('ni la API, ni el registro del servidor, ni la auditoría contienen contraseñas', () => {
  const db = new Database(DB, { readonly: true });
  const audit = JSON.stringify(db.prepare('SELECT detail FROM audit_log').all());
  const meta = JSON.stringify(db.prepare('SELECT value FROM meta').all());
  db.close();
  for (const s of secrets) {
    assert.ok(!log.includes(s), 'registro');
    assert.ok(!audit.includes(s), 'auditoría');
    assert.ok(!meta.includes(s), 'meta');
    assert.ok(!seen.some((t) => t.includes(s)), 'API');
  }
});
