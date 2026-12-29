// Genera los SVG de marca en public/brand/ (texto convertido a trazos).
// Requiere opentype.js solo para generar (no es dependencia del proyecto):
//   npm install --no-save opentype.js
//   node scripts/gen-brand.mjs                 (marca roja actual -> public/brand/)
//   node scripts/gen-brand.mjs --palette=blue  (variante azul -> ../desktop/build/icons-blue/svg/, NO toca los actuales)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import opentype from 'opentype.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fontDir = path.join(root, 'node_modules', '@fontsource', 'rajdhani', 'files');
const BLUE = process.argv.includes('--palette=blue');
const out = BLUE
  ? path.join(root, '..', 'desktop', 'build', 'icons-blue', 'svg')
  : path.join(root, 'public', 'brand');
fs.mkdirSync(out, { recursive: true });

const load = (w) => {
  const b = fs.readFileSync(path.join(fontDir, `rajdhani-latin-${w}-normal.woff`));
  return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};
const f700 = load(700);
const f500 = load(500);

const RED = BLUE ? '#3d6bff' : '#ff1f3d'; // acento de marca (en la variante azul: #3D6BFF)
const ACCENT_LIGHT = BLUE ? '#2448d8' : '#d0102b';
const FAVICON_BG = '#050505';
const SHIELD = `<path d="M50 6 L90 21 V54 C90 81 72 98 50 107 C28 98 10 81 10 54 V21 Z" fill="none" stroke="${RED}" stroke-width="8" stroke-linejoin="round"/>
  <circle cx="50" cy="55" r="20" fill="none" stroke="${RED}" stroke-width="4"/>
  <circle cx="50" cy="55" r="7.5" fill="${RED}"/>`;

const SIZE = 58;           // tamano de fuente en unidades del viewBox
const SPACING = SIZE * 0.0375 * 1.5 / 1.5; // ~1.5px a 40px de fuente
const GAP = 18;            // espacio escudo-texto
const X0 = 100 + GAP;
const BASE = 55 + SIZE * 0.35; // baseline: centra las mayusculas respecto al escudo

function wordmark(textColor, controlColor) {
  const opts = { letterSpacing: SPACING / SIZE, kerning: true };
  const wOmni = f700.getAdvanceWidth('OMNI', SIZE, opts);
  const p1 = f700.getPath('OMNI', X0, BASE, SIZE, opts).toPathData(2);
  const p2 = f500.getPath('GUARD', X0 + wOmni, BASE, SIZE, opts).toPathData(2);
  const wCtl = f500.getAdvanceWidth('GUARD', SIZE, opts);
  return {
    width: Math.ceil(X0 + wOmni + wCtl),
    body: `<path d="${p1}" fill="${textColor}"/>\n  <path d="${p2}" fill="${controlColor}"/>`,
  };
}

function logo(textColor, controlColor) {
  const w = wordmark(textColor, controlColor);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w.width} 110" width="${w.width}" height="110" role="img" aria-label="OmniGuard">
  ${SHIELD}
  ${w.body}
</svg>
`;
}

fs.writeFileSync(path.join(out, 'shield.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 110" width="100" height="110" role="img" aria-label="OmniGuard">\n  ${SHIELD}\n</svg>\n`);
fs.writeFileSync(path.join(out, 'logo-dark.svg'), logo('#f2eded', RED));
fs.writeFileSync(path.join(out, 'logo-light.svg'), logo('#1a1416', ACCENT_LIGHT));
fs.writeFileSync(path.join(out, 'favicon.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <rect width="128" height="128" rx="26" fill="${FAVICON_BG}"/>
  <g transform="translate(20.8 17.6) scale(0.86)">
  ${SHIELD}
  </g>
</svg>
`);
console.log('Marca generada en', out);
