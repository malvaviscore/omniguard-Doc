import http from 'node:http';
import net from 'node:net';
import { Aedes } from 'aedes';
import { WebSocketServer, createWebSocketStream } from 'ws';
import { db, now } from './db.js';
import { compare, hash, isBusy } from './services/passwordHash.js';
import { createMqttGuard, limitStream, MAX_PACKET } from './services/mqttGuard.js';
import { config } from './config.js';
import { getDevice } from './routes/devices.js';
import { emitDeviceUpdate, emitTo } from './realtime.js';
import { emitSafe } from './bus.js';
import { setBroker, publishOutputState, resetOutputs, inferFromInput } from './outputs.js';
import { setNfcBroker, handleNfcResp, failPendingFor } from './services/nfcRelay.js';
import { handleCardEvent } from './services/accessDecision.js';
import { reapplyDoorMode } from './services/door.js';
import { sanitizeIo, setInputState, EVENT_REASONS, normalizeOutputState, cancelOutputTimer } from './services/ioConfig.js';

const VALID_STATUS = new Set(['online', 'alarm', 'fault']);
const topicBase = (id) => `omnicontrol/devices/${id}`;
// Tópicos en los que un dispositivo puede publicar (solo los propios).
// 'nfc/resp' = respuestas del lector NFC del dispositivo al servidor (grabación de tarjetas; ver README). 'nfc/cmd' solo lo publica el servidor.
const PUBLISH_SUFFIXES = new Set(['health', 'info', 'events', 'nfc/resp']);

/** Normaliza el tipo de dispositivo de acceso aceptando variantes (es/en). Devuelve reader|controller|io|null. */
export function normalizeKind(raw) {
  if (typeof raw !== 'string') return null;
  const k = raw.trim().toLowerCase().replace(/[\s\-/]+/g, '_');
  if (['reader', 'lector', 'lectora', 'card_reader', 'rfid', 'rfid_reader'].includes(k)) return 'reader';
  if (['controller', 'controlador', 'controladora', 'panel', 'access_controller'].includes(k)) return 'controller';
  if (['io', 'i_o', 'e_s', 'es', 'io_expander', 'expander', 'expansor', 'expansor_io', 'expansor_es', 'expansor_e_s', 'io_module'].includes(k))
    return 'io';
  return null;
}

const toCount = (v) => (Number.isInteger(v) && v >= 0 && v <= 1024 ? v : null);
const toText = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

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
  // Historial: solo cambios de estado (y offline). Un health con el mismo estado (keep-alive) no genera fila.
  if (prev.status !== status || status === 'offline') {
    db.prepare('INSERT INTO device_health_log(device_id, status, payload, ts) VALUES (?,?,?,?)').run(
      deviceId,
      status,
      payloadStr,
      ts
    );
  }
  const d = getDevice(deviceId);
  emitDeviceUpdate(d);
  if (prev.status !== status) emitSafe('device:status', { deviceId, status, prev: prev.status });
  return d;
}

/**
 * Cambia el estado de un dispositivo que no habla MQTT (p. ej. un intercomunicador SIP: registrado = online) reusando el mismo
 * camino que MQTT: historial, sockets y evento 'device:status' (mapa, alarmas por estado y automatizaciones). Devuelve el dispositivo o null.
 */
export function setDeviceStatus(deviceId, status, payloadObj = null) {
  const prev = db.prepare('SELECT status FROM devices WHERE id = ?').get(deviceId);
  if (!prev || (prev.status === status && status === 'offline')) return null;
  return setStatus(deviceId, status, payloadObj, { touchSeen: status !== 'offline' });
}

function markOffline(deviceId, reason) {
  const d = db.prepare('SELECT id, name, status FROM devices WHERE id = ?').get(deviceId);
  if (!d || d.status === 'offline' || d.status === 'unknown') return;
  console.log(`[watchdog] dispositivo "${d.name}" (#${d.id}) -> offline (${reason})`);
  resetOutputs(d.id);
  setStatus(d.id, 'offline', { reason }, { touchSeen: false });
}

function handleInfo(deviceId, data) {
  const kind = normalizeKind(data.kind ?? data.type);
  const firmware = toText(data.firmware ?? data.fw, 64);
  const inputs = toCount(data.inputs);
  const outputs = toCount(data.outputs);
  const model = toText(data.model, 100);
  // La config de E/S se guarda aparte y saneada; un info sin io (o inválido) la limpia: el dispositivo es la fuente de verdad.
  const io = sanitizeIo(data.io, inputs, outputs);
  const { io: _rawIo, ...rest } = data;
  const stored = JSON.stringify({ ...rest, kind: kind ?? data.kind ?? null, model });
  db.prepare(
    `UPDATE devices SET kind = ?, info_payload = ?, info_at = ?, firmware = ?, inputs = ?, outputs = ?, io_config = ? WHERE id = ?`
  ).run(kind, stored.length > 8192 ? null : stored, now(), firmware, inputs, outputs, io ? JSON.stringify(io) : null, deviceId);
  emitDeviceUpdate(getDevice(deviceId));
}

