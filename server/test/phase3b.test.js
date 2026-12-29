// Fase 3B (1.19.0): módulo de telefonía / intercomunicador SIP. Usa un ARI falso (http + websocket en un puerto aleatorio de
// 127.0.0.1) que registra las llamadas REST y simula eventos de Asterisk. Nunca se conecta a un Asterisk real ni toca server/data.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { WebSocketServer } from 'ws';

const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-phase3b-'));
fs.mkdirSync(WORK, { recursive: true });
const dbFile = path.join(WORK, 'phase3b-test.db');
for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
const SOUNDS = path.join(WORK, 'sip-sounds-3b');
fs.rmSync(SOUNDS, { recursive: true, force: true });
process.env.DB_FILE = dbFile;
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex');
process.env.OMNICONTROL_ARI_RECONNECT_MS = '100';
const ARI_PASS = crypto.randomBytes(12).toString('base64url');

const { db, migrate } = await import('../src/db.js');
const { default: express } = await import('express');
const { buildUser, loadUser } = await import('../src/middleware.js');
const { __setIoForTests, userConnected, userDisconnected, connectedUserIds } = await import('../src/realtime.js');
const { bus } = await import('../src/bus.js');
const { setBroker } = await import('../src/outputs.js');
const { PRIVILEGES } = await import('../src/constants.js');
const { default: devicesRouter } = await import('../src/routes/devices.js');
const { alarmsRouter } = await import('../src/routes/alarms.js');
const { telephonyRouter, meSipRouter } = await import('../src/routes/telephony.js');
const { default: callsRouter } = await import('../src/routes/calls.js');
const { getSettings } = await import('../src/services/telephony/settings.js');
const { stopTelephony, publicStatus } = await import('../src/services/telephony/index.js');
const { convertWav, parseWav, buildWav, WavError } = await import('../src/services/telephony/wav.js');
const { execAction } = await import('../src/services/actionCatalog.js');
const { validateAction } = await import('../src/services/actionDefs.js');
const { validateGraph } = await import('../src/services/protocolGraph.js');
const { REPORTS } = await import('../src/services/reports/definitions.js');
const { describeDetail } = await import('../src/auditText.js');
migrate();

// ---- usuarios ----
const roleId = (n) => db.prepare('SELECT id FROM roles WHERE name = ?').get(n).id;
const U = { admin: db.prepare(`SELECT id FROM users WHERE username = 'admin'`).get().id };
function mkUser(name, role) {
  const id = Number(db.prepare(`INSERT INTO users(username, password_hash, role_id, must_change_password, active, created_at) VALUES (?, NULL, ?, 0, 1, ?)`).run(name, role, new Date().toISOString()).lastInsertRowid);
  db.prepare('INSERT OR IGNORE INTO user_roles(user_id, role_id) VALUES (?,?)').run(id, role);
  U[name] = id;
}
const NOCALL = Number(db.prepare(`INSERT INTO roles(name) VALUES ('Sin llamadas')`).run().lastInsertRowid);
mkUser('ana', roleId('Operador'));
mkUser('bruno', roleId('Operador'));
mkUser('carl', NOCALL);

// ---- socket falso ----
const putsHechos = () => fake.find('PUT', /\/endpoint\/20\d\d$/).length;
const emitted = [];
__setIoForTests({
  to(rooms) {
    const r = Array.isArray(rooms) ? rooms : [rooms];
    return { emit: (event, payload) => emitted.push({ rooms: r, event, payload, afterPuts: putsHechos() }) };
  },
  emit: (event, payload) => emitted.push({ rooms: ['*'], event, payload, afterPuts: putsHechos() }),
});
const sent = (event, pred = () => true) => emitted.filter((e) => e.event === event && pred(e));
const toUser = (name) => `user:${U[name]}`;

// ---- ARI falso ----
const fake = {
  requests: [], endpoints: [], objects: new Set(['endpoint/test-2001', 'endpoint/op-1']), sockets: new Set(), authFailures: 0,
  emit(ev) {
    for (const s of fake.sockets) s.send(JSON.stringify(ev));
  },
  find: (method, re, pred = () => true) => fake.requests.filter((r) => r.method === method && re.test(r.path) && pred(r)),
};
let ariServer;
let ariBase;
const expectedAuth = `Basic ${Buffer.from(`omniguard:${ARI_PASS}`).toString('base64')}`;
const startFake = () =>
  new Promise((resolve) => {
    ariServer = http.createServer((req, res) => {
      if (req.headers.authorization !== expectedAuth) {
        fake.authFailures++;
        res.writeHead(401).end();
        return;
      }
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const u = new URL(req.url, 'http://x');
        let body = null;
        try {
          body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
        } catch {
          body = null;
        }
        const query = {};
        for (const k of new Set(u.searchParams.keys())) query[k] = u.searchParams.getAll(k).length > 1 ? u.searchParams.getAll(k) : u.searchParams.get(k);
        const p = u.pathname.replace(/^\/ari/, '');
        fake.requests.push({ method: req.method, path: p, query, body });
        const json = (o, code = 200) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
        const m = /^\/asterisk\/config\/dynamic\/res_pjsip\/(\w+)\/(.+)$/.exec(p);
        if (m) {
          if (req.method === 'PUT') fake.objects.add(`${m[1]}/${m[2]}`);
          if (req.method === 'DELETE') {
            if (!fake.objects.delete(`${m[1]}/${m[2]}`)) return json({ message: 'no existe' }, 404);
          }
          return res.writeHead(204).end();
        }
        if (req.method === 'GET' && p === '/asterisk/info') return json({ system: { version: '20.99.0-fake' } });
        if (req.method === 'GET' && p === '/endpoints/PJSIP') return json(fake.endpoints.map((e) => ({ technology: 'PJSIP', resource: e.resource, state: e.state })));
        if (req.method === 'POST' && p === '/channels') return json({ id: query.channelId, state: 'Down' });
        if (req.method === 'POST' && p === '/bridges') return json({ id: `br-${query.name}` });
        if (req.method === 'POST' && /\/play$/.test(p)) return json({ id: query.playbackId });
        if (req.method === 'GET' && /^\/recordings\/stored\/.+\/file$/.test(p)) return res.writeHead(200, { 'Content-Type': 'audio/wav' }).end(Buffer.from('RIFFfakewav'));
        return res.writeHead(204).end();
      });
    });
    const wss = new WebSocketServer({ noServer: true });
    ariServer.on('upgrade', (req, socket, head) => {
      if (req.headers.authorization !== expectedAuth || !req.url.startsWith('/ari/events?app=omniguard')) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        fake.sockets.add(ws);
        ws.on('close', () => fake.sockets.delete(ws));
      });
    });
    ariServer.listen(0, '127.0.0.1', () => {
      ariBase = `http://127.0.0.1:${ariServer.address().port}`;
      resolve();
    });
  });

// ---- API ----
let server;
let base;
before(async () => {
  await startFake();
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const h = req.headers['x-test-user'];
    if (h) req.user = buildUser(loadUser(Number(h)));
    next();
  });
  app.use('/api/devices', devicesRouter);
  app.use('/api/alarms', alarmsRouter);
  app.use('/api/telephony', telephonyRouter);
  app.use('/api/me', meSipRouter);
  app.use('/api/calls', callsRouter);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  stopTelephony();
  for (const s of fake.sockets) s.terminate();
  await new Promise((r) => server.close(r));
  await new Promise((r) => ariServer.close(r));
});

