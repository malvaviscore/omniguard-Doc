// Rajdhani (500 y 700, latin) embebida como data URL para el documento de impresión: así se imprime y se genera el PDF
// aunque no haya conexión ni acceso a los archivos de la app. Los archivos salen de @fontsource/rajdhani de cada app.
import raj500 from '@rajdhani/rajdhani-latin-500-normal.woff2?inline';
import raj700 from '@rajdhani/rajdhani-latin-700-normal.woff2?inline';

export const PRINT_FONT_CSS = [
  `@font-face{font-family:'Rajdhani';font-style:normal;font-weight:500;font-display:block;src:url(${raj500}) format('woff2')}`,
  `@font-face{font-family:'Rajdhani';font-style:normal;font-weight:700;font-display:block;src:url(${raj700}) format('woff2')}`,
].join('\n');
