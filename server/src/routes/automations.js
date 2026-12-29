import { Router } from 'express';
import { db, audit, now } from '../db.js';
import { requirePerm } from '../middleware.js';
import { emitConfig } from '../realtime.js';
import { getAutomation, listAutomations, validateAutomation, automationCatalog, listRuns } from '../services/automations.js';

const router = Router();

const notify = (req, id, action) =>
  emitConfig({ module: 'automations', entity: 'automation', id, action, by: req.user.username });

const cols = (v) => [v.name, v.enabled ? 1 : 0, v.triggerType, v.triggerConfig ? JSON.stringify(v.triggerConfig) : null, JSON.stringify(v.actions)];

router.get('/', requirePerm('automations', 'read'), (req, res) => res.json(listAutomations()));

// Catálogo de disparadores, condiciones y acciones (con sus parámetros) para el editor.
router.get('/catalog', requirePerm('automations', 'read'), (req, res) => res.json(automationCatalog()));

router.get('/:id', requirePerm('automations', 'read'), (req, res) => {
  const a = getAutomation(req.params.id);
  if (!a) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(a);
});

// Historial de ejecuciones (más recientes primero): [{ id, at, triggerSummary, ok, log }]
router.get('/:id/runs', requirePerm('automations', 'read'), (req, res) => {
  const a = getAutomation(req.params.id);
  if (!a) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(listRuns(a.id, parseInt(req.query.limit) || 50));
});

router.post('/', requirePerm('automations', 'write'), (req, res) => {
  const v = validateAutomation(req.body);
  if (v.error) return res.status(400).json({ error: 'VALIDATION', message: v.error });
  const info = db
    .prepare(`INSERT INTO automations(name, enabled, trigger_type, trigger_config, actions, created_at) VALUES (?,?,?,?,?,?)`)
    .run(...cols(v.value), now());
  audit(req.user.id, 'automation_created', { id: info.lastInsertRowid, name: v.value.name, triggerType: v.value.triggerType });
  notify(req, Number(info.lastInsertRowid), 'created');
  res.status(201).json(getAutomation(info.lastInsertRowid));
});

router.put('/:id', requirePerm('automations', 'write'), (req, res) => {
  const cur = getAutomation(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  const v = validateAutomation({ ...cur, ...req.body });
  if (v.error) return res.status(400).json({ error: 'VALIDATION', message: v.error });
  db.prepare(`UPDATE automations SET name=?, enabled=?, trigger_type=?, trigger_config=?, actions=? WHERE id=?`).run(...cols(v.value), cur.id);
  audit(req.user.id, 'automation_updated', { id: cur.id, name: v.value.name, enabled: v.value.enabled, triggerType: v.value.triggerType });
  notify(req, cur.id, 'updated');
  res.json(getAutomation(cur.id));
});

router.delete('/:id', requirePerm('automations', 'write'), (req, res) => {
  const cur = getAutomation(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  db.prepare('DELETE FROM automations WHERE id = ?').run(cur.id);
  audit(req.user.id, 'automation_deleted', { id: cur.id, name: cur.name });
  notify(req, cur.id, 'deleted');
  res.json({ ok: true });
});

export default router;
