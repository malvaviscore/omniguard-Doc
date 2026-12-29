// Emisión de licencias desde el buzón: comprobación del .lic, estado y enlace personal para adjuntar el .req.
// La comprobación es la misma de server/src/licenseFile.js (docs/formato-licencias.md); el sitio se instala aparte
// y no lee OmniGuard. Una prueba avisa si dejan de coincidir.
import crypto from 'node:crypto';
import { leerReq } from './solicitud.js';

export const MAX_LIC = 64 * 1024;
const PREFIJO = 'OmniGuard-LIC-v1\n';
const CAMPOS_HUELLA = ['boardUuid', 'boardSerial', 'biosSerial', 'diskSerial', 'cpuId', 'osId'];
const ERRORES = {
  INVALID_FORMAT: 'El archivo no es una licencia de OmniGuard o está dañado.',
  UNKNOWN_KEY: 'La licencia está firmada con una clave que el sitio no reconoce.',
  BAD_SIGNATURE: 'La firma de la licencia no es válida: el archivo fue modificado o está dañado.',
  OTHER_REQUEST: 'La licencia no corresponde al archivo .req de esta solicitud.',
  OTHER_MACHINE: 'La licencia fue emitida para otro equipo.',
  EXPIRED: 'La licencia ya venció.',
};
const fallo = (codigo) => ({ codigo, error: ERRORES[codigo] });

const esObjeto = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const texto = (v, max) => typeof v === 'string' && v.length <= max;
const opcional = (v, max) => v === undefined || v === null || texto(v, max);
const b64 = (v) => typeof v === 'string' && v.length > 0 && v.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(v);
const leerJson = (buf) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf)); // quita el BOM

function fechaValida(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

function contenido(d) {
  if (!esObjeto(d) || !texto(d.number, 64) || !d.number || !texto(d.client, 200)) return null;
  if (!texto(d.issuedAt, 40) || Number.isNaN(Date.parse(d.issuedAt))) return null;
  if (d.expiresOn !== null && !(typeof d.expiresOn === 'string' && fechaValida(d.expiresOn))) return null;
  if (!Array.isArray(d.modules) || d.modules.length > 64 || !d.modules.every((k) => texto(k, 60))) return null;
  if (!opcional(d.requestId, 60)) return null;
  if (d.machine !== undefined && d.machine !== null) {
    if (!esObjeto(d.machine) || !['name', 'manufacturer', 'model', 'platform'].every((k) => opcional(d.machine[k], 300))) return null;
  }
  const f = d.fingerprint;
  if (!esObjeto(f) || !CAMPOS_HUELLA.every((k) => opcional(f[k], 200))) return null;
  if (f.macs !== undefined && f.macs !== null && !(Array.isArray(f.macs) && f.macs.length <= 64 && f.macs.every((m) => texto(m, 40)))) return null;
  return {
    number: d.number, client: d.client, issuedAt: d.issuedAt, expiresOn: d.expiresOn,
    modules: [...new Set(d.modules)], requestId: d.requestId ?? null,
    fingerprint: { ...Object.fromEntries(CAMPOS_HUELLA.map((k) => [k, f[k] ?? null])), macs: f.macs ?? [] },
  };
}

/** Formato y firma. { datos } o { codigo, error }. */
function verificar(buf, claves) {
  try {
    if (!Buffer.isBuffer(buf) || buf.length === 0 || buf.length > MAX_LIC) return fallo('INVALID_FORMAT');
    const a = leerJson(buf);
    if (!esObjeto(a) || a.format !== 'omniguard-lic' || a.version !== 1) return fallo('INVALID_FORMAT');
    if (typeof a.keyId !== 'string' || !/^[0-9a-f]{16}$/.test(a.keyId) || !b64(a.data) || !b64(a.signature)) return fallo('INVALID_FORMAT');
    const data = Buffer.from(a.data, 'base64');
    const firma = Buffer.from(a.signature, 'base64');
    if (firma.length !== 64) return fallo('INVALID_FORMAT');
    const clave = claves.find((k) => k?.keyId === a.keyId);
    if (!clave) return fallo('UNKNOWN_KEY');
    let publica;
    try {
      publica = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: clave.x, y: clave.y }, format: 'jwk' });
    } catch {
      return fallo('UNKNOWN_KEY');
    }
    if (!crypto.verify('sha256', Buffer.concat([Buffer.from(PREFIJO, 'ascii'), data]), { key: publica, dsaEncoding: 'ieee-p1363' }, firma)) return fallo('BAD_SIGNATURE');
    const datos = contenido(leerJson(data));
    return datos ? { datos } : fallo('INVALID_FORMAT');
  } catch {
    return fallo('INVALID_FORMAT');
  }
}

