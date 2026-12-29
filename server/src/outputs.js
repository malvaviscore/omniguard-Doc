// Publicación de comandos de salida a dispositivos (tópico .../commands) desde el servidor.
import { db } from './db.js';
import { emitTo } from './realtime.js';
import { isModuleEnabled } from './services/modules.js';
import {
  setLastCommand,
  setOutputState,
  getOutputStates,
  deviceReportsOutputs,
  cancelOutputTimer,
  setOutputTimer,
  clearOutputStates,
} from './services/ioConfig.js';

let broker = null;
export const setBroker = (b) => {
  broker = b;
};

export const OUTPUT_ACTIONS = ['on', 'off', 'pulse'];

const ioConfigOf = (deviceId) => {
  const r = db.prepare('SELECT category, io_config FROM devices WHERE id = ?').get(deviceId);
  let io = null;
  try {
    io = r?.io_config ? JSON.parse(r.io_config) : null;
  } catch {
    io = null;
  }
  return { category: r?.category, io };
};

/** Guarda y emite 'access:output' {deviceId, output, state, ts, source} (mismas salas que access:event). */
export function publishOutputState(deviceId, output, state, source, ts = new Date().toISOString()) {
  setOutputState(deviceId, output, state, ts, source);
  const { category } = ioConfigOf(deviceId);
  emitTo(category === 'access' ? ['access', 'monitor'] : ['monitor'], 'access:output', { deviceId, output, state, ts, source });
}

/** Offline / reconexión: descarta estados y timers de salida y avisa a los clientes. */
export function resetOutputs(deviceId) {
  const had = Object.keys(getOutputStates(deviceId)).length > 0 || deviceReportsOutputs(deviceId);
  clearOutputStates(deviceId);
  if (!had) return;
  const { category } = ioConfigOf(deviceId);
  emitTo(category === 'access' ? ['access', 'monitor'] : ['monitor'], 'access:output', { deviceId, output: null, state: null, ts: new Date().toISOString(), source: 'reset' });
}

/** Estima el estado de la salida para equipos que no reportan salidas. */
function estimate(deviceId, output, action) {
  if (deviceReportsOutputs(deviceId)) return;
  const { io } = ioConfigOf(deviceId);
  const cfg = io?.outputs?.find((o) => o.n === output) ?? null;
  const idleOn = cfg?.idle === 'on';
  cancelOutputTimer(deviceId, output);
  if (action === 'pulse') {
    publishOutputState(deviceId, output, 'active', 'estimated');
    const t = setTimeout(() => {
      if (deviceReportsOutputs(deviceId)) return;
      publishOutputState(deviceId, output, 'inactive', 'estimated');
    }, (cfg?.pulseSec ?? 3) * 1000);
    t.unref?.();
    setOutputTimer(deviceId, output, t);
  } else {
    const active = (action === 'on') !== idleOn; // on → activa si reposo off; off → activa si reposo on
    publishOutputState(deviceId, output, active ? 'active' : 'inactive', 'estimated');
  }
}

// Entradas que, al activarse, el equipo resuelve localmente con un pulso de su salida asociada (p. ej. botón de salida).
const LOCAL_PULSE_TYPES = new Set(['rex']);

/**
 * Equipos que no reportan salidas: deduce el pulso local de la salida asociada cuando se activa una entrada
 * de botón de salida (rex) con `output`. Sensores de puerta, genéricas, tamper y alarma no generan pulso.
 */
export function inferFromInput(deviceId, input, state) {
  if (state !== 'active' || deviceReportsOutputs(deviceId)) return;
  const { io } = ioConfigOf(deviceId);
  const cfg = io?.inputs?.find((i) => i.n === input);
  if (!cfg || cfg.output == null || !LOCAL_PULSE_TYPES.has(cfg.type)) return;
  estimate(deviceId, Number(cfg.output), 'pulse');
}

/** Publica {"output":n,"action":"on|off|pulse"} en omnicontrol/devices/{id}/commands. */
export function sendOutput(deviceId, output, action) {
  // Con Control de acceso desactivado el servidor no comanda equipos de acceso: nunca abre.
  if (!isModuleEnabled('access') && ioConfigOf(deviceId).category === 'access') return Promise.reject(new Error('El módulo Control de acceso está desactivado.'));
  if (!broker) return Promise.reject(new Error('Broker MQTT no disponible'));
  const payload = JSON.stringify({ output: Number(output), action });
  return new Promise((resolve, reject) => {
    broker.publish(
      { cmd: 'publish', qos: 0, dup: false, retain: false, topic: `omnicontrol/devices/${deviceId}/commands`, payload: Buffer.from(payload) },
      (err) => {
        if (err) return reject(err);
        setLastCommand(deviceId, Number(output), action, new Date().toISOString());
        try {
          estimate(deviceId, Number(output), action);
        } catch (e) {
          console.error('[outputs] error estimando estado de salida:', e);
        }
        resolve(payload);
      }
    );
  });
}