async function call(method, url, body, who = 'admin', extraHeaders = {}) {
  const raw = Buffer.isBuffer(body);
  const r = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}), ...(who ? { 'x-test-user': String(U[who]) } : {}), ...extraHeaders },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  const buf = Buffer.from(await r.arrayBuffer());
  let data = null;
  try {
    data = JSON.parse(buf.toString());
  } catch {
    /* binario */
  }
  return { status: r.status, data, text: buf.toString('utf8'), buf };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 6000, label = 'condición') {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout esperando ${label}`);
    await sleep(25);
  }
}

/** WAV PCM 16 bits de prueba (seno). */
function sineWav({ rate = 16000, channels = 2, seconds = 0.5, bits = 16 } = {}) {
  const frames = Math.round(rate * seconds);
  const bytes = bits / 8;
  const data = Buffer.alloc(frames * channels * bytes);
  for (let i = 0; i < frames; i++) {
    const v = Math.sin((2 * Math.PI * 440 * i) / rate);
    for (let c = 0; c < channels; c++) {
      const o = (i * channels + c) * bytes;
      if (bits === 16) data.writeInt16LE(Math.round(v * 12000), o);
      else if (bits === 8) data[o] = Math.round(v * 60) + 128;
      else data.writeIntLE(Math.round(v * 3e6), o, 3);
    }
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * channels * bytes, 28);
  h.writeUInt16LE(channels * bytes, 32);
  h.writeUInt16LE(bits, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

// =====================================================================================================================
test('conversión WAV: 16 kHz estéreo -> 8 kHz mono 16 bits; rechaza lo que no es PCM', () => {
  const out = convertWav(sineWav({ rate: 16000, channels: 2, seconds: 0.5 }));
  const p = parseWav(out.buffer);
  assert.deepEqual([p.channels, p.rate, p.bits, p.format], [1, 8000, 16, 1]);
  assert.ok(Math.abs(out.durationMs - 500) <= 5, `duración ${out.durationMs}`);
  assert.equal(parseWav(convertWav(sineWav({ rate: 44100, channels: 1, bits: 24 })).buffer).rate, 8000);
  assert.equal(parseWav(convertWav(sineWav({ rate: 8000, channels: 1, bits: 8 })).buffer).bits, 16);
  assert.ok(buildWav(new Int16Array(100)).length === 44 + 200);
  const float = sineWav();
  float.writeUInt16LE(3, 20); // IEEE float
  assert.throws(() => convertWav(float), WavError);
  assert.throws(() => convertWav(Buffer.from('no es un wav'.repeat(10))), WavError);
});

test('la telefonía viene deshabilitada y la configuración nunca devuelve la contraseña de ARI', async () => {
  assert.equal(getSettings().enabled, false);
  assert.equal(publicStatus().connected, false);
  assert.equal((await call('GET', '/api/telephony/settings', undefined, 'ana')).status, 403);
  assert.equal((await call('PUT', '/api/telephony/settings', { enabled: true }, 'ana')).status, 403);
  const bad = await call('PUT', '/api/telephony/settings', { ariUrl: 'ftp://x' });
  assert.equal(bad.status, 400);
  const g = await call('GET', '/api/telephony/settings');
  assert.equal(g.status, 200);
  assert.equal('ariPassword' in g.data, false);
  assert.equal(g.data.hasAriPassword, false);
  assert.equal(g.data.sipPort, 5060);
  assert.equal(g.data.wssPort, 8089);
  // cualquier usuario autenticado ve el estado
  const st = await call('GET', '/api/telephony/status', undefined, 'ana');
  assert.equal(st.status, 200);
  assert.equal(st.data.enabled, false);
});

test('prueba de conexión, conexión al ARI falso, empuje de endpoints y borrado de los propios obsoletos', async () => {
  // Un id propio obsoleto (de una ejecución anterior) debe borrarse; los objetos ajenos (PoC) no.
  db.prepare(`INSERT INTO meta(key, value) VALUES ('telephony_pushed', ?)`).run(JSON.stringify(['zz999']));
  fake.objects.add('endpoint/zz999').add('aor/zz999').add('auth/zz999');
  const t = await call('POST', '/api/telephony/test', { ariUrl: ariBase, ariUser: 'omniguard', ariPassword: 'incorrecta' });
  assert.equal(t.data.ok, false);
  const t2 = await call('POST', '/api/telephony/test', { ariUrl: ariBase, ariUser: 'omniguard', ariPassword: ARI_PASS });
  assert.deepEqual([t2.data.ok, t2.data.version], [true, '20.99.0-fake']);

  const put = await call('PUT', '/api/telephony/settings', {
    enabled: true, ariUrl: ariBase, ariUser: 'omniguard', ariPassword: ARI_PASS, publicHost: '10.0.0.5', certFingerprint: 'AA:'.repeat(31) + 'AA', soundsDirLocal: SOUNDS,
    soundsDirAsterisk: '/mnt/c/test/sip-sounds',
  });
  assert.equal(put.status, 200, put.text);
  assert.equal('ariPassword' in put.data, false);
  assert.equal(put.data.hasAriPassword, true);
  assert.ok(!put.text.includes(ARI_PASS));
  const stored = db.prepare(`SELECT value FROM meta WHERE key = 'telephony_settings'`).get().value;
  assert.ok(!stored.includes(ARI_PASS), 'la contraseña de ARI debe guardarse cifrada');
  assert.equal(getSettings().ariPassword, ARI_PASS);

  await waitFor(() => publicStatus().connected, 6000, 'conexión ARI');
  assert.equal(publicStatus().asteriskVersion, '20.99.0-fake');
  // «conectado» se informa recién con las extensiones cargadas (el teléfono registra en ese momento).
  assert.ok(fake.find('PUT', /\/endpoint\/20\d\d$/).length >= 4, 'extensiones antes que connected');
  assert.equal(fake.find('GET', /^\/endpoints\/PJSIP$/).length >= 1, true);
  assert.ok(sent('telephony:status', (e) => e.payload.connected).every((e) => e.afterPuts >= 4));
  await waitFor(() => fake.find('DELETE', /\/endpoint\/zz999$/).length, 5000, 'borrado del obsoleto');
  assert.equal(fake.authFailures >= 1, true); // la prueba con contraseña incorrecta
  // endpoints de los usuarios (WebRTC) empujados: auth + aor + endpoint por usuario activo
  for (const n of ['admin', 'ana', 'bruno', 'carl']) {
    const ext = db.prepare('SELECT sip_extension AS e FROM users WHERE id = ?').get(U[n]).e;
    assert.match(ext, /^20\d\d$/, `${n}: ${ext}`);
    const ep = fake.find('PUT', new RegExp(`/endpoint/${ext}$`))[0];
    assert.ok(ep, `endpoint de ${n}`);
    const f = Object.fromEntries(ep.body.fields.map((x) => [x.attribute, x.value]));
    assert.deepEqual([f.webrtc, f.transport, f.context, f.media_encryption, f.allow], ['yes', 'transport-wss', 'omniguard', 'dtls', 'ulaw,alaw']);
  }
  const exts = new Set(db.prepare('SELECT sip_extension AS e FROM users').all().map((r) => r.e));
  assert.equal(exts.size, 4, 'extensiones únicas');
  // borrado del obsoleto propio y respeto de los objetos ajenos
  assert.equal(fake.find('DELETE', /\/endpoint\/zz999$/).length, 1);
  assert.equal(fake.find('DELETE', /test-2001|op-1/).length, 0);
  assert.ok(fake.objects.has('endpoint/test-2001') && fake.objects.has('endpoint/op-1'));
  assert.ok(!fake.objects.has('endpoint/zz999'));
});

let alarmId;
let intercomId;
let sipSecret;
test('alta de intercomunicador: validaciones, secreto SIP una sola vez y empuje a Asterisk', async () => {
  alarmId = (await call('POST', '/api/alarms', { name: 'Llamada de portería', priority: 3 })).data.id;
  assert.ok(alarmId);
  const noName = await call('POST', '/api/devices', { category: 'intercom', config: { extension: '1001' } });
  assert.equal(noName.status, 400);
  const badExt = await call('POST', '/api/devices', { name: 'X', category: 'intercom', config: { extension: '1' } });
  assert.equal(badExt.status, 400);
  const clash = await call('POST', '/api/devices', { name: 'X', category: 'intercom', config: { extension: db.prepare('SELECT sip_extension AS e FROM users WHERE id = ?').get(U.ana).e } });
  assert.equal(clash.status, 400, 'la extensión choca con un usuario');
  const badDoor = await call('POST', '/api/devices', { name: 'X', category: 'intercom', config: { extension: '1001', door: { mode: 'dtmf', dtmf: 'zz' } } });
  assert.equal(badDoor.status, 400);

  // Sin campos MQTT; solo name, category y config.
  const r = await call('POST', '/api/devices', {
    name: 'Portería', location: 'Entrada', category: 'intercom',
    config: { extension: '1001', door: { mode: 'dtmf', dtmf: '#1' }, alarmId, ring: { mode: 'everyone' }, cameraId: null },
  });
  assert.equal(r.status, 201, r.text);
  intercomId = r.data.id;
  sipSecret = r.data.sipSecretPlain;
  assert.equal(sipSecret.length, 24);
  assert.equal(r.data.category, 'intercom');
  assert.equal(r.data.config.extension, '1001');
  assert.equal(r.data.config.hasSipSecret, true);
  assert.equal('sipSecret' in r.data.config, false);
  assert.ok(!r.text.replace(`"sipSecretPlain":"${sipSecret}"`, '').includes(sipSecret));
  // GET nunca devuelve el secreto
  const g = await call('GET', `/api/devices/${intercomId}`);
  assert.ok(!g.text.includes(sipSecret));
  assert.equal(g.data.config.hasSipSecret, true);
  assert.ok(!(await call('GET', '/api/devices')).text.includes(sipSecret));

  await waitFor(() => fake.find('PUT', /\/endpoint\/1001$/).length, 4000, 'endpoint 1001');
  const auth = fake.find('PUT', /\/auth\/1001$/)[0];
  const af = Object.fromEntries(auth.body.fields.map((x) => [x.attribute, x.value]));
  assert.equal(af.password, sipSecret);
  assert.equal(af.username, '1001');
  const ep = Object.fromEntries(fake.find('PUT', /\/endpoint\/1001$/)[0].body.fields.map((x) => [x.attribute, x.value]));
  assert.deepEqual([ep.transport, ep.context, ep.dtmf_mode, ep.rtp_symmetric, ep.disallow, ep.allow, ep.direct_media], ['transport-udp', 'omniguard', 'rfc4733', 'yes', 'all', 'ulaw,alaw', 'no']);
  const aor = Object.fromEntries(fake.find('PUT', /\/aor\/1001$/)[0].body.fields.map((x) => [x.attribute, x.value]));
  assert.deepEqual([aor.max_contacts, aor.remove_existing, aor.qualify_frequency], ['1', 'yes', '30']);

  // regenerar contraseña: manage_telephony y se devuelve una sola vez
  assert.equal((await call('POST', `/api/devices/${intercomId}/sip-secret`, {}, 'ana')).status, 403);
  const rg = await call('POST', `/api/devices/${intercomId}/sip-secret`, {});
  assert.equal(rg.status, 200);
  assert.equal(rg.data.sipSecretPlain.length, 24);
  assert.notEqual(rg.data.sipSecretPlain, sipSecret);
  sipSecret = rg.data.sipSecretPlain;
  assert.ok(db.prepare(`SELECT 1 FROM audit_log WHERE action = 'sip_secret_regenerated'`).get());
  await waitFor(() => fake.find('PUT', /\/auth\/1001$/).some((x) => x.body.fields.some((f) => f.value === sipSecret)), 4000, 'nuevo secreto empujado');

  // contraseña escrita por el usuario: se valida, no se devuelve y se empuja tal cual
  const url = `/api/devices/${intercomId}/sip-secret`;
  for (const password of ['corta', 'con espacio 1', 'contraseña-1', 'x'.repeat(65), 12345678])
    assert.equal((await call('POST', url, { password })).status, 400, String(password));
  assert.equal((await call('POST', url, { password: 'Porteria!2026' }, 'ana')).status, 403);
  const own = await call('POST', url, { password: 'Porteria!2026' });
  assert.equal(own.status, 200);
  assert.ok(!own.text.includes('Porteria!2026') && !('sipSecretPlain' in own.data));
  assert.ok(!db.prepare(`SELECT detail FROM audit_log WHERE action = 'sip_secret_regenerated' ORDER BY id DESC`).get().detail.includes('Porteria!2026'));
  await waitFor(() => fake.find('PUT', /\/auth\/1001$/).some((x) => x.body.fields.some((f) => f.value === 'Porteria!2026')), 4000, 'contraseña propia empujada');
  sipSecret = 'Porteria!2026';
});

test('alta de intercomunicador con contraseña SIP propia', async () => {
  const alta = (extension, sipPassword) => call('POST', '/api/devices', { name: 'Garaje', category: 'intercom', config: { extension }, sipPassword });
  assert.equal((await alta('1002', 'corta')).status, 400);
  assert.equal((await alta('10021002', '10021002')).status, 400, 'igual a la extensión');
  const r = await alta('1002', 'Garaje#2026');
  assert.equal(r.status, 201, r.text);
  assert.ok(!r.text.includes('Garaje#2026') && !('sipSecretPlain' in r.data));
  assert.equal(r.data.config.hasSipSecret, true);
  await waitFor(() => fake.find('PUT', /\/auth\/1002$/).some((x) => x.body.fields.some((f) => f.value === 'Garaje#2026')), 4000, 'auth 1002');
  assert.equal((await call('DELETE', `/api/devices/${r.data.id}`)).status, 200);
});

test('registro SIP <-> estado online/offline del dispositivo', async () => {
  const st = (id) => db.prepare('SELECT status FROM devices WHERE id = ?').get(id).status;
  const seen = [];
  const h = (e) => seen.push(e);
  bus.on('device:status', h);
  fake.emit({ type: 'ContactStatusChange', contact_info: { aor: '1001', contact_status: 'Reachable' }, endpoint: { technology: 'PJSIP', resource: '1001', state: 'online' } });
  await waitFor(() => st(intercomId) === 'online', 3000, 'intercom online');
  assert.ok(seen.some((e) => e.deviceId === intercomId && e.status === 'online'));
  assert.equal(publicStatus().intercoms.find((i) => i.deviceId === intercomId).registered, true);
  assert.ok(sent('telephony:status').length >= 1);
  // los operadores también se registran
  for (const n of ['ana', 'bruno', 'carl', 'admin']) {
    const ext = db.prepare('SELECT sip_extension AS e FROM users WHERE id = ?').get(U[n]).e;
    fake.emit({ type: 'ContactStatusChange', contact_info: { contact_status: 'Reachable' }, endpoint: { technology: 'PJSIP', resource: ext, state: 'online' } });
  }
  fake.emit({ type: 'EndpointStateChange', endpoint: { technology: 'PJSIP', resource: '1001', state: 'offline' } });
  await waitFor(() => st(intercomId) === 'offline', 3000, 'intercom offline');
  fake.emit({ type: 'EndpointStateChange', endpoint: { technology: 'PJSIP', resource: '1001', state: 'online' } });
  await waitFor(() => st(intercomId) === 'online', 3000, 'intercom online otra vez');
  bus.off('device:status', h);
  const s = await call('GET', '/api/telephony/status', undefined, 'ana');
  assert.equal(s.data.connected, true);
  assert.equal(s.data.intercoms[0].extension, '1001');
  assert.deepEqual(Object.keys(s.data.myPhone).sort(), ['extension', 'registered']);
  assert.equal(s.data.myPhone.registered, true);
  // El watchdog MQTT no debe marcar offline a un intercomunicador sin health: lo verifica la consulta (category != 'intercom').
  const src = fs.readFileSync(new URL('../src/mqtt.js', import.meta.url), 'utf8');
  assert.match(src, /category != 'intercom'/);
});

test('ensureUserSip: si el secreto guardado no se puede descifrar se regenera', async () => {
  const { ensureUserSip } = await import('../src/services/telephony/provisioning.js');
  const before = ensureUserSip(U.carl);
  db.prepare('UPDATE users SET sip_secret = ? WHERE id = ?').run('v1:basura-no-descifrable', U.carl);
  const after = ensureUserSip(U.carl);
  assert.equal(after.extension, before.extension);
  assert.equal(after.secret.length, 24);
  assert.notEqual(after.secret, before.secret);
  assert.equal(ensureUserSip(U.carl).secret, after.secret, 'queda estable tras regenerar');
});

test('/api/me/sip: solo los datos del propio usuario', async () => {
  const a = await call('GET', '/api/me/sip', undefined, 'ana');
  const b = await call('GET', '/api/me/sip', undefined, 'bruno');
  assert.equal(a.status, 200);
  assert.equal(a.data.enabled, true);
  const extA = db.prepare('SELECT sip_extension AS e FROM users WHERE id = ?').get(U.ana).e;
  const extB = db.prepare('SELECT sip_extension AS e FROM users WHERE id = ?').get(U.bruno).e;
  assert.equal(a.data.authUser, extA);
  assert.equal(b.data.authUser, extB);
  assert.notEqual(extA, extB);
  assert.equal(a.data.wsUrl, 'wss://10.0.0.5:8089/ws');
  assert.equal(a.data.sipUri, `sip:${extA}@10.0.0.5`);
  assert.equal(a.data.password.length, 24);
  assert.notEqual(a.data.password, b.data.password);
  assert.equal(a.data.displayName, 'ana');
  assert.equal(a.data.certFingerprint, 'aa'.repeat(32));
  assert.deepEqual(a.data.iceServers, []);
  assert.ok(!a.text.includes(b.data.password));
  assert.equal((await call('GET', '/api/me/sip', undefined, null)).status === 200, false); // sin sesión no hay req.user
  // nunca se audita
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE detail LIKE ?`).get(`%${a.data.password}%`).n, 0);
});

