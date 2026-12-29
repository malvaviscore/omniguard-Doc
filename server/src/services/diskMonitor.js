// Vigilancia del disco central (base de datos y grabaciones) cada 60 s.
//  - Aviso: usado >= 90 % o libre < 10 GB.
//  - Crítico: libre < límite (3 % del total, entre 2 y 10 GB) en 2 lecturas seguidas; sale cuando libre > 1,5 x límite.
// En crítico, y solo si base y grabaciones comparten disco, se pausa la grabación LOCAL (los NVR no se ven afectados).
// La pausa no se guarda: tras reiniciar se decide de nuevo.
import fs from 'node:fs';
import path from 'node:path';
import { audit } from '../db.js';
import { config } from '../config.js';
import { emitAll } from '../realtime.js';
import { setRecordingPaused, syncAll } from './mediamtx.js';
import { recordingsRootOf } from './recordingsSweep.js';
import { existingAncestor, sameDisk } from './backup/settings.js';

const GB = 1024 ** 3;
const RANK = { normal: 0, warning: 1, critical: 2 };
export const criticalLimit = (total) => Math.min(10 * GB, Math.max(2 * GB, total * 0.03));

/** Nivel de un disco a partir de una lectura y el estado anterior ({ critical, low }). */
export function evaluateDisk({ total, free }, prev = { critical: false, low: 0 }) {
  const limit = criticalLimit(total);
  let { critical, low } = prev;
  if (critical) {
    if (free > 1.5 * limit) {
      critical = false;
      low = 0;
    }
  } else {
    low = free < limit ? low + 1 : 0;
    critical = low >= 2;
  }
  const warning = (total > 0 && (total - free) / total >= 0.9) || free < 10 * GB;
  return { critical, low, level: critical ? 'critical' : warning ? 'warning' : 'normal' };
}

/** Raíz de las grabaciones del MediaMTX local (pathdefaults); se recuerda la última conocida. */
let lastRoot = null;
export async function getRecordingsRoot() {
  try {
    const res = await fetch(`${config.mediamtxApi}/v3/config/pathdefaults/get`, { signal: AbortSignal.timeout(3000) });
    if (res.ok) lastRoot = recordingsRootOf((await res.json())?.recordPath) ?? lastRoot;
  } catch {
    /* MediaMTX no disponible */
  }
  return lastRoot;
}

const readDisk = async (dir) => {
  const s = await fs.promises.statfs(existingAncestor(dir));
  return { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
};

export function createDiskMonitor({
  statfs = readDisk,
  dbDir = () => path.dirname(config.dbFile),
  recordingsRoot = getRecordingsRoot,
  shared = sameDisk,
  onPause = (v) => {
    setRecordingPaused(v);
    syncAll();
  },
  onAudit = (action, detail) => audit(null, action, detail),
  onChange = (health) => emitAll('system:health', health),
} = {}) {
  const states = new Map(); // 'data' | 'recordings' -> estado
  let level = 'normal';
  let paused = false;
  let disks = [];

  async function tick() {
    const data = dbDir();
    const rec = await recordingsRoot();
    const isShared = rec ? shared(data, rec) : false;
    const targets = [{ kind: 'data', path: data }];
    if (rec && !isShared) targets.push({ kind: 'recordings', path: rec });
    let readings;
    try {
      readings = await Promise.all(targets.map(async (t) => ({ ...t, ...(await statfs(t.path)) })));
    } catch (e) {
      console.warn(`[disco] no se pudo leer el espacio libre: ${e.message}`);
      return; // sin lectura no se cambia nada
    }
    disks = readings.map((r) => {
      const next = evaluateDisk(r, states.get(r.kind));
      states.set(r.kind, next);
      return { kind: r.kind, path: r.path, total: r.total, free: r.free, usedPct: r.total ? Math.round(((r.total - r.free) / r.total) * 100) : 0, level: next.level };
    });
    const worst = disks.reduce((a, d) => (RANK[d.level] > RANK[a.level] ? d : a), disks[0]);
    const nextPaused = isShared && disks[0].level === 'critical';
    const changed = worst.level !== level || nextPaused !== paused;
    const detail = { free: worst.free, total: worst.total, disk: worst.kind };
    if (worst.level !== level) {
      level = worst.level;
      onAudit(level === 'critical' ? 'disk_critical' : level === 'warning' ? 'disk_warning' : 'disk_normal', detail);
    }
    if (nextPaused !== paused) {
      paused = nextPaused;
      onPause(paused);
      onAudit(paused ? 'recording_paused' : 'recording_resumed', detail);
    }
    if (changed) onChange({ level, recordingPaused: paused });
  }

  return { tick, health: () => ({ level, recordingPaused: paused }), disks: () => disks };
}

export const diskMonitor = createDiskMonitor();

export function startDiskMonitor() {
  const run = () => diskMonitor.tick().catch((e) => console.warn(`[disco] ${e.message}`));
  run();
  setInterval(run, 60_000).unref?.();
}
