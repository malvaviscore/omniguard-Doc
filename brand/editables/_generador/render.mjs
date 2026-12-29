// Exporta a PDF / PNG las piezas HTML con Edge headless (mismo metodo que el kit rojo: print-to-pdf sin encabezados).
// Uso: node render.mjs <carpeta HTML de tarjetas (salida de gen_tarjetas)> --palette=blue
//   manual/*.html -> .pdf ; plantillas/hoja-membretada.html -> .pdf ; portada/post/story -> .png (captura al tamano) ;
//   tarjetas: tarjeta-XXxYY(.html|-con-marcas.html) -> PDF en tarjetas/
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { OUTROOT, BRAND } from './palette.mjs';

const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!EDGE) throw new Error('No se encontro Microsoft Edge');
const prof = path.join(process.env.TEMP || '.', 'og_edge_profile');

function edge(args) {
  const r = spawnSync(EDGE, ['--headless', '--disable-gpu', `--user-data-dir=${prof}`, '--no-pdf-header-footer', ...args], { stdio: 'pipe', timeout: 180000 });
  if (r.status !== 0) console.error(String(r.stderr).slice(0, 400));
}
const pdf = (html, out) => { edge([`--print-to-pdf=${out}`, pathToFileURL(html).href]); console.log('pdf', path.relative(OUTROOT, out), fs.existsSync(out) ? fs.statSync(out).size : 'FALLO'); };
const png = (html, out, w, h) => { edge([`--screenshot=${out}`, `--window-size=${w},${h}`, '--hide-scrollbars', pathToFileURL(html).href]); console.log('png', path.relative(OUTROOT, out), fs.existsSync(out) ? fs.statSync(out).size : 'FALLO'); };

const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
const want = (k) => (!only || only.split(',').includes(k)) && only !== 'comparativa';
const R = (...p) => path.join(OUTROOT, ...p);

if (want('manual')) pdf(R('manual', 'OmniGuard-Manual-de-Marca.html'), R('manual', 'OmniGuard-Manual-de-Marca.pdf'));
if (want('plantillas')) {
  pdf(R('plantillas', 'hoja-membretada.html'), R('plantillas', 'hoja-membretada.pdf'));
  png(R('plantillas', 'portada-16x9.html'), R('plantillas', 'portada-16x9.png'), 1920, 1080);
  png(R('plantillas', 'post-1080x1080.html'), R('plantillas', 'post-1080x1080.png'), 1080, 1080);
  png(R('plantillas', 'story-1080x1920.html'), R('plantillas', 'story-1080x1920.png'), 1080, 1920);
}
const cardsDir = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (want('tarjetas') && cardsDir) {
  for (const s of ['90x50', '85x55']) {
    pdf(path.resolve(cardsDir, `tarjeta-${s}.html`), R('tarjetas', `tarjeta-${s}.pdf`));
    pdf(path.resolve(cardsDir, `tarjeta-${s}-con-marcas.html`), R('tarjetas', `tarjeta-${s}-con-marcas.pdf`));
  }
}
if (only === 'comparativa') {
  const d = path.join(BRAND, 'comparativa'), f = path.join(d, 'Comparativa-Rojo-vs-Azul');
  pdf(f + '.html', f + '.pdf');
}
