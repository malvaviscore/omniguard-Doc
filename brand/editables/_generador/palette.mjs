// Paleta activa de los generadores. Uso: --palette=red (por defecto) o --palette=blue; opcional --out=<carpeta>
// para escribir en otra raiz (por ejemplo para comprobar que el kit rojo regenerado sale identico).
// Los valores viven en palettes.json (compartido con los scripts de Python).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BRAND = path.resolve(HERE, '..', '..');
const ALL = JSON.parse(fs.readFileSync(path.join(HERE, 'palettes.json'), 'utf8'));

const arg = (k) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : null; };
export const PALETTE = arg('palette') || process.env.OG_PALETTE || 'red';
if (!ALL[PALETTE]) throw new Error(`Paleta desconocida: ${PALETTE}`);
export const P = ALL[PALETTE];
export const OUTROOT = arg('out') ? path.resolve(arg('out')) : path.join(BRAND, P.dir);
export const ASSETS = path.join(HERE, P.assets);

/** Convierte colores del kit rojo a la paleta activa en un texto (HTML, SVG, CSS). Con la paleta roja no cambia nada. */
export function recolor(s) {
  if (!P.map) return s;
  const m = new Map(P.map);
  // tambien dentro de data: URI de SVG (el # va codificado como %23)
  s = s.replace(/(#|%23)([0-9a-fA-F]{6})\b/g, (all, p, h) => m.get('#' + h.toLowerCase()) ? p + m.get('#' + h.toLowerCase()).slice(1) : all);
  return s.replace(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,/g, (all, r, g, b) => {
    const to = P.rgbaMap.find(([f]) => f === `${r},${g},${b}`);
    return to ? `rgba(${to[1]},` : all;
  });
}