// ---- llamadas ----
const callRow = (id) => db.prepare('SELECT * FROM calls WHERE id = ?').get(id);
const extOf = (n) => db.prepare('SELECT sip_extension AS e FROM users WHERE id = ?').get(U[n]).e;
let seq = 0;
async function incoming(from = '1001') {
  const ch = `ch-in-${++seq}`;
  const before = db.prepare('SELECT COALESCE(MAX(id),0) AS m FROM calls').get().m;
  fake.emit({ type: 'StasisStart', application: 'omniguard', args: ['in', '100'], channel: { id: ch, name: `PJSIP/${from}-0000000${seq}`, caller: { number: from }, state: 'Ring' } });
  const row = await waitFor(() => db.prepare('SELECT * FROM calls WHERE id > ? ORDER BY id LIMIT 1').get(before), 4000, 'fila de llamada');
  return { ch, id: row.id };
}

/** Registra / desregistra el softphone de usuarios (el timbrado exige solo softphone registrado, no socket conectado). */
async function setReg(names, on) {
  for (const n of names) fake.emit({ type: 'EndpointStateChange', endpoint: { technology: 'PJSIP', resource: extOf(n), state: on ? 'online' : 'offline' } });
  await sleep(120);
}

test('llamada entrante: fila calls, intercom:call, alarma, timbrado solo a operadores con softphone registrado', async () => {
  connectedUserIds().forEach((id) => userDisconnected(id));
  userConnected(U.ana);
  await setReg(['ana', 'bruno'], true); // bruno suena aunque su socket no esté conectado
  await setReg(['carl', 'admin'], false); // sin softphone registrado: no suenan
  emitted.length = 0;
  const fired = [];
  const h = (e) => fired.push(e);
  bus.on('intercom:call', h);
  const c = await incoming();
  await waitFor(() => fake.find('POST', /^\/channels$/).length >= 2, 4000, 'originate a operadores');
  bus.off('intercom:call', h);

  const row = callRow(c.id);
  assert.deepEqual([row.direction, row.status, row.device_id], ['in', 'ringing', intercomId]);
  assert.deepEqual(fired, [{ deviceId: intercomId, callId: c.id, depth: 0 }]);
  assert.ok(fake.find('POST', new RegExp(`^/channels/${c.ch}/ring$`)).length === 1, 'ring al intercomunicador');
  // alarma activada con origen intercom
  const ev = db.prepare(`SELECT * FROM alarm_events WHERE alarm_id = ?`).get(alarmId);
  assert.ok(ev);
  assert.equal(ev.source, 'intercom');
  assert.equal(ev.device_id, intercomId);
  assert.equal(row.alarm_event_id, ev.id);
  // originate: solo ana y bruno
  const og = fake.find('POST', /^\/channels$/, (r) => r.query.appArgs === `ring,${c.id}`);
  assert.deepEqual(og.map((r) => r.query.endpoint).sort(), [`PJSIP/${extOf('ana')}`, `PJSIP/${extOf('bruno')}`].sort());
  for (const r of og) {
    assert.equal(r.query.app, 'omniguard');
    assert.equal(r.query.callerId, 'Portería <1001>');
    assert.equal(r.query.timeout, '30');
    assert.deepEqual(r.body.variables, { 'PJSIP_HEADER(add,X-OmniGuard-Call)': String(c.id) });
  }
  // socket
  const inc = sent('call:incoming');
  assert.equal(inc.length, 1);
  assert.deepEqual(inc[0].rooms.sort(), [toUser('ana'), toUser('bruno')].sort());
  assert.deepEqual(inc[0].payload.from, { type: 'device', id: intercomId, name: 'Portería', extension: '1001', location: 'Entrada' });
  assert.equal(inc[0].payload.callId, c.id);
  assert.equal(inc[0].payload.direction, 'in');
  assert.equal(inc[0].payload.doorAvailable, true);
  assert.equal(inc[0].payload.alarmEventId, ev.id);
  assert.ok(inc[0].payload.startedAt);
  assert.ok(db.prepare(`SELECT 1 FROM calls WHERE id = ?`).get(c.id));

  // contesta ana: bridge con ambos, se cuelga el intento de bruno, answered_by
  fake.emit({ type: 'StasisStart', args: ['ring', String(c.id)], channel: { id: `og-${c.id}-${U.ana}`, name: `PJSIP/${extOf('ana')}-00000001` } });
  await waitFor(() => callRow(c.id).status === 'answered', 4000, 'llamada contestada');
  const a = callRow(c.id);
  assert.equal(a.answered_by, U.ana);
  assert.ok(a.answered_at);
  // El estado cambia antes de que terminen los pedidos a Asterisk: se los espera.
  await waitFor(
    () => fake.find('POST', /\/bridges\/br-call-\d+\/addChannel$/).length > 0 && fake.find('DELETE', new RegExp(`^/channels/og-${c.id}-${U.bruno}$`)).length > 0,
    4000,
    'puente y corte del otro operador'
  );
  assert.ok(fake.find('POST', new RegExp(`^/channels/${c.ch}/answer$`)).length === 1);
  const add = fake.find('POST', /\/bridges\/br-call-\d+\/addChannel$/).at(-1);
  assert.deepEqual(add.query.channel.split(',').sort(), [c.ch, `og-${c.id}-${U.ana}`].sort());
  assert.equal(fake.find('DELETE', new RegExp(`^/channels/og-${c.id}-${U.bruno}$`)).length, 1, 'cuelga al otro operador');
  assert.equal(fake.find('DELETE', new RegExp(`^/channels/og-${c.id}-${U.ana}$`)).length, 0);
  assert.equal(fake.find('POST', /\/record$/).length, 0, 'sin grabación por defecto');
  // El aviso sale cuando Asterisk responde al puente: también se lo espera.
  const answered = () => sent('call:update', (e) => e.payload.callId === c.id && e.payload.status === 'answered');
  await waitFor(() => answered().length > 0, 4000, 'aviso de llamada contestada');
  const upd = answered();
  assert.ok(upd.some((e) => e.rooms.includes(toUser('bruno'))), 'bruno se entera para cerrar su popup');
  assert.equal(upd[0].payload.answeredBy, U.ana);
  assert.equal(upd[0].payload.answeredByName, 'ana');

  // abrir puerta (DTMF): un participante sí, quien no participa no
  assert.equal((await call('POST', `/api/calls/${c.id}/open-door`, {}, 'carl')).status, 403);
  const od = await call('POST', `/api/calls/${c.id}/open-door`, {}, 'ana');
  assert.deepEqual([od.status, od.data.ok], [200, true]);
  const dtmf = fake.find('POST', new RegExp(`^/channels/${c.ch}/dtmf$`));
  assert.equal(dtmf.length, 1);
  assert.equal(dtmf[0].query.dtmf, '#1');
  const au = db.prepare(`SELECT detail FROM audit_log WHERE action = 'door_open' ORDER BY id DESC LIMIT 1`).get();
  assert.match(describeDetail('door_open', au.detail), /desde llamada de intercomunicador/);

  // /active
  const act = await call('GET', '/api/calls/active', undefined, 'ana');
  assert.equal(act.data.length, 1);
  assert.equal(act.data[0].id, c.id);
  assert.equal(act.data[0].deviceName, 'Portería');
  assert.equal((await call('GET', '/api/calls/active', undefined, 'carl')).data.length, 0);
  assert.equal((await call('GET', '/api/calls/active', undefined, 'admin')).data.length, 1);

  // el intercomunicador cuelga -> se cuelga al operador, se destruye el bridge y queda "ended"
  fake.emit({ type: 'StasisEnd', channel: { id: c.ch } });
  await waitFor(() => callRow(c.id).status === 'ended', 4000, 'llamada terminada');
  assert.ok(fake.find('DELETE', new RegExp(`^/channels/og-${c.id}-${U.ana}$`)).length === 1);
  assert.ok(fake.find('DELETE', /^\/bridges\/br-call-\d+$/).length >= 1);
  assert.ok(callRow(c.id).ended_at);
  assert.equal(typeof callRow(c.id).duration_s, 'number');
  assert.ok(sent('call:ended', (e) => e.payload.callId === c.id).length >= 1);
  // sin llamadas activas y open-door ya no aplica
  assert.equal((await call('POST', `/api/calls/${c.id}/open-door`, {}, 'ana')).status, 409);
});

