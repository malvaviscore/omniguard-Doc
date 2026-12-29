// Copia de la base antes de cada actualización: si la versión de la build difiere de la última que abrió la base (o la
// base viene de una versión que no la registraba), se guarda <datos>/pre-actualizacion/omnicontrol-<anterior>-<fecha>.db
// ANTES de migrar. Se conservan las 3 últimas. Nunca impide arrancar.
import fs from 'node:fs';
import path from 'node:path';

const KEEP = 3;
const NAME_RE = /^omnicontrol-(?:previa|\d+(?:\.\d+)*)-(\d{8}-\d{6})\.db$/;

export const stamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

const hasTable = (db, name) => !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name);

/** Copia si corresponde. Devuelve { file, previous } | null; `error` si no se pudo. */
export function preUpdateSnapshot({ db, dbFile, version, now = new Date() }) {
  if (!version) return null; // desarrollo
  let target = null;
  try {
    if (!hasTable(db, 'users') || !db.prepare('SELECT 1 FROM users LIMIT 1').get()) return null; // base nueva
    const previous = hasTable(db, 'meta') ? db.prepare(`SELECT value FROM meta WHERE key = 'app_version'`).get()?.value ?? null : null;
    if (previous === version) return null;
    const dir = path.join(path.dirname(dbFile), 'pre-actualizacion');
    fs.mkdirSync(dir, { recursive: true });
    db.pragma('wal_checkpoint(TRUNCATE)');
    target = path.join(dir, `omnicontrol-${previous && /^\d+(\.\d+)*$/.test(previous) ? previous : 'previa'}-${stamp(now)}.db`);
    fs.copyFileSync(dbFile, target, fs.constants.COPYFILE_EXCL);
    const old = fs
      .readdirSync(dir)
      .map((f) => ({ f, m: NAME_RE.exec(f) }))
      .filter((x) => x.m)
      .sort((a, b) => b.m[1].localeCompare(a.m[1]))
      .slice(KEEP);
    for (const { f } of old) fs.rmSync(path.join(dir, f), { force: true });
    return { file: target, previous };
  } catch (e) {
    if (target && e.code !== 'EEXIST') fs.rmSync(target, { force: true }); // copia a medias
    return { error: e.message };
  }
}

/** Guarda la versión que abrió la base (tras migrar). */
export function saveAppVersion(db, version) {
  if (!version) return;
  db.prepare(`INSERT INTO meta(key, value) VALUES ('app_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(version);
}
