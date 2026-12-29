// Informes en PDF con la imagen de OmniGuard (pdfkit, fuentes estándar: sin archivos de fuentes ni dependencias nativas).
import PDFDocument from 'pdfkit';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MARGIN = 36;
const FOOTER = 30; // alto reservado abajo para el pie
const FS = 8; // tamaño de letra de la tabla
const PAD = 3;
const MAX_CELL = 400;

// Colores de la marca (shared/styles.css: --accent y .wm-control = #ff1f3d; fondo negro de la app).
// Paletas de marca: 'red' (actual, por defecto) y 'blue' (negro con acentos azules: encabezado #050505 y acento #3D6BFF).
// band = fondo del encabezado/tabla; accent = acento de marca. Los estados de peligro (DENIED) siguen en rojo en ambas.
export const PALETTES = {
  red: { band: '#0b0b0d', accent: '#ff1f3d' },
  blue: { band: '#050505', accent: '#3d6bff' },
};
// Paleta por defecto de la build: server/brand.json {"palette":"blue"} (lo escribe packaging\preparar-servidor.ps1).
// Si el archivo no existe o es invalido, rojo.
const BRAND_FILE = fileURLToPath(new URL('../../../brand.json', import.meta.url));
export function readBrandPalette(file = BRAND_FILE) {
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'));
    return j && j.palette === 'blue' ? 'blue' : 'red';
  } catch {
    return 'red';
  }
}
const BUILD_PALETTE = readBrandPalette();
// Paleta explicita valida ('red'|'blue'); cualquier otro valor (o ausencia) usa la paleta de la build.
export function normalizePalette(p, fallback = BUILD_PALETTE) {
  return p === 'blue' || p === 'red' ? p : fallback;
}
const WHITE = '#ffffff';
const INK = '#17171a';
const GREY_TEXT = '#55555c';
const GREY_BAND = '#efeff2';
const ROW_ALT = '#f5f5f7';
const GREEN = '#15803d';
const DENIED = '#d0102b';
const AMBER = '#b45309';

// Escudo con lente (shared/Brand.jsx): viewBox 100x110.
const SHIELD_PATH = 'M50 6 L90 21 V54 C90 81 72 98 50 107 C28 98 10 81 10 54 V21 Z';

/** Las fuentes estándar solo cubren WinAnsi: se reemplazan los caracteres que no lo son. */
export function pdfSafe(v) {
  let s = v == null ? '' : String(v);
  s = s.replace(/→/g, '->').replace(/[\u0000-\u0008\u000B-\u001F]/g, ' ');
  s = s.replace(/[^\n\x20-\x7E -ÿ–—‘’“”•…€]/g, '?');
  return s.length > MAX_CELL ? `${s.slice(0, MAX_CELL - 1)}…` : s;
}

/** Dibuja el escudo con lente de la marca con su alto en puntos (x,y = esquina superior izquierda). */
function drawShield(doc, x, y, height, RED) {
  const k = height / 110;
  doc.save();
  doc.translate(x, y).scale(k);
  doc.lineJoin('round').lineWidth(8).strokeColor(RED).path(SHIELD_PATH).stroke();
  doc.lineWidth(4).strokeColor(RED).circle(50, 55, 20).stroke();
  doc.fillColor(RED).circle(50, 55, 7.5).fill();
  doc.restore();
}

/** Logo (escudo + wordmark "OMNI" en negrita blanca y "GUARD" en rojo) sobre fondo negro. Devuelve el ancho dibujado. */
export function drawLogo(doc, x, y, shieldH, RED) {
  drawShield(doc, x, y, shieldH, RED);
  const size = Math.round(shieldH * 0.62);
  const spacing = 0.8;
  const tx = x + shieldH * (100 / 110) + shieldH * 0.28;
  const ty = y + (shieldH - size * 0.72) / 2 - size * 0.12;
  doc.font('Helvetica-Bold').fontSize(size);
  const wOmni = doc.widthOfString('OMNI', { characterSpacing: spacing }) + spacing;
  doc.fillColor(WHITE).text('OMNI', tx, ty, { lineBreak: false, characterSpacing: spacing });
  doc.font('Helvetica').fontSize(size).fillColor(RED).text('GUARD', tx + wOmni, ty, { lineBreak: false, characterSpacing: spacing });
  const wCtl = doc.widthOfString('GUARD', { characterSpacing: spacing });
  return tx + wOmni + wCtl - x;
}

