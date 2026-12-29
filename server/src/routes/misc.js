import { Router } from 'express';
import { db, audit } from '../db.js';
import { requirePerm, requireAdminRole, ADMIN } from '../middleware.js';
import { rolePermissions, rolePrivileges, canAssignRole } from '../perms.js';
import { MODULES, LEVELS, PRIVILEGE_KEYS } from '../constants.js';
import { refreshSocketRooms, emitConfig } from '../realtime.js';
import { isModuleEnabled } from '../services/modules.js';
import { describeRow } from '../services/auditDescribe.js';
import { addAuditText } from '../services/auditQuery.js';
import { toCsv, fmtChile, parseBound, chileToday } from '../services/reports/format.js';

export const rolesRouter = Router();

rolesRouter.get('/', requirePerm('users', 'write'), (req, res) => {
  const roles = db.prepare('SELECT id, name FROM roles ORDER BY id').all();
  res.json(
    roles.map((r) => ({
      ...r,
      locked: r.name === ADMIN, // el Administrador siempre es total y no es editable
      assignable: canAssignRole(req.user, r), // ¿puede quien consulta asignarlo a un usuario?
      permissions: r.name === ADMIN ? Object.fromEntries(MODULES.map((m) => [m, 'write'])) : rolePermissions(r.id),
      privileges: privilegesOf(r),
    }))
  );
});

// Privilegios granulares de un rol (operación de incidentes). El Administrador siempre los tiene todos.
const privilegesOf = (role) => (role.name === ADMIN ? [...PRIVILEGE_KEYS] : rolePrivileges(role.id));

rolesRouter.get('/:id/privileges', requirePerm('users', 'write'), (req, res) => {
  const role = db.prepare('SELECT id, name FROM roles WHERE id = ?').get(req.params.id);
  if (!role) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json({ id: role.id, name: role.name, locked: role.name === ADMIN, privileges: privilegesOf(role) });
});

rolesRouter.put('/:id/privileges', requirePerm('users', 'write'), requireAdminRole, (req, res) => {
  const role = db.prepare('SELECT id, name FROM roles WHERE id = ?').get(req.params.id);
  if (!role) return res.status(404).json({ error: 'NOT_FOUND' });
  if (role.name === ADMIN)
    return res.status(409).json({ error: 'LOCKED', message: 'Los privilegios del rol Administrador no se pueden editar.' });
  const list = req.body?.privileges;
  if (!Array.isArray(list)) return res.status(400).json({ error: 'VALIDATION', message: 'Se requiere privileges (lista de claves).' });
  for (const k of list) if (!PRIVILEGE_KEYS.includes(k)) return res.status(400).json({ error: 'VALIDATION', message: `Privilegio inválido: ${k}` });
  const before = rolePrivileges(role.id);
  db.transaction(() => {
    // Los privilegios de módulos desactivados no se tocan: al reactivarlos vuelven como estaban.
    for (const k of PRIVILEGE_KEYS.filter(isModuleEnabled)) db.prepare('DELETE FROM role_privileges WHERE role_id = ? AND key = ?').run(role.id, k);
    for (const k of new Set(list.filter(isModuleEnabled))) db.prepare('INSERT INTO role_privileges(role_id, key) VALUES (?,?)').run(role.id, k);
  })();
  const after = rolePrivileges(role.id);
  audit(req.user.id, 'role_privileges_updated', { role: role.name, before, after });
  emitConfig({ module: 'users', entity: 'role', id: role.id, action: 'updated', by: req.user.username });
  res.json({ id: role.id, name: role.name, locked: false, privileges: after });
});

rolesRouter.get('/modules', requirePerm('users', 'write'), (req, res) => res.json({ modules: MODULES, levels: LEVELS }));

