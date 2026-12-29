// Aprovisionamiento de endpoints PJSIP en Asterisk vía ARI (configuración dinámica, sorcery en memoria):
//  - un endpoint UDP por intercomunicador (id = extensión),
//  - un endpoint WebRTC (WSS) por usuario activo (id = su extensión auto-asignada, desde 2001).
// Asterisk pierde estos objetos al reiniciar: se vuelven a empujar cada vez que conecta el websocket ARI.
// La lista de ids creados por OmniGuard se guarda en meta 'telephony_pushed'; solo esos se borran (nunca objetos ajenos).
import { db } from '../../db.js';
import { encryptSecret, decryptSecret } from '../../secrets.js';
import { listIntercoms, secretOf, extensionTaken, randomSipSecret } from './intercomConfig.js';

export const PUSHED_KEY = 'telephony_pushed';
export const FIRST_USER_EXTENSION = 2001;
const CLASS = 'res_pjsip';

const toFields = (obj) => ({ fields: Object.entries(obj).map(([attribute, value]) => ({ attribute, value: String(value) })) });
const objectPath = (type, id) => `/asterisk/config/dynamic/${CLASS}/${type}/${encodeURIComponent(id)}`;

/** Objetos PJSIP (auth, aor, endpoint) de un intercomunicador (UDP). */
export function intercomObjects(ext, secret) {
  return {
    auth: { auth_type: 'userpass', username: ext, password: secret },
    aor: { max_contacts: 1, remove_existing: 'yes', qualify_frequency: 30 },
    endpoint: {
      transport: 'transport-udp', context: 'omniguard', disallow: 'all', allow: 'ulaw,alaw', auth: ext, aors: ext, direct_media: 'no',
      dtmf_mode: 'rfc4733', rtp_symmetric: 'yes', force_rport: 'yes', rewrite_contact: 'yes',
      // Neutralizan restos WebRTC: si la extensión estuvo antes asignada a un usuario, el objeto sorcery conserva esos
      // atributos (el PUT no los resetea) y Asterisk ofrecería SDP UDP/TLS/RTP/SAVPF con DTLS/ICE (488 en el intercom).
      webrtc: 'no', use_avpf: 'no', media_encryption: 'no', ice_support: 'no', rtcp_mux: 'no', bundle: 'no',
      media_use_received_transport: 'no', dtls_auto_generate_cert: 'no',
    },
  };
}

