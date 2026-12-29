// Portada mosaico A4 (2480 x 3508 px = 300 dpi): 3 columnas x 5 filas, bloque blanco de 2 x 1,5 mosaicos.
import * as B from './brandart.mjs';
import path from 'node:path';

const W = 2480, H = 3508, tw = W / 3, th = H / 5;
const [cv, ctx] = B.mk(W, H);
const { C, P } = B; // paleta activa: --palette=red|blue
const U = 300 / 25.4; // px por mm

function tile(c, r, wc, hr, fn) {
  const x = c * tw, y = r * th, w = wc * tw, h = hr * th;
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); fn(x, y, w, h); ctx.restore();
}
const fillTile = (col) => (x, y, w, h) => { ctx.fillStyle = col; ctx.fillRect(x, y, w, h); };

// Fila 0
tile(0, 0, 1, 1, (x, y, w, h) => {
  fillTile(C.black)(x, y, w, h);
  B.radial(ctx, x, y, w, h, x, y, w * 0.9, `rgba(${P.glow},0.30)`, `rgba(${P.glow},0)`);
  B.circuit(ctx, B.CIRCUIT_A, x, y, 16, { alpha: 0.75, lw: 1.5 });
});
tile(1, 0, 1, 1, (x, y, w, h) => {
  fillTile(C.red)(x, y, w, h);
  B.shield(ctx, x + w / 2, y + h / 2, h * 0.62, { color: C.black, alpha: 0.95 });
});
tile(2, 0, 1, 1, (x, y, w, h) => {
  fillTile(C.black)(x, y, w, h);
  const [oc, o] = B.mk(Math.round(w), Math.round(h));
  B.dots(o, 0, 0, w, h, 44, 6, C.red, 0.95);
  o.globalCompositeOperation = 'destination-in';
  B.radial(o, 0, 0, w, h, w, 0, w * 1.1, 'rgba(0,0,0,1)', 'rgba(0,0,0,0.05)');
  ctx.drawImage(oc, x, y);
});

// Bloque blanco 2 x 1,5 (filas 1 a 2,5)
ctx.fillStyle = '#ffffff';
ctx.fillRect(0, th, 2 * tw, 1.5 * th);

// Columna 3, filas 1 y 2
tile(2, 1, 1, 1, (x, y, w, h) => {
  fillTile(C.black)(x, y, w, h);
  B.radial(ctx, x, y, w, h, x + w / 2, y + h / 2, w * 0.75, `rgba(${P.glow},0.28)`, `rgba(${P.glow},0)`);
  B.camera(ctx, x + w / 2, y + h / 2, w * 0.62, { color: C.red, glow: 40, lw: 1.5 });
});
tile(2, 2, 1, 1, (x, y, w, h) => {
  fillTile(C.black)(x, y, w, h);
  B.diag(ctx, x, y, w, h, 64, 16, C.red, 0.9);
  B.diag(ctx, x + 32, y, w, h, 64, 6, C.red3, 0.9);
});

// Franja de media fila bajo el bloque (columnas 0-1, filas 2,5 a 3)
tile(0, 2.5, 2, 0.5, (x, y, w, h) => {
  fillTile(C.red3)(x, y, w, h);
  B.diag(ctx, x, y, w, h, 48, 10, C.black, 0.85);
});

// Fila 3
tile(0, 3, 1, 1, (x, y, w, h) => {
  fillTile(C.red2)(x, y, w, h);
  B.dots(ctx, x, y, w, h, 40, 7, C.black, 0.45);
  B.shield(ctx, x + w * 0.72, y + h * 0.78, h * 0.9, { color: C.black, alpha: 0.35, lens: true });
});
tile(1, 3, 1, 1, (x, y, w, h) => {
  fillTile(C.black)(x, y, w, h);
  B.radial(ctx, x, y, w, h, x + w, y + h, w * 0.9, `rgba(${P.glow},0.22)`, `rgba(${P.glow},0)`);
  B.circuit(ctx, B.CIRCUIT_B, x + 20, y + 10, 17, { alpha: 0.7, lw: 1.5 });
});
tile(2, 3, 1, 1, (x, y, w, h) => {
  fillTile(C.red)(x, y, w, h);
  B.camera(ctx, x + w / 2, y + h / 2, w * 0.58, { color: C.black, lw: 1.5 });
});

// Fila 4
tile(0, 4, 1, 1, (x, y, w, h) => {
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, C.red); g.addColorStop(0.55, C.red3); g.addColorStop(1, C.black);
  ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
});
tile(1, 4, 1, 1, async (x, y, w, h) => {
  fillTile(C.black)(x, y, w, h);
  B.radial(ctx, x, y, w, h, x, y, w * 0.9, `rgba(${P.glow},0.16)`, `rgba(${P.glow},0)`);
});
const logoImg = await B.logo('horizontal-oscuro-2048.png');
{ const lw = tw * 0.76, lh = lw * logoImg.height / logoImg.width;
  ctx.drawImage(logoImg, tw + (tw - lw) / 2, 4 * th + (th - lh) / 2, lw, lh); }
tile(2, 4, 1, 1, (x, y, w, h) => {
  fillTile(C.black)(x, y, w, h);
  B.shield(ctx, x + w * 0.78, y + h * 0.7, h * 1.05, { color: C.red, alpha: 0.4, lens: true });
  const [oc, o] = B.mk(Math.round(w), Math.round(h));
  B.dots(o, 0, 0, w, h, 44, 5, C.red, 0.9);
  o.globalCompositeOperation = 'destination-in';
  B.radial(o, 0, 0, w, h, 0, h, w * 1.0, 'rgba(0,0,0,1)', 'rgba(0,0,0,0)');
  ctx.drawImage(oc, x, y);
});

const out = path.join(B.ASSETS, 'cover-mosaic-a4-300dpi.png');
await B.savePng(cv, out);
console.log('ok', out, W, H);
