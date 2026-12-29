// Lector de tarjetas (mini aplicación): lee y muestra los datos grabados en una tarjeta DESFire. Solo lectura.
// Misma mecánica que la grabación: sesión asíncrona (POST -> 202 {sid}; GET /:sid para consultar) sobre un lector PC/SC
// (app de escritorio) o un dispositivo de acceso en línea. El codificador queda bloqueado mientras dura la lectura.
import { Router } from 'express';
import crypto from 'node:crypto';
import { db, audit, now } from '../db.js';
import { requirePerm } from '../middleware.js';
import { encoderLocks } from '../services/nfcRelay.js';
import { parseEncoder } from '../services/encoderSelect.js';
import { getActiveRow } from '../services/profiles.js';
import { readCard, describeRead, ReadError } from '../services/cardReader.js';

const router = Router();
const R = requirePerm('card_reader', 'read');
const bad = (res, message, status = 400, error = 'VALIDATION') => res.status(status).json({ error, message });
const SESSION_TTL_MS = 10 * 60 * 1000;
const sessions = new Map();

const view = (s) => ({
  sid: s.sid, status: s.status, phase: s.phase, encoder: s.encoderLabel, result: s.result ?? null, error: s.error ?? null,
  startedAt: s.startedAt, finishedAt: s.finishedAt ?? null,
});

// Lectores disponibles: dispositivos de control de acceso (los lectores PC/SC los lista la app de escritorio).
router.get('/encoders', R, (req, res) => {
  res.json(
    db.prepare(`SELECT id, name, status, kind FROM devices WHERE category = 'access' ORDER BY name COLLATE NOCASE`).all()
      .map((d) => ({ id: d.id, name: d.name, kind: d.kind, online: d.status === 'online' || d.status === 'alarm' }))
  );
});

router.post('/read', R, (req, res) => {
  if (!getActiveRow()) return bad(res, 'No hay un perfil DESFire activo. Un Administrador debe configurarlo en Acreditaciones > Configuración DESFire.', 409, 'NO_PROFILE');
  const sid = crypto.randomBytes(8).toString('hex');
  const enc = parseEncoder(req, sid);
  if (enc.error) return bad(res, enc.error, enc.status, enc.code ?? 'VALIDATION');
  if (encoderLocks.has(enc.lock)) return bad(res, 'Ese lector está ocupado con otra operación.', 409, 'BUSY');
  encoderLocks.add(enc.lock);

  const s = { sid, userId: req.user.id, status: 'running', phase: 'waiting', encoderLabel: enc.label, startedAt: now(), ac: new AbortController() };
  sessions.set(sid, s);
  const userId = req.user.id;

  (async () => {
    let outcome = { result: 'error', uid: null, credentialNumber: null, error: null };
    try {
      const abort = new Promise((_, rej) => s.ac.signal.addEventListener('abort', () => rej(new ReadError('Operación cancelada.', 'CANCELLED'))));
      const work = readCard({ transport: enc.transport, signal: s.ac.signal, onPhase: (p) => { s.phase = p; } });
      work.catch(() => {});
      const read = await Promise.race([work, abort]);
      s.result = describeRead(read);
      s.status = 'done';
      outcome = { result: 'ok', uid: read.uid, credentialNumber: read.data.credentialNumber, error: null };
    } catch (e) {
      s.status = 'error';
      const msg = e instanceof ReadError ? e.message : `Error de lectura: ${e?.message ?? e}`;
      s.error = { code: e instanceof ReadError ? e.code : 'READ_ERROR', message: msg };
      outcome = { result: e?.code === 'CANCELLED' ? 'cancelled' : 'error', uid: null, credentialNumber: null, error: e?.code ?? 'READ_ERROR' };
    } finally {
      s.finishedAt = now();
      await enc.transport.end?.().catch?.(() => {});
      encoderLocks.delete(enc.lock);
      // Auditoría: sin claves ni datos personales (el RUN no se registra).
      audit(userId, 'card_read', { encoder: enc.label, result: outcome.result, uid: outcome.uid, credential: outcome.credentialNumber, reason: outcome.error });
      setTimeout(() => sessions.delete(sid), SESSION_TTL_MS).unref?.();
    }
  })();
  res.status(202).json({ sid });
});

router.get('/:sid', R, (req, res) => {
  const s = sessions.get(req.params.sid);
  if (!s || s.userId !== req.user.id) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(view(s));
});

router.delete('/:sid', R, (req, res) => {
  const s = sessions.get(req.params.sid);
  if (!s || s.userId !== req.user.id) return res.status(404).json({ error: 'NOT_FOUND' });
  s.ac.abort();
  res.json({ ok: true });
});

export default router;
