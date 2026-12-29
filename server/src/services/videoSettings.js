import { db } from '../db.js';

// Ajustes globales de video (tabla meta, clave 'video_settings').
//   quickStart: mantener conectada la calidad SD (cam<id>s) para que abrir la cámara no espere la conexión RTSP (por defecto, sí).
//   centralNvr: el servidor central graba las cámaras sin nodo NVR con record_mode='auto' (por defecto, sí).
//   convertVideo: convertir el video que un equipo no puede mostrar (H.265) a H.264 con FFmpeg (por defecto, sí).
export const VIDEO_SETTINGS_KEY = 'video_settings';
const DEFAULTS = { quickStart: true, centralNvr: true, convertVideo: true };

export function getVideoSettings() {
  let m = null;
  try {
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(VIDEO_SETTINGS_KEY);
    m = row ? JSON.parse(row.value) : null;
  } catch {
    m = null;
  }
  return { ...DEFAULTS, ...(m && typeof m === 'object' ? { quickStart: m.quickStart !== false, centralNvr: m.centralNvr !== false, convertVideo: m.convertVideo !== false } : {}) };
}

export function saveVideoSettings(patch) {
  const next = { ...getVideoSettings() };
  if (patch?.quickStart !== undefined) next.quickStart = patch.quickStart === true;
  if (patch?.centralNvr !== undefined) next.centralNvr = patch.centralNvr === true;
  if (patch?.convertVideo !== undefined) next.convertVideo = patch.convertVideo === true;
  db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(VIDEO_SETTINGS_KEY, JSON.stringify(next));
  return next;
}

/**
 * Decisión efectiva de grabar una cámara. 'continuous' = siempre; 'off' = nunca; 'auto' = su nodo NVR si tiene y, si no,
 * el central cuando `centralNvr` está activo.
 */
export function isRecording(row, centralNvr = getVideoSettings().centralNvr) {
  if (row.record_mode === 'continuous') return true;
  if (row.record_mode !== 'auto') return false;
  return row.nvr_id ? true : centralNvr;
}
