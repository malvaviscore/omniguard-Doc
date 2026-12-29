// Decisión de acceso en línea con tarjeta DESFire. El dispositivo publica {"card":{"uid":"<hex>"},"reader":1} en
// omnicontrol/devices/{id}/events; el servidor abre una sesión de retransmisión NFC sobre ese mismo dispositivo,
// lee la credencial con la CLAVE DE LECTURA del perfil (las claves nunca salen del servidor), decide con la base
// de datos como fuente de verdad y, si autoriza, ordena un pulso de la cerradura. Nunca se registran claves ni APDU.
import crypto from 'node:crypto';
import { db, now } from '../db.js';
import { emitTo } from '../realtime.js';
import { emitSafe } from '../bus.js';
import { sendOutput } from '../outputs.js';
import { DesfireCard, DesfireError } from './desfire/card.js';
import { appKey } from './desfire/encoder.js';
import { zeros } from './desfire/crypto.js';
import { decodeCardData, LAYOUT_SIZE } from './desfire/layout.js';
import { toEngineProfile } from './desfire/profile.js';
import { fullFromRow, getActiveRow, getRevisionFull } from './profiles.js';
import { DeviceTransport, encoderLocks } from './nfcRelay.js';
import { lockOutputOf, getDoorMode } from './door.js';
import { isModuleEnabled } from './modules.js';

export const OVERALL_TIMEOUT_MS = 5000;
export const CARD_REASONS = [
  'acceso_autorizado', 'tarjeta_desconocida', 'tarjeta_no_grabada', 'clave_invalida', 'datos_invalidos', 'revocada', 'vencida',
  'aun_no_vigente', 'fuera_de_zona', 'requiere_regrabar', 'tarjeta_desactualizada', 'run_no_coincide', 'empresa_no_coincide',
  'lector_ocupado', 'error_lectura', 'puerta_bloqueada',
];

/** Denegación con motivo (se lanza durante la lectura/decisión). */
export class Deny extends Error {
  constructor(reason, extra = {}) {
    super(reason);
    this.reason = reason;
    Object.assign(this, extra);
  }
}

/** Errores de la tarjeta (DesfireError) -> denegación; los demás (transporte, tiempo) se propagan como error_lectura. */
function mapCard(e, reason) {
  if (e instanceof DesfireError) return new Deny(reason);
  return e;
}

export const isRandomUid = (uid) => /^08[0-9A-F]{6}$/.test(uid);

/** Perfiles a probar: el registrado en la credencial (si se la ubica por UID), el activo y sus revisiones previas. */
export function candidateProfiles(uid) {
  const active = getActiveRow();
  if (!active) return [];
  const out = [];
  const add = (full) => {
    try {
      out.push(toEngineProfile(full));
    } catch {
      /* instantánea inválida: se omite */
    }
  };
  if (uid) {
    const c = db.prepare('SELECT profile_id, profile_rev FROM credentials WHERE card_uid = ? ORDER BY id DESC LIMIT 1').get(uid);
    if (c?.profile_id && c.profile_rev && !(c.profile_id === active.id && c.profile_rev === active.revision)) {
      const snap = getRevisionFull(c.profile_id, c.profile_rev);
      if (snap) add(snap);
    }
  }
  add(fullFromRow(active));
  const prev = db
    .prepare('SELECT revision FROM desfire_profile_revisions WHERE profile_id = ? AND revision < ? ORDER BY revision DESC LIMIT 3')
    .all(active.id, active.revision);
  for (const r of prev) {
    const snap = getRevisionFull(active.id, r.revision);
    if (snap) add(snap);
  }
  return out;
}

