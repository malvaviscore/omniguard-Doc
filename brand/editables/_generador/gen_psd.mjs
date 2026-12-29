// Genera los PSD con capas (ag-psd): tarjetas 90x50 y 85x55 (frente/dorso), post, story y portada 16:9.
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { writePsd, initializeCanvas } from 'ag-psd';
import * as B from './brandart.mjs';

initializeCanvas((w, h) => createCanvas(w, h));
B.registerFonts();
const { C, P } = B; // paleta activa: --palette=red|blue
const OUT = path.join(B.OUT_EDIT, 'photoshop');
const PREV = path.join(OUT, 'vista-previa');
fs.mkdirSync(PREV, { recursive: true });
const mm = (v) => Math.round(v * 300 / 25.4);
const rgbOf = (hex) => ({ r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) });

const FONT = {
  bold: { css: '"Rajdhani"', ps: 'Rajdhani-Bold' },
  medium: { css: '"Rajdhani Medium"', ps: 'Rajdhani-Medium' },
  sans: { css: '"Segoe UI"', ps: 'SegoeUI' },
};

// ---------- capas
function raster(name, W, H, draw, opts = {}) {
  const [cv, ctx] = B.mk(W, H); draw(ctx, W, H);
  return { name, left: 0, top: 0, canvas: cv, ...opts };
}
/** Capa de texto real (editable en Photoshop) + píxeles renderizados para verla sin re-render. */
function textLayer({ name, lines, x, y, font = 'bold', size, color, align = 'left', tracking = 0, lh = 1.2, caps = false, hidden = false }) {
  const f = FONT[font];
  const arr = (Array.isArray(lines) ? lines : [lines]).map((s) => (caps ? s.toUpperCase() : s));
  const ls = tracking / 1000 * size; // px entre letras
  const [, m] = B.mk(10, 10); m.font = `${size}px ${f.css}`;
  const wOf = (s) => [...s].reduce((a, ch) => a + m.measureText(ch).width + ls, 0) - ls;
  const widths = arr.map(wOf);
  const pad = Math.ceil(size * 0.4), lineH = size * lh;
  const w = Math.ceil(Math.max(...widths)) + pad * 2, h = Math.ceil(lineH * arr.length + size * 0.7);
  const [cv, ctx] = B.mk(w, h); ctx.font = `${size}px ${f.css}`; ctx.fillStyle = color; ctx.textBaseline = 'alphabetic';
  arr.forEach((s, i) => {
    let cx = align === 'left' ? pad : align === 'center' ? (w - widths[i]) / 2 : w - pad - widths[i];
    const by = size * 1.0 + pad / 2 + i * lineH;
    for (const ch of s) { ctx.fillText(ch, cx, by); cx += m.measureText(ch).width + ls; }
  });
  const left = Math.round(align === 'left' ? x - pad : align === 'center' ? x - w / 2 : x - w + pad);
  const top = Math.round(y - (size * 1.0 + pad / 2));
  return {
    name, left, top, canvas: cv, hidden,
    text: {
      text: arr.join('\r'), transform: [1, 0, 0, 1, x, y],
      style: { font: { name: f.ps }, fontSize: size, fillColor: rgbOf(color), tracking, autoLeading: false, leading: size * lh },
      paragraphStyle: { justification: align },
    },
  };
}
function group(name, children) { return { name, children, opened: true }; }
const flat = (ls) => ls.flatMap((l) => (l.children ? flat(l.children) : [l]));

async function save(file, W, H, dpi, layers, guides = [], extra = {}) {
  const [cv, ctx] = B.mk(W, H);
  for (const l of flat(layers)) { if (l.hidden || !l.canvas) continue; ctx.globalAlpha = l.opacity ?? 1; ctx.drawImage(l.canvas, l.left, l.top); }
  ctx.globalAlpha = 1;
  const [tc, tctx] = B.mk(Math.round(W * Math.min(1, 256 / Math.max(W, H))), Math.round(H * Math.min(1, 256 / Math.max(W, H))));
  tctx.drawImage(cv, 0, 0, tc.width, tc.height);
  const psd = {
    width: W, height: H, channels: 3, bitsPerChannel: 8, colorMode: 3, canvas: cv, children: layers,
    imageResources: {
      resolutionInfo: { horizontalResolution: dpi, horizontalResolutionUnit: 'PPI', widthUnit: 'Centimeters', verticalResolution: dpi, verticalResolutionUnit: 'PPI', heightUnit: 'Centimeters' },
      gridAndGuidesInformation: { guides },
      ...extra,
    },
  };
  const buf = writePsd(psd, { generateThumbnail: true, trimImageData: false });
  fs.writeFileSync(path.join(OUT, file), Buffer.from(buf));
  // vista previa compuesta
  const pv = path.join(PREV, file.replace('.psd', '.png'));
  const sc = Math.min(1, 1400 / Math.max(W, H));
  const [pc, pctx] = B.mk(Math.round(W * sc), Math.round(H * sc)); pctx.drawImage(cv, 0, 0, pc.width, pc.height);
  fs.writeFileSync(pv, await pc.encode('png'));
  console.log(file, W + 'x' + H, dpi + 'ppp', flat(layers).length + ' capas', Math.round(buf.byteLength / 1024) + ' KB');
}

