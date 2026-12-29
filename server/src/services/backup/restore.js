// Restauración de un respaldo (.ogbak) o de una copia previa a una actualización (.db). Se usa desde src/cli/restaurar.js
// con el servidor detenido. No importa config.js ni db.js (crearían archivos).
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import Database from 'better-sqlite3';
import { BackupError, readBackup, readHeader, writeEntry } from './format.js';
import { compareVersions, readAppVersion } from '../appVersion.js';
import { stamp } from '../preUpdate.js';

const DB_ENTRY = 'omnicontrol.db';
const DIRS = ['credential-photos', 'maps', 'sip-sounds', 'license', 'tls'];
const FILES = ['.secret', 'telephony.json'];
const SIDECARS = ['-wal', '-shm', '-journal'];

/** Lista blanca de rutas dentro de un respaldo (sin '..', rutas absolutas, separadores de Windows ni nombres raros). */
export function allowedEntry(name) {
  if (name === DB_ENTRY || FILES.includes(name)) return true;
  if (/[\\:\u0000-\u001f]/.test(name)) return false;
  const [dir, ...rest] = name.split('/');
  return DIRS.includes(dir) && rest.length > 0 && rest.length <= 4 && rest.every((s) => s && s !== '.' && s !== '..' && !/[. ]$/.test(s));
}

