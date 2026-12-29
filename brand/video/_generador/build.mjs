// Genera data.js para video.html: escenas (texto, duración del audio, envolvente de voz), íconos y rutas de marca.
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1');
const BRAND = 'C:/Users/fabia/OneDrive/Documentos/Arduino/cludecode/omnicontrol/brand';
const FPS = 30;
const LEAD = 0.5, TAIL = 0.7;

function readWav(file) {
  const b = fs.readFileSync(file);
  let off = 12, fmt, data;
  while (off < b.length) {
    const id = b.toString('ascii', off, off + 4), size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') fmt = { ch: b.readUInt16LE(off + 10), rate: b.readUInt32LE(off + 12), bits: b.readUInt16LE(off + 22) };
    if (id === 'data') data = b.subarray(off + 8, off + 8 + size);
    off += 8 + size + (size & 1);
  }
  if (fmt.bits !== 16 || fmt.ch !== 1) throw new Error('WAV inesperado');
  const n = data.length / 2;
  return { rate: fmt.rate, dur: n / fmt.rate, sample: (i) => data.readInt16LE(i * 2) / 32768, n };
}

const guion = JSON.parse(fs.readFileSync(path.join(DIR, 'guion.json'), 'utf8'));
let t = 0;
const scenes = guion.map((g, i) => {
  const w = readWav(path.join(DIR, 'audio', `${g.id}.wav`));
  const per = Math.round(w.rate / FPS);
  const env = [];
  for (let f = 0; f * per < w.n; f++) {
    let s = 0;
    for (let k = f * per; k < Math.min(w.n, (f + 1) * per); k++) s += w.sample(k) ** 2;
    env.push(Math.min(1, Math.sqrt(s / per) * 6).toFixed(2) * 1);
  }
  const extra = i === guion.length - 1 ? 3.2 : 0;
  const dur = LEAD + w.dur + TAIL + extra;
  const sc = { id: g.id, texto: g.texto, start: +t.toFixed(3), dur: +dur.toFixed(3), audio: +w.dur.toFixed(3), lead: LEAD, env };
  t += dur;
  return sc;
});

const icons = {};
for (const f of fs.readdirSync(`${BRAND}/iconos/dispositivos`)) {
  icons[f.replace('.svg', '')] = fs.readFileSync(`${BRAND}/iconos/dispositivos/${f}`, 'utf8').replace(/ width="24" height="24"/, '');
}

const data = { fps: FPS, total: +t.toFixed(3), scenes, icons, brand: `file:///${BRAND}` };
fs.writeFileSync(path.join(DIR, 'data.js'), `window.DATA=${JSON.stringify(data)};`);
fs.writeFileSync(path.join(DIR, 'timeline.json'), JSON.stringify(scenes.map(({ id, start, dur, lead }) => ({ id, start, dur, lead })), null, 1));
console.log('total', t.toFixed(2), 's', scenes.map((s) => `${s.id}@${s.start}`).join(' '));
