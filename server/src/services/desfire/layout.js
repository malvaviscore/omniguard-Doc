// Formato de los datos de la credencial dentro del archivo DESFire (ver README, "Formato de datos de la tarjeta").
// Todo son números (sin texto) y el archivo siempre va en modo de comunicación cifrado completo.
// Todos los enteros de más de un byte son little-endian (convención DESFire).
//
// Versión 2 (vigente):
//  off  len  campo
//    0    1  versión del formato (2)
//    1    2  código de sitio
//    3    4  número de acreditación (correlativo visible, 000001...)
//    7    1  contador de emisión (se incrementa en cada grabación)
//    8    4  RUN: cuerpo numérico (uint32)
//   12    1  RUN: dígito verificador (0-9; 10 = K)
//   13    2  número de empresa (uint16; 0 = sin empresa)
//   15    4  caducidad como entero AAAAMMDD (0 = sin caducidad)
//   19    1  flags (bit0 = tiene caducidad)
//   20   32  zonas: bitmap de 256 bits (zona n -> byte (n-1)>>3, bit (n-1)&7)
//   52    8  reservado (ceros)
//   60    4  CRC-32 (zlib estándar) de los bytes 0..59
//  total 64 bytes (múltiplo de 16, apto para modo cifrado completo sin relleno extra)
//
// Versión 1 (obsoleta, solo se decodifica; las tarjetas v1 se reconocen como "tarjeta desactualizada"):
//    0 versión(1) | 1 sitio(2) | 3 número(4) | 7 contador(1) | 8 desde(4, unix) | 12 hasta(4, unix) | 16 flags | 17 zonas(32) | 60 CRC
import zlib from 'node:zlib';
import { normalizeRun, dvToByte, byteToDv } from '../run.js';

export const LAYOUT_VERSION = 2;
export const LAYOUT_SIZE = 64;
const CRC_OFFSET = 60;

/** 'YYYY-MM-DD' -> entero AAAAMMDD (0 si vacío). */
export const dateToYmd = (date) => (date ? Number(String(date).replaceAll('-', '')) : 0);
/** Entero AAAAMMDD -> 'YYYY-MM-DD' (null si 0). */
export const ymdToDate = (n) => (n ? `${String(Math.floor(n / 10000)).padStart(4, '0')}-${String(Math.floor(n / 100) % 100).padStart(2, '0')}-${String(n % 100).padStart(2, '0')}` : null);

function checkCommon({ siteCode, credentialNumber, issueCounter }) {
  if (!Number.isInteger(siteCode) || siteCode < 0 || siteCode > 0xffff) throw new Error('Código de sitio inválido (0-65535).');
  if (!Number.isInteger(credentialNumber) || credentialNumber < 0 || credentialNumber > 0xffffffff) throw new Error('Número de credencial inválido.');
  if (!Number.isInteger(issueCounter) || issueCounter < 0 || issueCounter > 255) throw new Error('Contador de emisión inválido (0-255).');
}

function setZones(b, off, zones) {
  for (const z of zones) {
    if (!Number.isInteger(z) || z < 1 || z > 256) throw new Error(`Zona inválida: ${z} (1-256).`);
    b[off + ((z - 1) >> 3)] |= 1 << ((z - 1) & 7);
  }
}
const getZones = (buf, off) => {
  const zones = [];
  for (let n = 1; n <= 256; n++) if (buf[off + ((n - 1) >> 3)] & (1 << ((n - 1) & 7))) zones.push(n);
  return zones;
};

