// Megafonía: reproduce un audio de la biblioteca en intercomunicadores marcados como zona de megafonía.
// Se origina una llamada a cada intercomunicador con la cabecera de contestación automática; al contestar (StasisStart
// con args page,<soundId>,<repeat>) se reproduce el audio las veces indicadas y se cuelga.
import path from 'node:path';
import { db, audit } from '../../db.js';
import { ari, isRegistered } from './runtime.js';
import { getSettings } from './settings.js';
import { listIntercoms } from './intercomConfig.js';
import { active, chanMap, playbacks, hangupChannel, insertCall, notify, finish, updatePayload } from './core.js';

export const MAX_REPEAT = 5;
const PAGE_ANSWER_SECONDS = 25;

export const getSound = (id) => {
  const r = db.prepare('SELECT id, name, file, duration_ms AS durationMs FROM sip_sounds WHERE id = ?').get(Number(id));
  return r ?? null;
};

/** URI de Asterisk del audio: sound:<carpeta vista desde Asterisk>/<archivo sin .wav>. */
export const soundUri = (sound) => `sound:${getSettings().soundsDirAsterisk.replace(/[\\/]+$/, '')}/${path.basename(sound.file, '.wav')}`;

/**
 * Reproduce el audio en los intercomunicadores indicados. `userId`/`by` solo para auditoría y registro.
 * Devuelve { results: [{ deviceId, name, ok, callId?, error? }], sound }. No lanza por fallos de un intercomunicador.
 */
export async function pageDevices({ deviceIds, soundId, repeat = 1, userId = null, by = null }) {
  const sound = getSound(soundId);
  if (!sound) throw new Error('El audio indicado no existe.');
  const times = Math.min(MAX_REPEAT, Math.max(1, Number(repeat) || 1));
  const all = listIntercoms();
  const results = [];
  const zones = [];
  for (const id of [...new Set((deviceIds ?? []).map(Number))]) {
    const dev = all.find((d) => d.id === id);
    if (!dev) {
      results.push({ deviceId: id, name: null, ok: false, error: 'El intercomunicador no existe.' });
      continue;
    }
    const base = { deviceId: dev.id, name: dev.name };
    if (!dev.config.paging) {
      results.push({ ...base, ok: false, error: 'No está habilitado como zona de megafonía.' });
      continue;
    }
    if (!isRegistered(dev.config.extension)) {
      results.push({ ...base, ok: false, error: 'No está registrado (sin conexión).' });
      continue;
    }
    const callId = insertCall({ direction: 'page', deviceId: dev.id, fromUserId: userId, number: dev.config.extension });
    const call = {
      id: callId, direction: 'page', deviceId: dev.id, fromUserId: userId, toUserId: null, number: dev.config.extension, status: 'ringing', reason: null,
      startedAt: new Date().toISOString(), answeredAt: null, answeredBy: null, recipients: new Set(), attempts: new Set(), done: false,
      page: { soundId: sound.id, repeat: times },
    };
    active.set(callId, call);
    const channelId = `pg-${callId}`;
    chanMap.set(channelId, { callId, role: 'page' });
    const [name, ...rest] = dev.config.autoAnswerHeader.split(':');
    try {
      await ari.request('POST', '/channels', {
        query: { endpoint: `PJSIP/${dev.config.extension}`, app: getSettings().appName, appArgs: `page,${sound.id},${times}`, callerId: 'OmniGuard <0>', timeout: PAGE_ANSWER_SECONDS, channelId },
        body: { variables: { [`PJSIP_HEADER(add,${name.trim()})`]: rest.join(':').trim() } },
      });
      call.ringTimer = setTimeout(() => {
        if (!call.done && call.status === 'ringing') {
          finish(call, 'missed', 'timeout');
          hangupChannel(channelId);
        }
      }, (PAGE_ANSWER_SECONDS + 2) * 1000);
      call.ringTimer.unref?.();
      results.push({ ...base, ok: true, callId });
      zones.push(dev.name);
    } catch (e) {
      finish(call, 'failed', 'originate_failed');
      results.push({ ...base, ok: false, error: e.message });
    }
  }
  audit(userId, 'page_played', { sound: sound.name, zones, by: by ?? undefined, repeat: times, failed: results.filter((r) => !r.ok).length || undefined });
  return { results, sound };
}

/** El intercomunicador contestó (StasisStart con args page,...): reproduce el audio. */
export async function onPageStart(ch) {
  const m = chanMap.get(ch.id);
  const call = m && active.get(m.callId);
  if (!call || call.done || call.direction !== 'page') return void (await hangupChannel(ch.id));
  const sound = getSound(call.page.soundId);
  if (!sound) {
    finish(call, 'failed', 'sound_missing');
    return void (await hangupChannel(ch.id));
  }
  clearTimeout(call.ringTimer);
  call.status = 'answered';
  call.answeredAt = new Date().toISOString();
  db.prepare('UPDATE calls SET status = ?, answered_at = ? WHERE id = ?').run('answered', call.answeredAt, call.id);
  const uri = soundUri(sound);
  const pbId = `pb-${call.id}`;
  playbacks.set(pbId, call);
  call.safetyTimer = setTimeout(() => endPage(call, ch.id), (sound.durationMs * call.page.repeat) + 15000);
  call.safetyTimer.unref?.();
  try {
    // ARI: lista separada por comas (si se repite el parámetro, Asterisk solo usa el último).
    await ari.request('POST', `/channels/${encodeURIComponent(ch.id)}/play`, { query: { media: Array(call.page.repeat).fill(uri).join(','), playbackId: pbId } });
  } catch (e) {
    console.error(`[telefonía] no se pudo reproducir el audio: ${e.message}`);
    await endPage(call, ch.id, 'failed', 'play_error');
    return;
  }
  notify(call, 'call:update', updatePayload(call));
}

/** Terminó la reproducción (PlaybackFinished): cuelga y cierra el registro. */
export async function onPlaybackFinished(ev) {
  const call = playbacks.get(ev.playback?.id);
  if (!call) return;
  const ch = [...chanMap].find(([, m]) => m.callId === call.id)?.[0];
  await endPage(call, ch);
}

async function endPage(call, channelId, status = 'ended', reason = null) {
  if (call.done) return;
  finish(call, status, reason);
  if (channelId) await hangupChannel(channelId);
}

/** Se cerró el canal de megafonía (el equipo colgó antes de tiempo). */
export async function onPageChannelGone(channelId) {
  const m = chanMap.get(channelId);
  if (!m || m.role !== 'page') return false;
  const call = active.get(m.callId);
  chanMap.delete(channelId);
  if (call && !call.done) finish(call, call.status === 'answered' ? 'ended' : 'missed', call.status === 'answered' ? null : 'no_answer');
  return true;
}
