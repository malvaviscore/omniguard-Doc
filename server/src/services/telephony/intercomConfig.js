// Configuración de los dispositivos de categoría 'intercom' (columna devices.config, JSON): validación, valores por defecto,
// vista pública (sin la contraseña SIP) y búsqueda por extensión.
import crypto from 'node:crypto';
import { db } from '../../db.js';
import { encryptSecret, decryptSecret } from '../../secrets.js';

export const RING_MODES = ['alarm', 'roles', 'users', 'everyone'];
export const DOOR_MODES = ['none', 'dtmf', 'output', 'access_door'];
export const DEFAULT_ANSWER_HEADER = 'Call-Info: answer-after=0';
export const EXT_RE = /^\d{2,8}$/;
const MAX_IDS = 50;

export const defaultConfig = () => ({
  extension: '',
  cameraId: null,
  door: { mode: 'none', dtmf: '#1', deviceId: null, output: null, doorDeviceId: null },
  alarmId: null,
  ring: { mode: 'everyone', roleIds: [], userIds: [] },
  ringSeconds: null,
  paging: false,
  autoAnswerHeader: DEFAULT_ANSWER_HEADER,
});

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
/** Contraseña SIP aleatoria (24 caracteres alfanuméricos, sin símbolos ambiguos). */
export function randomSipSecret(len = 24) {
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return s;
}

// ASCII visible sin espacios: lo que aceptan los equipos SIP habituales.
const SIP_PASSWORD_RE = /^[\x21-\x7e]{8,64}$/;
/** Contraseña SIP escrita por el usuario: { value } (null si no se indicó: se genera una) o { error }. */
export function parseSipPassword(raw, extension) {
  if (raw === undefined || raw === null || raw === '') return { value: null };
  if (typeof raw !== 'string' || !SIP_PASSWORD_RE.test(raw))
    return { error: 'La contraseña SIP debe tener de 8 a 64 caracteres: letras sin acentos, números o símbolos, sin espacios.' };
  if (raw === String(extension)) return { error: 'La contraseña SIP no puede ser igual a la extensión.' };
  return { value: raw };
}

const parse = (s) => {
  if (!s) return null;
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
};

/** Configuración cruda (con sipSecret cifrado) de un dispositivo intercomunicador, o null. */
export function readConfig(deviceId) {
  const r = db.prepare(`SELECT config FROM devices WHERE id = ? AND category = 'intercom'`).get(deviceId);
  return r ? { ...defaultConfig(), ...(parse(r.config) ?? {}) } : null;
}

/** Vista pública: nunca incluye sipSecret. */
export function publicConfig(cfg) {
  if (!cfg) return null;
  const { sipSecret, ...rest } = cfg;
  return { ...rest, hasSipSecret: !!sipSecret };
}

export const secretOf = (cfg) => {
  if (!cfg?.sipSecret) return null;
  try {
    return decryptSecret(cfg.sipSecret);
  } catch {
    return null;
  }
};

/** Todos los intercomunicadores: [{ id, name, location, status, config }] (config crudo). */
export function listIntercoms() {
  return db
    .prepare(`SELECT id, name, location, status, config FROM devices WHERE category = 'intercom' ORDER BY id`)
    .all()
    .map((r) => ({ ...r, config: { ...defaultConfig(), ...(parse(r.config) ?? {}) } }));
}

export const findIntercomByExtension = (ext) => listIntercoms().find((d) => d.config.extension === String(ext)) ?? null;

/** ¿La extensión la usa otro intercomunicador (distinto de `exceptDeviceId`) o algún usuario? */
export function extensionTaken(ext, { exceptDeviceId = null, exceptUserId = null } = {}) {
  if (db.prepare('SELECT 1 FROM users WHERE sip_extension = ? AND id IS NOT ?').get(String(ext), exceptUserId)) return true;
  return listIntercoms().some((d) => d.id !== exceptDeviceId && d.config.extension === String(ext));
}

const ids = (raw, exists, label) => {
  if (raw === undefined || raw === null) return { value: [] };
  if (!Array.isArray(raw) || raw.length > MAX_IDS) return { error: `${label}: lista inválida (hasta ${MAX_IDS}).` };
  const out = [...new Set(raw.map(Number))];
  for (const n of out) if (!Number.isInteger(n) || !exists(n)) return { error: `${label}: elemento inexistente.` };
  return { value: out };
};

/**
 * Valida y normaliza la configuración de un intercomunicador. `body` puede ser parcial: lo no indicado conserva el valor
 * de `current` (o el valor por defecto). sipSecret nunca se toma del cliente: se conserva el actual.
 * Devuelve { value } (config completa sin sipSecret) o { error }.
 */
