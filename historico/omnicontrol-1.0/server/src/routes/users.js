import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { db, audit, now } from '../db.js';
import { config } from '../config.js';
import { requireRole, ADMIN } from '../middleware.js';

const router = Router();
router.use(requireRole(ADMIN));

const SELECT = `SELECT u.id, u.username, u.role_id AS roleId, r.name AS role,
  u.must_change_password AS mustChangePassword, u.active, u.last_login AS lastLogin,
  u.created_at AS createdAt, (u.password_hash IS NOT NULL) AS hasPassword
  FROM users u JOIN roles r ON r.id = u.role_id`;

const shape = (u) =>
  u && { ...u, mustChangePassword: !!u.mustChangePassword, active: !!u.active, hasPassword: !!u.hasPassword };
const getUser = (id) => shape(db.prepare(`${SELECT} WHERE u.id = ?`).get(id));

const activeAdminCount = (excludingId = null) =>
  db
    .prepare(
      `SELECT COUNT(*) AS n FROM users u JOIN roles r ON r.id = u.role_id
       WHERE r.name = ? AND u.active = 1 AND u.id != ?`
    )
    .get(ADMIN, excludingId ?? -1).n;

const isAdminUser = (u) => u.role === ADMIN;

function validPassword(p) {
  return typeof p === 'string' && p.trim() !== '' && p.length >= 8;
}

router.get('/', (req, res) => {
  res.json(db.prepare(`${SELECT} ORDER BY u.username`).all().map(shape));
});

router.get('/:id', (req, res) => {
  const u = getUser(req.params.id);
  if (!u) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(u);
});

router.post('/', async (req, res) => {
  const { username, password, roleId } = req.body ?? {};
  const name = String(username ?? '').trim();
  if (!name) return res.status(400).json({ error: 'VALIDATION', message: 'Usuario requerido.' });
  if (!validPassword(password))
    return res.status(400).json({ error: 'WEAK_PASSWORD', message: 'Contraseña inicial: mínimo 8 caracteres.' });
  if (!db.prepare('SELECT 1 FROM roles WHERE id = ?').get(roleId))
    return res.status(400).json({ error: 'VALIDATION', message: 'Rol inválido.' });
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(name))
    return res.status(409).json({ error: 'DUPLICATE', message: 'El usuario ya existe.' });
  const hash = await bcrypt.hash(password, config.bcryptCost);
  const info = db
    .prepare(
      `INSERT INTO users(username, password_hash, role_id, must_change_password, active, created_at)
       VALUES (?,?,?,1,1,?)`
    )
    .run(name, hash, roleId, now());
  audit(req.user.id, 'user_created', { id: info.lastInsertRowid, username: name });
  res.status(201).json(getUser(info.lastInsertRowid));
});

router.put('/:id', (req, res) => {
  const id = Number(req.params.id);
  const cur = getUser(id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  const roleId = req.body?.roleId ?? cur.roleId;
  const active = req.body?.active ?? cur.active;
  const username = req.body?.username != null ? String(req.body.username).trim() : cur.username;
  const role = db.prepare('SELECT name FROM roles WHERE id = ?').get(roleId);
  if (!role) return res.status(400).json({ error: 'VALIDATION', message: 'Rol inválido.' });
  if (!username) return res.status(400).json({ error: 'VALIDATION', message: 'Usuario requerido.' });
  const dup = db.prepare('SELECT id FROM users WHERE username = ? AND id != ?').get(username, id);
  if (dup) return res.status(409).json({ error: 'DUPLICATE', message: 'El usuario ya existe.' });

  const willBeActiveAdmin = role.name === ADMIN && !!active;
  if (isAdminUser(cur) && cur.active && !willBeActiveAdmin && activeAdminCount(id) === 0) {
    return res.status(409).json({ error: 'LAST_ADMIN', message: 'No se puede quitar o desactivar al último Administrador.' });
  }
  db.prepare('UPDATE users SET username=?, role_id=?, active=? WHERE id=?').run(username, roleId, active ? 1 : 0, id);
  audit(req.user.id, 'user_updated', { id, before: { username: cur.username, role: cur.role, active: cur.active }, after: { username, role: role.name, active: !!active } });
  res.json(getUser(id));
});

router.post('/:id/reset-password', async (req, res) => {
  const id = Number(req.params.id);
  const cur = getUser(id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  const { password } = req.body ?? {};
  if (!validPassword(password))
    return res.status(400).json({ error: 'WEAK_PASSWORD', message: 'Mínimo 8 caracteres.' });
  const hash = await bcrypt.hash(password, config.bcryptCost);
  db.prepare('UPDATE users SET password_hash=?, must_change_password=1 WHERE id=?').run(hash, id);
  audit(req.user.id, 'password_reset', { id, username: cur.username });
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  const id = Number(req.params.id);
  const cur = getUser(id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  if (id === req.user.id)
    return res.status(409).json({ error: 'SELF_DELETE', message: 'No podés eliminar tu propio usuario.' });
  if (isAdminUser(cur) && cur.active && activeAdminCount(id) === 0)
    return res.status(409).json({ error: 'LAST_ADMIN', message: 'No se puede eliminar al último Administrador.' });
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  audit(req.user.id, 'user_deleted', { id, username: cur.username });
  res.json({ ok: true });
});

export default router;
