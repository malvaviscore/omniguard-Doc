import fs from 'node:fs';
import path from 'node:path';
import { db, now } from '../db.js';
import { config } from '../config.js';
import { DEFAULT_RETENTION_DAYS } from './mediamtx.js';
import { autoDays } from './retentionAuto.js';

// Grabaciones huérfanas del servidor central. MediaMTX solo borra por retención mientras la path existe: al eliminar una
// cámara o pasarla a un NVR sus archivos quedarían para siempre. Se anotan en `removed_recordings` y este barrido los
// borra cuando vencen. Solo toca carpetas de cámaras anotadas.

const log = (...a) => console.log('[grabaciones]', ...a);
const DAY_MS = 86_400_000;
const FIRST_MS = 60_000;
const EVERY_MS = 6 * 60 * 60 * 1000;

/** Anota una cámara que deja el central, con la retención que tenía (null = la automática o, sin cálculo, la de por defecto). */
export function noteRemovedRecordings(cameraId, retentionDays) {
  const days = Number(retentionDays);
  db.prepare(
    `INSERT INTO removed_recordings(camera_id, retention_days, removed_at) VALUES (?,?,?)
     ON CONFLICT(camera_id) DO UPDATE SET retention_days = excluded.retention_days, removed_at = excluded.removed_at`
  ).run(cameraId, Number.isInteger(days) && days >= 1 ? days : (autoDays() ?? DEFAULT_RETENTION_DAYS), now());
}

/** La cámara volvió al central: sus archivos dejan de estar pendientes de limpieza. */
export function forgetRemovedRecordings(cameraId) {
  db.prepare('DELETE FROM removed_recordings WHERE camera_id = ?').run(cameraId);
}

/** Anotadas que hoy no están en el central (borradas o en un NVR). */
export function pendingRemovals() {
  return db
    .prepare('SELECT camera_id AS cameraId, retention_days AS retentionDays FROM removed_recordings WHERE camera_id NOT IN (SELECT id FROM cameras WHERE nvr_id IS NULL)')
    .all();
}

/** Carpeta de grabación a partir del recordPath de MediaMTX (lo anterior a /%path); null si no es una ruta absoluta utilizable. */
export function recordingsRootOf(recordPath) {
  const s = String(recordPath ?? '').replace(/\\/g, '/');
  const i = s.indexOf('/%path');
  if (i <= 0) return null;
  const root = s.slice(0, i);
  return path.isAbsolute(root) && !root.includes('%') ? root : null;
}

/** Borra los .mp4 vencidos de una carpeta y la quita si queda vacía. { deleted, gone } (gone = ya no existe). No sigue enlaces. */
function sweepFolder(dir, limit) {
  let deleted = 0;
  try {
    let st;
    try {
      st = fs.lstatSync(dir);
    } catch (e) {
      return { deleted, gone: e.code === 'ENOENT' };
    }
    if (!st.isDirectory()) return { deleted, gone: false }; // enlace simbólico o archivo: no se toca
    for (const f of fs.readdirSync(dir)) {
      if (!f.toLowerCase().endsWith('.mp4')) continue;
      const full = path.join(dir, f);
      try {
        const fst = fs.lstatSync(full);
        if (fst.isFile() && fst.mtimeMs < limit) {
          fs.unlinkSync(full);
          deleted++;
        }
      } catch {
        /* desapareció o está en uso: se reintenta en la próxima pasada */
      }
    }
    fs.rmdirSync(dir); // no recursivo: falla (y se conserva) si queda algo
    return { deleted, gone: true };
  } catch {
    return { deleted, gone: false };
  }
}

/**
 * Barre las carpetas cam<id> y cam<id>s de las cámaras indicadas ([{ cameraId, retentionDays }]). Nunca lanza.
 * Devuelve { deleted, done } donde `done` son las cámaras de las que ya no queda nada.
 */
export function sweepRemovedRecordings(root, rows, now = Date.now()) {
  const out = { deleted: 0, done: [] };
  try {
    if (!fs.statSync(root).isDirectory()) return out;
  } catch {
    return out; // sin carpeta de grabaciones (¿disco no montado?): no se toca nada
  }
  for (const r of rows) {
    const id = Number(r.cameraId);
    const days = Number(r.retentionDays);
    if (!Number.isInteger(id) || id < 1 || !Number.isInteger(days) || days < 1) continue;
    let gone = true;
    for (const name of [`cam${id}`, `cam${id}s`]) {
      const s = sweepFolder(path.join(root, name), now - days * DAY_MS);
      out.deleted += s.deleted;
      gone = gone && s.gone;
    }
    if (gone) out.done.push(id);
  }
  return out;
}

/** Una pasada completa. Si MediaMTX no responde no se hace nada. Nunca lanza. */
export async function runRecordingsSweep() {
  try {
    if (!pendingRemovals().length) return;
    const res = await fetch(`${config.mediamtxApi}/v3/config/pathdefaults/get`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return;
    const root = recordingsRootOf((await res.json())?.recordPath);
    if (!root) return;
    // Se vuelve a consultar: una cámara pudo regresar al central mientras respondía MediaMTX.
    const { deleted, done } = sweepRemovedRecordings(root, pendingRemovals());
    for (const id of done) forgetRemovedRecordings(id);
    if (deleted) log(`retención: ${deleted} archivo(s) vencido(s) de cámaras quitadas borrado(s)`);
  } catch {
    /* MediaMTX o base no disponibles: se reintenta en la próxima pasada */
  }
}

/** Primera pasada a los 60 s y luego cada 6 h. */
export function startRecordingsSweep() {
  setTimeout(runRecordingsSweep, FIRST_MS).unref?.();
  setInterval(runRecordingsSweep, EVERY_MS).unref?.();
}
