// Deriva de las piezas HTML del kit rojo (manual, plantillas, tarjeta editable) las de la variante azul.
// Esas piezas HTML no tienen generador propio en esta carpeta: se parten del HTML rojo (no se modifica) y se pasan por
// el mapa de colores de palettes.json (recolor) mas las correcciones de texto del manual (el rojo deja de ser color de marca).
// Uso: node recolor.mjs --palette=blue
import fs from 'node:fs';
import path from 'node:path';
import { BRAND, P, PALETTE, OUTROOT, recolor } from './palette.mjs';

if (!P.map) { console.log('La paleta roja es la fuente: no hay nada que derivar.'); process.exit(0); }

const FILES = [
  'manual/OmniGuard-Manual-de-Marca.html',
  'plantillas/firma-correo.html', 'plantillas/hoja-membretada.html', 'plantillas/portada-16x9.html',
  'plantillas/post-1080x1080.html', 'plantillas/story-1080x1920.html',
  'tarjetas/tarjeta-editable.html',
];
const EXTRA_MAP = [['#e3dedf', '#dcdde1'], ['#8d8789', '#8b8d94']]; // gris del ejemplo "Negro sobre gris claro" del manual

// ---- utilidades de color para las muestras nuevas
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
function cmyk(h) {
  const [r, g, b] = rgb(h).map((v) => v / 255), k = 1 - Math.max(r, g, b);
  if (k >= 1) return [0, 0, 0, 100];
  return [(1 - r - k) / (1 - k), (1 - g - k) / (1 - k), (1 - b - k) / (1 - k), k].map((v) => Math.round(v * 100));
}
const lum = (h) => { const c = rgb(h).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
export const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

function swatch(hex, name, label, desc, { cmykTxt, pantone, light = false } = {}) {
  const [r, g, b] = rgb(hex), c = cmykTxt || cmyk(hex).join(' / ');
  return `<div class="sw"><div class="chip" style="background:${hex};${light ? 'border:1px solid #d3d4d8;' : ''}"><span style="color:${light ? '#16171a' : '#fff'}">${name}</span></div><div class="si"><b>${hex.toUpperCase()}</b><span>RGB ${r} · ${g} · ${b}</span><span>CMYK ${c}</span>${pantone ? `<span>${pantone}</span>` : ''}<em>${desc}</em></div></div>`;
}
function mini(hex, name, light = false) {
  const [r, g, b] = rgb(hex);
  return `<div class="mini"><div style="background:${hex};${light ? 'border:1px solid #d3d4d8;' : ''}"></div><b>${name}</b><span>${hex.toUpperCase()}</span><span>RGB ${r} ${g} ${b}</span><span>CMYK ${cmyk(hex).join(' / ')}</span></div>`;
}

function editManual(h) {
  const must = (re, to, label) => { if (!re.test(h)) throw new Error('Manual: no se encontro ' + label); h = h.replace(re, to); };
  const cut = (startMark, endMark, to, label) => {
    const a = h.indexOf(startMark); const b = h.indexOf(endMark, a);
    if (a < 0 || b < 0) throw new Error('Manual: no se encontro ' + label);
    h = h.slice(0, a) + to + h.slice(b);
  };
  // texto pequeno sobre fondo oscuro: el azul de marca no llega a 4,5:1 sobre negro, se usa un azul claro (5,7:1)
  h = h.replace('.dk .kick,.dk-tile .kick{color:#3d6bff}', '.dk .kick,.dk-tile .kick{color:#7c9aff}');
  h = h.replace('font-size:15pt;font-weight:500;letter-spacing:.05em;color:#3d6bff', 'font-size:15pt;font-weight:500;letter-spacing:.05em;color:#7c9aff');
  // ejemplos "incorrectos" que dependian de que la marca fuera roja
  h = h.replace('drop-shadow(0 0 3mm #2b6cff) drop-shadow(0 0 1mm #2b6cff)', 'drop-shadow(0 0 3mm #ffb020) drop-shadow(0 0 1mm #ffb020)');
  h = h.replace('#39ff14 12deg 24deg,#ffb020 24deg 36deg,#2b6cff 36deg 48deg', '#39ff14 12deg 24deg,#ffb020 24deg 36deg,#ff2bd6 36deg 48deg');
  // pagina de paleta principal
  cut('<div class="cols" style="grid-template-columns:repeat(5,1fr);gap:4mm;margin-top:5mm">', '\n<div class="box" style="margin-top:5mm"><p class="sm" style="margin:0"><b>Importante:', '', 'paleta principal');
  const pal = '<div class="cols" style="grid-template-columns:repeat(5,1fr);gap:4mm;margin-top:5mm">'
    + swatch('#3d6bff', 'Azul vivo', 'p', 'Color protagonista: escudo, “GUARD”, acentos, llamadas a la acción. Es el azul de la interfaz oscura. Para texto pequeño sobre negro usá #7C9AFF.', { pantone: 'Pantone 2727 C (aprox.)' })
    + swatch('#2448d8', 'Azul marca', 'p', 'Azul para fondos claros y texto sobre blanco (7,0:1); es el acento del tema claro y el de los enlaces.', { pantone: 'Pantone 2728 C (aprox.)' })
    + swatch('#1b2f9a', 'Azul profundo', 'p', 'Sombras y degradés del azul, tramos oscuros de bandas y mosaicos.')
    + swatch('#050505', 'Negro', 'p', 'Color institucional y fondo principal de la marca. Para texto sobre claro: #16171A (16,5:1).', { cmykTxt: '60 / 40 / 40 / 100 (negro enriquecido; texto: 0 / 0 / 0 / 100)', pantone: 'Black 6 C (aprox.)' })
    + swatch('#f5f5f6', 'Blanco perla', 'p', 'Fondo claro de la marca y de la interfaz en tema claro.', { light: true })
    + '</div>';
  h = h.replace('\n<div class="box" style="margin-top:5mm"><p class="sm" style="margin:0"><b>Importante:', '\n' + pal + '\n<div class="box" style="margin-top:5mm"><p class="sm" style="margin:0"><b>Importante:');
  must(/<div class="box" style="margin-top:5mm"><p class="sm" style="margin:0"><b>Importante:.*?<\/p><\/div>/s,
    '<div class="box" style="margin-top:5mm"><p class="sm" style="margin:0"><b>Importante:</b> los valores CMYK son una <b>conversión aproximada</b> desde RGB; el azul vivo (#3d6bff) es más luminoso que lo que se puede lograr con tintas, así que en impresión se verá más apagado. Los Pantone son referencias visuales cercanas, no equivalencias exactas. Antes de una tirada conviene hacer una <b>prueba de imprenta (proof)</b> y validar contra la guía Pantone física. <b>El rojo no es color de marca:</b> queda reservado solo para alarmas, errores y accesos denegados (ver página siguiente).</p></div>', 'nota importante');
  // paleta secundaria
  h = h.replace('Paleta secundaria (neutros cálidos)', 'Paleta secundaria (negros y grises neutros)');
  cut('<div class="cols" style="grid-template-columns:repeat(3,1fr);gap:4mm;margin-top:2mm"><div class="mini">', '\n  <div class="cap" style="margin-top:6mm">Proporción de uso', '', 'paleta secundaria');
  h = h.replace('\n  <div class="cap" style="margin-top:6mm">Proporción de uso',
    '\n<div class="cols" style="grid-template-columns:repeat(3,1fr);gap:4mm;margin-top:2mm">'
    + mini('#0a0a0c', 'Barra / más oscuro') + mini('#0c0c0e', 'Panel') + mini('#000000', 'Más profundo')
    + mini('#f0f1f4', 'Texto claro', true) + mini('#9ea1aa', 'Texto suave sobre negro', true) + mini('#5f6168', 'Gris texto (claro)') + '</div>\n  <div class="cap" style="margin-top:6mm">Proporción de uso');
  h = h.replace('70 % negro', '70 % negro');
  must(/Regla 70 \/ 20 \/ 10:.*?<\/p>/s, 'Regla 70 / 20 / 10: la marca es negra con acentos azules, no azul plena. En versión clara, el 70 % pasa a blanco perla y el negro se usa para texto. El azul vivo se reserva para el logo, un titular y una llamada a la acción.</p>', 'regla 70/20/10');
  // colores de estado: la alarma pasa a ser el rojo de peligro (unico uso del rojo)
  h = h.replace('Colores de estado · solo para la interfaz', 'Colores de estado · solo para la interfaz');
  must(/<tr><td><b>Alarma<\/b><\/td>.*?<\/tr>/s,
    '<tr><td><b>Alarma / error / acceso denegado</b></td><td><i class="dot" style="background:#ff1f3d;box-shadow:0 0 6px #ff1f3d"></i>#FF1F3D</td><td><i class="dot" style="background:#b3001b"></i>#B3001B</td></tr>', 'fila alarma');
  must(/<div class="box" style="margin-top:4mm"><p class="sm" style="margin:0"><b>Verde, ámbar y magenta.*?<\/p><\/div>/s,
    '<div class="box" style="margin-top:4mm"><p class="sm" style="margin:0"><b>El rojo no es color de marca.</b> Queda reservado <b>solo</b> para alarmas, errores y accesos denegados (señal de peligro). No lo uses en logos, titulares, botones, acentos ni piezas de marketing: ahí va el azul vivo. <b>Verde y ámbar tampoco forman parte de la identidad:</b> indican el estado de dispositivos (en línea, falla) dentro de la aplicación.</p></div>', 'nota de estado');
  // textos que nombran el color
  const words = [
    ['“GUARD” en rojo', '“GUARD” en azul'], ['monocromo negro', 'monocromo negro'], ['1 tinta roja', '1 tinta azul'], ['con solo tinta roja', 'con solo tinta azul'],
    ['usá el monocromo negro o blanco', 'usá el monocromo negro o blanco'],
    ['sobre fondo negro', 'sobre fondo negro'], ['Oscuro sobre negro con degradé rojo', 'Oscuro sobre negro con degradé azul'], ['Oscuro sobre negro', 'Oscuro sobre negro'],
    ['Blanco sobre rojo marca', 'Blanco sobre azul marca'], ['Negro sobre gris claro', 'Negro sobre gris claro'], ['velo negro', 'velo negro'],
    ['Una palabra en rojo', 'Una palabra en azul'], ['una palabra en rojo', 'una palabra en azul'], ['espaciado 0,28 em, rojo', 'espaciado 0,28 em, azul'],
    ['currentColor: rojo ', 'currentColor: azul '], ['Fondo negro con degradé rojo y escudo grande', 'Fondo negro con degradé azul y escudo grande'],
    ['radiales rojos', 'radiales azules'], ['rojo #3d6bff', 'azul #3d6bff'],
    ['detalle rojo', 'detalle azul'], ['fondo negro, logo centrado', 'fondo negro, logo centrado'], ['cargo en rojo', 'cargo en azul'], ['el rojo pleno', 'el azul pleno'],
    ['filete rojo', 'filete azul'], ['banda roja', 'banda azul'], ['gama roja o neutra', 'gama azul o neutra'], ['fondo negro con degradé', 'fondo negro con degradé'],
    ['franja inferior negra', 'franja inferior negro'], ['en gris cálido', 'en gris suave #9ea1aa'], ['gris cálido', 'gris suave'], ['Gris cálido', 'Gris suave'],
    ['Versión 1.0 · 2026', 'Versión 1.0 · 2026 · Variante azul'],
    ['<title>OmniGuard · Manual de marca</title>', '<title>OmniGuard · Manual de marca · Variante azul</title>'],
  ];
  for (const [a, b] of words) h = h.split(a).join(b);
  return h;
}

for (const f of FILES) {
  const src = path.join(BRAND, f);
  let h = fs.readFileSync(src, 'utf8');
  if (h.charCodeAt(0) === 0xfeff) h = h.slice(1);
  h = recolor(h);
  for (const [a, b] of EXTRA_MAP) h = h.split(a).join(b);
  h = h.replace(/%23(e3dedf|8d8789)\b/g, (all, c) => '%23' + (c === 'e3dedf' ? 'dcdde1' : '8b8d94'));
  // nombres internos de clase CSS: en la variante azul el acento ya no es rojo
  h = h.replace(/\.t-red\b/g, '.t-acc').replace(/class="t-red"/g, 'class="t-acc"').replace(/\bt-red\b/g, 't-acc')
    .replace(/\.red\{/g, '.acc{').replace(/class="([^"]*)\bred\b([^"]*)"/g, 'class="$1acc$2"');
  if (f.startsWith('manual/')) h = editManual(h);
  const dst = path.join(OUTROOT, f);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.writeFileSync(dst, h, 'utf8');
  console.log('->', path.relative(BRAND, dst), h.length);
}
