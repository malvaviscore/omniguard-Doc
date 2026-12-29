// Genera los logos de OmniGuard (SVG y PNG transparentes) en ../../logos.
// El texto se convierte a trazos con opentype.js; mismas reglas que client/scripts/gen-brand.mjs:
//   OMNI en Rajdhani Bold (700) + GUARD en Rajdhani Medium (500), espaciado 0,0375 em.
// Paleta: --palette=red (por defecto) o --palette=blue (salida en variante-azul/); ver palettes.json.
// Uso: node gen_logos.mjs   (requiere npm install: opentype.js y @napi-rs/canvas)
// Con --json <archivo> escribe ademas la geometria (anchos de viewBox) para reutilizarla en los HTML.
import fs from 'node:fs';
import path from 'node:path';
import opentype from 'opentype.js';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { HERE, BRAND, P, OUTROOT } from './brandart.mjs';

const FONTS = path.join(HERE, '..', 'photoshop', 'fuentes');
const load = (f) => {
  const b = fs.readFileSync(path.join(FONTS, f));
  return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};
const f700 = load('Rajdhani-Bold.ttf');
const f500 = load('Rajdhani-Medium.ttf');

export const NAME = 'OmniGuard';
const SIZE = 58;
const SPACING = SIZE * 0.0375;
const GAP = 18;
const X0 = 100 + GAP;
const BASE = 55 + SIZE * 0.35;
const OPTS = { letterSpacing: SPACING / SIZE, kerning: true };
const r1 = (v) => Math.round(v * 10) / 10;

function words(x, y) {
  const wOmni = f700.getAdvanceWidth('OMNI', SIZE, OPTS);
  const wGuard = f500.getAdvanceWidth('GUARD', SIZE, OPTS);
  const p1 = f700.getPath('OMNI', x, y, SIZE, OPTS);
  const p2 = f500.getPath('GUARD', x + wOmni, y, SIZE, OPTS);
  return { wOmni, wGuard, total: wOmni + wGuard, d1: p1.toPathData(2), d2: p2.toPathData(2), bb: p1.getBoundingBox(), bb2: p2.getBoundingBox() };
}

// Variantes: con la paleta roja se llaman oscuro/claro/blanco/negro/rojo; con la azul, oscuro/claro/blanco/negro/azul.
const K = P.C;
const VARIANTS = {
  oscuro: { shield: K.red, t1: K.textLight, t2: K.red },
  claro: { shield: K.red, t1: K.text, t2: K.lightGuard },
  blanco: { shield: '#ffffff', t1: '#ffffff', t2: '#ffffff' },
  [P.variants.mono]: { shield: K.black, t1: K.black, t2: K.black },
  [P.variants.ink]: { shield: K.red2, t1: K.red2, t2: K.red2 },
};
const shield = (c) => `<path d="M50 6 L90 21 V54 C90 81 72 98 50 107 C28 98 10 81 10 54 V21 Z" fill="none" stroke="${c}" stroke-width="8" stroke-linejoin="round"/><circle cx="50" cy="55" r="20" fill="none" stroke="${c}" stroke-width="4"/><circle cx="50" cy="55" r="7.5" fill="${c}"/>`;
const head = (vb, w, h) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${w}" height="${h}" role="img" aria-label="${NAME}">`;

// Geometria (independiente de la variante)
const probe = words(0, 0);
const x1 = probe.bb.x1;            // sangria izquierda de la O
const capH = -probe.bb.y1;         // alto de mayusculas (O con sobrepaso)
const hz = words(X0, BASE);
const G = {
  name: NAME,
  horizontal: { x: 6, y: 2, w: r1(hz.bb2.x2) - 6, h: 109 },
  vertical: { w: r1(probe.bb2.x2 - x1), h: 252.6, base: 252.59 },
  wordmark: { x: r1(x1), y: -r1(capH), w: r1(probe.bb2.x2 - x1), h: r1(capH) },
  escudo: { x: 6, y: 2, w: 88, h: 109 },
};

export function svgs(v) {
  const c = VARIANTS[v];
  const out = {};
  out.escudo = svgFor('escudo', c);
  out.horizontal = svgFor('horizontal', c);
  out.vertical = svgFor('vertical', c);
  out.wordmark = svgFor('wordmark', c);
  return out;
}
function svgFor(kind, c) {
  if (kind === 'escudo') return head('6 2 88 109', 88, 109) + `<g>${shield(c.shield)}</g></svg>\n`;
  if (kind === 'horizontal') {
    const g = G.horizontal;
    return head(`${g.x} ${g.y} ${g.w} ${g.h}`, Math.round(g.w), g.h) + `<g>${shield(c.shield)}</g>`
      + `<path d="${hz.d1}" fill="${c.t1}"/><path d="${hz.d2}" fill="${c.t2}"/></svg>\n`;
  }
  if (kind === 'vertical') {
    const g = G.vertical;
    const w = words(-x1, g.base);
    const tx = r1((g.w - 170) / 2);
    return head(`0 0 ${g.w} ${g.h}`, Math.round(g.w), Math.round(g.h))
      + `<g transform="translate(${tx} -3.4) scale(1.7)">${shield(c.shield)}</g>`
      + `<path d="${w.d1}" fill="${c.t1}"/><path d="${w.d2}" fill="${c.t2}"/></svg>\n`;
  }
  const g = G.wordmark;
  const w = words(0, 0);
  return head(`${g.x} ${g.y} ${g.w} ${g.h}`, Math.round(g.w), Math.round(g.h))
    + `<path d="${w.d1}" fill="${c.t1}"/><path d="${w.d2}" fill="${c.t2}"/></svg>\n`;
}

async function main() {
  const svgDir = path.join(OUTROOT, 'logos', 'svg');
  const pngDir = path.join(OUTROOT, 'logos', 'png');
  fs.mkdirSync(svgDir, { recursive: true });
  fs.mkdirSync(pngDir, { recursive: true });
  const dims = { escudo: [88, 109], horizontal: [G.horizontal.w, 109], vertical: [G.vertical.w, 252.6], wordmark: [G.wordmark.w, G.wordmark.h] };
  for (const v of Object.keys(VARIANTS)) {
    const s = svgs(v);
    for (const [kind, svg] of Object.entries(s)) {
      fs.writeFileSync(path.join(svgDir, `${kind}-${v}.svg`), svg);
      const img = await loadImage(Buffer.from(svg));
      for (const W of [512, 2048]) {
        const H = Math.ceil(W * dims[kind][1] / dims[kind][0]);
        const cv = createCanvas(W, H);
        cv.getContext('2d').drawImage(img, 0, 0, W, H);
        fs.writeFileSync(path.join(pngDir, `${kind}-${v}-${W}.png`), await cv.encode('png'));
      }
    }
  }
  const ji = process.argv.indexOf('--json');
  if (ji > 0) {
    const geo = { ...G, hz: { d1: hz.d1, d2: hz.d2 }, vt: (() => { const w = words(-x1, G.vertical.base); return { d1: w.d1, d2: w.d2 }; })(), wm: (() => { const w = words(0, 0); return { d1: w.d1, d2: w.d2 }; })() };
    fs.writeFileSync(process.argv[ji + 1], JSON.stringify(geo, null, 1));
  }
  console.log('Logos generados:', JSON.stringify(G));
}
await main();
