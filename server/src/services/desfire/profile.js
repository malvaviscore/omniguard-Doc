// Perfil DESFire: validación, valores por defecto, armado del perfil para el motor y vista enmascarada (sin claves).
// "Perfil completo" (full) = { ...config sin secretos, keys: { piccCurrent, piccNew, appMaster, read, write } (hex) }.
import { KEY_TYPES, keyFromHex, randomKey, keyToHex } from './crypto.js';

export const TARGETS = ['EV1', 'EV2', 'EV3'];
export const KEY_SLOTS = ['piccCurrent', 'piccNew', 'appMaster', 'read', 'write'];
export const COMM = { plain: 0, mac: 1, full: 3 };

const bool = (v, d) => (v === undefined ? d : v === true || v === 1 || v === 'true');

export function defaultConfig() {
  return {
    target: 'EV1',
    picc: {
      currentType: 'DES', currentVersion: 0, newType: 'AES', newVersion: 1, changeKey: true, randomUid: false,
      settings: { allowChangeMaster: true, freeDirList: false, freeCreateDelete: false, configChangeable: true },
    },
    app: {
      aid: 'F51234', isoFid: null, dfName: null, keyCount: 3, diversify: true, systemId: '4F4D4E49434F4E54524F4C',
      versions: { appMaster: 1, read: 1, write: 1 },
      settings: { allowChangeMaster: true, freeDirList: false, freeCreateDelete: false, configChangeable: true, changeKeyAccess: 0 },
    },
    file: { no: 1, type: 'standard', comm: 'full', access: { read: 1, write: 2, rw: 2, change: 0 } },
    siteCode: 1,
  };
}

/** Valida el AID (número de 24 bits en hex, MSB primero). */
export function validateAid(aid) {
  const h = String(aid ?? '').trim().toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(h)) return { error: 'El AID debe tener 3 bytes en hexadecimal (6 dígitos).' };
  if (h === '000000') return { error: 'El AID 000000 está reservado (es la aplicación PICC).' };
  if (h.startsWith('FF')) return { error: 'Los AID FF0000-FFFFFF están reservados por NXP (clúster MAD reservado).' };
  return { value: h };
}
/** AID numérico (MSB primero) -> bytes en el orden en que viajan en los comandos (LSB primero). */
export const aidToWire = (aid) => Buffer.from(aid, 'hex').reverse();

const isInt = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;

/**
 * Valida una entrada de API sobre `base` (config actual o por defecto). Devuelve { config } o { error }.
 * Las claves se tratan aparte (validateKeys).
 */
