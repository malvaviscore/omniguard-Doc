// Versión de la build: server/brand.json {"version":"1.22.0"} (lo escriben los scripts de packaging). Sin archivo o sin
// versión = desarrollo (null). Módulo sin dependencias: lo usa también el restaurador.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BRAND_FILE = fileURLToPath(new URL('../../brand.json', import.meta.url));

export function readAppVersion(file = BRAND_FILE) {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'))?.version;
    return typeof v === 'string' && /^\d+\.\d+\.\d+/.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** -1, 0 o 1 comparando los tres primeros números. */
export function compareVersions(a, b) {
  const x = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const y = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0) ? 1 : -1;
  return 0;
}
