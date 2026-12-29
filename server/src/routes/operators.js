// Perfiles de operador y disponibilidad (Fase 3A):
//  /api/operator-profiles  GET (cualquier usuario) · POST/PUT/DELETE (assign_profiles)
//  /api/me/operator        GET · PUT { available?, profileIds? } (change_profile; solo perfiles permitidos para el usuario)
//  /api/operators          GET (assign_profiles) · PUT /:userId { available?, profileIds? } (assign_profiles)
import { Router } from 'express';
import { audit } from '../db.js';
import { requirePrivilege } from '../middleware.js';
import { emitConfig } from '../realtime.js';
import {
  listProfiles, getProfile, validateProfile, createProfile, updateProfile, deleteProfile, getOperatorState, setOperator, listOperators, emitOperatorChanged,
} from '../services/operatorProfiles.js';

export const operatorProfilesRouter = Router();
export const meOperatorRouter = Router();
export const operatorsRouter = Router();

const notify = (req, id, action) => emitConfig({ module: 'alarms', entity: 'operator_profile', id, action, by: req.user.username, rooms: ['alarms', 'users'] });
const sendErr = (res, r) => res.status(r.status).json({ error: r.error, message: r.message });
const idOf = (req) => {
  const n = Number(req.params.id);
  return Number.isInteger(n) && n > 0 ? n : null;
};

operatorProfilesRouter.get('/', (req, res) => res.json(listProfiles(req.user)));

operatorProfilesRouter.post('/', requirePrivilege('assign_profiles'), (req, res) => {
  const v = validateProfile(req.body);
  if (v.error) return res.status(400).json({ error: 'VALIDATION', message: v.error });
  const p = createProfile(v.value);
  audit(req.user.id, 'operator_profile_changed', { op: 'created', id: p.id, name: p.name });
  notify(req, p.id, 'created');
  res.status(201).json(p);
});

operatorProfilesRouter.put('/:id', requirePrivilege('assign_profiles'), (req, res) => {
  const id = idOf(req);
  const cur = id && getProfile(id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  const v = validateProfile(req.body, cur);
  if (v.error) return res.status(400).json({ error: 'VALIDATION', message: v.error });
  const p = updateProfile(cur.id, v.value);
  audit(req.user.id, 'operator_profile_changed', { op: 'updated', id: p.id, name: p.name });
  notify(req, p.id, 'updated');
  res.json(p);
});

operatorProfilesRouter.delete('/:id', requirePrivilege('assign_profiles'), (req, res) => {
  const id = idOf(req);
  const cur = id && getProfile(id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  const users = deleteProfile(cur.id);
  audit(req.user.id, 'operator_profile_changed', { op: 'deleted', id: cur.id, name: cur.name });
  for (const u of users) emitOperatorChanged(u);
  notify(req, cur.id, 'deleted');
  res.json({ ok: true });
});

meOperatorRouter.get('/operator', (req, res) => res.json(getOperatorState(req.user.id)));

meOperatorRouter.put('/operator', requirePrivilege('change_profile'), (req, res) => {
  const r = setOperator(req.user.id, req.body, { actor: req.user, self: true });
  if (r.error) return sendErr(res, r);
  res.json(r.state);
});

operatorsRouter.get('/', requirePrivilege('assign_profiles'), (req, res) => res.json(listOperators()));

operatorsRouter.put('/:userId', requirePrivilege('assign_profiles'), (req, res) => {
  const uid = Number(req.params.userId);
  if (!Number.isInteger(uid) || uid < 1) return res.status(404).json({ error: 'NOT_FOUND' });
  const r = setOperator(uid, req.body, { actor: req.user, self: false });
  if (r.error) return sendErr(res, r);
  res.json(r.state);
});
