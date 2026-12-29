// Prueba de integración: servidor temporal (puertos y base de datos propios, nunca el servicio real) +
// retransmisión PC/SC por Socket.IO (cliente simulado) + retransmisión MQTT con un access-sim real.
// Variables: OMNI_TEST_DIR (carpeta temporal; se crea si no existe). Las contraseñas se generan y no se imprimen.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runDv } from '../src/services/run.js';
import { ADMIN_INITIAL_PASSWORD } from './initial-code.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(here, '..');
const SIM = path.resolve(here, '../../tools/access-sim');
const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-api-'));
fs.mkdirSync(WORK, { recursive: true });

const freePort = () => new Promise((res) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => res(p));
  });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 15000, step = 150) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timeout esperando condición');
    await sleep(step);
  }
}

let ports;
let base;
let token;
let procs = [];
const adminPw = `Aa1-${crypto.randomBytes(9).toString('base64url')}`;
const backupPw = `Bk2-${crypto.randomBytes(9).toString('base64url')}`;
const mqttPw = crypto.randomBytes(12).toString('base64url');

async function http(method, url, body, { raw = false, tok = token } = {}) {
  const r = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* sin cuerpo */
  }
  return raw ? { status: r.status, data, text } : Object.assign({ status: r.status }, { data, text });
}
const ok = async (method, url, body) => {
  const r = await http(method, url, body);
  assert.ok(r.status < 300, `${method} ${url} -> ${r.status} ${r.text}`);
  return r.data;
};

before(async () => {
  ports = { http: await freePort(), mqtt: await freePort(), ws: await freePort(), sim: await freePort() };
  base = `http://127.0.0.1:${ports.http}`;
  const db = path.join(WORK, 'api-test.db');
  for (const f of [db, `${db}-wal`, `${db}-shm`]) fs.rmSync(f, { force: true });
  const p = spawn(process.execPath, ['test/_servidor-con-licencia.mjs'], {
    cwd: SERVER,
    env: {
      ...process.env, PORT: String(ports.http), MQTT_PORT: String(ports.mqtt), MQTT_WS_PORT: String(ports.ws), DB_FILE: db,
      SESSION_SECRET: crypto.randomBytes(24).toString('hex'), TRUST_PROXY: 'false', MEDIAMTX_API: 'http://127.0.0.1:1', HEALTH_TIMEOUT_SEC: '60',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  procs.push(p);
  let log = '';
  p.stdout.on('data', (d) => (log += d));
  p.stderr.on('data', (d) => (log += d));
  await waitFor(async () => (await fetch(`${base}/api/auth/me`)).status === 401, 20000).catch((e) => {
    throw new Error(`${e.message}\n${log}`);
  });
  // Administrador inicial: sin contraseña y con cambio obligatorio.
  const initialCode = ADMIN_INITIAL_PASSWORD;
  const l = await (await fetch(`${base}/api/auth/desktop/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: initialCode }) })).json();
  token = l.token;
  assert.ok(token);
  const cp = await http('POST', '/api/auth/change-password', { currentPassword: initialCode, newPassword: adminPw });
  assert.equal(cp.status, 200);
});

after(async () => {
  for (const p of procs) {
    try {
      p.kill();
    } catch {
      /* ya terminó */
    }
  }
  await sleep(300);
});

/** RUN válido (con DV correcto) para la persona número i. */
const runOf = (i) => `${10000000 + i}-${runDv(10000000 + i)}`;
const hasKeyMaterial = (text) => /[0-9A-Fa-f]{32}/.test(text);

test('autenticación y permisos del módulo credentials', async () => {
  assert.equal((await http('GET', '/api/credentials', undefined, { tok: null })).status, 401);
  const me = await ok('GET', '/api/auth/me');
  assert.equal(me.user.permissions.credentials, 'write');
  // Un Operador (sin permiso sobre credentials) recibe 403; un Supervisor tampoco lo tiene por defecto.
  const roles = await ok('GET', '/api/roles');
  const opRole = (Array.isArray(roles) ? roles : roles.roles).find((r) => r.name === 'Operador');
  const opPw = `Op1-${crypto.randomBytes(9).toString('base64url')}`;
  await ok('POST', '/api/users', { username: 'opr1', password: opPw, roleIds: [opRole.id] });
  const lg = await (await fetch(`${base}/api/auth/desktop/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'opr1', password: opPw }) })).json();
  assert.equal((await http('POST', '/api/auth/change-password', { currentPassword: opPw, newPassword: `${opPw}z` }, { tok: lg.token })).status, 200);
  assert.equal((await http('GET', '/api/credentials', undefined, { tok: lg.token })).status, 403);
  assert.equal((await http('GET', '/api/credentials/desfire-profiles', undefined, { tok: lg.token })).status, 403);
  assert.equal((await http('POST', '/api/credentials/companies', { name: 'X' }, { tok: lg.token })).status, 403);
  // Lector de tarjetas: sin el permiso card_reader (Operador por defecto) -> 403; sin sesión -> 401
  assert.equal((await http('POST', '/api/card-reader/read', { encoder: { type: 'device', deviceId: 1 } }, { tok: lg.token })).status, 403);
  assert.equal((await http('GET', '/api/card-reader/abc', undefined, { tok: lg.token })).status, 403);
  assert.equal((await http('POST', '/api/card-reader/read', { encoder: {} }, { tok: null })).status, 401);
});
let profileId;
test('perfil DESFire: alta, enmascarado, validaciones y revelar (auditado)', async () => {
  assert.equal((await http('POST', '/api/credentials/desfire-profiles', { name: 'x', app: { aid: '000000' } })).status, 400);
  assert.equal((await http('POST', '/api/credentials/desfire-profiles', { name: 'x', app: { aid: 'FF0001' } })).status, 400);
  const r = await http('POST', '/api/credentials/desfire-profiles', { name: 'Perfil de prueba', siteCode: 7, app: { aid: 'F51234' } });
  assert.equal(r.status, 201, r.text);
  profileId = r.data.id;
  assert.equal(r.data.active, true); // el primero queda activo
  assert.ok(!hasKeyMaterial(r.text), 'la respuesta no debe contener claves');
  assert.equal(r.data.keys.appMaster.configured, true);
  const list = await http('GET', '/api/credentials/desfire-profiles');
  assert.ok(!hasKeyMaterial(list.text));
  // Revelar: contraseña incorrecta -> 403, correcta -> clave
  assert.equal((await http('POST', `/api/credentials/desfire-profiles/${profileId}/reveal`, { slot: 'appMaster', password: 'incorrecta-123' })).status, 403);
  const rv = await http('POST', `/api/credentials/desfire-profiles/${profileId}/reveal`, { slot: 'appMaster', password: adminPw });
  assert.equal(rv.status, 200);
  assert.match(rv.data.hex, /^[0-9A-F]{32}$/);
  const audit = await ok('GET', '/api/audit?limit=50');
  const rows = Array.isArray(audit) ? audit : (audit.items ?? audit.rows ?? []);
  assert.ok(JSON.stringify(rows).includes('desfire_key_revealed'));
  assert.ok(!JSON.stringify(rows).includes(rv.data.hex), 'la auditoría no debe contener la clave');
  // Cambiar la clave sube la revisión; cambiar solo el nombre no.
  const u1 = await ok('PUT', `/api/credentials/desfire-profiles/${profileId}`, { name: 'Perfil de prueba', siteCode: 8 });
  assert.equal(u1.revision, 1);
  const u2 = await ok('PUT', `/api/credentials/desfire-profiles/${profileId}`, { keys: { read: { generate: true } } });
  assert.equal(u2.revision, 2);
  await ok('PUT', `/api/credentials/desfire-profiles/${profileId}`, { siteCode: 7 });
  assert.equal((await http('DELETE', `/api/credentials/desfire-profiles/${profileId}`)).status, 409); // activo
});

