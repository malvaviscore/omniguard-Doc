// Genera brand/comparativa/Comparativa-Rojo-vs-Azul.html (lado a lado) para que marketing apruebe una opcion.
// Uso: node gen_comparativa.mjs <carpeta con manual-card-*.svg del kit rojo> <idem del azul>
// Luego: node render.mjs --only=comparativa (PDF con Edge, igual que el manual).
import fs from 'node:fs';
import path from 'node:path';
import { BRAND } from './palette.mjs';

const [dirR, dirB] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const man = read(BRAND, 'manual', 'OmniGuard-Manual-de-Marca.html');
const fonts = man.match(/@font-face\{[^}]*\}/g).join('\n');
const KIT = {
  r: { root: BRAND, v: { mono: 'negro', ink: 'rojo' }, name: 'Rojo', card: dirR, rel: '..' },
  b: { root: path.join(BRAND, 'variante-azul'), v: { mono: 'negro', ink: 'azul' }, name: 'Azul', card: dirB, rel: '../variante-azul' },
};
const svg = (k, f, w) => read(KIT[k].root, 'logos', 'svg', f + '.svg').replace(/ width="\d+" height="\d+"/, ` width="${w}"`);
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (h) => { const c = rgb(h).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const cr = (a, b) => { const x = lum(a), y = lum(b); return ((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)).toFixed(1); };

const TH = {
  r: { acc: '#ff1f3d', acc2: '#b3001b', bg: '#050505', panel: '#0c0809', txt: '#f2eded', soft: '#a89a9c', ink: '#1a1416', pearl: '#f6f4f4', glow: '255,31,61', btn: '#fff5f5', line: '#2a1d20' },
  b: { acc: '#3d6bff', acc2: '#2448d8', bg: '#050505', panel: '#0c0c0e', txt: '#f0f1f4', soft: '#9ea1aa', ink: '#16171a', pearl: '#f5f5f6', glow: '61,107,255', btn: '#f5f7ff', line: '#26262a' },
};
const sw = (h, n, dark) => `<div class="sw" style="background:${h};color:${dark ? '#fff' : '#16171a'}"><b>${n}</b><span>${h.toUpperCase()}</span></div>`;
const PALS = {
  r: [['#ff1f3d', 'Rojo neón', 1], ['#b3001b', 'Rojo marca', 1], ['#8b0000', 'Rojo oscuro', 1], ['#050505', 'Negro', 1], ['#f6f4f4', 'Blanco perla', 0]],
  b: [['#3d6bff', 'Azul vivo', 1], ['#2448d8', 'Azul marca', 1], ['#1b2f9a', 'Azul profundo', 1], ['#050505', 'Negro', 1], ['#f5f5f6', 'Blanco perla', 0]],
};
const SEC = { r: [['#0c0809', 1], ['#1a1416', 1], ['#a89a9c', 0], ['#6b5f61', 1]], b: [['#0c0c0e', 1], ['#16171a', 1], ['#9ea1aa', 0], ['#5f6168', 1]] };

function app(k) {
  const t = TH[k];
  const row = (n, c, s) => `<tr><td>${n}</td><td><i style="background:${c}"></i>${s}</td></tr>`;
  return `<div class="app" style="background:${t.bg};color:${t.txt};border-color:${t.line}">
<div class="ab" style="background:${t.panel};border-color:${t.line}">${svg(k, 'horizontal-oscuro', 110)}<span style="color:${t.soft}">Panel de control</span><em style="background:linear-gradient(135deg,${t.acc},${t.acc2});color:${t.btn}">Nueva alarma</em></div>
<div class="ac"><div class="side" style="background:${t.panel};border-color:${t.line}"><p class="on" style="color:${t.acc};border-color:${t.acc}">Video</p><p style="color:${t.soft}">Acceso</p><p style="color:${t.soft}">Alarmas</p><p style="color:${t.soft}">Eventos</p></div>
<div class="main"><div class="cams">${[1, 2, 3, 4].map((n) => `<div style="border-color:${t.line};background:radial-gradient(circle at 0 0,rgba(${t.glow},.18),transparent 60%),${t.panel}"><small style="color:${t.soft}">Cámara ${n}</small></div>`).join('')}</div>
<table style="color:${t.txt}">${row('Puerta principal', '#39ff14', 'En línea')}${row('Bodega norte', '#ffb020', 'Falla')}${row('Acceso lateral', '#ff1f3d', 'Acceso denegado')}</table></div></div></div>`;
}
function cred(k) {
  const t = TH[k];
  return `<div class="cred" style="background:${t.bg};color:${t.txt};background-image:radial-gradient(circle at 0 0,rgba(${t.glow},.22),transparent 55%)">${svg(k, 'horizontal-oscuro', 120)}
<div class="ph" style="border-color:${t.acc}"><svg viewBox="0 0 24 24" width="46" height="46" fill="none" stroke="${t.soft}" stroke-width="1.4"><circle cx="12" cy="9" r="4"/><path d="M4 21c1-5 15-5 16 0"/></svg></div>
<b>NOMBRE APELLIDO</b><small style="color:${t.acc}">CARGO / ÁREA</small><div class="band" style="background:linear-gradient(90deg,${t.acc},${t.acc2})">ACCESO</div></div>`;
}
const contr = (k) => {
  const t = TH[k]; const lt = [[t.txt, t.bg, 'Texto claro sobre fondo oscuro'], [t.soft, t.bg, 'Texto suave sobre fondo oscuro'], [t.ink, '#ffffff', 'Texto sobre blanco'], [t.acc2, '#ffffff', 'Acento sobre blanco'], ['#ffffff', t.acc, 'Blanco sobre acento (botón, texto grande)'], [t.acc, t.bg, 'Acento sobre fondo oscuro (logo, texto grande)']];
  return `<table class="ct">${lt.map(([a, b, n]) => { const v = cr(a, b); return `<tr><td><i style="background:${a};border-color:#999"></i><i style="background:${b};border-color:#999"></i> ${n}</td><td>${v}:1</td><td class="${v >= 4.5 ? 'ok' : v >= 3 ? 'mid' : 'no'}">${v >= 4.5 ? 'AA' : v >= 3 ? 'AA solo texto grande' : 'No cumple'}</td></tr>`; }).join('')}</table>`;
};
const two = (title, fn, note = '') => `<section><h2>${title}</h2><div class="duo">${['r', 'b'].map((k) => `<div class="opt"><div class="tag ${k}">Opción ${k === 'r' ? 'A · Rojo' : 'B · Azul'}</div>${fn(k)}</div>`).join('')}</div>${note ? `<p class="nt">${note}</p>` : ''}</section>`;

const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>OmniGuard · Comparativa Rojo vs Azul</title><style>
${fonts}
@page{size:A4 landscape;margin:0}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font:10pt/1.45 'Segoe UI',Arial,sans-serif;color:#1a1a2a;background:#e4e4ea}
.pg{width:297mm;height:210mm;padding:12mm 14mm;background:#fff;margin:0 auto 6mm;page-break-after:always;break-after:page;position:relative;overflow:hidden}
.pg:last-child{page-break-after:auto}
h1{font:700 26pt Rajdhani,sans-serif;text-transform:uppercase;margin:0 0 2mm;letter-spacing:.02em}h1 span{color:#2448d8}
h2{font:700 13pt Rajdhani,sans-serif;text-transform:uppercase;letter-spacing:.1em;margin:0 0 2.5mm;color:#16171a}
.sub{margin:0 0 5mm;color:#5f6168}.nt{font-size:8pt;color:#5f6168;margin:1.5mm 0 0}
section{margin-bottom:5mm}.duo{display:grid;grid-template-columns:1fr 1fr;gap:6mm}.opt{border:.25mm solid #d6d8e6;border-radius:2mm;padding:3mm;background:#fafafd}
.tag{font:700 9pt Rajdhani,sans-serif;letter-spacing:.14em;text-transform:uppercase;margin-bottom:2mm}.tag.r{color:#b3001b}.tag.b{color:#2448d8}
.lg{display:grid;grid-template-columns:1fr 1fr;gap:2mm}.lg div{display:flex;align-items:center;justify-content:center;height:22mm;border-radius:1.5mm;border:.2mm solid #d6d8e6}
.sws{display:grid;grid-template-columns:repeat(5,1fr);gap:1.5mm}.sw{height:20mm;border-radius:1.5mm;padding:1.5mm;display:flex;flex-direction:column;justify-content:flex-end;font-size:6.5pt;border:.2mm solid #d6d8e6}.sw b{font:700 8pt Rajdhani,sans-serif}
.sws.s2{margin-top:1.5mm;grid-template-columns:repeat(4,1fr)}.sws.s2 .sw{height:9mm}
.app{border:.3mm solid;border-radius:2mm;overflow:hidden;font-size:7pt}.ab{display:flex;align-items:center;gap:3mm;padding:2mm 3mm;border-bottom:.2mm solid}.ab span{flex:1;font-size:7pt}.ab em{font:700 7.5pt Rajdhani,sans-serif;font-style:normal;padding:1mm 3mm;border-radius:1.5mm;letter-spacing:.06em;text-transform:uppercase}
.ac{display:flex}.side{width:22mm;padding:2mm;border-right:.2mm solid}.side p{margin:0 0 1.5mm;padding:.8mm 1.5mm;border-left:.5mm solid transparent;font-size:7pt}.main{flex:1;padding:2mm}
.cams{display:grid;grid-template-columns:1fr 1fr;gap:1.5mm;margin-bottom:2mm}.cams div{height:15mm;border:.2mm solid;border-radius:1mm;padding:1mm}
.main table{width:100%;border-collapse:collapse;font-size:7pt}.main td{padding:.7mm 1mm}.main i{display:inline-block;width:2.2mm;height:2.2mm;border-radius:50%;margin-right:1.2mm}
.cred{width:34mm;height:54mm;border-radius:2mm;padding:3mm;text-align:center;position:relative;overflow:hidden;margin:0 auto;display:flex;flex-direction:column;align-items:center;gap:1mm;font-size:6pt}.cred b{font:700 7pt Rajdhani,sans-serif}.cred small{font:700 5pt Rajdhani,sans-serif;letter-spacing:.14em}
.ph{width:14mm;height:14mm;border:.4mm solid;border-radius:50%;display:flex;align-items:center;justify-content:center;margin:2mm 0}.band{position:absolute;left:0;right:0;bottom:0;padding:1.2mm;font:700 6pt Rajdhani,sans-serif;letter-spacing:.2em;color:#fff}
.card svg,.cover img{width:100%;display:block;border-radius:1mm;box-shadow:0 1mm 3mm rgba(0,0,0,.25)}.cover img{height:auto}
.mid{display:flex;gap:4mm;justify-content:center;align-items:flex-start}
.ct{width:100%;font-size:7.5pt;border-collapse:collapse;margin-top:2mm}.ct td{padding:.8mm 1mm;border-bottom:.2mm solid #e3e4ee}.ct i{display:inline-block;width:3mm;height:3mm;border:.2mm solid;vertical-align:-.5mm;border-radius:.5mm}.ok{color:#1f7a34;font-weight:700}.mid{}.no{color:#b3001b;font-weight:700}
td.mid{color:#8a5a00;font-weight:700}
.ap{border:.4mm solid #16171a;border-radius:2mm;padding:6mm;margin-top:4mm}.ap .duo{margin:4mm 0}.box{border:.3mm solid #16171a;border-radius:2mm;padding:4mm;height:36mm}.box b{font:700 14pt Rajdhani,sans-serif;display:block;margin-bottom:2mm}.chk{display:inline-block;width:5mm;height:5mm;border:.4mm solid #16171a;vertical-align:-1mm;margin-right:2mm}
.fl{display:grid;grid-template-columns:2fr 1fr;gap:8mm;margin-top:6mm}.fl div{border-top:.3mm solid #16171a;padding-top:1.5mm;font-size:8.5pt;color:#5f6168}
.pn{position:absolute;right:14mm;bottom:6mm;font-size:7.5pt;color:#6b6f96}
</style></head><body>
<div class="pg"><h1>Comparativa de marca · <span>Rojo vs Azul</span></h1><p class="sub">Documento para el equipo de marketing: la marca actual (Opción A, rojo y negro) frente a la propuesta (Opción B, azul vivo #3D6BFF sobre negro #050505). Slogan en ambas: «Todo bajo control.» Datos de contacto ficticios.</p>
${two('Logos', (k) => `<div class="lg"><div style="background:#fff">${svg(k, 'horizontal-claro', 150)}</div><div style="background:${TH[k].bg}">${svg(k, 'horizontal-oscuro', 150)}</div><div style="background:#fff">${svg(k, 'escudo-claro', 38)}</div><div style="background:${TH[k].bg}">${svg(k, 'escudo-oscuro', 38)}</div></div>`, 'Horizontal y escudo, sobre fondo claro (izquierda) y oscuro (derecha).')}
${two('Paleta', (k) => `<div class="sws">${PALS[k].map(([h, n, d]) => sw(h, n, d)).join('')}</div><div class="sws s2">${SEC[k].map(([h, d]) => sw(h, '', d)).join('')}</div>`, 'En la opción B el rojo no es color de marca: queda reservado solo para alarmas, errores y accesos denegados.')}
<div class="pn">1 / 4</div></div>
<div class="pg"><h1>Aplicación y <span>tarjeta</span></h1><p class="sub">Pantalla de la aplicación (maqueta simple; el rojo de «Acceso denegado» es señal de peligro y se mantiene en ambas opciones) y tarjeta de presentación.</p>
${two('Pantalla de la aplicación', app)}
<div class="duo" style="grid-template-columns:1fr 1fr">${['r', 'b'].map((k) => `<div class="opt"><div class="tag ${k}">Opción ${k === 'r' ? 'A · Rojo' : 'B · Azul'}</div>
<h2>Tarjeta de presentación</h2><div class="mid"><div class="card" style="width:62%">${read(KIT[k].card, 'manual-card-frente.svg').replaceAll('-m1', '-m1' + k)}</div></div></div>`).join('')}</div><div class="pn">2 / 4</div></div>
<div class="pg"><h1>Credencial y <span>portada</span></h1><p class="sub">Credencial / gafete y portada de presentación 16:9.</p><div class="duo">${['r', 'b'].map((k) => `<div class="opt"><div class="tag ${k}">Opción ${k === 'r' ? 'A · Rojo' : 'B · Azul'}</div><h2>Credencial</h2>${cred(k)}<h2 style="margin-top:3mm">Portada de presentación</h2><div class="cover"><img src="${KIT[k].rel}/plantillas/portada-16x9.png"></div></div>`).join('')}</div><div class="pn">3 / 4</div></div>
<div class="pg"><h1>Contraste y <span>aprobación</span></h1><p class="sub">Relación de contraste WCAG 2.x calculada sobre las combinaciones usadas en cada kit (AA: 4,5:1 texto normal, 3:1 texto grande y gráficos).</p>
<div class="duo">${['r', 'b'].map((k) => `<div class="opt"><div class="tag ${k}">Opción ${k === 'r' ? 'A · Rojo' : 'B · Azul'}</div>${contr(k)}</div>`).join('')}</div>
<p class="nt">En la opción B el azul vivo se usa en logo, titulares grandes y botones; para texto pequeño sobre negro se usa #7C9AFF (${cr('#7c9aff', '#050505')}:1) o #9EA1AA (${cr('#9ea1aa', '#050505')}:1), y sobre blanco #2448D8 (${cr('#2448d8', '#ffffff')}:1).</p>
<div class="ap"><h2>Aprobación</h2><div class="duo"><div class="box"><b><span class="chk"></span>Opción A · Rojo</b>Se mantiene la marca actual (rojo #FF1F3D sobre negro).</div><div class="box"><b><span class="chk"></span>Opción B · Azul</b>Se adopta la variante azul (#3D6BFF sobre negro #050505).</div></div>
<div class="fl"><div>Nombre y firma</div><div>Fecha</div></div></div><div class="pn">4 / 4</div></div>
</body></html>`;
const out = path.join(BRAND, 'comparativa');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'Comparativa-Rojo-vs-Azul.html'), html, 'utf8');
console.log('comparativa ok', html.length);
