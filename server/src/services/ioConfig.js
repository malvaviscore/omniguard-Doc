// Configuración de entradas/salidas informada por los dispositivos de acceso (info.io) y estado en memoria.
const MAX_ITEMS = 64;
const INPUT_TYPES = ['door', 'rex', 'tamper', 'alarm', 'generic'];
const OUTPUT_TYPES = ['lock', 'siren', 'light', 'generic'];
export const EVENT_REASONS = ['forced', 'held_open', 'rex', 'tamper', 'alarm'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const oneOf = (v, list, def) => (typeof v === 'string' && list.includes(v) ? v : def);
const intIn = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : null);
// eslint-disable-next-line no-control-regex
const CONTROL = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]', 'g');
const cleanName = (v, def) => {
  const s = typeof v === 'string' ? v.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).trim() : '';
  return s || def;
};

/** Valida lo que viene en info.io. Devuelve el objeto saneado o null si no hay io utilizable. */
export function sanitizeIo(io, inputsCount, outputsCount) {
  if (!isObj(io)) return null;
  const maxIn = Math.min(MAX_ITEMS, inputsCount ?? MAX_ITEMS);
  const maxOut = Math.min(MAX_ITEMS, outputsCount ?? MAX_ITEMS);

  const outputs = [];
  const seenOut = new Set();
  for (const o of (Array.isArray(io.outputs) ? io.outputs : []).slice(0, MAX_ITEMS)) {
    if (!isObj(o)) continue;
    const n = intIn(o.n, 1, maxOut);
    if (n === null || seenOut.has(n)) continue;
    seenOut.add(n);
    outputs.push({
      n,
      name: cleanName(o.name, `Salida ${n}`),
      type: oneOf(o.type, OUTPUT_TYPES, 'generic'),
      pulseSec: intIn(o.pulseSec, 1, 600) ?? 3,
      idle: oneOf(o.idle, ['off', 'on'], 'off'),
    });
  }

  const inputs = [];
  const seenIn = new Set();
  for (const i of (Array.isArray(io.inputs) ? io.inputs : []).slice(0, MAX_ITEMS)) {
    if (!isObj(i)) continue;
    const n = intIn(i.n, 1, maxIn);
    if (n === null || seenIn.has(n)) continue;
    seenIn.add(n);
    const item = {
      n,
      name: cleanName(i.name, `Entrada ${n}`),
      type: oneOf(i.type, INPUT_TYPES, 'generic'),
      contact: oneOf(i.contact, ['NO', 'NC'], 'NO'),
      output: Number.isInteger(i.output) && seenOut.has(i.output) ? i.output : null,
    };
    const held = intIn(i.heldOpenSec, 5, 3600);
    if (held !== null) item.heldOpenSec = held;
    inputs.push(item);
  }
  inputs.sort((a, b) => a.n - b.n);
  outputs.sort((a, b) => a.n - b.n);
  return { inputs, outputs };
}

// --- Estado en memoria (se pierde al reiniciar; las entradas se completan desde access_events) ---
const inputState = new Map(); // deviceId -> Map(n -> {state, reason, ts})
const lastCommand = new Map(); // deviceId -> Map(n -> {action, ts})

export function setInputState(deviceId, n, state, reason, ts) {
  if (!inputState.has(deviceId)) inputState.set(deviceId, new Map());
  inputState.get(deviceId).set(n, { state, reason: reason ?? null, ts });
}
export function setLastCommand(deviceId, n, action, ts) {
  if (!lastCommand.has(deviceId)) lastCommand.set(deviceId, new Map());
  lastCommand.get(deviceId).set(n, { action, ts });
}
export const getInputStates = (deviceId) => Object.fromEntries(inputState.get(deviceId) ?? []);
export const getLastCommands = (deviceId) => Object.fromEntries(lastCommand.get(deviceId) ?? []);

// Estado en vivo de las salidas: lo informa el dispositivo ('device') o lo estima el servidor ('estimated').
const outputState = new Map(); // deviceId -> Map(n -> {state, ts, source})
const reportsOutputs = new Set(); // dispositivos que mandaron algún evento de salida desde que conectaron
const outputTimers = new Map(); // `${deviceId}:${n}` -> Timeout (fin de pulso estimado)

/** Normaliza 'active'/'inactive' aceptando on/off/true/false. Devuelve null si no es válido. */
export function normalizeOutputState(v) {
  if (v === true) return 'active';
  if (v === false) return 'inactive';
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (['active', 'on', 'true', '1'].includes(s)) return 'active';
  if (['inactive', 'off', 'false', '0'].includes(s)) return 'inactive';
  return null;
}

export function cancelOutputTimer(deviceId, n) {
  const k = `${deviceId}:${n}`;
  const t = outputTimers.get(k);
  if (t) {
    clearTimeout(t);
    outputTimers.delete(k);
  }
}
export function setOutputState(deviceId, n, state, ts, source = 'device') {
  if (!outputState.has(deviceId)) outputState.set(deviceId, new Map());
  outputState.get(deviceId).set(n, { state, ts, source });
  if (source === 'device') reportsOutputs.add(deviceId);
}
export const getOutputStates = (deviceId) => Object.fromEntries(outputState.get(deviceId) ?? []);
export const deviceReportsOutputs = (deviceId) => reportsOutputs.has(deviceId);
export const setOutputTimer = (deviceId, n, timer) => outputTimers.set(`${deviceId}:${n}`, timer);
/** Limpia estados de salida y timers (offline/reconexión). */
export function clearOutputStates(deviceId) {
  outputState.delete(deviceId);
  reportsOutputs.delete(deviceId);
  for (const k of [...outputTimers.keys()]) {
    if (k.startsWith(`${deviceId}:`)) {
      clearTimeout(outputTimers.get(k));
      outputTimers.delete(k);
    }
  }
}
export function forgetDevice(deviceId) {
  inputState.delete(deviceId);
  lastCommand.delete(deviceId);
  clearOutputStates(deviceId);
}