test('respaldo cifrado: exportar, contraseña incorrecta, importar', async () => {
  assert.equal((await http('POST', '/api/credentials/desfire-profiles/export', { password: backupPw, currentPassword: 'mala' })).status, 403);
  assert.equal((await http('POST', '/api/credentials/desfire-profiles/export', { password: 'corta', currentPassword: adminPw })).status, 400);
  const ex = await http('POST', '/api/credentials/desfire-profiles/export', { password: backupPw, currentPassword: adminPw });
  assert.equal(ex.status, 200);
  assert.ok(!hasKeyMaterial(JSON.stringify({ ...ex.data, data: '', salt: '', iv: '', tag: '' })));
  assert.equal((await http('POST', '/api/credentials/desfire-profiles/import', { password: `${backupPw}x`, backup: ex.data })).status, 400);
  const im = await http('POST', '/api/credentials/desfire-profiles/import', { password: backupPw, backup: ex.data });
  assert.equal(im.status, 201, im.text);
  assert.equal(im.data.imported.length, 1);
  const list = await ok('GET', '/api/credentials/desfire-profiles');
  assert.equal(list.length, 2);
  assert.equal(list.filter((p) => p.active).length, 1);
  await ok('DELETE', `/api/credentials/desfire-profiles/${im.data.imported[0].id}`);
});

let company;
let dept;
let zone1;
let zone2;
let cred;
test('empresas, departamentos, zonas y credenciales', async () => {
  company = await ok('POST', '/api/credentials/companies', { name: 'ACME' });
  assert.equal((await http('POST', '/api/credentials/companies', { name: 'acme' })).status, 409);
  dept = await ok('POST', '/api/credentials/departments', { companyId: company.id, name: 'Compras' });
  zone1 = await ok('POST', '/api/credentials/zones', { name: 'Planta', number: 1 });
  zone2 = await ok('POST', '/api/credentials/zones', { name: 'Oficinas' });
  assert.equal(zone2.number, 2);
  assert.equal((await http('POST', '/api/credentials/zones', { name: 'x', number: 300 })).status, 400);
  assert.equal((await http('POST', '/api/credentials', { firstName: 'Ana', run: runOf(1), companyId: company.id, departmentId: 9999 })).status, 400);
  assert.equal((await http('POST', '/api/credentials', { firstName: 'Ana', run: runOf(1), validFrom: '2026-05-01', validTo: '2026-04-01' })).status, 400);
  cred = await ok('POST', '/api/credentials', { firstName: 'Ana', lastNames: 'Pérez', run: runOf(1), companyId: company.id, departmentId: dept.id, validFrom: '2026-01-01', validTo: '2099-12-31', zoneIds: [zone1.id] });
  assert.equal(cred.status, 'pending');
  assert.equal(cred.credentialNumber, 1);
  assert.equal(cred.credentialCode, '000001');
  assert.equal(cred.run, runOf(1));
  assert.equal(cred.companyNumber, company.number);
  assert.equal(company.number, 1);
  assert.equal(cred.expired, false);
  const expired = await ok('POST', '/api/credentials', { firstName: 'Beto', run: runOf(2), validTo: '2020-01-01' });
  assert.equal(expired.expired, true);
  assert.equal((await ok('GET', '/api/credentials?status=expired')).length, 1);
  assert.equal((await ok('GET', `/api/credentials?q=p%C3%A9rez`)).length, 1);
  assert.equal((await http('DELETE', `/api/credentials/companies/${company.id}`)).status, 409);
});

async function waitSession(sid) {
  return waitFor(async () => {
    const s = await ok('GET', `/api/credentials/burn/${sid}`);
    return s.status === 'running' ? null : s;
  }, 30000, 200);
}

