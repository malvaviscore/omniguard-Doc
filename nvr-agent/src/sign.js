import crypto from 'node:crypto';

// Protocolo de firma entre el servidor central de OmniGuard y el agente NVR (el mismo código vive en
// server/src/services/nvrClient.js; hay un test cruzado que verifica que ambos coincidan).
//
//   X-OG-Timestamp: milisegundos Unix
//   X-OG-Signature: HMAC-SHA256 hex con la clave del nodo sobre  METODO \n ruta+query \n timestamp \n sha256(cuerpo) hex
//
// Un pedido con más de 60 s de diferencia de hora se rechaza. Los tickets de video (lectura / reproducción) se firman con la
// misma clave, así el NVR valida a los puestos sin consultar al central.

export const SKEW_MS = 60_000;
export const HEADER_TS = 'x-og-timestamp';
export const HEADER_SIG = 'x-og-signature';

/** Normaliza la clave de emparejamiento (ignora guiones y espacios; mayúsculas). */
export const normalizeKey = (k) => String(k ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();

const sha256hex = (b) => crypto.createHash('sha256').update(b ?? '').digest('hex');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O/1/I para poder dictarla
/** Clave nueva: 32 caracteres (160 bits). */
export function generateKey() {
  let k = '';
  for (let i = 0; i < 32; i++) k += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return k;
}
/** ABCD-EFGH-... para mostrarla. */
export const formatKey = (k) => normalizeKey(k).replace(/(.{4})(?=.)/g, '$1-');

export function signRequest(key, method, pathWithQuery, body = '', ts = Date.now()) {
  const sig = crypto
    .createHmac('sha256', normalizeKey(key))
    .update([String(method).toUpperCase(), pathWithQuery, String(ts), sha256hex(body)].join('\n'))
    .digest('hex');
  return { 'X-OG-Timestamp': String(ts), 'X-OG-Signature': sig };
}

/**
 * Verifica la firma de un pedido. `headers` en minúsculas (como node:http). Devuelve { ok } o { ok: false, reason }.
 * `reason`: 'missing' | 'stale' | 'bad-signature'.
 */
export function verifyRequest(key, { method, url, headers, body = '' }, now = Date.now()) {
  const ts = String(headers?.[HEADER_TS] ?? '');
  const sig = String(headers?.[HEADER_SIG] ?? '');
  if (!/^\d{10,16}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) return { ok: false, reason: 'missing' };
  if (Math.abs(now - Number(ts)) > SKEW_MS) return { ok: false, reason: 'stale' };
  const expected = signRequest(key, method, url, body, ts)['X-OG-Signature'];
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? { ok: true } : { ok: false, reason: 'bad-signature' };
}

/** Ticket firmado: base64url(JSON {u, p, a, e}) + "." + HMAC. `a` = 'read' | 'playback'. */
export function makeTicket(key, { userId = 0, path, action = 'read', ttl = 120 }, nowSec = Math.floor(Date.now() / 1000)) {
  const payload = Buffer.from(JSON.stringify({ u: userId, p: path, a: action, e: nowSec + ttl })).toString('base64url');
  const sig = crypto.createHmac('sha256', normalizeKey(key)).update(`og-ticket\n${payload}`).digest('base64url');
  return `${payload}.${sig}`;
}

/** Devuelve { userId, path, action } si firma y vigencia son válidas; si no, null. */
export function parseTicket(key, ticket, nowSec = Math.floor(Date.now() / 1000)) {
  if (typeof ticket !== 'string' || ticket.length > 600) return null;
  const [payload, sig, ...rest] = ticket.split('.');
  if (!payload || !sig || rest.length) return null;
  const expected = crypto.createHmac('sha256', normalizeKey(key)).update(`og-ticket\n${payload}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof d.p !== 'string' || (d.a !== 'read' && d.a !== 'playback') || !(d.e > nowSec)) return null;
    return { userId: d.u, path: d.p, action: d.a };
  } catch {
    return null;
  }
}