// ---------- recursos reutilizables
const glowBg = (k = 1) => (ctx, w, h) => {
  const m = Math.max(w, h);
  B.radial(ctx, 0, 0, w, h, 0, 0, m * 0.55, `rgba(${P.glow},${0.28 * k})`, `rgba(${P.glow},0)`);
  B.radial(ctx, 0, 0, w, h, w, h, m * 0.45, `rgba(${P.glow},${0.14 * k})`, `rgba(${P.glow},0)`);
};
const blackBg = (ctx, w, h) => { ctx.fillStyle = C.black; ctx.fillRect(0, 0, w, h); };
const logoImg = await B.logo('horizontal-oscuro-2048.png');
const NOTE = `Archivo en RGB (8 bits). La imprenta debe convertir a CMYK: ver LEEME.md. El ${P.colorWord} ${C.red.toUpperCase()} se vera mas apagado en CMYK; pedir prueba de color.`;

// ================= TARJETAS
async function cards(tw, th, tag) {
  const bl = mm(3), W = mm(tw + 6), H = mm(th + 6), safe = mm(3);
  const trim = { x: bl, y: bl, w: mm(tw), h: mm(th) };
  const guides = [
    { location: bl, direction: 'vertical' }, { location: W - bl, direction: 'vertical' }, { location: bl, direction: 'horizontal' }, { location: H - bl, direction: 'horizontal' },
    { location: bl + safe, direction: 'vertical' }, { location: W - bl - safe, direction: 'vertical' }, { location: bl + safe, direction: 'horizontal' }, { location: H - bl - safe, direction: 'horizontal' },
  ];
  const sc = H / 661; // escala relativa a la tarjeta de 90 x 50
  // ----- frente
  const cx = W / 2;
  const sh = mm(15), shW = sh * 88 / 109, gap = mm(3.3);
  const [, m] = B.mk(10, 10); const ws = mm(8.6); m.font = `${ws}px "Rajdhani"`; const trk = 37.5;
  const wOf = (s, f) => { m.font = `${ws}px ${f}`; return [...s].reduce((a, ch) => a + m.measureText(ch).width + trk / 1000 * ws, 0); };
  const wOmni = wOf('OMNI', '"Rajdhani"'), wCtl = wOf('GUARD', '"Rajdhani Medium"');
  const total = shW + gap + wOmni + wCtl; const x0 = cx - total / 2;
  const yMid = trim.y + trim.h * 0.43;
  const front = [
    raster('Fondo', W, H, blackBg), raster('Degradé', W, H, glowBg(1.2)),
    raster('Circuito', W, H, (ctx) => B.circuit(ctx, B.CIRCUIT_B, bl, H - bl - 38 * (8 * sc + 2) - mm(2), 8 * sc + 2, { alpha: 0.6 })),
    raster('Escudo (fondo)', W, H, (ctx) => B.shield(ctx, W - bl - trim.w * 0.1, trim.y + trim.h * 0.5, trim.h * 1.35, { color: C.red, alpha: 0.16 })),
    raster(`Franja ${P.nm}`, W, H, (ctx) => { const g = ctx.createLinearGradient(0, 0, W, 0); g.addColorStop(0, C.red); g.addColorStop(1, C.red2); ctx.fillStyle = g; ctx.fillRect(0, H - bl - mm(1.6), W, mm(1.6) + bl); }),
    raster('Escudo', W, H, (ctx) => B.shield(ctx, x0 + shW / 2, yMid, sh, { color: C.red })),
    group('Wordmark', [
      textLayer({ name: 'Wordmark OMNI', lines: 'OMNI', x: x0 + shW + gap, y: yMid + ws * 0.35, font: 'bold', size: ws, color: C.textLight, tracking: trk }),
      textLayer({ name: 'Wordmark GUARD', lines: 'GUARD', x: x0 + shW + gap + wOmni, y: yMid + ws * 0.35, font: 'medium', size: ws, color: C.red, tracking: trk }),
    ]),
    textLayer({ name: 'Texto - Eslogan', lines: 'Seguridad electrónica', x: cx, y: trim.y + trim.h * 0.74, font: 'medium', size: Math.round(mm(2.6)), color: C.gray, align: 'center', tracking: 400, caps: true }),
    textLayer({ name: 'NOTA - Conversión a CMYK', lines: NOTE.slice(0, 60), x: bl, y: bl + 30, font: 'sans', size: 18, color: '#ffffff', hidden: true }),
  ];
  await save(`tarjeta-${tag}-frente.psd`, W, H, 300, front, guides);
  // ----- dorso
  const L = trim.x + mm(10), s2 = th >= 55 ? 1 : 0;
  const back = [
    raster('Fondo', W, H, (ctx, w, h) => { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); }),
    raster(`Franja ${P.nm}`, W, H, (ctx) => { const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, C.red); g.addColorStop(1, C.red2); ctx.fillStyle = g; ctx.fillRect(0, 0, bl + mm(4), H); }),
    raster('Escudo', W, H, (ctx) => B.shield(ctx, trim.x + trim.w - mm(11), trim.y + mm(11), mm(10.5), { color: C.red })),
    textLayer({ name: 'Texto - Nombre', lines: 'Nombre Apellido', x: L, y: trim.y + mm(15), font: 'bold', size: mm(5.6), color: C.text, tracking: 40, caps: true }),
    textLayer({ name: 'Texto - Cargo', lines: 'Cargo / Área', x: L, y: trim.y + mm(20.5), font: 'medium', size: mm(2.9), color: C.red2, tracking: 250, caps: true }),
    raster(`Filete ${P.nmM}`, W, H, (ctx) => { ctx.fillStyle = C.red; ctx.fillRect(L, trim.y + mm(23), mm(12), mm(0.5)); }),
    ...[['Texto - Teléfono', '+56 9 0000 0000'], ['Texto - Correo', 'nombre@omniguard.cl'], ['Texto - Web', 'omniguard.cl'], ['Texto - Dirección', 'Calle Ejemplo 0000, Ciudad, País']]
      .map(([n, t], i) => textLayer({ name: n, lines: t, x: L, y: trim.y + mm(29.5 + i * (4.1 + s2 * 0.6)), font: 'medium', size: mm(3.1), color: C.text, tracking: 20 })),
    textLayer({ name: 'NOTA - Conversión a CMYK', lines: NOTE.slice(0, 60), x: bl, y: bl + 30, font: 'sans', size: 18, color: '#000000', hidden: true }),
  ];
  await save(`tarjeta-${tag}-dorso.psd`, W, H, 300, back, guides);
}

