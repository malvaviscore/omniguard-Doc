// Conversión de WAV PCM a WAV 8 kHz mono 16 bits en JavaScript puro (formato de los audios de megafonía de Asterisk).
// Solo admite PCM entero (8/16/24/32 bits, también WAVE_FORMAT_EXTENSIBLE con subformato PCM). Cualquier otro códec se rechaza.

export const TARGET_RATE = 8000;
export const MAX_WAV_BYTES = 10 * 1024 * 1024;

export class WavError extends Error {}

/** Lee el encabezado RIFF y devuelve { channels, rate, bits, data (Buffer con las muestras) }. */
export function parseWav(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44) throw new WavError('El archivo no es un WAV válido.');
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new WavError('El archivo no es un WAV válido (falta el encabezado RIFF/WAVE).');
  let fmt = null;
  let data = null;
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    let size = buf.readUInt32LE(pos + 4);
    const start = pos + 8;
    if (start + size > buf.length) size = buf.length - start; // archivo truncado o 'data' con tamaño inexacto: se usa lo que hay
    if (id === 'fmt ') {
      if (size < 16) throw new WavError('El bloque «fmt» del WAV es inválido.');
      let format = buf.readUInt16LE(start);
      const channels = buf.readUInt16LE(start + 2);
      const rate = buf.readUInt32LE(start + 4);
      const bits = buf.readUInt16LE(start + 14);
      if (format === 0xfffe && size >= 26) format = buf.readUInt16LE(start + 24); // extensible: los 2 primeros bytes del GUID del subformato
      fmt = { format, channels, rate, bits };
    } else if (id === 'data') {
      data = buf.subarray(start, start + size);
      break;
    }
    pos = start + size + (size % 2);
  }
  if (!fmt) throw new WavError('El WAV no tiene bloque «fmt».');
  if (!data) throw new WavError('El WAV no tiene datos de audio.');
  if (fmt.format !== 1) throw new WavError('Solo se admite WAV PCM sin comprimir (no MP3, ADPCM ni coma flotante).');
  if (![8, 16, 24, 32].includes(fmt.bits)) throw new WavError(`WAV de ${fmt.bits} bits no soportado (use 8, 16, 24 o 32 bits).`);
  if (fmt.channels < 1 || fmt.channels > 8) throw new WavError('Cantidad de canales no soportada.');
  if (fmt.rate < 1000 || fmt.rate > 192000) throw new WavError('Frecuencia de muestreo no soportada.');
  return { ...fmt, data };
}

/** Muestras mono (Float64 en [-1, 1]) de un WAV leído. */
function toMono({ channels, bits, data }) {
  const bytes = bits / 8;
  const frames = Math.floor(data.length / (bytes * channels));
  const out = new Float64Array(frames);
  for (let i = 0; i < frames; i++) {
    let acc = 0;
    for (let c = 0; c < channels; c++) {
      const o = (i * channels + c) * bytes;
      let v;
      if (bits === 8) v = (data[o] - 128) / 128;
      else if (bits === 16) v = data.readInt16LE(o) / 32768;
      else if (bits === 24) v = (((data[o] | (data[o + 1] << 8) | (data[o + 2] << 16)) << 8) >> 8) / 8388608;
      else v = data.readInt32LE(o) / 2147483648;
      acc += v;
    }
    out[i] = acc / channels;
  }
  return out;
}

/** Remuestrea a TARGET_RATE: promedio por ventanas al reducir (filtro simple) e interpolación lineal al ampliar. */
function resample(samples, rate) {
  if (rate === TARGET_RATE) return samples;
  const n = Math.max(1, Math.floor((samples.length * TARGET_RATE) / rate));
  const out = new Float64Array(n);
  const ratio = rate / TARGET_RATE;
  for (let i = 0; i < n; i++) {
    if (ratio > 1) {
      const a = Math.floor(i * ratio);
      const b = Math.min(samples.length, Math.max(a + 1, Math.floor((i + 1) * ratio)));
      let s = 0;
      for (let k = a; k < b; k++) s += samples[k];
      out[i] = s / (b - a);
    } else {
      const p = i * ratio;
      const k = Math.floor(p);
      const f = p - k;
      out[i] = samples[k] * (1 - f) + (samples[Math.min(k + 1, samples.length - 1)] ?? 0) * f;
    }
  }
  return out;
}

/** Arma un WAV PCM 16 bits mono con las muestras dadas (Int16). */
export function buildWav(int16, rate = TARGET_RATE) {
  const dataLen = int16.length * 2;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataLen, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataLen, 40);
  for (let i = 0; i < int16.length; i++) buf.writeInt16LE(int16[i], 44 + i * 2);
  return buf;
}

/** Convierte cualquier WAV PCM a 8 kHz mono 16 bits. Devuelve { buffer, durationMs }. Lanza WavError si no es válido. */
export function convertWav(input) {
  if (input.length > MAX_WAV_BYTES) throw new WavError('El archivo supera el máximo de 10 MB.');
  const wav = parseWav(input);
  const mono = resample(toMono(wav), wav.rate);
  if (mono.length < 80) throw new WavError('El audio es demasiado corto.');
  const pcm = new Int16Array(mono.length);
  for (let i = 0; i < mono.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(mono[i] * 32767)));
  return { buffer: buildWav(pcm), durationMs: Math.round((pcm.length * 1000) / TARGET_RATE) };
}
