// Detección de formato y dimensiones de imágenes de planos (PNG, JPEG, WebP) por magic bytes, sin dependencias.
// Nunca se confía en la extensión ni en el tipo declarado por el cliente. SVG y otros formatos se rechazan.

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_IMAGE_SIDE = 20000; // px, por lado

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngInfo(b) {
  // Firma (8) + chunk IHDR: longitud (4) 'IHDR' (4) ancho (4) alto (4)
  if (b.length < 24 || !b.subarray(0, 8).equals(PNG_SIG)) return null;
  if (b.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { mime: 'image/png', ext: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

function jpegInfo(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  let i = 2;
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) return null;
    while (b[i] === 0xff && i < b.length) i++; // relleno
    const m = b[i];
    i++;
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) continue; // marcadores sin longitud
    if (m === 0xd9 || m === 0xda) return null; // fin / inicio de datos sin haber visto SOF
    if (i + 2 > b.length) return null;
    const len = b.readUInt16BE(i);
    if (len < 2) return null;
    // SOFn (excepto DHT=C4, JPG=C8, DAC=CC)
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (i + 7 > b.length) return null;
      return { mime: 'image/jpeg', ext: 'jpg', height: b.readUInt16BE(i + 3), width: b.readUInt16BE(i + 5) };
    }
    i += len;
  }
  return null;
}

function webpInfo(b) {
  if (b.length < 25 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') return null;
  const fourcc = b.toString('latin1', 12, 16);
  const mk = (width, height) => ({ mime: 'image/webp', ext: 'webp', width, height });
  if (fourcc === 'VP8 ') {
    // Cabecera de cuadro: 3 bytes de tag, código de inicio 9D 01 2A, ancho/alto de 14 bits
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return mk(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
  }
  if (fourcc === 'VP8L') {
    if (b[20] !== 0x2f) return null;
    const v = b.readUInt32LE(21);
    return mk((v & 0x3fff) + 1, ((v >>> 14) & 0x3fff) + 1);
  }
  if (fourcc === 'VP8X') {
    return mk(b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1);
  }
  return null;
}

/** Devuelve { mime, ext, width, height } o null si no es PNG/JPEG/WebP válido. */
export function detectImage(buf) {
  let info = null;
  try {
    info = pngInfo(buf) || jpegInfo(buf) || webpInfo(buf);
  } catch {
    return null;
  }
  if (!info) return null;
  if (!(info.width > 0 && info.height > 0) || info.width > MAX_IMAGE_SIDE || info.height > MAX_IMAGE_SIDE) return null;
  return info;
}
