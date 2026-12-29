import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sample = () => {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    for (const v of Object.values(c.times)) total += v;
    idle += c.times.idle;
  }
  return { idle, total };
};
let last = sample();

/** CPU en % desde la consulta anterior (la primera mide durante 200 ms). */
export async function cpuPercent() {
  const a = last;
  if (Date.now() - (cpuPercent.t ?? 0) > 60_000) await new Promise((r) => setTimeout(r, 200));
  const b = sample();
  last = b;
  cpuPercent.t = Date.now();
  const dt = b.total - a.total;
  return dt > 0 ? Math.round((1 - (b.idle - a.idle) / dt) * 1000) / 10 : 0;
}

export const memPercent = () => Math.round((1 - os.freemem() / os.totalmem()) * 1000) / 10;

/** Espacio total y libre del volumen de la carpeta de grabación (o del primer ancestro existente). */
export async function diskInfo(dir) {
  let p = path.resolve(dir);
  for (let i = 0; i < 12 && !fs.existsSync(p); i++) p = path.dirname(p);
  try {
    const s = await fs.promises.statfs(p);
    return { path: dir, total: Number(s.blocks) * Number(s.bsize), free: Number(s.bavail) * Number(s.bsize) };
  } catch {
    return { path: dir, total: null, free: null };
  }
}
