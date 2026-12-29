// Licencia (1.26.1). Sin un .lic válido (firmado, emitido para este equipo) OmniGuard queda bloqueado: solo licencia,
// sesión y cambio de contraseña. Con licencia rigen sus módulos y su fecha; vencida o en otro equipo pasados los días
// de gracia: solo lectura.
// El formato de los archivos está en docs/formato-licencias.md (ver licenseFile.js).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, audit } from './db.js';
import { config } from './config.js';
import { emitSafe } from './bus.js';
import { parseLicense, buildRequestText, sameMachine, usableFingerprint, LICENSE_ERRORS, MAX_LICENSE_FILE_BYTES } from './licenseFile.js';
import { readMachine, obtainedFields } from './services/machineId.js';
import { OPTIONAL_MODULES, enabledModules, enabledWith, setLicensedModules } from './services/modules.js';
import { readAppVersion } from './services/appVersion.js';

export { MAX_LICENSE_FILE_BYTES };
export const EXPIRING_DAYS = 15; // "por vencer": quedan <= 15 días
export const GRACE_DAYS = 15; // equipo distinto con la licencia ya cargada
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const CLOCK_TOLERANCE_MS = DAY_MS;
const CLOCK_JUMP_MS = 60 * DAY_MS; // un salto mayor hacia adelante se registra solo si se mantiene 24 h
const RETRY_MS = 30_000; // archivo de licencia tomado por otro programa: se vuelve a leer enseguida
const READ_FAILURES_LIMIT = 3; // lecturas seguidas fallidas (una por hora) para tratarlo como equipo distinto

/** Hora del sistema. OMNI_LICENSE_NOW (fecha ISO) la fuerza solo bajo `node --test`. */
export function licenseNow() {
  const forced = process.env.NODE_TEST_CONTEXT !== undefined ? process.env.OMNI_LICENSE_NOW : null;
  if (forced) {
    const t = Date.parse(forced);
    if (!Number.isNaN(t)) return new Date(t);
  }
  return new Date();
}

// ---------- meta ----------
const metaGet = (key) => db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
const metaSet = (key, value) => db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
const metaDel = (key) => db.prepare('DELETE FROM meta WHERE key = ?').run(key);
const CLOCK_KEY = 'license_clock';
const ISSUED_KEY = 'license_last_issued';
const FAILURES_KEY = 'license_read_failures';

// ---------- Reloj: se recuerda la última fecha vista ----------
function readClock() {
  try {
    const c = JSON.parse(metaGet(CLOCK_KEY) ?? 'null');
    return { last: Number(c?.last) || null, jumpSince: Number(c?.jumpSince) || null };
  } catch {
    return { last: null, jumpSince: null };
  }
}
const saveClock = (last, jumpSince = null) => metaSet(CLOCK_KEY, JSON.stringify(jumpSince ? { last, jumpSince } : { last }));

/** Fecha que rige la vigencia: la del sistema, salvo que esté más de 24 h antes de la última vista. */
export function effectiveNow() {
  const real = licenseNow().getTime();
  const { last, jumpSince } = readClock();
  if (!last) saveClock(real);
  else if (real > last) {
    if (real - last <= CLOCK_JUMP_MS) {
      if (real - last >= 60_000 || jumpSince) saveClock(real);
    } else if (!jumpSince || jumpSince > real) saveClock(last, real);
    else if (real - jumpSince >= DAY_MS) saveClock(real);
  } else if (jumpSince) saveClock(last);
  return new Date(last && real < last - CLOCK_TOLERANCE_MS ? last : real);
}

// ---------- Archivo guardado ----------
export const licenseDir = () => path.join(path.dirname(config.dbFile), 'license');
export const licenseFilePath = () => path.join(licenseDir(), 'license.lic');

const row = () => db.prepare('SELECT * FROM license WHERE id = 1').get();