export function validateConfig(input, base = defaultConfig()) {
  const i = input ?? {};
  const c = JSON.parse(JSON.stringify(base));
  if (i.target !== undefined) {
    if (!TARGETS.includes(i.target)) return { error: 'Objetivo inválido (EV1, EV2 o EV3).' };
    c.target = i.target;
  }
  const p = i.picc ?? {};
  if (p.currentType !== undefined) {
    if (!KEY_TYPES[p.currentType]) return { error: 'Tipo de clave PICC actual inválido.' };
    c.picc.currentType = p.currentType;
  }
  if (p.newType !== undefined) {
    if (!['AES', '2K3DES', '3K3DES'].includes(p.newType)) return { error: 'Tipo de nueva clave PICC inválido (AES, 2K3DES o 3K3DES).' };
    c.picc.newType = p.newType;
  }
  for (const k of ['currentVersion', 'newVersion']) {
    if (p[k] !== undefined) {
      if (!isInt(Number(p[k]), 0, 255)) return { error: 'La versión de clave debe estar entre 0 y 255.' };
      c.picc[k] = Number(p[k]);
    }
  }
  c.picc.changeKey = bool(p.changeKey, c.picc.changeKey);
  c.picc.randomUid = bool(p.randomUid, c.picc.randomUid);
  for (const k of ['allowChangeMaster', 'freeDirList', 'freeCreateDelete', 'configChangeable']) {
    c.picc.settings[k] = bool(p.settings?.[k], c.picc.settings[k]);
  }
  const a = i.app ?? {};
  if (a.aid !== undefined) {
    const r = validateAid(a.aid);
    if (r.error) return r;
    c.app.aid = r.value;
  }
  if (a.isoFid !== undefined) {
    if (a.isoFid === null || a.isoFid === '') c.app.isoFid = null;
    else {
      const n = typeof a.isoFid === 'string' ? parseInt(a.isoFid, 16) : Number(a.isoFid);
      if (!isInt(n, 1, 0xffff)) return { error: 'El ISO FID debe estar entre 0001 y FFFF (hex).' };
      c.app.isoFid = n;
    }
  }
  if (a.dfName !== undefined) {
    const s = a.dfName == null ? '' : String(a.dfName);
    if (s.length > 16 || !/^[\x20-\x7e]*$/.test(s)) return { error: 'El nombre DF admite hasta 16 caracteres ASCII.' };
    c.app.dfName = s || null;
  }
  if (c.app.dfName && !c.app.isoFid) return { error: 'El nombre DF requiere un ISO FID.' };
  if (a.keyCount !== undefined) {
    if (!isInt(Number(a.keyCount), 3, 14)) return { error: 'La cantidad de claves de la aplicación debe estar entre 3 y 14.' };
    c.app.keyCount = Number(a.keyCount);
  }
  c.app.diversify = bool(a.diversify, c.app.diversify);
  if (a.systemId !== undefined) {
    const s = String(a.systemId ?? '').replace(/\s+/g, '');
    if (!/^([0-9a-fA-F]{2}){0,21}$/.test(s)) return { error: 'El identificador de sistema debe ser hexadecimal (hasta 21 bytes).' };
    c.app.systemId = s.toUpperCase();
  }
  for (const k of ['allowChangeMaster', 'freeDirList', 'freeCreateDelete', 'configChangeable']) {
    c.app.settings[k] = bool(a.settings?.[k], c.app.settings[k]);
  }
  if (a.settings?.changeKeyAccess !== undefined) {
    const n = Number(a.settings.changeKeyAccess);
    if (![0, 14, 15].includes(n)) return { error: 'Acceso de cambio de clave: 0 (clave maestra), 14 (la misma clave) o 15 (congelado).' };
    c.app.settings.changeKeyAccess = n;
  }
  for (const k of ['appMaster', 'read', 'write']) {
    const v = a.versions?.[k];
    if (v !== undefined) {
      if (!isInt(Number(v), 0, 255)) return { error: 'La versión de clave debe estar entre 0 y 255.' };
      c.app.versions[k] = Number(v);
    }
  }
  const f = i.file ?? {};
  if (f.no !== undefined) {
    if (!isInt(Number(f.no), 0, 31)) return { error: 'El número de archivo debe estar entre 0 y 31.' };
    c.file.no = Number(f.no);
  }
  if (f.type !== undefined) {
    if (!['standard', 'backup'].includes(f.type)) return { error: 'Tipo de archivo inválido (standard o backup).' };
    c.file.type = f.type;
  }
  if (f.comm !== undefined) {
    // Los datos de la tarjeta siempre van cifrados: solo se admite el modo "full".
    if (f.comm !== 'full') return { error: 'El archivo de datos siempre usa cifrado completo (full): no se admiten otros modos de comunicación.' };
    c.file.comm = 'full';
  }
  c.file.comm = 'full';
  for (const k of ['read', 'write', 'rw', 'change']) {
    if (f.access?.[k] !== undefined) {
      const n = Number(f.access[k]);
      if (!isInt(n, 0, 2) && n !== 14 && n !== 15) return { error: 'Derechos de acceso: solo claves 0 (maestra), 1 (lectura), 2 (escritura), 14 (libre) o 15 (nunca).' };
      c.file.access[k] = n;
    }
  }
  if (i.siteCode !== undefined) {
    if (!isInt(Number(i.siteCode), 0, 0xffff)) return { error: 'El código de sitio debe estar entre 0 y 65535.' };
    c.siteCode = Number(i.siteCode);
  }
  if (c.picc.randomUid && !c.picc.changeKey && c.picc.currentType !== 'AES')
    return { error: 'El UID aleatorio requiere una clave PICC AES: active "cambiar clave PICC" o use una clave actual AES.' };
  return { config: c };
}