test('llamada no contestada: los operadores rechazan -> perdida; el intercomunicador cuelga -> perdida; ring vencido -> perdida', async () => {
  // todos rechazan
  let c = await incoming();
  await waitFor(() => fake.find('POST', /^\/channels$/, (r) => r.query.appArgs === `ring,${c.id}`).length === 2, 4000, 'originate');
  fake.emit({ type: 'ChannelDestroyed', cause: 21, channel: { id: `og-${c.id}-${U.ana}` } });
  assert.equal(callRow(c.id).status, 'ringing');
  fake.emit({ type: 'ChannelDestroyed', cause: 21, channel: { id: `og-${c.id}-${U.bruno}` } });
  await waitFor(() => callRow(c.id).status === 'missed', 4000, 'missed');
  assert.equal(callRow(c.id).reason, 'rejected');
  assert.ok(fake.find('DELETE', new RegExp(`^/channels/${c.ch}$`)).length >= 1, 'cuelga al intercomunicador');
  assert.ok(sent('call:update', (e) => e.payload.callId === c.id && e.payload.status === 'missed').length >= 1);

  // el intercomunicador cuelga mientras suena
  c = await incoming();
  await waitFor(() => fake.find('POST', /^\/channels$/, (r) => r.query.appArgs === `ring,${c.id}`).length === 2, 4000, 'originate');
  fake.emit({ type: 'StasisEnd', channel: { id: c.ch } });
  await waitFor(() => callRow(c.id).status === 'missed', 4000, 'missed por colgado');
  assert.equal(callRow(c.id).reason, 'caller_hangup');
  assert.equal(fake.find('DELETE', new RegExp(`^/channels/og-${c.id}-${U.ana}$`)).length, 1);
  assert.equal(fake.find('DELETE', new RegExp(`^/channels/og-${c.id}-${U.bruno}$`)).length, 1);

  // nadie contesta en ringSeconds (5 s mínimo)
  const put = await call('PUT', `/api/devices/${intercomId}`, { name: 'Portería', config: { ringSeconds: 5 } });
  assert.equal(put.status, 200, put.text);
  assert.equal(put.data.config.ringSeconds, 5);
  c = await incoming();
  await waitFor(() => fake.find('POST', /^\/channels$/, (r) => r.query.appArgs === `ring,${c.id}`).length === 2, 4000, 'originate');
  assert.equal(fake.find('POST', /^\/channels$/, (r) => r.query.appArgs === `ring,${c.id}`)[0].query.timeout, '5');
  await waitFor(() => callRow(c.id).status === 'missed', 9000, 'missed por tiempo');
  assert.equal(callRow(c.id).reason, 'timeout');
  await call('PUT', `/api/devices/${intercomId}`, { name: 'Portería', config: { ringSeconds: null } });
});

