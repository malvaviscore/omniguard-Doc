// Criptografía DESFire (EV1 / compatible EV2-EV3 en modo EV1) en JS puro con node:crypto.
// Las claves nunca salen del servidor: este módulo solo trabaja con Buffers en memoria.
import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const zeros = (n) => Buffer.alloc(n);
export const xor = (a, b) => {
  const o = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i++) o[i] = a[i] ^ b[i];
  return o;
};
export const rotl1 = (b) => Buffer.concat([b.subarray(1), b.subarray(0, 1)]);
export const rotr1 = (b) => Buffer.concat([b.subarray(b.length - 1), b.subarray(0, b.length - 1)]);
export const toHex = (b) => Buffer.from(b).toString('hex').toUpperCase();

// ---------- CRC ----------
/** CRC32 de DESFire (JAMCRC: CRC-32 zlib sin la inversión final), 4 bytes little-endian. */
export function crc32(buf) {
  const v = (zlib.crc32(buf) ^ 0xffffffff) >>> 0;
  const o = Buffer.alloc(4);
  o.writeUInt32LE(v);
  return o;
}
/** CRC16 ISO 14443-A (init 0x6363) usado por el modo heredado (DES/2K3DES), 2 bytes little-endian. */
export function crc16(buf) {
  let crc = 0x6363;
  for (const b of buf) {
    let ch = (b ^ (crc & 0xff)) & 0xff;
    ch = (ch ^ (ch << 4)) & 0xff;
    crc = ((crc >> 8) ^ (ch << 8) ^ (ch << 3) ^ (ch >> 4)) & 0xffff;
  }
  const o = Buffer.alloc(2);
  o.writeUInt16LE(crc);
  return o;
}

// ---------- Tipos de clave ----------
/** Bytes "en cable" de cada tipo: DES = 8 bytes duplicados a 16; 2K3DES = 16; 3K3DES = 24; AES = 16. */
export const KEY_TYPES = {
  DES: { input: 8, wire: 16, block: 8, rnd: 8, auth: 0x0a, legacy: true },
  '2K3DES': { input: 16, wire: 16, block: 8, rnd: 8, auth: 0x0a, legacy: true },
  '3K3DES': { input: 24, wire: 24, block: 8, rnd: 16, auth: 0x1a, legacy: false },
  AES: { input: 16, wire: 16, block: 16, rnd: 16, auth: 0xaa, legacy: false },
};

/** Convierte hex (largo natural del tipo) a Buffer "en cable". Lanza Error si es inválido. */
export function keyFromHex(type, hex) {
  const t = KEY_TYPES[type];
  if (!t) throw new Error(`Tipo de clave inválido: ${type}`);
  const h = String(hex ?? '').replace(/\s+/g, '');
  if (!/^[0-9a-fA-F]*$/.test(h) || h.length !== t.input * 2) throw new Error(`La clave ${type} debe tener ${t.input} bytes (${t.input * 2} hex).`);
  const b = Buffer.from(h, 'hex');
  return type === 'DES' ? Buffer.concat([b, b]) : b;
}
/** Inversa de keyFromHex (largo natural). */
export const keyToHex = (type, wire) => toHex(type === 'DES' ? wire.subarray(0, 8) : wire);

export function randomKey(type) {
  const t = KEY_TYPES[type];
  const b = crypto.randomBytes(t.input);
  return type === 'DES' ? Buffer.concat([b, b]) : b;
}

/** En claves DES/3DES el bit menos significativo de los primeros 8 bytes guarda la versión de clave. */
export function applyDesVersion(wire, version) {
  const o = Buffer.from(wire);
  for (let i = 0; i < 8; i++) o[i] = (o[i] & 0xfe) | ((version >> (7 - i)) & 1);
  return o;
}

// ---------- Cifrador por tipo (CBC sin relleno y bloque ECB) ----------
function cbc(alg, key, iv, data, encrypt) {
  const c = encrypt ? crypto.createCipheriv(alg, key, iv) : crypto.createDecipheriv(alg, key, iv);
  c.setAutoPadding(false);
  return Buffer.concat([c.update(data), c.final()]);
}
function ecb(alg, key, data, encrypt) {
  const c = encrypt ? crypto.createCipheriv(alg, key, null) : crypto.createDecipheriv(alg, key, null);
  c.setAutoPadding(false);
  return Buffer.concat([c.update(data), c.final()]);
}

/** key = Buffer en cable del tipo (ver KEY_TYPES). */
export function makeCipher(type, key) {
  const info = KEY_TYPES[type];
  if (!info) throw new Error(`Tipo de clave inválido: ${type}`);
  if (key.length !== info.wire) throw new Error('Largo de clave incorrecto');
  const block = info.block;
  let enc;
  let dec;
  let ecbEnc;
  let ecbDec;
  if (type === 'AES') {
    enc = (d, iv) => cbc('aes-128-cbc', key, iv, d, true);
    dec = (d, iv) => cbc('aes-128-cbc', key, iv, d, false);
    ecbEnc = (d) => ecb('aes-128-ecb', key, d, true);
    ecbDec = (d) => ecb('aes-128-ecb', key, d, false);
  } else {
    const k24 = key.length === 24 ? key : Buffer.concat([key, key.subarray(0, 8)]);
    enc = (d, iv) => cbc('des-ede3-cbc', k24, iv, d, true);
    dec = (d, iv) => cbc('des-ede3-cbc', k24, iv, d, false);
    ecbEnc = (d) => ecb('des-ede3', k24, d, true);
    ecbDec = (d) => ecb('des-ede3', k24, d, false);
  }
  const self = { type, key, block, enc, dec, ecbEnc, ecbDec, _sub: null };
  return self;
}