rolesRouter.put('/:id/permissions', requirePerm('users', 'write'), requireAdminRole, (req, res) => {
  const role = db.prepare('SELECT id, name FROM roles WHERE id = ?').get(req.params.id);
  if (!role) return res.status(404).json({ error: 'NOT_FOUND' });
  if (role.name === ADMIN)
    return res.status(409).json({ error: 'LOCKED', message: 'Los permisos del rol Administrador no se pueden editar.' });
  const perms = req.body?.permissions;
  if (!perms || typeof perms !== 'object' || Array.isArray(perms))
    return res.status(400).json({ error: 'VALIDATION', message: 'Se requiere permissions {módulo: nivel}.' });
  for (const [m, l] of Object.entries(perms)) {
    if (!MODULES.includes(m)) return res.status(400).json({ error: 'VALIDATION', message: `Módulo inválido: ${m}` });
    if (!LEVELS.includes(l)) return res.status(400).json({ error: 'VALIDATION', message: `Nivel inválido para ${m}: ${l}` });
  }
  const before = rolePermissions(role.id);
  const up = db.prepare(
    `INSERT INTO role_permissions(role_id, module, level) VALUES (?,?,?)
     ON CONFLICT(role_id, module) DO UPDATE SET level = excluded.level`
  );
  db.transaction(() => {
    for (const [m, l] of Object.entries(perms)) if (isModuleEnabled(m)) up.run(role.id, m, l);
  })();
  const after = rolePermissions(role.id);
  audit(req.user.id, 'role_permissions_updated', { role: role.name, before, after });
  refreshSocketRooms();
  emitConfig({ module: 'users', entity: 'role', id: role.id, action: 'updated', by: req.user.username });
  res.json({ id: role.id, name: role.name, locked: false, permissions: after });
});

export const auditRouter = Router();

const CSV_MAX_ROWS = 50000;
const CSV_COLUMNS = [
  { key: 'ts', label: 'Fecha' },
  { key: 'user', label: 'Usuario' },
  { key: 'action', label: 'Acción' },
  { key: 'detail', label: 'Detalle' },
];
const AUDIT_FROM = 'FROM audit_log a LEFT JOIN users u ON u.id = a.user_id';

/** Filtros from, to (aaaa-mm-dd, hora de Chile), userId, action y q. Devuelve { where, args } o { error }. */
function auditFilters(query) {
  const where = [];
  const args = [];
  const text = (k) => String(query[k] ?? '').trim();
  const bounds = {};
  for (const [k, col, op, end, label] of [['from', 'a.ts', '>=', false, 'desde'], ['to', 'a.ts', '<=', true, 'hasta']]) {
    if (!text(k)) continue;
    bounds[k] = parseBound(text(k), end);
    if (!bounds[k]) return { error: `La fecha «${label}» no es válida (use aaaa-mm-dd).` };
    where.push(`${col} ${op} ?`);
    args.push(bounds[k]);
  }
  if (bounds.from && bounds.to && bounds.from > bounds.to) return { error: 'La fecha «desde» es posterior a «hasta».' };
  if (text('userId')) {
    const userId = Number(text('userId'));
    if (!Number.isInteger(userId) || userId < 0) return { error: 'Usuario inválido.' };
    where.push('a.user_id = ?');
    args.push(userId);
  }
  if (text('action')) {
    where.push('a.action = ?');
    args.push(text('action').slice(0, 80));
  }
  addAuditText(query.q, where, args);
  return { where: where.length ? `WHERE ${where.join(' AND ')}` : '', args };
}

const auditRows = (where, args, limit, offset = 0) =>
  db
    .prepare(`SELECT a.id, a.user_id AS userId, u.username, a.action, a.detail, a.ts ${AUDIT_FROM} ${where} ORDER BY a.id DESC LIMIT ? OFFSET ?`)
    .all(...args, limit, offset);

auditRouter.get('/', requirePerm('audit', 'read'), (req, res) => {
  const f = auditFilters(req.query);
  if (f.error) return res.status(400).json({ error: 'VALIDATION', message: f.error });
  if (req.query.format === 'csv') {
    const rows = auditRows(f.where, f.args, CSV_MAX_ROWS).map((r) => {
      const t = describeRow(r);
      return { ts: fmtChile(r.ts), user: r.username ?? (r.userId ? `#${r.userId}` : 'Sistema'), action: t.actionText, detail: t.detailText };
    });
    res.set({ 'Cache-Control': 'no-store', 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="auditoria-${chileToday()}.csv"` });
    return res.send(toCsv(CSV_COLUMNS, rows));
  }
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const pageSize = Math.min(200, Math.max(1, parseInt(req.query.pageSize) || 25));
  const total = db.prepare(`SELECT COUNT(*) AS n ${AUDIT_FROM} ${f.where}`).get(...f.args).n;
  const items = auditRows(f.where, f.args, pageSize, (page - 1) * pageSize);
  // Cada fila incluye actionText/detailText ya redactados (la pantalla no muestra el JSON del detalle).
  res.json({ items: items.map((a) => ({ ...a, ...describeRow(a) })), total, page, pageSize });
});
