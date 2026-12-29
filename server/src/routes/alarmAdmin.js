// Administración de la operación de incidentes: estados, categorías de alarma, catálogo de privilegios y solicitudes de propiedad.
import { Router } from 'express';
import { db, audit } from '../db.js';
import { requireAnyPerm, requirePerm } from '../middleware.js';
import { hasPerm, hasPrivilege } from '../perms.js';
import { emitConfig } from '../realtime.js';
import { PRIVILEGES } from '../constants.js';
import { listStates, getState, saveState, deleteState, pendingRequestsFor, respondRequest } from '../services/alarmOps.js';

const forbidden = (res) => res.status(403).json({ error: 'FORBIDDEN', message: 'No tiene permiso para esta acción.' });

// ---------------------------------------------------------------------------------------------------------------------
// /api/incident-states
// ---------------------------------------------------------------------------------------------------------------------
export const incidentStatesRouter = Router();
const canManageStates = (req, res, next) => (hasPrivilege(req.user, 'manage_states') || hasPerm(req.user, 'alarms', 'write') ? next() : forbidden(res));
const notifyState = (req, key, action) => emitConfig({ module: 'alarms', entity: 'incident_state', id: key, action, by: req.user.username, rooms: ['alarms', 'incidents'] });
const sendErr = (res, r) => res.status(r.status).json({ error: r.error, message: r.message });

incidentStatesRouter.get('/', requireAnyPerm(['alarms', 'incidents']), (req, res) => res.json(listStates()));

incidentStatesRouter.post('/', canManageStates, (req, res) => {
  const r = saveState(req.body);
  if (r.error) return sendErr(res, r);
  audit(req.user.id, 'incident_state_changed', { op: 'created', key: r.state.key, name: r.state.name });
  notifyState(req, r.state.key, 'created');
  res.status(201).json(r.state);
});

incidentStatesRouter.put('/:key', canManageStates, (req, res) => {
  const cur = getState(req.params.key);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  const r = saveState(req.body, cur);
  if (r.error) return sendErr(res, r);
  audit(req.user.id, 'incident_state_changed', { op: 'updated', key: cur.key, name: r.state.name });
  notifyState(req, cur.key, 'updated');
  res.json(r.state);
});

