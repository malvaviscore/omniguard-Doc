// Ejecución del respaldo cifrado (manual o diario): copia consistente de la base, secreto y archivos de datos.
// Sin grabaciones, exportaciones de incidentes, respaldos previos ni el código inicial. Una sola ejecución a la vez.
import fs from 'node:fs';
import path from 'node:path';
import { db, audit, now } from '../../db.js';
import { config } from '../../config.js';
import { emitAdmin } from '../../realtime.js';
import { getSettings as getTelephonySettings } from '../telephony/settings.js';
import { readAppVersion } from '../appVersion.js';
import { stamp } from '../preUpdate.js';
import { writeBackup, readBackup } from './format.js';
import { getBackupSettings, readState, patchState, masterKey, dataDir } from './settings.js';
import { rotate, isDue, NAME_RE } from './schedule.js';

const TMP_PREFIX = '.respaldo-tmp-';
const MARGIN = 100 * 1024 * 1024;
let running = null; // { kind, startedAt, step, promise }

export const backupStatus = () => (running ? { running: true, kind: running.kind, startedAt: running.startedAt, step: running.step } : { running: false });

/** Archivos regulares de una carpeta (recursivo, sin enlaces) como entradas { name, file, size }. */
function folderEntries(root, prefix, out = []) {
  let list;
  try {
    list = fs.readdirSync(root, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT') return out;
    throw e;
  }
  for (const d of list) {
    const full = path.join(root, d.name);
    const name = `${prefix}/${d.name}`;
    if (d.isDirectory()) folderEntries(full, name, out);
    else if (d.isFile() && !d.name.endsWith('.tmp')) out.push({ name, file: full, size: fs.statSync(full).size });
  }
  return out;
}

function dataEntries() {
  const base = dataDir();
  const sounds = getTelephonySettings().soundsDirLocal || path.join(base, 'sip-sounds');
  const out = [
    ...folderEntries(path.join(base, 'credential-photos'), 'credential-photos'),
    ...folderEntries(path.join(base, 'maps'), 'maps'),
    ...folderEntries(sounds, 'sip-sounds'),
    ...folderEntries(path.join(base, 'license'), 'license'),
    ...folderEntries(path.join(base, 'tls'), 'tls'), // los puestos siguen confiando en la misma CA
  ];
  const tel = path.join(base, 'telephony.json');
  if (fs.existsSync(tel)) out.push({ name: 'telephony.json', file: tel, size: fs.statSync(tel).size });
  return out;
}

const freeBytes = (dir) => {
  const s = fs.statfsSync(dir);
  return s.bavail * s.bsize;
};

const sizeOf = (f) => {
  try {
    return fs.statSync(f).size;
  } catch {
    return 0;
  }
};

/** Archivos de respaldo propios en la carpeta destino, del más nuevo al más antiguo. */
export function listBackups() {
  const { dir } = getBackupSettings();
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .map((name) => ({ name, m: NAME_RE.exec(name) }))
    .filter((x) => x.m)
    .map(({ name, m }) => {
      const [, d, t] = m;
      const at = new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), +t.slice(0, 2), +t.slice(2, 4), +t.slice(4, 6));
      return { name, kind: m[3], at: at.toISOString(), size: sizeOf(path.join(dir, name)) };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

async function doBackup(kind, state) {
  const settings = getBackupSettings();
  const master = masterKey();
  if (!master) throw new Error('El respaldo no está configurado (defina la contraseña de respaldo).');
  const { dir } = settings;
  fs.mkdirSync(dir, { recursive: true });
  const entries = dataEntries();
  const estimate = sizeOf(config.dbFile) + sizeOf(`${config.dbFile}-wal`) + entries.reduce((n, e) => n + e.size, 0);
  if (freeBytes(dir) < estimate + MARGIN) throw new Error('No hay espacio libre suficiente en la carpeta de destino.');
  if (freeBytes(dataDir()) < sizeOf(config.dbFile) + sizeOf(`${config.dbFile}-wal`) + MARGIN) throw new Error('No hay espacio libre suficiente en el disco de datos para copiar la base.');

  let when = new Date();
  let name = `omniguard-respaldo-${stamp(when)}-${kind}.ogbak`;
  while (fs.existsSync(path.join(dir, name))) {
    when = new Date(when.getTime() + 1000);
    name = `omniguard-respaldo-${stamp(when)}-${kind}.ogbak`;
  }
  const final = path.join(dir, name);
  const partial = `${final}.tmp`;
  // La copia sin cifrar de la base se hace en la carpeta de datos, nunca en el destino.
  const work = fs.mkdtempSync(path.join(dataDir(), TMP_PREFIX));
  try {
    state.step = 'Copiando la base de datos';
    const copy = path.join(work, 'omnicontrol.db');
    await db.backup(copy);
    const all = [
      { name: 'omnicontrol.db', file: copy, size: fs.statSync(copy).size },
      { name: '.secret', data: Buffer.from(config.sessionSecret, 'utf8') },
      ...entries,
    ];
    state.step = 'Cifrando';
    fs.rmSync(partial, { force: true });
    await writeBackup(partial, { masterKey: master.key, kdf: master.kdf, meta: { createdAt: when.toISOString(), appVersion: readAppVersion(), kind }, entries: all });
    state.step = 'Verificando';
    const check = await readBackup(partial, { masterKey: master.key });
    if (check.entries.length !== all.length) throw new Error('La verificación del respaldo falló.');
    fs.renameSync(partial, final);
    return { name, size: fs.statSync(final).size, dir };
  } finally {
    fs.rmSync(partial, { force: true });
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Inicia un respaldo en segundo plano. Devuelve { started: false } si ya hay uno en curso; si no,
 * { started: true, promise } (la promesa nunca rechaza).
 */
export function startBackup({ kind = 'manual', userId = null } = {}) {
  if (running) return { started: false, promise: running.promise };
  const state = { kind, startedAt: now(), step: 'Preparando' };
  running = state;
  state.promise = (async () => {
    try {
      const r = await doBackup(kind, state);
      patchState({ lastOk: { at: now(), file: r.name, size: r.size, kind } });
      audit(userId, 'backup_created', { file: r.name, size: r.size, kind });
      if (kind === 'diario') rotate(r.dir); // solo tras un respaldo nuevo correcto
      return { ok: true, ...r };
    } catch (e) {
      const message = e.code === 'EACCES' || e.code === 'EPERM' ? 'El servicio no tiene permiso para escribir en la carpeta de destino.' : e.message;
      console.error(`[respaldo] ${e.message}`);
      patchState({ lastError: { at: now(), message, kind } });
      audit(userId, 'backup_failed', { kind, error: message });
      return { ok: false, error: message };
    } finally {
      running = null;
      emitAdmin('backup:status', { running: false });
    }
  })();
  emitAdmin('backup:status', { running: true });
  return { started: true, promise: state.promise };
}

/** 'failed' (el último intento falló), 'stale' (más de 48 h sin uno correcto) o null. Solo si está activado. */
export function backupAlert(state = readState(), at = Date.now()) {
  if (!getBackupSettings(state).enabled) return null;
  const ok = state.lastOk ? Date.parse(state.lastOk.at) : null;
  const err = state.lastError ? Date.parse(state.lastError.at) : null;
  if (err && (!ok || err > ok)) return 'failed';
  const since = ok ?? Date.parse(state.enabledAt ?? '');
  return since && at - since > 48 * 60 * 60 * 1000 ? 'stale' : null;
}

export function startBackupScheduler() {
  const startedAt = Date.now();
  // Restos de una ejecución interrumpida (contienen una copia sin cifrar de la base).
  try {
    for (const f of fs.readdirSync(dataDir())) if (f.startsWith(TMP_PREFIX)) fs.rmSync(path.join(dataDir(), f), { recursive: true, force: true });
  } catch (e) {
    console.warn(`[respaldo] no se pudieron limpiar temporales: ${e.message}`);
  }
  const tick = () => {
    try {
      const state = readState();
      const s = getBackupSettings(state);
      if (!s.enabled || running) return;
      const lastAt = Date.parse(state.scheduledAt ?? '') || 0;
      if (!isDue({ now: Date.now(), time: s.time, lastAt, startedAt })) return;
      patchState({ scheduledAt: now() });
      startBackup({ kind: 'diario' });
    } catch (e) {
      console.error(`[respaldo] programador: ${e.message}`);
    }
  };
  setInterval(tick, 30_000).unref?.();
}