/**
 * Valida las claves enviadas y arma el mapa slot -> hex nuevo. `keysIn[slot]` = { hex } | { generate:true } (la versión va en config).
 * Devuelve { keys } (solo los slots a reemplazar) o { error }.
 */
export function validateKeys(keysIn, config) {
  const out = {};
  const typeOf = (slot) => (slot === 'piccCurrent' ? config.picc.currentType : slot === 'piccNew' ? config.picc.newType : 'AES');
  for (const slot of KEY_SLOTS) {
    const k = keysIn?.[slot];
    if (k == null) continue;
    if (k.generate) {
      if (slot === 'piccCurrent') return { error: 'La clave PICC actual no se puede generar: es la que tiene hoy la tarjeta (por defecto ceros).' };
      out[slot] = keyToHex(typeOf(slot), randomKey(typeOf(slot)));
    } else if (k.hex !== undefined) {
      try {
        keyFromHex(typeOf(slot), k.hex);
      } catch (e) {
        return { error: `${slot}: ${e.message}` };
      }
      out[slot] = String(k.hex).replace(/\s+/g, '').toUpperCase();
    }
  }
  return { keys: out };
}

/** Rellena las claves que faltan (perfil nuevo): actual = ceros; las demás se generan. */
export function completeKeys(keys, config) {
  const k = { ...keys };
  if (!k.piccCurrent) k.piccCurrent = '00'.repeat(KEY_TYPES[config.picc.currentType].input);
  if (!k.piccNew) k.piccNew = keyToHex(config.picc.newType, randomKey(config.picc.newType));
  for (const s of ['appMaster', 'read', 'write']) if (!k[s]) k[s] = keyToHex('AES', randomKey('AES'));
  return k;
}

/** Vista pública: nunca incluye material de clave. */
export function maskProfile(row, config) {
  return {
    id: row.id,
    name: row.name,
    active: !!row.active,
    revision: row.revision,
    ...config,
    keys: {
      piccCurrent: { configured: true, type: config.picc.currentType, version: config.picc.currentVersion },
      piccNew: { configured: true, type: config.picc.newType, version: config.picc.newVersion },
      appMaster: { configured: true, type: 'AES', version: config.app.versions.appMaster },
      read: { configured: true, type: 'AES', version: config.app.versions.read },
      write: { configured: true, type: 'AES', version: config.app.versions.write },
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const settingsByte = (s) => (s.allowChangeMaster ? 1 : 0) | (s.freeDirList ? 2 : 0) | (s.freeCreateDelete ? 4 : 0) | (s.configChangeable ? 8 : 0);
export const piccSettingsByte = (c) => settingsByte(c.picc.settings);
export const appKeySettings = (c) => {
  const ks1 = settingsByte(c.app.settings) | (c.app.settings.changeKeyAccess << 4);
  const ks2 = 0x80 | c.app.keyCount | (c.app.isoFid ? 0x20 : 0);
  return [ks1, ks2];
};

/** Perfil completo (hex) -> perfil de motor con Buffers. */
export function toEngineProfile(full) {
  const k = full.keys;
  const mk = (type, hex, version) => ({ type, key: keyFromHex(type, hex), version });
  return {
    name: full.name,
    config: full,
    piccCurrent: mk(full.picc.currentType, k.piccCurrent, full.picc.currentVersion),
    piccNew: mk(full.picc.newType, k.piccNew, full.picc.newVersion),
    changePiccKey: full.picc.changeKey,
    randomUid: full.picc.randomUid,
    piccSettingsByte: piccSettingsByte(full),
    aid: full.app.aid,
    aidWire: aidToWire(full.app.aid),
    isoFid: full.app.isoFid,
    dfName: full.app.dfName,
    keyCount: full.app.keyCount,
    appKs: appKeySettings(full),
    diversify: full.app.diversify,
    systemId: Buffer.from(full.app.systemId ?? '', 'hex'),
    master: { 0: mk('AES', k.appMaster, full.app.versions.appMaster), 1: mk('AES', k.read, full.app.versions.read), 2: mk('AES', k.write, full.app.versions.write) },
    file: { no: full.file.no, type: full.file.type, comm: COMM[full.file.comm], access: full.file.access },
    siteCode: full.siteCode,
  };
}
