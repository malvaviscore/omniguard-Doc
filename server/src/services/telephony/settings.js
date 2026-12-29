// Configuración de telefonía (tabla meta, clave 'telephony_settings'). La contraseña de ARI se guarda cifrada (secrets.js).
// Variables de entorno opcionales que sobreescriben: OMNICONTROL_ARI_URL, OMNICONTROL_ARI_USER, OMNICONTROL_ARI_PASSWORD,
// OMNICONTROL_SIP_PUBLIC_HOST. Si existe <carpeta de datos>/telephony.json (lo escribe el script de instalación) y la clave meta
// no existe, se importa una sola vez (la contraseña se cifra). <datos>/telefonia-instalador.json se importa siempre (pisa lo
// guardado) y se borra. Carpeta local de audios por defecto: OMNICONTROL_SIP_SOUNDS o <datos>/sip-sounds.
import fs from 'node:fs';
import path from 'node:path';
import { db, audit } from '../../db.js';
import { isModuleEnabled } from '../modules.js';
import { config } from '../../config.js';
import { encryptSecret, decryptSecret } from '../../secrets.js';

export const SETTINGS_KEY = 'telephony_settings';
export const dataDir = () => path.dirname(config.dbFile);
export const INSTALLER_FILE = 'telefonia-instalador.json';
const RESTORED_MARK = 'audios-restaurados'; // lo deja services/backup/restore.js
const SOUNDS_FLAG = 'sip_sounds_default_v2';

/** La carpeta local vista desde Asterisk: en Windows (WSL) `C:\a\b` -> `/mnt/c/a/b`; en Linux es la misma. */
export function asteriskViewOf(dir, platform = process.platform) {
  const m = platform === 'win32' ? /^([A-Za-z]):[\\/](.*)$/.exec(dir) : null;
  return m ? `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/').replace(/\/+$/, '')}` : dir;
}
const defaultSoundsDir = () => process.env.OMNICONTROL_SIP_SOUNDS || path.join(dataDir(), 'sip-sounds');

const defaults = () => {
  const local = defaultSoundsDir();
  return {
    enabled: false,
    ariUrl: 'http://127.0.0.1:8088',
    ariUser: 'omniguard',
    ariPassword: '', // cifrada en la base
    appName: 'omniguard',
    publicHost: '',
    sipPort: 5060,
    wssPort: 8089,
    certFingerprint: '',
    ringSeconds: 30,
    recordCalls: false,
    soundsDirLocal: local,
    soundsDirAsterisk: asteriskViewOf(local),
  };
};

let cache = null;
export const invalidateSettings = () => {
  cache = null;
};

