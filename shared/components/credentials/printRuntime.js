// Impresión de credenciales en el navegador/escritorio: documento autónomo en un iframe oculto, espera de fuentes e
// imágenes, ajuste del texto y llamada al diálogo de impresión del sistema.
import { fitCardText } from '../../credentialPrint.js';

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

/**
 * Crea un iframe oculto con `html`, espera a que carguen el documento, las imágenes y las fuentes (document.fonts.ready)
 * y ajusta los textos largos. Devuelve { frame, html } donde `html` es el documento ya ajustado (tamaños de letra fijos),
 * apto para enviarlo al proceso principal y generar el PDF.
 */
export async function prepareFrame(html) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1200px;height:900px;border:0;opacity:0;pointer-events:none';
  const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
  frame.srcdoc = html;
  document.body.appendChild(frame);
  await loaded;
  const doc = frame.contentDocument;
  try {
    // Fuerza la carga de las dos variantes antes de medir (font-display:block; evita imprimir con la fuente de reserva).
    await Promise.all([doc.fonts.load("700 13pt 'Rajdhani'"), doc.fonts.load("500 8pt 'Rajdhani'")]);
    await doc.fonts.ready;
  } catch {
    /* sin API de fuentes: se continúa con lo que haya */
  }
  await Promise.all([...doc.images].map((img) => (img.complete ? Promise.resolve() : img.decode().catch(() => {}))));
  await nextFrame();
  fitCardText(doc);
  await nextFrame();
  return { frame, html: `<!doctype html>\n${doc.documentElement.outerHTML}` };
}

export function disposeFrame(frame) {
  frame?.remove();
}

/** Abre el diálogo de impresión del sistema para el iframe. Resuelve cuando print() vuelve (no se sabe si se imprimió). */
export function printFrame(frame) {
  const win = frame.contentWindow;
  win.focus();
  win.print();
}
