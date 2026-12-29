// Persistencia y validación de la configuración de dispositivos simulados.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = process.env.ACCESS_SIM_DATA ? path.resolve(process.env.ACCESS_SIM_DATA) : path.join(ROOT, 'data');
export const CONFIG_FILE = path.join(DATA, 'config.json');
export const PUBLIC = path.join(ROOT, 'public');
export const UI_PORT = Number(process.env.ACCESS_SIM_PORT) || 8098;

export const KINDS = ['reader', 'controller', 'io'];
export const TIPOS_ENTRADA = ['door', 'rex', 'tamper', 'alarm', 'generic'];
export const TIPOS_SALIDA = ['lock', 'siren', 'light', 'generic'];
export const CONTACTOS = ['NO', 'NC'];
export function log(...args) {
  console.log(`[${new Date().toTimeString().slice(0, 8)}]`, ...args);
}

export function nombreEntradaPorDefecto(i) {
  return `Entrada ${i + 1}`;
}

function defaultsPorTipo(kind) {
  if (kind === 'reader') return { inputs: 2, outputs: 1 };
  if (kind === 'io') return { inputs: 8, outputs: 8 };
  return { inputs: 4, outputs: 2 };
}

// Plantillas de E/S por tipo: entradas [nombre, tipo, contacto, salida], salidas [nombre, tipo, pulseSec].
const PLANTILLAS = {
  controller: {
    inputs: [['Sensor de puerta', 'door', 'NC', 1], ['Botón de salida', 'rex', 'NO', 1], ['Tamper', 'tamper', 'NC', 2], ['Entrada 4', 'generic', 'NO', null]],
    outputs: [['Cerradura', 'lock', 3], ['Sirena', 'siren', 10]],
  },
  reader: {
    inputs: [['Sensor de puerta', 'door', 'NC', 1], ['Botón de salida', 'rex', 'NO', 1]],
    outputs: [['Cerradura', 'lock', 3]],
  },
  io: { inputs: [], outputs: [] },
};

/** Configuración de E/S por defecto según el tipo. `opts.names` (nombres de entradas viejos) y `opts.pulse` (pulso global viejo) se usan al migrar. */
export function ioPorDefecto(kind, nIn, nOut, opts = {}) {
  const pl = PLANTILLAS[kind] ?? PLANTILLAS.io;
  const pulso = Number.isFinite(Number(opts.pulse)) && opts.pulse !== null && opts.pulse !== undefined ? Math.min(600, Math.max(1, Math.round(Number(opts.pulse)))) : null;
  const inputs = Array.from({ length: nIn }, (_, i) => {
    const t = pl.inputs[i];
    const viejo = Array.isArray(opts.names) && typeof opts.names[i] === 'string' ? opts.names[i].trim().slice(0, 40) : '';
    const e = { n: i + 1, name: viejo || (t ? t[0] : nombreEntradaPorDefecto(i)), type: t ? t[1] : 'generic', contact: t ? t[2] : 'NO', output: t && t[3] && t[3] <= nOut ? t[3] : null };
    if (e.type === 'door') e.heldOpenSec = 30;
    return e;
  });
  const outputs = Array.from({ length: nOut }, (_, i) => {
    const t = pl.outputs[i];
    const type = t ? t[1] : 'generic';
    return { n: i + 1, name: t ? t[0] : `Salida ${i + 1}`, type, pulseSec: pulso !== null && type !== 'siren' ? pulso : t ? t[2] : 3, idle: 'off' };
  });
  return { inputs, outputs };
}

export function nuevoDispositivoBase() {
  const k = defaultsPorTipo('controller');
  return {
    name: 'Controladora de prueba',
    host: 'localhost',
    port: 1883,
    deviceId: '1',
    username: '',
    password: '',
    kind: 'controller',
    inputs: k.inputs,
    outputs: k.outputs,
    io: ioPorDefecto('controller', k.inputs, k.outputs),
    healthInterval: 5,
    autoConnect: false,
    physicalDoor: false,
  };
}

const num = (v, min, max, campo, entero = true) => {
  const n = Number(v);
  if (!Number.isFinite(n) || (entero && !Number.isInteger(n)) || n < min || n > max) {
    throw new Error(`${campo} debe ser ${entero ? 'un entero' : 'un número'} entre ${min} y ${max}`);
  }
  return n;
};
const txt = (v, max, campo, { vacio = false } = {}) => {
  if (typeof v !== 'string') throw new Error(`${campo} debe ser texto`);
  const s = v.trim();
  if (!vacio && !s) throw new Error(`${campo} es obligatorio`);
  if (s.length > max) throw new Error(`${campo} es demasiado largo (máx. ${max})`);
  return s;
};

const oneOf = (v, lista, campo) => {
  if (!lista.includes(v)) throw new Error(`${campo}: valor inválido (${lista.join(', ')})`);
  return v;
};

function normalizarEntrada(raw, i, nOut, estricto) {
  const c = `Entrada ${i + 1}`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${c}: configuración inválida`);
  const name = raw.name === undefined || raw.name === null || raw.name === '' ? nombreEntradaPorDefecto(i) : txt(raw.name, 40, `${c}: el nombre`);
  const type = oneOf(raw.type ?? 'generic', TIPOS_ENTRADA, `${c}: tipo`);
  const contact = oneOf(raw.contact ?? 'NO', CONTACTOS, `${c}: contacto`);
  let output = raw.output === undefined || raw.output === null || raw.output === '' ? null : Number(raw.output);
  if (output !== null && (!Number.isInteger(output) || output < 1 || output > nOut)) {
    if (estricto) throw new Error(`${c}: la salida asociada (${raw.output}) no existe`);
    output = null;
  }
  const e = { n: i + 1, name, type, contact, output };
  if (type === 'door') e.heldOpenSec = num(raw.heldOpenSec ?? 30, 5, 3600, `${c}: el tiempo de puerta abierta`);
  return e;
}

function normalizarSalida(raw, i) {
  const c = `Salida ${i + 1}`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${c}: configuración inválida`);
  const name = raw.name === undefined || raw.name === null || raw.name === '' ? `Salida ${i + 1}` : txt(raw.name, 40, `${c}: el nombre`);
  return {
    n: i + 1,
    name,
    type: oneOf(raw.type ?? 'generic', TIPOS_SALIDA, `${c}: tipo`),
    pulseSec: num(raw.pulseSec ?? 3, 1, 600, `${c}: la duración del pulso`),
    idle: oneOf(raw.idle ?? 'off', ['off', 'on'], `${c}: estado de reposo`),
  };
}