let cache = null; // { sha, result } del archivo guardado ya verificado
function loadStored(r) {
  if (!r?.file_sha256) return null;
  if (cache?.sha !== r.file_sha256) {
    let result;
    try {
      result = parseLicense(fs.readFileSync(licenseFilePath()));
    } catch (e) {
      // UNREADABLE: el archivo está, pero no se deja leer (antivirus, copia de seguridad). Suele ser pasajero.
      result = { ok: false, code: e.code === 'ENOENT' ? 'INVALID_FORMAT' : 'UNREADABLE', message: 'No se puede leer el archivo de licencia guardado.' };
    }
    cache = { sha: r.file_sha256, result };
  }
  return cache.result;
}
const unreadable = () => cache?.result.code === 'UNREADABLE';
const validLicense = (r = row()) => {
  const p = loadStored(r);
  return p?.ok ? p.data : null;
};
/** ¿Sin licencia válida? Se llama en cada pedido: usa el archivo ya verificado en memoria. */
export const isLocked = () => !validLicense();
let announced = null; // último bloqueo avisado por el bus (null = todavía no se evaluó)
function applyModules(opts) {
  const locked = isLocked();
  // Antes de los módulos: quienes reaccionan a 'modules:changed' ya ven el bloqueo nuevo.
  if (locked !== announced) emitSafe('license:lock', { locked: (announced = locked) });
  setLicensedModules(validLicense()?.modules ?? [], opts);
}

/** Último instante de vigencia + 1: medianoche (hora local) del día siguiente a `expiresOn`. */
function expiryEnd(expiresOn) {
  if (!expiresOn) return null;
  const [y, m, d] = expiresOn.split('-').map(Number);
  return new Date(y, m - 1, d + 1).getTime();
}
const daysUntil = (end, now) => Math.max(0, Math.ceil((end - now) / DAY_MS));
const moduleList = (keys) => OPTIONAL_MODULES.filter((m) => keys.includes(m.key)).map((m) => ({ key: m.key, name: m.name }));

/** Asegura la fila única de la licencia. Las columnas demo_* quedan sin uso (son NOT NULL: no se migra ni se borra). */
export function ensureLicense() {
  if (row()) return;
  const t = licenseNow().toISOString();
  db.prepare('INSERT INTO license(id, demo_started_at, demo_expires_at) VALUES (1, ?, ?)').run(t, t);
}

/** Al arrancar (antes de los motores): vuelve a verificar el archivo guardado y aplica sus módulos. */
export function initLicense() {
  cache = null;
  const r = row();
  const p = loadStored(r);
  if (unreadable()) console.warn('[licencia] no se pudo leer el archivo cargado; se vuelve a intentar en unos segundos.');
  else if (p) {
    const valid = p.ok ? 1 : 0;
    if (r.validation_valid !== valid) {
      db.prepare('UPDATE license SET validation_valid = ?, validation_reason = ? WHERE id = 1').run(valid, p.ok ? null : p.message);
      if (!p.ok) {
        console.warn(`[licencia] el archivo cargado no es válido (${p.code}); OmniGuard queda bloqueado.`);
        audit(null, 'license_rejected', { fileName: r.file_name, code: p.code, reason: p.message, stored: true });
      }
    }
  }
  applyModules({ silent: true });
}

/**
 * Estado de la licencia.
 *  type: 'full' (licencia válida cargada) | 'none'
 *  state: 'active' | 'expiring' | 'expired' (por fecha) | 'none'
 *  locked: no hay licencia válida (sin archivo o con uno guardado que no vale).
 *  mismatch / graceDaysLeft: el equipo no es el de la licencia; pasada la gracia, solo lectura.
 */
export function getLicenseStatus() {
  const r = row();
  const now = r ? effectiveNow().getTime() : 0;
  const p = loadStored(r);
  const base = {
    file: r?.file_sha256
      ? { name: r.file_name, size: r.file_size, sha256: r.file_sha256, uploadedAt: r.uploaded_at, uploadedBy: r.uploaded_by }
      : null,
    validation: p ? { valid: p.ok, reason: p.ok ? null : p.message } : null,
  };
  if (!p?.ok) {
    return {
      ...base, type: 'none', state: 'none', expiresAt: null, daysLeft: null, readOnly: false, locked: true,
      number: null, client: null, modules: null, expiresOn: null, mismatch: false, graceDaysLeft: null,
    };
  }
  const lic = p.data;
  const end = expiryEnd(lic.expiresOn);
  const daysLeft = end == null ? null : daysUntil(end, now);
  const state = end != null && now >= end ? 'expired' : daysLeft != null && daysLeft <= EXPIRING_DAYS ? 'expiring' : 'active';
  const since = r.mismatch_since ? Date.parse(r.mismatch_since) : null;
  const graceEnd = since == null ? null : since + GRACE_DAYS * DAY_MS;
  return {
    ...base,
    type: 'full',
    state,
    locked: false,
    expiresAt: end == null ? null : new Date(end - 1000).toISOString(),
    daysLeft,
    number: lic.number,
    client: lic.client,
    modules: moduleList(lic.modules),
    expiresOn: lic.expiresOn,
    mismatch: since != null,
    graceDaysLeft: graceEnd == null ? null : daysUntil(graceEnd, now),
    readOnly: state === 'expired' || (graceEnd != null && now >= graceEnd),
  };
}

