// Credencial impresa (OmniGuard 1.9.0): diseño del manual de marca ("Credencial / gafete 54 x 86 mm") sobre un CR80 real
// (53,98 x 85,6 mm). Módulo puro (sin React ni DOM, salvo fitCardText): genera el HTML del frente, el dorso y el documento
// completo de impresión (CR80 una tarjeta por página, o A4 apaisada con 8 por hoja y marcas de corte).
// Nunca incluye claves DESFire ni datos del chip: solo los datos visibles de la credencial.
import { CIRCUIT_SVG, LOGO_VERTICAL_SVG, LOGO_HORIZONTAL_SVG, PEOPLE_SVG } from './brandCardAssets.js';
import { code128Svg } from './code128.js';
import { formatRun } from './credentialFormat.js';

export const CARD_W = 53.98; // mm
export const CARD_H = 85.6; // mm

/** Colores de la banda inferior (manual: "siempre en gama roja o neutra"). La clave es la que guarda el servidor. */
export const BAND_STYLES = {
  red: { label: 'Rojo', bg: 'linear-gradient(135deg,#ff1f3d,#b3001b)', fg: '#fff5f5', swatch: 'linear-gradient(135deg,#ff1f3d,#b3001b)' },
  darkred: { label: 'Rojo oscuro', bg: 'linear-gradient(135deg,#b3001b,#6d0010)', fg: '#fff5f5', swatch: 'linear-gradient(135deg,#b3001b,#6d0010)' },
  graphite: { label: 'Grafito', bg: 'linear-gradient(135deg,#3a3435,#1a1617)', fg: '#f2eded', swatch: 'linear-gradient(135deg,#3a3435,#1a1617)' },
  grey: { label: 'Gris', bg: 'linear-gradient(135deg,#a89a9c,#6f6466)', fg: '#1a1416', swatch: 'linear-gradient(135deg,#a89a9c,#6f6466)' },
  white: { label: 'Blanco', bg: '#f2eded', fg: '#1a1416', swatch: '#f2eded' },
};
export const BAND_KEYS = Object.keys(BAND_STYLES);

