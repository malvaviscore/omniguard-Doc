// Horario del respaldo diario y rotación de los archivos diarios propios.
import fs from 'node:fs';
import path from 'node:path';

export const STARTUP_DELAY_MS = 5 * 60 * 1000;
export const NAME_RE = /^omniguard-respaldo-(\d{8})-(\d{6})-(diario|manual)\.ogbak$/;

/** Última hora programada (HH:MM local) que no sea futura. */
export function lastSlot(now, time) {
  const [h, m] = String(time).split(':').map(Number);
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  if (d.getTime() > now) d.setDate(d.getDate() - 1);
  return d.getTime();
}

/**
 * ¿Toca el respaldo diario? `lastAt`: último intento programado o momento en que se activó / cambió el horario.
 * Si la hora pasó con el servidor apagado, se hace 5 minutos después del arranque.
 */
export function isDue({ now, time, lastAt, startedAt }) {
  const slot = lastSlot(now, time);
  if (lastAt && lastAt >= slot) return false;
  return slot >= startedAt || now >= startedAt + STARTUP_DELAY_MS;
}

const weekOf = (ymd) => {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); // lunes de esa semana
  return d.toISOString().slice(0, 10);
};

/** De los diarios, cuáles borrar: se conserva el último de cada uno de los últimos 7 días y 4 semanas con respaldo. */
export function toDelete(names) {
  const daily = names
    .map((name) => ({ name, m: NAME_RE.exec(name) }))
    .filter((x) => x.m?.[3] === 'diario')
    .sort((a, b) => b.name.localeCompare(a.name));
  const keep = new Set();
  const days = new Set();
  const weeks = new Set();
  for (const { name, m } of daily) {
    if (!days.has(m[1]) && days.size < 7) {
      days.add(m[1]);
      keep.add(name);
    }
    const w = weekOf(m[1]);
    if (!weeks.has(w) && weeks.size < 4) {
      weeks.add(w);
      keep.add(name);
    }
  }
  return daily.map((x) => x.name).filter((n) => !keep.has(n));
}

export function rotate(dir) {
  const removed = [];
  for (const name of toDelete(fs.readdirSync(dir))) {
    try {
      const full = path.join(dir, name);
      if (!fs.lstatSync(full).isFile()) continue;
      fs.unlinkSync(full);
      removed.push(name);
    } catch {
      /* se reintenta en la próxima rotación */
    }
  }
  return removed;
}