// ---------- CMAC (NIST SP 800-38B / RFC 4493) con IV inicial (como lo usa DESFire) ----------
function dbl(b) {
  const rb = b.length === 16 ? 0x87 : 0x1b;
  const o = Buffer.alloc(b.length);
  let carry = 0;
  for (let i = b.length - 1; i >= 0; i--) {
    o[i] = ((b[i] << 1) | carry) & 0xff;
    carry = (b[i] & 0x80) >> 7;
  }
  if (b[0] & 0x80) o[b.length - 1] ^= rb;
  return o;
}
function subkeys(c) {
  if (!c._sub) {
    const k1 = dbl(c.ecbEnc(zeros(c.block)));
    c._sub = [k1, dbl(k1)];
  }
  return c._sub;
}
/** CMAC completo (bloque entero). `iv` = vector inicial (ceros para el CMAC estándar). */
export function cmac(c, iv, msg) {
  const bs = c.block;
  const [k1, k2] = subkeys(c);
  const complete = msg.length > 0 && msg.length % bs === 0;
  const nBlocks = Math.max(1, Math.ceil(msg.length / bs));
  const head = msg.subarray(0, (nBlocks - 1) * bs);
  let last = msg.subarray((nBlocks - 1) * bs);
  if (complete) last = xor(last, k1);
  else {
    const p = Buffer.alloc(bs);
    last.copy(p);
    p[last.length] = 0x80;
    last = xor(p, k2);
  }
  const out = c.enc(Buffer.concat([head, last]), iv);
  return out.subarray(out.length - bs);
}
/** CMAC truncado de DESFire EV1: los primeros 8 bytes. */
export const cmac8 = (full) => full.subarray(0, 8);

// ---------- Sesión de autenticación ----------
export function sessionKey(type, rndA, rndB) {
  const A = rndA;
  const B = rndB;
  if (type === 'AES') return Buffer.concat([A.subarray(0, 4), B.subarray(0, 4), A.subarray(12, 16), B.subarray(12, 16)]);
  if (type === '3K3DES')
    return Buffer.concat([A.subarray(0, 4), B.subarray(0, 4), A.subarray(6, 10), B.subarray(6, 10), A.subarray(12, 16), B.subarray(12, 16)]);
  // DES / 2K3DES (modo heredado)
  return Buffer.concat([A.subarray(0, 4), B.subarray(0, 4), A.subarray(4, 8), B.subarray(4, 8)]);
}
/** Para claves "DES" (mitades iguales, ignorando bits de paridad/versión) la sesión es DES simple duplicada. */
export function legacySessionKey(type, keyWire, rndA, rndB) {
  const halvesEqual = keyWire.subarray(0, 8).every((b, i) => (b & 0xfe) === (keyWire[8 + i] & 0xfe));
  if (type === 'DES' || halvesEqual) {
    const h = Buffer.concat([rndA.subarray(0, 4), rndB.subarray(0, 4)]);
    return Buffer.concat([h, h]);
  }
  return sessionKey('2K3DES', rndA, rndB);
}

// Encadenamiento heredado (DES/2K3DES). El lector aplica "DES descifrar" en ambos sentidos (así lo hace DESFire):
//  envío:    C_i = D(P_i xor C_{i-1});   recepción: P_i = D(C_i) xor C_{i-1}.
export function legacySend(c, data, iv = zeros(8)) {
  const out = [];
  let prev = iv;
  for (let i = 0; i < data.length; i += 8) {
    prev = c.ecbDec(xor(data.subarray(i, i + 8), prev));
    out.push(prev);
  }
  return { data: Buffer.concat(out), iv: prev };
}
export function legacyReceive(c, data, iv = zeros(8)) {
  const out = [];
  let prev = iv;
  for (let i = 0; i < data.length; i += 8) {
    const blk = data.subarray(i, i + 8);
    out.push(xor(c.ecbDec(blk), prev));
    prev = blk;
  }
  return { data: Buffer.concat(out), iv: prev };
}
// Lado tarjeta (espejo): usa "cifrar".
export function cardLegacySend(c, data, iv = zeros(8)) {
  const out = [];
  let prev = iv;
  for (let i = 0; i < data.length; i += 8) {
    prev = c.ecbEnc(xor(data.subarray(i, i + 8), prev));
    out.push(prev);
  }
  return { data: Buffer.concat(out), iv: prev };
}
export function cardLegacyReceive(c, data, iv = zeros(8)) {
  const out = [];
  let prev = iv;
  for (let i = 0; i < data.length; i += 8) {
    const blk = data.subarray(i, i + 8);
    out.push(xor(c.ecbEnc(blk), prev));
    prev = blk;
  }
  return { data: Buffer.concat(out), iv: prev };
}

export const padTo = (buf, block) => {
  const r = buf.length % block;
  return r === 0 ? buf : Buffer.concat([buf, zeros(block - r)]);
};

// ---------- Diversificación de claves AES-128 (NXP AN10922) ----------
/**
 * Clave diversificada = CMAC(masterKey, 0x01 || UID || AID || systemIdentifier).
 * `aidWire` = AID en el orden en que viaja en los comandos (LSB primero). Máx. 31 bytes de entrada.
 */
export function diversifyAes(master16, uid, aidWire, systemId = Buffer.alloc(0)) {
  const m = Buffer.concat([Buffer.from([0x01]), uid, aidWire, systemId]);
  if (m.length > 31) throw new Error('Entrada de diversificación demasiado larga (máx. 31 bytes).');
  return cmac(makeCipher('AES', master16), zeros(16), m);
}