/** Evento de salida {"output":n,"state":"active|inactive"} (sin "input"). Gana sobre cualquier estimación. */
function handleOutputEvent(deviceId, data) {
  const output = data.output;
  const state = normalizeOutputState(data.state);
  if (!Number.isInteger(output) || output < 1 || !state) {
    console.log(`[mqtt] evento de salida inválido de dispositivo #${deviceId}`);
    return;
  }
  cancelOutputTimer(deviceId, output);
  publishOutputState(deviceId, output, state, 'device');
}

function handleEvent(deviceId, data) {
  // Tarjeta presentada: {"card":{"uid":"<hex>"},"reader":1} -> decisión de acceso en línea (asíncrona).
  if (data.card !== undefined && data.input === undefined) {
    handleCardEvent(deviceId, data).catch((e) => console.error('[mqtt] error en la decisión de acceso:', e));
    return;
  }
  if (data.input === undefined && Number.isInteger(data.output) && data.output >= 1) return handleOutputEvent(deviceId, data);
  const input = Number(data.input);
  const state = typeof data.state === 'string' ? data.state : data.state != null ? String(data.state) : '';
  if (!Number.isInteger(input) || input < 0 || !state) {
    console.log(`[mqtt] evento inválido de dispositivo #${deviceId}`);
    return;
  }
  const reason = typeof data.reason === 'string' && EVENT_REASONS.includes(data.reason) ? data.reason : null;
  const ev = { deviceId, input, state, ts: now() };
  if (reason) ev.reason = reason;
  setInputState(deviceId, input, state, reason, ev.ts);
  // Eventos de dispositivos de control de acceso: se guardan (retención 30 días) para el historial de la app.
  const cat = db.prepare('SELECT category FROM devices WHERE id = ?').get(deviceId)?.category;
  if (cat === 'access') {
    ev.id = Number(
      db
        .prepare('INSERT INTO access_events(device_id, input, state, ts, reason) VALUES (?,?,?,?,?)')
        .run(deviceId, input, state, ev.ts, reason).lastInsertRowid
    );
  }
  emitTo(cat === 'access' ? ['access', 'monitor'] : ['monitor'], 'access:event', ev);
  emitSafe('mqtt:input', { ...ev, payload: data });
  try {
    inferFromInput(deviceId, input, state);
  } catch (e) {
    console.error('[mqtt] error deduciendo salida desde entrada:', e);
  }
}

// Hash ficticio del mismo costo para usuarios inexistentes (iguala el tiempo de respuesta).
let dummyHash = null;
const getDummyHash = () => (dummyHash ??= hash('dummy-mqtt', config.bcryptCost).catch((e) => { dummyHash = null; throw e; }));

/** Rechazo con código MQTT 3 (servidor no disponible): el equipo puede reintentar. */
const unavailable = (message) => Object.assign(new Error(message), { returnCode: 3 });

/** Verifica las credenciales de un equipo. Devuelve su id, o null si no son válidas. */
async function checkDevice(guard, ip, username, password) {
  const dev = db.prepare('SELECT id, mqtt_password_hash FROM devices WHERE mqtt_username = ?').get(username);
  if (isBusy('mqtt')) throw unavailable('Servidor ocupado'); // antes de contar el intento: no es un fallo del equipo
  const attempt = guard.throttle.begin(username, ip);
  if (!attempt.allowed) {
    guard.note(ip, `demasiados intentos para ${JSON.stringify(username.slice(0, 64))}`);
    throw unavailable('Demasiados intentos');
  }
  const stored = dev ? dev.mqtt_password_hash : await getDummyHash();
  const ok = await compare(password, stored, 'mqtt');
  if (!ok || !dev) return null;
  guard.throttle.success(attempt.ticket);
  return dev.id;
}