/** Versión reducida para cualquier usuario autenticado (franja de aviso). */
export function getPublicStatus() {
  const s = getLicenseStatus();
  const keys = ['type', 'state', 'locked', 'daysLeft', 'expiresAt', 'readOnly', 'number', 'client', 'modules', 'expiresOn', 'mismatch', 'graceDaysLeft'];
  return Object.fromEntries(keys.map((k) => [k, s[k]]));
}

// ---------- Huella del equipo ----------
let reader = readMachine;
let lastReading = null;
let pendingReading = null;
/** Solo pruebas: reemplaza el lector de la huella (null = el real). */
export function setMachineReaderForTests(fn) {
  reader = fn ?? readMachine;
  lastReading = null;
  pendingReading = null;
}

const RELEVANT = ['boardUuid', 'boardSerial', 'diskSerial', 'osId', 'macs'];
const partial = (m) => m.errors?.some((e) => RELEVANT.includes(e));

function readNow() {
  pendingReading ??= Promise.resolve()
    .then(() => reader())
    .then((m) => {
      console.log(`[licencia] datos del equipo obtenidos: ${obtainedFields(m.fingerprint).join(', ') || 'ninguno'}`);
      lastReading = { ...m, at: Date.now() };
      return lastReading;
    })
    .catch((e) => {
      console.warn(`[licencia] no se pudieron leer los datos del equipo: ${e.message}`);
      return null;
    })
    .finally(() => {
      pendingReading = null;
    });
  return pendingReading;
}
/** Lectura completa de la última hora, o una nueva. */
const recentReading = () => (lastReading && !partial(lastReading) && Date.now() - lastReading.at < HOUR_MS ? lastReading : readNow());

/** 'ok' | 'other' | 'unreadable'. */
async function compareMachine(lic) {
  let m = await recentReading();
  if (m && sameMachine(lic.fingerprint, m.fingerprint)) return 'ok';
  m = await readNow();
  if (!m) return 'unreadable';
  if (sameMachine(lic.fingerprint, m.fingerprint)) return 'ok';
  return partial(m) || !usableFingerprint(m.fingerprint) ? 'unreadable' : 'other';
}

/** Compara el equipo con la licencia cargada y lleva la marca de "equipo distinto". */
export async function checkMachine() {
  if (!validLicense()) return;
  const m = await readNow();
  const lic = validLicense(); // pudo cambiar mientras se leía
  if (!lic) return;
  const match = !!m && sameMachine(lic.fingerprint, m.fingerprint);
  if (match) {
    metaDel(FAILURES_KEY);
    db.prepare('UPDATE license SET mismatch_since = NULL WHERE id = 1').run();
    return;
  }
  if (!m || partial(m) || !usableFingerprint(m.fingerprint)) {
    const failures = (Number(metaGet(FAILURES_KEY)) || 0) + 1;
    metaSet(FAILURES_KEY, String(failures));
    if (failures < READ_FAILURES_LIMIT) return;
  } else metaDel(FAILURES_KEY);
  if (row().mismatch_since) return;
  db.prepare('UPDATE license SET mismatch_since = ? WHERE id = 1').run(effectiveNow().toISOString());
  console.warn('[licencia] el equipo no coincide con el de la licencia cargada.');
  audit(null, 'license_machine_mismatch', { number: lic.number, graceDays: GRACE_DAYS });
}

// ---------- Reevaluación periódica ----------
export async function refreshLicense() {
  const before = JSON.stringify(getPublicStatus());
  const verified = cache;
  cache = null;
  loadStored(row());
  // Un archivo tomado por un momento no bloquea la operación: sigue rigiendo el mismo archivo ya verificado.
  if (unreadable() && verified?.result.ok && verified.sha === cache.sha) cache = verified;
  await checkMachine();
  applyModules();
  if (JSON.stringify(getPublicStatus()) !== before) emitSafe('license:changed');
}

