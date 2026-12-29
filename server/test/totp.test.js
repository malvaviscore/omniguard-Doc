// Segundo factor: vectores RFC 6238 y retos (en proceso), y de punta a punta con el servidor real. Base temporal.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import Database from 'better-sqlite3';
import { SERVER, request, startServer, setupAdmin, newPassword, waitFor } from './server123.mjs';

const UNIT = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-totp-'));
process.env.DB_FILE = path.join(UNIT, 'unit.db');
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex');
const { totpCode, matchStep, base32Encode, base32Decode, createChallengeStore, enableTotp, consumeCode } = await import('../src/services/totp.js');
const { db: unitDb, migrate } = await import('../src/db.js');
migrate();
const { io } = createRequire(path.join(SERVER, '../client/package.json'))('socket.io-client');

let srv;
let adminPw;
let adminToken;
let ipSeq = 1;
const ip = () => ({ 'cf-connecting-ip': `198.51.100.${ipSeq++}` });
const db = () => new Database(srv.db);
const sql = (text, ...args) => {
  const d = db();
  try {
    return /^\s*select/i.test(text) ? d.prepare(text).get(...args) : d.prepare(text).run(...args);
  } finally {
    d.close();
  }
};
const api = (method, url, opts) => request(srv.port, method, url, opts);
const step = () => Math.floor(Date.now() / 30000);
const codeFor = (secret, s = step()) => totpCode(base32Decode(secret), s);
/** Vuelve a permitir el paso actual (las pruebas no esperan 30 s entre códigos). */
const rearm = (userId) => sql('UPDATE user_totp SET last_step = 0 WHERE user_id = ?', userId);
const webLogin = (username, password, extra = {}) => api('POST', '/api/auth/login', { body: { username, password, totp: true }, ...extra });
const second = (challenge, code, extra = {}) => api('POST', '/api/auth/login/totp', { body: { challenge, code }, ...extra });

before(async () => {
  srv = await startServer();
  adminPw = await setupAdmin(srv);
  // Token de "escritorio anterior": no lo afecta el vencimiento del plazo que prueban los casos siguientes.
  adminToken = (await api('POST', '/api/auth/desktop/login', { body: { username: 'admin', password: adminPw } })).data.token;
});

after(async () => {
  await srv?.stop();
  unitDb.close();
  for (const d of [UNIT, srv?.work]) if (d) fs.rmSync(d, { recursive: true, force: true });
});

async function createUser(username, roleName = 'Operador') {
  const roleId = sql('SELECT id FROM roles WHERE name = ?', roleName).id;
  const first = newPassword();
  const password = newPassword();
  const u = await api('POST', '/api/users', { token: adminToken, body: { username, password: first, roleIds: [roleId] } });
  assert.equal(u.status, 201, u.text);
  const l = await api('POST', '/api/auth/desktop/login', { body: { username, password: first, totp: true } });
  const c = await api('POST', '/api/auth/change-password', { token: l.data.token, body: { currentPassword: first, newPassword: password } });
  assert.equal(c.status, 200, c.text);
  return { id: u.data.id, username, password, roleId };
}

/** Alta completa desde una sesión web. */
async function enroll(user) {
  const cookie = (await webLogin(user.username, user.password)).cookie;
  const s = await api('POST', '/api/auth/totp/setup', { cookie, body: { password: user.password } });
  assert.equal(s.status, 200, s.text);
  const e = await api('POST', '/api/auth/totp/enable', { cookie, body: { code: codeFor(s.data.secret) } });
  assert.equal(e.status, 200, e.text);
  rearm(user.id);
  return { cookie, secret: s.data.secret, codes: e.data.recoveryCodes, setup: s.data };
}