test('grabar por PC/SC (Socket.IO simulando la app de escritorio): grabar, regrabar, needs_reburn, revocar', async () => {
  const { io } = await import(pathToFileURL(path.resolve(here, '../../client/node_modules/socket.io-client/build/esm/index.js')).href);
  const { VirtualDesfireCard } = await import(pathToFileURL(path.join(SIM, 'src/desfire-card.js')).href);
  const card = new VirtualDesfireCard();
  const sock = io(base, { auth: { token }, transports: ['websocket'] });
  const seen = [];
  sock.on('nfc:op', (m, ack) => {
    seen.push(m.op);
    try {
      if (m.op === 'detect') {
        const a = card.activate();
        ack({ ok: true, uid: a.uid, atqa: a.atqa, sak: a.sak });
      } else if (m.op === 'apdu') ack({ ok: true, resp: card.transmit(Buffer.from(m.apdu, 'hex')).toString('hex').toUpperCase() });
      else ack({ ok: true });
    } catch (e) {
      ack({ ok: false, error: e.message });
    }
  });
  await waitFor(async () => sock.connected);
  const enc = { type: 'pcsc', clientId: sock.id, reader: 'Lector virtual' };
  // Sin socket válido: se rechaza
  assert.equal((await http('POST', `/api/credentials/${cred.id}/burn`, { encoder: { type: 'pcsc', clientId: 'nope', reader: 'x' } })).status, 400);

  const { sid } = await ok('POST', `/api/credentials/${cred.id}/burn`, { encoder: enc });
  const s = await waitSession(sid);
  assert.equal(s.status, 'done', JSON.stringify(s));
  assert.equal(s.result.uid, card.s.uid);
  assert.ok(s.steps.every((x) => x.status === 'ok'));
  assert.ok(!hasKeyMaterial(JSON.stringify(s)));
  let c = await ok('GET', `/api/credentials/${cred.id}`);
  assert.equal(c.status, 'active');
  assert.equal(c.cardUid, card.s.uid);
  assert.equal(c.issueCounter, 1);
  assert.equal(Object.keys(card.s.apps).length, 1);
  assert.ok(seen.includes('detect') && seen.includes('apdu'));

  // El resumen de lo grabado (solo números) viene en el resultado.
  assert.deepEqual(s.result.written, {
    credentialNumber: 1, credentialCode: '000001', run: runOf(1), runFormatted: s.result.written.runFormatted, companyNumber: company.number,
    companyName: 'ACME', zones: [1], expiry: '2099-12-31',
  });
  assert.match(s.result.written.runFormatted, /^\d{2}\.\d{3}\.\d{3}-[0-9K]$/);
  // La tarjeta virtual guarda los datos en formato v2 y sin texto legible (nombres, RUN en claro).
  const stored = Buffer.from(Object.values(card.s.apps)[0].files[1].data, 'hex');
  const { decodeCardData } = await import(pathToFileURL(path.join(SERVER, 'src/services/desfire/layout.js')).href);
  const dec = decodeCardData(stored);
  assert.equal(dec.version, 2);
  assert.equal(dec.run, runOf(1));
  assert.equal(dec.companyNumber, company.number);
  assert.equal(dec.expiryDate, '2099-12-31');
  assert.ok(!stored.toString('latin1').includes('Ana'));

  // Cambiar notas o contacto no obliga a regrabar; zonas, empresa, RUN o caducidad sí.
  c = await ok('PUT', `/api/credentials/${cred.id}`, { notes: 'nota', phone: '+56 9 1234 5678' });
  assert.equal(c.status, 'active');
  const co2 = await ok('POST', '/api/credentials/companies', { name: 'Otra SA' });
  assert.equal(co2.number, 2);
  c = await ok('PUT', `/api/credentials/${cred.id}`, { companyId: co2.id, departmentId: null });
  assert.equal(c.status, 'needs_reburn');
  assert.equal(c.companyNumber, 2);
  c = await ok('PUT', `/api/credentials/${cred.id}`, { companyId: company.id, departmentId: dept.id });
  const re0 = await waitSession((await ok('POST', `/api/credentials/${cred.id}/burn`, { encoder: enc })).sid);
  assert.equal(re0.status, 'done', JSON.stringify(re0));
  assert.equal(re0.result.issueCounter, 2);
  c = await ok('PUT', `/api/credentials/${cred.id}`, { validFrom: '2026-02-01' }); // "desde" no viaja en la tarjeta
  assert.equal(c.status, 'active');
  c = await ok('PUT', `/api/credentials/${cred.id}`, { validTo: '2098-12-31' });
  assert.equal(c.status, 'needs_reburn');
  c = await ok('PUT', `/api/credentials/${cred.id}`, { validTo: '2099-12-31', validFrom: '2026-01-01', zoneIds: [zone1.id, zone2.id] });
  assert.equal(c.status, 'needs_reburn');
  const again = await waitSession((await ok('POST', `/api/credentials/${cred.id}/burn`, { encoder: enc })).sid);
  assert.equal(again.status, 'done', JSON.stringify(again));
  c = await ok('GET', `/api/credentials/${cred.id}`);
  assert.equal(c.status, 'active');
  assert.equal(c.issueCounter, 3);
  const burns = await ok('GET', `/api/credentials/${cred.id}/burns`);
  assert.equal(burns.length, 3);

  // Rotación de claves del perfil: el re-grabado usa la revisión anterior de la credencial.
  await ok('PUT', `/api/credentials/desfire-profiles/${profileId}`, { keys: { appMaster: { generate: true }, piccNew: { generate: true } } });
  const rot = await waitSession((await ok('POST', `/api/credentials/${cred.id}/burn`, { encoder: enc })).sid);
  assert.equal(rot.status, 'done', JSON.stringify(rot));
  assert.equal(rot.result.keysChanged, true);

  // Tarjeta de otro sistema: error en el paso de autenticación PICC, con mensaje.
  const other = new VirtualDesfireCard();
  other.s.picc.key = '11'.repeat(16);
  card.s = other.s; // misma "mano", otra tarjeta
  const other2 = await ok('POST', '/api/credentials', { firstName: 'Carla', run: runOf(3) });
  const bad = await waitSession((await ok('POST', `/api/credentials/${other2.id}/burn`, { encoder: enc })).sid);
  assert.equal(bad.status, 'error');
  assert.equal(bad.error.step, 'picc-auth');
  assert.equal((await ok('GET', `/api/credentials/${other2.id}`)).status, 'pending');
  card.s = other.s;
  Object.assign(card, new VirtualDesfireCard()); // restaura una tarjeta en blanco para la revocación
  card.s.apps = {};
  void 0;
  sock.close();
});