test('sin operadores disponibles: la llamada queda perdida de inmediato; origen desconocido: se rechaza y se audita', async () => {
  await setReg(['ana', 'bruno', 'carl', 'admin'], false);
  const c = await incoming();
  await waitFor(() => callRow(c.id).status === 'missed', 4000, 'missed');
  assert.equal(callRow(c.id).reason, 'no_operators');
  await setReg(['ana', 'bruno'], true);

  fake.emit({ type: 'StasisStart', args: ['in', '100'], channel: { id: 'ch-unk', name: 'PJSIP/9999-00000001', caller: { number: '9999' } } });
  await waitFor(() => fake.find('DELETE', /^\/channels\/ch-unk$/).length === 1, 3000, 'colgado del desconocido');
  assert.ok(db.prepare(`SELECT 1 FROM audit_log WHERE action = 'call_rejected_unknown'`).get());
});

test('apertura de puerta por salida MQTT y por puerta de control de acceso; grabación de llamadas', async () => {
  const published = [];
  setBroker({ publish: (p, cb) => (published.push(JSON.parse(p.payload.toString())), published.at(-1).topic = p.topic, cb()) });
  const relay = (await call('POST', '/api/devices', { name: 'Relé', category: 'generic', mqttUsername: 'rele1', mqttPassword: 'rele-password-1' })).data;
  const door = (await call('POST', '/api/devices', { name: 'Puerta A', category: 'access', mqttUsername: 'pa1', mqttPassword: 'puerta-password-1' })).data;
  const ic2 = await call('POST', '/api/devices', {
    name: 'Torniquete', category: 'intercom', config: { extension: '1002', door: { mode: 'output', deviceId: relay.id, output: 2 }, ring: { mode: 'users', userIds: [U.ana] } },
  });
  assert.equal(ic2.status, 201, ic2.text);
  const ic3 = await call('POST', '/api/devices', {
    name: 'Acceso', category: 'intercom', config: { extension: '1003', door: { mode: 'access_door', doorDeviceId: door.id } },
  });
  assert.equal(ic3.status, 201, ic3.text);
  await waitFor(() => fake.find('PUT', /\/endpoint\/1003$/).length, 3000, 'endpoints nuevos');
  for (const ext of ['1002', '1003']) fake.emit({ type: 'ContactStatusChange', contact_info: { contact_status: 'Reachable' }, endpoint: { technology: 'PJSIP', resource: ext, state: 'online' } });
  await call('PUT', '/api/telephony/settings', { recordCalls: true });
  await sleep(300); // reconexión

  await waitFor(() => publicStatus().connected, 5000, 'reconexión');
  for (const r of ['1002', '1003', extOf('ana'), extOf('bruno')]) fake.emit({ type: 'ContactStatusChange', contact_info: { contact_status: 'Reachable' }, endpoint: { technology: 'PJSIP', resource: r, state: 'online' } });
  await sleep(150);

  // 1002: timbra solo a ana (modo users)
  const c = await incoming('1002');
  await waitFor(() => fake.find('POST', /^\/channels$/, (r) => r.query.appArgs === `ring,${c.id}`).length, 4000, 'originate');
  assert.deepEqual(fake.find('POST', /^\/channels$/, (r) => r.query.appArgs === `ring,${c.id}`).map((r) => r.query.endpoint), [`PJSIP/${extOf('ana')}`]);
  fake.emit({ type: 'StasisStart', args: ['ring', String(c.id)], channel: { id: `og-${c.id}-${U.ana}` } });
  await waitFor(() => callRow(c.id).status === 'answered', 4000, 'contestada');
  const rec = await waitFor(() => fake.find('POST', /\/bridges\/br-call-\d+\/record$/).at(-1), 4000, 'grabación iniciada');
  assert.deepEqual([rec.query.name, rec.query.format], [`call-${c.id}`, 'wav']);
  const od = await call('POST', `/api/calls/${c.id}/open-door`, {}, 'ana');
  assert.equal(od.status, 200, od.text);
  assert.deepEqual(published.at(-1), { output: 2, action: 'pulse', topic: `omnicontrol/devices/${relay.id}/commands` });
  fake.emit({ type: 'RecordingFinished', recording: { name: `call-${c.id}`, state: 'done' } });
  await waitFor(() => callRow(c.id).recording === `call-${c.id}`, 3000, 'grabación guardada');
  const f = await call('GET', `/api/calls/${c.id}/recording`, undefined, 'admin');
  assert.equal(f.status, 200);
  assert.equal(f.text, 'RIFFfakewav');
  assert.equal((await call('GET', `/api/calls/${c.id}/recording`, undefined, 'ana')).status, 403);
  assert.equal((await call('POST', `/api/calls/${c.id}/hangup`, {}, 'ana')).status, 200);
  await waitFor(() => callRow(c.id).status === 'ended', 3000, 'colgada');

  // 1003: puerta de control de acceso
  published.length = 0;
  const c3 = await incoming('1003');
  await waitFor(() => fake.find('POST', /^\/channels$/, (r) => r.query.appArgs === `ring,${c3.id}`).length, 4000, 'originate');
  fake.emit({ type: 'StasisStart', args: ['ring', String(c3.id)], channel: { id: `og-${c3.id}-${U.bruno}` } });
  await waitFor(() => callRow(c3.id).status === 'answered', 4000, 'contestada 1003');
  const od3 = await call('POST', `/api/calls/${c3.id}/open-door`, {}, 'bruno');
  assert.equal(od3.status, 200, od3.text);
  assert.equal(published.length, 1);
  assert.equal(published[0].action, 'pulse');
  assert.ok(db.prepare(`SELECT 1 FROM access_card_events WHERE device_id = ? AND kind = 'manual' AND action = 'open'`).get(door.id));
  await call('POST', `/api/calls/${c3.id}/hangup`, {}, 'admin');
  await waitFor(() => callRow(c3.id).status === 'ended', 3000, 'colgada 1003');
  await call('PUT', '/api/telephony/settings', { recordCalls: false });
});

