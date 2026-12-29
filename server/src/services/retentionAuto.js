// Retención automática del servidor central (1.24.0): los días de grabación de las cámaras sin retención propia se
// calculan según el almacenamiento disponible y el consumo real de cada una (que ya refleja calidad y compresión).
//  - Cada 60 s se muestrea bytesReceived de MediaMTX (bytes/s por cámara). Se promedia a largo plazo (media ponderada por
//    tiempo hasta 24 h medidas y luego media móvil de 24 h): el bitrate cambia entre día y noche y cada bajada de días
//    borra grabaciones sin vuelta atrás.
//  - Los días se recalculan cada 15 min, o antes si cambia el conjunto de cámaras que graban o aparece su primera medición.
//  - presupuesto = libre + grabaciones actuales - margen; margen = max(10 GB, 10 % del volumen).
//  - Si hay lugar no se borra: los días solo bajan cuando el espacio libre se acerca al margen (y nunca en los primeros
//    75 min). Sin presupuesto se conservan. `estimate` informa lo que cabe aunque todavía no se aplique; `days` es lo aplicado.
// El último cálculo y las mediciones se guardan en meta: tras reiniciar no se vuelve a un valor que borre grabaciones.
import fs from 'node:fs';
import path from 'node:path';
import { db, now } from '../db.js';
import { normToken } from '../tokenNorm.js';
import { getVideoSettings, isRecording } from './videoSettings.js';

export const RETENTION_KEY = 'retention_auto';
export const MIN_DAYS = 1;
export const MAX_DAYS = 365;
export const DEFAULT_RETENTION_DAYS = 15; // hasta el primer cálculo (aquí para no importar mediamtx.js en círculo)
export const DEFAULT_BYTES_PER_SEC = 500_000; // 4 Mbps: sin medición ni resolución conocida

const GB = 1024 ** 3;
const DAY_SEC = 86_400;
const SAMPLE_MS = 60_000;
const RECALC_MS = 15 * 60_000;
const WARMUP_MS = 3 * 60_000; // no decidir con puras estimaciones recién arrancado
const MIN_SAMPLE_MS = 10_000;
const NO_LOWER_MS = 75 * 60_000; // desde el arranque del proceso (más que la hora que tarda en haber mediciones)
// Bajar días borra grabaciones: solo se hace con el libre por debajo del margen más un 20 % de holgura.
const LOW_SPACE_FACTOR = 1.2;
const MEASURED_SEC = 3600; // antes de esto se usa la estimación
const WINDOW_SEC = 86_400; // constante de la media móvil
// Subir los días solo por variación del bitrate o del disco pide más diferencia que bajarlos: así no oscilan.
const RAISE_DRIFT = 0.25;

export const marginOf = (total) => Math.max(10 * GB, total * 0.1);

/** Estimación a priori (bytes/s) por la resolución y el códec del perfil principal. */
export function estimateBytesPerSec(row) {
  let profiles = [];
  try {
    profiles = JSON.parse(row.profiles ?? '[]');
  } catch {
    /* sin perfiles */
  }
  if (!Array.isArray(profiles)) return DEFAULT_BYTES_PER_SEC;
  const tokens = [row.record_profile_token, row.live_profile_token].map(normToken).filter((t) => t != null);
  const main = profiles
    .filter((p) => tokens.includes(normToken(p.token)) && p.width && p.height)
    .sort((a, b) => b.width * b.height - a.width * a.height)[0];
  if (!main) return DEFAULT_BYTES_PER_SEC;
  const px = main.width * main.height;
  const mbps = px <= 640 * 480 ? 1 : px <= 1280 * 720 ? 2 : px <= 1920 * 1080 ? 4 : px <= 2560 * 1440 ? 6 : 10;
  const factor = /265|hevc/i.test(main.encoding ?? '') ? 0.6 : 1;
  return (mbps * factor * 1_000_000) / 8;
}

/**
 * Días de la retención automática. `auto` = bytes/s de cada cámara en automático; `manual` = [{ bytesPerSec, days }] de las
 * que graban con retención propia: su espacio se reserva primero y no entran en el reparto. days null = nada que repartir
 * o, con `insufficient`, sin presupuesto (disco ocupado por otros datos o por las retenciones manuales).
 */