export const FORMATS = {
  cr80: { label: 'Impresora de tarjetas (CR80)' },
  a4: { label: 'Hoja A4 (8 por hoja, con marcas de corte)' },
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad6 = (n) => String(n).padStart(6, '0');
const dmy = (iso) => (iso ? String(iso).split('-').reverse().join('-') : '');

/**
 * Datos visibles de la credencial para la tarjeta, a partir de un registro de /api/credentials.
 * `photo` = data URL de la foto (o null).
 */
export function cardFromCredential(c, photo = null) {
  return {
    code: pad6(c.credentialNumber),
    name: `${c.firstName ?? ''} ${c.lastNames ?? ''}`.replace(/\s+/g, ' ').trim(),
    department: c.departmentName ?? '',
    company: c.companyName ?? '',
    band: BAND_STYLES[c.bandColor] ? c.bandColor : 'red',
    run: c.run ? formatRun(c.run) : '',
    validTo: c.validTo ?? '',
    zones: (c.zones ?? []).map((z) => z.name),
    photo,
  };
}

/** Texto de zonas del dorso: hasta 3 nombres y "+N" con el resto. */
export function zonesText(zones, max = 3) {
  const list = (zones ?? []).filter(Boolean);
  if (!list.length) return '—';
  return list.length <= max ? list.join(', ') : `${list.slice(0, max).join(', ')} +${list.length - max}`;
}

export const backText = (contact) => {
  const c = String(contact ?? '').trim();
  return `Credencial personal e intransferible.${c ? ` Si la encuentra, devuélvala a: ${c}` : ''}`;
};

/**
 * Paleta de marca de la tarjeta ('red' actual, 'blue' negro con acentos azules). Solo cambia el diseño de marca (fondo, acentos y logo);
 * los colores de banda (BAND_STYLES) son la clasificacion del usuario y NO cambian.
 */
const normPalette = (p) => (p === 'blue' ? 'blue' : 'red');
const brandSvg = (svg, palette) => (normPalette(palette) === 'blue' ? svg.replaceAll('#ff1f3d', '#3d6bff') : svg);

/** CSS de la tarjeta. `bleedless` quita el redondeo (impresión): las impresoras de tarjetas ya cortan el CR80 redondeado. */
export const CARD_CSS = `
.og-card{position:relative;overflow:hidden;width:${CARD_W}mm;height:${CARD_H}mm;border-radius:3mm;color:#f2eded;box-sizing:border-box;
 font-family:'Segoe UI',Tahoma,Arial,sans-serif;
 background:radial-gradient(circle at 0% 0%,rgba(255,31,61,.22) 0,transparent 45%),radial-gradient(circle at 100% 100%,rgba(255,31,61,.16) 0,transparent 45%),#050505;
 -webkit-print-color-adjust:exact;print-color-adjust:exact}
.og-card *{box-sizing:border-box}
.og-abs{position:absolute}
.og-raj{font-family:'Rajdhani','Segoe UI',sans-serif}
.og-photo{left:17mm;top:33mm;width:20mm;height:20mm;border-radius:50%;border:.5mm solid #ff1f3d;box-shadow:0 0 3mm rgba(255,31,61,.6);overflow:hidden;
 display:flex;align-items:center;justify-content:center}
.og-photo img{width:100%;height:100%;object-fit:cover;display:block;border-radius:50%}
.og-name{left:2mm;right:2mm;top:57mm;height:6.8mm;text-align:center;font-weight:700;font-size:13pt;letter-spacing:.04em;text-transform:uppercase;overflow:hidden;overflow-wrap:anywhere}
.og-name.two{line-height:.95}
.og-role{left:2mm;right:2mm;top:64mm;text-align:center;overflow:hidden}
.og-dept{display:block;font-family:'Rajdhani','Segoe UI',sans-serif;color:#ff1f3d;font-weight:500;font-size:8pt;letter-spacing:.2em;text-transform:uppercase;white-space:nowrap}
.og-comp{display:block;color:#a89a9c;font-size:6.5pt;margin-top:.6mm;white-space:nowrap;font-family:'Rajdhani','Segoe UI',sans-serif;font-weight:500;letter-spacing:.04em}
.og-band{left:0;bottom:0;width:100%;height:9mm;display:flex;align-items:center;justify-content:center;font-family:'Rajdhani','Segoe UI',sans-serif;font-weight:700;font-size:8pt;letter-spacing:.3em;white-space:nowrap}
.og-blogo{left:0;width:100%;top:6.5mm;display:flex;justify-content:center}
.og-blogo svg{width:30mm;height:auto;display:block}
.og-rows{left:6mm;right:6mm;top:19mm;display:grid;grid-template-columns:1fr 1fr;gap:2.4mm 3mm}
.og-row{min-width:0}
.og-row.full{grid-column:1 / -1}
.og-lbl{font-family:'Rajdhani','Segoe UI',sans-serif;font-weight:500;font-size:5.5pt;letter-spacing:.16em;text-transform:uppercase;color:#ff1f3d;line-height:1.1}
.og-val{font-family:'Rajdhani','Segoe UI',sans-serif;font-weight:700;font-size:8pt;letter-spacing:.03em;color:#f2eded;line-height:1.1;margin-top:.3mm;overflow:hidden;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.og-bar{left:6mm;right:6mm;top:56.5mm;height:11.5mm;background:#fff;border-radius:1mm;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:.8mm 0 .5mm}
.og-bar svg{display:block;width:40mm;height:7mm}
.og-bar span{font-family:'Rajdhani','Segoe UI',sans-serif;font-weight:700;font-size:6pt;letter-spacing:.3em;color:#1a1416;line-height:1;margin-top:.5mm}
.og-legal{left:6mm;right:6mm;top:70mm;text-align:center;font-size:5.2pt;line-height:1.35;color:#a89a9c;overflow:hidden;max-height:13mm}
`;

/** CSS de la tarjeta segun la paleta de marca (por defecto la roja actual: CARD_CSS). */
export function cardCss(palette = 'red') {
  if (normPalette(palette) !== 'blue') return CARD_CSS;
  return CARD_CSS
    .replaceAll('rgba(255,31,61,', 'rgba(61,107,255,')
    .replaceAll('#ff1f3d', '#3d6bff')
    .replaceAll('#a89a9c', '#a4a7b0');
}

const PRINT_ONLY_CSS = `@media print{.og-card{border-radius:0}}`;

/** HTML interior de la tarjeta (frente). */
export function cardFrontHtml(card, palette = 'red') {
  const band = BAND_STYLES[card.band] ?? BAND_STYLES.red;
  const photo = card.photo
    ? `<img src="${esc(card.photo)}" alt="">`
    : PEOPLE_SVG;
  return `<div class="og-card og-front" data-code="${esc(card.code)}">
<div class="og-abs" style="left:0;top:0;opacity:.35">${brandSvg(CIRCUIT_SVG, palette)}</div>
<div class="og-abs og-logo" style="left:0;width:100%;top:7mm;text-align:center;display:flex;justify-content:center">${brandSvg(LOGO_VERTICAL_SVG, palette)}</div>
<div class="og-abs og-photo">${photo}</div>
<div class="og-abs og-raj og-name" data-fit="name">${esc(card.name)}</div>
<div class="og-abs og-role">${card.department ? `<span class="og-dept" data-fit="line" data-min="5.5">${esc(card.department)}</span>` : ''}${card.company ? `<span class="og-comp" data-fit="line" data-min="4.5">${esc(card.company)}</span>` : ''}</div>
<div class="og-abs og-band" style="background:${band.bg};color:${band.fg}">N° ${esc(card.code)} · ACCESO</div>
</div>`;
}

/** HTML interior del dorso: logo, datos visibles, Code 128 del N° de tarjeta y texto legal con el contacto. */
export function cardBackHtml(card, contact = '', palette = 'red') {
  const logo = brandSvg(LOGO_HORIZONTAL_SVG, palette).replace(/ width="[^"]*" height="[^"]*"/, '');
  return `<div class="og-card og-back" data-code="${esc(card.code)}">
<div class="og-abs og-blogo">${logo}</div>
<div class="og-abs og-rows">
<div class="og-row"><div class="og-lbl">N° tarjeta</div><div class="og-val">${esc(card.code)}</div></div>
<div class="og-row"><div class="og-lbl">RUN</div><div class="og-val">${esc(card.run || '—')}</div></div>
<div class="og-row full"><div class="og-lbl">Empresa</div><div class="og-val">${esc(card.company || '—')}</div></div>
<div class="og-row full"><div class="og-lbl">Vigencia</div><div class="og-val">${esc(card.validTo ? dmy(card.validTo) : 'Sin vencimiento')}</div></div>
<div class="og-row full"><div class="og-lbl">Zonas</div><div class="og-val">${esc(zonesText(card.zones))}</div></div>
</div>
<div class="og-abs og-bar">${code128Svg(card.code, { width: '40mm', height: '7mm', color: '#000', quiet: 10 })}<span>${esc(card.code)}</span></div>
<div class="og-abs og-legal">${esc(backText(contact))}</div>
</div>`;
}

/** Ajusta nombre (13 pt a 8 pt, hasta 2 líneas) y línea de cargo a su ancho. Requiere layout real (fuentes ya cargadas). */
export function fitCardText(root) {
  const px = (el) => parseFloat(el.ownerDocument.defaultView.getComputedStyle(el).fontSize);
  for (const el of root.querySelectorAll('[data-fit="name"]')) {
    el.classList.remove('two');
    el.style.whiteSpace = 'nowrap';
    el.style.display = '';
    el.style.webkitLineClamp = '';
    el.style.fontSize = '';
    let pt = 13;
    const fits1 = () => el.scrollWidth <= el.clientWidth + 0.5;
    while (pt > 10.5 && (el.style.fontSize = `${pt}pt`, !fits1())) pt -= 0.5;
    el.style.fontSize = `${pt}pt`;
    if (fits1()) continue;
    // Dos líneas: el cuadro mide 6,8 mm; con interlineado .95 caben hasta ~9,5 pt.
    el.classList.add('two');
    el.style.whiteSpace = 'normal';
    const maxH = el.clientHeight;
    pt = 10;
    while (pt > 8 && (el.style.fontSize = `${pt}pt`, el.scrollHeight > maxH + 0.5 || el.scrollWidth > el.clientWidth + 0.5)) pt -= 0.5;
    el.style.fontSize = `${pt}pt`;
    if (el.scrollHeight > maxH + 0.5) {
      // Ni a 8 pt cabe: se corta con puntos suspensivos a 2 líneas.
      el.style.display = '-webkit-box';
      el.style.webkitBoxOrient = 'vertical';
      el.style.webkitLineClamp = '2';
    }
  }
  for (const el of root.querySelectorAll('[data-fit="line"]')) {
    const parent = el.parentElement;
    el.style.fontSize = '';
    let size = px(el) * 0.75; // px -> pt
    const min = Number(el.dataset.min) || 5;
    while (size > min && el.scrollWidth > parent.clientWidth + 0.5) {
      size -= 0.25;
      el.style.fontSize = `${size}pt`;
    }
    el.style.fontSize = `${size}pt`;
  }
}

// --- Documento completo -----------------------------------------------------------------------------------------

const A4_W = 297;
const A4_H = 210;
const COLS = 4;
const ROWS = 2;
const GAP = 6;
const X0 = (A4_W - (COLS * CARD_W + (COLS - 1) * GAP)) / 2;
const Y0 = (A4_H - (ROWS * CARD_H + (ROWS - 1) * GAP)) / 2;
const r3 = (n) => Math.round(n * 1000) / 1000;

/** Marcas de corte en L fuera de cada esquina de cada tarjeta de la hoja (n tarjetas). */
function cropMarks(n) {
  const off = 1;
  const len = 1.8;
  const lines = [];
  for (let i = 0; i < n; i++) {
    const x = X0 + (i % COLS) * (CARD_W + GAP);
    const y = Y0 + Math.floor(i / COLS) * (CARD_H + GAP);
    const xs = [x, x + CARD_W];
    const ys = [y, y + CARD_H];
    xs.forEach((cx, ix) => ys.forEach((cy, iy) => {
      const sx = ix === 0 ? -1 : 1;
      const sy = iy === 0 ? -1 : 1;
      lines.push(`M${r3(cx + sx * off)} ${r3(cy)}h${r3(sx * len)}M${r3(cx)} ${r3(cy + sy * off)}v${r3(sy * len)}`);
    }));
  }
  return `<svg class="og-marks" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${A4_W} ${A4_H}" width="${A4_W}mm" height="${A4_H}mm"><path d="${lines.join('')}" fill="none" stroke="#000" stroke-width=".2"/></svg>`;
}

/**
 * Documento HTML completo listo para imprimir (iframe oculto o ventana oculta de Electron).
 *  - cr80: una tarjeta por página de 53,98 x 85,6 mm; con dorso, frente y dorso consecutivos de cada tarjeta.
 *  - a4: hojas A4 apaisadas con 4 x 2 tarjetas y marcas de corte; con dorso, tras cada hoja de frentes va su hoja de
 *    dorsos con el orden de columnas invertido (espejo horizontal) para que coincidan al imprimir a doble cara.
 * `fontCss` = @font-face con Rajdhani embebida (data URL) para que se vea sin conexión.
 */
export function buildPrintHtml({ cards, format = 'cr80', duplex = false, contact = '', fontCss = '', title = 'Credenciales OmniGuard', palette = 'red' }) {
  const pages = [];
  if (format === 'a4') {
    const per = COLS * ROWS;
    for (let s = 0; s < cards.length; s += per) {
      const group = cards.slice(s, s + per);
      const place = (html, i, col) => `<div class="og-at" style="left:${r3(X0 + col * (CARD_W + GAP))}mm;top:${r3(Y0 + Math.floor(i / COLS) * (CARD_H + GAP))}mm">${html}</div>`;
      pages.push(`<section class="og-page og-a4">${group.map((c, i) => place(cardFrontHtml(c, palette), i, i % COLS)).join('')}${cropMarks(group.length)}</section>`);
      if (duplex) {
        pages.push(`<section class="og-page og-a4">${group.map((c, i) => place(cardBackHtml(c, contact, palette), i, COLS - 1 - (i % COLS))).join('')}${cropMarks(group.length)}</section>`);
      }
    }
  } else {
    for (const c of cards) {
      pages.push(`<section class="og-page og-cr80">${cardFrontHtml(c, palette)}</section>`);
      if (duplex) pages.push(`<section class="og-page og-cr80">${cardBackHtml(c, contact, palette)}</section>`);
    }
  }
  const pageSize = format === 'a4' ? `${A4_W}mm ${A4_H}mm` : `${CARD_W}mm ${CARD_H}mm`;
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">
<title>${esc(title)}</title>
<style>
${fontCss}
@page{size:${pageSize};margin:0}
html,body{margin:0;padding:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.og-page{position:relative;overflow:hidden;break-after:page;page-break-after:always}
.og-page:last-child{break-after:auto;page-break-after:auto}
.og-cr80{width:${CARD_W}mm;height:${CARD_H}mm}
.og-a4{width:${A4_W}mm;height:${A4_H}mm}
.og-at{position:absolute}
.og-marks{position:absolute;left:0;top:0}
${cardCss(palette)}
${PRINT_ONLY_CSS}
</style></head><body>${pages.join('\n')}</body></html>`;
}