// ================= REDES / PORTADA
const shieldGiant = (cxp, cyp, h, a = 0.14) => (ctx) => B.shield(ctx, cxp, cyp, h, { color: C.red, alpha: a });

async function post() {
  const W = 1080, H = 1080;
  await save('post-1080x1080.psd', W, H, 72, [
    raster('Fondo', W, H, blackBg), raster('Degradé', W, H, glowBg(1.3)),
    raster('Circuito', W, H, (ctx) => B.circuit(ctx, B.CIRCUIT_A, 20, 20, 14, { alpha: 0.4 })),
    raster('Escudo (fondo)', W, H, shieldGiant(W - 40, H - 150, 900)),
    textLayer({ name: 'Texto - Sobretítulo', lines: 'Video · Acceso · Alarmas', x: 90, y: 330, font: 'medium', size: 26, color: C.red, tracking: 280, caps: true }),
    textLayer({ name: 'Texto - Título línea 1', lines: 'Todo bajo', x: 90, y: 520, font: 'bold', size: 190, color: C.textLight, lh: 0.9, caps: true }),
    textLayer({ name: 'Texto - Título línea 2', lines: 'Control.', x: 90, y: 690, font: 'bold', size: 190, color: C.red, lh: 0.9, caps: true }),
    textLayer({ name: 'Texto - Bajada', lines: ['Seguridad electrónica integrada', 'en una sola plataforma.'], x: 90, y: 780, font: 'sans', size: 34, color: C.gray, lh: 1.35 }),
    raster('Logo', W, H, (ctx) => { const lw = 300, lh = lw * logoImg.height / logoImg.width; ctx.drawImage(logoImg, 90, H - 80 - lh, lw, lh); }),
    textLayer({ name: 'Texto - Web', lines: 'omniguard.cl', x: W - 90, y: H - 92, font: 'medium', size: 30, color: C.textLight, align: 'right', tracking: 80 }),
  ], [{ location: 90, direction: 'vertical' }, { location: W - 90, direction: 'vertical' }, { location: 90, direction: 'horizontal' }, { location: H - 90, direction: 'horizontal' }]);
}
async function story() {
  const W = 1080, H = 1920;
  const neon = await B.logo(`escudo-${P.variants.ink}-2048.png`);
  await save('story-1080x1920.psd', W, H, 72, [
    raster('Fondo', W, H, blackBg), raster('Degradé', W, H, glowBg(1.3)),
    raster('Circuito', W, H, (ctx) => B.circuit(ctx, B.CIRCUIT_B, 20, H - 700, 16, { alpha: 0.4 })),
    raster('Logo', W, H, (ctx) => { const lw = 260, lh = lw * logoImg.height / logoImg.width; ctx.drawImage(logoImg, 90, 250, lw, lh); }),
    raster('Escudo', W, H, (ctx) => B.shield(ctx, W / 2, 800, 330, { color: C.red, glow: 50 })),
    textLayer({ name: 'Texto - Título línea 1', lines: 'Todo bajo', x: W / 2, y: 1240, font: 'bold', size: 150, color: C.textLight, align: 'center', caps: true }),
    textLayer({ name: 'Texto - Título línea 2', lines: 'Control.', x: W / 2, y: 1385, font: 'bold', size: 150, color: C.red, align: 'center', caps: true }),
    textLayer({ name: 'Texto - Bajada', lines: ['Video, control de acceso, alarmas', 'y automatización en una sola plataforma.'], x: W / 2, y: 1470, font: 'sans', size: 36, color: C.gray, align: 'center', lh: 1.35 }),
    raster('Botón', W, H, (ctx) => { const g = ctx.createLinearGradient(240, 0, 840, 0); g.addColorStop(0, C.red); g.addColorStop(1, C.red2); ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(240, 1650, 600, 88, 12); ctx.fill(); }),
    textLayer({ name: 'Texto - Botón', lines: 'omniguard.cl', x: W / 2, y: 1710, font: 'bold', size: 36, color: C.btnText, align: 'center', tracking: 100 }),
  ], [{ location: 250, direction: 'horizontal' }, { location: H - 250, direction: 'horizontal' }, { location: 90, direction: 'vertical' }, { location: W - 90, direction: 'vertical' }]);
}
async function portada() {
  const W = 1920, H = 1080;
  await save('portada-16x9.psd', W, H, 72, [
    raster('Fondo', W, H, blackBg), raster('Degradé', W, H, glowBg(1.3)),
    raster('Circuito', W, H, (ctx) => B.circuit(ctx, B.CIRCUIT_B, 0, H - 560, 18, { alpha: 0.35 })),
    raster('Escudo (fondo)', W, H, shieldGiant(W - 240, H / 2 + 40, 1250, 0.13)),
    raster('Logo', W, H, (ctx) => { const lw = 330, lh = lw * logoImg.height / logoImg.width; ctx.drawImage(logoImg, 120, 100, lw, lh); }),
    textLayer({ name: 'Texto - Sobretítulo', lines: 'Presentación · 2026', x: 120, y: 390, font: 'medium', size: 30, color: C.red, tracking: 280, caps: true }),
    textLayer({ name: 'Texto - Título línea 1', lines: 'Título de la', x: 120, y: 540, font: 'bold', size: 138, color: C.textLight, lh: 0.95, caps: true }),
    textLayer({ name: 'Texto - Título línea 2', lines: 'presentación', x: 120, y: 672, font: 'bold', size: 138, color: C.red, lh: 0.95, caps: true }),
    textLayer({ name: 'Texto - Subtítulo', lines: ['Subtítulo o descripción breve del contenido,', 'en una o dos líneas.'], x: 120, y: 760, font: 'sans', size: 36, color: C.gray, lh: 1.35 }),
    textLayer({ name: 'Texto - Autor', lines: 'Nombre Apellido  ·  Cargo / Área', x: 120, y: H - 84, font: 'sans', size: 28, color: C.gray }),
    textLayer({ name: 'Texto - Web', lines: 'omniguard.cl', x: W - 120, y: H - 84, font: 'medium', size: 34, color: C.red, align: 'right', tracking: 80 }),
  ], [{ location: 120, direction: 'vertical' }, { location: W - 120, direction: 'vertical' }, { location: 100, direction: 'horizontal' }, { location: H - 100, direction: 'horizontal' }]);
}

await cards(90, 50, '90x50');
await cards(85, 55, '85x55');
await post(); await story(); await portada();
