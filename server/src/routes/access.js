import { Router } from 'express';
import { db } from '../db.js';
import { requirePerm } from '../middleware.js';
import { MANUAL_DOOR_TEXT } from '../services/door.js';

const router = Router();

const limitOf = (req) => Math.min(500, Math.max(1, parseInt(req.query.limit) || 50));
const COLS = 'e.id, e.device_id AS deviceId, e.input, e.state, e.ts, e.reason';

// Eventos de entradas recientes (se guardan 30 días; ver mqtt.js). Más recientes primero.
router.get('/events', requirePerm('access', 'read'), (req, res) => {
  const rows = db
    .prepare(
      `SELECT ${COLS} FROM access_events e JOIN devices d ON d.id = e.device_id
       WHERE d.category = 'access' ORDER BY e.id DESC LIMIT ?`
    )
    .all(limitOf(req));
  res.json(rows);
});

router.get('/devices/:id/events', requirePerm('access', 'read'), (req, res) => {
  const d = db.prepare(`SELECT id FROM devices WHERE id = ? AND category = 'access'`).get(req.params.id);
  if (!d) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(db.prepare(`SELECT ${COLS} FROM access_events e WHERE e.device_id = ? ORDER BY e.id DESC LIMIT ?`).all(d.id, limitOf(req)));
});

// Decisiones de acceso con tarjeta (autorizado/denegado). ?deviceId= filtra por dispositivo. Más recientes primero.
export const CARD_COLS = `e.id, e.ts, e.device_id AS deviceId, d.name AS deviceName, e.credential_id AS credentialId, e.card_uid AS cardUid,
  e.credential_number AS credentialNumber, e.granted, e.reason, e.person, e.kind, e.action, e.operator, e.door_name AS doorName,
  (c.photo_mime IS NOT NULL) AS hasPhoto, CASE WHEN c.photo_mime IS NOT NULL THEN c.photo_updated_at END AS photoUpdatedAt`;
export const shapeCardEvent = (r) => ({
  ...r, granted: !!r.granted, hasPhoto: !!r.hasPhoto, photoUpdatedAt: r.photoUpdatedAt ?? null,
  ...(r.kind === 'manual' ? { message: MANUAL_DOOR_TEXT[r.action] ?? r.action } : {}),
});
router.get('/card-events', requirePerm('access', 'read'), (req, res) => {
  const args = [];
  let where = `d.category = 'access'`;
  if (req.query.deviceId !== undefined) {
    where += ' AND e.device_id = ?';
    args.push(Number(req.query.deviceId));
  }
  const rows = db
    .prepare(`SELECT ${CARD_COLS} FROM access_card_events e JOIN devices d ON d.id = e.device_id LEFT JOIN credentials c ON c.id = e.credential_id WHERE ${where} ORDER BY e.id DESC LIMIT ?`)
    .all(...args, limitOf(req));
  res.json(rows.map(shapeCardEvent));
});

export default router;