test('llamadas salientes e internas desde la app: privilegio make_calls, directorio y destinos', async () => {
  await sleep(300);
  await waitFor(() => publicStatus().connected, 5000, 'conexión');
  for (const n of ['ana', 'bruno', 'carl']) fake.emit({ type: 'ContactStatusChange', contact_info: { contact_status: 'Reachable' }, endpoint: { technology: 'PJSIP', resource: extOf(n), state: 'online' } });
  fake.emit({ type: 'ContactStatusChange', contact_info: { contact_status: 'Reachable' }, endpoint: { technology: 'PJSIP', resource: '1001', state: 'online' } });
  await sleep(150);
  emitted.length = 0;
  const dial = async (who, number) => {
    const ch = `ch-out-${++seq}`;
    const before = db.prepare('SELECT COALESCE(MAX(id),0) AS m FROM calls').get().m;
    fake.emit({ type: 'StasisStart', args: ['in', number], channel: { id: ch, name: `PJSIP/${extOf(who)}-0000000${seq}`, caller: { number: extOf(who) } } });
    const row = await waitFor(() => db.prepare('SELECT * FROM calls WHERE id > ? ORDER BY id LIMIT 1').get(before), 4000, 'fila');
    return { ch, id: row.id };
  };

  // sin privilegio -> failed 'forbidden'
  assert.equal((await call('GET', '/api/calls/directory', undefined, 'carl')).status, 403);
  const f = await dial('carl', '1001');
  await waitFor(() => callRow(f.id).status === 'failed', 3000, 'forbidden');
  assert.equal(callRow(f.id).reason, 'forbidden');
  assert.ok(fake.find('DELETE', new RegExp(`^/channels/${f.ch}$`)).length === 1);
  assert.ok(sent('call:update', (e) => e.payload.callId === f.id && e.payload.reason === 'forbidden' && e.rooms.includes(toUser('carl'))).length >= 1);

  // número inexistente -> not_found
  const nf = await dial('ana', '5555');
  await waitFor(() => callRow(nf.id).status === 'failed', 3000, 'not_found');
  assert.equal(callRow(nf.id).reason, 'not_found');

  // a un intercomunicador
  const o = await dial('ana', '1001');
  await waitFor(() => fake.find('POST', /^\/channels$/, (r) => r.query.appArgs === `ring,${o.id}`).length, 3000, 'originate saliente');
  const og = fake.find('POST', /^\/channels$/, (r) => r.query.appArgs === `ring,${o.id}`)[0];
  assert.equal(og.query.endpoint, 'PJSIP/1001');
  assert.equal(og.query.callerId, `ana <${extOf('ana')}>`);
  assert.deepEqual([callRow(o.id).direction, callRow(o.id).from_user_id, callRow(o.id).device_id], ['out', U.ana, intercomId]);
  const ringing = sent('call:update', (e) => e.payload.callId === o.id && e.payload.status === 'ringing');
  assert.equal(ringing.length, 1);
  assert.equal(ringing[0].payload.direction, 'out');
  assert.deepEqual(ringing[0].rooms, [toUser('ana')]);
  fake.emit({ type: 'StasisStart', args: ['ring', String(o.id)], channel: { id: og.query.channelId } });
  await waitFor(() => callRow(o.id).status === 'answered', 3000, 'contestada');
  const add = fake.find('POST', /\/bridges\/br-call-\d+\/addChannel$/).at(-1);
  assert.deepEqual(add.query.channel.split(',').sort(), [o.ch, og.query.channelId].sort());
  // abrir puerta por DTMF hacia el canal del intercomunicador (extremo llamado)
  assert.equal((await call('POST', `/api/calls/${o.id}/open-door`, {}, 'ana')).status, 200);
  assert.equal(fake.find('POST', new RegExp(`^/channels/${og.query.channelId}/dtmf$`)).length, 1);
  assert.equal((await call('POST', `/api/calls/${o.id}/hangup`, {}, 'ana')).status, 200);
  await waitFor(() => callRow(o.id).status === 'ended', 3000, 'colgada');

  // interna a otro operador
  emitted.length = 0;
  const i = await dial('ana', extOf('bruno'));
  await waitFor(() => fake.find('POST', /^\/channels$/, (r) => r.query.appArgs === `ring,${i.id}`).length, 3000, 'originate interno');
  assert.equal(callRow(i.id).direction, 'internal');
  assert.equal(callRow(i.id).to_user_id, U.bruno);
  const inc = sent('call:incoming', (e) => e.payload.callId === i.id);
  assert.equal(inc.length, 1);
  assert.deepEqual(inc[0].rooms, [toUser('bruno')]);
  assert.equal(inc[0].payload.from.type, 'user');
  assert.equal(inc[0].payload.from.name, 'ana');
  assert.equal(inc[0].payload.direction, 'internal');
  fake.emit({ type: 'StasisEnd', channel: { id: i.ch } }); // ana cancela
  await waitFor(() => callRow(i.id).status === 'missed', 3000, 'cancelada');

  // directorio e historial
  const dir = await call('GET', '/api/calls/directory', undefined, 'ana');
  assert.equal(dir.status, 200);
  assert.deepEqual(Object.keys(dir.data.intercoms[0]).sort(), ['cameraId', 'deviceId', 'extension', 'location', 'name', 'registered']);
  assert.deepEqual(Object.keys(dir.data.users[0]).sort(), ['extension', 'fullName', 'online', 'registered', 'userId']);
  userConnected(U.bruno);
  assert.ok((await call('GET', '/api/calls/directory', undefined, 'ana')).data.users.find((u) => u.userId === U.bruno).online);
  const hist = await call('GET', '/api/calls?limit=50', undefined, 'ana');
  assert.ok(hist.data.length >= 3);
  for (const r of hist.data) {
    for (const k of ['id', 'direction', 'status', 'deviceId', 'deviceName', 'fromUserId', 'fromName', 'toUserId', 'toName', 'number', 'answeredBy', 'answeredByName', 'alarmEventId', 'startedAt', 'answeredAt', 'endedAt', 'durationS', 'hasRecording'])
      assert.ok(k in r, `falta ${k}`);
  }
  assert.ok(hist.data.every((r) => [r.fromUserId, r.toUserId, r.answeredBy].includes(U.ana)), 'un operador solo ve las propias');
  const all = await call('GET', '/api/calls?limit=500', undefined, 'admin');
  assert.ok(all.data.length > hist.data.length);
  assert.equal((await call('GET', '/api/calls?status=missed', undefined, 'admin')).data.every((r) => r.status === 'missed'), true);
  assert.equal((await call('GET', '/api/calls?status=zzz', undefined, 'admin')).status, 400);
});

