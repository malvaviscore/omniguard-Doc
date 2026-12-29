// Auditoría: filtros de la pantalla -> query de GET /api/audit (lista y exportación CSV usan los mismos).

export const EMPTY_FILTERS = { from: '', to: '', userId: '', action: '', q: '' };

/** URL de la API: los filtros vacíos no se envían. `extra` = paginado o formato. */
export function auditUrl(filters, extra = {}) {
  const p = new URLSearchParams(extra);
  for (const k of Object.keys(EMPTY_FILTERS)) {
    const v = String(filters[k] ?? '').trim();
    if (v) p.set(k, v);
  }
  const s = p.toString();
  return s ? `/api/audit?${s}` : '/api/audit';
}

/**
 * Sin permiso de Informes no hay listas de usuarios ni de acciones: se arman con lo que ya apareció en la tabla.
 * `seen` = { users: {id: nombre}, actions: {acción: texto} }
 */
export function collectOptions(seen, items) {
  const users = { ...seen.users };
  const actions = { ...seen.actions };
  for (const a of items) {
    if (a.userId != null) users[a.userId] = a.username ?? `#${a.userId}`;
    if (a.action) actions[a.action] = a.actionText ?? a.action;
  }
  return { users, actions };
}

export const toOptions = (map) =>
  Object.entries(map)
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'es'));
