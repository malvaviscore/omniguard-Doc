// Estado y utilidades compartidas de las llamadas en curso (llamadas.js y paging.js). Las llamadas viven en memoria mientras
// están activas y se reflejan en la tabla `calls`; al terminar (finish) quedan solo en la base.
import { db, now } from '../../db.js';
import { emitToUsers, emitAdmin } from '../../realtime.js';
import { ari } from './runtime.js';

/** callId -> llamada activa. */
export const active = new Map();
/** channelId -> { callId, role: 'caller'|'callee'|'page', userId? }. */
export const chanMap = new Map();
/** playbackId -> llamada de megafonía. */
export const playbacks = new Map();

/** Ejecuta una promesa ignorando el error (hangup de canales que ya no existen, etc.). */
export const safe = async (p) => {
  try {
    return await p;
  } catch {
    return null;
  }
};

export const hangupChannel = (id) => safe(ari.request('DELETE', `/channels/${encodeURIComponent(id)}`));

export function insertCall(f) {
  const info = db
    .prepare(
      `INSERT INTO calls(direction, device_id, from_user_id, to_user_id, answered_by, alarm_event_id, number, status, reason, started_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
    .run(f.direction, f.deviceId ?? null, f.fromUserId ?? null, f.toUserId ?? null, null, f.alarmEventId ?? null, f.number ?? null, f.status ?? 'ringing', f.reason ?? null, f.startedAt ?? now());
  return Number(info.lastInsertRowid);
}

export const userName = (id) => (id == null ? null : db.prepare('SELECT username FROM users WHERE id = ?').get(id)?.username ?? null);

/** Usuarios a los que se notifican los cambios de la llamada (los que timbraron, los extremos y quien contestó). */
export function audience(call) {
  const s = new Set(call.recipients ?? []);
  for (const id of [call.fromUserId, call.toUserId, call.answeredBy]) if (id != null) s.add(id);
  return [...s];
}

/** Emite a los participantes y a los Administradores. */
export function notify(call, event, payload) {
  emitToUsers(audience(call), event, payload);
  emitAdmin(event, payload);
}

export const updatePayload = (call, extra = {}) => ({
  id: call.id,
  callId: call.id,
  status: call.status,
  answeredBy: call.answeredBy ?? null,
  answeredByName: userName(call.answeredBy),
  reason: call.reason ?? null,
  ...extra,
});

/** Quita de chanMap todos los canales de la llamada (para que sus eventos de cierre no se procesen). */
export function forgetChannels(call) {
  for (const [id, m] of chanMap) if (m.callId === call.id) chanMap.delete(id);
}

/** Cierra los canales y el bridge de la llamada (sin tocar el estado). */
export async function teardown(call) {
  const ids = [...chanMap].filter(([, m]) => m.callId === call.id).map(([id]) => id);
  forgetChannels(call);
  await Promise.all(ids.map((id) => hangupChannel(id)));
  if (call.bridgeId) {
    const b = call.bridgeId;
    call.bridgeId = null;
    await safe(ari.request('DELETE', `/bridges/${encodeURIComponent(b)}`));
  }
}

/**
 * Termina la llamada: guarda el estado final, libera la memoria y avisa. 'ended' emite call:ended; el resto (missed, failed)
 * emite call:update. Idempotente.
 */
export function finish(call, status, reason = null) {
  if (call.done) return;
  call.done = true;
  clearTimeout(call.ringTimer);
  clearTimeout(call.safetyTimer);
  call.status = status;
  call.reason = reason ?? call.reason ?? null;
  const endedAt = now();
  const durationS = call.answeredAt ? Math.max(0, Math.round((Date.parse(endedAt) - Date.parse(call.answeredAt)) / 1000)) : null;
  db.prepare('UPDATE calls SET status = ?, reason = ?, ended_at = ?, duration_s = ? WHERE id = ?').run(status, call.reason, endedAt, durationS, call.id);
  forgetChannels(call);
  for (const [pid, c] of playbacks) if (c === call) playbacks.delete(pid);
  active.delete(call.id);
  if (status === 'ended') notify(call, 'call:ended', { callId: call.id, status, durationS });
  else notify(call, 'call:update', updatePayload(call));
}
