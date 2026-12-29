// Lector de tarjetas: lee los datos grabados en una tarjeta DESFire usando SOLO la clave de lectura (la del perfil de la
// credencial por UID, la del perfil activo y sus 3 revisiones previas, como la decisión de acceso) y los compara con la
// base de datos. Solo lectura: no escribe nada en la tarjeta. Nunca se devuelven ni registran claves.
import { db } from '../db.js';
import { getActiveRow } from './profiles.js';
import { Deny, candidateProfiles, isRandomUid, readWithProfile, localToday } from './accessDecision.js';
import { formatRun } from './run.js';

export class ReadError extends Error {
  constructor(message, code = 'READ_ERROR') {
    super(message);
    this.code = code;
  }
}

const DENY_TEXT = {
  tarjeta_no_grabada: 'La tarjeta no tiene la aplicación de OmniGuard: no está grabada.',
  clave_invalida: 'La tarjeta tiene la aplicación pero la clave de lectura no coincide (tarjeta de otro sistema o de otro perfil de claves).',
  datos_invalidos: 'Los datos de la tarjeta están dañados o pertenecen a otro sitio.',
  error_lectura: 'Error de lectura de la tarjeta.',
};

const pad6 = (n) => String(n).padStart(6, '0');

/**
 * Espera una tarjeta y lee su archivo de datos. `onPhase('waiting'|'reading')` informa el avance.
 * Devuelve { uid, data }; lanza ReadError con mensaje en español.
 */
export async function readCard({ transport, signal, onPhase }) {
  if (!getActiveRow()) throw new ReadError('No hay un perfil DESFire activo: un Administrador debe configurarlo.', 'NO_PROFILE');
  const aborted = () => {
    if (signal?.aborted) throw new ReadError('Operación cancelada.', 'CANCELLED');
  };
  onPhase?.('waiting');
  let det;
  try {
    det = await transport.detect(30000);
  } catch (e) {
    aborted();
    throw new ReadError(/tiempo|timeout/i.test(String(e?.message)) ? 'No se detectó ninguna tarjeta: acérquela al lector.' : String(e?.message ?? e));
  }
  aborted();
  onPhase?.('reading');
  const random = isRandomUid(det.uid);
  const profiles = candidateProfiles(random ? null : det.uid);
  let fail = null;
  try {
    for (const p of profiles) {
      aborted();
      try {
        return await readWithProfile(transport, p, det.uid, random);
      } catch (e) {
        if (!(e instanceof Deny)) throw e;
        if (e.reason === 'datos_invalidos') throw e; // la aplicación existe y autenticó: no hay otro perfil que probar
        if (!fail || e.reason === 'clave_invalida') fail = e;
      }
    }
    throw fail ?? new Deny('tarjeta_no_grabada');
  } catch (e) {
    if (e instanceof Deny) throw new ReadError(DENY_TEXT[e.reason] ?? DENY_TEXT.error_lectura, e.reason);
    if (e instanceof ReadError) throw e;
    throw new ReadError(`Error de lectura: ${e?.message ?? e}`);
  }
}

/** Datos leídos + coincidencia con la base de datos y lista de discrepancias. */
export function describeRead({ uid, data }) {
  const out = {
    uid,
    layoutVersion: data.version,
    siteCode: data.siteCode,
    credentialNumber: data.credentialNumber,
    credentialCode: pad6(data.credentialNumber),
    issueCounter: data.issueCounter,
    run: data.run ?? null,
    runFormatted: data.run ? formatRun(data.run) : null,
    companyNumber: data.companyNumber ?? null,
    zoneNumbers: data.zones,
    expiry: data.version === 2 ? data.expiryDate : null,
    match: null,
    discrepancies: [],
  };
  const issues = out.discrepancies;
  const add = (code, text) => issues.push({ code, text });
  if (data.version !== 2) add('formato_antiguo', 'La tarjeta usa un formato antiguo (v1): debe regrabarse.');

  const cred = db
    .prepare(
      `SELECT c.*, co.name AS company_name, co.number AS company_number, d.name AS department_name FROM credentials c
       LEFT JOIN companies co ON co.id = c.company_id LEFT JOIN departments d ON d.id = c.department_id WHERE c.credential_number = ?`
    )
    .get(data.credentialNumber);
  if (!cred) {
    add('no_registrada', 'La acreditación no está registrada en el sistema.');
    return out;
  }
  const zones = db
    .prepare(`SELECT z.number, z.name FROM credential_zones cz JOIN zones z ON z.id = cz.zone_id WHERE cz.credential_id = ? ORDER BY z.number`)
    .all(cred.id);
  const cardZones = db.prepare('SELECT number, name FROM zones').all().filter((z) => data.zones.includes(z.number)).sort((a, b) => a.number - b.number);
  out.match = {
    credentialId: cred.id,
    hasPhoto: !!cred.photo_mime,
    photoUpdatedAt: cred.photo_mime ? cred.photo_updated_at : null,
    person: `${cred.first_name} ${cred.last_names}`.trim(),
    run: cred.run ?? null,
    runFormatted: cred.run ? formatRun(cred.run) : null,
    companyName: cred.company_name ?? null,
    companyNumber: cred.company_number ?? null,
    departmentName: cred.department_name ?? null,
    zones,
    cardZones,
    status: cred.status,
    validFrom: cred.valid_from,
    validTo: cred.valid_to,
    cardUid: cred.card_uid,
    issueCounter: cred.issue_counter,
  };

  const today = localToday();
  if (cred.status === 'revoked') add('revocada', 'La acreditación está revocada.');
  else if (cred.status === 'needs_reburn') add('requiere_regrabar', 'La acreditación cambió: la tarjeta debe regrabarse.');
  else if (cred.status === 'pending') add('pendiente', 'La acreditación está pendiente de grabar (esta tarjeta no es la vigente).');
  if ((cred.valid_to && cred.valid_to < today.date) || (out.expiry && out.expiry < today.date)) add('vencida', 'La acreditación está vencida.');
  if (data.version === 2) {
    if (!cred.run || cred.run !== data.run) add('run_distinto', 'El RUN de la tarjeta no coincide con el de la acreditación.');
    if ((cred.company_number ?? 0) !== data.companyNumber) add('empresa_distinta', 'La empresa de la tarjeta no coincide con la de la acreditación.');
    if (JSON.stringify(zones.map((z) => z.number)) !== JSON.stringify(data.zones)) add('zonas_distintas', 'Las zonas de la tarjeta no coinciden con las de la acreditación.');
    if (cred.valid_to !== out.expiry) add('caducidad_distinta', 'La caducidad de la tarjeta no coincide con la vigencia de la acreditación.');
  }
  if (cred.status !== 'revoked' && cred.status !== 'pending') {
    if (!cred.card_uid || cred.card_uid.toUpperCase() !== uid.toUpperCase()) add('tarjeta_distinta', 'El UID de la tarjeta no es el de la tarjeta vigente de esta acreditación.');
    else if (cred.issue_counter !== data.issueCounter) add('tarjeta_desactualizada', 'La tarjeta tiene una emisión anterior a la vigente.');
  }
  return out;
}