/** Revisa ahora (sin bloquear el arranque) y cada hora; si el archivo no se dejó leer, enseguida. Devuelve la función para detenerlo. */
export function startLicenseMonitor({ intervalMs = HOUR_MS, retryMs = RETRY_MS } = {}) {
  let timer = null;
  let stopped = false;
  const tick = async () => {
    await refreshLicense().catch((e) => console.error('[licencia] no se pudo revisar:', e.message));
    if (stopped) return;
    timer = setTimeout(tick, unreadable() ? retryMs : intervalMs);
    timer.unref();
  };
  tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

// ---------- Cargar, previsualizar, quitar ----------
const MACHINE_UNREADABLE = 'No se pudieron leer los datos físicos del equipo. Vuelva a intentarlo en unos minutos.';
const reject = (code, message = LICENSE_ERRORS[code]) => ({ ok: false, code, message });

/**
 * Fecha contra la que se mide el vencimiento de un archivo nuevo. Una licencia emitida después de todas las cargadas
 * reinicia el registro del reloj (p. ej. si quedó adelantado por error); volver a cargar una anterior no.
 */
function evaluationTime(lic) {
  const issued = Date.parse(lic.issuedAt);
  const newer = issued > (Date.parse(metaGet(ISSUED_KEY) ?? '') || 0);
  return { newer, now: newer ? Math.max(licenseNow().getTime(), issued) : effectiveNow().getTime() };
}

/** Verifica un archivo sin guardar nada: firma, equipo y vencimiento. */
async function evaluate(buf) {
  const p = parseLicense(buf);
  if (!p.ok) return { ...reject(p.code, p.message), data: null };
  const data = p.data;
  const machine = await compareMachine(data);
  if (machine === 'unreadable') return { ...reject('MACHINE_UNREADABLE', MACHINE_UNREADABLE), data };
  if (machine === 'other') return { ...reject('OTHER_MACHINE'), data };
  const at = evaluationTime(data);
  const end = expiryEnd(data.expiresOn);
  if (end != null && at.now >= end) return { ...reject('EXPIRED'), data };
  return { ok: true, data, at };
}

export async function previewLicense(buf) {
  const r = await evaluate(buf);
  const d = r.data;
  const next = d ? enabledWith(d.modules) : null;
  return {
    valid: r.ok,
    code: r.ok ? null : r.code,
    message: r.ok ? null : r.message,
    license: d
      ? {
          number: d.number, client: d.client, issuedAt: d.issuedAt, expiresOn: d.expiresOn,
          modules: moduleList(d.modules), machineName: d.machine.name,
        }
      : null,
    disables: next ? moduleList(enabledModules().filter((k) => !next.includes(k))) : [],
  };
}

/** Carga una licencia; si no es válida no toca la anterior. */
export async function installLicense({ fileName, buf, username }) {
  const r = await evaluate(buf);
  if (!r.ok) return { ok: false, code: r.code, message: r.message };
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  fs.mkdirSync(licenseDir(), { recursive: true });
  const tmp = `${licenseFilePath()}.tmp`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, licenseFilePath());
  db.prepare(
    `UPDATE license SET key_enc = NULL, key_masked = NULL, file_name = ?, file_size = ?, file_sha256 = ?,
       uploaded_at = ?, uploaded_by = ?, validation_valid = 1, validation_reason = NULL, mismatch_since = NULL WHERE id = 1`
  ).run(fileName, buf.length, sha256, licenseNow().toISOString(), username);
  if (r.at.newer) {
    saveClock(r.at.now);
    metaSet(ISSUED_KEY, r.data.issuedAt);
  }
  metaDel(FAILURES_KEY);
  cache = null;
  applyModules();
  return { ok: true, data: r.data, sha256 };
}

/** Quita la licencia cargada: OmniGuard queda bloqueado. Los datos no se tocan. */
export function clearLicense() {
  try {
    fs.rmSync(licenseFilePath(), { force: true });
  } catch {
    /* ignorar */
  }
  db.prepare(
    `UPDATE license SET key_enc = NULL, key_masked = NULL, file_name = NULL, file_size = NULL, file_sha256 = NULL,
       uploaded_at = NULL, uploaded_by = NULL, validation_valid = NULL, validation_reason = NULL, mismatch_since = NULL WHERE id = 1`
  ).run();
  metaDel(FAILURES_KEY);
  cache = null;
  applyModules();
}

