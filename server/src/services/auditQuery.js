// Filtro de texto libre de la auditoría, común a la pantalla (routes/misc.js) y al informe (services/reports/definitions.js).
// Espera la consulta `audit_log a LEFT JOIN users u`.

/** Agrega la condición: el texto aparece en la acción, en el detalle (JSON) o en el nombre de usuario. */
export function addAuditText(q, where, args) {
  const text = String(q ?? '').trim().slice(0, 80);
  if (!text) return;
  const like = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
  where.push(`(a.action LIKE ? ESCAPE '\\' OR a.detail LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\')`);
  args.push(like, like, like);
}
