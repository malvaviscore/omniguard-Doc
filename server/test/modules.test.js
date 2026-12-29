// Módulos a elección (1.25.0): validación, guard 403, permisos, datos conservados, archivos del instalador, motores
// desactivados y la telefonía del instalador. Base temporal; nunca server/data ni un Asterisk real.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-modules-'));
process.env.DB_FILE = path.join(WORK, 'modules-test.db');
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex');
for (const k of ['OMNICONTROL_SIP_SOUNDS', 'OMNICONTROL_ARI_URL', 'OMNICONTROL_ARI_USER', 'OMNICONTROL_ARI_PASSWORD', 'OMNICONTROL_SIP_PUBLIC_HOST']) delete process.env[k];

const { db, migrate, now } = await import('../src/db.js');
migrate();
const { default: express } = await import('express');
const { buildUser, loadUser } = await import('../src/middleware.js');
const modules = await import('../src/services/modules.js');
const { default: modulesRouter, moduleGuard } = await import('../src/routes/modules.js');
const { rolesRouter } = await import('../src/routes/misc.js');
const { default: devicesRouter } = await import('../src/routes/devices.js');
const { computePermissions, computePrivileges, hasPrivilege, rolePermissions, rolePrivileges } = await import('../src/perms.js');
const { activateAlarm } = await import('../src/services/alarms.js');
const { createCameraHealth } = await import('../src/services/cameraHealth.js');
const { handleCardEvent } = await import('../src/services/accessDecision.js');
const { sendOutput, setBroker } = await import('../src/outputs.js');
const settings = await import('../src/services/telephony/settings.js');
const { AriClient, MSG_BAD_PASSWORD, MSG_REFUSED } = await import('../src/services/telephony/ariClient.js');
const { restore } = await import('../src/services/backup/restore.js');

const roleId = (n) => db.prepare('SELECT id FROM roles WHERE name = ?').get(n).id;
const ADMIN_ID = db.prepare(`SELECT id FROM users WHERE username = 'admin'`).get().id;
const OP = roleId('Operador');
const admin = () => buildUser(loadUser(ADMIN_ID));
const all = () => modules.setModules([...modules.OPTIONAL_KEYS]);
const without = (...keys) => modules.setModules(modules.OPTIONAL_KEYS.filter((k) => !keys.includes(k)));
const activeFile = () => fs.readFileSync(path.join(WORK, 'modulos-activos.txt'), 'utf8');

const published = [];
setBroker({ publish: (p, cb) => (published.push(p), cb()) });

let server;
let base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = buildUser(loadUser(Number(req.headers['x-test-user'] ?? ADMIN_ID)));
    next();
  });
  app.use('/api', moduleGuard);
  app.use('/api/modules', modulesRouter);
  app.use('/api/roles', rolesRouter);
  app.use('/api/devices', devicesRouter);
  app.use('/api', (req, res) => res.status(404).json({ error: 'NOT_FOUND' }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  db.close();
  fs.rmSync(WORK, { recursive: true, force: true });
});

const api = async (method, url, body, headers = {}) => {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};

test('sin elección previa están todos activos y queda escrito modulos-activos.txt', () => {
  modules.initModules();
  assert.deepEqual(modules.enabledModules(), modules.OPTIONAL_KEYS);
  assert.equal(activeFile(), 'alarms,automations,access,credentials,reports,telephony');
});

test('validación: fijos, desconocidos y dependencias', async () => {
  for (const list of [['video'], ['nada'], 'alarms', undefined]) assert.equal((await api('PUT', '/api/modules', { modules: list })).status, 400);
  const r = await api('PUT', '/api/modules', { modules: ['automations'] });
  assert.equal(r.status, 400);
  assert.match(r.body.message, /Automatizaciones.*Alarmas/);
  assert.match((await api('PUT', '/api/modules', { modules: ['credentials'] })).body.message, /Acreditaciones.*Control de acceso/);
  assert.deepEqual(modules.enabledModules(), modules.OPTIONAL_KEYS);
});

