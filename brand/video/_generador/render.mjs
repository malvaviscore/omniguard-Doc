// Renderiza video.html fotograma a fotograma con Edge headless (CDP).
// Uso: node render.mjs stills 1,12.5,30   → stills/t-<t>.png
//      node render.mjs video [desde] [hasta] → frames.mjpeg (para ffmpeg)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9361;
const [mode = 'stills', arg1, arg2] = process.argv.slice(2);

const prof = path.join(DIR, 'edge-prof');
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, '--window-size=1920,1080',
  '--no-first-run', '--no-default-browser-check', '--allow-file-access-from-files', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 60; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (targets.some((t) => t.type === 'page')) break; } catch {}
  await sleep(200);
}
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0; const pending = new Map(); const errs = [];
ws.addEventListener('message', (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  else if (d.method === 'Runtime.exceptionThrown') errs.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
  else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errs.push(d.params.args.map((a) => a.value).join(' '));
});
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, (d) => (d.error ? rej(new Error(JSON.stringify(d.error))) : res(d.result))); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'file:///' + path.join(DIR, 'video.html').replace(/\\/g, '/') });
for (let i = 0; i < 100; i++) { const r = await send('Runtime.evaluate', { expression: 'typeof window.render==="function" && document.fonts.status', returnByValue: true }); if (r.result.value === 'loaded') break; await sleep(100); }
await send('Runtime.evaluate', { expression: 'document.fonts.ready.then(()=>1)', awaitPromise: true });
// precargar imágenes
await send('Runtime.evaluate', { expression: 'Promise.all([...document.images].map(i=>i.complete?1:new Promise(r=>{i.onload=i.onerror=r})))', awaitPromise: true });
const total = (await send('Runtime.evaluate', { expression: 'window.TOTAL', returnByValue: true })).result.value;

async function shot(t, fmt) {
  await send('Runtime.evaluate', { expression: `window.render(${t})` });
  const r = await send('Page.captureScreenshot', fmt === 'png' ? { format: 'png' } : { format: 'jpeg', quality: 92 });
  return Buffer.from(r.data, 'base64');
}
// las imágenes <img> creadas dinámicamente (narrador) también deben cargarse antes
await send('Runtime.evaluate', { expression: `(async()=>{for(const p of ['vigilando','buscando','alerta','feliz']){const i=new Image();i.src=DATA.brand+'/mascota/svg/vigi-'+p+'-azul.svg';await i.decode().catch(()=>0)}})()`, awaitPromise: true });

if (mode === 'stills') {
  fs.mkdirSync(path.join(DIR, 'stills'), { recursive: true });
  for (const t of arg1.split(',').map(Number)) fs.writeFileSync(path.join(DIR, 'stills', `t-${t}.png`), await shot(t, 'png'));
} else {
  // Un JPEG por fotograma; reanudable: salta los que ya existen. Si una captura se cuelga, sale con código 2.
  const fps = 30, n = Math.round(total * fps);
  const fdir = path.join(DIR, 'frames'); fs.mkdirSync(fdir, { recursive: true });
  const t0 = Date.now(); let hechos = 0;
  for (let f = 0; f < n; f++) {
    const file = path.join(fdir, `f${String(f).padStart(5, '0')}.jpg`);
    if (fs.existsSync(file)) continue;
    const buf = await Promise.race([shot(f / fps, 'jpeg'), sleep(20000).then(() => null)]);
    if (!buf) { console.log('colgado en', f); edge.kill(); process.exit(2); }
    fs.writeFileSync(file + '.tmp', buf); fs.renameSync(file + '.tmp', file);
    if (++hechos % 300 === 0) console.log(`frame ${f}/${n} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  }
  console.log('frames', n, 'completos');
}
console.log('errores:', errs.length ? errs.join('\n') : 'ninguno');
ws.close(); edge.kill();