/** ¿Hay algo escuchando en el puerto del servidor? */
export function portInUse(port) {
  return new Promise((resolve) => {
    const s = net.connect({ port, host: '127.0.0.1' });
    const done = (v) => {
      s.destroy();
      resolve(v);
    };
    s.setTimeout(1500, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

/** Falla si otro proceso tiene la base abierta (bloqueo exclusivo). Una base ausente o dañada no impide restaurar. */
export function assertDbFree(dbFile) {
  if (!fs.existsSync(dbFile)) return;
  let db;
  try {
    db = new Database(dbFile, { timeout: 500, fileMustExist: true });
    db.pragma('locking_mode = EXCLUSIVE');
    db.exec('BEGIN EXCLUSIVE; COMMIT');
  } catch (e) {
    if (/^SQLITE_(BUSY|LOCKED)/.test(e.code ?? '')) throw new BackupError('IN_USE', 'La base de datos está en uso: detenga el servidor antes de restaurar.');
    if (!/^SQLITE_(NOTADB|CORRUPT)/.test(e.code ?? '')) throw e;
  } finally {
    db?.close();
  }
}

function inspectDb(file) {
  let db;
  try {
    db = new Database(file, { fileMustExist: true });
    const rows = db.pragma('integrity_check');
    if (rows.length !== 1 || rows[0].integrity_check !== 'ok') throw new BackupError('DB_INTEGRITY', 'La base de datos del respaldo no supera la comprobación de integridad.');
    const has = (t) => !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(t);
    if (!has('users')) throw new BackupError('DB_INTEGRITY', 'El archivo no contiene una base de datos de OmniGuard.');
    const version = has('meta') ? db.prepare(`SELECT value FROM meta WHERE key = 'app_version'`).get()?.value ?? null : null;
    // Los tokens de escritorio restaurados dejan de valer.
    if (has('api_tokens')) db.prepare('DELETE FROM api_tokens').run();
    return { version };
  } catch (e) {
    if (e instanceof BackupError) throw e;
    throw new BackupError('DB_INTEGRITY', 'La base de datos del respaldo está dañada.');
  } finally {
    db?.close();
  }
}

/** Como root en Linux: lo restaurado queda con el dueño de la carpeta de datos. */
function chownTree(target, uid, gid) {
  const st = fs.lstatSync(target);
  fs.lchownSync(target, uid, gid);
  if (st.isDirectory()) for (const f of fs.readdirSync(target)) chownTree(path.join(target, f), uid, gid);
}

const exists = (p) => {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

/**
 * Restaura `file` en `dataDir`. Todo se descifra y comprueba en una carpeta temporal antes de tocar nada; lo actual se
 * mueve a antes-de-restaurar-<fecha>/ y ante cualquier fallo se revierte.
 * `confirm(info)` puede cancelar; `hooks.afterPlace(nombre)` es solo para pruebas.
 */
export async function restore({ file, dataDir, dbName = DB_ENTRY, password, appVersion = readAppVersion(), confirm, hooks = {}, now = new Date() }) {
  if (!fs.existsSync(file)) throw new BackupError('NOT_FOUND', `No existe el archivo ${file}.`);
  const snapshot = /\.db$/i.test(file);
  const checkVersion = (v) => {
    if (v && appVersion && compareVersions(v, appVersion) > 0)
      throw new BackupError('NEWER', `El respaldo es de la versión ${v}, más nueva que la instalada (${appVersion}). Actualice OmniGuard antes de restaurar.`);
  };
  fs.mkdirSync(dataDir, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(dataDir, '.restaurando-'));
  try {
    let info = { snapshot };
    if (snapshot) {
      fs.copyFileSync(file, path.join(tmp, DB_ENTRY));
    } else {
      const header = await readHeader(file);
      checkVersion(header.appVersion);
      info = { snapshot, createdAt: header.createdAt ?? null, version: header.appVersion ?? null };
      await readBackup(file, {
        password,
        onEntry: async (name, size, chunks) => {
          if (!allowedEntry(name)) throw new BackupError('BAD_PATH', 'El respaldo contiene una ruta no permitida.');
          const target = path.join(tmp, ...name.split('/'));
          fs.mkdirSync(path.dirname(target), { recursive: true });
          await writeEntry(chunks, target);
        },
      });
      for (const need of [DB_ENTRY, '.secret'])
        if (!exists(path.join(tmp, need))) throw new BackupError('DAMAGED', 'Al respaldo le faltan la base de datos o el secreto.');
    }
    const found = inspectDb(path.join(tmp, DB_ENTRY));
    checkVersion(found.version);
    info.version = info.version ?? found.version;
    if (confirm && !(await confirm(info))) throw new BackupError('CANCELLED', 'Restauración cancelada: no se modificó nada.');

    // Un respaldo anterior a 1.23.0 no trae tls/: los certificados actuales se quedan.
    const dirs = DIRS.filter((d) => d !== 'tls' || exists(path.join(tmp, d)));
    const names = [dbName, ...SIDECARS.map((s) => dbName + s), ...(snapshot ? [] : [...FILES, ...dirs])];
    const aside = path.join(dataDir, `antes-de-restaurar-${stamp(now)}`);
    fs.mkdirSync(aside);
    const owner = process.getuid?.() === 0 ? fs.statSync(dataDir) : null;
    if (owner) chownTree(aside, owner.uid, owner.gid);
    const moved = [];
    const placed = [];
    try {
      for (const n of names) {
        if (!exists(path.join(dataDir, n))) continue;
        fs.renameSync(path.join(dataDir, n), path.join(aside, n));
        moved.push(n);
      }
      for (const n of snapshot ? [DB_ENTRY] : [DB_ENTRY, ...FILES, ...DIRS]) {
        const from = path.join(tmp, n);
        if (!exists(from)) continue;
        const to = n === DB_ENTRY ? dbName : n;
        if (owner) chownTree(from, owner.uid, owner.gid);
        fs.renameSync(from, path.join(dataDir, to));
        placed.push(to);
        await hooks.afterPlace?.(to);
      }
    } catch (e) {
      const stuck = [];
      for (const n of placed) {
        try {
          fs.rmSync(path.join(dataDir, n), { recursive: true, force: true });
        } catch {
          stuck.push(n);
        }
      }
      for (const n of moved) {
        try {
          fs.renameSync(path.join(aside, n), path.join(dataDir, n));
        } catch {
          stuck.push(n);
        }
      }
      if (!stuck.length) fs.rmSync(aside, { recursive: true, force: true });
      const detail = stuck.length ? ` No se pudo revertir: ${stuck.join(', ')}; la copia está en ${aside}.` : ' Se dejó todo como estaba.';
      throw new BackupError('RESTORE_FAILED', `Falló la restauración (${e.message}).${detail}`);
    }
    // Los audios quedan en <datos>/sip-sounds; el servidor los lleva a su carpeta configurada al arrancar (no se usa aquí
    // ninguna ruta que venga dentro del respaldo).
    if (placed.includes('sip-sounds')) fs.writeFileSync(path.join(dataDir, 'audios-restaurados'), '');
    return { ...info, aside, restored: placed };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