/** Objetos PJSIP de un usuario operador (softphone WebRTC por WSS). */
export function userObjects(ext, secret) {
  return {
    auth: { auth_type: 'userpass', username: ext, password: secret },
    aor: { max_contacts: 5, remove_existing: 'yes' },
    endpoint: {
      transport: 'transport-wss', context: 'omniguard', disallow: 'all', allow: 'ulaw,alaw', auth: ext, aors: ext, direct_media: 'no',
      webrtc: 'yes', dtls_auto_generate_cert: 'yes', use_avpf: 'yes', media_encryption: 'dtls', ice_support: 'yes',
      rtp_symmetric: 'yes', force_rport: 'yes', rewrite_contact: 'yes', dtmf_mode: 'rfc4733',
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Extensiones y secretos de los usuarios
// ---------------------------------------------------------------------------------------------------------------------
function nextUserExtension() {
  for (let n = FIRST_USER_EXTENSION; n < FIRST_USER_EXTENSION + 100000; n++) if (!extensionTaken(String(n))) return String(n);
  throw new Error('No quedan extensiones libres.');
}

/** Garantiza extensión y secreto SIP del usuario (los crea la primera vez). Devuelve { extension, secret } o null si no existe/inactivo. */
export function ensureUserSip(userId) {
  const u = db.prepare('SELECT id, active, sip_extension, sip_secret FROM users WHERE id = ?').get(userId);
  if (!u || !u.active) return null;
  let ext = u.sip_extension;
  let enc = u.sip_secret;
  if (!ext || !enc) {
    db.transaction(() => {
      if (!ext) ext = nextUserExtension();
      if (!enc) enc = encryptSecret(randomSipSecret());
      db.prepare('UPDATE users SET sip_extension = ?, sip_secret = ? WHERE id = ?').run(ext, enc, userId);
    })();
  }
  try {
    return { extension: ext, secret: decryptSecret(enc) };
  } catch {
    // La clave del servidor cambió (SESSION_SECRET/.secret): el secreto guardado ya no se puede leer.
    // Para usuarios se regenera sin más (la app pide credenciales nuevas en cada inicio de sesión).
    const secret = randomSipSecret();
    db.prepare('UPDATE users SET sip_secret = ? WHERE id = ?').run(encryptSecret(secret), userId);
    return { extension: ext, secret };
  }
}

export const userExtension = (userId) => db.prepare('SELECT sip_extension AS e FROM users WHERE id = ?').get(userId)?.e ?? null;
export const userByExtension = (ext) => db.prepare('SELECT id, username, active FROM users WHERE sip_extension = ?').get(String(ext)) ?? null;

// ---------------------------------------------------------------------------------------------------------------------
// Empuje hacia Asterisk
// ---------------------------------------------------------------------------------------------------------------------
/** Objetos que deben existir en Asterisk: [{ id, kind: 'intercom'|'user', objects, deviceId?, userId? }]. */
export function desiredEndpoints({ withUsers = true } = {}) {
  const out = [];
  for (const d of listIntercoms()) {
    const secret = secretOf(d.config);
    if (!d.config.extension || !secret) continue;
    out.push({ id: d.config.extension, kind: 'intercom', deviceId: d.id, objects: intercomObjects(d.config.extension, secret) });
  }
  if (withUsers) {
    for (const u of db.prepare('SELECT id FROM users WHERE active = 1 ORDER BY id').all()) {
      const sip = ensureUserSip(u.id);
      if (sip) out.push({ id: sip.extension, kind: 'user', userId: u.id, objects: userObjects(sip.extension, sip.secret) });
    }
  }
  return out;
}

async function putAll(ari, id, objects) {
  for (const type of ['auth', 'aor', 'endpoint']) await ari.request('PUT', objectPath(type, id), { body: toFields(objects[type]) });
}

/** Borra los 3 objetos (ignora los que no existan). */
export async function deleteEndpoint(ari, id) {
  for (const type of ['endpoint', 'aor', 'auth']) {
    try {
      await ari.request('DELETE', objectPath(type, id));
    } catch (e) {
      if (e.status !== 404 && e.status !== 400) throw e;
    }
  }
}

export const getPushed = () => {
  try {
    const v = JSON.parse(db.prepare('SELECT value FROM meta WHERE key = ?').get(PUSHED_KEY)?.value ?? '[]');
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
};
const setPushed = (list) => db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(PUSHED_KEY, JSON.stringify([...new Set(list)]));

/**
 * Empuja todos los endpoints deseados y borra los propios que ya no correspondan.
 * Un fallo por objeto se registra (sin secretos) y no detiene el resto. Devuelve { pushed, removed, errors }.
 */
export async function pushAll(ari) {
  const desired = desiredEndpoints();
  const ids = new Set(desired.map((d) => d.id));
  const errors = [];
  const ok = [];
  for (const d of desired) {
    try {
      await putAll(ari, d.id, d.objects);
      ok.push(d.id);
    } catch (e) {
      errors.push(`${d.id}: ${e.message}`);
    }
  }
  const stale = getPushed().filter((id) => !ids.has(id));
  const removed = [];
  for (const id of stale) {
    try {
      await deleteEndpoint(ari, id);
      removed.push(id);
    } catch (e) {
      errors.push(`${id}: ${e.message}`);
    }
  }
  // Se conservan como "propios" los que se empujaron y los obsoletos que no se pudieron borrar.
  setPushed([...ok, ...stale.filter((id) => !removed.includes(id))]);
  if (errors.length) console.error(`[telefonía] aprovisionamiento con errores: ${errors.slice(0, 5).join(' | ')}`);
  return { pushed: ok, removed, errors };
}

/** Empuja un solo endpoint (alta o cambio de un intercomunicador / usuario) y lo registra como propio. */
export async function pushOne(ari, d) {
  await putAll(ari, d.id, d.objects);
  setPushed([...getPushed(), d.id]);
}

/** Borra un endpoint propio y lo quita de la lista. */
export async function removeOne(ari, id) {
  await deleteEndpoint(ari, id);
  setPushed(getPushed().filter((x) => x !== String(id)));
}

/** Registra que `id` dejó de ser nuestro sin tocar Asterisk (si no hay conexión: se limpiará al reconectar). */
export const forgetPushed = (id) => setPushed(getPushed().filter((x) => x !== String(id)));
