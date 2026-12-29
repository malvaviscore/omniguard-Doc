// Módulos a elección (1.25.0). La elección vive en meta.modules (JSON: claves de los opcionales activos); sin clave o
// ilegible, todos activos. Desactivar un módulo no borra datos ni niveles de permiso: solo se dejan de aplicar.
// El instalador deja <datos>/modulos.json (se importa al arrancar y se borra) y lee <datos>/modulos-activos.txt.
// Licencia: activo = elegido, licenciado y con su requisito activo. meta.modules y modulos-activos.txt guardan
// la ELECCIÓN; license.js informa lo licenciado con setLicensedModules (este archivo no lo importa: evitaría ciclos).
// Sin dependencias de otros servicios (perms.js y los motores lo importan).
import fs from 'node:fs';
import path from 'node:path';
import { db, audit } from '../db.js';
import { config } from '../config.js';
import { emitSafe } from '../bus.js';
import { PRIVILEGE_KEYS } from '../constants.js';

const META_KEY = 'modules';
export const MODULES_FILE = 'modulos.json';
export const ACTIVE_FILE = 'modulos-activos.txt';

export const OPTIONAL_MODULES = [
  { key: 'alarms', name: 'Alarmas y protocolos', description: 'Alarmas, incidencias, protocolos y perfiles de operador.' },
  { key: 'automations', name: 'Automatizaciones', description: 'Reglas y acciones automáticas.', requires: 'alarms' },
  { key: 'access', name: 'Control de acceso y lector de tarjetas', description: 'Puertas, salidas, eventos de acceso y lectura de tarjetas.' },
  { key: 'credentials', name: 'Acreditaciones', description: 'Tarjetas DESFire, empresas y zonas.', requires: 'access' },
  { key: 'reports', name: 'Informes', description: 'Reportes en pantalla, Excel y PDF.' },
  { key: 'telephony', name: 'Telefonía e intercomunicadores', description: 'Llamadas, intercomunicadores y megafonía (Asterisk).' },
];
export const FIXED_MODULES = [
  { key: 'video', name: 'Video en vivo', description: 'Cámaras y grilla de video.' },
  { key: 'recording', name: 'Grabación', description: 'Grabación y reproducción.' },
  { key: 'maps', name: 'Mapas', description: 'Planos en vivo y editor.' },
  { key: 'devices', name: 'Dispositivos CCTV', description: 'Cámaras, NVR y demás equipos.' },
  { key: 'users', name: 'Usuarios', description: 'Cuentas, roles y permisos.' },
  { key: 'audit', name: 'Auditoría', description: 'Registro de eventos.' },
  { key: 'backup', name: 'Respaldo', description: 'Copias de seguridad.' },
  { key: 'security', name: 'Seguridad', description: 'HTTPS y segundo factor.' },
  { key: 'license', name: 'Licencia', description: 'Estado y carga de licencia.' },
  { key: 'monitor', name: 'Monitoreo', description: 'Estado de los dispositivos.' },
];
export const OPTIONAL_KEYS = OPTIONAL_MODULES.map((m) => m.key);
const nameOf = (key) => OPTIONAL_MODULES.find((m) => m.key === key)?.name ?? key;

// Módulos de permisos (constants.MODULES) y privilegios que pertenecen a otro módulo.
const ALIAS = {
  incidents: 'alarms',
  card_reader: 'access',
  ...Object.fromEntries(PRIVILEGE_KEYS.filter((k) => k !== 'video:playback').map((k) => [k, 'alarms'])),
  make_calls: 'telephony',
  manage_telephony: 'telephony',
};

const dataDir = () => path.dirname(config.dbFile);

/** Lista tolerante (datos guardados o importados): ignora claves desconocidas y agrega la dependencia que falte. */
function tolerant(list) {
  const set = new Set(list.filter((k) => OPTIONAL_KEYS.includes(k)));
  for (const m of OPTIONAL_MODULES) if (m.requires && set.has(m.key)) set.add(m.requires);
  return OPTIONAL_KEYS.filter((k) => set.has(k));
}

let cache = null;
function load() {
  if (cache) return cache;
  try {
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_KEY);
    const v = row ? JSON.parse(row.value) : null;
    cache = new Set(Array.isArray(v) ? tolerant(v) : OPTIONAL_KEYS);
  } catch {
    return new Set(OPTIONAL_KEYS); // sin base lista o dato ilegible: todos activos
  }
  return cache;
}
// Claves licenciadas (vacío = sin licencia válida; null = todavía no lo informó license.js).
let licensed = null;
const isLicensed = (key) => !licensed || licensed.has(key);
/** Licenciado, y también su requisito. */
const available = (key) => {
  const req = OPTIONAL_MODULES.find((m) => m.key === key)?.requires;
  return isLicensed(key) && (!req || available(req));
};
/** Activo de verdad. */
function active(key, chosen = load()) {
  const req = OPTIONAL_MODULES.find((m) => m.key === key)?.requires;
  return chosen.has(key) && isLicensed(key) && (!req || active(req, chosen));
}

/** Solo pruebas. */
export const invalidateModules = () => {
  cache = null;
};

