import { Router } from 'express';
import { db } from '../db.js';
import { requireRole, ADMIN } from '../middleware.js';

export const rolesRouter = Router();
rolesRouter.get('/', (req, res) => {
  res.json(db.prepare('SELECT id, name FROM roles ORDER BY id').all());
});

export const auditRouter = Router();
auditRouter.get('/', requireRole(ADMIN), (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const pageSize = Math.min(200, Math.max(1, parseInt(req.query.pageSize) || 25));
  const total = db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n;
  const items = db
    .prepare(
      `SELECT a.id, a.user_id AS userId, u.username, a.action, a.detail, a.ts
       FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
       ORDER BY a.id DESC LIMIT ? OFFSET ?`
    )
    .all(pageSize, (page - 1) * pageSize);
  res.json({ items, total, page, pageSize });
});