test('megafonía: biblioteca de audios y acción play_audio', async () => {
  // subida de audios: WAV crudo con ?name=, solo WAV PCM, solo manage_telephony
  const wav = sineWav({ rate: 16000, channels: 2, seconds: 1 });
  assert.equal((await call('POST', '/api/telephony/sounds?name=Aviso', wav, 'ana', { 'Content-Type': 'audio/wav' })).status, 403);
  assert.equal((await call('POST', '/api/telephony/sounds?name=Malo', Buffer.from('mp3 falso'.repeat(20)), 'admin', { 'Content-Type': 'audio/wav' })).status, 400);
  assert.equal((await call('POST', '/api/telephony/sounds', wav, 'admin', { 'Content-Type': 'audio/wav' })).status, 400, 'nombre obligatorio');
  const up = await call('POST', '/api/telephony/sounds?name=Evacuaci%C3%B3n', wav, 'admin', { 'Content-Type': 'audio/wav' });
  assert.equal(up.status, 201, up.text);
  assert.equal(up.data.name, 'Evacuación');
  assert.ok(Math.abs(up.data.durationMs - 1000) <= 5);
  const sound = up.data.id;
  const stored = parseWav(fs.readFileSync(path.join(SOUNDS, `${sound}.wav`)));
  assert.deepEqual([stored.rate, stored.channels, stored.bits], [8000, 1, 16]);
  assert.deepEqual((await call('GET', '/api/telephony/sounds', undefined, 'ana')).data.map((s) => s.name), ['Evacuación']);
  const file = await call('GET', `/api/telephony/sounds/${sound}/file`, undefined, 'ana');
  assert.equal(file.status, 200);
  assert.equal(file.buf.subarray(0, 4).toString(), 'RIFF');
  // JSON base64
  const j = await call('POST', '/api/telephony/sounds', { name: 'Aviso JSON', data: wav.toString('base64') }, 'admin');
  assert.equal(j.status, 201, j.text);
  assert.equal((await call('DELETE', `/api/telephony/sounds/${j.data.id}`, undefined, 'admin')).status, 200);
  assert.ok(!fs.existsSync(path.join(SOUNDS, `${j.data.id}.wav`)));

  // zona de megafonía
  const z = await call('POST', '/api/devices', { name: 'Patio', category: 'intercom', config: { extension: '1004', paging: true } });
  assert.equal(z.status, 201, z.text);
  await waitFor(() => fake.find('PUT', /\/endpoint\/1004$/).length, 3000, 'endpoint 1004');
  fake.emit({ type: 'ContactStatusChange', contact_info: { contact_status: 'Reachable' }, endpoint: { technology: 'PJSIP', resource: '1004', state: 'online' } });
  await sleep(100);

  assert.ok(validateAction({ type: 'play_audio', deviceIds: [z.data.id], soundId: sound, repeat: 2 }).value);
  assert.ok(validateAction({ type: 'play_audio', deviceIds: [99999], soundId: sound }).error);
  assert.ok(validateAction({ type: 'play_audio', deviceIds: [z.data.id], soundId: 99999 }).error);
  assert.ok(validateAction({ type: 'play_audio', deviceIds: [z.data.id], soundId: sound, repeat: 9 }).error);

  const res = await execAction({ type: 'play_audio', deviceIds: [z.data.id, intercomId], soundId: sound, repeat: 2 }, { actor: 'automatización "x"', userId: null });
  assert.match(res, /1 zona/);
  const og = fake.find('POST', /^\/channels$/, (r) => r.query.appArgs === `page,${sound},2`);
  assert.equal(og.length, 1);
  assert.equal(og[0].query.endpoint, 'PJSIP/1004');
  assert.deepEqual(og[0].body.variables, { 'PJSIP_HEADER(add,Call-Info)': 'answer-after=0' });
  const callId = db.prepare(`SELECT id FROM calls WHERE direction = 'page' ORDER BY id DESC LIMIT 1`).get().id;
  assert.equal(callRow(callId).status, 'ringing');
  fake.emit({ type: 'StasisStart', args: ['page', String(sound), '2'], channel: { id: og[0].query.channelId } });
  await waitFor(() => fake.find('POST', /\/play$/).length === 1, 3000, 'reproducción');
  const play = fake.find('POST', /\/play$/)[0];
  assert.equal(play.query.media, Array(2).fill(`sound:/mnt/c/test/sip-sounds/${sound}`).join(','));
  assert.equal(callRow(callId).status, 'answered');
  fake.emit({ type: 'PlaybackFinished', playback: { id: play.query.playbackId } });
  await waitFor(() => callRow(callId).status === 'ended', 3000, 'fin de la megafonía');
  assert.ok(fake.find('DELETE', new RegExp(`^/channels/${og[0].query.channelId}$`)).length >= 1);
  assert.ok(db.prepare(`SELECT 1 FROM audit_log WHERE action = 'page_played'`).get());

  // endpoint manual (make_calls)
  assert.equal((await call('POST', '/api/telephony/page', { deviceIds: [z.data.id], soundId: sound }, 'carl')).status, 403);
  const man = await call('POST', '/api/telephony/page', { deviceIds: [z.data.id, intercomId], soundId: sound, repeat: 1 }, 'ana');
  assert.equal(man.status, 200, man.text);
  assert.deepEqual(man.data.results.map((r) => r.ok), [true, false]);
  assert.equal((await call('POST', '/api/telephony/page', { deviceIds: [], soundId: sound }, 'ana')).status, 400);
  assert.equal((await call('DELETE', `/api/telephony/sounds/${sound}`, undefined, 'admin')).status, 200);
});