test('vectores RFC 6238 (SHA-1), ventana ±1 y Base32', () => {
  const key = Buffer.from('12345678901234567890');
  const vectors = [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']];
  for (const [t, expected] of vectors) assert.equal(totpCode(key, Math.floor(t / 30), 8), expected, `T=${t}`);
  const secret = base32Encode(key);
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.deepEqual(base32Decode(secret), key);
  const at = 1111111111 * 1000;
  const s = Math.floor(at / 30000);
  for (const d of [-1, 0, 1]) assert.equal(matchStep(secret, totpCode(key, s + d), at), s + d);
  for (const d of [-2, 2]) assert.equal(matchStep(secret, totpCode(key, s + d), at), null);
});

test('un código no sirve dos veces (UPDATE condicional) y los de recuperación, una sola', () => {
  const uid = unitDb.prepare("SELECT id FROM users WHERE username = 'admin'").get().id;
  const secret = base32Encode(crypto.randomBytes(20));
  const at = Date.now();
  const s = Math.floor(at / 30000);
  const codes = enableTotp(uid, secret, s - 5);
  assert.equal(codes.length, 10);
  assert.ok(codes.every((c) => /^[A-Z2-9]{5}-[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(c)));
  const code = totpCode(base32Decode(secret), s);
  assert.deepEqual([consumeCode(uid, code, at).ok, consumeCode(uid, code, at).ok], [true, false]);
  assert.equal(consumeCode(uid, totpCode(base32Decode(secret), s - 1), at).ok, false, 'un paso anterior al último usado no sirve');
  assert.deepEqual(consumeCode(uid, codes[0].toLowerCase()), { ok: true, recovery: true, left: 9 });
  assert.equal(consumeCode(uid, codes[0]).ok, false);
  const stored = JSON.stringify([unitDb.prepare('SELECT * FROM totp_recovery').all(), unitDb.prepare('SELECT * FROM user_totp').all()]);
  assert.ok(!stored.includes(codes[1]) && !stored.includes(secret), 'ni códigos ni clave en claro');
});

test('retos: vencimiento, otra IP, otro tipo y 5 intentos', () => {
  let t = 1_000_000;
  const store = createChallengeStore({ now: () => t });
  const any = { ip: 'a', accepts: (k) => k === 'web' };
  const id = store.create({ ip: 'a', kind: 'web' });
  assert.ok(store.get(id, any));
  assert.equal(store.get(id, { ...any, ip: 'b' }), null);
  assert.equal(store.get(id, { ip: 'a', accepts: (k) => k === 'desktop' }), null);
  t += 5 * 60 * 1000;
  assert.equal(store.get(id, any), null, 'vencido');
  const id2 = store.create({ ip: 'a', kind: 'web' });
  for (let i = 0; i < 5; i++) store.fail(id2);
  assert.equal(store.get(id2, any), null);
});

test('alta, contrato de errores, revocación de otras sesiones y segundo paso del ingreso', async () => {
  const u = await createUser('ana');
  const other = (await webLogin(u.username, u.password)).cookie;
  const cookie = (await webLogin(u.username, u.password)).cookie;
  let r = await api('POST', '/api/auth/totp/setup', { cookie, body: { password: 'mala' } });
  assert.deepEqual([r.status, r.data.error, !!r.data.message], [400, 'INVALID_CURRENT_PASSWORD', true]);
  r = await api('POST', '/api/auth/totp/setup', { body: { password: u.password } });
  assert.deepEqual([r.status, r.data.error], [401, 'UNAUTHENTICATED']);
  const s = await api('POST', '/api/auth/totp/setup', { cookie, body: { password: u.password } });
  assert.match(s.data.otpauth, /^otpauth:\/\/totp\/OmniGuard%3Aana\?secret=/);
  assert.match(s.data.qr, /^data:image\/svg\+xml;base64,/);
  assert.equal(base32Decode(s.data.secret).length, 20);
  r = await api('POST', '/api/auth/totp/enable', { cookie, body: { code: 'abc' } });
  assert.deepEqual([r.status, r.data.error, !!r.data.message], [400, 'INVALID_CODE', true]);
  const used = codeFor(s.data.secret);
  r = await api('POST', '/api/auth/totp/enable', { cookie, body: { code: used } });
  assert.equal(r.data.recoveryCodes.length, 10);
  const codes = r.data.recoveryCodes;
  assert.equal((await api('GET', '/api/auth/me', { cookie })).status, 200, 'la sesión que hizo el alta sigue');
  assert.equal((await api('GET', '/api/auth/me', { cookie: other })).status, 401, 'las demás se cierran');

  // Cliente anterior (sin `totp`): mensaje claro, sin sesión ni token.
  for (const url of ['/api/auth/login', '/api/auth/desktop/login']) {
    r = await api('POST', url, { body: { username: u.username, password: u.password } });
    assert.deepEqual([r.status, r.data.error, !!r.data.message, r.cookie, r.data.token], [403, 'TOTP_CLIENT_OUTDATED', true, null, undefined]);
  }

  const from = { headers: ip() };
  const first = await webLogin(u.username, u.password, from);
  assert.deepEqual([first.status, first.data.totpRequired, first.data.expiresIn, first.cookie, first.data.user], [200, true, 300, null, undefined]);
  r = await second(first.data.challenge, used, from);
  assert.equal(r.status, 401, 'el código del alta no sirve para ingresar');
  assert.equal(r.data.error, 'INVALID_CODE');

  // Reto ligado a la IP y al tipo.
  rearm(u.id);
  r = await second(first.data.challenge, codeFor(s.data.secret), { headers: ip() });
  assert.equal(r.data.error, 'CHALLENGE_EXPIRED');
  r = await second(first.data.challenge, codeFor(s.data.secret), { headers: { ...from.headers, Origin: 'app://omnicontrol' } });
  assert.equal(r.data.error, 'CHALLENGE_EXPIRED');
  const desk = await api('POST', '/api/auth/desktop/login', { body: { username: u.username, password: u.password, totp: true }, ...from });
  assert.equal(desk.data.token, undefined);
  r = await second(desk.data.challenge, codeFor(s.data.secret), { headers: { ...from.headers, Origin: 'http://otra.example' } });
  assert.equal(r.data.error, 'BAD_ORIGIN'); // otra página ya no llega al reto
  r = await second(desk.data.challenge, codeFor(s.data.secret), { headers: { ...from.headers, Origin: 'app://omnicontrol' } });
  assert.ok(r.data.token && r.data.user.totp.enabled, r.text);

  // El mismo código en dos ingresos a la vez: solo uno.
  rearm(u.id);
  const [a, b] = [await webLogin(u.username, u.password, from), await webLogin(u.username, u.password, from)];
  const code = codeFor(s.data.secret);
  const both = await Promise.all([second(a.data.challenge, code, from), second(b.data.challenge, code, from)]);
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 401]);
  assert.ok(both.find((x) => x.status === 200).cookie);

  // Código de recuperación: una sola vez.
  const c1 = await webLogin(u.username, u.password, from);
  r = await second(c1.data.challenge, codes[0], from);
  assert.deepEqual([r.status, r.data.recoveryCodesLeft, r.data.user.username], [200, 9, 'ana']);
  const c2 = await webLogin(u.username, u.password, from);
  r = await second(c2.data.challenge, codes[0], from);
  assert.equal(r.data.error, 'INVALID_CODE');
  r = await api('GET', '/api/auth/totp', { cookie });
  assert.deepEqual([r.data.enabled, r.data.required, r.data.recoveryCodesLeft], [true, false, 9]);

  // Regenerar y desactivar piden contraseña y código.
  rearm(u.id);
  r = await api('POST', '/api/auth/totp/recovery-codes', { cookie, body: { password: u.password, code: '000000x' } });
  assert.deepEqual([r.status, r.data.error], [400, 'INVALID_CODE']);
  r = await api('POST', '/api/auth/totp/recovery-codes', { cookie, body: { password: u.password, code: codes[1] } });
  assert.equal(r.data.recoveryCodes.length, 10);
  r = await api('POST', '/api/auth/totp/disable', { cookie, body: { password: u.password, code: codes[2] } });
  assert.equal(r.data.error, 'INVALID_CODE', 'los códigos anteriores dejan de valer');
  rearm(u.id);
  r = await api('POST', '/api/auth/totp/disable', { cookie, body: { password: u.password, code: codeFor(s.data.secret) } });
  assert.equal(r.status, 200, r.text);
  assert.ok((await webLogin(u.username, u.password)).data.user);
  const audit = db().prepare("SELECT detail FROM audit_log WHERE action LIKE 'totp%'").all().map((x) => x.detail).join('\n');
  for (const secret of [s.data.secret, codes[0], u.password, a.data.challenge]) assert.ok(!audit.includes(secret), 'secreto en la auditoría');
});