// ---------- Solicitud (.req) ----------
export async function buildLicenseRequest({ client = '', note = '' } = {}) {
  const m = await readNow();
  if (!m || !usableFingerprint(m.fingerprint)) {
    return reject('MACHINE_UNREADABLE', 'No se pudieron leer datos suficientes del equipo para generar la solicitud. Vuelva a intentarlo en unos minutos.');
  }
  const created = licenseNow();
  const requestId = `REQ-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const content = buildRequestText({
    id: requestId,
    createdAt: created.toISOString(),
    product: 'OmniGuard',
    version: readAppVersion() ?? '0.0.0',
    client,
    note,
    machine: m.machine,
    fingerprint: m.fingerprint,
    modules: OPTIONAL_MODULES.map((x) => ({ key: x.key, name: x.name, description: x.description, requires: x.requires ?? null })),
  });
  const name = String(m.machine.name ?? '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'equipo';
  const two = (n) => String(n).padStart(2, '0');
  const day = `${created.getFullYear()}${two(created.getMonth() + 1)}${two(created.getDate())}`;
  return { ok: true, fileName: `OmniGuard-${name}-${day}.req`, content, requestId };
}

// --- Modo solo lectura ---------------------------------------------------------------------------------
// Con la licencia vencida se rechaza toda escritura de CONFIGURACIÓN (POST/PUT/PATCH/DELETE) con 403 LICENSE_EXPIRED,
// salvo estas rutas (operación y licencia). Lectura (GET/HEAD/OPTIONS) siempre permitida.
// Login/logout/change-password (/api/auth/*) y /api/internal/* están montados antes del guard y no pasan por él.
export const READ_ONLY_ALLOWED = [
  ['*', /^\/api\/license(\/.*)?$/], // gestión de la licencia (solo Administrador; lo valida su router)
  ['*', /^\/api\/backup(\/.*)?$/], // respaldo de datos (solo Administrador; lo valida su router)
  ['POST', /^\/api\/devices\/\d+\/command$/], // comandos de salida de acceso
  ['POST', /^\/api\/devices\/\d+\/door$/], // abrir, liberar, bloquear o normalizar una puerta (operación)
  ['POST', /^\/api\/devices\/\d+\/ack$/], // reconocer alarma de dispositivo
  ['POST', /^\/api\/alarms\/\d+\/trigger$/], // activación manual de una alarma (operación)
  ['POST', /^\/api\/alarm-events\/\d+\/(ack|close|priority)$/], // reconocer / cerrar eventos de alarma / cambiar su prioridad
  ['POST', /^\/api\/incidents\/\d+\/advance$/], // avanzar el protocolo de una incidencia
  ['POST', /^\/api\/incidents$/], // abrir incidencia desde un protocolo (operación)
  ['PUT', /^\/api\/incidents\/\d+\/steps\/\d+$/], // marcar pasos de incidencia
  ['POST', /^\/api\/incidents\/\d+\/close$/], // cerrar incidencia
  ['POST', /^\/api\/calls\/\d+\/(open-door|hangup)$/], // operación de llamadas de intercomunicador
  ['POST', /^\/api\/telephony\/page$/], // megafonía manual (operación)
  ['*', /^\/api\/video\/whep\/[^/]+(\/[^/]+)?$/], // video en vivo (intermediario WHEP: crear, cerrar y modificar sesión)
];

/** Sin licencia válida: 403 en toda la API posterior a la sesión, salvo /api/license*. Se monta en '/api'. */
export function licenseRequired(req, res, next) {
  const [first = ''] = req.path.toLowerCase().split('/').filter(Boolean); // Express no distingue mayúsculas
  if (first === 'license' || !isLocked()) return next();
  return rejectLocked(res);
}
export const rejectLocked = (res) => res.status(403).json({ error: 'LICENSE_REQUIRED', message: 'OmniGuard no tiene una licencia activa.' });

export function licenseGuard(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (!getLicenseStatus().readOnly) return next();
  const p = req.baseUrl + req.path;
  if (READ_ONLY_ALLOWED.some(([m, re]) => (m === '*' || m === req.method) && re.test(p))) return next();
  return res.status(403).json({ error: 'LICENSE_EXPIRED', message: 'Licencia vencida: no se pueden guardar cambios.' });
}
