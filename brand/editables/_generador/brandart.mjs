// Biblioteca de dibujo de la identidad OmniGuard (canvas 2D) compartida por los generadores
// de portada Word, fondos PowerPoint y capas PSD.
import { createCanvas, GlobalFonts, loadImage, Path2D } from '@napi-rs/canvas';
import path from 'node:path';
import { HERE, BRAND, P, OUTROOT, ASSETS } from './palette.mjs';

export { HERE, BRAND, P, OUTROOT, ASSETS };
export const EDIT = path.resolve(HERE, '..');            // editables de origen (fuentes TTF)
export const OUT_EDIT = path.join(OUTROOT, 'editables');   // editables de salida de la paleta activa
// Colores de la paleta activa (ver palettes.json). Con --palette=red coinciden con el kit rojo original.
export const C = P.C;

const FONTS = path.join(EDIT, 'photoshop', 'fuentes');
let fontsReady = false;
export function registerFonts() {
  if (fontsReady) return;
  for (const [f, fam] of [['Rajdhani-Bold.ttf', 'Rajdhani'], ['Rajdhani-Medium.ttf', 'Rajdhani Medium'],
    ['Rajdhani-Regular.ttf', 'Rajdhani Regular'], ['Rajdhani-SemiBold.ttf', 'Rajdhani SemiBold']]) {
    GlobalFonts.registerFromPath(path.join(FONTS, f), fam);
  }
  fontsReady = true;
}

export const logoPng = (name) => path.join(OUTROOT, 'logos', 'png', name);
export async function logo(name) { return loadImage(logoPng(name)); }

export function mk(w, h) { const cv = createCanvas(w, h); return [cv, cv.getContext('2d')]; }

const SHIELD = new Path2D('M50 6 L90 21 V54 C90 81 72 98 50 107 C28 98 10 81 10 54 V21 Z');

/** Contorno del escudo con lente. cx,cy = centro del escudo (visual); h = alto en px (viewBox 109). */
export function shield(ctx, cx, cy, h, { color = C.red, fill = null, lens = true, glow = 0, alpha = 1 } = {}) {
  const s = h / 105; // escudo ocupa de y=6 a y=107 (101u) + trazo
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(cx - 50 * s, cy - 56.5 * s);
  ctx.scale(s, s);
  if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
  if (fill) { ctx.fillStyle = fill; ctx.fill(SHIELD); }
  ctx.strokeStyle = color; ctx.lineWidth = 8; ctx.lineJoin = 'round'; ctx.stroke(SHIELD);
  if (lens) {
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(50, 55, 20, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(50, 55, 7.5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

/** Cámara bullet de shared/icons.jsx (cuadrícula 24 x 24, trazo 1,5). size = lado en px. */
export function camera(ctx, cx, cy, size, { color = C.red, glow = 0, lw = 1.5, alpha = 1 } = {}) {
  const s = size / 24;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(cx - 12 * s, cy - 12 * s); ctx.scale(s, s);
  ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
  ctx.beginPath(); ctx.roundRect(4, 9, 12, 6, 1.5); ctx.stroke();
  ctx.stroke(new Path2D('M3 7h14'));
  ctx.stroke(new Path2D('M16 9l3.5 1.2v3.6L16 15'));
  ctx.stroke(new Path2D('M8 15v4M5 19h6'));
  ctx.restore();
}

export function dots(ctx, x, y, w, h, pitch, r, color, alpha = 1) {
  ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = color;
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  for (let j = pitch / 2; j < h; j += pitch) for (let i = pitch / 2; i < w; i += pitch) {
    ctx.beginPath(); ctx.arc(x + i, y + j, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

export function diag(ctx, x, y, w, h, pitch, lw, color, alpha = 1) {
  ctx.save(); ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = lw;
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  for (let k = -h; k < w + h; k += pitch) {
    ctx.beginPath(); ctx.moveTo(x + k, y + h); ctx.lineTo(x + k + h, y); ctx.stroke();
  }
  ctx.restore();
}

export function radial(ctx, x, y, w, h, cx, cy, r, c0, c1) {
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  g.addColorStop(0, c0); g.addColorStop(1, c1);
  ctx.save(); ctx.fillStyle = g; ctx.fillRect(x, y, w, h); ctx.restore();
}

/** Fondo de marca: negro con dos radiales rojos en esquinas opuestas. k escala la intensidad. */
export function brandBg(ctx, w, h, k = 1) {
  ctx.fillStyle = C.black; ctx.fillRect(0, 0, w, h);
  const m = Math.max(w, h);
  radial(ctx, 0, 0, w, h, 0, 0, m * 0.55, `rgba(${P.glow},${0.22 * k})`, `rgba(${P.glow},0)`);
  radial(ctx, 0, 0, w, h, w, h, m * 0.45, `rgba(${P.glow},${0.14 * k})`, `rgba(${P.glow},0)`);
}

/**
 * Líneas de circuito: cada trazo es una lista de puntos [x,y] en unidades u (1u = unit px).
 * Quiebres a 45°; extremos con nodo (anillo) o punto lleno.
 */
export function circuit(ctx, paths, ox, oy, unit, { color = C.red, alpha = 0.4, lw = 1.5, nodes = true } = {}) {
  ctx.save(); ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.fillStyle = color;
  ctx.lineWidth = lw * unit * 0.12 + 1; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const rr = unit * 0.45;
  for (const p of paths) {
    ctx.beginPath();
    p.pts.forEach(([x, y], i) => (i ? ctx.lineTo(ox + x * unit, oy + y * unit) : ctx.moveTo(ox + x * unit, oy + y * unit)));
    ctx.stroke();
    if (nodes && p.node) {
      const [x, y] = p.pts[p.pts.length - 1];
      ctx.beginPath(); ctx.arc(ox + x * unit, oy + y * unit, rr, 0, Math.PI * 2);
      if (p.node === 'fill') ctx.fill(); else ctx.stroke();
    }
  }
  ctx.restore();
}

// Juegos de trazos (en unidades) usados como "circuito" desde una esquina.
export const CIRCUIT_A = [
  { pts: [[0, 6], [10, 6], [14, 10], [30, 10]], node: 'ring' },
  { pts: [[0, 14], [8, 14], [12, 18], [22, 18]], node: 'ring' },
  { pts: [[0, 24], [5, 24], [9, 28], [9, 40]], node: 'fill' },
  { pts: [[18, 0], [18, 8], [22, 12], [22, 24], [28, 30]], node: 'ring' },
  { pts: [[34, 0], [34, 5], [38, 9], [50, 9]], node: 'fill' },
];
export const CIRCUIT_B = [
  { pts: [[0, 0], [0, 10], [6, 16], [6, 30], [14, 38], [32, 38]], node: 'ring' },
  { pts: [[12, 0], [12, 6], [20, 14], [34, 14]], node: 'fill' },
  { pts: [[40, 0], [40, 18], [46, 24], [46, 34]], node: 'ring' },
  { pts: [[0, 22], [4, 22], [8, 26]], node: 'ring' },
];

export async function savePng(cv, file) {
  const fs = await import('node:fs');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, await cv.encode('png'));
}