test('el freno de códigos no se reinicia al acertar la contraseña', async () => {
  const u = await createUser('beto');
  const { secret } = await enroll(u);
  const from = { headers: ip() };
  const statuses = [];
  for (let i = 0; i < 5; i++) {
    const c = await webLogin(u.username, u.password, from);
    assert.equal(c.data.totpRequired, true, 'la contraseña correcta no se frena');
    const r = await second(c.data.challenge, '12345', from);
    statuses.push(r.status);
    if (r.status === 429) assert.ok(r.data.retryAfterSec >= 1 && r.data.message && r.data.error === 'TOO_MANY_ATTEMPTS');
  }
  assert.deepEqual(statuses, [401, 401, 401, 401, 429]);
  const c = await webLogin(u.username, u.password, from);
  assert.equal((await second(c.data.challenge, codeFor(secret), from)).status, 429);
});

test('migración: ningún rol lo exige por defecto y se limpia la exigencia de versiones anteriores', () => {
  const required = () => unitDb.prepare('SELECT name FROM roles WHERE totp_required = 1').all().map((r) => r.name);
  assert.deepEqual(required(), []);
  // Base de una versión anterior: Administrador exigido y sin la marca nueva.
  unitDb.prepare("UPDATE roles SET totp_required = 1 WHERE name = 'Administrador'").run();
  unitDb.prepare("UPDATE users SET totp_deadline = ? WHERE username = 'admin'").run(new Date(0).toISOString());
  unitDb.prepare("DELETE FROM meta WHERE key = 'totp_default_off_v1'").run();
  const deadline = () => unitDb.prepare("SELECT totp_deadline AS d FROM users WHERE username = 'admin'").get().d;
  migrate();
  assert.deepEqual(required(), []);
  assert.equal(deadline(), null, 'el plazo vencido se borra');
  // Es una sola vez: lo activado después desde Seguridad se conserva.
  unitDb.prepare("UPDATE roles SET totp_required = 1 WHERE name = 'Administrador'").run();
  const later = new Date().toISOString();
  unitDb.prepare("UPDATE users SET totp_deadline = ? WHERE username = 'admin'").run(later);
  migrate();
  assert.deepEqual(required(), ['Administrador']);
  assert.equal(deadline(), later);
});