test('solo el Administrador guarda; la lista la ve cualquiera y queda auditado', async () => {
  const uid = Number(db.prepare(`INSERT INTO users(username, password_hash, role_id, must_change_password, active, created_at) VALUES ('ope', NULL, ?, 0, 1, ?)`).run(OP, now()).lastInsertRowid);
  db.prepare('INSERT INTO user_roles(user_id, role_id) VALUES (?,?)').run(uid, OP);
  const h = { 'x-test-user': String(uid) };
  assert.equal((await api('GET', '/api/modules', null, h)).status, 200);
  assert.equal((await api('PUT', '/api/modules', { modules: [] }, h)).status, 403);
  const r = await api('PUT', '/api/modules', { modules: ['alarms'] });
  assert.equal(r.status, 200);
  const by = Object.fromEntries(r.body.map((m) => [m.key, m]));
  assert.equal(by.video.fixed && by.video.enabled, true);
  assert.equal(by.reports.enabled, false);
  assert.equal(by.automations.requires, 'alarms');
  assert.equal(activeFile(), 'alarms');
  assert.match(db.prepare(`SELECT detail FROM audit_log WHERE action = 'modules_updated' ORDER BY id DESC`).get().detail, /Informes/);
  modules.setModules([]);
  assert.equal(activeFile(), '');
  all();
});

test('403 MODULE_DISABLED por ruta; las partes fijas siguen', async () => {
  modules.setModules([]);
  const cases = {
    alarms: ['alarms', 'alarm-events', 'incident-states', 'alarm-categories', 'ownership-requests', 'protocols', 'incidents', 'operator-profiles', 'operators', 'me/operator', 'ALARMS/1'],
    automations: ['automations'], access: ['access/events', 'card-reader'], credentials: ['credentials'], reports: ['reports'],
    telephony: ['telephony/status', 'calls', 'me/sip'],
  };
  for (const [module, urls] of Object.entries(cases))
    for (const u of urls) {
      const r = await api('GET', `/api/${u}`);
      assert.deepEqual([r.status, r.body.error, r.body.module], [403, 'MODULE_DISABLED', module], u);
    }
  for (const u of ['devices', 'roles']) assert.equal((await api('GET', `/api/${u}`)).status, 200, u);
  for (const u of ['privileges', 'device-groups', 'users', 'maps', 'video', 'nvr']) assert.equal((await api('GET', `/api/${u}`)).status, 404, u); // no los corta el guard
  all();
});

test('módulo desactivado: ni el Administrador tiene permiso, y los roles conservan niveles y privilegios', async () => {
  db.prepare(`INSERT INTO role_permissions(role_id, module, level) VALUES (?, 'alarms', 'write') ON CONFLICT(role_id, module) DO UPDATE SET level = 'write'`).run(OP);
  db.prepare(`INSERT OR IGNORE INTO role_privileges(role_id, key) VALUES (?, 'take')`).run(OP);
  without('alarms', 'automations', 'telephony', 'access', 'credentials');
  const u = admin();
  for (const m of ['alarms', 'incidents', 'automations', 'access', 'card_reader', 'credentials']) assert.equal(u.permissions[m], 'none', m);
  for (const m of ['video', 'devices', 'maps', 'users', 'reports']) assert.equal(u.permissions[m], 'write', m);
  for (const k of ['take', 'view_all_alarms', 'make_calls', 'manage_telephony']) {
    assert.equal(u.privileges.includes(k), false, k);
    assert.equal(hasPrivilege(u, k), false, k);
  }
  assert.ok(u.privileges.includes('video:playback'));
  assert.equal(computePermissions([{ id: OP, name: 'Operador' }]).alarms, 'none');
  assert.equal(computePrivileges([{ id: OP, name: 'Operador' }]).includes('take'), false);

  // Guardar el rol (aunque el cliente mande «none» o una lista sin ellos) no borra lo del módulo desactivado.
  assert.equal((await api('PUT', `/api/roles/${OP}/permissions`, { permissions: { alarms: 'none', video: 'read' } })).status, 200);
  assert.equal((await api('PUT', `/api/roles/${OP}/privileges`, { privileges: ['video:playback'] })).status, 200);
  assert.equal(rolePermissions(OP).alarms, 'write');
  assert.ok(rolePrivileges(OP).includes('take'));
  all();
  assert.equal(computePermissions([{ id: OP, name: 'Operador' }]).alarms, 'write');
  assert.ok(computePrivileges([{ id: OP, name: 'Operador' }]).includes('take'));
});