export function computeDays({ total, free, recordingsBytes, auto, manual = [] }) {
  const budget = free + recordingsBytes - marginOf(total);
  const reserved = manual.reduce((a, m) => a + m.bytesPerSec * DAY_SEC * m.days, 0);
  const bytesPerDay = auto.reduce((a, b) => a + b, 0) * DAY_SEC;
  const insufficient = auto.length + manual.length > 0 && budget - reserved <= 0;
  const days = !insufficient && bytesPerDay > 0 ? Math.min(MAX_DAYS, Math.max(MIN_DAYS, Math.floor((budget - reserved) / bytesPerDay))) : null;
  return { days, budget, bytesPerDay, insufficient };
}

/** Cambio que justifica reconfigurar MediaMTX: al menos 1 día y al menos 10 % (`raise`: fracción exigida para subir). */
export const isRelevantChange = (current, next, raise = 0.1) =>
  current == null || Math.abs(next - current) >= Math.max(1, current * (next > current ? raise : 0.1));

/** Incorpora una medición de `dt` segundos al promedio { rate, secs } de una cámara. */
export function addMeasure(prev, rate, dt) {
  const secs = prev?.secs ?? 0;
  const total = Math.min(secs + dt, WINDOW_SEC);
  const old = prev?.rate ?? 0;
  return { rate: old + (rate - old) * Math.min(1, dt / total), secs: total };
}

/** Promedio guardado en meta (acepta el formato anterior: un número suelto, sin tiempo medido). */
const storedMeasure = (v) => (typeof v === 'number' ? { rate: v, secs: 0 } : { rate: Number(v?.rate) || 0, secs: Number(v?.secs) || 0 });

function readState() {
  try {
    const s = JSON.parse(db.prepare('SELECT value FROM meta WHERE key = ?').get(RETENTION_KEY)?.value ?? '{}');
    return s && typeof s === 'object' ? s : {};
  } catch {
    return {};
  }
}
const writeState = (s) =>
  db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(RETENTION_KEY, JSON.stringify(s));

/** Días vigentes de la retención automática, o null si todavía no se calcularon. */
export function autoDays() {
  const d = Number(readState().days);
  return Number.isInteger(d) && d >= MIN_DAYS && d <= MAX_DAYS ? d : null;
}

/** Resumen para la interfaz. */
export function retentionStatus() {
  const s = readState();
  return { days: autoDays(), estimate: Number.isInteger(s.estimate) ? s.estimate : null, insufficient: s.insufficient === true, cameras: s.cameras ?? 0, measured: s.measured ?? 0, bytesPerDay: s.bytesPerDay ?? 0, updatedAt: s.updatedAt ?? null };
}

/** Cámaras que hoy graba el central. */
function recordingCameras() {
  const { centralNvr } = getVideoSettings();
  return db
    .prepare(
      `SELECT id, nvr_id, record_mode, retention_days, profiles, live_profile_token, record_profile_token
       FROM cameras WHERE nvr_id IS NULL AND (live_uri IS NOT NULL OR record_uri IS NOT NULL) ORDER BY id`
    )
    .all()
    .filter((c) => isRecording(c, centralNvr));
}