test('retransmisión MQTT con access-sim y tarjeta virtual: grabar y revocar con borrado de la tarjeta', async () => {
  // Dispositivo de acceso en el servidor
  const dev = await ok('POST', '/api/devices', { name: 'Lector prueba', category: 'access', mqttUsername: 'simlector', mqttPassword: mqttPw });
  const simData = path.join(WORK, 'sim-data');
  fs.rmSync(simData, { recursive: true, force: true });
  const sim = spawn(process.execPath, ['src/index.js'], {
    cwd: SIM, env: { ...process.env, ACCESS_SIM_PORT: String(ports.sim), ACCESS_SIM_DATA: simData }, stdio: 'ignore',
  });
  procs.push(sim);
  const simUrl = `http://127.0.0.1:${ports.sim}`;
  const simApi = async (method, url, body) => {
    const r = await fetch(simUrl + url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const d = await r.json();
    assert.ok(r.ok, `${url}: ${JSON.stringify(d)}`);
    return d;
  };
  await waitFor(async () => (await fetch(`${simUrl}/api/devices`)).ok, 15000);
  const sd = await simApi('POST', '/api/devices', { name: 'Lector sim', host: '127.0.0.1', port: ports.mqtt, deviceId: String(dev.id), username: 'simlector', password: mqttPw, kind: 'reader', inputs: 2, outputs: 1, healthInterval: 2, autoConnect: false });
  await simApi('POST', `/api/devices/${sd.id}/connect`);
  await waitFor(async () => (await ok('GET', `/api/credentials/encoders`)).find((d) => d.id === dev.id)?.online, 20000);
  const cd = await simApi('POST', '/api/cards', { name: 'Tarjeta 1' });

  const target = await ok('POST', '/api/credentials', { firstName: 'Diego', lastNames: 'Soto', run: runOf(4), zoneIds: [zone2.id] });
  // Sin tarjeta en el lector, la grabación espera; la colocamos después de iniciar.
  const { sid } = await ok('POST', `/api/credentials/${target.id}/burn`, { encoder: { type: 'device', deviceId: dev.id } });
  await sleep(600);
  assert.equal((await ok('GET', `/api/credentials/burn/${sid}`)).status, 'running');
  await simApi('POST', `/api/cards/${cd.id}/place`, { deviceId: sd.id });
  const s = await waitSession(sid);
  assert.equal(s.status, 'done', JSON.stringify(s));
  const cards = await simApi('GET', '/api/cards');
  assert.equal(cards[0].apps.length, 1);
  assert.equal(cards[0].apps[0].files[0].size, 64);
  assert.equal(JSON.stringify(cards).match(/[0-9A-Fa-f]{32}/), null, 'el simulador no muestra claves');
  const c = await ok('GET', `/api/credentials/${target.id}`);
  assert.equal(c.status, 'active');
  assert.equal(c.cardUid, cards[0].uid);

  // Ocupado: segunda grabación simultánea en el mismo dispositivo
  const t2 = await ok('POST', '/api/credentials', { firstName: 'Eva', run: runOf(5) });
  await simApi('POST', `/api/cards/${cd.id}/remove`);
  const first = await ok('POST', `/api/credentials/${t2.id}/burn`, { encoder: { type: 'device', deviceId: dev.id } });
  assert.equal((await http('POST', `/api/credentials/${t2.id}/burn`, { encoder: { type: 'device', deviceId: dev.id } })).status, 409);
  await ok('DELETE', `/api/credentials/burn/${first.sid}`);
  assert.equal((await waitSession(first.sid)).status, 'error');

  // Revocar con borrado de la aplicación en la tarjeta
  await simApi('POST', `/api/cards/${cd.id}/place`, { deviceId: sd.id });
  const rv = await waitSession((await ok('POST', `/api/credentials/${target.id}/revoke`, { wipeCard: true, encoder: { type: 'device', deviceId: dev.id } })).sid);
  assert.equal(rv.status, 'done', JSON.stringify(rv));
  assert.equal((await simApi('GET', '/api/cards'))[0].apps.length, 0);
  assert.equal((await ok('GET', `/api/credentials/${target.id}`)).status, 'revoked');
  assert.equal((await http('POST', `/api/credentials/${target.id}/burn`, { encoder: { type: 'device', deviceId: dev.id } })).status, 409);

  // Autorización MQTT: otro dispositivo no recibe los nfc/cmd ajenos ni puede suplantar un nfc/resp
  const other = await ok('POST', '/api/devices', { name: 'Otro lector', category: 'access', mqttUsername: 'otrolector', mqttPassword: mqttPw });
  const mqttMod = await import(pathToFileURL(path.join(SERVER, 'node_modules/mqtt/build/mqtt.js')).href).catch(() => import('mqtt'));
  const mqtt = mqttMod.default ?? mqttMod;
  const cli = mqtt.connect(`mqtt://127.0.0.1:${ports.mqtt}`, { username: 'otrolector', password: mqttPw, clientId: `t-${crypto.randomBytes(3).toString('hex')}`, reconnectPeriod: 0 });
  await new Promise((r) => cli.once('connect', r));
  const got = [];
  cli.on('message', (topic) => got.push(topic));
  cli.subscribe(`omnicontrol/devices/${dev.id}/nfc/cmd`, () => {});
  cli.subscribe(`omnicontrol/devices/${other.id}/nfc/cmd`, () => {});
  await simApi('POST', `/api/cards/${cd.id}/remove`);
  const t3 = await ok('POST', '/api/credentials', { firstName: 'Fer', run: runOf(6) });
  const run = await ok('POST', `/api/credentials/${t3.id}/burn`, { encoder: { type: 'device', deviceId: dev.id } });
  await sleep(1200); // el servidor ya publicó "detect" en el tópico de su dispositivo
  assert.ok(!got.some((t) => t.includes(`/devices/${dev.id}/`)), 'otro dispositivo no debe recibir nfc/cmd ajenos');
  cli.publish(`omnicontrol/devices/${dev.id}/nfc/resp`, JSON.stringify({ sid: run.sid, seq: 1, ok: true, uid: '04112233445566' }));
  await sleep(600);
  assert.equal((await ok('GET', `/api/credentials/burn/${run.sid}`)).status, 'running', 'una respuesta suplantada no debe avanzar la sesión');
  await ok('DELETE', `/api/credentials/burn/${run.sid}`);
  cli.end(true);
});


test('RUN: obligatorio, validado, único entre no revocadas, normalizado y buscable', async () => {
  const base = { firstName: 'Gabi', lastNames: 'Rojas' };
  assert.equal((await http('POST', '/api/credentials', base)).status, 400); // RUN requerido
  assert.equal((await http('POST', '/api/credentials', { ...base, run: '12345678-9' })).status, 400); // DV incorrecto
  assert.equal((await http('POST', '/api/credentials', { ...base, run: 'abc' })).status, 400);
  const g = await ok('POST', '/api/credentials', { ...base, run: '5.126.663-3', address: 'Av. Siempre Viva 742', phone: '+56 9 8765 4321', email: 'gabi@empresa.cl' });
  assert.equal(g.run, '5126663-3');
  assert.equal(g.runFormatted, '5.126.663-3');
  assert.equal(g.address, 'Av. Siempre Viva 742');
  assert.equal(g.phone, '+56 9 8765 4321');
  assert.equal(g.email, 'gabi@empresa.cl');
  // Validación de contacto
  assert.equal((await http('POST', '/api/credentials', { ...base, run: runOf(40), phone: '123' })).status, 400);
  assert.equal((await http('POST', '/api/credentials', { ...base, run: runOf(40), email: 'no-es-correo' })).status, 400);
  // Unicidad (mismo RUN con otro formato) con mensaje del N° de la existente
  const dup = await http('POST', '/api/credentials', { firstName: 'Otra', run: '5126663-3' });
  assert.equal(dup.status, 409);
  assert.match(dup.data.message, new RegExp(`N° ${String(g.credentialNumber).padStart(6, '0')}`));
  // Editar: no se puede quitar el RUN ni tomar uno ajeno
  assert.equal((await http('PUT', `/api/credentials/${g.id}`, { run: '' })).status, 400);
  const h = await ok('POST', '/api/credentials', { firstName: 'Hugo', run: runOf(41) });
  assert.equal((await http('PUT', `/api/credentials/${h.id}`, { run: '5126663-3' })).status, 409);
  assert.equal((await ok('PUT', `/api/credentials/${g.id}`, { run: '5126663-3', notes: 'mismo RUN propio' })).run, '5126663-3');
  // Búsqueda por RUN con o sin formato, y por N° con ceros
  assert.equal((await ok('GET', '/api/credentials?q=5.126.663-3')).length, 1);
  assert.equal((await ok('GET', '/api/credentials?q=51266633')).length, 1);
  assert.equal((await ok('GET', '/api/credentials?q=5126663')).length, 1);
  assert.equal((await ok('GET', `/api/credentials?q=${String(g.credentialNumber).padStart(6, '0')}`))[0].id, g.id);
  // Una revocada libera el RUN; reactivarla con el RUN en uso es 409
  await ok('POST', `/api/credentials/${g.id}/revoke`, {});
  const g2 = await ok('POST', '/api/credentials', { firstName: 'Gabi', lastNames: 'Reemplazo', run: '5126663-3' });
  assert.notEqual(g2.id, g.id);
  const re = await http('POST', `/api/credentials/${g.id}/reactivate`, {});
  assert.equal(re.status, 409);
  assert.match(re.data.message, /ya está asignado/);
  await ok('POST', `/api/credentials/${g2.id}/revoke`, {});
  assert.equal((await ok('POST', `/api/credentials/${g.id}/reactivate`, {})).status, 'pending');
});

test('acreditación sin RUN (heredada): se puede editar pero no grabar hasta ingresarlo', async () => {
  // Simula una fila previa a 1.5.1 sin RUN usando la base de pruebas directamente.
  const { default: Database } = await import(pathToFileURL(path.join(SERVER, 'node_modules/better-sqlite3/lib/index.js')).href);
  const raw = new Database(path.join(WORK, 'api-test.db'));
  raw.pragma('busy_timeout = 5000');
  const ts = new Date().toISOString();
  const seq = Number(raw.prepare(`SELECT value FROM meta WHERE key = 'credential_seq'`).get().value) + 1;
  raw.prepare(`UPDATE meta SET value = ? WHERE key = 'credential_seq'`).run(String(seq));
  const info = raw.prepare(`INSERT INTO credentials(credential_number, first_name, created_at, updated_at) VALUES (?,?,?,?)`).run(seq, 'Heredado', ts, ts);
  raw.close();
  const id = Number(info.lastInsertRowid);
  assert.equal((await ok('GET', `/api/credentials/${id}`)).run, null);
  assert.equal((await ok('PUT', `/api/credentials/${id}`, { notes: 'sin RUN todavía' })).run, null);
  const nb = await http('POST', `/api/credentials/${id}/burn`, { encoder: { type: 'pcsc', clientId: 'x', reader: 'x' } });
  assert.equal(nb.status, 400);
  assert.equal(nb.data.error, 'VALIDATION');
  assert.match(nb.data.message, /RUN/);
  assert.equal((await ok('PUT', `/api/credentials/${id}`, { run: runOf(50) })).run, runOf(50));
});

test('correlativo de acreditaciones y empresas: nunca se reutiliza tras eliminar', async () => {
  const list = await ok('GET', '/api/credentials');
  const max = Math.max(...list.map((c) => c.credentialNumber));
  const x = await ok('POST', '/api/credentials', { firstName: 'Corr1', run: runOf(60) });
  assert.equal(x.credentialNumber, max + 1);
  await ok('DELETE', `/api/credentials/${x.id}`);
  const y = await ok('POST', '/api/credentials', { firstName: 'Corr2', run: runOf(61) });
  assert.equal(y.credentialNumber, max + 2); // el N° eliminado no vuelve
  assert.equal(y.credentialCode, String(max + 2).padStart(6, '0'));
  const c1 = await ok('POST', '/api/credentials/companies', { name: 'Correlativa 1' });
  await ok('DELETE', `/api/credentials/companies/${c1.id}`);
  const c2 = await ok('POST', '/api/credentials/companies', { name: 'Correlativa 2' });
  assert.equal(c2.number, c1.number + 1);
  const companies = await ok('GET', '/api/credentials/companies');
  assert.ok(companies.every((c) => Number.isInteger(c.number) && c.number >= 1 && c.number <= 65535));
  assert.equal(new Set(companies.map((c) => c.number)).size, companies.length);
  await ok('PUT', `/api/credentials/companies/${c2.id}`, { name: 'Correlativa 2b', number: 999 });
  assert.equal((await ok('GET', '/api/credentials/companies')).find((c) => c.id === c2.id).number, c2.number); // el número es de solo lectura
});

test('perfil DESFire: el cifrado completo es obligatorio y el módulo card_reader existe en roles', async () => {
  const bad1 = await http('POST', '/api/credentials/desfire-profiles', { name: 'Plano', file: { comm: 'plain' } });
  assert.equal(bad1.status, 400);
  assert.equal((await http('PUT', `/api/credentials/desfire-profiles/${profileId}`, { file: { comm: 'mac' } })).status, 400);
  assert.equal((await ok('GET', `/api/credentials/desfire-profiles/${profileId}`)).file.comm, 'full');
  const mods = await ok('GET', '/api/roles/modules');
  assert.ok(mods.modules.includes('card_reader'));
  const me = await ok('GET', '/api/auth/me');
  assert.equal(me.user.permissions.card_reader, 'write');
});

test('lector de tarjetas por PC/SC: lee v2 y reconoce una tarjeta v1 antigua', async () => {
  const { io } = await import(pathToFileURL(path.resolve(here, '../../client/node_modules/socket.io-client/build/esm/index.js')).href);
  const { VirtualDesfireCard } = await import(pathToFileURL(path.join(SIM, 'src/desfire-card.js')).href);
  const { encodeCardDataV1, dateToUnix } = await import(pathToFileURL(path.join(SERVER, 'src/services/desfire/layout.js')).href);
  const card = new VirtualDesfireCard();
  const sock = io(base, { auth: { token }, transports: ['websocket'] });
  sock.on('nfc:op', (m, ack) => {
    try {
      if (m.op === 'detect') {
        const a = card.activate();
        ack({ ok: true, uid: a.uid, atqa: a.atqa, sak: a.sak });
      } else if (m.op === 'apdu') ack({ ok: true, resp: card.transmit(Buffer.from(m.apdu, 'hex')).toString('hex').toUpperCase() });
      else ack({ ok: true });
    } catch (e) {
      ack({ ok: false, error: e.message });
    }
  });
  await waitFor(async () => sock.connected);
  const enc = { type: 'pcsc', clientId: sock.id, reader: 'Lector virtual' };
  const readIt = async () => {
    const { sid } = await ok('POST', '/api/card-reader/read', { encoder: enc });
    return waitFor(async () => {
      const s = await ok('GET', `/api/card-reader/${sid}`);
      return s.status === 'running' ? null : s;
    }, 30000, 200);
  };
  const p = await ok('POST', '/api/credentials', { firstName: 'Vera', lastNames: 'Lector', run: runOf(70), zoneIds: [zone2.id], validTo: '2097-01-31' });
  assert.equal((await waitSession((await ok('POST', `/api/credentials/${p.id}/burn`, { encoder: enc })).sid)).status, 'done');
  const r2 = await readIt();
  assert.equal(r2.status, 'done', JSON.stringify(r2));
  assert.equal(r2.result.layoutVersion, 2);
  assert.equal(r2.result.run, p.run);
  assert.deepEqual(r2.result.zoneNumbers, [2]);
  assert.equal(r2.result.expiry, '2097-01-31');
  assert.equal(r2.result.companyNumber, 0);
  assert.equal(r2.result.match.person, 'Vera Lector');
  assert.deepEqual(r2.result.discrepancies, []);

  // Se reemplaza el contenido del archivo por una tarjeta del formato v1 (anterior).
  const file = Object.values(card.s.apps)[0].files[1];
  file.data = encodeCardDataV1({ siteCode: 7, credentialNumber: p.credentialNumber, issueCounter: 1, validFrom: dateToUnix('2026-01-01'), validTo: dateToUnix('2097-01-31', true), zones: [2] }).toString('hex').toUpperCase();
  const r1 = await readIt();
  assert.equal(r1.status, 'done', JSON.stringify(r1));
  assert.equal(r1.result.layoutVersion, 1);
  assert.equal(r1.result.run, null);
  assert.ok(r1.result.discrepancies.some((x) => x.code === 'formato_antiguo'));
  assert.equal(r1.result.match.person, 'Vera Lector');

  // Datos dañados -> datos inválidos
  file.data = '00'.repeat(64);
  const bad = await readIt();
  assert.equal(bad.status, 'error');
  assert.equal(bad.error.code, 'datos_invalidos');
  sock.close();
});
// ---- Foto de perfil de acreditaciones ----
const pngBytes = (w = 4, h = 4) => {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};
const jpegBytes = () =>
  Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0001108001000100301220002110103110100ffd9', 'hex');
const rawGet = (url, tok = token, headers = {}) => fetch(base + url, { headers: { ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...headers } });

test('foto de perfil: subir, leer, reemplazar, validar y eliminar', async () => {
  const c = await ok('POST', '/api/credentials', { firstName: 'Foto', lastNames: 'Perfil', run: runOf(80) });
  assert.equal(c.hasPhoto, false);
  assert.equal((await http('GET', `/api/credentials/${c.id}/photo`)).status, 404);
  const png = pngBytes();
  const up = await http('PUT', `/api/credentials/${c.id}/photo`, { dataUrl: `data:image/png;base64,${png.toString('base64')}` });
  assert.equal(up.status, 200, up.text);
  assert.equal(up.data.hasPhoto, true);
  assert.ok(up.data.photoUpdatedAt);
  let g = await rawGet(`/api/credentials/${c.id}/photo`);
  assert.equal(g.status, 200);
  assert.equal(g.headers.get('content-type'), 'image/png');
  assert.match(g.headers.get('cache-control'), /no-cache/);
  assert.ok(Buffer.from(await g.arrayBuffer()).equals(png));
  const etag = g.headers.get('etag');
  assert.equal((await rawGet(`/api/credentials/${c.id}/photo`, token, { 'If-None-Match': etag })).status, 304);
  assert.equal((await ok('GET', `/api/credentials/${c.id}`)).hasPhoto, true);
  assert.equal((await ok('GET', '/api/credentials')).find((x) => x.id === c.id).hasPhoto, true);
  // Reemplazo por JPEG con {mime, data}
  const jpg = jpegBytes();
  assert.equal((await http('PUT', `/api/credentials/${c.id}/photo`, { mime: 'image/jpeg', data: jpg.toString('base64') })).status, 200);
  g = await rawGet(`/api/credentials/${c.id}/photo`);
  assert.equal(g.headers.get('content-type'), 'image/jpeg');
  assert.ok(Buffer.from(await g.arrayBuffer()).equals(jpg));
  // Inválidos: tipo declarado no permitido, magic bytes falsos, texto, vacío, > 5 MB
  assert.equal((await http('PUT', `/api/credentials/${c.id}/photo`, { mime: 'image/gif', data: png.toString('base64') })).status, 400);
  assert.equal((await http('PUT', `/api/credentials/${c.id}/photo`, { mime: 'image/svg+xml', data: Buffer.from('<svg/>').toString('base64') })).status, 400);
  assert.equal((await http('PUT', `/api/credentials/${c.id}/photo`, { mime: 'image/png', data: Buffer.from('esto no es una imagen, solo texto').toString('base64') })).status, 400);
  assert.equal((await http('PUT', `/api/credentials/${c.id}/photo`, {})).status, 400);
  const big = Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024)]);
  assert.equal((await http('PUT', `/api/credentials/${c.id}/photo`, { mime: 'image/png', data: big.toString('base64') })).status, 413);
  // La foto válida anterior sigue intacta
  assert.equal((await rawGet(`/api/credentials/${c.id}/photo`)).headers.get('content-type'), 'image/jpeg');
  assert.equal((await http('PUT', '/api/credentials/99999/photo', { mime: 'image/png', data: png.toString('base64') })).status, 404);
  // Auditoría sin datos de la imagen
  const rows = await ok('GET', '/api/audit?limit=100');
  const txt = JSON.stringify(Array.isArray(rows) ? rows : (rows.items ?? rows.rows ?? []));
  assert.ok(txt.includes('credential_photo_set'));
  assert.ok(!txt.includes(png.toString('base64')));
  // Eliminar
  assert.equal((await ok('DELETE', `/api/credentials/${c.id}/photo`)).hasPhoto, false);
  assert.equal((await http('GET', `/api/credentials/${c.id}/photo`)).status, 404);
  assert.ok(JSON.stringify(await ok('GET', '/api/audit?limit=100')).includes('credential_photo_delete'));
});