incidentStatesRouter.delete('/:key', canManageStates, (req, res) => {
  const cur = getState(req.params.key);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  const r = deleteState(cur.key);
  if (r.error) return sendErr(res, r);
  audit(req.user.id, 'incident_state_changed', { op: 'deleted', key: cur.key, name: cur.name });
  notifyState(req, cur.key, 'deleted');
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------------------------------------------------
// /api/alarm-categories (jerárquicas, sin ciclos)
// ---------------------------------------------------------------------------------------------------------------------
export const alarmCategoriesRouter = Router();
const notifyCat = (req, id, action) => emitConfig({ module: 'alarms', entity: 'alarm_category', id, action, by: req.user.username, rooms: ['alarms', 'automations'] });

function listCategories() {
  const rows = db.prepare('SELECT id, name, parent_id AS parentId, ord FROM alarm_categories ORDER BY ord, name COLLATE NOCASE, id').all();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const pathOf = (r) => {
    const names = [];
    for (let cur = r, n = 0; cur && n < 20; cur = byId.get(cur.parentId), n++) names.unshift(cur.name);
    return names.join(' / ');
  };
  const count = db.prepare('SELECT category_id AS c, COUNT(*) AS n FROM alarms WHERE category_id IS NOT NULL GROUP BY category_id').all();
  const alarms = new Map(count.map((r) => [r.c, r.n]));
  return rows.map((r) => ({ ...r, path: pathOf(r), alarms: alarms.get(r.id) ?? 0 }));
}

function validateCategory(body, cur = null) {
  const name = String(body?.name ?? cur?.name ?? '').trim();
  if (!name || name.length > 80) return { error: 'El nombre es requerido (hasta 80 caracteres).' };
  let parentId = body?.parentId === undefined ? (cur?.parentId ?? null) : body.parentId;
  if (parentId === '' || parentId === null) parentId = null;
  else {
    parentId = Number(parentId);
    if (!Number.isInteger(parentId) || !db.prepare('SELECT 1 FROM alarm_categories WHERE id = ?').get(parentId)) return { error: 'La categoría padre no existe.' };
    if (cur) {
      // Sin ciclos: el padre no puede ser la propia categoría ni una descendiente.
      for (let p = parentId, n = 0; p != null && n < 50; n++) {
        if (p === cur.id) return { error: 'La categoría no puede ser hija de sí misma ni de una descendiente.', code: 'CYCLE' };
        p = db.prepare('SELECT parent_id AS p FROM alarm_categories WHERE id = ?').get(p)?.p ?? null;
      }
    }
  }
  const ord = body?.ord === undefined ? (cur?.ord ?? 0) : Number(body.ord);
  if (!Number.isInteger(ord)) return { error: 'Orden inválido.' };
  return { value: { name, parentId, ord } };
}

alarmCategoriesRouter.get('/', requireAnyPerm(['alarms', 'automations']), (req, res) => res.json(listCategories()));

alarmCategoriesRouter.post('/', requirePerm('alarms', 'write'), (req, res) => {
  const v = validateCategory(req.body);
  if (v.error) return res.status(400).json({ error: v.code ?? 'VALIDATION', message: v.error });
  const info = db.prepare('INSERT INTO alarm_categories(name, parent_id, ord) VALUES (?,?,?)').run(v.value.name, v.value.parentId, v.value.ord);
  audit(req.user.id, 'alarm_category_changed', { op: 'created', id: Number(info.lastInsertRowid), name: v.value.name });
  notifyCat(req, Number(info.lastInsertRowid), 'created');
  res.status(201).json(listCategories().find((c) => c.id === Number(info.lastInsertRowid)));
});

alarmCategoriesRouter.put('/:id', requirePerm('alarms', 'write'), (req, res) => {
  const cur = db.prepare('SELECT id, name, parent_id AS parentId, ord FROM alarm_categories WHERE id = ?').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  const v = validateCategory(req.body, cur);
  if (v.error) return res.status(400).json({ error: v.code ?? 'VALIDATION', message: v.error });
  db.prepare('UPDATE alarm_categories SET name = ?, parent_id = ?, ord = ? WHERE id = ?').run(v.value.name, v.value.parentId, v.value.ord, cur.id);
  audit(req.user.id, 'alarm_category_changed', { op: 'updated', id: cur.id, name: v.value.name });
  notifyCat(req, cur.id, 'updated');
  res.json(listCategories().find((c) => c.id === cur.id));
});

// Al eliminar, las subcategorías suben un nivel y las alarmas de la categoría quedan sin categoría.
alarmCategoriesRouter.delete('/:id', requirePerm('alarms', 'write'), (req, res) => {
  const cur = db.prepare('SELECT id, name, parent_id AS parentId FROM alarm_categories WHERE id = ?').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  db.transaction(() => {
    db.prepare('UPDATE alarm_categories SET parent_id = ? WHERE parent_id = ?').run(cur.parentId, cur.id);
    db.prepare('UPDATE alarms SET category_id = NULL WHERE category_id = ?').run(cur.id);
    db.prepare('DELETE FROM alarm_categories WHERE id = ?').run(cur.id);
  })();
  audit(req.user.id, 'alarm_category_changed', { op: 'deleted', id: cur.id, name: cur.name });
  notifyCat(req, cur.id, 'deleted');
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------------------------------------------------
// /api/privileges (catálogo)
// ---------------------------------------------------------------------------------------------------------------------
export const privilegesRouter = Router();
privilegesRouter.get('/', (req, res) =>
  res.json(PRIVILEGES.map((p) => ({ key: p.key, name: p.name, description: p.description, defaultRoles: p.roles })))
);

// ---------------------------------------------------------------------------------------------------------------------
// /api/ownership-requests
// ---------------------------------------------------------------------------------------------------------------------
export const ownershipRequestsRouter = Router();

// Solicitudes pendientes que debe responder el usuario actual (para recuperarlas tras recargar la pantalla).
ownershipRequestsRouter.get('/pending', (req, res) => res.json(pendingRequestsFor(req.user.id)));

// Responde la solicitud: { accept: boolean }. Resultado también por socket 'ownership:result'.
ownershipRequestsRouter.post('/:id', (req, res) => {
  if (typeof req.body?.accept !== 'boolean') return res.status(400).json({ error: 'VALIDATION', message: 'Indique accept (true o false).' });
  const r = respondRequest(Number(req.params.id), req.user, req.body.accept);
  if (r.error) return res.status(r.status).json({ error: r.error, message: r.message });
  res.json(r.result);
});