const existing = (dir) => {
  let d = dir;
  while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
  return d;
};
const readDisk = async (dir) => {
  const s = await fs.promises.statfs(existing(dir));
  return { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
};

/** Bytes de las grabaciones (carpetas cam<id> / cam<id>s). Lanza si la carpeta existe y no se puede leer. */
export async function recordingsSize(root) {
  const list = async (dir) => {
    try {
      return await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
  };
  let bytes = 0;
  for (const d of await list(root)) {
    if (!d.isDirectory() || !/^cam\d+s?$/.test(d.name)) continue;
    const dir = path.join(root, d.name);
    for (const f of await list(dir)) {
      if (!f.isFile() || !f.name.toLowerCase().endsWith('.mp4')) continue;
      try {
        bytes += (await fs.promises.stat(path.join(dir, f.name))).size;
      } catch (e) {
        if (e.code !== 'ENOENT') throw e; // MediaMTX pudo borrarlo recién
      }
    }
  }
  return bytes;
}

export function createRetentionAuto({ runtime, recordingsRoot, statfs = readDisk, dirSize = recordingsSize, onChange = () => {}, clock = Date.now } = {}) {
  const started = clock();
  const last = new Map(); // id -> { bytes, at }
  const rates = new Map(Object.entries(readState().bitrates ?? {}).map(([id, v]) => [Number(id), storedMeasure(v)]));
  const measured = (id) => (rates.get(id)?.secs ?? 0) >= MEASURED_SEC && rates.get(id).rate > 0;
  let lastRecalc = 0;
  let signature = readState().signature ?? null;
  let running = false;

  async function sample() {
    const map = await runtime();
    if (!map) return;
    const at = clock();
    for (const cam of recordingCameras()) {
      const p = map.get(`cam${cam.id}`);
      if (!p?.ready) {
        last.delete(cam.id);
        continue;
      }
      const prev = last.get(cam.id);
      if (prev && at - prev.at < MIN_SAMPLE_MS) continue;
      last.set(cam.id, { bytes: p.bytesReceived, at });
      // Sin avance o con el contador reiniciado (path recreada) no hay medición.
      if (!prev || p.bytesReceived <= prev.bytes) continue;
      const dt = (at - prev.at) / 1000;
      rates.set(cam.id, addMeasure(rates.get(cam.id), (p.bytesReceived - prev.bytes) / dt, dt));
    }
  }

  const signatureOf = (cams) => JSON.stringify(cams.map((c) => [c.id, c.retention_days, measured(c.id)]));

  /** Recalcula y, si el cambio es relevante, aplica los días. Sin lectura del disco no se cambia nada. */
  async function recalc() {
    const root = await recordingsRoot();
    if (!root) return null;
    const state = readState();
    // Carpeta ausente con un cálculo previo (¿disco no montado?): no medir otro disco.
    if (state.days != null && !fs.existsSync(root)) return null;
    const [disk, recordingsBytes] = await Promise.all([statfs(root), dirSize(root)]);
    const cams = recordingCameras(); // después de esperar: la lista vigente
    const rateOf = (c) => (measured(c.id) ? rates.get(c.id).rate : estimateBytesPerSec(c));
    const autos = cams.filter((c) => c.retention_days == null);
    const result = computeDays({
      ...disk,
      recordingsBytes,
      auto: autos.map(rateOf),
      manual: cams.filter((c) => c.retention_days != null).map((c) => ({ bytesPerSec: rateOf(c), days: c.retention_days })),
    });
    const current = autoDays();
    const nextSignature = signatureOf(cams);
    const raise = nextSignature === state.signature ? RAISE_DRIFT : 0.1;
    // Con lugar libre o recién arrancado no se baja respecto de lo vigente (lo ya grabado no se recupera).
    const lowering = result.days != null && result.days < (current ?? DEFAULT_RETENTION_DAYS);
    const mayLower = disk.free < marginOf(disk.total) * LOW_SPACE_FACTOR && clock() - started >= NO_LOWER_MS;
    // Con el margen ya consumiéndose, cualquier bajada (1 día o más) se aplica: esperar al 10 % podría agotarlo.
    const relevant = isRelevantChange(current, result.days, raise) || (lowering && disk.free < marginOf(disk.total));
    const apply = result.days != null && (!lowering || mayLower) && relevant;
    const exists = db.prepare('SELECT 1 FROM cameras WHERE id = ?');
    writeState({
      days: apply ? result.days : current,
      estimate: result.days, // null si no hay nada que repartir o no alcanza el espacio
      insufficient: result.insufficient,
      signature: nextSignature,
      cameras: autos.length,
      measured: autos.filter((c) => measured(c.id)).length,
      bytesPerDay: Math.round(result.bytesPerDay),
      bitrates: Object.fromEntries([...rates].filter(([id]) => exists.get(id)).map(([id, m]) => [id, { rate: Math.round(m.rate), secs: Math.round(m.secs) }])),
      updatedAt: now(),
    });
    signature = nextSignature;
    lastRecalc = clock();
    if (apply) await onChange(result.days);
    return result;
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      await sample();
      if (clock() - started < WARMUP_MS) return;
      if (clock() - lastRecalc >= RECALC_MS || signatureOf(recordingCameras()) !== signature) await recalc();
    } finally {
      running = false;
    }
  }

  return { tick, sample, recalc };
}

export function startRetentionAuto(deps) {
  const auto = createRetentionAuto(deps);
  setInterval(() => auto.tick().catch((e) => console.warn(`[retención] ${e.message}`)), SAMPLE_MS).unref?.();
}
