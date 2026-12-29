// Llamadas (Fase 3B):
//  GET  /api/calls/active          llamadas en curso visibles para el usuario
//  GET  /api/calls/directory       directorio de intercomunicadores y operadores (make_calls)
//  GET  /api/calls                 historial (informes o manage_telephony; cada usuario siempre ve las propias)
//  GET  /api/calls/:id/recording   grabación (manage_telephony o informes)
//  POST /api/calls/:id/open-door   abre la puerta asociada (participante o manage_telephony)
//  POST /api/calls/:id/hangup      cuelga (participante o manage_telephony)
import { Router } from 'express';
import { db } from '../db.js';
import { requirePrivilege } from '../middleware.js';
import { hasPerm, hasPrivilege } from '../perms.js';
import { ari } from '../services/telephony/runtime.js';
import { active } from '../services/telephony/core.js';
import { activeFor, isParticipant, openDoor, hangupCall } from '../services/telephony/calls.js';
import { directory } from '../services/telephony/index.js';

const router = Router();
const bad = (res, message, status = 400, error = 'VALIDATION') => res.status(status).json({ error, message });
const idOf = (v) => (/^\d+$/.test(String(v)) ? Number(v) : null);
const canSeeAll = (u) => hasPrivilege(u, 'manage_telephony') || hasPerm(u, 'reports', 'read');

router.get('/active', (req, res) => res.json(activeFor(req.user)));

router.get('/directory', requirePrivilege('make_calls'), (req, res) => res.json(directory()));

const SELECT = `SELECT c.id, c.direction, c.device_id AS deviceId, d.name AS deviceName, c.from_user_id AS fromUserId, uf.username AS fromName,
  c.to_user_id AS toUserId, ut.username AS toName, c.answered_by AS answeredBy, ua.username AS answeredByName, c.alarm_event_id AS alarmEventId,
  c.number, c.status, c.reason, c.started_at AS startedAt, c.answered_at AS answeredAt, c.ended_at AS endedAt, c.duration_s AS durationS,
  (c.recording IS NOT NULL) AS hasRecording
  FROM calls c LEFT JOIN devices d ON d.id = c.device_id LEFT JOIN users uf ON uf.id = c.from_user_id
  LEFT JOIN users ut ON ut.id = c.to_user_id LEFT JOIN users ua ON ua.id = c.answered_by`;

router.get('/', (req, res) => {
  const where = [];
  const args = [];
  const q = req.query;
  if (!canSeeAll(req.user)) {
    where.push('(c.from_user_id = ? OR c.to_user_id = ? OR c.answered_by = ?)');
    args.push(req.user.id, req.user.id, req.user.id);
  }
  if (q.from) (where.push('c.started_at >= ?'), args.push(String(q.from)));
  if (q.to) (where.push('c.started_at <= ?'), args.push(String(q.to)));
  for (const [key, col] of [['deviceId', 'c.device_id'], ['userId', 'c.from_user_id']]) {
    if (q[key] === undefined || q[key] === '') continue;
    const n = idOf(q[key]);
    if (n === null) return bad(res, `${key} inválido.`);
    if (key === 'userId') (where.push('(c.from_user_id = ? OR c.to_user_id = ? OR c.answered_by = ?)'), args.push(n, n, n));
    else (where.push(`${col} = ?`), args.push(n));
  }
  if (q.status) {
    if (!['ringing', 'answered', 'missed', 'failed', 'ended'].includes(String(q.status))) return bad(res, 'Estado inválido.');
    (where.push('c.status = ?'), args.push(String(q.status)));
  }
  const limit = Math.min(1000, Math.max(1, parseInt(q.limit) || 100));
  const rows = db.prepare(`${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.id DESC LIMIT ?`).all(...args, limit);
  res.json(rows.map((r) => ({ ...r, hasRecording: !!r.hasRecording })));
});

router.get('/:id/recording', async (req, res) => {
  const id = idOf(req.params.id);
  if (!canSeeAll(req.user)) return res.status(403).json({ error: 'FORBIDDEN', message: 'No tiene permiso para esta acción.' });
  const row = id && db.prepare('SELECT recording FROM calls WHERE id = ?').get(id);
  if (!row?.recording) return res.status(404).json({ error: 'NOT_FOUND', message: 'La llamada no tiene grabación.' });
  try {
    const f = await ari.download(`/recordings/stored/${encodeURIComponent(row.recording)}/file`);
    res.set({ 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store', 'Content-Disposition': `inline; filename="llamada-${id}.wav"` });
    res.send(f.buffer);
  } catch (e) {
    res.status(e.status === 404 ? 404 : 502).json({ error: e.status === 404 ? 'NOT_FOUND' : 'ARI_ERROR', message: 'No se pudo obtener la grabación desde Asterisk.' });
  }
});

/** Llamada activa a la que el usuario tiene acceso, o responde el error. */
function activeCall(req, res) {
  const id = idOf(req.params.id);
  const call = id && active.get(id);
  if (!call) {
    const exists = id && db.prepare('SELECT 1 FROM calls WHERE id = ?').get(id);
    res.status(exists ? 409 : 404).json(exists ? { error: 'NOT_ACTIVE', message: 'La llamada ya terminó.' } : { error: 'NOT_FOUND' });
    return null;
  }
  if (!isParticipant(call, req.user)) {
    res.status(403).json({ error: 'FORBIDDEN', message: 'No tiene permiso para esta acción.' });
    return null;
  }
  return call;
}

router.post('/:id/open-door', async (req, res) => {
  const call = activeCall(req, res);
  if (!call) return;
  const r = await openDoor(call, req.user);
  if (r.error) return res.status(r.status).json({ error: r.error, message: r.message });
  res.json({ ok: true });
});

router.post('/:id/hangup', async (req, res) => {
  const call = activeCall(req, res);
  if (!call) return;
  await hangupCall(call);
  res.json({ ok: true });
});

export default router;