test('nodo «Llamar» de procedimientos, disparador, informe de llamadas y privilegios', async () => {
  const nodes = (callCfg) => [
    { key: 'start', type: 'start' },
    { key: 'c1', type: 'call', text: 'Llamar a portería', config: callCfg },
    { key: 'e1', type: 'end' },
    { key: 'e2', type: 'end' },
  ];
  const edges = [{ from: 'start', to: 'c1' }, { from: 'c1', to: 'e1', branch: 'answered' }, { from: 'c1', to: 'e2', branch: 'no_answer' }];
  const lookup = { device: () => true };
  const ok = validateGraph(nodes({ target: { type: 'device', id: intercomId }, timeoutSec: 20 }), edges, { lookup });
  assert.ok(ok.value, ok.error);
  const n = ok.value.nodes.find((x) => x.key === 'c1');
  assert.deepEqual(n.config.answers.map((a) => a.id), ['answered', 'no_answer']);
  assert.equal(n.config.timeoutSec, 20);
  assert.ok(validateGraph(nodes({ target: { type: 'extension', number: '2001' } }), edges).value);
  assert.ok(validateGraph(nodes({ target: { type: 'extension', number: 'abc' } }), edges).error);
  assert.ok(validateGraph(nodes({}), edges).error);
  assert.ok(validateGraph(nodes({ target: { type: 'device', id: 99999 } }), edges, { lookup }).error, 'intercomunicador inexistente');
  assert.ok(validateGraph(nodes({ target: { type: 'device', id: intercomId } }), edges.slice(0, 2)).error, 'faltan salidas fijas');
  assert.ok(validateGraph(nodes({ target: { type: 'device', id: intercomId } }), [...edges.slice(0, 2), { from: 'c1', to: 'e2', branch: 'otra' }]).error);

  // privilegios sembrados
  const keys = new Set(db.prepare('SELECT DISTINCT key FROM role_privileges').all().map((r) => r.key));
  assert.ok(keys.has('make_calls') && keys.has('manage_telephony'));
  assert.ok(PRIVILEGES.some((p) => p.key === 'make_calls') && PRIVILEGES.some((p) => p.key === 'manage_telephony'));
  const opRole = roleId('Operador');
  assert.ok(db.prepare('SELECT 1 FROM role_privileges WHERE role_id = ? AND key = ?').get(opRole, 'make_calls'));
  assert.equal(db.prepare('SELECT 1 FROM role_privileges WHERE role_id = ? AND key = ?').get(opRole, 'manage_telephony'), undefined);

  // informe de llamadas
  const rep = await REPORTS.calls.run({}, { limit: 100 });
  assert.ok(rep.total >= 5);
  assert.deepEqual(Object.keys(rep.rows[0]), REPORTS.calls.columns.map((c) => c.key));
  const answered = await REPORTS.calls.run({ status: 'ended', direction: 'in' }, { limit: 100 });
  assert.ok(answered.rows.length >= 1 && answered.rows.every((r) => r.direction === 'Entrante'));
  assert.ok(answered.rows.some((r) => r.answeredBy === 'ana' && r.incident.startsWith('#')));
  await assert.rejects(REPORTS.calls.run({ status: 'x' }, { limit: 10 }));
});

test('baja de intercomunicador y de usuario: se borran sus endpoints; apagar la telefonía deja los intercomunicadores sin conexión', async () => {
  const del = await call('DELETE', `/api/devices/${intercomId}`);
  assert.equal(del.status, 200);
  await waitFor(() => fake.find('DELETE', /\/endpoint\/1001$/).length >= 1, 3000, 'borrado del endpoint 1001');
  assert.ok(!fake.objects.has('endpoint/1001'));
  const off = await call('PUT', '/api/telephony/settings', { enabled: false });
  assert.equal(off.data.enabled, false);
  assert.equal(publicStatus().connected, false);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM devices WHERE category = 'intercom' AND status != 'offline'`).get().n, 0);
  assert.deepEqual((await call('GET', '/api/me/sip', undefined, 'ana')).data, { enabled: false });
});
