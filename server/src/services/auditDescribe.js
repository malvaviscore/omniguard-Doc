// Descripción legible de filas de audit_log (usa la base de datos para completar nombres que el detalle no trae).
import { db } from '../db.js';
import { describeAudit } from '../auditText.js';

const pad6 = (n) => String(n).padStart(6, '0');

export const auditCtx = {
  alarmName: (id) => (id == null ? null : db.prepare('SELECT name FROM alarms WHERE id = ?').get(id)?.name ?? null),
  credentialLabel: (id) => {
    const c = id == null ? null : db.prepare('SELECT credential_number AS n, first_name AS f, last_names AS l FROM credentials WHERE id = ?').get(id);
    return c ? `N° ${pad6(c.n)} (${`${c.f} ${c.l}`.trim()})` : null;
  },
};

/** { actionText, detailText } de una fila { action, detail }. */
export const describeRow = (row) => describeAudit(row, auditCtx);
