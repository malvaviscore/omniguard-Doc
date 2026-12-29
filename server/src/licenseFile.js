// Formato de los archivos de licencia (docs/formato-licencias.md): análisis y verificación del .lic, armado del .req y
// comparación de la huella del equipo. Funciones puras: un archivo hostil nunca lanza, devuelve { ok: false, code }.
import crypto from 'node:crypto';
import fs from 'node:fs';

export const MAX_LICENSE_FILE_BYTES = 64 * 1024;
export const LIC_PREFIX = 'OmniGuard-LIC-v1\n';
export const REQ_HEADER = 'OMNIGUARD-REQ 1';

export const LICENSE_ERRORS = {
  INVALID_FORMAT: 'El archivo no es una licencia de OmniGuard o está dañado.',
  UNKNOWN_KEY: 'La licencia está firmada con una clave que esta versión de OmniGuard no reconoce.',
  BAD_SIGNATURE: 'La firma de la licencia no es válida: el archivo fue modificado o está dañado.',
  OTHER_MACHINE: 'La licencia fue emitida para otro equipo.',
  EXPIRED: 'La licencia ya venció.',
};

// ---------- Claves públicas ----------
let testKeys = null;
let fileKeys = null;
/** Claves públicas admitidas: [{keyId,x,y,name}] (license-keys.json). */
export function getLicenseKeys() {
  if (testKeys) return testKeys;
  if (!fileKeys) {
    try {
      const list = JSON.parse(fs.readFileSync(new URL('./license-keys.json', import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
      fileKeys = Array.isArray(list) ? list : [];
    } catch (e) {
      console.warn(`[licencia] no se pudieron leer las claves públicas: ${e.message}`);
      fileKeys = [];
    }
  }
  return fileKeys;
}
/** Solo pruebas (no hay variable de entorno ni ajuste que las cambie en producción). null = las del archivo. */
export function setLicenseKeysForTests(keys) {
  testKeys = keys;
}

// ---------- .lic ----------
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => typeof v === 'string' && v.length <= max;
const optStr = (v, max) => v === undefined || v === null || str(v, max);
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
const b64 = (v) => typeof v === 'string' && v.length > 0 && v.length % 4 === 0 && B64.test(v);

const parseJson = (buf) => {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(buf); // quita el BOM
  return JSON.parse(text);
};

export const FINGERPRINT_FIELDS = ['boardUuid', 'boardSerial', 'biosSerial', 'diskSerial', 'cpuId', 'osId'];

function validDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

function checkData(d) {
  if (!isObj(d)) return null;
  if (!str(d.number, 64) || !d.number) return null;
  if (!str(d.client, 200)) return null;
  if (!str(d.issuedAt, 40) || Number.isNaN(Date.parse(d.issuedAt))) return null;
  if (d.expiresOn !== null && !(typeof d.expiresOn === 'string' && validDate(d.expiresOn))) return null;
  if (!Array.isArray(d.modules) || d.modules.length > 64 || !d.modules.every((k) => str(k, 60))) return null;
  if (!optStr(d.requestId, 60)) return null;
  if (d.machine !== undefined && d.machine !== null) {
    if (!isObj(d.machine) || !['name', 'manufacturer', 'model', 'platform'].every((k) => optStr(d.machine[k], 300))) return null;
  }
  const f = d.fingerprint;
  if (!isObj(f) || !FINGERPRINT_FIELDS.every((k) => optStr(f[k], 200))) return null;
  if (f.macs !== undefined && f.macs !== null && !(Array.isArray(f.macs) && f.macs.length <= 64 && f.macs.every((m) => str(m, 40)))) return null;
  return {
    number: d.number,
    client: d.client,
    issuedAt: d.issuedAt,
    expiresOn: d.expiresOn,
    modules: [...new Set(d.modules)],
    requestId: d.requestId ?? null,
    machine: {
      name: d.machine?.name ?? '', manufacturer: d.machine?.manufacturer ?? '', model: d.machine?.model ?? '', platform: d.machine?.platform ?? '',
    },
    fingerprint: { ...Object.fromEntries(FINGERPRINT_FIELDS.map((k) => [k, f[k] ?? null])), macs: f.macs ?? [] },
  };
}

const fail = (code) => ({ ok: false, code, message: LICENSE_ERRORS[code] });

/** Analiza y verifica la firma de un .lic. No mira fechas ni equipo. Devuelve { ok, data, keyId } | { ok:false, code, message }. */
export function parseLicense(buf) {
  try {
    if (!Buffer.isBuffer(buf) || buf.length === 0 || buf.length > MAX_LICENSE_FILE_BYTES) return fail('INVALID_FORMAT');
    const file = parseJson(buf);
    if (!isObj(file) || file.format !== 'omniguard-lic' || file.version !== 1) return fail('INVALID_FORMAT');
    if (typeof file.keyId !== 'string' || !/^[0-9a-f]{16}$/.test(file.keyId)) return fail('INVALID_FORMAT');
    if (!b64(file.data) || !b64(file.signature)) return fail('INVALID_FORMAT');
    const data = Buffer.from(file.data, 'base64');
    const signature = Buffer.from(file.signature, 'base64');
    if (signature.length !== 64) return fail('INVALID_FORMAT');

    const entry = getLicenseKeys().find((k) => k?.keyId === file.keyId);
    if (!entry) return fail('UNKNOWN_KEY');
    let key;
    try {
      key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: entry.x, y: entry.y }, format: 'jwk' });
    } catch {
      return fail('UNKNOWN_KEY');
    }
    const signed = Buffer.concat([Buffer.from(LIC_PREFIX, 'ascii'), data]);
    if (!crypto.verify('sha256', signed, { key, dsaEncoding: 'ieee-p1363' }, signature)) return fail('BAD_SIGNATURE');

    const content = checkData(parseJson(data));
    return content ? { ok: true, data: content, keyId: file.keyId } : fail('INVALID_FORMAT');
  } catch {
    return fail('INVALID_FORMAT');
  }
}

// ---------- .req ----------
/** Texto del .req: cabecera, JSON con sangría y la suma SHA-256 del JSON. Fin de línea LF. */
export function buildRequestText(content) {
  const json = JSON.stringify(content, null, 2);
  const sum = crypto.createHash('sha256').update(json, 'utf8').digest('hex');
  return `${REQ_HEADER}\n${json}\nSHA256 ${sum}\n`;
}

// ---------- ¿Es el mismo equipo? ----------
const norm = (v) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : null);
const eq = (a, b) => norm(a) !== null && norm(a) === norm(b);

/** `lic` y `machine` son huellas del contrato. null nunca coincide con null. */
export function sameMachine(lic, machine) {
  if (!lic || !machine) return false;
  const disk = eq(lic.diskSerial, machine.diskSerial);
  const os = eq(lic.osId, machine.osId);
  if (!norm(lic.boardUuid) && !norm(lic.boardSerial)) return disk && os;
  if (!eq(lic.boardUuid, machine.boardUuid) && !eq(lic.boardSerial, machine.boardSerial)) return false;
  const macs = new Set((machine.macs ?? []).map(norm).filter(Boolean));
  return disk || os || (lic.macs ?? []).some((m) => macs.has(norm(m)));
}

/** ¿La huella alcanza para licenciar el equipo? */
export function usableFingerprint(f) {
  if (!f) return false;
  if (norm(f.boardUuid) || norm(f.boardSerial)) return !!(norm(f.diskSerial) || norm(f.osId) || f.macs?.length);
  return !!(norm(f.diskSerial) && norm(f.osId));
}
