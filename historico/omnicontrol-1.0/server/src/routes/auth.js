import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { db, audit, now } from '../db.js';
import { config } from '../config.js';
import { sessionAuth, passwordGate } from '../middleware.js';

const router = Router();
const DUMMY_HASH = bcrypt.hashSync('dummy-password', config.bcryptCost);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.loginRateMax,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'TOO_MANY_ATTEMPTS' },
});

const publicUser = (u) => ({
  id: u.id,
  username: u.username,
  role: u.role,
  mustChangePassword: !!u.mustChangePassword,
});

router.post('/login', loginLimiter, async (req, res) => {
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  const row = db
    .prepare(
      `SELECT u.*, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.username = ?`
    )
    .get(username);

  let ok = false;
  if (row && row.active) {
    if (row.password_hash == null) {
      ok = password === '' && row.must_change_password === 1;
    } else if (password !== '') {
      ok = await bcrypt.compare(password, row.password_hash);
    }
  } else {
    // mitiga diferencias de tiempo
    await bcrypt.compare(password, DUMMY_HASH);
  }

  if (!ok) {
    audit(row?.id ?? null, 'login_failed', { username, ip: req.ip });
    return res.status(401).json({ error: 'INVALID_CREDENTIALS' });
  }

  db.prepare('UPDATE users SET last_login = ? WHERE id = ?').run(now(), row.id);
  audit(row.id, 'login_ok', { username, ip: req.ip });
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'SESSION_ERROR' });
    req.session.userId = row.id;
    req.session.save((err2) => {
      if (err2) return res.status(500).json({ error: 'SESSION_ERROR' });
      res.json({
        user: publicUser({
          id: row.id,
          username: row.username,
          role: row.role,
          mustChangePassword: row.must_change_password === 1,
        }),
      });
    });
  });
});

router.post('/logout', (req, res) => {
  const uid = req.session?.userId;
  req.session.destroy(() => {
    if (uid) audit(uid, 'logout');
    res.clearCookie('omnicontrol.sid');
    res.json({ ok: true });
  });
});

router.get('/me', sessionAuth, (req, res) => res.json({ user: publicUser(req.user) }));

router.post('/change-password', sessionAuth, passwordGate, async (req, res) => {
  const currentPassword = String(req.body?.currentPassword ?? '');
  const newPassword = String(req.body?.newPassword ?? '');
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);

  if (newPassword.trim() === '' || newPassword.length < 8) {
    return res.status(400).json({ error: 'WEAK_PASSWORD', message: 'Mínimo 8 caracteres.' });
  }
  let okCurrent;
  if (row.password_hash == null) okCurrent = currentPassword === '';
  else okCurrent = currentPassword !== '' && (await bcrypt.compare(currentPassword, row.password_hash));
  if (!okCurrent) {
    audit(row.id, 'password_change_failed', 'contraseña actual incorrecta');
    return res.status(400).json({ error: 'INVALID_CURRENT_PASSWORD', message: 'La contraseña actual es incorrecta.' });
  }
  if (newPassword === currentPassword) {
    return res.status(400).json({ error: 'SAME_PASSWORD', message: 'La nueva contraseña debe ser distinta de la actual.' });
  }
  const hash = await bcrypt.hash(newPassword, config.bcryptCost);
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hash, row.id);
  audit(row.id, 'password_changed', { username: row.username });
  res.json({ ok: true });
});

export default router;