const norm = (v) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : null);
const igual = (a, b) => norm(a) !== null && norm(a) === norm(b);

export function sameMachine(lic, equipo) {
  if (!lic || !equipo) return false;
  const disco = igual(lic.diskSerial, equipo.diskSerial);
  const so = igual(lic.osId, equipo.osId);
  if (!norm(lic.boardUuid) && !norm(lic.boardSerial)) return disco && so;
  if (!igual(lic.boardUuid, equipo.boardUuid) && !igual(lic.boardSerial, equipo.boardSerial)) return false;
  const macs = new Set((Array.isArray(equipo.macs) ? equipo.macs : []).map(norm).filter(Boolean));
  return disco || so || (lic.macs ?? []).some((m) => macs.has(norm(m)));
}

const diaLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** El .lic debe estar firmado, ser de ese .req y de ese equipo, y no estar vencido. { datos } o { codigo, error }. */
export function comprobarLicencia(buf, reqBuf, { claves, ahora = new Date() }) {
  const r = verificar(buf, claves);
  if (r.error) return r;
  const req = leerReq(reqBuf);
  if (req.error) return { error: 'El archivo .req guardado no es válido. Adjúntelo de nuevo.' };
  if (r.datos.requestId !== req.datos.id) return fallo('OTHER_REQUEST');
  if (!sameMachine(r.datos.fingerprint, req.datos.fingerprint)) return fallo('OTHER_MACHINE');
  if (r.datos.expiresOn !== null && r.datos.expiresOn < diaLocal(ahora)) return fallo('EXPIRED'); // último día inclusive
  return r;
}

/** Estado que muestran la lista y el detalle. Las demos no tienen. */
export function estadoLicencia(r) {
  if (r.tipo === 'demo') return '';
  if (r.tieneLic) return r.emision?.enviada ? 'Licencia enviada' : 'Licencia cargada';
  if (r.tieneReq) return '.req recibido';
  const pedido = r.emision?.pedido || r.emision?.envios?.['pedir-req']?.estado === 'pendiente';
  return pedido ? 'Esperando el .req (ya se pidió)' : 'Falta el .req';
}

// ---------- Enlace personal ----------
export const MAX_ENLACES = 5;
const VIGENCIA_MS = 30 * 24 * 60 * 60_000;
const huella = (token) => crypto.createHash('sha256').update(token).digest();

/** Token nuevo y la lista a guardar: en disco queda solo su huella. */
export function nuevoEnlace(enlaces = [], ahora = Date.now()) {
  const token = crypto.randomBytes(32).toString('base64url');
  const nuevo = { huella: huella(token).toString('hex'), vence: new Date(ahora + VIGENCIA_MS).toISOString() };
  return { token, enlaces: [...enlaces, nuevo].slice(-MAX_ENLACES) };
}

export function enlaceValido(r, token, ahora = Date.now()) {
  if (r.tipo === 'demo') return false;
  const h = huella(token);
  return (r.emision?.enlaces ?? []).some((e) => {
    const g = Buffer.from(String(e.huella), 'hex');
    return g.length === h.length && crypto.timingSafeEqual(g, h) && Date.parse(e.vence) > ahora;
  });
}
