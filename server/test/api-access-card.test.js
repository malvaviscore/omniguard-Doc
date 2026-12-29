// Decisión de acceso en línea con tarjeta: servidor temporal (puertos y base propios, nunca el servicio real) +
// access-sim real con tarjetas DESFire virtuales. Variables: OMNI_TEST_DIR (carpeta temporal). Las contraseñas se generan y no se imprimen.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import { runDv } from '../src/services/run.js';
import { ADMIN_INITIAL_PASSWORD } from './initial-code.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(here, '..');
const SIM = path.resolve(here, '../../tools/access-sim');
const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-card-'));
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
const procs = [];
const adminPw = `Aa1-${crypto.randomBytes(9).toString('base64url')}`;
const mqttPw = crypto.randomBytes(12).toString('base64url');
const simUrlOf = () => `http://127.0.0.1:${ports.sim}`;

async function http(method, url, body) {
  const r = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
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
async function simApi(method, url, body, expectOk = true) {
  const r = await fetch(simUrlOf() + url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await r.json();
  if (expectOk) assert.ok(r.ok, `${url}: ${JSON.stringify(d)}`);
  return expectOk ? d : { status: r.status, data: d };
}

before(async () => {
  ports = { http: await freePort(), mqtt: await freePort(), ws: await freePort(), sim: await freePort() };
  base = `http://127.0.0.1:${ports.http}`;
  const db = path.join(WORK, 'card-test.db');
  for (const f of [db, `${db}-wal`, `${db}-shm`]) fs.rmSync(f, { force: true });
  const p = spawn(process.execPath, ['test/_servidor-con-licencia.mjs'], {
    cwd: SERVER,
    env: {
      ...process.env, PORT: String(ports.http), MQTT_PORT: String(ports.mqtt), MQTT_WS_PORT: String(ports.ws), DB_FILE: db,
      SESSION_SECRET: crypto.randomBytes(24).toString('hex'), TRUST_PROXY: 'false', MEDIAMTX_API: 'http://127.0.0.1:1', HEALTH_TIMEOUT_SEC: '120',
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
  const initialCode = ADMIN_INITIAL_PASSWORD;
  const l = await (await fetch(`${base}/api/auth/desktop/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: initialCode }) })).json();
  token = l.token;
  assert.ok(token);
  assert.equal((await http('POST', '/api/auth/change-password', { currentPassword: initialCode, newPassword: adminPw })).status, 200);

  const simData = path.join(WORK, 'sim-data-card');
  fs.rmSync(simData, { recursive: true, force: true });
  const sim = spawn(process.execPath, ['src/index.js'], { cwd: SIM, env: { ...process.env, ACCESS_SIM_PORT: String(ports.sim), ACCESS_SIM_DATA: simData }, stdio: 'ignore' });
  procs.push(sim);
  await waitFor(async () => (await fetch(`${simUrlOf()}/api/devices`)).ok, 15000);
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

let profile;
let devA; // dispositivo del servidor (lector en la zona)
let devB; // lector fuera de la zona
let simA;
let simB;
let zoneA;
let zoneB;

async function addReader(name, user) {
  const dev = await ok('POST', '/api/devices', { name, category: 'access', mqttUsername: user, mqttPassword: mqttPw });
  const sd = await simApi('POST', '/api/devices', { name: `${name} (sim)`, host: '127.0.0.1', port: ports.mqtt, deviceId: String(dev.id), username: user, password: mqttPw, kind: 'reader', inputs: 2, outputs: 1, healthInterval: 5, autoConnect: false });
  await simApi('POST', `/api/devices/${sd.id}/connect`);
  await waitFor(async () => (await ok('GET', '/api/credentials/encoders')).find((d) => d.id === dev.id)?.online, 20000);
  return { dev, sd };
}
const waitSession = (sid) =>
  waitFor(async () => {
    const s = await ok('GET', `/api/credentials/burn/${sid}`);
    return s.status === 'running' ? null : s;
  }, 30000, 200);

/** Graba la credencial en una tarjeta nueva colocada sobre el lector indicado (y la deja colocada). */
async function burnOn(credId, reader, card) {
  await simApi('POST', `/api/cards/${card.id}/place`, { deviceId: reader.sd.id });
  const { sid } = await ok('POST', `/api/credentials/${credId}/burn`, { encoder: { type: 'device', deviceId: reader.dev.id } });
  const s = await waitSession(sid);
  assert.equal(s.status, 'done', JSON.stringify(s));
}
const newCard = (name) => simApi('POST', '/api/cards', { name });
/** Presenta la tarjeta (ya colocada) y espera el evento de decisión nuevo del dispositivo. */
async function present(reader) {
  const before = (await ok('GET', `/api/access/card-events?deviceId=${reader.dev.id}&limit=1`))[0]?.id ?? 0;
  await simApi('POST', `/api/devices/${reader.sd.id}/present`, {});
  return waitFor(async () => {
    const e = (await ok('GET', `/api/access/card-events?deviceId=${reader.dev.id}&limit=1`))[0];
    return e && e.id > before ? e : null;
  }, 12000, 100);
}
const pulses = async (reader) => (await simApi('GET', `/api/devices/${reader.sd.id}`)).commands.filter((c) => c.action === 'pulse' && c.output === 1).length;
let A;
let B;
let runSeq = 20000000;
const nextRun = () => `${++runSeq}-${runDv(runSeq)}`;
const mkCred = (first, extra = {}) => ok('POST', '/api/credentials', { firstName: first, lastNames: 'Prueba', run: nextRun(), zoneIds: [zoneA.id], validFrom: '2026-01-01', validTo: '2099-12-31', ...extra });

test('preparación: perfil, lectores en zonas distintas', async () => {
  profile = await ok('POST', '/api/credentials/desfire-profiles', { name: 'Perfil acceso', siteCode: 7, app: { aid: 'F51234' } });
  A = await addReader('Lector A', 'lectora');
  B = await addReader('Lector B', 'lectorb');
  devA = A.dev; devB = B.dev; simA = A.sd; simB = B.sd;
  zoneA = await ok('POST', '/api/credentials/zones', { name: 'Zona A', number: 1, devices: [{ deviceId: devA.id }] });
  zoneB = await ok('POST', '/api/credentials/zones', { name: 'Zona B', number: 2, devices: [{ deviceId: devB.id }] });
  assert.ok(profile.active);
});

test('autorizado: pulso de la cerradura, evento con nombre y API de historial', async () => {
  const c = await mkCred('Ana');
  const card = await newCard('Tarjeta Ana');
  await burnOn(c.id, A, card);
  const n0 = await pulses(A);
  const ev = await present(A);
  assert.equal(ev.granted, true, JSON.stringify(ev));
  assert.equal(ev.reason, 'acceso_autorizado');
  assert.equal(ev.person, 'Ana Prueba');
  assert.equal(ev.credentialNumber, c.credentialNumber);
  assert.equal(ev.deviceId, devA.id);
  // El evento incluye lo necesario para mostrar la foto sin nombre: credentialId, hasPhoto y photoUpdatedAt.
  assert.equal(ev.credentialId, c.id);
  assert.equal(ev.hasPhoto, false);
  assert.equal(ev.photoUpdatedAt, null);
  await waitFor(async () => (await pulses(A)) === n0 + 1, 5000, 100);
  const io = await ok('GET', `/api/devices/${devA.id}/io-state`);
  assert.equal(io.outputs['1']?.state, 'active'); // el pulso está en curso (3 s)
  const hist = await ok('GET', `/api/credentials/${c.id}/access-events`);
  assert.equal(hist.length, 1);
  assert.equal(hist[0].granted, true);
  assert.equal(JSON.stringify(ev).match(/[0-9A-Fa-f]{32}/), null, 'el evento no debe contener claves');
});

test('fuera de zona: la misma tarjeta en otro lector', async () => {
  const c = await mkCred('Beto');
  const card = await newCard('Tarjeta Beto');
  await burnOn(c.id, A, card);
  await simApi('POST', `/api/cards/${card.id}/place`, { deviceId: B.sd.id });
  const n0 = await pulses(B);
  const ev = await present(B);
  assert.equal(ev.granted, false);
  assert.equal(ev.reason, 'fuera_de_zona');
  await sleep(400);
  assert.equal(await pulses(B), n0, 'una denegación no debe pulsar la cerradura');
});

test('vencida y aún no vigente', async () => {
  const c1 = await mkCred('Carla', { validFrom: '2019-01-01', validTo: '2020-01-01' });
  const card1 = await newCard('Tarjeta Carla');
  await burnOn(c1.id, A, card1);
  assert.equal((await present(A)).reason, 'vencida');
  const c2 = await mkCred('Dora', { validFrom: '2098-01-01', validTo: '2099-01-01' });
  const card2 = await newCard('Tarjeta Dora');
  await burnOn(c2.id, A, card2);
  assert.equal((await present(A)).reason, 'aun_no_vigente');
});

test('revocada (sin borrar la tarjeta) y credencial desconocida (eliminada)', async () => {
  const c = await mkCred('Eva');
  const card = await newCard('Tarjeta Eva');
  await burnOn(c.id, A, card);
  await ok('POST', `/api/credentials/${c.id}/revoke`, {});
  const ev = await present(A);
  assert.equal(ev.reason, 'revocada');
  assert.equal(ev.granted, false);
  assert.equal(ev.person, 'Eva Prueba');
  await ok('DELETE', `/api/credentials/${c.id}`);
  const ev2 = await present(A);
  assert.equal(ev2.reason, 'tarjeta_desconocida');
  assert.equal(ev2.credentialId, null);
});

test('zonas cambiadas (requiere regrabar) y tarjeta anterior (desactualizada)', async () => {
  const c = await mkCred('Fabio');
  const card = await newCard('Tarjeta Fabio');
  await burnOn(c.id, A, card);
  await ok('PUT', `/api/credentials/${c.id}`, { zoneIds: [zoneA.id, zoneB.id] });
  assert.equal((await present(A)).reason, 'requiere_regrabar');
  // Regrabada en otra tarjeta: la primera conserva datos con el contador anterior y su UID ya no es el vigente.
  const card2 = await newCard('Tarjeta Fabio 2');
  await burnOn(c.id, A, card2);
  assert.equal((await present(A)).granted, true);
  await simApi('POST', `/api/cards/${card.id}/place`, { deviceId: A.sd.id });
  const old = await present(A);
  assert.equal(old.granted, false);
  assert.ok(['tarjeta_desconocida', 'tarjeta_desactualizada'].includes(old.reason), old.reason);
});

test('tarjeta en blanco: no grabada', async () => {
  const card = await newCard('Tarjeta en blanco');
  await simApi('POST', `/api/cards/${card.id}/place`, { deviceId: A.sd.id });
  const ev = await present(A);
  assert.equal(ev.granted, false);
  assert.equal(ev.reason, 'tarjeta_no_grabada');
  assert.equal(ev.credentialId, null);
});

test('tarjeta con UID aleatorio: autorizada', async () => {
  await ok('PUT', `/api/credentials/desfire-profiles/${profile.id}`, { picc: { randomUid: true } });
  const c = await mkCred('Gina');
  const card = await newCard('Tarjeta aleatoria');
  await burnOn(c.id, A, card);
  assert.equal((await simApi('GET', '/api/cards')).find((x) => x.id === card.id).randomUid, true);
  const cred = await ok('GET', `/api/credentials/${c.id}`);
  const ev = await present(A);
  assert.equal(ev.granted, true, JSON.stringify(ev));
  assert.equal(ev.cardUid, cred.cardUid); // se registra el UID real, no el aleatorio de la presentación
  await ok('PUT', `/api/credentials/desfire-profiles/${profile.id}`, { picc: { randomUid: false } });
});

test('lector ocupado y API sin permiso', async () => {
  const other = await ok('POST', '/api/devices', { name: 'Lector C', category: 'access', mqttUsername: 'lectorc', mqttPassword: mqttPw });
  const mqttMod = await import(pathToFileURL(path.join(SERVER, 'node_modules/mqtt/build/mqtt.js')).href).catch(() => import('mqtt'));
  const mqtt = mqttMod.default ?? mqttMod;
  const cli = mqtt.connect(`mqtt://127.0.0.1:${ports.mqtt}`, { username: 'lectorc', password: mqttPw, clientId: `t-${crypto.randomBytes(3).toString('hex')}`, reconnectPeriod: 0 });
  await new Promise((r) => cli.once('connect', r));
  // Una grabación pendiente (sin tarjeta) retiene el codificador del dispositivo.
  const stub = await mkCred('Hugo');
  await new Promise((r) => cli.publish(`omnicontrol/devices/${other.id}/health`, JSON.stringify({ status: 'online' }), r));
  await waitFor(async () => (await ok('GET', '/api/credentials/encoders')).find((d) => d.id === other.id)?.online, 10000);
  const run = await ok('POST', `/api/credentials/${stub.id}/burn`, { encoder: { type: 'device', deviceId: other.id } });
  await sleep(300);
  cli.publish(`omnicontrol/devices/${other.id}/events`, JSON.stringify({ card: { uid: '04112233445566' }, reader: 1 }));
  const ev = await waitFor(async () => (await ok('GET', `/api/access/card-events?deviceId=${other.id}&limit=1`))[0], 8000, 100);
  assert.equal(ev.reason, 'lector_ocupado');
  assert.equal(ev.granted, false);
  await ok('DELETE', `/api/credentials/burn/${run.sid}`);
  cli.end(true);
  // El feed general incluye los eventos; sin token se rechaza.
  assert.ok((await ok('GET', '/api/access/card-events?limit=100')).length >= 8);
  const saved = token;
  token = null;
  assert.equal((await http('GET', '/api/access/card-events')).status, 401);
  token = saved;
});


/** Escribe directo en la base de pruebas del servidor (WAL permite escribir con el servidor en marcha). */
function dbExec(sql, ...args) {
  const d = new Database(path.join(WORK, 'card-test.db'));
  d.pragma('busy_timeout = 5000');
  try {
    return d.prepare(sql).run(...args);
  } finally {
    d.close();
  }
}
const localDate = (offsetDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test('RUN o empresa distintos entre tarjeta y base de datos: run_no_coincide y empresa_no_coincide', async () => {
  const co1 = await ok('POST', '/api/credentials/companies', { name: 'Empresa Uno' });
  const co2 = await ok('POST', '/api/credentials/companies', { name: 'Empresa Dos' });
  const c = await mkCred('Ines', { companyId: co1.id });
  const card = await newCard('Tarjeta Ines');
  await burnOn(c.id, A, card);
  assert.equal((await present(A)).granted, true);
  dbExec('UPDATE credentials SET run = ? WHERE id = ?', nextRun(), c.id);
  let ev = await present(A);
  assert.equal(ev.reason, 'run_no_coincide');
  assert.equal(ev.granted, false);
  dbExec('UPDATE credentials SET run = ? WHERE id = ?', c.run, c.id);
  assert.equal((await present(A)).granted, true);
  dbExec('UPDATE credentials SET company_id = ? WHERE id = ?', co2.id, c.id);
  ev = await present(A);
  assert.equal(ev.reason, 'empresa_no_coincide');
  assert.equal(ev.granted, false);
  dbExec('UPDATE credentials SET company_id = ? WHERE id = ?', co1.id, c.id);
  assert.equal((await present(A)).granted, true);
});

test('caducidad: vale hasta el fin del día; la de la tarjeta se respeta aunque la base la extienda', async () => {
  const hoy = await mkCred('Hoy', { validFrom: localDate(-30), validTo: localDate(0) });
  await burnOn(hoy.id, A, await newCard('Tarjeta hoy'));
  assert.equal((await present(A)).granted, true, 'el último día de vigencia aún es válido');
  const ayer = await mkCred('Ayer', { validFrom: localDate(-30), validTo: localDate(-1) });
  await burnOn(ayer.id, A, await newCard('Tarjeta ayer'));
  assert.equal((await present(A)).reason, 'vencida');
  // La base se extiende sin regrabar: la caducidad grabada en la tarjeta sigue mandando.
  dbExec(`UPDATE credentials SET valid_to = '2099-12-31' WHERE id = ?`, ayer.id);
  assert.equal((await present(A)).reason, 'vencida');
});

async function readCardOnce(encoder) {
  const { sid } = await ok('POST', '/api/card-reader/read', { encoder });
  return waitFor(async () => {
    const s = await ok('GET', `/api/card-reader/${sid}`);
    return s.status === 'running' ? null : s;
  }, 30000, 200);
}

test('lector de tarjetas por MQTT: datos grabados, coincidencia con la base y discrepancias', async () => {
  const co = await ok('POST', '/api/credentials/companies', { name: 'Empresa Lectora' });
  const c = await mkCred('Lia', { companyId: co.id, zoneIds: [zoneA.id, zoneB.id], validTo: '2098-06-30' });
  const card = await newCard('Tarjeta Lia');
  await burnOn(c.id, A, card); // la tarjeta queda sobre el lector
  const enc = { type: 'device', deviceId: A.dev.id };
  const s = await readCardOnce(enc);
  assert.equal(s.status, 'done', JSON.stringify(s));
  const r = s.result;
  assert.equal(r.layoutVersion, 2);
  assert.equal(r.credentialNumber, c.credentialNumber);
  assert.equal(r.credentialCode, c.credentialCode);
  assert.equal(r.run, c.run);
  assert.match(r.runFormatted, /^\d{2}\.\d{3}\.\d{3}-[0-9K]$/);
  assert.equal(r.companyNumber, co.number);
  assert.deepEqual(r.zoneNumbers, [1, 2]);
  assert.equal(r.expiry, '2098-06-30');
  assert.equal(r.uid, (await ok('GET', `/api/credentials/${c.id}`)).cardUid);
  assert.equal(r.match.person, 'Lia Prueba');
  assert.equal(r.match.companyName, 'Empresa Lectora');
  assert.deepEqual(r.match.zones.map((z) => z.number), [1, 2]);
  assert.equal(r.match.status, 'active');
  assert.deepEqual(r.discrepancies, []);
  assert.equal(JSON.stringify(s).match(/[0-9A-Fa-f]{32}/), null, 'el lector no debe mostrar claves');
  assert.ok(s.encoder.includes('Lector A'));

  // Discrepancias: RUN distinto y vencida (base) sin tocar la tarjeta
  dbExec('UPDATE credentials SET run = ?, valid_to = ? WHERE id = ?', nextRun(), '2020-01-01', c.id);
  const d1 = (await readCardOnce(enc)).result;
  const codes = d1.discrepancies.map((x) => x.code);
  assert.ok(codes.includes('run_distinto'), codes.join());
  assert.ok(codes.includes('vencida'), codes.join());
  assert.ok(codes.includes('caducidad_distinta'), codes.join());
  dbExec('UPDATE credentials SET run = ?, valid_to = ? WHERE id = ?', c.run, '2098-06-30', c.id);
  assert.deepEqual((await readCardOnce(enc)).result.discrepancies, []);

  // Requiere regrabar, revocada, no registrada
  await ok('PUT', `/api/credentials/${c.id}`, { zoneIds: [zoneA.id] });
  assert.ok((await readCardOnce(enc)).result.discrepancies.some((x) => x.code === 'requiere_regrabar'));
  await ok('POST', `/api/credentials/${c.id}/revoke`, {});
  assert.ok((await readCardOnce(enc)).result.discrepancies.some((x) => x.code === 'revocada'));
  await ok('DELETE', `/api/credentials/${c.id}`);
  const gone = (await readCardOnce(enc)).result;
  assert.equal(gone.match, null);
  assert.ok(gone.discrepancies.some((x) => x.code === 'no_registrada'));
  assert.equal(gone.run, c.run); // los datos grabados igual se muestran

  // La lectura se audita sin claves ni RUN
  const audit = JSON.stringify(await ok('GET', '/api/audit?limit=100'));
  assert.ok(audit.includes('card_read'));
  assert.ok(!audit.includes(c.run));
});

test('lector de tarjetas: tarjeta en blanco, cancelación, lector ocupado y sin permiso', async () => {
  const enc = { type: 'device', deviceId: A.dev.id };
  const blank = await newCard('Tarjeta en blanco 2');
  await simApi('POST', `/api/cards/${blank.id}/place`, { deviceId: A.sd.id });
  const s = await readCardOnce(enc);
  assert.equal(s.status, 'error');
  assert.match(s.error.message, /no está grabada/);
  // Sin tarjeta en el lector: queda esperando; un segundo intento es 409 y se puede cancelar
  await simApi('POST', `/api/cards/${blank.id}/remove`);
  const { sid } = await ok('POST', '/api/card-reader/read', { encoder: enc });
  await sleep(500);
  assert.equal((await ok('GET', `/api/card-reader/${sid}`)).status, 'running');
  assert.equal((await http('POST', '/api/card-reader/read', { encoder: enc })).status, 409);
  await ok('DELETE', `/api/card-reader/${sid}`);
  await waitFor(async () => (await ok('GET', `/api/card-reader/${sid}`)).status !== 'running', 10000, 100);
  assert.equal((await ok('GET', `/api/card-reader/${sid}`)).error.code, 'CANCELLED');
  // Codificador inválido
  assert.equal((await http('POST', '/api/card-reader/read', { encoder: { type: 'otro' } })).status, 400);
});