test('foto de perfil: permisos', async () => {
  const c = await ok('POST', '/api/credentials', { firstName: 'Foto2', run: runOf(81) });
  const png = pngBytes();
  await ok('PUT', `/api/credentials/${c.id}/photo`, { mime: 'image/png', data: png.toString('base64') });
  assert.equal((await rawGet(`/api/credentials/${c.id}/photo`, null)).status, 401);
  const roles = await ok('GET', '/api/roles');
  const opRole = (Array.isArray(roles) ? roles : roles.roles).find((r) => r.name === 'Operador');
  const pw = `Op2-${crypto.randomBytes(9).toString('base64url')}`;
  await ok('POST', '/api/users', { username: 'opr2', password: pw, roleIds: [opRole.id] });
  const lg = await (await fetch(`${base}/api/auth/desktop/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'opr2', password: pw }) })).json();
  assert.equal((await http('POST', '/api/auth/change-password', { currentPassword: pw, newPassword: `${pw}z` }, { tok: lg.token })).status, 200);
  // Quien ve el panel "Accesos en tiempo real" (access o maps en lectura) también puede ver la foto; sin ellos, 403.
  assert.equal((await rawGet(`/api/credentials/${c.id}/photo`, lg.token)).status, 200);
  const before = opRole.permissions;
  await ok('PUT', `/api/roles/${opRole.id}/permissions`, { permissions: { access: 'none', maps: 'none' } });
  assert.equal((await rawGet(`/api/credentials/${c.id}/photo`, lg.token)).status, 403);
  await ok('PUT', `/api/roles/${opRole.id}/permissions`, { permissions: { access: before.access, maps: before.maps } });
  assert.equal((await http('PUT', `/api/credentials/${c.id}/photo`, { mime: 'image/png', data: png.toString('base64') }, { tok: lg.token })).status, 403);
  assert.equal((await http('DELETE', `/api/credentials/${c.id}/photo`, undefined, { tok: lg.token })).status, 403);
  // Eliminar la acreditación borra también el archivo
  const dir = path.join(WORK, 'credential-photos');
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith(`${c.id}.`)));
  await ok('DELETE', `/api/credentials/${c.id}`);
  assert.ok(!fs.readdirSync(dir).some((f) => f.startsWith(`${c.id}.`)));
});

// ---------------- Impresión de credenciales (1.9.0) ----------------
/** Usuario nuevo con el rol Operador al que se le fija el nivel de 'credentials'. Devuelve su token. */
async function userWithCredentialsLevel(username, level) {
  const roles = await ok('GET', '/api/roles');
  const opRole = (Array.isArray(roles) ? roles : roles.roles).find((r) => r.name === 'Operador');
  await ok('PUT', `/api/roles/${opRole.id}/permissions`, { permissions: { credentials: level } });
  const pw = `Pr1-${crypto.randomBytes(9).toString('base64url')}`;
  await ok('POST', '/api/users', { username, password: pw, roleIds: [opRole.id] });
  const lg = await (await fetch(`${base}/api/auth/desktop/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: pw }) })).json();
  assert.equal((await http('POST', '/api/auth/change-password', { currentPassword: pw, newPassword: `${pw}z` }, { tok: lg.token })).status, 200);
  return lg.token;
}