test('rol Administrador: plazo de 7 días, 403 al vencer, excepción de tokens antiguos y política por rol', async () => {
  assert.equal((await api('GET', '/api/auth/me', { token: adminToken })).data.user.totp.required, false, 'no se exige por defecto');
  sql("UPDATE roles SET totp_required = 1 WHERE name = 'Administrador'");
  const cookie = (await webLogin('admin', adminPw)).cookie;
  let me = (await api('GET', '/api/auth/me', { cookie })).data.user.totp;
  assert.deepEqual([me.enabled, me.required, me.mustSetup], [false, true, false]);
  const days = (Date.parse(me.deadline) - Date.now()) / 86_400_000;
  assert.ok(days > 6.9 && days <= 7, String(days));
  assert.equal((await api('GET', '/api/auth/me', { cookie })).data.user.totp.deadline, me.deadline, 'se fija una vez');

  const legacy = (await api('POST', '/api/auth/desktop/login', { body: { username: 'admin', password: adminPw } })).data.token;
  const modern = (await api('POST', '/api/auth/desktop/login', { body: { username: 'admin', password: adminPw, totp: true } })).data.token;
  sql("UPDATE users SET totp_deadline = ? WHERE username = 'admin'", new Date(Date.now() - 1000).toISOString());
  for (const auth of [{ cookie }, { token: modern }]) {
    const r = await api('GET', '/api/devices', auth);
    assert.deepEqual([r.status, r.data.error], [403, 'TOTP_SETUP_REQUIRED']);
    assert.equal((await api('GET', '/api/auth/me', auth)).data.user.totp.mustSetup, true);
    assert.equal((await api('GET', '/api/auth/totp', auth)).status, 200);
    assert.equal((await api('POST', '/api/auth/totp/setup', { ...auth, body: { password: adminPw } })).status, 200);
  }
  assert.equal((await api('GET', '/api/devices', { token: legacy })).status, 200, 'escritorio anterior sigue');
  const socketError = await new Promise((resolve) => {
    const s = io(`http://127.0.0.1:${srv.port}`, { transports: ['websocket'], extraHeaders: { Cookie: cookie }, reconnection: false });
    s.on('connect', () => (s.close(), resolve(null)));
    s.on('connect_error', (e) => (s.close(), resolve(e.message)));
  });
  assert.equal(socketError, 'UNAUTHORIZED');
  assert.equal((await api('POST', '/api/auth/logout', { cookie })).status, 200);

  // Política: solo Administrador; quitando la exigencia se recupera el acceso.
  const operator = await createUser('oper');
  const opToken = (await api('POST', '/api/auth/desktop/login', { body: { username: 'oper', password: operator.password, totp: true } })).data;
  assert.equal(opToken.user.totp.required, false);
  assert.equal((await api('GET', '/api/system/totp-policy', { token: opToken.token })).status, 403);
  assert.equal((await api('GET', '/api/system/tls', { token: opToken.token })).status, 403);
  const before = (await api('GET', '/api/system/totp-policy', { token: legacy })).data.roles;
  assert.deepEqual(before.filter((r) => r.required).map((r) => r.name), ['Administrador']);
  assert.equal((await api('PUT', '/api/system/totp-policy', { token: legacy, body: { roleIds: [99999] } })).status, 400);
  let r = await api('PUT', '/api/system/totp-policy', { token: legacy, body: { roleIds: [operator.roleId] } });
  assert.deepEqual(r.data.roles.filter((x) => x.required).map((x) => x.name), ['Operador']);
  assert.equal((await api('GET', '/api/devices', { token: modern })).status, 200);
  assert.equal((await api('GET', '/api/auth/me', { token: opToken.token })).data.user.totp.required, true);
  const { cookie: c2 } = await enroll(operator);
  r = await api('POST', '/api/auth/totp/disable', { cookie: c2, body: { password: operator.password, code: '000000' } });
  assert.deepEqual([r.status, r.data.error], [409, 'TOTP_REQUIRED_BY_ROLE']);
  const roles = before.filter((x) => x.required).map((x) => x.id);
  await api('PUT', '/api/system/totp-policy', { token: legacy, body: { roleIds: roles } });
});

