// Timbre y tonos del teléfono con Web Audio (sin archivos de audio).

let ctx = null;
const audio = () => {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
};

function beep(freqs, at, dur, vol = 0.18) {
  const c = audio();
  if (!c) return;
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(vol, at + 0.02);
  gain.gain.setValueAtTime(vol, at + dur - 0.04);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  gain.connect(c.destination);
  for (const f of freqs) {
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.value = f;
    o.connect(gain);
    o.start(at);
    o.stop(at + dur + 0.02);
  }
}

let timer = null;

/** Timbre de llamada entrante: doble tono cada 3 segundos hasta `stopRing()`. */
export function startRing() {
  if (timer) return;
  const play = () => {
    const c = audio();
    if (!c) return;
    const t = c.currentTime + 0.02;
    beep([440, 480], t, 0.4);
    beep([440, 480], t + 0.55, 0.4);
  };
  play();
  timer = setInterval(play, 3000);
}

export function stopRing() {
  if (timer) clearInterval(timer);
  timer = null;
}

/** Tono breve al terminar una llamada. */
export function endTone() {
  const c = audio();
  if (!c) return;
  beep([480, 620], c.currentTime + 0.02, 0.25, 0.12);
}

/** Tono local de una tecla del teclado de marcación. */
export function keyTone(key) {
  const c = audio();
  if (!c) return;
  const rows = [697, 770, 852, 941];
  const cols = [1209, 1336, 1477];
  const layout = ['123', '456', '789', '*0#'];
  const r = layout.findIndex((l) => l.includes(key));
  if (r < 0) return;
  beep([rows[r], cols[layout[r].indexOf(key)]], c.currentTime + 0.01, 0.12, 0.08);
}