test('impresión: print-log (permisos, validaciones, contadores y auditoría legible)', async () => {
  const a = await ok('POST', '/api/credentials', { firstName: 'Imp', lastNames: 'Uno', run: runOf(301) });
  const b = await ok('POST', '/api/credentials', { firstName: 'Imp', lastNames: 'Dos', run: runOf(302) });
  assert.equal(a.printCount, 0);
  assert.equal(a.lastPrintedAt, null);
  assert.equal((await http('POST', '/api/credentials/print-log', { ids: [a.id], format: 'cr80', duplex: false }, { tok: null })).status, 401);
  // Solo lectura: puede consultar pero no registrar impresiones
  const readTok = await userWithCredentialsLevel('prt-read', 'read');
  assert.equal((await http('GET', '/api/credentials', undefined, { tok: readTok })).status, 200);
  assert.equal((await http('POST', '/api/credentials/print-log', { ids: [a.id], format: 'cr80', duplex: false }, { tok: readTok })).status, 403);
  assert.equal((await ok('GET', `/api/credentials/${a.id}`)).printCount, 0);
  // Validaciones
  assert.equal((await http('POST', '/api/credentials/print-log', { ids: [], format: 'cr80' })).status, 400);
  assert.equal((await http('POST', '/api/credentials/print-log', { ids: [a.id], format: 'pdfx' })).status, 400);
  assert.equal((await http('POST', '/api/credentials/print-log', { ids: ['x'], format: 'a4' })).status, 400);
  assert.equal((await http('POST', '/api/credentials/print-log', { ids: [a.id, 999999], format: 'a4' })).status, 404);
  // Registro correcto
  const r = await http('POST', '/api/credentials/print-log', { ids: [b.id, a.id], format: 'cr80', duplex: true });
  assert.equal(r.status, 201, r.text);
  assert.equal(r.data.count, 2);
  await ok('POST', '/api/credentials/print-log', { ids: [a.id], format: 'a4', duplex: false });
  const a2 = await ok('GET', `/api/credentials/${a.id}`);
  assert.equal(a2.printCount, 2);
  assert.ok(a2.lastPrintedAt);
  assert.equal((await ok('GET', '/api/credentials')).find((x) => x.id === b.id).printCount, 1);
  // Auditoría con texto legible
  const audit = await ok('GET', '/api/audit?limit=20');
  const rows = Array.isArray(audit) ? audit : (audit.items ?? audit.rows ?? []);
  const row = rows.find((x) => x.action === 'credential_print' && /tarjeta CR80/.test(JSON.stringify(x)));
  assert.ok(row, 'debe haber una fila credential_print');
  assert.match(JSON.stringify(row), new RegExp(`Imprimió 2 credenciales \\(tarjeta CR80, con dorso\\): ${a.credentialCode}, ${b.credentialCode}`));
  // Informe de acreditaciones con las columnas nuevas
  const rep = await ok('GET', '/api/reports/credentials');
  assert.ok(rep.columns.some((c) => c.key === 'printCount' && c.label === 'Impresiones'));
  assert.ok(rep.columns.some((c) => c.key === 'lastPrintedAt' && c.label === 'Última impresión'));
  assert.equal(rep.rows.find((x) => x.card === a.credentialCode).printCount, 2);
  // Al eliminar la credencial se borran sus impresiones (ON DELETE CASCADE)
  await ok('DELETE', `/api/credentials/${b.id}`);
  assert.equal((await http('GET', `/api/credentials/${b.id}`)).status, 404);
});

