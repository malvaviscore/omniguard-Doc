// Salud de cámaras (1.22.1): sin conexión con confirmación en 2 ciclos, recuperación, sin grabar, un solo aviso por nodo
// caído y deduplicación de alarmas por origen y sujeto. En proceso, con una cámara RTSP simulada en 127.0.0.1.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-health-'));
process.env.DB_FILE = path.join(WORK, 'test.db');
process.env.SESSION_SECRET = 'test-secret-health';

// MediaMTX falso: solo el estado en vivo.
let livePaths = [];
let mtxDown = false;
const mtx = http.createServer((req, res) => {
  if (mtxDown) return res.writeHead(500).end();
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ pageCount: 1, items: livePaths }));
});
process.env.MEDIAMTX_API = `http://127.0.0.1:${await new Promise((r) => mtx.listen(0, '127.0.0.1', () => r(mtx.address().port)))}`;

const { db, migrate, now } = await import('../src/db.js');
migrate();
const { createCameraHealth, MAX_PROBES_PER_MINUTE } = await import('../src/services/cameraHealth.js');
const { activateAlarm, closeEventRow, getEvent } = await import('../src/services/alarms.js');
const { pollNode } = await import('../src/services/nvr.js');
const { runtimePaths } = await import('../src/services/mediamtx.js');
const { encryptSecret } = await import('../src/secrets.js');

/** Cámara RTSP simulada: responde 200 con SDP de video mientras está encendida. */
function rtspCamera() {
  let server = null;
  let port = 0;
  const socks = new Set();
  const sdp = 'v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\n';
  return {
    async on() {
      server = net.createServer((s) => {
        socks.add(s);
        s.on('error', () => {});
        s.on('data', (d) => {
          const cseq = /CSeq: (\d+)/.exec(d.toString())?.[1] ?? 1;
          s.write(`RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\nContent-Type: application/sdp\r\nContent-Length: ${sdp.length}\r\n\r\n${sdp}`);
        });
      });
      await new Promise((r) => server.listen(port, '127.0.0.1', r));
      port = server.address().port;
    },
    async off() {
      for (const s of socks) s.destroy();
      await new Promise((r) => server.close(r));
    },
    get uri() {
      return `rtsp://127.0.0.1:${port}/live`;
    },
  };
}

after(async () => {
  await new Promise((r) => mtx.close(r));
  db.close();
  fs.rmSync(WORK, { recursive: true, force: true });
});

function addCamera(name, { uri = 'rtsp://127.0.0.1:1/x', record = 'off', nvr = null } = {}) {
  return Number(
    db.prepare(`INSERT INTO cameras(name, protocol, host, port, live_uri, record_uri, record_mode, nvr_id, status, created_at) VALUES (?,'rtsp','127.0.0.1',554,?,?,?,?,'unknown',?)`)
      .run(name, uri, uri, record, nvr, now()).lastInsertRowid
  );
}
const events = (key, open = true) =>
  db.prepare(`SELECT e.* FROM alarm_events e JOIN alarms a ON a.id = e.alarm_id WHERE a.system_key = ? ${open ? `AND e.state != 'closed'` : ''} ORDER BY e.id`).all(key);
const camera = (id) => db.prepare('SELECT status, last_error FROM cameras WHERE id = ?').get(id);
const reset = () => {
  db.prepare('DELETE FROM alarm_events').run();
  db.prepare('DELETE FROM cameras').run();
  db.prepare('DELETE FROM nvr_nodes').run();
  livePaths = [];
  mtxDown = false;
};

test('las tres alarmas de sistema se siembran una sola vez', () => {
  migrate();
  assert.deepEqual(db.prepare('SELECT system_key AS k, name FROM alarms WHERE system_key IS NOT NULL ORDER BY id').all().map((r) => r.name), ['Cámara sin conexión', 'Cámara sin grabar', 'Nodo NVR sin conexión']);
});