/** ¿Está activo? Acepta claves de módulo, de permisos (incidents, card_reader) y de privilegios. Las fijas siempre. */
export function isModuleEnabled(key) {
  const k = ALIAS[key] ?? key;
  return OPTIONAL_KEYS.includes(k) ? active(k) : true;
}

/** Opcionales activos (lo efectivo). */
export const enabledModules = () => OPTIONAL_KEYS.filter((k) => active(k));
/** Elección del administrador, se aplique o no. */
export const chosenModules = () => OPTIONAL_KEYS.filter((k) => load().has(k));

/** Lo que quedaría activo con esta lista de licenciados (vista previa de una licencia). */
export function enabledWith(list) {
  const prev = licensed;
  licensed = list == null ? null : new Set(list);
  try {
    return enabledModules();
  } finally {
    licensed = prev;
  }
}

/** La llama license.js. `silent` en el arranque (todavía no hay motores a los que avisar). */
export function setLicensedModules(list, { silent = false } = {}) {
  const prev = enabledModules();
  licensed = list == null ? null : new Set(list.filter((k) => OPTIONAL_KEYS.includes(k)));
  const now = enabledModules();
  const enabled = now.filter((k) => !prev.includes(k));
  const disabled = prev.filter((k) => !now.includes(k));
  if (!silent && (enabled.length || disabled.length)) emitSafe('modules:changed', { modules: now, enabled, disabled });
  return { enabled, disabled };
}

export function listModules() {
  return [
    ...FIXED_MODULES.map((m) => ({ ...m, fixed: true, enabled: true, licensed: true, requires: null })),
    ...OPTIONAL_MODULES.map((m) => ({ ...m, fixed: false, enabled: isModuleEnabled(m.key), licensed: isLicensed(m.key), requires: m.requires ?? null })),
  ];
}

export function writeActiveFile() {
  try {
    fs.writeFileSync(path.join(dataDir(), ACTIVE_FILE), chosenModules().join(','), 'utf8');
  } catch (e) {
    console.warn(`[módulos] no se pudo escribir ${ACTIVE_FILE}: ${e.message}`);
  }
}

/** Validación estricta (API). Devuelve { error } o { modules }. */
export function validateModules(list) {
  if (!Array.isArray(list)) return { error: 'Se requiere modules (lista de claves).' };
  for (const k of list) {
    if (FIXED_MODULES.some((m) => m.key === k)) return { error: `El módulo «${k}» está siempre incluido y no se puede cambiar.` };
    if (!OPTIONAL_KEYS.includes(k)) return { error: `Módulo desconocido: ${String(k).slice(0, 40)}` };
  }
  for (const m of OPTIONAL_MODULES)
    if (m.requires && list.includes(m.key) && !list.includes(m.requires)) return { error: `«${m.name}» requiere «${nameOf(m.requires)}».` };
  return { modules: OPTIONAL_KEYS.filter((k) => list.includes(k)) };
}

/** Guarda la elección, actualiza el archivo y avisa a los motores. Devuelve { modules, enabled, disabled } (nombres de lo efectivo). */
function store(modules) {
  const prev = enabledModules();
  db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(META_KEY, JSON.stringify(modules));
  cache = new Set(modules);
  writeActiveFile();
  const effective = enabledModules();
  const enabled = effective.filter((k) => !prev.includes(k));
  const disabled = prev.filter((k) => !effective.includes(k));
  if (enabled.length || disabled.length) emitSafe('modules:changed', { modules: effective, enabled, disabled });
  return { modules, enabled: enabled.map(nameOf), disabled: disabled.map(nameOf) };
}

/**
 * Elección del administrador. Activar algo no licenciado se rechaza ({ error, code: 'MODULE_NOT_LICENSED' }); lo que no
 * está disponible por la licencia conserva su elección guardada aunque no venga en la lista.
 */
export function setModules(list) {
  const v = validateModules(list);
  if (v.error) return v;
  const no = v.modules.find((k) => !isLicensed(k));
  if (no) return { error: `«${nameOf(no)}» no está incluido en la licencia.`, code: 'MODULE_NOT_LICENSED' };
  const keep = new Set(v.modules);
  for (const k of chosenModules()) {
    if (available(k)) continue;
    const req = OPTIONAL_MODULES.find((m) => m.key === k).requires;
    if (!req || !available(req) || keep.has(req)) keep.add(k); // si el usuario quitó el requisito, se va con él
  }
  return store(OPTIONAL_KEYS.filter((k) => keep.has(k)));
}

/** Al arrancar: importa la elección del instalador (y la borra) y deja escrito el archivo de módulos activos. */
export function initModules() {
  const file = path.join(dataDir(), MODULES_FILE);
  if (fs.existsSync(file)) {
    try {
      const src = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      if (!Array.isArray(src?.modules)) throw new Error('falta la lista «modules»');
      const r = store(tolerant(src.modules));
      if (r.enabled.length || r.disabled.length) audit(null, 'modules_updated', { enabled: r.enabled, disabled: r.disabled, source: 'installer' });
    } catch (e) {
      console.warn(`[módulos] no se pudo importar ${MODULES_FILE}: ${e.message}`);
    }
    try {
      fs.rmSync(file, { force: true });
    } catch (e) {
      console.warn(`[módulos] no se pudo borrar ${MODULES_FILE}: ${e.message}`);
    }
  }
  writeActiveFile();
}
