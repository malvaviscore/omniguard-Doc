// Genera los SVG de las tarjetas (texto convertido a trazos) a partir de tarjeta-editable.html, y las paginas HTML
// que luego se imprimen a PDF con el navegador (ver LEEME.md).
// Uso: node gen_tarjetas.mjs <carpeta de salida de los HTML de impresion>
import fs from 'node:fs';
import path from 'node:path';
import opentype from 'opentype.js';
import { HERE, OUTROOT } from './brandart.mjs'; // --palette=blue lee y escribe en variante-azul/

const out = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!out) throw new Error('Falta la carpeta de salida para los HTML de impresion');
fs.mkdirSync(out, { recursive: true });
const load = (f) => { const b = fs.readFileSync(path.join(HERE, '..', 'photoshop', 'fuentes', f)); return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
const FONT = { 700: load('Rajdhani-Bold.ttf'), 500: load('Rajdhani-Medium.ttf') };

const html = fs.readFileSync(path.join(OUTROOT, 'tarjetas', 'tarjeta-editable.html'), 'utf8');
const a = html.indexOf('const DATOS'), b = html.indexOf('const esc =');
const code = html.slice(a, b);
const { buildCard, DATOS } = new Function(code + '; return { buildCard, DATOS };')();

const h = {
  uid: 'e',
  T: (s, x, y, size, wt, fill, ls = 0, anchor = 'start') => {
    const f = FONT[wt] || FONT[500];
    const opts = { letterSpacing: ls, kerning: true };
    const w = f.getAdvanceWidth(s, size, opts);
    const x0 = anchor === 'middle' ? x - w / 2 : x;
    return `<path d="${f.getPath(s, x0, y, size, opts).toPathData(3)}" fill="${fill}"/>`;
  },
  ratio: (shape) => { const vb = LG_(shape); return vb[2] / vb[3]; },
  mark: (shape, v, x, y, w) => { const g = LG_g(shape, v), s = w / g.vb[2]; return '<g transform="translate(' + (x - g.vb[0] * s) + ' ' + (y - g.vb[1] * s) + ') scale(' + s + ')">' + g.inner + '</g>'; },
  icon: (n, x, y, s, c) => '<g transform="translate(' + x + ' ' + y + ') scale(' + (s / 24) + ')" fill="none" stroke="' + c + '" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + ICONS_[n] + '</g>',
};
const ex = new Function(html.slice(html.indexOf('const LG ='), b) + '; return { LG, ICONS };')();
const LG_g = (shape, v) => ex.LG[shape][v];
const LG_ = (shape) => ex.LG[shape].oscuro.vb;
const ICONS_ = ex.ICONS;

const css = '*{margin:0;padding:0}body{background:#fff}.pg{overflow:hidden;page-break-after:always;break-after:page}.pg:last-child{page-break-after:auto;break-after:auto}svg.card{display:block}';
for (const size of ['90x50', '85x55']) {
  const [W, H] = size.split('x').map(Number);
  for (const mode of ['out', 'in']) {
    const sides = ['frente', 'dorso'].map((s) => buildCard(s, W, H, DATOS, h, mode));
    if (mode === 'out') {
      ['frente', 'dorso'].forEach((s, i) => fs.writeFileSync(path.join(OUTROOT, 'tarjetas', `tarjeta-${size}-${s}.svg`), sides[i]));
    }
    const cw = W + 2 * (3 + (mode === 'out' ? 7 : 0)), ch = H + 2 * (3 + (mode === 'out' ? 7 : 0));
    const page = `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:${cw}mm ${ch}mm;margin:0}${css}.pg{width:${cw}mm;height:${ch}mm}</style></head><body>`
      + sides.map((s) => `<div class="pg">${s}</div>`).join('') + '</body></html>';
    fs.writeFileSync(path.join(out, `tarjeta-${size}${mode === 'out' ? '-con-marcas' : ''}.html`), page);
  }
}
// Maquetas del manual (HTML del manual de marca): mismo dibujo, recortado al corte final
for (const s of ['frente', 'dorso']) {
  const svg = buildCard(s, 90, 50, DATOS, { ...h, uid: 'm1' }, 'in').replace(/ width="[^"]*" height="[^"]*" viewBox="[^"]*"/, ' width="100%" viewBox="3 3 90 50"');
  fs.writeFileSync(path.join(out, `manual-card-${s}.svg`), svg);
}
console.log('Tarjetas generadas');
