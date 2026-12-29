// Datos de las llamadas compartidos por «Llamadas» y «Llamada rápida» (sin React, probado con node --test).

/** Metadatos con los que se marca a un intercomunicador del directorio. */
export const metaIntercom = (i) => ({ name: i.name, location: i.location, deviceId: i.deviceId, cameraId: i.cameraId, isIntercom: true, door: true });

/** Metadatos con los que se marca a un operador del directorio. */
export const metaUser = (u) => ({ name: u.fullName, userId: u.userId });

/** Aviso cuando no se puede llamar por falta de teléfono (web) o de registro; null si está registrado. */
export function phoneNotice(phone) {
  if (!phone) return 'El teléfono estará disponible en la web con HTTPS (próxima versión).';
  return phone.reg.state === 'registered' ? null : phone.reg.message || 'El teléfono no está registrado.';
}

/** Texto comparable: sin mayúsculas ni tildes. */
export const plain = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * Prepara el directorio de la llamada rápida: excluye al propio usuario, filtra por nombre, extensión y ubicación y
 * ordena los disponibles primero y luego por nombre. Devuelve { users, intercoms } con { key, name, extension, location,
 * registered, online, meta }.
 */
export function prepareDirectory(dir, { query = '', selfId = null } = {}) {
  const q = plain(query).trim();
  const match = (e) => !q || [e.name, e.extension, e.location].some((v) => plain(v).includes(q));
  const order = (a, b) => Number(b.registered) - Number(a.registered) || String(a.name).localeCompare(String(b.name), 'es', { sensitivity: 'base', numeric: true });
  const users = (dir?.users ?? [])
    .filter((u) => u.userId !== selfId)
    .map((u) => ({ key: `u${u.userId}`, name: u.fullName, extension: u.extension, location: '', registered: !!u.registered, online: !!u.online, meta: metaUser(u) }));
  const intercoms = (dir?.intercoms ?? []).map((i) => ({ key: `i${i.deviceId}`, name: i.name, extension: i.extension, location: i.location ?? '', registered: !!i.registered, online: false, meta: metaIntercom(i) }));
  return { users: users.filter(match).sort(order), intercoms: intercoms.filter(match).sort(order) };
}