test('modulos.json: se importa tolerante y se borra', () => {
  const file = path.join(WORK, 'modulos.json');
  fs.writeFileSync(file, '\uFEFF{"modules":["credentials","inventado","video"]}');
  modules.initModules();
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(modules.enabledModules(), ['access', 'credentials']);
  assert.equal(activeFile(), 'access,credentials');
  fs.writeFileSync(file, '{roto');
  modules.initModules();
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(modules.enabledModules(), ['access', 'credentials']);
  all();
});

test('Alarmas desactivado: no se crean eventos ni incidentes, pero el estado de la cámara sigue', async () => {
  without('alarms', 'automations');
  const count = () => db.prepare('SELECT (SELECT COUNT(*) FROM alarm_events) + (SELECT COUNT(*) FROM incidents) AS n').get().n;
  const before0 = count();
  const alarmId = Number(db.prepare(`INSERT INTO alarms(name, created_at) VALUES ('Manual', ?)`).run(now()).lastInsertRowid);
  assert.equal(activateAlarm(alarmId).error, 'MODULE_DISABLED');
  const cam = Number(db.prepare(`INSERT INTO cameras(name, host, live_uri, record_mode, status, created_at) VALUES ('C', '127.0.0.1', 'rtsp://127.0.0.1:1/x', 'off', 'online', ?)`).run(now()).lastInsertRowid);
  db.prepare(`UPDATE cameras SET protocol = 'rtsp' WHERE id = ?`).run(cam);
  const health = createCameraHealth({ runtime: async () => new Map(), probe: async () => ({ ok: false, message: 'no responde' }) });
  await health.tick();
  await health.tick();
  assert.equal(db.prepare('SELECT status FROM cameras WHERE id = ?').get(cam).status, 'error');
  assert.equal(count(), before0);
  all();
});

test('Automatizaciones desactivado: no se ejecuta ninguna regla', async () => {
  const { runAutomation, listRuns } = await import('../src/services/automations.js');
  const id = Number(db.prepare('SELECT COALESCE(MAX(id), 0) + 1 AS n FROM automations').get().n);
  without('automations');
  await runAutomation({ id, name: 'Regla', actions: [] }, 'prueba');
  assert.equal(listRuns(id).length, 0);
  all();
});

test('Telefonía desactivado: no se dan de alta intercomunicadores', async () => {
  without('telephony');
  const r = await api('POST', '/api/devices', { name: 'Portero', category: 'intercom', config: { extension: '1001' } });
  assert.deepEqual([r.status, r.body.error, r.body.module], [403, 'MODULE_DISABLED', 'telephony']);
  all();
});

test('Control de acceso desactivado: deniega y no publica ninguna orden; los demás equipos siguen', async () => {
  const add = (name, category) => Number(db.prepare(`INSERT INTO devices(name, mqtt_username, mqtt_password_hash, created_at, category) VALUES (?,?,'x',?,?)`).run(name, name, now(), category).lastInsertRowid);
  const door = add('puerta', 'access');
  const relay = add('rele', 'generic');
  without('access', 'credentials');
  published.length = 0;
  assert.equal(await handleCardEvent(door, { card: { uid: '04A1B2C3' } }), null);
  await assert.rejects(sendOutput(door, 1, 'pulse'), /desactivado/);
  for (const url of [`/api/devices/${door}/door`, `/api/devices/${door}/command`]) {
    const r = await api('POST', url, { action: 'open', output: 1 });
    assert.deepEqual([r.status, r.body.error], [403, 'MODULE_DISABLED'], url);
  }
  assert.equal(published.length, 0);
  await sendOutput(relay, 1, 'on');
  assert.equal(published.length, 1);
  all();
});