/** Colores de ciertas celdas según el informe: Autorizado/Denegado, alarmas activas, estados de dispositivos. */
function cellStyle(type, key, value) {
  if (type === 'access' && key === 'result') {
    if (value === 'Autorizado') return { color: GREEN, bold: true };
    if (value === 'Denegado') return { color: DENIED, bold: true };
    if (value === 'Manual') return { color: '#1d5fb8', bold: true };
  }
  if (type === 'alarms' && key === 'state' && value === 'Activa') return { color: DENIED, bold: true };
  if ((type === 'devices' || type === 'health') && key === 'status') {
    if (value === 'Alarma') return { color: DENIED, bold: true };
    if (value === 'Falla') return { color: AMBER, bold: true };
    if (value === 'En línea') return { color: GREEN, bold: false };
  }
  return null;
}

/**
 * Genera el PDF. Entrada: { type?, title, filters:[{label,value}], issuedAt, issuedBy, columns, rows, summary?, total, truncated, note? }.
 * Horizontal si hay muchas columnas; encabezado de la tabla repetido en cada página; pie con "Página X de Y".
 */
export function buildPdf({ type = '', title, filters = [], issuedAt, issuedBy, columns, rows, summary = null, total, truncated = false, note = null, palette }) {
  const { band: BLACK, accent: RED } = PALETTES[normalizePalette(palette)];
  return new Promise((resolve, reject) => {
    const landscape = columns.length > 6;
    const doc = new PDFDocument({
      size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: MARGIN, bufferPages: true,
      info: { Title: `OmniGuard - ${title}`, Author: 'OmniGuard', Creator: 'OmniGuard' },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = MARGIN;
    const pageW = doc.page.width;
    const width = pageW - MARGIN * 2;
    const bottom = () => doc.page.height - MARGIN - FOOTER;

    // ---- Franja negra de la primera página: logo vectorial ----
    const BAND = 58;
    doc.rect(0, 0, pageW, BAND).fill(BLACK);
    doc.rect(0, BAND, pageW, 2).fill(RED);
    drawLogo(doc, left, 11, 36, RED);
    doc.font('Helvetica').fontSize(8).fillColor('#9a9aa2').text('INFORME', left, 26, { width, align: 'right', characterSpacing: 2, lineBreak: false });
    doc.y = BAND + 18;

    // ---- Título y banda de filtros ----
    doc.font('Helvetica-Bold').fontSize(18).fillColor(RED).text(pdfSafe(title), left, doc.y, { width });
    doc.moveDown(0.4);
    const metaFilters = `Filtros: ${filters.length ? filters.map((f) => `${f.label}: ${f.value}`).join('  |  ') : 'ninguno'}`;
    const metaIssued = `Emitido el ${issuedAt} por ${issuedBy}`;
    doc.font('Helvetica').fontSize(9);
    const hF = doc.heightOfString(pdfSafe(metaFilters), { width: width - 20 });
    const hI = doc.heightOfString(pdfSafe(metaIssued), { width: width - 20 });
    const bandY = doc.y;
    const bandH = hF + hI + 18;
    doc.rect(left, bandY, width, bandH).fill(GREY_BAND);
    doc.rect(left, bandY, 3, bandH).fill(RED);
    doc.fillColor(INK).text(pdfSafe(metaFilters), left + 12, bandY + 7, { width: width - 20 });
    doc.fillColor(GREY_TEXT).text(pdfSafe(metaIssued), left + 12, bandY + 7 + hF + 4, { width: width - 20 });
    doc.y = bandY + bandH + 12;

    // ---- Resumen (informe de salud): tarjetas ----
    if (summary?.length) {
      doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text('Resumen del sistema', left, doc.y, { width });
      doc.y += 4;
      const cols = width > 600 ? 3 : 2;
      const gap = 8;
      const cw = (width - gap * (cols - 1)) / cols;
      for (let i = 0; i < summary.length; i += cols) {
        const chunk = summary.slice(i, i + cols);
        doc.font('Helvetica-Bold').fontSize(9);
        const hs = chunk.map((it) => doc.heightOfString(pdfSafe(it.value), { width: cw - 20 }));
        const h = Math.max(...hs) + 26;
        if (doc.y + h > bottom()) {
          doc.addPage();
          drawSlimBand();
        }
        const y = doc.y;
        chunk.forEach((it, j) => {
          const x = left + j * (cw + gap);
          doc.rect(x, y, cw, h).fill(GREY_BAND);
          doc.rect(x, y, 3, h).fill(RED);
          doc.font('Helvetica').fontSize(7).fillColor(GREY_TEXT).text(pdfSafe(it.label).toUpperCase(), x + 12, y + 7, { width: cw - 20, lineBreak: false, characterSpacing: 0.5 });
          doc.font('Helvetica-Bold').fontSize(9).fillColor(INK).text(pdfSafe(it.value), x + 12, y + 19, { width: cw - 20 });
        });
        doc.y = y + h + gap;
      }
      doc.y += 4;
    }
    if (note) {
      doc.font('Helvetica-Oblique').fontSize(8).fillColor(GREY_TEXT).text(pdfSafe(note), left, doc.y, { width });
      doc.moveDown(0.5);
    }
    if (truncated) {
      doc.font('Helvetica-Bold').fontSize(8).fillColor(AMBER).text(pdfSafe(`Se muestran los primeros ${rows.length} de ${total} registros; afina los filtros para ver el resto.`), left, doc.y, { width });
      doc.moveDown(0.5);
    }

    // ---- Anchos de columna según el contenido ----
    doc.font('Helvetica').fontSize(FS);
    const sample = rows.slice(0, 200);
    const want = columns.map((c) => {
      let w = doc.font('Helvetica-Bold').widthOfString(pdfSafe(c.label));
      doc.font('Helvetica');
      for (const r of sample) w = Math.max(w, doc.widthOfString(pdfSafe(r[c.key]).split('\n')[0].slice(0, 60)));
      return Math.max(34, Math.min(w + PAD * 2 + 2, width * 0.4));
    });
    const sum = want.reduce((a, b) => a + b, 0);
    const widths = want.map((w) => (w * width) / sum);
    const xs = widths.reduce((acc, w, i) => (acc.push(i ? acc[i - 1] + widths[i - 1] : left), acc), []);

    function drawHeader() {
      doc.font('Helvetica-Bold').fontSize(FS);
      let h = 0;
      for (let i = 0; i < columns.length; i++) h = Math.max(h, doc.heightOfString(pdfSafe(columns[i].label), { width: widths[i] - PAD * 2 }));
      h += PAD * 2 + 2;
      const y = doc.y;
      doc.rect(left, y, width, h).fill(BLACK);
      doc.rect(left, y + h, width, 1.5).fill(RED);
      doc.fillColor(WHITE);
      for (let i = 0; i < columns.length; i++) doc.text(pdfSafe(columns[i].label), xs[i] + PAD, y + PAD + 1, { width: widths[i] - PAD * 2 });
      doc.y = y + h + 1.5;
      doc.font('Helvetica').fontSize(FS).fillColor(INK);
    }

    /** Franja negra delgada de las páginas siguientes: logo pequeño y nombre del informe. */
    function drawSlimBand() {
      const h = 30;
      doc.rect(0, 0, pageW, h).fill(BLACK);
      doc.rect(0, h, pageW, 1.2).fill(RED);
      drawLogo(doc, left, 6, 18, RED);
      doc.font('Helvetica').fontSize(8).fillColor('#b9b9c0').text(pdfSafe(title), left, 12, { width, align: 'right', lineBreak: false });
      doc.y = h + 14;
    }

    function nextPage() {
      doc.addPage();
      drawSlimBand();
      drawHeader();
    }

    if (doc.y + 40 > bottom()) {
      doc.addPage();
      drawSlimBand();
    }
    drawHeader();
    if (rows.length === 0) {
      doc.font('Helvetica-Oblique').fontSize(9).fillColor(GREY_TEXT).text('Sin datos para los filtros indicados.', left, doc.y + 6, { width });
    }
    rows.forEach((r, n) => {
      const cells = columns.map((c) => pdfSafe(r[c.key]));
      const styles = columns.map((c, i) => cellStyle(type, c.key, cells[i]));
      let h = 0;
      for (let i = 0; i < cells.length; i++) {
        doc.font(styles[i]?.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(FS);
        h = Math.max(h, doc.heightOfString(cells[i], { width: widths[i] - PAD * 2 }));
      }
      h += PAD * 2;
      if (doc.y + h > bottom()) nextPage();
      const y = doc.y;
      if (n % 2 === 1) doc.rect(left, y, width, h).fill(ROW_ALT);
      for (let i = 0; i < cells.length; i++) {
        doc.font(styles[i]?.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(FS).fillColor(styles[i]?.color ?? INK);
        doc.text(cells[i], xs[i] + PAD, y + PAD, { width: widths[i] - PAD * 2 });
      }
      doc.y = y + h;
    });

    // ---- Pie: confidencialidad, fecha y "Página X de Y" ----
    const range = doc.bufferedPageRange();
    const fy = doc.page.height - MARGIN - 10;
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      // El pie queda dentro del margen inferior: sin margen no se dispara un salto de página automático.
      const keep = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.rect(left, fy - 8, width, 0.8).fill(RED);
      doc.font('Helvetica').fontSize(8).fillColor(GREY_TEXT);
      doc.text(pdfSafe('OmniGuard · Informe confidencial'), left, fy, { width: width / 3, align: 'left', lineBreak: false });
      doc.text(pdfSafe(issuedAt), left + width / 3, fy, { width: width / 3, align: 'center', lineBreak: false });
      doc.text(`Página ${i + 1} de ${range.count}`, left + (width * 2) / 3, fy, { width: width / 3, align: 'right', lineBreak: false });
      doc.page.margins.bottom = keep;
    }
    doc.end();
  });
}
