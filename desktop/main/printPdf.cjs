'use strict';
// PDF de credenciales: el renderer envía el documento HTML ya armado (fotos y fuente embebidas como data URL); aquí se carga
// en una ventana oculta y aislada (sandbox, sin Node, sin red, sin permisos) y se exporta con printToPDF respetando el
// @page del documento (CR80 53,98 x 85,6 mm o A4 apaisada). Luego se pide dónde guardarlo y se escribe el archivo.
const { BrowserWindow, dialog, app, session } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX_HTML_BYTES = 96 * 1024 * 1024; // ~300 credenciales con foto caben de sobra
const FORMATS = new Set(['cr80', 'a4']);
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,78}\.pdf$/i;

/** Renderiza `html` en una ventana oculta y devuelve el PDF (Buffer). Exportado para pruebas. */
async function renderPdf(html, format) {
  if (typeof html !== 'string' || html.length < 20 || Buffer.byteLength(html) > MAX_HTML_BYTES) throw new Error('Documento de impresión inválido o demasiado grande.');
  if (!/^<!doctype html>/i.test(html.trimStart())) throw new Error('Documento de impresión inválido.');
  if (!FORMATS.has(format)) throw new Error('Formato inválido.');
  const tmp = path.join(os.tmpdir(), `omniguard-credenciales-${crypto.randomBytes(8).toString('hex')}.html`);
  const ses = session.fromPartition(`print-pdf-${crypto.randomBytes(6).toString('hex')}`); // en memoria, aislada
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.webRequest.onBeforeRequest((details, cb) => cb({ cancel: !/^(file|data):/i.test(details.url) }));
  const win = new BrowserWindow({
    show: false,
    width: 1200,
    height: 900,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false },
  });
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    fs.writeFileSync(tmp, html, 'utf8');
    await win.loadFile(tmp);
    // Fuentes (data URL) listas antes de exportar.
    await Promise.race([
      win.webContents.executeJavaScript('document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => r(true))))'),
      new Promise((_, rej) => setTimeout(() => rej(new Error('Tiempo agotado cargando las fuentes.')), 15000)),
    ]);
    return await win.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      margins: { marginType: 'none' },
      pageSize: format === 'a4' ? 'A4' : { width: 53.98 / 25.4, height: 85.6 / 25.4 }, // pulgadas; el @page del documento manda
      landscape: format === 'a4',
    });
  } finally {
    if (!win.isDestroyed()) win.destroy();
    fs.rmSync(tmp, { force: true });
  }
}

function registerPrintIpc(ipcMain, appOrigin) {
  ipcMain.handle('print:pdf', async (e, payload) => {
    if (!String(e.senderFrame?.url ?? '').startsWith(`${appOrigin}/`)) throw new Error('Origen no permitido.');
    const { html, format, suggestedName } = payload ?? {};
    const name = typeof suggestedName === 'string' && NAME_RE.test(suggestedName) ? suggestedName : 'credenciales.pdf';
    let pdf;
    try {
      pdf = await renderPdf(html, format);
    } catch (err) {
      return { ok: false, message: err?.message || 'No se pudo generar el PDF.' };
    }
    const parent = BrowserWindow.fromWebContents(e.sender) ?? undefined;
    const r = await dialog.showSaveDialog(parent, {
      title: 'Guardar credenciales en PDF',
      defaultPath: path.join(app.getPath('documents'), name),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    try {
      fs.writeFileSync(r.filePath, pdf);
    } catch (err) {
      return { ok: false, message: `No se pudo guardar el archivo: ${err?.code || err?.message}` };
    }
    return { ok: true, path: r.filePath };
  });
}

module.exports = { renderPdf, registerPrintIpc };
