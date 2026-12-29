import net from 'node:net';
import { Aedes } from 'aedes';
import { WebSocketServer, createWebSocketStream } from 'ws';
import bcrypt from 'bcryptjs';
import { db, now } from './db.js';
import { config } from './config.js';
import { getDevice } from './routes/devices.js';
import { emitDeviceUpdate } from './realtime.js';

const VALID_STATUS = new Set(['online', 'alarm', 'fault']);
const topicBase = (id) => `omnicontrol/devices/${id}`;

function setStatus(deviceId, status, payloadObj, { ts = now(), touchSeen = true } = {}) {
  const prev = db.prepare('SELECT status FROM devices WHERE id = ?').get(deviceId);
  if (!prev) return null;
  const payloadStr = payloadObj == null ? null : JSON.stringify(payloadObj);
  const lastPayloadStr = status === 'offline' ? null : payloadStr; // offline conserva el último payload real
  const clearAck = status === 'online' || (VALID_STATUS.has(status) && prev.status !== status);
  db.prepare(
    `UPDATE devices SET status = ?,
       last_payload = COALESCE(?, last_payload),
       last_seen = CASE WHEN ? THEN ? ELSE last_seen END
       ${clearAck ? ', ack_at = NULL, ack_by = NULL' : ''}
     WHERE id = ?`
  ).run(status, lastPayloadStr, touchSeen ? 1 : 0, ts, deviceId);
  db.prepare('INSERT INTO device_health_log(device_id, status, payload, ts) VALUES (?,?,?,?)').run(
    deviceId,
    status,
    payloadStr,
    ts
  );
  const d = getDevice(deviceId);
  emitDeviceUpdate(d);
  return d;
}

function markOffline(deviceId, reason) {
  const d = db.prepare('SELECT id, name, status FROM devices WHERE id = ?').get(deviceId);
  if (!d || d.status === 'offline' || d.status === 'unknown') return;
  console.log(`[watchdog] dispositivo "${d.name}" (#${d.id}) -> offline (${reason})`);
  setStatus(d.id, 'offline', { reason }, { touchSeen: false });
}

export async function startMqtt() {
  const aedes = await Aedes.createBroker();

  aedes.authenticate = (client, username, password, callback) => {
    (async () => {
      if (!username || !password) return callback(null, false);
      const dev = db
        .prepare('SELECT id, mqtt_password_hash FROM devices WHERE mqtt_username = ?')
        .get(String(username));
      if (!dev) return callback(null, false);
      const ok = await bcrypt.compare(password.toString(), dev.mqtt_password_hash);
      if (ok) client.deviceId = dev.id;
      else console.log(`[mqtt] credenciales inválidas para "${username}"`);
      const err = ok ? null : Object.assign(new Error('Bad credentials'), { returnCode: 4 });
      callback(err, ok);
    })().catch((e) => callback(e, false));
  };

  aedes.authorizePublish = (client, packet, callback) => {
    if (!client || client.deviceId == null) return callback(new Error('not authorized'));
    if (packet.topic !== `${topicBase(client.deviceId)}/health`)
      return callback(new Error('topic not allowed'));
    callback(null);
  };

  aedes.authorizeSubscribe = (client, sub, callback) => {
    if (!client || client.deviceId == null) return callback(new Error('not authorized'));
    const base = topicBase(client.deviceId);
    if (sub.topic === base || sub.topic.startsWith(`${base}/`)) return callback(null, sub);
    callback(new Error('topic not allowed'));
  };

  aedes.on('publish', (packet, client) => {
    if (!client || client.deviceId == null) return;
    if (packet.topic !== `${topicBase(client.deviceId)}/health`) return;
    let data;
    try {
      data = JSON.parse(packet.payload.toString());
      if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error('no object');
    } catch {
      console.log(`[mqtt] payload inválido de dispositivo #${client.deviceId}`);
      return;
    }
    const status = VALID_STATUS.has(data.status) ? data.status : 'online';
    data.status = status;
    setStatus(client.deviceId, status, data);
  });

  aedes.on('clientDisconnect', (client) => {
    if (client.deviceId != null) markOffline(client.deviceId, 'desconexión MQTT');
  });

  const tcp = net.createServer(aedes.handle);
  const wss = new WebSocketServer({ port: config.mqttWsPort, handleProtocols: (p) => (p.has('mqtt') ? 'mqtt' : false) });
  wss.on('connection', (ws, req) => {
    const stream = createWebSocketStream(ws);
    aedes.handle(stream, req);
  });
  await new Promise((resolve, reject) => {
    tcp.once('error', reject);
    tcp.listen(config.mqttPort, resolve);
  });
  console.log(`[mqtt] TCP en :${config.mqttPort}, WebSocket en :${config.mqttWsPort}`);

  const timer = setInterval(() => {
    const limit = new Date(Date.now() - config.healthTimeoutSec * 1000).toISOString();
    const stale = db
      .prepare(`SELECT id FROM devices WHERE status NOT IN ('offline','unknown') AND (last_seen IS NULL OR last_seen < ?)`)
      .all(limit);
    for (const d of stale) markOffline(d.id, `sin health > ${config.healthTimeoutSec}s`);
  }, 5000);

  return {
    aedes,
    close: async () => {
      clearInterval(timer);
      wss.close();
      tcp.close();
      await new Promise((r) => aedes.close(r));
    },
  };
}