/** Valida/migra la configuración de E/S. Si no viene en el cuerpo ni en `previo`, se genera según el tipo (migración de configs viejas). */
function validarIo(body, previo, out, b) {
  const nIn = out.inputs;
  const nOut = out.outputs;
  const delBody = body.io && typeof body.io === 'object' ? body.io : {};
  const delPrevio = previo?.io && typeof previo.io === 'object' ? previo.io : {};
  const defs = ioPorDefecto(out.kind, nIn, nOut, { names: b.inputNames, pulse: previo?.io ? undefined : b.pulseSeconds });
  const origenIn = Array.isArray(delBody.inputs) ? 'body' : Array.isArray(delPrevio.inputs) ? 'previo' : 'defs';
  const origenOut = Array.isArray(delBody.outputs) ? 'body' : Array.isArray(delPrevio.outputs) ? 'previo' : 'defs';
  const srcIn = origenIn === 'body' ? delBody.inputs : origenIn === 'previo' ? delPrevio.inputs : defs.inputs;
  const srcOut = origenOut === 'body' ? delBody.outputs : origenOut === 'previo' ? delPrevio.outputs : defs.outputs;
  const outputs = Array.from({ length: nOut }, (_, i) => normalizarSalida(srcOut[i] ?? defs.outputs[i], i));
  const inputs = Array.from({ length: nIn }, (_, i) => normalizarEntrada(srcIn[i] ?? defs.inputs[i], i, nOut, origenIn === 'body'));
  return { inputs, outputs };
}

/** Advertencias (no errores) de la configuración de E/S. */
export function advertencias(cfg) {
  const w = [];
  for (const e of cfg.io?.inputs ?? []) {
    if (e.type !== 'door') continue;
    if (e.output === null) w.push(`Entrada ${e.n} (${e.name}): sensor de puerta sin salida asociada, no se detecta puerta forzada`);
    else if (cfg.io.outputs[e.output - 1]?.type !== 'lock') w.push(`Entrada ${e.n} (${e.name}): el sensor de puerta debería asociarse a una salida de tipo cerradura (S${e.output} no lo es)`);
  }
  return w;
}

/** Valida el cuerpo de la API y devuelve un objeto saneado. `previo` es el dispositivo actual (para conservar la contraseña). */
export function validarDispositivo(body, previo = null) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Cuerpo inválido');
  const base = previo ?? nuevoDispositivoBase();
  const b = { ...base, ...body };
  const out = {};
  out.name = txt(b.name, 60, 'El nombre');
  out.host = txt(b.host, 255, 'El host');
  if (!/^[A-Za-z0-9._:-]+$/.test(out.host)) throw new Error('El host contiene caracteres no válidos');
  out.port = num(b.port, 1, 65535, 'El puerto');
  out.deviceId = txt(String(b.deviceId ?? ''), 64, 'El ID de dispositivo');
  if (!/^[A-Za-z0-9_-]+$/.test(out.deviceId)) throw new Error('El ID de dispositivo solo admite letras, números, guion y guion bajo');
  out.username = txt(b.username ?? '', 128, 'El usuario', { vacio: true });
  // Contraseña: si no viene (o viene vacía) se conserva la anterior; clearPassword la borra.
  if (body.clearPassword === true) out.password = '';
  else if (typeof body.password === 'string' && body.password !== '') out.password = txt(body.password, 256, 'La contraseña');
  else out.password = previo?.password ?? '';
  if (!KINDS.includes(b.kind)) throw new Error('Tipo inválido (reader, controller o io)');
  out.kind = b.kind;
  out.inputs = num(b.inputs, 1, 32, 'La cantidad de entradas');
  out.outputs = num(b.outputs, 0, 16, 'La cantidad de salidas');
  out.io = validarIo(body, previo, out, b);
  out.healthInterval = num(b.healthInterval, 1, 3600, 'El intervalo de health');
  out.autoConnect = b.autoConnect === true;
  out.physicalDoor = b.physicalDoor === true;
  return out;
}

export function tipoDefaults(kind) {
  const k = defaultsPorTipo(kind);
  return { ...k, io: ioPorDefecto(kind, k.inputs, k.outputs) };
}

export function cargar() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    const lista = Array.isArray(raw.devices) ? raw.devices : [];
    const out = [];
    for (const d of lista) {
      try {
        const v = validarDispositivo(d, { ...d });
        out.push({ id: typeof d.id === 'string' && d.id ? d.id : crypto.randomUUID(), ...v });
      } catch (e) {
        log('Dispositivo descartado de config.json:', e.message);
      }
    }
    return out;
  } catch (e) {
    if (e.code !== 'ENOENT') log('No se pudo leer config.json:', e.message);
    return [];
  }
}

export function guardar(devices) {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = `${CONFIG_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ devices }, null, 2), 'utf8');
  fs.renameSync(tmp, CONFIG_FILE);
}