export async function startMqtt() {
  const aedes = await Aedes.createBroker({ connectTimeout: 10000 });
  const guard = createMqttGuard();
  await getDummyHash();
  setBroker(aedes);
  setNfcBroker(aedes);

  aedes.authenticate = (client, username, password, callback) => {
    const slot = client.conn.guardSlot;
    guard.authStart(slot);
    (async () => {
      if (!username || !password) return null;
      const id = await checkDevice(guard, slot.ip, String(username), password.toString());
      if (id == null) guard.note(slot.ip, `credenciales inválidas para ${JSON.stringify(String(username).slice(0, 64))}`);
      return id;
    })().then(
      (id) => {
        guard.authEnd(slot, id != null);
        if (id != null) client.deviceId = id;
        callback(id != null ? null : Object.assign(new Error('Bad credentials'), { returnCode: 4 }), id != null);
      },
      (e) => {
        guard.authEnd(slot, false);
        // Cola llena o hilo caído: se rechaza, nunca se acepta.
        callback(e.returnCode ? e : unavailable(e.message), false);
      }
    );
  };

  aedes.authorizePublish = (client, packet, callback) => {
    if (!client || client.deviceId == null) return callback(new Error('not authorized'));
    const base = `${topicBase(client.deviceId)}/`;
    if (!packet.topic.startsWith(base) || !PUBLISH_SUFFIXES.has(packet.topic.slice(base.length)))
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
    const base = `${topicBase(client.deviceId)}/`;
    if (!packet.topic.startsWith(base)) return;
    const suffix = packet.topic.slice(base.length);
    if (!PUBLISH_SUFFIXES.has(suffix)) return;
    let data;
    try {
      data = JSON.parse(packet.payload.toString());
      if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error('no object');
    } catch {
      console.log(`[mqtt] payload inválido de dispositivo #${client.deviceId} (${suffix})`);
      return;
    }
    try {
      if (suffix === 'health') {
        const status = VALID_STATUS.has(data.status) ? data.status : 'online';
        data.status = status;
        setStatus(client.deviceId, status, data);
      } else if (suffix === 'info') handleInfo(client.deviceId, data);
      else if (suffix === 'events') handleEvent(client.deviceId, data);
      else if (suffix === 'nfc/resp') handleNfcResp(client.deviceId, data);
    } catch (e) {
      console.error(`[mqtt] error procesando ${suffix} de #${client.deviceId}:`, e);
    }
  });

  // Reconexión: el estado de salidas anterior ya no es confiable (el dispositivo vuelve a informarlo).
  aedes.on('clientReady', (client) => {
    if (client.deviceId == null) return;
    resetOutputs(client.deviceId);
    // Puerta liberada/bloqueada: se reaplica el estado de la salida (con una pequeña espera a que el dispositivo se suscriba).
    const id = client.deviceId;
    const t = setTimeout(() => reapplyDoorMode(id).catch((e) => console.error('[mqtt] no se pudo reaplicar el modo de puerta:', e?.message ?? e)), 1500);
    t.unref?.();
  });

  aedes.on('clientDisconnect', (client) => {
    if (client.deviceId != null) {
      failPendingFor(client.deviceId, 'El dispositivo se desconectó.');
      markOffline(client.deviceId, 'desconexión MQTT');
    }
  });

  /** Entrega la conexión a aedes a través del límite de tamaño por mensaje. */
  const serve = (stream, slot, req) => {
    const limited = limitStream(stream, { onTooBig: () => guard.note(slot.ip, 'mensaje demasiado grande: conexión cerrada') });
    limited.guardSlot = slot;
    aedes.handle(limited, req);
  };
  const tcp = net.createServer((socket) => {
    const slot = guard.admit(socket);
    if (slot) serve(socket, slot);
  });
  // Servidor HTTP propio para WebSocket: los topes cuentan desde la conexión TCP, antes de la negociación.
  const wsHttp = http.createServer((req, res) => res.writeHead(426).end());
  wsHttp.on('connection', (socket) => {
    socket.guardSlot = guard.admit(socket);
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PACKET + 1024, handleProtocols: (p) => (p.has('mqtt') ? 'mqtt' : false) });
  wsHttp.on('upgrade', (req, socket, head) => {
    if (!socket.guardSlot) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('error', () => {});
      const stream = createWebSocketStream(ws);
      stream.on('error', () => {});
      serve(stream, socket.guardSlot, req);
    });
  });
  const listen = (server, port) =>
    new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, resolve);
    });
  await listen(wsHttp, config.mqttWsPort);
  await listen(tcp, config.mqttPort);
  console.log(`[mqtt] TCP en :${config.mqttPort}, WebSocket en :${config.mqttWsPort}`);

  const timer = setInterval(() => {
    const limit = new Date(Date.now() - config.healthTimeoutSec * 1000).toISOString();
    const stale = db
      // Los intercomunicadores SIP no publican "health" por MQTT: su estado lo fija el registro SIP (services/telephony).
      // Los NVR tampoco: su estado lo fija la consulta periódica al agente (services/nvr.js).
      .prepare(`SELECT id FROM devices WHERE status NOT IN ('offline','unknown') AND category != 'intercom' AND category != 'nvr' AND (last_seen IS NULL OR last_seen < ?)`)
      .all(limit);
    for (const d of stale) markOffline(d.id, `sin health > ${config.healthTimeoutSec}s`);
  }, 5000);

  // Retención de eventos de acceso: 30 días (al arrancar y cada hora).
  const purgeEvents = () => {
    const limit = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
    db.prepare('DELETE FROM access_events WHERE ts < ?').run(limit);
    db.prepare('DELETE FROM access_card_events WHERE ts < ?').run(limit);
  };
  purgeEvents();
  const purgeTimer = setInterval(purgeEvents, 3600 * 1000);
  purgeTimer.unref?.();

  return {
    aedes,
    close: async () => {
      clearInterval(timer);
      wss.close();
      wsHttp.close();
      tcp.close();
      guard.close();
      await new Promise((r) => aedes.close(r));
    },
  };
}
