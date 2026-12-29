// MQTT (A2 y B2) con el servidor real: topes, tamaño por mensaje, freno de intentos, respuesta de la web y reconexión.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';
import mqtt from 'mqtt';
import mqttPacket from 'mqtt-packet';
import { createPacketScanner, createMqttGuard, MAX_PACKET } from '../src/services/mqttGuard.js';
import { createServer, sleep, waitFor, newPassword } from './_servidor-seguridad.mjs';

let srv;
let admin;
const clients = [];
const sockets = [];
const devicePw = newPassword();

function addDevices(prefix, count, cost) {
  const db = new Database(srv.dbFile);
  const hash = bcrypt.hashSync(devicePw, cost);
  const ins = db.prepare(`INSERT INTO devices(name, type, location, mqtt_username, mqtt_password_hash, status, created_at, category) VALUES (?, '', '', ?, ?, 'unknown', ?, 'generic')`);
  db.transaction(() => {
    for (let i = 0; i < count; i++) ins.run(`${prefix}${i}`, `${prefix}${i}`, hash, new Date().toISOString());
  })();
  db.close();
}
const device = (username) => {
  const db = new Database(srv.dbFile, { readonly: true });
  const row = db.prepare('SELECT id, status, last_payload FROM devices WHERE mqtt_username = ?').get(username);
  db.close();
  return row;
};

/** mqtt.js no admite elegir la IP de origen: con `from` se le entrega el socket ya armado. */
function createClient(from, opts) {
  if (!from) return mqtt.connect(`mqtt://127.0.0.1:${srv.ports.mqtt}`, opts);
  return new mqtt.MqttClient(() => net.connect({ port: srv.ports.mqtt, host: '127.0.0.1', localAddress: from }), opts);
}

/** Cliente mqtt.js. Resuelve con { ok, code, ms } al primer resultado. `from` = IP de origen de loopback. */
function tryConnect(username, password, { from, ws = false, ...opts } = {}) {
  const t0 = Date.now();
  const options = { username, password, reconnectPeriod: 0, connectTimeout: 20000, ...opts };
  const client = ws ? mqtt.connect(`ws://127.0.0.1:${srv.ports.ws}`, options) : createClient(from, options);
  clients.push(client);
  return new Promise((resolve) => {
    client.once('connect', () => resolve({ ok: true, ms: Date.now() - t0, client }));
    client.on('error', (e) => resolve({ ok: false, code: e.code, ms: Date.now() - t0, client }));
    client.once('close', () => resolve({ ok: false, ms: Date.now() - t0, client }));
  });
}

/** Socket TCP crudo. `closed` se cumple cuando el servidor lo corta. */
function rawSocket(from) {
  const socket = net.connect({ port: srv.ports.mqtt, host: '127.0.0.1', ...(from ? { localAddress: from } : {}) });
  sockets.push(socket);
  const data = [];
  socket.on('data', (d) => data.push(d));
  socket.on('error', () => {});
  const closed = new Promise((r) => socket.once('close', () => r(true)));
  return new Promise((r) => socket.once('connect', () => r({ socket, closed, data: () => Buffer.concat(data) })));
}
const within = (promise, ms) => Promise.race([promise, sleep(ms).then(() => false)]);
const connectPacket = (username) => mqttPacket.generate({ cmd: 'connect', clientId: `raw-${username}`, username, password: Buffer.from(devicePw), protocolVersion: 4, clean: true, keepalive: 30 });
const publishPacket = (id, suffix, obj) => mqttPacket.generate({ cmd: 'publish', topic: `omnicontrol/devices/${id}/${suffix}`, payload: JSON.stringify(obj), qos: 0 });

before(async () => {
  srv = await createServer('omni-mqtt-');
  await srv.start();
  admin = await srv.admin();
  addDevices('eq', 45, 12);
  addDevices('lote', 200, 4);
});

after(async () => {
  for (const c of clients) c.end(true);
  for (const s of sockets) s.destroy();
  await srv?.remove();
});

test('lector de cabeceras: trozos sueltos, varios mensajes juntos y tope', () => {
  const small = mqttPacket.generate({ cmd: 'publish', topic: 't', payload: Buffer.alloc(300), qos: 0 });
  const stream = Buffer.concat([small, mqttPacket.generate({ cmd: 'pingreq' }), small]);
  let scan = createPacketScanner();
  for (const byte of stream) assert.equal(scan(Buffer.from([byte])), true);
  scan = createPacketScanner();
  assert.equal(scan(stream), true);
  const big = mqttPacket.generate({ cmd: 'publish', topic: 't', payload: Buffer.alloc(MAX_PACKET), qos: 0 });
  assert.equal(createPacketScanner()(big.subarray(0, 4)), false); // basta la cabecera
  scan = createPacketScanner();
  assert.equal(scan(Buffer.concat([stream, big.subarray(0, 2)])), true); // largo partido entre trozos
  assert.equal(scan(big.subarray(2, 4)), false);
  assert.equal(createPacketScanner()(Buffer.from([0x30, 0xff, 0xff, 0xff, 0xff, 0x01])), false);
});

test('registro resumido: una línea por minuto e IP', () => {
  const lines = [];
  const guard = createMqttGuard({ log: (l) => lines.push(l) });
  for (let i = 0; i < 50; i++) guard.note('10.0.0.1', 'x');
  guard.note('10.0.0.2', 'x');
  assert.equal(lines.length, 2);
});