test('impresión: ajuste del contacto (lectura para todos, escritura solo Administrador)', async () => {
  assert.equal((await ok('GET', '/api/credentials/print-settings')).contact, '');
  assert.equal((await http('GET', '/api/credentials/print-settings', undefined, { tok: null })).status, 401);
  const writeTok = await userWithCredentialsLevel('prt-write', 'write'); // escritura de acreditaciones, pero no Administrador
  assert.equal((await http('GET', '/api/credentials/print-settings', undefined, { tok: writeTok })).status, 200);
  assert.equal((await http('PUT', '/api/credentials/print-settings', { contact: 'Hack' }, { tok: writeTok })).status, 403);
  assert.equal((await http('PUT', '/api/credentials/print-settings', { contact: 123 })).status, 400);
  assert.equal((await http('PUT', '/api/credentials/print-settings', { contact: 'x'.repeat(161) })).status, 400);
  const put = await ok('PUT', '/api/credentials/print-settings', { contact: '  Recepción, +56 2 2345 6789  ' });
  assert.equal(put.contact, 'Recepción, +56 2 2345 6789');
  assert.equal((await ok('GET', '/api/credentials/print-settings')).contact, 'Recepción, +56 2 2345 6789');
  assert.equal((await http('GET', '/api/credentials/print-settings', undefined, { tok: writeTok })).data.contact, 'Recepción, +56 2 2345 6789');
  const audit = await ok('GET', '/api/audit?limit=10');
  assert.ok(JSON.stringify(audit).includes('credential_print_settings'));
});