/** Codifica la versión 2. `run` es "12345678-5" (o con puntos); `expiry` 'YYYY-MM-DD' o null. */
export function encodeCardData({ siteCode, credentialNumber, issueCounter, run, companyNumber = 0, expiry = null, zones = [] }) {
  checkCommon({ siteCode, credentialNumber, issueCounter });
  const r = normalizeRun(run);
  if (r.error) throw new Error(r.error);
  if (!Number.isInteger(companyNumber) || companyNumber < 0 || companyNumber > 0xffff) throw new Error('Número de empresa inválido (0-65535).');
  const ymd = dateToYmd(expiry);
  if (ymd && (ymd < 19000101 || ymd > 99991231)) throw new Error('Fecha de caducidad inválida.');
  const b = Buffer.alloc(LAYOUT_SIZE);
  b[0] = LAYOUT_VERSION;
  b.writeUInt16LE(siteCode, 1);
  b.writeUInt32LE(credentialNumber, 3);
  b[7] = issueCounter;
  b.writeUInt32LE(r.body, 8);
  b[12] = dvToByte(r.dv);
  b.writeUInt16LE(companyNumber, 13);
  b.writeUInt32LE(ymd, 15);
  b[19] = ymd ? 1 : 0;
  setZones(b, 20, zones);
  b.writeUInt32LE(zlib.crc32(b.subarray(0, CRC_OFFSET)) >>> 0, CRC_OFFSET);
  return b;
}

/** Codifica la versión 1 (obsoleta). Solo para pruebas de compatibilidad. */
export function encodeCardDataV1({ siteCode, credentialNumber, issueCounter, validFrom = 0, validTo = 0, zones = [] }) {
  checkCommon({ siteCode, credentialNumber, issueCounter });
  const b = Buffer.alloc(LAYOUT_SIZE);
  b[0] = 1;
  b.writeUInt16LE(siteCode, 1);
  b.writeUInt32LE(credentialNumber, 3);
  b[7] = issueCounter;
  b.writeUInt32LE(validFrom >>> 0, 8);
  b.writeUInt32LE(validTo >>> 0, 12);
  b[16] = validFrom || validTo ? 1 : 0;
  setZones(b, 17, zones);
  b.writeUInt32LE(zlib.crc32(b.subarray(0, CRC_OFFSET)) >>> 0, CRC_OFFSET);
  return b;
}

/** Decodifica v2 (y v1 con campos propios de v1). Lanza Error si el CRC o la versión no son válidos. */
export function decodeCardData(buf) {
  if (buf.length < LAYOUT_SIZE) throw new Error('Datos de tarjeta incompletos.');
  const crc = buf.readUInt32LE(CRC_OFFSET);
  if ((zlib.crc32(buf.subarray(0, CRC_OFFSET)) >>> 0) !== crc) throw new Error('CRC de los datos de la tarjeta incorrecto.');
  const version = buf[0];
  if (version === 2) {
    const body = buf.readUInt32LE(8);
    const dv = byteToDv(buf[12]);
    const expiry = buf.readUInt32LE(15);
    return {
      version,
      siteCode: buf.readUInt16LE(1),
      credentialNumber: buf.readUInt32LE(3),
      issueCounter: buf[7],
      runBody: body,
      runDv: dv,
      run: `${body}-${dv}`,
      companyNumber: buf.readUInt16LE(13),
      expiry,
      expiryDate: ymdToDate(expiry),
      flags: buf[19],
      zones: getZones(buf, 20),
    };
  }
  if (version === 1) {
    return {
      version,
      siteCode: buf.readUInt16LE(1),
      credentialNumber: buf.readUInt32LE(3),
      issueCounter: buf[7],
      validFrom: buf.readUInt32LE(8),
      validTo: buf.readUInt32LE(12),
      flags: buf[16],
      zones: getZones(buf, 17),
    };
  }
  throw new Error(`Versión de formato no soportada: ${version}.`);
}

/** Fecha 'YYYY-MM-DD' -> unix segundos UTC (inicio o fin del día). 0 si vacío. (Formato v1.) */
export function dateToUnix(date, endOfDay = false) {
  if (!date) return 0;
  const ms = Date.parse(`${date}T${endOfDay ? '23:59:59' : '00:00:00'}Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}