test('cámara bajo demanda: dos caídas dan dos avisos (uno por cámara) al segundo ciclo y se cierran al volver', async () => {
  reset();
  const a = rtspCamera();
  const b = rtspCamera();
  await a.on();
  await b.on();
  const idA = addCamera('Portón', { uri: a.uri });
  const idB = addCamera('Patio', { uri: b.uri });
  const health = createCameraHealth();
  await health.tick();
  assert.equal(camera(idA).status, 'online');
  await a.off();
  await health.tick();
  assert.equal(camera(idA).status, 'online', 'un fallo suelto no alcanza');
  assert.equal(events('camera_offline').length, 0);
  await health.tick();
  assert.equal(camera(idA).status, 'error');
  assert.match(camera(idA).last_error, /^Vigilancia: /);
  assert.equal(events('camera_offline').length, 1);
  await b.off();
  await health.tick();
  await health.tick();
  await health.tick();
  const open = events('camera_offline');
  assert.deepEqual(open.map((e) => [e.camera_id, e.source]), [[idA, 'camera'], [idB, 'camera']]);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM alarm_event_log WHERE type = 'reactivation'`).get().n, 0, 'no se repite el aviso cada ciclo');

  // Reiniciar el vigilante no duplica; si el operador cierra el aviso, no vuelve mientras siga caída.
  const restarted = createCameraHealth();
  await restarted.tick();
  await restarted.tick();
  assert.equal(events('camera_offline').length, 2);
  closeEventRow(open[1].id, 'ana', null);
  await restarted.tick();
  assert.equal(events('camera_offline').length, 1);

  await a.on();
  await restarted.tick();
  assert.equal(camera(idA).status, 'online');
  assert.equal(events('camera_offline').length, 0);
  assert.equal(getEvent(open[0].id).state, 'closed');
  assert.ok(db.prepare(`SELECT 1 FROM alarm_event_log WHERE event_id = ? AND type = 'recovery'`).get(open[0].id));
  assert.deepEqual(db.prepare('SELECT status FROM camera_status_log WHERE camera_id = ? ORDER BY id').all(idA).map((r) => r.status), ['online', 'error', 'online']);
  await a.off();
});

test('sondas bajo demanda: máximo 10 por ciclo, en rotación, y las sospechosas primero', async () => {
  reset();
  for (let i = 0; i < 25; i++) addCamera(`C${i}`);
  let seen = [];
  const health = createCameraHealth({ probe: async (c) => (seen.push(c.name), { ok: c.name !== 'C0' }) });
  await health.tick();
  assert.equal(seen.length, MAX_PROBES_PER_MINUTE);
  seen = [];
  await health.tick();
  assert.equal(seen.length, MAX_PROBES_PER_MINUTE);
  assert.ok(seen.includes('C0'), 'la que falló se vuelve a probar en el ciclo siguiente');
  assert.equal(events('camera_offline').length, 1);
});

test('grabación continua: sin datos genera «sin grabar» (y «sin conexión») y se resuelve al reanudar', async () => {
  reset();
  const id = addCamera('Bodega', { record: 'continuous' });
  const health = createCameraHealth();
  let n = 1000;
  const flowing = () => (livePaths = [{ name: `cam${id}`, ready: true, bytesReceived: (n += 1000), readers: [] }]);
  flowing();
  await health.tick();
  assert.equal(camera(id).status, 'online');
  await health.tick(); // bytes sin crecer
  await health.tick();
  assert.equal(events('camera_not_recording').length, 1);
  assert.equal(events('camera_offline').length, 1);
  flowing();
  await health.tick();
  assert.equal(events('camera_not_recording').length, 0);
  assert.equal(events('camera_offline').length, 0);

  mtxDown = true; // estado desconocido: no se alarma
  assert.equal(await runtimePaths(), null);
  await health.tick();
  await health.tick();
  assert.equal(events('camera_not_recording').length, 0);
  assert.equal(camera(id).status, 'online');

  mtxDown = false;
  livePaths = [];
  await health.tick();
  await health.tick();
  assert.equal(events('camera_not_recording').length, 1);
  db.prepare(`UPDATE cameras SET record_mode = 'off' WHERE id = ?`).run(id);
  await health.tick();
  assert.equal(events('camera_not_recording').length, 0, 'ya no debe grabar: se cierra');
});

test('nodo NVR caído: un solo aviso de nodo, ninguno por sus cámaras; al volver se cierra y se reconcilia', async () => {
  reset();
  const dev = Number(db.prepare(`INSERT INTO devices(name, mqtt_username, mqtt_password_hash, created_at, category) VALUES ('NVR', 'nvr-h', 'x', ?, 'nvr')`).run(now()).lastInsertRowid);
  const node = Number(db.prepare(`INSERT INTO nvr_nodes(device_id, name, host, agent_port, key_enc, status, created_at) VALUES (?, 'Bodega', '127.0.0.1', 1, ?, 'online', ?)`).run(dev, encryptSecret('x'), now()).lastInsertRowid);
  const ids = [addCamera('N1', { nvr: node, record: 'continuous' }), addCamera('N2', { nvr: node, record: 'continuous' })];
  let ready = true;
  const health = createCameraHealth({ nodeCameras: async () => ({ cameras: ids.map((id) => ({ path: `cam${id}`, record: true, ready })) }) });
  await health.tick();
  assert.equal(camera(ids[0]).status, 'online');

  for (let i = 0; i < 3; i++) await pollNode(node); // el agente no responde
  ready = false;
  await health.tick();
  await health.tick();
  await health.tick();
  assert.equal(events('node_offline').length, 1);
  assert.deepEqual([events('node_offline')[0].device_id, events('node_offline')[0].source], [dev, 'nvr']);
  assert.equal(events('camera_offline').length, 0);
  assert.equal(events('camera_not_recording').length, 0);

  db.prepare(`UPDATE nvr_nodes SET status = 'online' WHERE id = ?`).run(node);
  await health.tick();
  assert.equal(events('camera_offline').length, 0, 'al volver el nodo se cuenta desde cero');
  await health.tick();
  assert.equal(events('camera_offline').length, 2, 'con el nodo en línea, lo que informa el agente sí cuenta');
  ready = true;
  await health.tick();
  assert.equal(events('camera_offline').length, 0);
});

test('clave rechazada: marca error, avisa una vez y no reenvía la clave cada ciclo', async () => {
  reset();
  const id = addCamera('Entrada');
  let sent = 0;
  const health = createCameraHealth({ probe: async () => (sent++, { ok: false, authRejected: true, message: 'clave' }) });
  await health.tick();
  assert.equal(camera(id).status, 'error', 'rechazo de clave: sin conexión de inmediato, sin esperar 2 ciclos');
  assert.match(camera(id).last_error, /rechaz/i);
  assert.equal(events('camera_offline').length, 1);
  assert.equal(sent, 1);
  await health.tick();
  await health.tick();
  assert.equal(sent, 1, 'no se vuelve a enviar la clave en los ciclos siguientes (espera su reintento)');
  assert.equal(events('camera_offline').length, 1);
});

test('deduplicación: otro origen o dispositivo crea su evento; el mismo origen se registra en la bitácora', () => {
  reset();
  const id = Number(db.prepare(`INSERT INTO alarms(name, priority, created_at) VALUES ('Dedup', 3, ?)`).run(now()).lastInsertRowid);
  const dev = (n) => Number(db.prepare(`INSERT INTO devices(name, mqtt_username, mqtt_password_hash, created_at) VALUES (?,?,'x',?)`).run(n, n, now()).lastInsertRowid);
  const d1 = dev('d1');
  const d2 = dev('d2');
  const first = activateAlarm(id, { source: 'device', deviceId: d1 });
  assert.equal(first.duplicate, false);
  assert.equal(activateAlarm(id, { source: 'device', deviceId: d2 }).duplicate, false);
  assert.equal(activateAlarm(id, { source: 'mqtt', deviceId: d1 }).duplicate, false);
  const again = activateAlarm(id, { source: 'device', deviceId: d1, detail: 'otra vez' });
  assert.deepEqual([again.duplicate, again.event.id], [true, first.event.id]);
  assert.match(db.prepare(`SELECT text FROM alarm_event_log WHERE event_id = ? AND type = 'reactivation'`).get(first.event.id).text, /otra vez/);
  assert.equal(activateAlarm(id, { source: 'manual' }).duplicate, true, 'la activación manual no duplica');
});
