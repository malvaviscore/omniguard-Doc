// Ajustes y último resultado del respaldo (tabla meta, clave 'backup_settings'). La contraseña nunca se guarda: solo la
// sal y la clave maestra derivada, cifrada con el secreto del servidor.
import fs from 'node:fs';
import path from 'node:path';
import { db, now } from '../../db.js';
import { config } from '../../config.js';
import { encryptSecret, decryptSecret } from '../../secrets.js';
import { deriveMasterKey, newKdf } from './format.js';

const KEY = 'backup_settings';
export const MIN_PASSWORD = 10;
export const dataDir = () => path.dirname(config.dbFile);
export const defaultDir = () => path.join(dataDir(), 'backups');

export function readState() {
  try {
    const v = db.prepare('SELECT value FROM meta WHERE key = ?').get(KEY)?.value;
    return v ? JSON.parse(v) : {};
  } catch {
    return {};
  }
}
export function patchState(patch) {
  const next = { ...readState(), ...patch };
  db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(next));
  return next;
}

/** Ajustes efectivos, con valores por defecto. */
export function getBackupSettings(s = readState()) {
  return { configured: !!s.keyEnc, enabled: !!s.enabled && !!s.keyEnc, dir: s.dir || defaultDir(), time: s.time || '03:00' };
}

/** Clave maestra guardada (null si no está configurado o no se puede descifrar). */
export function masterKey(s = readState()) {
  if (!s.keyEnc || !s.kdf) return null;
  try {
    return { key: Buffer.from(decryptSecret(s.keyEnc), 'base64'), kdf: s.kdf };
  } catch {
    return null;
  }
}

export async function setPassword(password) {
  const kdf = newKdf();
  const key = await deriveMasterKey(password, kdf);
  patchState({ kdf, keyEnc: encryptSecret(key.toString('base64')), passwordSetAt: now() });
}

const isInside = (parent, child) => {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/** Carpeta destino válida: absoluta y fuera de las grabaciones. Devuelve { dir } o { error }. */
export function checkDestination(value, recordingsRoot) {
  const raw = String(value ?? '').trim();
  if (!raw) return { dir: defaultDir() };
  const absolute = process.platform === 'win32' ? /^([a-zA-Z]:[\\/]|\\\\[^\\]+\\[^\\]+)/.test(raw) : path.isAbsolute(raw);
  // eslint-disable-next-line no-control-regex
  if (!absolute || raw.length > 260 || /[\u0000-\u001f]/.test(raw)) return { error: 'La carpeta de destino debe ser una ruta completa.' };
  const dir = path.resolve(raw);
  const roots = [recordingsRoot, path.join(dataDir(), 'recordings')].filter(Boolean).map((r) => path.resolve(r));
  if (roots.some((r) => isInside(r, dir))) return { error: 'La carpeta de destino no puede estar dentro de las grabaciones.' };
  return { dir };
}

/** Carpeta existente más cercana (para saber en qué disco quedará). */
export function existingAncestor(dir) {
  let cur = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(cur)) return cur;
    const up = path.dirname(cur);
    if (up === cur) return cur;
    cur = up;
  }
}

export function sameDisk(a, b) {
  try {
    return fs.statSync(existingAncestor(a)).dev === fs.statSync(existingAncestor(b)).dev;
  } catch {
    return false;
  }
}
