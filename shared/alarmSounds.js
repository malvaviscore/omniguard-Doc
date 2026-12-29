// Sonidos de alarma generados con WebAudio (osciladores): no se distribuyen archivos de audio.
// Claves = ALARM_SOUNDS del servidor: alert, siren, beep, chime, klaxon, pulse, bell, buzzer.

export const SOUND_KEYS = ['alert', 'siren', 'beep', 'chime', 'klaxon', 'pulse', 'bell', 'buzzer'];
export const SOUND_LABEL = { alert: 'Alerta', siren: 'Sirena', beep: 'Pitido', chime: 'Campanilla', klaxon: 'Bocina', pulse: 'Pulsos', bell: 'Campana', buzzer: 'Zumbador' };

let ctx = null;
let master = null;
let muted = false;

const audioListeners = new Set();
const notifyAudio = () => audioListeners.forEach((fn) => fn(audioState()));

function audio() {
  if (!ctx) {
    const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.35;
    master.connect(ctx.destination);
    ctx.onstatechange = notifyAudio;
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

/** Estado del audio: 'running' (suena), 'suspended'/'interrupted' (bloqueado por el navegador hasta un gesto del usuario) o 'unsupported'. */
export function audioState() {
  return ctx ? ctx.state : globalThis.AudioContext || globalThis.webkitAudioContext ? 'suspended' : 'unsupported';
}

/** Suscribe un listener al cambio de estado del audio. Devuelve la función para cancelar. */
export function onAudioState(fn) {
  audioListeners.add(fn);
  return () => audioListeners.delete(fn);
}

/** Desbloquea el audio (los navegadores lo exigen tras un gesto del usuario: clic o tecla). Llamar desde un manejador de evento. */
export function unlockAudio() {
  audio();
  notifyAudio();
  return audioState();
}

/** Silencia o reactiva todo el audio (los sonidos en bucle siguen su ciclo, pero sin volumen). */
export function setMuted(v) {
  muted = !!v;
  if (master) master.gain.value = muted ? 0 : 0.35;
}
export const isMuted = () => muted;

// Una nota: oscilador con envolvente. `f2` hace un barrido de frecuencia entre t y t+dur.
function tone(c, { type = 'sine', f, f2 = null, t, dur, gain = 0.8 }) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (f2 != null) o.frequency.linearRampToValueAtTime(f2, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.02, dur / 4));
  g.gain.setValueAtTime(gain, t + Math.max(0.02, dur - 0.03));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g);
  g.connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}
// Nota con decaimiento natural (campana, campanilla).
function ring(c, { f, t, dur, gain = 0.7, type = 'sine' }) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = f;
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g);
  g.connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

// Cada patrón programa un ciclo a partir de `t` y devuelve su duración en segundos.
const PATTERNS = {
  alert: (c, t) => {
    for (let i = 0; i < 3; i++) {
      tone(c, { type: 'square', f: 880, t: t + i * 0.4, dur: 0.16, gain: 0.5 });
      tone(c, { type: 'square', f: 660, t: t + i * 0.4 + 0.18, dur: 0.16, gain: 0.5 });
    }
    return 1.4;
  },
  siren: (c, t) => {
    tone(c, { type: 'triangle', f: 600, f2: 1200, t, dur: 0.8 });
    tone(c, { type: 'triangle', f: 1200, f2: 600, t: t + 0.8, dur: 0.8 });
    return 1.7;
  },
  beep: (c, t) => {
    tone(c, { f: 1000, t, dur: 0.15 });
    tone(c, { f: 1000, t: t + 0.25, dur: 0.15 });
    return 1.1;
  },
  chime: (c, t) => {
    [523.25, 659.25, 783.99].forEach((f, i) => ring(c, { f, t: t + i * 0.28, dur: 1.1, gain: 0.55 }));
    return 1.9;
  },
  klaxon: (c, t) => {
    tone(c, { type: 'sawtooth', f: 300, t, dur: 0.5, gain: 0.45 });
    tone(c, { type: 'sawtooth', f: 500, t: t + 0.55, dur: 0.5, gain: 0.45 });
    return 1.3;
  },
  pulse: (c, t) => {
    for (let i = 0; i < 4; i++) tone(c, { type: 'square', f: 800, t: t + i * 0.16, dur: 0.08, gain: 0.45 });
    return 1.2;
  },
  bell: (c, t) => {
    ring(c, { f: 880, t, dur: 1.6, gain: 0.6 });
    ring(c, { f: 1320, t, dur: 1.1, gain: 0.3 });
    ring(c, { f: 2210, t, dur: 0.6, gain: 0.15 });
    return 2.2;
  },
  buzzer: (c, t) => {
    tone(c, { type: 'square', f: 150, t, dur: 0.4, gain: 0.55 });
    tone(c, { type: 'sawtooth', f: 153, t, dur: 0.4, gain: 0.3 });
    return 0.9;
  },
};

/** Reproduce un sonido una vez. Devuelve la duración del ciclo (s) o 0 si no hay audio. */
function cycle(key, t0 = null) {
  const c = audio();
  if (!c || !PATTERNS[key]) return 0;
  return PATTERNS[key](c, t0 ?? c.currentTime + 0.03);
}

/** Vista previa (una sola vez), para el botón "Probar" de la configuración. */
export function previewSound(key) {
  cycle(key);
}

/**
 * Reproduce el sonido de una alarma: mode 'once' = un ciclo; 'loop' = repite hasta stop().
 * Devuelve { stop() }.
 */
export function playAlarmSound(key, mode = 'once') {
  const len = cycle(key);
  if (mode !== 'loop' || !len) return { stop() {} };
  let timer = null;
  const next = (ms) => {
    timer = setTimeout(() => {
      const l = cycle(key) || len;
      next(l * 1000);
    }, ms);
  };
  next(len * 1000);
  return {
    stop() {
      clearTimeout(timer);
      timer = null;
    },
  };
}