export function validateIntercomConfig(body, { deviceId = null, current = null } = {}) {
  const base = { ...defaultConfig(), ...(current ?? {}) };
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const out = {
    extension: b.extension !== undefined ? String(b.extension ?? '').trim() : base.extension,
    cameraId: b.cameraId !== undefined ? b.cameraId : base.cameraId,
    door: { ...base.door, ...(b.door && typeof b.door === 'object' ? b.door : {}) },
    alarmId: b.alarmId !== undefined ? b.alarmId : base.alarmId,
    ring: { ...base.ring, ...(b.ring && typeof b.ring === 'object' ? b.ring : {}) },
    ringSeconds: b.ringSeconds !== undefined ? b.ringSeconds : base.ringSeconds,
    paging: b.paging !== undefined ? !!b.paging : !!base.paging,
    autoAnswerHeader: b.autoAnswerHeader !== undefined ? String(b.autoAnswerHeader ?? '').trim() : base.autoAnswerHeader,
  };

  if (!EXT_RE.test(out.extension)) return { error: 'La extensión debe tener de 2 a 8 dígitos.' };
  if (extensionTaken(out.extension, { exceptDeviceId: deviceId })) return { error: 'La extensión ya está en uso por otro intercomunicador o usuario.' };

  if (out.cameraId === '' || out.cameraId === undefined) out.cameraId = null;
  if (out.cameraId !== null) {
    out.cameraId = Number(out.cameraId);
    if (!Number.isInteger(out.cameraId) || !db.prepare('SELECT 1 FROM cameras WHERE id = ?').get(out.cameraId)) return { error: 'La cámara asociada no existe.' };
  }
  if (out.alarmId === '' || out.alarmId === undefined) out.alarmId = null;
  if (out.alarmId !== null) {
    out.alarmId = Number(out.alarmId);
    if (!Number.isInteger(out.alarmId) || !db.prepare('SELECT 1 FROM alarms WHERE id = ?').get(out.alarmId)) return { error: 'La alarma a activar no existe.' };
  }

  const d = out.door;
  if (!DOOR_MODES.includes(d.mode)) return { error: `Modo de apertura de puerta inválido (${DOOR_MODES.join(', ')}).` };
  const door = { mode: d.mode, dtmf: String(d.dtmf ?? '#1').trim(), deviceId: null, output: null, doorDeviceId: null };
  if (d.mode === 'dtmf' && !/^[0-9A-Da-d*#]{1,16}$/.test(door.dtmf)) return { error: 'El código DTMF solo admite dígitos, A-D, * y # (hasta 16).' };
  if (d.mode === 'output') {
    door.deviceId = Number(d.deviceId);
    door.output = Number(d.output);
    if (!Number.isInteger(door.deviceId) || !db.prepare('SELECT 1 FROM devices WHERE id = ?').get(door.deviceId)) return { error: 'El dispositivo de la salida de apertura no existe.' };
    if (!Number.isInteger(door.output) || door.output < 1 || door.output > 1024) return { error: 'La salida de apertura es inválida (1 a 1024).' };
  } else if (d.mode === 'access_door') {
    door.doorDeviceId = Number(d.doorDeviceId);
    if (!Number.isInteger(door.doorDeviceId) || !db.prepare(`SELECT 1 FROM devices WHERE id = ? AND category = 'access'`).get(door.doorDeviceId))
      return { error: 'La puerta de apertura debe ser un dispositivo de control de acceso.' };
  }
  out.door = door;

  const r = out.ring;
  if (!RING_MODES.includes(r.mode)) return { error: `Modo de timbrado inválido (${RING_MODES.join(', ')}).` };
  const roles = ids(r.roleIds, (n) => !!db.prepare('SELECT 1 FROM roles WHERE id = ?').get(n), 'Roles de timbrado');
  if (roles.error) return roles;
  const users = ids(r.userIds, (n) => !!db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1').get(n), 'Usuarios de timbrado');
  if (users.error) return users;
  if (r.mode === 'roles' && !roles.value.length) return { error: 'Indique al menos un rol para el timbrado.' };
  if (r.mode === 'users' && !users.value.length) return { error: 'Indique al menos un usuario para el timbrado.' };
  out.ring = { mode: r.mode, roleIds: roles.value, userIds: users.value };

  if (out.ringSeconds === '' || out.ringSeconds === undefined) out.ringSeconds = null;
  if (out.ringSeconds !== null) {
    out.ringSeconds = Number(out.ringSeconds);
    if (!Number.isInteger(out.ringSeconds) || out.ringSeconds < 5 || out.ringSeconds > 120) return { error: 'El tiempo de timbre debe estar entre 5 y 120 segundos.' };
  }
  if (!/^[A-Za-z0-9-]{1,40}:\s?[^\r\n]{1,100}$/.test(out.autoAnswerHeader)) return { error: 'La cabecera de contestación automática debe tener la forma «Nombre: valor».' };
  return { value: out };
}

/** Guarda la configuración (cifrando el secreto SIP). `secretPlain` = nueva contraseña; si no se indica, se conserva la actual. */
export function writeConfig(deviceId, cfg, { secretPlain = null } = {}) {
  const cur = readConfig(deviceId);
  const sipSecret = secretPlain ? encryptSecret(secretPlain) : cur?.sipSecret ?? encryptSecret(randomSipSecret());
  db.prepare('UPDATE devices SET config = ? WHERE id = ?').run(JSON.stringify({ ...cfg, sipSecret }), deviceId);
}