test('banda de la credencial: validación, herencia departamento > empresa y rojo por defecto', async () => {
  const co = await ok('POST', '/api/credentials/companies', { name: 'Bandas SA' });
  assert.equal(co.bandColor, null);
  assert.equal((await http('POST', '/api/credentials/companies', { name: 'Mala SA', bandColor: 'fucsia' })).status, 400);
  assert.equal((await http('PUT', `/api/credentials/companies/${co.id}`, { bandColor: 'verde' })).status, 400);
  assert.equal((await http('PUT', `/api/credentials/companies/${co.id}`, { bandColor: 5 })).status, 400);
  const de = await ok('POST', '/api/credentials/departments', { companyId: co.id, name: 'Planta' });
  assert.equal(de.bandColor, null);
  assert.equal((await http('POST', '/api/credentials/departments', { companyId: co.id, name: 'Otra', bandColor: 'azul' })).status, 400);
  assert.equal((await http('PUT', `/api/credentials/departments/${de.id}`, { bandColor: '#fff' })).status, 400);
  const person = await ok('POST', '/api/credentials', { firstName: 'Ban', lastNames: 'Da', run: runOf(310), companyId: co.id, departmentId: de.id });
  assert.equal(person.bandColor, 'red'); // sin definir: rojo
  const c1 = await ok('PUT', `/api/credentials/companies/${co.id}`, { bandColor: 'graphite' });
  assert.equal(c1.bandColor, 'graphite');
  assert.equal(c1.name, 'Bandas SA'); // enviar solo el color no cambia el nombre
  assert.equal((await ok('GET', `/api/credentials/${person.id}`)).bandColor, 'graphite'); // hereda de la empresa
  const d1 = await ok('PUT', `/api/credentials/departments/${de.id}`, { bandColor: 'white' });
  assert.equal(d1.bandColor, 'white');
  assert.equal((await ok('GET', `/api/credentials/${person.id}`)).bandColor, 'white'); // el departamento manda
  assert.equal((await ok('GET', '/api/credentials/companies')).find((x) => x.id === co.id).bandColor, 'graphite');
  assert.equal((await ok('GET', '/api/credentials/departments')).find((x) => x.id === de.id).bandColor, 'white');
  assert.equal((await ok('PUT', `/api/credentials/departments/${de.id}`, { bandColor: null })).bandColor, null);
  assert.equal((await ok('GET', `/api/credentials/${person.id}`)).bandColor, 'graphite');
  assert.equal((await ok('PUT', `/api/credentials/companies/${co.id}`, { bandColor: '' })).bandColor, null);
  assert.equal((await ok('GET', `/api/credentials/${person.id}`)).bandColor, 'red');
});
