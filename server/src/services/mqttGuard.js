// Protecciones del broker MQTT (auditoría A2 y B2): topes de conexiones sin identificar, tope por mensaje,
// freno de intentos y registro resumido.
import { Duplex } from 'node:stream';
import { createLoginThrottle } from './loginThrottle.js';

export const MAX_PACKET = 256 * 1024;

export const normalizeIp = (address) => String(address ?? '').replace(/^::ffff:/i, '');

/**
 * Lee las cabeceras fijas MQTT de un flujo partido en trozos cualesquiera, sin guardar los cuerpos.
 * Devuelve false en cuanto un mensaje declara más de `max` bytes (o un largo mal codificado).
 */
export function createPacketScanner(max = MAX_PACKET) {
  let state = 0; // 0 = tipo, 1 = largo restante (varint), 2 = cuerpo
  let length = 0;
  let shift = 0;
  return (chunk) => {
    let i = 0;
    while (i < chunk.length) {
      if (state === 0) {
        state = 1;
        length = 0;
        shift = 0;
        i++;
      } else if (state === 1) {
        const byte = chunk[i++];
        length += (byte & 0x7f) * 2 ** shift;
        if (length > max) return false;
        if (byte & 0x80) {
          shift += 7;
          if (shift > 21) return false;
        } else state = length > 0 ? 2 : 0;
      } else {
        const step = Math.min(length, chunk.length - i);
        length -= step;
        i += step;
        if (length === 0) state = 0;
      }
    }
    return true;
  };
}

/** Flujo intermedio entre el socket (TCP o WebSocket) y aedes: revisa cada cabecera antes de entregar los bytes. */
export function limitStream(raw, { max = MAX_PACKET, onTooBig } = {}) {
  const scan = createPacketScanner(max);
  const out = new Duplex({
    allowHalfOpen: false,
    read() {
      raw.resume();
    },
    write(chunk, encoding, callback) {
      raw.write(chunk, callback);
    },
    writev(chunks, callback) {
      raw.cork?.();
      chunks.forEach(({ chunk }, i) => raw.write(chunk, i === chunks.length - 1 ? callback : undefined));
      raw.uncork?.();
    },
    final(callback) {
      raw.end();
      callback();
    },
    destroy(err, callback) {
      raw.destroy();
      callback(err);
    },
  });
  out.on('error', () => {}); // un cliente malformado no puede tumbar el proceso
  raw.on('data', (chunk) => {
    if (out.destroyed) return;
    if (!scan(chunk)) {
      onTooBig?.();
      out.destroy();
      return;
    }
    if (!out.push(chunk)) raw.pause();
  });
  raw.on('end', () => out.push(null));
  raw.on('error', (err) => out.destroy(err));
  raw.on('close', () => {
    if (!raw.readableEnded) out.destroy();
  });
  return out;
}

export function createMqttGuard({ maxPerIp = 20, maxTotal = 100, connectMs = 10000, logEveryMs = 60000, log = console.log } = {}) {
  const throttle = createLoginThrottle(); // instancia propia, separada de la web
  const slots = new Set(); // conexiones sin identificar
  const perIp = new Map(); // ip -> cantidad
  const logged = new Map(); // ip -> { at, skipped }

  /** Una línea por minuto e IP; las demás solo se cuentan. */
  function note(ip, text) {
    const t = Date.now();
    const e = logged.get(ip);
    if (e && t - e.at < logEveryMs) return void e.skipped++;
    logged.delete(ip);
    while (logged.size >= 1000) logged.delete(logged.keys().next().value);
    logged.set(ip, { at: t, skipped: 0 });
    log(`[mqtt] ${ip}: ${text}${e?.skipped ? ` (y ${e.skipped} avisos más sin mostrar)` : ''}`);
  }

  function release(slot) {
    if (slot.released) return;
    slot.released = true;
    clearTimeout(slot.timer);
    slots.delete(slot);
    const n = perIp.get(slot.ip) - 1;
    if (n > 0) perIp.set(slot.ip, n);
    else perIp.delete(slot.ip);
  }

  return {
    throttle,
    note,

    /** Cuenta una conexión nueva. Si se pasa de los topes destruye el socket y devuelve null. */
    admit(socket) {
      const ip = normalizeIp(socket.remoteAddress);
      socket.on('error', () => {});
      if (slots.size >= maxTotal || (perIp.get(ip) ?? 0) >= maxPerIp) {
        note(ip, 'demasiadas conexiones sin identificar');
        socket.destroy();
        return null;
      }
      const slot = { ip, socket, authPending: false, released: false, timer: null };
      slots.add(slot);
      perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
      slot.timer = setTimeout(() => {
        note(ip, 'no se identificó a tiempo');
        socket.destroy();
      }, connectMs);
      slot.timer.unref?.();
      // Con una verificación en curso el lugar se libera al terminarla: cerrar y reconectar no llena la cola.
      socket.once('close', () => {
        if (!slot.authPending) release(slot);
      });
      return slot;
    },

    /** Ya presentó credenciales: deja de correr el plazo mientras se verifican. */
    authStart(slot) {
      if (!slot) return;
      slot.authPending = true;
      clearTimeout(slot.timer);
    },

    authEnd(slot, ok) {
      if (!slot) return;
      slot.authPending = false;
      if (ok || slot.socket.destroyed) release(slot);
    },

    pending: () => slots.size,

    close() {
      for (const slot of [...slots]) {
        slot.socket.destroy();
        release(slot);
      }
    },
  };
}