/** Lee y valida los datos de la credencial con un perfil. Devuelve { data, uid } o lanza Deny / Error de transporte. */
export async function readWithProfile(transport, profile, detectedUid, random) {
  const card = new DesfireCard((a) => transport.transmit(a));
  let uid = detectedUid;
  try {
    await card.selectApp(profile.aidWire);
  } catch (e) {
    throw mapCard(e, 'tarjeta_no_grabada');
  }
  // UID aleatorio + diversificación: el UID real solo se obtiene autenticado en el PICC.
  if (random && profile.diversify) {
    try {
      await card.selectApp(zeros(3));
      const tgt = profile.changePiccKey ? profile.piccNew : profile.piccCurrent;
      await card.authenticate(0, tgt.type, tgt.key);
      uid = await card.getCardUid();
      await card.selectApp(profile.aidWire);
    } catch (e) {
      throw mapCard(e, 'clave_invalida');
    }
  }
  const f = profile.file;
  try {
    const k = appKey(profile, f.access.read, Buffer.from(uid, 'hex'));
    await card.authenticate(f.access.read, 'AES', k.key);
  } catch (e) {
    throw mapCard(e, 'clave_invalida');
  }
  let data;
  try {
    if (random && !profile.diversify) uid = await card.getCardUid();
    const buf = await card.readData(f.no, 0, LAYOUT_SIZE, f.comm);
    data = decodeCardData(buf);
  } catch (e) {
    throw e instanceof DesfireError || /CRC|Versi|incompletos/i.test(String(e?.message)) ? new Deny('datos_invalidos') : e;
  }
  if (data.siteCode !== profile.siteCode) throw new Deny('datos_invalidos');
  return { data, uid };
}

const personOf = (c) => `${c.first_name} ${c.last_names}`.trim();

/** Reglas de negocio. `data` viene de la tarjeta; la base de datos es la autoridad. */
/** Fecha local del servidor: { date:'AAAA-MM-DD', ymd:AAAAMMDD }. La caducidad vale hasta el fin de ese día. */
export function localToday(d = new Date()) {
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const day = d.getDate();
  return { date: `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`, ymd: y * 10000 + m * 100 + day };
}

export function evaluate(deviceId, { data, uid }) {
  const cred = db
    .prepare(`SELECT c.*, co.number AS company_number FROM credentials c LEFT JOIN companies co ON co.id = c.company_id WHERE c.credential_number = ?`)
    .get(data.credentialNumber);
  const base = { uid, credentialNumber: data.credentialNumber };
  if (!cred) return { ...base, granted: false, reason: 'tarjeta_desconocida' };
  const r = (reason) => ({ ...base, cred, granted: reason === 'acceso_autorizado', reason });
  if (data.version !== 2) return r('tarjeta_desactualizada'); // formato antiguo: hay que regrabar
  if (cred.status === 'revoked') return r('revocada');
  if (cred.status === 'pending') return r('tarjeta_desconocida');
  if (!cred.card_uid || cred.card_uid.toUpperCase() !== uid.toUpperCase()) return r('tarjeta_desconocida');
  if (cred.status === 'needs_reburn') return r('requiere_regrabar');
  if (cred.status !== 'active') return r('tarjeta_desconocida');
  if (cred.issue_counter !== data.issueCounter) return r('tarjeta_desactualizada');
  if (!cred.run || cred.run !== data.run) return r('run_no_coincide');
  if ((cred.company_number ?? 0) !== data.companyNumber) return r('empresa_no_coincide');
  const today = localToday();
  if ((cred.valid_to && cred.valid_to < today.date) || (data.expiry && today.ymd > data.expiry)) return r('vencida');
  if (cred.valid_from && cred.valid_from > today.date) return r('aun_no_vigente');
  const zones = db
    .prepare(
      `SELECT z.number FROM credential_zones cz JOIN zones z ON z.id = cz.zone_id JOIN zone_devices zd ON zd.zone_id = z.id
       WHERE cz.credential_id = ? AND zd.device_id = ?`
    )
    .all(cred.id, deviceId);
  if (!zones.some((z) => data.zones.includes(z.number))) return r('fuera_de_zona');
  return r('acceso_autorizado');
}

export { lockOutputOf };

/** Transporte que deja de operar al vencer el plazo global (evita APDU tardíos tras liberar el lector). */
function guarded(raw, state) {
  const check = () => {
    if (state.dead) throw new Error('Tiempo de espera agotado.');
  };
  return {
    detect: async (t) => (check(), raw.detect(t)),
    transmit: async (a) => (check(), raw.transmit(a)),
  };
}

async function runDecision(deviceId, state, raw) {
  const t = guarded(raw, state);
  if (!getActiveRow()) throw new Deny('error_lectura', { detail: 'sin perfil activo' });
  const det = await t.detect(2500);
  const random = isRandomUid(det.uid);
  const profiles = candidateProfiles(random ? null : det.uid);
  let read = null;
  let fail = null;
  for (const p of profiles) {
    try {
      read = await readWithProfile(t, p, det.uid, random);
      break;
    } catch (e) {
      if (!(e instanceof Deny)) throw e;
      if (e.reason === 'datos_invalidos') throw e; // se leyó la aplicación y autenticó: no hay otro perfil que probar
      // "clave inválida" (la aplicación existe pero no autentica) prevalece sobre "no grabada".
      if (!fail || e.reason === 'clave_invalida') fail = e;
    }
  }
  if (!read) throw fail ?? new Deny('tarjeta_no_grabada');
  return evaluate(deviceId, read);
}