test('telefonia-instalador.json: se importa siempre, pisa lo guardado y se borra', () => {
  const file = path.join(WORK, 'telefonia-instalador.json');
  settings.saveSettings({ publicHost: '10.0.0.9', ringSeconds: 45, ariPassword: 'vieja' });
  fs.writeFileSync(file, '\uFEFF' + JSON.stringify({ enabled: true, ariPassword: 'nueva-clave', ariUser: 'omni2', publicHost: '' }));
  settings.prepareTelephonySettings();
  const s = settings.getSettings();
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual([s.enabled, s.ariPassword, s.ariUser, s.publicHost, s.ringSeconds], [true, 'nueva-clave', 'omni2', '10.0.0.9', 45]);
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM audit_log').all()).includes('nueva-clave'), false);
  assert.equal(db.prepare(`SELECT value FROM meta WHERE key = 'telephony_settings'`).get().value.includes('nueva-clave'), false);
  fs.writeFileSync(file, '{"ariPassword":"otra-mas"}');
  settings.importInstallerSettings();
  assert.equal(settings.getSettings().ariPassword, 'otra-mas');
  // Telefonía desactivada: se comporta como deshabilitada sin perder lo guardado.
  without('telephony');
  assert.equal(settings.getSettings().enabled, false);
  all();
  assert.equal(settings.getSettings().enabled, true);
});

test('telefonia-instalador.json mal formado o inválido: se borra sin mostrar su contenido', (t) => {
  const file = path.join(WORK, 'telefonia-instalador.json');
  const warns = [];
  t.mock.method(console, 'warn', (...a) => warns.push(a.join(' ')));
  for (const text of ['{"ariPassword":"SECRETO-123",', '"SECRETO-123"', '{"ariPassword":"SECRETO-123","sipPort":"SECRETO-123"}']) {
    fs.writeFileSync(file, text);
    assert.equal(settings.importInstallerSettings(), false);
    assert.equal(fs.existsSync(file), false);
  }
  assert.equal(warns.length, 3);
  assert.equal(warns.join(' ').includes('SECRETO'), false);
  assert.equal(settings.getSettings().ariPassword, 'otra-mas');
});

