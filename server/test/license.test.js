// Licencias 1.26.0: formato y firma del .lic, .req, mismo equipo, estados, gracia, reloj, módulos y rutas.
// La clave se genera aquí y se inyecta con setLicenseKeysForTests; la huella es simulada. Base temporal.
import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-license-'));
process.env.DB_FILE = path.join(WORK, 'license-test.db');
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex');
const at = (v) => (process.env.OMNI_LICENSE_NOW = v instanceof Date ? v.toISOString() : v);
at('2026-12-01T12:00:00Z');

const { db, migrate, now } = await import('../src/db.js');
migrate();
const { default: express } = await import('express');
const { buildUser, loadUser } = await import('../src/middleware.js');
const { bus } = await import('../src/bus.js');
const files = await import('../src/licenseFile.js');
const license = await import('../src/license.js');
const modules = await import('../src/services/modules.js');
const { readMachine, normalizeValue, normalizeMacs } = await import('../src/services/machineId.js');
const { default: licenseRouter } = await import('../src/routes/license.js');
const { default: modulesRouter, moduleGuard } = await import('../src/routes/modules.js');

// ---------- clave, huella y archivos de prueba ----------
function newKey(name) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' });
  const keyId = crypto.createHash('sha256').update(Buffer.concat([Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')])).digest('hex').slice(0, 16);
  return { keyId, x, y, name, privateKey };
}
const KEY = newKey('Clave de prueba');
const OTHER = newKey('Otra');
files.setLicenseKeysForTests([{ keyId: KEY.keyId, x: KEY.x, y: KEY.y, name: KEY.name }]);

const PC = {
  boardUuid: 'AAAAAAAA-1111-2222-3333-BBBBBBBBBBBB', boardSerial: 'PLACA-1', biosSerial: 'BIOS-1',
  diskSerial: 'DISCO-1', cpuId: 'CPU-1', osId: 'SO-1', macs: ['001122334455'],
};
const OTRA_PC = { ...PC, boardUuid: 'CCCCCCCC-1111-2222-3333-DDDDDDDDDDDD', boardSerial: 'PLACA-2' };
let reading = PC;
let errors = [];
license.setMachineReaderForTests(async () => {
  if (!reading) throw new Error('no responde');
  return { machine: { name: 'SRV 01/x', manufacturer: 'M', model: 'X', os: 'SO', platform: 'win32', cpu: 'C', memoryGb: 16 }, fingerprint: { ...reading }, errors };
});
const useMachine = (f, e = []) => {
  reading = f;
  errors = e;
  license.setMachineReaderForTests(async () => {
    if (!reading) throw new Error('no responde');
    return { machine: { name: 'SRV 01/x', manufacturer: 'M', model: 'X', os: 'SO', platform: 'win32', cpu: 'C', memoryGb: 16 }, fingerprint: { ...reading }, errors };
  });
};

function makeLic(over = {}, { key = KEY, keyId = key.keyId } = {}) {
  const data = Buffer.from(JSON.stringify({
    number: 'OG-2026-0001', client: 'ACME', issuedAt: '2026-12-02T10:00:00.000Z', expiresOn: '2027-12-24',
    modules: ['alarms', 'reports'], requestId: 'REQ-3F9A1C27', machine: { name: 'SRV', manufacturer: 'M', model: 'X', platform: 'win32' },
    fingerprint: PC, futuro: 1, ...over,
  }), 'utf8');
  const signature = crypto.sign('sha256', Buffer.concat([Buffer.from('OmniGuard-LIC-v1\n'), data]), { key: key.privateKey, dsaEncoding: 'ieee-p1363' });
  return Buffer.from(JSON.stringify({ format: 'omniguard-lic', version: 1, keyId, data: data.toString('base64'), signature: signature.toString('base64') }));
}

// ---------- servidor de prueba ----------
const ADMIN_ID = db.prepare(`SELECT id FROM users WHERE username = 'admin'`).get().id;
let server;
let base;
before(async () => {
  license.ensureLicense();
  const app = express();
  app.use(express.json({ limit: '128kb' }));
  app.use((req, res, next) => {
    req.user = buildUser(loadUser(Number(req.headers['x-test-user'] ?? ADMIN_ID)));
    next();
  });
  app.use('/api', license.licenseGuard);
  app.use('/api', moduleGuard);
  app.use('/api/license', licenseRouter);
  app.use('/api/modules', modulesRouter);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  db.close();
  fs.rmSync(WORK, { recursive: true, force: true });
});
beforeEach(() => {
  at('2027-01-10T12:00:00Z');
  useMachine(PC);
  db.prepare(`DELETE FROM meta WHERE key IN ('license_clock', 'license_last_issued', 'license_read_failures', 'modules')`).run();
  modules.invalidateModules();
  license.clearLicense();
});

const api = async (method, url, body, headers = {}) => {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const upload = (buf, url = '/api/license') => api('POST', url, { fileName: 'cliente.lic', fileBase64: buf.toString('base64') });
const install = async (over) => {
  const r = await upload(makeLic(over));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
};
const audits = (action) => db.prepare('SELECT detail FROM audit_log WHERE action = ? ORDER BY id').all(action).map((r) => r.detail ?? '');

// ---------- formato ----------
test('.lic: válido, alterado, de otra clave, dañado u hostil (nunca lanza)', () => {
  const ok = files.parseLicense(makeLic());
  assert.equal(ok.ok, true);
  assert.equal(ok.data.number, 'OG-2026-0001');
  assert.equal(files.parseLicense(Buffer.concat([Buffer.from('\uFEFF'), makeLic()])).ok, true);

  const altered = JSON.parse(makeLic());
  altered.data = Buffer.from(Buffer.from(altered.data, 'base64').toString().replace('2027-12-24', '2099-12-24')).toString('base64');
  assert.equal(files.parseLicense(Buffer.from(JSON.stringify(altered))).code, 'BAD_SIGNATURE');
  assert.equal(files.parseLicense(makeLic({}, { key: OTHER })).code, 'UNKNOWN_KEY');
  assert.equal(files.parseLicense(makeLic({}, { key: OTHER, keyId: KEY.keyId })).code, 'BAD_SIGNATURE');

  const good = JSON.parse(makeLic());
  const hostile = [
    '', 'no es json', 'null', '[]', '42', '{}', '{"format":"omniguard-lic"}',
    JSON.stringify({ ...good, version: 2 }), JSON.stringify({ ...good, keyId: 'ZZ' }), JSON.stringify({ ...good, keyId: 5 }),
    JSON.stringify({ ...good, data: 5 }), JSON.stringify({ ...good, data: '%%%%' }), JSON.stringify({ ...good, signature: 'AAAA' }),
    JSON.stringify({ ...good, data: { length: 4 } }), '['.repeat(60000), 'x'.repeat(70000),
  ].map((s) => Buffer.from(s));
  hostile.push(Buffer.from([0xff, 0xfe, 0x00, 0x01]), crypto.randomBytes(2000));
  for (const b of hostile) assert.equal(files.parseLicense(b).code, 'INVALID_FORMAT', b.subarray(0, 40).toString());
  // Firmado correctamente pero con contenido inválido.
  for (const over of [{ number: 5 }, { expiresOn: '2027-02-30' }, { expiresOn: undefined }, { modules: 'alarms' }, { modules: [1] }, { fingerprint: null }, { fingerprint: { macs: 'x' } }, { issuedAt: 'ayer' }, { client: 'x'.repeat(201) }])
    assert.equal(files.parseLicense(makeLic(over)).code, 'INVALID_FORMAT', JSON.stringify(over));
});

test('mismo equipo: placa y además disco, sistema o MAC; null no coincide con null', () => {
  const same = (change, lic = PC) => files.sameMachine(lic, { ...PC, ...change });
  assert.equal(same({}), true);
  assert.equal(same({ diskSerial: 'NUEVO' }), true);
  assert.equal(same({ osId: 'NUEVO' }), true);
  assert.equal(same({ macs: ['AABBCCDDEEFF'] }), true);
  assert.equal(same({ diskSerial: 'N', osId: 'N', macs: [] }), false);
  assert.equal(same({ boardUuid: 'OTRA' }), true); // sigue la serie de la placa
  assert.equal(same({ boardSerial: 'OTRA' }), true);
  assert.equal(same({ boardUuid: 'OTRA', boardSerial: 'OTRA' }), false);
  assert.equal(same({ boardUuid: null, boardSerial: null }), false);
  const sinPlaca = { ...PC, boardUuid: null, boardSerial: null };
  assert.equal(files.sameMachine(sinPlaca, sinPlaca), true);
  assert.equal(files.sameMachine(sinPlaca, { ...sinPlaca, osId: 'N' }), false);
  assert.equal(files.sameMachine(sinPlaca, { ...sinPlaca, diskSerial: 'N' }), false);
  const nada = { ...sinPlaca, diskSerial: null, osId: null, macs: [] };
  assert.equal(files.sameMachine(nada, nada), false);
  assert.equal(files.usableFingerprint(nada), false);
  assert.equal(files.usableFingerprint({ ...nada, boardUuid: 'X1' }), false);
  assert.equal(files.usableFingerprint(sinPlaca), true);
  assert.equal(files.usableFingerprint(PC), true);
});

test('huella: valores de relleno fuera y normalización (lector de Windows y de Linux)', async () => {
  for (const v of ['To be filled by O.E.M.', 'Default string', 'None', 'N/A', 'System Serial Number', 'Not Specified', '00000000', 'FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF', '0123456789', '03000200-0400-0500-0006-000700080009', '   ', '', null, undefined, 5])
    assert.equal(normalizeValue(v), null, String(v));
  assert.equal(normalizeValue('  ab12-cd  '), 'AB12-CD');
  assert.deepEqual(normalizeMacs(['aa:bb:cc:dd:ee:ff', '00-11-22-33-44-55', 'AABBCCDDEEFF', '00:00:00:00:00:00', 'corta', null]), ['001122334455', 'AABBCCDDEEFF']);

  const win = await readMachine({
    platform: 'win32',
    run: async () => JSON.stringify({ errors: ['cpuId'], boardUuid: 'abc-1', boardSerial: 'Default string', osId: ' g-1 ', diskSerial: ' d1 ', macs: ['aa:bb:cc:dd:ee:ff'], name: 'PC', memory: 17179869184 }),
  });
  assert.deepEqual(win.fingerprint, { boardUuid: 'ABC-1', boardSerial: null, biosSerial: null, diskSerial: 'D1', cpuId: null, osId: 'G-1', macs: ['AABBCCDDEEFF'] });
  assert.equal(win.machine.memoryGb, 16);
  assert.deepEqual(win.errors, ['cpuId']);
  await assert.rejects(readMachine({ platform: 'win32', run: async () => { throw new Error('se agotó el tiempo'); } }));

  const tree = { '/etc/machine-id': 'abc123\n', '/proc/device-tree/serial-number': '10000000deadbeef\0', '/sys/class/net/eth0/address': 'b8:27:eb:00:00:01\n', '/sys/class/net/lo/address': '00:00:00:00:00:00\n' };
  const linux = await readMachine({
    platform: 'linux',
    files: {
      readFileSync: (p) => {
        if (p in tree) return tree[p];
        throw Object.assign(new Error('no'), { code: 'ENOENT' });
      },
      readdirSync: () => ['eth0', 'lo'],
      existsSync: (p) => p === '/sys/class/net/eth0/device',
      realpathSync: (p) => p,
    },
  });
  assert.equal(linux.fingerprint.boardSerial, '10000000DEADBEEF');
  assert.equal(linux.fingerprint.osId, 'ABC123');
  assert.deepEqual(linux.fingerprint.macs, ['B827EB000001']);
  assert.deepEqual(linux.errors, []);
});

// ---------- .req ----------
test('solicitud .req: cabecera, suma, contenido y nombre; 409 si la huella no alcanza', async () => {
  const r = await api('POST', '/api/license/request', { client: 'ACME', note: 'casa central' });
  assert.equal(r.status, 200);
  assert.match(r.body.fileName, /^OmniGuard-SRV-01-x-\d{8}\.req$/);
  const text = r.body.content.replace(/\n+$/, '');
  assert.equal(text.includes('\r'), false);
  const [header] = text.split('\n');
  assert.equal(header, 'OMNIGUARD-REQ 1');
  const json = text.slice(text.indexOf('\n') + 1, text.lastIndexOf('\n'));
  assert.equal(text.slice(text.lastIndexOf('\n') + 1), `SHA256 ${crypto.createHash('sha256').update(json, 'utf8').digest('hex')}`);
  const d = JSON.parse(json);
  assert.match(d.id, /^REQ-[0-9A-F]{8}$/);
  assert.deepEqual([d.product, d.client, d.note], ['OmniGuard', 'ACME', 'casa central']);
  assert.deepEqual(d.fingerprint, PC);
  assert.deepEqual(d.modules.map((m) => m.key), modules.OPTIONAL_KEYS);
  assert.equal(d.modules[1].requires, 'alarms');
  assert.equal(audits('license_request_created').join(' ').includes('PLACA-1'), false);
  assert.equal((await api('POST', '/api/license/request', { client: 'x'.repeat(121) })).status, 400);
  useMachine({ ...PC, boardUuid: null, boardSerial: null, diskSerial: null });
  assert.equal((await api('POST', '/api/license/request', {})).status, 409);
  useMachine(null);
  assert.equal((await api('POST', '/api/license/request', {})).status, 409);
});

// ---------- rutas ----------
test('solo el Administrador; la vista previa no guarda', async () => {
  const roleId = db.prepare(`SELECT id FROM roles WHERE name = 'Operador'`).get().id;
  const uid = Number(db.prepare(`INSERT INTO users(username, password_hash, role_id, must_change_password, active, created_at) VALUES ('ope', NULL, ?, 0, 1, ?)`).run(roleId, now()).lastInsertRowid);
  db.prepare('INSERT INTO user_roles(user_id, role_id) VALUES (?,?)').run(uid, roleId);
  const h = { 'x-test-user': String(uid) };
  for (const [m, u] of [['GET', '/api/license'], ['POST', '/api/license'], ['POST', '/api/license/preview'], ['POST', '/api/license/request'], ['DELETE', '/api/license']])
    assert.equal((await api(m, u, m === 'POST' ? {} : undefined, h)).status, 403, `${m} ${u}`);
  assert.equal((await api('GET', '/api/license/status', null, h)).status, 200);

  const p = await upload(makeLic(), '/api/license/preview');
  assert.equal(p.status, 200);
  assert.equal(p.body.valid, true);
  assert.equal(p.body.license.client, 'ACME');
  assert.deepEqual(p.body.disables, []); // bloqueado: no hay nada activo que desactivar
  assert.equal(license.getLicenseStatus().type, 'none');
  assert.equal(fs.existsSync(license.licenseFilePath()), false);
  assert.deepEqual(modules.enabledModules(), []);
});

test('carga: válida; lo rechazado conserva la anterior', async () => {
  const s = await install();
  const less = await upload(makeLic({ modules: ['alarms'] }), '/api/license/preview'); // con una cargada, avisa lo que se apaga
  assert.deepEqual(less.body.disables.map((m) => m.key), ['reports']);
  assert.deepEqual([s.type, s.state, s.number, s.client, s.expiresOn, s.readOnly, s.mismatch], ['full', 'active', 'OG-2026-0001', 'ACME', '2027-12-24', false, false]);
  assert.equal('key' in s, false);
  const cases = [
    [Buffer.from('basura'), 'INVALID_FORMAT'],
    [makeLic({ number: 'X' }, { key: OTHER }), 'UNKNOWN_KEY'],
    [makeLic({ number: 'X' }, { key: OTHER, keyId: KEY.keyId }), 'BAD_SIGNATURE'],
    [makeLic({ number: 'X', fingerprint: OTRA_PC }), 'OTHER_MACHINE'],
    [makeLic({ number: 'X', expiresOn: '2027-01-01' }), 'EXPIRED'],
  ];
  for (const [buf, code] of cases) {
    const r = await upload(buf);
    assert.deepEqual([r.status, r.body.error], [422, code]);
    assert.ok(r.body.message.length > 10);
    const p = await upload(buf, '/api/license/preview');
    assert.deepEqual([p.status, p.body.valid, p.body.code], [200, false, code]);
  }
  assert.equal(license.getLicenseStatus().number, 'OG-2026-0001');
  assert.equal(audits('license_rejected').length >= cases.length, true);
  assert.equal(audits('license_uploaded').join(' ').includes('PLACA-1'), false);
  const del = await api('DELETE', '/api/license');
  assert.deepEqual([del.status, del.body.type, del.body.locked, del.body.state], [200, 'none', true, 'none']);
  assert.equal(license.isLocked(), true);
  assert.equal((await api('DELETE', '/api/license')).status, 404);
});

// ---------- vencimiento ----------
test('último día inclusive (hora local), por vencer y vencida en solo lectura', async () => {
  await install({ expiresOn: '2027-02-01' });
  at(new Date(2027, 0, 1, 12));
  assert.equal(license.getLicenseStatus().state, 'active');
  at(new Date(2027, 0, 18, 12));
  assert.deepEqual([license.getLicenseStatus().state, license.getLicenseStatus().daysLeft], ['expiring', 15]);
  at(new Date(2027, 1, 1, 23, 59, 30));
  assert.deepEqual([license.getLicenseStatus().state, license.getLicenseStatus().readOnly], ['expiring', false]);
  at(new Date(2027, 1, 2, 0, 0, 30));
  const s = license.getLicenseStatus();
  assert.deepEqual([s.state, s.readOnly, s.type, s.locked], ['expired', true, 'full', false]);
  assert.deepEqual(modules.enabledModules(), ['alarms', 'reports']); // conserva sus módulos
  assert.equal((await api('PUT', '/api/modules', { modules: [] })).body.error, 'LICENSE_EXPIRED');

  license.clearLicense();
  await install({ issuedAt: '2027-02-02T00:00:00.000Z', expiresOn: null });
  at(new Date(2027, 2, 20));
  const t = license.getLicenseStatus();
  assert.deepEqual([t.state, t.daysLeft, t.expiresAt, t.expiresOn, t.readOnly], ['active', null, null, null, false]);
});

// ---------- módulos ----------
test('módulos: rigen los licenciados, la elección se conserva y las dependencias cuentan', async () => {
  const events = [];
  const onChange = (e) => events.push(e);
  bus.on('modules:changed', onChange);
  await install({ number: 'OG-0', modules: modules.OPTIONAL_KEYS });
  modules.setModules(['alarms', 'automations', 'access', 'reports', 'telephony']);
  events.length = 0;
  await install({ modules: ['automations', 'access', 'inventado'] });
  assert.deepEqual(modules.enabledModules(), ['access']); // automatizaciones requiere alarmas, no licenciado
  assert.deepEqual(events.at(-1).disabled, ['alarms', 'automations', 'reports', 'telephony']);
  assert.equal(fs.readFileSync(path.join(WORK, 'modulos-activos.txt'), 'utf8'), 'alarms,automations,access,reports,telephony');
  const list = Object.fromEntries(modules.listModules().map((m) => [m.key, m]));
  assert.deepEqual([list.alarms.licensed, list.alarms.enabled, list.automations.licensed, list.automations.enabled, list.video.licensed], [false, false, true, false, true]);
  assert.equal((await api('GET', '/api/reports')).body.error, 'MODULE_DISABLED');

  const no = await api('PUT', '/api/modules', { modules: ['access', 'reports'] });
  assert.deepEqual([no.status, no.body.error], [403, 'MODULE_NOT_LICENSED']);
  assert.equal((await api('PUT', '/api/modules', { modules: [] })).status, 200);
  assert.deepEqual(modules.chosenModules(), ['alarms', 'automations', 'reports', 'telephony']); // sin acceso, lo demás intacto
  assert.equal((await api('PUT', '/api/modules', { modules: ['access'] })).status, 200);

  events.length = 0;
  license.clearLicense(); // bloqueado: ningún opcional, la elección sigue guardada
  assert.deepEqual(modules.enabledModules(), []);
  assert.deepEqual(events.at(-1).disabled, ['access']);
  assert.deepEqual(modules.chosenModules(), ['alarms', 'automations', 'access', 'reports', 'telephony']);

  // Con el requisito licenciado, quitarlo se lleva también al dependiente.
  await install({ number: 'OG-2', issuedAt: '2026-12-03T00:00:00.000Z', modules: ['alarms'] });
  assert.equal((await api('PUT', '/api/modules', { modules: [] })).status, 200);
  assert.deepEqual(modules.chosenModules(), ['access', 'reports', 'telephony']);
  bus.off('modules:changed', onChange);
});

// ---------- equipo distinto ----------
test('equipo distinto: 15 días de gracia, después solo lectura, y se limpia si vuelve a coincidir', async () => {
  await install({ expiresOn: null });
  const seen = audits('license_machine_mismatch').length;
  useMachine(OTRA_PC); // p. ej. un respaldo restaurado en otra PC
  license.initLicense();
  assert.equal(license.getLicenseStatus().mismatch, false); // hasta leer rige la última validación
  await license.refreshLicense();
  let s = license.getLicenseStatus();
  assert.deepEqual([s.mismatch, s.graceDaysLeft, s.readOnly, s.type], [true, 15, false, 'full']);
  at('2027-01-20T12:00:00Z');
  await license.refreshLicense();
  assert.equal(license.getLicenseStatus().graceDaysLeft, 5); // no se reinicia
  at('2027-01-25T12:00:01Z');
  s = license.getLicenseStatus();
  assert.deepEqual([s.graceDaysLeft, s.readOnly, license.getPublicStatus().mismatch], [0, true, true]);
  assert.deepEqual(modules.enabledModules(), ['alarms', 'reports']);
  assert.equal(audits('license_machine_mismatch').length, seen + 1);
  assert.equal(audits('license_machine_mismatch').join(' ').includes('PLACA'), false);
  useMachine(PC);
  await license.refreshLicense();
  s = license.getLicenseStatus();
  assert.deepEqual([s.mismatch, s.graceDaysLeft, s.readOnly], [false, null, false]);
});

test('lectura fallida: solo a la tercera seguida cuenta como equipo distinto', async () => {
  await install();
  useMachine(null);
  await license.checkMachine();
  await license.checkMachine();
  assert.equal(license.getLicenseStatus().mismatch, false);
  useMachine({ ...PC, boardUuid: null, boardSerial: null }, ['boardUuid', 'boardSerial']); // lectura parcial
  await license.checkMachine();
  assert.equal(license.getLicenseStatus().mismatch, true);
  useMachine(PC);
  await license.checkMachine();
  assert.equal(license.getLicenseStatus().mismatch, false);
  useMachine(null);
  await license.checkMachine();
  assert.equal(license.getLicenseStatus().mismatch, false);
  const r = await upload(makeLic({ number: 'OG-9' }));
  assert.deepEqual([r.status, r.body.error], [409, 'MACHINE_UNREADABLE']);
});

// ---------- reloj ----------
test('reloj atrasado no alarga la vigencia; un salto adelantado no bloquea para siempre', async () => {
  await install({ expiresOn: '2027-02-01' });
  at('2027-02-10T12:00:00Z');
  assert.equal(license.getLicenseStatus().state, 'expired');
  at('2027-01-05T12:00:00Z');
  assert.equal(license.getLicenseStatus().state, 'expired');
  at('2027-02-09T18:00:00Z'); // dentro de las 24 h de tolerancia
  assert.equal(license.effectiveNow().toISOString(), '2027-02-09T18:00:00.000Z');

  at('2030-01-01T00:00:00Z'); // error de reloj: rige, pero no se registra
  assert.equal(license.effectiveNow().getUTCFullYear(), 2030);
  at('2027-02-11T00:00:00Z');
  assert.equal(license.effectiveNow().getUTCFullYear(), 2027);
  at('2030-01-01T00:00:00Z');
  license.effectiveNow();
  at('2030-01-02T00:00:01Z'); // mantenido 24 h: se registra
  license.effectiveNow();
  at('2027-02-11T00:00:00Z');
  assert.equal(license.effectiveNow().getUTCFullYear(), 2030);

  // Volver a cargar la misma licencia no reinicia el registro; una emitida después, sí.
  const again = await upload(makeLic({ expiresOn: '2027-12-31' }));
  assert.equal(again.body.error, 'EXPIRED');
  const fresh = await upload(makeLic({ number: 'OG-2', issuedAt: '2027-02-10T00:00:00.000Z', expiresOn: '2027-12-31' }));
  assert.equal(fresh.status, 201);
  assert.equal(license.effectiveNow().getUTCFullYear(), 2027);
  assert.equal(license.getLicenseStatus().state, 'active');
});

// ---------- arranque ----------
test('al arrancar se revalida el archivo: el antiguo «formato pendiente» queda bloqueado y se informa', async () => {
  await install();
  license.initLicense();
  assert.equal(license.getLicenseStatus().type, 'full');
  assert.deepEqual(modules.enabledModules(), ['alarms', 'reports']);

  const old = Buffer.from('licencia antigua');
  fs.writeFileSync(license.licenseFilePath(), old);
  db.prepare(`UPDATE license SET file_sha256 = ?, file_name = 'vieja.lic', validation_valid = NULL, validation_reason = 'formato pendiente' WHERE id = 1`)
    .run(crypto.createHash('sha256').update(old).digest('hex'));
  const n = audits('license_rejected').length;
  license.initLicense();
  license.initLicense();
  const s = license.getLicenseStatus();
  assert.deepEqual([s.type, s.locked, s.readOnly, s.validation.valid, s.file.name], ['none', true, false, false, 'vieja.lic']);
  assert.deepEqual(modules.enabledModules(), []);
  assert.equal(audits('license_rejected').length, n + 1);
});

test('archivo tomado por otro programa: no corta la operación y, al arrancar, se reintenta enseguida', async () => {
  await install();
  const file = license.licenseFilePath();
  const good = fs.readFileSync(file);
  const take = () => (fs.rmSync(file, { recursive: true, force: true }), fs.mkdirSync(file)); // existe, pero no se puede leer
  const release = () => (fs.rmSync(file, { recursive: true, force: true }), fs.writeFileSync(file, good));

  take();
  await license.refreshLicense();
  assert.deepEqual([license.isLocked(), modules.enabledModules()], [false, ['alarms', 'reports']]);

  const n = audits('license_rejected').length;
  license.initLicense(); // reinicio del servicio: no hay nada verificado en memoria
  assert.equal(license.isLocked(), true);
  assert.equal(audits('license_rejected').length, n);
  const stop = license.startLicenseMonitor({ intervalMs: 60_000, retryMs: 20 });
  release();
  for (let i = 0; i < 100 && license.isLocked(); i++) await new Promise((r) => setTimeout(r, 20));
  stop();
  assert.deepEqual([license.isLocked(), modules.enabledModules()], [false, ['alarms', 'reports']]);

  fs.rmSync(file); // borrado: ya no hay licencia
  await license.refreshLicense();
  assert.equal(license.isLocked(), true);
  release();
  fs.writeFileSync(file, 'alterado');
  await license.refreshLicense();
  assert.equal(license.isLocked(), true);
});

test('OMNI_LICENSE_NOW solo actúa bajo node --test', () => {
  at('2099-01-01T00:00:00Z');
  assert.equal(license.licenseNow().getUTCFullYear(), 2099);
  const ctx = process.env.NODE_TEST_CONTEXT;
  assert.notEqual(ctx, undefined);
  delete process.env.NODE_TEST_CONTEXT;
  try {
    assert.notEqual(license.licenseNow().getUTCFullYear(), 2099);
  } finally {
    process.env.NODE_TEST_CONTEXT = ctx;
  }
});

test('sin claves publicadas ninguna licencia vale (license-keys.json)', (t) => {
  t.after(() => files.setLicenseKeysForTests([{ keyId: KEY.keyId, x: KEY.x, y: KEY.y, name: KEY.name }]));
  files.setLicenseKeysForTests(null);
  if (files.getLicenseKeys().length === 0) assert.equal(files.parseLicense(makeLic()).code, 'UNKNOWN_KEY');
  assert.equal(files.getLicenseKeys().some((k) => /prueba|test/i.test(k.name)), false);
});