/** Registra el evento, lo emite por Socket.IO y devuelve la fila publicada. */
function record(dev, res, eventUid) {
  const ts = now();
  const cred = res.cred ?? null;
  const person = cred ? personOf(cred) : null;
  const cardUid = res.uid ?? eventUid ?? null;
  const id = Number(
    db
      .prepare(
        `INSERT INTO access_card_events(ts, device_id, credential_id, card_uid, credential_number, granted, reason, person) VALUES (?,?,?,?,?,?,?,?)`
      )
      .run(ts, dev.id, cred?.id ?? null, cardUid, res.credentialNumber ?? null, res.granted ? 1 : 0, res.reason, person).lastInsertRowid
  );
  const ev = {
    id, ts, deviceId: dev.id, deviceName: dev.name, credentialId: cred?.id ?? null, cardUid, credentialNumber: res.credentialNumber ?? null,
    granted: !!res.granted, reason: res.reason, person,
    hasPhoto: !!cred?.photo_mime, photoUpdatedAt: cred?.photo_mime ? cred.photo_updated_at : null,
  };
  emitTo(['access', 'monitor', 'credentials'], 'access:card', ev);
  emitSafe('access:card', { ...ev, type: ev.granted ? 'granted' : 'denied' });
  return ev;
}

const normUid = (v) => (typeof v === 'string' && /^([0-9a-fA-F]{2}){2,10}$/.test(v) ? v.toUpperCase() : null);

/** Punto de entrada desde mqtt.js: evento {"card":{"uid":"..."}} de un dispositivo de acceso. */
export async function handleCardEvent(deviceId, data) {
  // Módulo desactivado: no se lee la tarjeta ni se decide; sin orden a la cerradura, el acceso queda denegado.
  if (!isModuleEnabled('access')) return null;
  const dev = db.prepare('SELECT id, name, category FROM devices WHERE id = ?').get(deviceId);
  if (!dev || dev.category !== 'access') return null;
  const eventUid = normUid(data?.card?.uid);
  if (!eventUid) {
    console.log(`[acceso] evento de tarjeta inválido de dispositivo #${deviceId}`);
    return null;
  }
  const lock = `device:${deviceId}`;
  let res;
  const doorMode = getDoorMode(deviceId);
  if (doorMode === 'locked') {
    // Puerta bloqueada manualmente: se deniega sin leer la tarjeta (el lector queda libre).
    res = { granted: false, reason: 'puerta_bloqueada' };
  } else if (encoderLocks.has(lock)) {
    res = { granted: false, reason: 'lector_ocupado' };
  } else {
    encoderLocks.add(lock);
    const raw = new DeviceTransport(deviceId, crypto.randomBytes(8).toString('hex'));
    const state = { dead: false };
    let timer;
    try {
      const work = runDecision(deviceId, state, raw);
      work.catch(() => {});
      res = await Promise.race([
        work,
        new Promise((_, rej) => {
          timer = setTimeout(() => rej(new Deny('error_lectura', { detail: 'tiempo agotado' })), OVERALL_TIMEOUT_MS);
        }),
      ]);
    } catch (e) {
      if (e instanceof Deny) res = { granted: false, reason: e.reason };
      else {
        res = { granted: false, reason: 'error_lectura' };
        console.log(`[acceso] error de lectura en dispositivo #${deviceId}: ${e?.message ?? e}`);
      }
    } finally {
      clearTimeout(timer);
      state.dead = true;
      raw.end().catch(() => {});
      encoderLocks.delete(lock);
    }
  }
  // Puerta liberada: la salida ya está activa; un pulso la apagaría al terminar, así que solo se registra el acceso.
  if (res.granted && doorMode !== 'released') {
    try {
      await sendOutput(deviceId, lockOutputOf(deviceId), 'pulse');
    } catch (e) {
      console.error('[acceso] no se pudo enviar el pulso de la cerradura:', e?.message ?? e);
    }
  }
  try {
    return record(dev, res, eventUid);
  } catch (e) {
    console.error('[acceso] no se pudo registrar el evento de tarjeta:', e?.message ?? e);
    return null;
  }
}