test('audios: la ruta de fábrica pasa a la nueva (copiando sin borrar) y las personalizadas no se tocan', (t) => {
  assert.equal(settings.asteriskViewOf('C:\\ProgramData\\OmniControl\\sip-sounds', 'win32'), '/mnt/c/ProgramData/OmniControl/sip-sounds');
  assert.equal(settings.asteriskViewOf('/var/lib/x', 'linux'), '/var/lib/x');
  const oldLocal = path.join(WORK, 'sip-sounds');
  const target = path.join(WORK, 'audios-nuevos');
  const factory = process.platform === 'win32' ? '/mnt/c/ProgramData/OmniControl/sip-sounds' : oldLocal;
  fs.mkdirSync(oldLocal, { recursive: true });
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(oldLocal, '1.wav'), 'uno');
  fs.writeFileSync(path.join(oldLocal, '2.wav'), 'dos');
  fs.writeFileSync(path.join(target, '2.wav'), 'ya estaba');
  const flag = () => db.prepare(`DELETE FROM meta WHERE key = 'sip_sounds_default_v2'`).run();
  t.after(() => delete process.env.OMNICONTROL_SIP_SOUNDS);
  settings.saveSettings({ soundsDirLocal: oldLocal, soundsDirAsterisk: factory });
  settings.migrateSoundsDir(); // sin la variable no hace nada
  assert.equal(settings.getSettings().soundsDirLocal, oldLocal);
  process.env.OMNICONTROL_SIP_SOUNDS = target;
  settings.migrateSoundsDir();
  assert.equal(settings.getSettings().soundsDirLocal, target);
  assert.equal(settings.getSettings().soundsDirAsterisk, settings.asteriskViewOf(target));
  assert.equal(fs.readFileSync(path.join(target, '1.wav'), 'utf8'), 'uno');
  assert.equal(fs.readFileSync(path.join(target, '2.wav'), 'utf8'), 'ya estaba');
  assert.equal(fs.existsSync(path.join(oldLocal, '1.wav')), true);

  flag();
  settings.saveSettings({ soundsDirLocal: path.join(WORK, 'propia'), soundsDirAsterisk: '/srv/propia' });
  settings.migrateSoundsDir();
  assert.deepEqual([settings.getSettings().soundsDirLocal, settings.getSettings().soundsDirAsterisk], [path.join(WORK, 'propia'), '/srv/propia']);
  flag();
  settings.saveSettings({ soundsDirLocal: oldLocal, soundsDirAsterisk: '/srv/propia' });
  settings.migrateSoundsDir();
  assert.equal(settings.getSettings().soundsDirLocal, oldLocal);

  // Tras restaurar un respaldo, los audios pasan a la carpeta configurada (pisando los que haya).
  settings.saveSettings({ soundsDirLocal: target });
  fs.writeFileSync(path.join(WORK, 'audios-restaurados'), '');
  settings.applyRestoredSounds();
  assert.equal(fs.readFileSync(path.join(target, '2.wav'), 'utf8'), 'dos');
  assert.equal(fs.existsSync(path.join(WORK, 'audios-restaurados')), false);
});

test('la restauración deja la marca de audios restaurados', async () => {
  const src = path.join(WORK, 'copia');
  const dst = path.join(WORK, 'destino');
  fs.mkdirSync(src);
  const { writeBackup, newKdf, deriveMasterKey } = await import('../src/services/backup/format.js');
  const { default: Database } = await import('better-sqlite3');
  const dbCopy = path.join(src, 'omnicontrol.db');
  const d = new Database(dbCopy);
  d.exec('CREATE TABLE users(id INTEGER)');
  d.close();
  for (const [n, c] of [['.secret', 's'], ['1.wav', 'uno']]) fs.writeFileSync(path.join(src, n), c);
  const entries = [['omnicontrol.db', dbCopy], ['.secret', path.join(src, '.secret')], ['sip-sounds/1.wav', path.join(src, '1.wav')]]
    .map(([name, file]) => ({ name, file, size: fs.statSync(file).size }));
  const kdf = newKdf();
  const file = path.join(src, 'r.ogbak');
  await writeBackup(file, { entries, masterKey: await deriveMasterKey('clave-de-prueba-1', kdf), kdf, meta: { createdAt: now() } });
  await restore({ file, dataDir: dst, password: 'clave-de-prueba-1' });
  assert.equal(fs.readFileSync(path.join(dst, 'sip-sounds', '1.wav'), 'utf8'), 'uno');
  assert.equal(fs.existsSync(path.join(dst, 'audios-restaurados')), true);
});

test('errores de ARI: clave que no coincide y conexión rechazada', async () => {
  const fake = http.createServer((req, res) => res.writeHead(401).end('{"message":"Authentication required"}'));
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${fake.address().port}`;
  const client = new AriClient(() => ({ ariUrl: url, ariUser: 'u', ariPassword: 'p' }));
  await assert.rejects(client.request('GET', '/asterisk/info'), { message: MSG_BAD_PASSWORD, status: 401 });
  await new Promise((r) => fake.close(r));
  await assert.rejects(client.request('GET', '/asterisk/info'), { message: MSG_REFUSED });
});