test('restablecer (Usuarios y línea de comandos) revoca las sesiones', async () => {
  const boss = (await api('POST', '/api/auth/desktop/login', { body: { username: 'admin', password: adminPw } })).data.token;
  const u = await createUser('caro');
  const { cookie, codes } = await enroll(u);
  let list = (await api('GET', '/api/users', { token: boss })).data;
  assert.equal(list.find((x) => x.id === u.id).totpEnabled, true);
  assert.equal((await api('POST', `/api/users/${u.id}/totp/reset`, { cookie, body: {} })).status, 403);
  assert.equal((await api('POST', `/api/users/${u.id}/totp/reset`, { token: boss, body: {} })).status, 200);
  assert.equal((await api('GET', '/api/auth/me', { cookie })).status, 401);
  list = (await api('GET', '/api/users', { token: boss })).data;
  assert.equal(list.find((x) => x.id === u.id).totpEnabled, false);
  const c = await webLogin(u.username, u.password);
  assert.ok(c.data.user, 'vuelve a entrar sin código');

  const again = await enroll(u);
  assert.notEqual(again.codes[0], codes[0]);
  const out = await new Promise((resolve) => {
    const p = spawn(process.execPath, ['src/cli/segundo-factor.js', 'caro'], { cwd: SERVER, env: srv.env });
    let text = '';
    p.stdout.on('data', (d) => (text += d));
    p.stderr.on('data', (d) => (text += d));
    p.on('close', (status) => resolve({ status, text }));
  });
  assert.equal(out.status, 0, out.text);
  await waitFor(async () => (await api('GET', '/api/auth/me', { cookie: again.cookie })).status === 401);
  assert.ok((await webLogin(u.username, u.password)).data.user);
});

test('cambio de teléfono: exige contraseña y código, reemplaza la clave y nadie restablece el suyo propio', async () => {
  const u = await createUser('dora', 'Administrador');
  const old = await enroll(u);
  const { cookie } = old;
  assert.equal((await api('POST', '/api/auth/totp/setup', { cookie, body: { password: u.password } })).status, 409);
  assert.equal((await api('POST', '/api/auth/totp/setup', { cookie, body: { password: u.password, code: '000000' } })).data.error, 'INVALID_CODE');
  assert.equal((await api('POST', '/api/auth/totp/enable', { cookie, body: { code: codeFor(old.secret) } })).status, 409);
  const s = await api('POST', '/api/auth/totp/setup', { cookie, body: { password: u.password, code: old.codes[0] } });
  assert.equal(s.status, 200, s.text);
  // Hasta confirmar, sigue valiendo el teléfono anterior.
  let l = await webLogin(u.username, u.password);
  assert.equal((await second(l.data.challenge, codeFor(old.secret))).status, 200);
  assert.equal((await api('POST', '/api/auth/totp/enable', { cookie, body: { code: codeFor(s.data.secret) } })).status, 200);
  rearm(u.id);
  l = await webLogin(u.username, u.password);
  assert.equal((await second(l.data.challenge, codeFor(old.secret))).status, 401);
  assert.equal((await second(l.data.challenge, old.codes[1])).status, 401);
  assert.equal((await second(l.data.challenge, codeFor(s.data.secret))).status, 200);
  assert.equal((await api('POST', `/api/users/${u.id}/totp/reset`, { cookie, body: {} })).data.error, 'TOTP_SELF_RESET');
});
