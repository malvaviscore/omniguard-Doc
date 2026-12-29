// Auditoría con filtros y CSV, filtro de texto del informe y lista de comprobación de seguridad (1.22.1). Base temporal.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-audit-'));
process.env.DB_FILE = path.join(WORK, 'test.db');
process.env.SESSION_SECRET = 'test-secret-audit';

const { db, migrate, now } = await import('../src/db.js');
migrate();
const { default: express } = await import('express');
const { buildUser, loadUser } = await import('../src/middleware.js');
const { auditRouter } = await import('../src/routes/misc.js');
const { default: reportsRouter } = await import('../src/routes/reports.js');
const { default: securityRouter } = await import('../src/routes/security.js');

let server;
let base;
let admin;
let ana;

before(async () => {
  admin = db.prepare(`SELECT id FROM users WHERE username = 'admin'`).get().id;
  const role = db.prepare(`SELECT id FROM roles WHERE name = 'Operador'`).get().id;
  ana = Number(db.prepare(`INSERT INTO users(username, password_hash, role_id, must_change_password, active, created_at) VALUES ('ana', NULL, ?, 0, 1, ?)`).run(role, now()).lastInsertRowid);
  db.prepare('INSERT INTO user_roles(user_id, role_id) VALUES (?,?)').run(ana, role);
  db.prepare('DELETE FROM audit_log').run();
  const ins = db.prepare('INSERT INTO audit_log(user_id, action, detail, ts) VALUES (?,?,?,?)');
  ins.run(admin, 'login_ok', null, '2026-12-01T15:00:00.000Z');
  ins.run(ana, 'logout', JSON.stringify({ note: 'Recepción 100%' }), '2026-12-10T15:00:00.000Z');
  ins.run(admin, 'backup_created', JSON.stringify({ file: 'x.ogb' }), '2026-12-20T15:00:00.000Z');
  const app = express();
  app.use((req, res, next) => {
    req.user = buildUser(loadUser(Number(req.headers['x-test-user'] ?? admin)));
    next();
  });
  app.use('/api/audit', auditRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/security', securityRouter);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  db.close();
  fs.rmSync(WORK, { recursive: true, force: true });
});

const get = async (url, user) => {
  const r = await fetch(base + url, { headers: user ? { 'x-test-user': String(user) } : {} });
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, headers: r.headers, buf, text: buf.toString('utf8'), json: () => JSON.parse(buf.toString('utf8')) };
};
const actions = async (query) => (await get(`/api/audit?${query}`)).json().items.map((i) => i.action);

test('auditoría: filtros por fecha, usuario, acción y texto, con paginado', async () => {
  assert.deepEqual(await actions(''), ['backup_created', 'logout', 'login_ok']);
  assert.deepEqual(await actions('from=2026-12-05&to=2026-12-10'), ['logout']);
  assert.deepEqual(await actions(`userId=${admin}`), ['backup_created', 'login_ok']);
  assert.deepEqual(await actions('action=login_ok'), ['login_ok']);
  assert.deepEqual(await actions('q=ana'), ['logout'], 'nombre de usuario');
  assert.deepEqual(await actions('q=backup'), ['backup_created'], 'acción');
  assert.deepEqual(await actions('q=x.ogb'), ['backup_created'], 'detalle');
  assert.deepEqual(await actions('q=100%25'), ['logout'], 'los comodines se buscan literalmente');
  assert.deepEqual(await actions('q=_zz'), []);
  const page = (await get(`/api/audit?userId=${admin}&pageSize=1&page=2`)).json();
  assert.deepEqual([page.total, page.page, page.pageSize, page.items[0].action], [2, 2, 1, 'login_ok']);
  assert.equal((await get('/api/audit?from=ayer')).status, 400);
  assert.equal((await get('/api/audit?userId=x')).status, 400);
  assert.equal((await get('/api/audit', ana)).status, 403);
});

test('auditoría: CSV con BOM, «;», CRLF, los mismos filtros y sin paginar', async () => {
  const r = await get(`/api/audit?format=csv&userId=${admin}&pageSize=1`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/csv/);
  assert.match(r.headers.get('content-disposition'), /^attachment; filename="auditoria-\d{4}-\d{2}-\d{2}\.csv"$/);
  assert.deepEqual([...r.buf.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const lines = r.text.slice(1).split('\r\n').filter(Boolean);
  assert.equal(lines[0], 'Fecha;Usuario;Acción;Detalle');
  assert.equal(lines.length, 3);
  assert.match(lines[1], /^20-12-2026 \d\d:00:00;admin;Respaldo creado;/);
});

test('informe de auditoría: el mismo filtro de texto', async () => {
  const r = (await get('/api/reports/audit?q=ana')).json();
  assert.equal(r.total, 1);
  assert.ok(r.filters.some((f) => f.label === 'Texto' && f.value === 'ana'));
});

test('lista de comprobación: seis puntos con su estado, solo Administrador', async () => {
  assert.equal((await get('/api/security/checklist', ana)).status, 403);
  const items = async () => Object.fromEntries((await get('/api/security/checklist')).json().items.map((i) => [i.id, i]));
  let list = await items();
  assert.deepEqual(Object.keys(list), ['admin_password', 'admin_totp', 'https', 'backup', 'disk_space', 'camera_passwords']);
  for (const i of Object.values(list)) assert.deepEqual(Object.keys(i), ['id', 'label', 'status', 'detail', 'view']);
  for (const id of ['admin_password', 'admin_totp', 'https', 'backup']) assert.equal(list[id].status, 'warn', id);
  assert.equal(list.camera_passwords.status, 'ok');

  db.prepare(`UPDATE users SET password_hash = 'x', must_change_password = 0 WHERE id = ?`).run(admin);
  db.prepare(`INSERT INTO user_totp(user_id, secret_enc, enabled_at) VALUES (?, 'x', ?)`).run(admin, now());
  db.prepare(`INSERT INTO meta(key, value) VALUES ('backup_settings', ?)`).run(JSON.stringify({ enabled: true, keyEnc: 'x', enabledAt: now() }));
  db.prepare(`INSERT INTO cameras(name, host, port, created_at) VALUES ('Sin clave', '10.0.0.1', 80, ?)`).run(now());
  list = await items();
  assert.equal(list.admin_password.status, 'ok');
  assert.equal(list.admin_totp.status, 'ok');
  assert.equal(list.backup.status, 'warn', 'sin ninguna ejecución');
  assert.equal(list.camera_passwords.status, 'warn');
  assert.match(list.camera_passwords.detail, /Sin clave/);

  db.prepare(`UPDATE meta SET value = ? WHERE key = 'backup_settings'`).run(JSON.stringify({ enabled: true, keyEnc: 'x', lastOk: { at: now() } }));
  assert.equal((await items()).backup.status, 'ok');
});