test('CONNECT byte a byte y varios mensajes en un mismo trozo', async () => {
  const { id } = device('lote0');
  const s = await rawSocket('127.0.0.2');
  for (const byte of connectPacket('lote0')) {
    s.socket.write(Buffer.from([byte]));
    await sleep(2);
  }
  await waitFor(() => s.data().length >= 4);
  assert.deepEqual([...s.data().subarray(0, 4)], [0x20, 2, 0, 0]);
  s.socket.write(Buffer.concat([publishPacket(id, 'health', { status: 'online', n: 1 }), publishPacket(id, 'health', { status: 'alarm', n: 2 })]));
  await waitFor(() => device('lote0').status === 'alarm');
  const last = publishPacket(id, 'health', { status: 'fault', n: 3 });
  s.socket.write(last.subarray(0, 7));
  await sleep(50);
  s.socket.write(last.subarray(7));
  await waitFor(() => device('lote0').status === 'fault');
  s.socket.destroy();
});

test('un mensaje de 20 MB corta la conexión (TCP y WebSocket), antes y después de identificarse', async () => {
  for (const ws of [false, true]) {
    const r = await tryConnect('lote1', devicePw, { ws, from: ws ? undefined : '127.0.0.3' });
    assert.equal(r.ok, true, `conecta ${ws ? 'ws' : 'tcp'}`);
    const closed = new Promise((res) => r.client.once('close', () => res(true)));
    r.client.publish(`omnicontrol/devices/${device('lote1').id}/health`, Buffer.alloc(20 * 1024 * 1024));
    assert.equal(await within(closed, 5000), true);
    r.client.end(true);
  }
  const s = await rawSocket('127.0.0.3');
  s.socket.write(Buffer.from([0x10, 0x80, 0x80, 0x80, 0x0a])); // CONNECT que declara 20 MB
  assert.equal(await within(s.closed, 3000), true);
  assert.equal(srv.alive(), true);
});

test('tope de 20 conexiones por IP sin identificar, y se liberan al cerrar', async () => {
  const open = [];
  for (let i = 0; i < 20; i++) open.push(await rawSocket('127.0.0.4'));
  const extra = await rawSocket('127.0.0.4');
  assert.equal(await within(extra.closed, 3000), true);
  assert.equal(open.some((s) => s.socket.destroyed), false);
  for (const s of open) s.socket.destroy();
  await sleep(200);
  assert.equal((await tryConnect('lote2', devicePw, { from: '127.0.0.4' })).ok, true);
});

test('freno por usuario e IP; el equipo que ya ingresó no queda fuera por los fallos de otra IP', async () => {
  assert.equal((await tryConnect('lote3', devicePw, { from: '127.0.0.5' })).ok, true);
  for (let i = 0; i < 4; i++) assert.equal((await tryConnect('lote3', 'no-es-la-clave', { from: '127.0.0.6' })).code, 4);
  assert.equal((await tryConnect('lote3', devicePw, { from: '127.0.0.6' })).ok, false); // en espera
  assert.equal((await tryConnect('lote3', devicePw, { from: '127.0.0.5' })).ok, true);
});

test('usuario existente e inexistente tardan parecido', async () => {
  const median = async (user, ipBase) => {
    const times = [];
    for (let i = 0; i < 3; i++) times.push((await tryConnect(user(i), 'no-es-la-clave', { from: `127.0.${ipBase}.${i + 1}` })).ms);
    return times.sort((a, b) => a - b)[1];
  };
  const known = await median((i) => `eq${10 + i}`, 1);
  const unknown = await median((i) => `nadie${i}`, 2);
  assert.ok(known > 50 && unknown > 50, `${known} / ${unknown}`);
  assert.ok(unknown / known > 0.5 && unknown / known < 2, `${known} / ${unknown}`);
});

test('200 equipos vuelven a entrar tras un reinicio del servidor', async () => {
  for (const c of clients.splice(0)) c.end(true);
  const online = new Set();
  const all = Array.from({ length: 200 }, (_, i) => {
    const c = createClient(`127.0.4.${(i % 4) + 1}`, { // varios por IP: chocan con el tope y reintentan
      username: `lote${i}`, password: devicePw, reconnectPeriod: 200 + (i % 10) * 50, reconnectOnConnackError: true, connectTimeout: 5000,
    });
    c.on('connect', () => online.add(i));
    c.on('close', () => online.delete(i));
    c.on('error', () => {});
    clients.push(c);
    return c;
  });
  await waitFor(() => online.size === all.length, 15000);
  await srv.stop();
  await waitFor(() => online.size === 0, 5000);
  await srv.start();
  await waitFor(() => online.size === all.length, 15000);
});

test('con 40 ingresos MQTT simultáneos la web responde en menos de 300 ms', async () => {
  const pending = Array.from({ length: 40 }, (_, i) => tryConnect(`eq${i}`, devicePw, { from: `127.0.3.${i + 1}` }));
  let done = 0;
  const failed = [];
  for (const p of pending) p.then((r) => (r.ok ? done++ : failed.push(r)));
  await sleep(150);
  const times = [];
  for (let i = 0; i < 8; i++) {
    const t0 = Date.now();
    assert.equal((await srv.http('GET', '/api/auth/me', { token: admin })).status, 200);
    times.push(Date.now() - t0);
    await sleep(100);
  }
  assert.ok(done < 40, 'la medición se hizo con ingresos en curso');
  assert.ok(Math.max(...times) < 300, `GET /api/auth/me: ${times.join(', ')} ms`);
  // No se espera a los 40 (son unos 0,4 s cada uno): basta con que los ya atendidos hayan entrado. Va al final porque deja la cola llena.
  await waitFor(() => done + failed.length >= 1, 10000);
  assert.deepEqual(failed, []);
});