const readMeta = () => {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(SETTINGS_KEY);
  if (!row) return null;
  try {
    const v = JSON.parse(row.value);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
};

const writeMeta = (obj) => {
  db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(SETTINGS_KEY, JSON.stringify(obj));
};

/**
 * Importa <datos>/telephony.json una sola vez: si no hay nada guardado, o si se guardó sin contraseña ARI (pantalla aplicada
 * antes de que terminara la instalación de Asterisk). En ese caso se conservan el tiempo de timbre y la grabación elegidos.
 */
function importInstallerFile(saved = null) {
  const file = path.join(dataDir(), 'telephony.json');
  let src;
  try {
    if (!fs.existsSync(file)) return null;
    src = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  if (!src || typeof src !== 'object') return null;
  if (saved && !src.ariPassword) return null;
  const out = defaults();
  for (const k of ['ringSeconds', 'recordCalls']) if (saved?.[k] !== undefined) out[k] = saved[k];
  for (const k of ['ariUrl', 'ariUser', 'appName', 'publicHost', 'certFingerprint', 'soundsDirLocal', 'soundsDirAsterisk']) if (typeof src[k] === 'string' && src[k].trim()) out[k] = src[k].trim();
  if (!src.soundsDirAsterisk) out.soundsDirAsterisk = asteriskViewOf(out.soundsDirLocal);
  for (const k of ['sipPort', 'wssPort', 'ringSeconds']) if (Number.isInteger(src[k])) out[k] = src[k];
  if (typeof src.enabled === 'boolean') out.enabled = src.enabled;
  out.ariPassword = typeof src.ariPassword === 'string' && src.ariPassword ? encryptSecret(src.ariPassword) : '';
  writeMeta(out);
  return out;
}

/** Valores guardados (con la contraseña cifrada) completados con los valores por defecto. */
function stored() {
  const saved = readMeta();
  // Sin contraseña y con la dirección de fábrica: nunca se conectó a un Asterisk propio.
  const pending = saved && !saved.ariPassword && saved.ariUrl === defaults().ariUrl;
  const m = (!saved || pending ? importInstallerFile(saved) : null) ?? saved;
  const out = { ...defaults(), ...(m ?? {}) };
  if (!m?.soundsDirAsterisk) out.soundsDirAsterisk = asteriskViewOf(out.soundsDirLocal);
  out.certFingerprint = normFp(out.certFingerprint); // el instalador de Linux la escribe como AB:CD:...
  return out;
}

/** Con el módulo Telefonía desactivado se comporta como deshabilitada (lo guardado no cambia). */
const gated = (s) => (isModuleEnabled('telephony') ? s : { ...s, enabled: false });

/** Configuración efectiva en memoria (contraseña en claro, con las variables de entorno aplicadas). Uso interno: no exponer. */
export function getSettings() {
  if (cache) return gated(cache);
  const s = stored();
  let pass = '';
  if (s.ariPassword) {
    try {
      pass = decryptSecret(s.ariPassword);
    } catch {
      pass = '';
    }
  }
  const env = process.env;
  const out = {
    ...s,
    ariPassword: pass,
    ariUrl: String(env.OMNICONTROL_ARI_URL || s.ariUrl).replace(/\/+$/, ''),
    ariUser: env.OMNICONTROL_ARI_USER || s.ariUser,
    publicHost: env.OMNICONTROL_SIP_PUBLIC_HOST || s.publicHost,
  };
  if (env.OMNICONTROL_ARI_PASSWORD) out.ariPassword = env.OMNICONTROL_ARI_PASSWORD;
  cache = out;
  return gated(out);
}

/** Vista pública (API): nunca incluye la contraseña de ARI. */
export function publicSettings() {
  const { ariPassword, ...rest } = getSettings();
  return { ...rest, hasAriPassword: !!ariPassword };
}

const bool = (v) => v === true || v === 'true' || v === 1;
const normFp = (v) => String(v ?? '').replace(/[^0-9a-fA-F]/g, '').toLowerCase();
const noCtl = (s) => !/[\u0000-\u001f\u007f]/.test(s);

/**
 * Valida un cambio parcial y lo guarda. `ariPassword` solo cambia si viene no vacía.
 * Devuelve { settings (públicos), changed: [claves] } o { error }.
 */
export function saveSettings(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { error: 'Configuración inválida.' };
  const r = applyPatch(stored(), patch);
  if (r.error) return r;
  writeMeta(r.next);
  invalidateSettings();
  return { settings: publicSettings(), changed: r.changed };
}

/** Aplica y valida un cambio parcial sobre `cur` sin guardar. Devuelve { next, changed } o { error }. */
function applyPatch(cur, patch) {
  const next = { ...cur };
  const changed = [];
  const set = (k, v) => {
    if (JSON.stringify(cur[k]) !== JSON.stringify(v)) changed.push(k);
    next[k] = v;
  };
  const has = (k) => patch[k] !== undefined;
  if (has('enabled')) set('enabled', bool(patch.enabled));
  if (has('recordCalls')) set('recordCalls', bool(patch.recordCalls));
  if (has('ariUrl')) {
    const u = String(patch.ariUrl).trim().replace(/\/+$/, '');
    let ok = false;
    try {
      const p = new URL(u);
      ok = p.protocol === 'http:' || p.protocol === 'https:';
    } catch {
      /* inválida */
    }
    if (!ok || u.length > 200) return { error: 'La URL de ARI debe ser http:// o https:// (por ejemplo http://127.0.0.1:8088).' };
    set('ariUrl', u);
  }
  if (has('ariUser')) {
    const u = String(patch.ariUser).trim();
    if (!u || u.length > 64 || !noCtl(u)) return { error: 'Usuario de ARI inválido (1 a 64 caracteres).' };
    set('ariUser', u);
  }
  if (has('appName')) {
    const a = String(patch.appName).trim();
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(a)) return { error: 'El nombre de la aplicación Stasis solo admite letras, números, guion y guion bajo.' };
    set('appName', a);
  }
  if (has('publicHost')) {
    const h = String(patch.publicHost).trim();
    if (h && !/^[A-Za-z0-9.\-:[\]]{1,253}$/.test(h)) return { error: 'El host público debe ser una IP o un nombre de equipo válido.' };
    set('publicHost', h);
  }
  for (const [k, label] of [['sipPort', 'Puerto SIP'], ['wssPort', 'Puerto WSS']]) {
    if (!has(k)) continue;
    const n = Number(patch[k]);
    if (!Number.isInteger(n) || n < 1 || n > 65535) return { error: `${label} inválido (1 a 65535).` };
    set(k, n);
  }
  if (has('ringSeconds')) {
    const n = Number(patch.ringSeconds);
    if (!Number.isInteger(n) || n < 5 || n > 120) return { error: 'El tiempo de timbre debe estar entre 5 y 120 segundos.' };
    set('ringSeconds', n);
  }
  if (has('certFingerprint')) {
    const raw = String(patch.certFingerprint).trim();
    const fp = normFp(raw);
    if (raw && (fp.length !== 64 || fp.length !== raw.replace(/[:\s-]/g, '').length)) return { error: 'La huella SHA-256 del certificado debe tener 64 dígitos hexadecimales.' };
    set('certFingerprint', fp);
  }
  for (const [k, label] of [['soundsDirLocal', 'La carpeta local de audios'], ['soundsDirAsterisk', 'La carpeta de audios vista desde Asterisk']]) {
    if (!has(k)) continue;
    const d = String(patch[k]).trim();
    if (!d || d.length > 300 || !noCtl(d)) return { error: `${label} es inválida.` };
    set(k, d);
  }
  if (typeof patch.ariPassword === 'string' && patch.ariPassword !== '') {
    if (patch.ariPassword.length > 200) return { error: 'La contraseña de ARI es demasiado larga.' };
    next.ariPassword = encryptSecret(patch.ariPassword);
    changed.push('ariPassword');
  }
  return { next, changed };
}

/**
 * Importa <datos>/telefonia-instalador.json: pisa lo guardado (lo que no trae se conserva) y lo borra. Si está mal formado
 * se borra y se avisa sin mostrar su contenido (lleva la contraseña).
 */
export function importInstallerSettings() {
  const file = path.join(dataDir(), INSTALLER_FILE);
  if (!fs.existsSync(file)) return false;
  let ok = false;
  try {
    const src = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (!src || typeof src !== 'object' || Array.isArray(src)) throw new Error();
    const patch = Object.fromEntries(Object.entries(src).filter(([, v]) => v !== null && v !== undefined && !(typeof v === 'string' && !v.trim())));
    const r = applyPatch(stored(), patch);
    if (r.error) console.warn(`[telefonía] se descartó ${INSTALLER_FILE}: ${r.error}`);
    else {
      writeMeta(r.next);
      invalidateSettings();
      audit(null, 'telephony_settings', { changed: r.changed, enabled: r.next.enabled });
      ok = true;
    }
  } catch {
    console.warn(`[telefonía] se descartó ${INSTALLER_FILE}: no se pudo leer (formato inválido).`);
  }
  try {
    fs.rmSync(file, { force: true });
  } catch (e) {
    console.warn(`[telefonía] no se pudo borrar ${INSTALLER_FILE}: ${e.code ?? 'error de disco'}`);
  }
  return ok;
}

/** Copia los audios de `from` a `to`; sin `overwrite`, solo los que faltan. No borra los originales. */
function copySounds(from, to, overwrite = false) {
  if (path.resolve(from) === path.resolve(to) || !fs.existsSync(from)) return;
  fs.cpSync(from, to, { recursive: true, force: overwrite, errorOnExist: false });
}

/**
 * Una sola vez, con OMNICONTROL_SIP_SOUNDS definida: si las rutas guardadas son las de fábrica anteriores (locales en la
 * carpeta protegida de datos, y una ruta vista desde Asterisk que no coincidía) pasan a las nuevas y se copian los audios.
 * Las rutas personalizadas no se tocan.
 */
export function migrateSoundsDir() {
  if (!process.env.OMNICONTROL_SIP_SOUNDS || db.prepare('SELECT 1 FROM meta WHERE key = ?').get(SOUNDS_FLAG)) return;
  stored(); // importa antes telephony.json, si corresponde
  const m = readMeta();
  const oldLocal = path.join(dataDir(), 'sip-sounds');
  const oldAsterisk = process.platform === 'win32' ? '/mnt/c/ProgramData/OmniControl/sip-sounds' : oldLocal;
  const local = m?.soundsDirLocal ?? oldLocal;
  const asterisk = m?.soundsDirAsterisk ?? oldAsterisk;
  const factoryAsterisk = asterisk === oldAsterisk;
  // Con una ruta de Asterisk personalizada, la local va emparejada con ella: no se mueve.
  const moveLocal = local === oldLocal && (factoryAsterisk || asterisk === asteriskViewOf(oldLocal));
  const newLocal = moveLocal ? defaultSoundsDir() : local;
  try {
    if (moveLocal) copySounds(oldLocal, newLocal);
    if (m && (moveLocal || factoryAsterisk)) {
      writeMeta({ ...m, soundsDirLocal: newLocal, soundsDirAsterisk: asteriskViewOf(newLocal) });
      invalidateSettings();
    }
    db.prepare('INSERT INTO meta(key, value) VALUES (?, ?)').run(SOUNDS_FLAG, new Date().toISOString());
  } catch (e) {
    console.warn(`[telefonía] no se pudo mudar la carpeta de audios (se reintentará): ${e.message}`);
  }
}

/** Tras restaurar un respaldo los audios quedan en <datos>/sip-sounds: se llevan a la carpeta que se usa de verdad. */
export function applyRestoredSounds() {
  const mark = path.join(dataDir(), RESTORED_MARK);
  if (!fs.existsSync(mark)) return;
  try {
    copySounds(path.join(dataDir(), 'sip-sounds'), stored().soundsDirLocal, true);
    fs.rmSync(mark, { force: true });
  } catch (e) {
    console.warn(`[telefonía] no se pudieron copiar los audios restaurados (se reintentará): ${e.message}`);
  }
}

/** Arranque: carpeta de audios y archivo del instalador, antes de iniciar la telefonía. */
export function prepareTelephonySettings() {
  migrateSoundsDir();
  importInstallerSettings();
  applyRestoredSounds();
}

/** ¿Hay configuración suficiente para operar? (host público definido y contraseña de ARI). */
export const isConfigured = (s = getSettings()) => !!(s.ariUrl && s.ariUser && s.ariPassword);
