// Código de barras Code 128 (juego B, ASCII 32-126) sin dependencias. Se usa en el dorso de la credencial impresa.
// Cada patrón son 6 anchos alternados barra/espacio/... que suman 11 módulos (el de parada tiene 7 anchos y suma 13).
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const START_B = 104;
const STOP = 106;

/** Solo ASCII imprimible; lo demás se reemplaza por "?" (el N° de tarjeta siempre son dígitos). */
export const code128Clean = (text) => String(text ?? '').replace(/[^\x20-\x7e]/g, '?');

/** Valores Code 128 (inicio B, datos, dígito de control, parada) de un texto. */
export function code128Values(text) {
  const s = code128Clean(text);
  const values = [START_B, ...[...s].map((ch) => ch.charCodeAt(0) - 32)];
  let sum = START_B;
  for (let i = 1; i < values.length; i++) sum += values[i] * i;
  values.push(sum % 103, STOP);
  return values;
}

/** Anchos de módulo alternados barra/espacio (empieza y termina en barra) y total de módulos (sin zonas de silencio). */
export function code128Modules(text) {
  const widths = code128Values(text).flatMap((v) => [...PATTERNS[v]].map(Number));
  return { widths, total: widths.reduce((a, b) => a + b, 0) };
}

/**
 * SVG del código de barras. `quiet` = módulos de zona de silencio a cada lado (mín. 10 recomendado por la norma);
 * con `bg` se dibuja un fondo (p. ej. blanco para que lo lean los escáneres sobre una tarjeta oscura).
 * Mide `width` x `height` (unidades CSS, p. ej. '40mm').
 */
export function code128Svg(text, { width = '40mm', height = '8mm', color = '#000', bg = null, quiet = 10 } = {}) {
  const { widths, total } = code128Modules(text);
  const vw = total + quiet * 2;
  let x = quiet;
  let bars = '';
  widths.forEach((w, i) => {
    if (i % 2 === 0) bars += `M${x} 0h${w}v1h-${w}z`;
    x += w;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} 1" width="${width}" height="${height}" preserveAspectRatio="none" shape-rendering="crispEdges">`
    + (bg ? `<rect width="${vw}" height="1" fill="${bg}"/>` : '')
    + `<path d="${bars}" fill="${color}"/></svg>`;
}
