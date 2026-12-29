// Transportes de "retransmisión" de APDU para grabar tarjetas. El servidor maneja toda la criptografía;
// los codificadores (PC/SC en el escritorio, dispositivos de acceso por MQTT) solo reenvían bytes.
//
// MQTT (dispositivo de acceso):
//   servidor -> dispositivo  omnicontrol/devices/{id}/nfc/cmd   { sid, seq, op:'detect'|'apdu'|'end', apdu?:hex, timeoutMs? }
//   dispositivo -> servidor  omnicontrol/devices/{id}/nfc/resp  { sid, seq?, ok, uid?, atqa?, sak?, resp?:hex, error? }
// Socket.IO (PC/SC del escritorio): evento 'nfc:op' al socket del usuario con acuse (callback).
import { getSocket } from '../realtime.js';

let broker = null;
export const setNfcBroker = (b) => {
  broker = b;
};

/** Bloqueos de codificador (`device:<id>` / `pcsc:<socket>`): compartidos por grabación y decisión de acceso. */
export const encoderLocks = new Set();

const pending = new Map(); // `${deviceId}:${sid}` -> { resolve, reject, timer, seq }
const HEX = /^([0-9a-fA-F]{2})*$/;

/** Llamado por mqtt.js con cada mensaje de omnicontrol/devices/{id}/nfc/resp. */
export function handleNfcResp(deviceId, data) {
  const key = `${deviceId}:${data?.sid}`;
  const p = pending.get(key);
  if (!p) return;
  if (data.seq !== undefined && data.seq !== p.seq) return; // respuesta vieja
  pending.delete(key);
  clearTimeout(p.timer);
  p.resolve(data);
}

/** Cancela todo lo pendiente de un dispositivo (p. ej. se desconectó). */
export function failPendingFor(deviceId, reason) {
  for (const [key, p] of pending) {
    if (key.startsWith(`${deviceId}:`)) {
      pending.delete(key);
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
  }
}

const normHex = (s, max = 4096) => {
  if (typeof s !== 'string' || !HEX.test(s) || s.length > max) throw new Error('Respuesta del lector inválida.');
  return s.toUpperCase();
};

export class DeviceTransport {
  constructor(deviceId, sid) {
    this.deviceId = deviceId;
    this.sid = sid;
    this.seq = 0;
    this.kind = 'device';
  }

  call(msg, timeoutMs) {
    if (!broker) return Promise.reject(new Error('Broker MQTT no disponible.'));
    const seq = ++this.seq;
    const key = `${this.deviceId}:${this.sid}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(key);
        reject(new Error('El dispositivo no respondió a tiempo (tiempo de espera agotado).'));
      }, timeoutMs + 3000);
      pending.set(key, { resolve, reject, timer, seq });
      broker.publish(
        { cmd: 'publish', qos: 0, dup: false, retain: false, topic: `omnicontrol/devices/${this.deviceId}/nfc/cmd`, payload: Buffer.from(JSON.stringify({ sid: this.sid, seq, ...msg })) },
        (err) => {
          if (err) {
            pending.delete(key);
            clearTimeout(timer);
            reject(err);
          }
        }
      );
    });
  }

  async detect(timeoutMs = 30000) {
    const r = await this.call({ op: 'detect', timeoutMs }, timeoutMs);
    if (!r.ok) throw new Error(r.error || 'No se detectó ninguna tarjeta.');
    return { uid: normHex(r.uid ?? '', 32), atqa: r.atqa ?? null, sak: r.sak ?? null };
  }

  async transmit(apdu) {
    const r = await this.call({ op: 'apdu', apdu: Buffer.from(apdu).toString('hex').toUpperCase(), timeoutMs: 5000 }, 5000);
    if (!r.ok) throw new Error(r.error || 'El lector no pudo comunicarse con la tarjeta.');
    return Buffer.from(normHex(r.resp ?? ''), 'hex');
  }

  async end() {
    try {
      await this.call({ op: 'end' }, 2000);
    } catch {
      /* el dispositivo puede no confirmar */
    }
  }
}

/** PC/SC en la app de escritorio: se pide cada operación al socket del usuario (acuse con timeout). */
export class SocketTransport {
  constructor(socketId, sid, reader) {
    this.socketId = socketId;
    this.sid = sid;
    this.reader = reader;
    this.kind = 'pcsc';
  }

  call(msg, timeoutMs) {
    const s = getSocket(this.socketId);
    if (!s) return Promise.reject(new Error('La aplicación de escritorio se desconectó.'));
    return new Promise((resolve, reject) => {
      s.timeout(timeoutMs + 3000).emit('nfc:op', { sid: this.sid, reader: this.reader, ...msg }, (err, res) => {
        if (err) return reject(new Error('El lector PC/SC no respondió a tiempo.'));
        resolve(res ?? {});
      });
    });
  }

  async detect(timeoutMs = 30000) {
    const r = await this.call({ op: 'detect', timeoutMs }, timeoutMs);
    if (!r.ok) throw new Error(r.error || 'No se detectó ninguna tarjeta.');
    return { uid: normHex(r.uid ?? '', 32), atqa: r.atqa ?? null, sak: r.sak ?? null };
  }

  async transmit(apdu) {
    const r = await this.call({ op: 'apdu', apdu: Buffer.from(apdu).toString('hex').toUpperCase(), timeoutMs: 5000 }, 5000);
    if (!r.ok) throw new Error(r.error || 'El lector no pudo comunicarse con la tarjeta.');
    return Buffer.from(normHex(r.resp ?? ''), 'hex');
  }

  async end() {
    try {
      await this.call({ op: 'end' }, 2000);
    } catch {
      /* ignorar */
    }
  }
}
