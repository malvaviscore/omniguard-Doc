// Control de llamadas por ARI: entrantes desde un intercomunicador (timbrado a operadores), salientes e internas desde la app,
// puente de audio, grabación, apertura de puerta y colgado. Todo el estado vive en core.js (memoria) y en la tabla `calls`.
import { db, audit, now } from '../../db.js';
import { emitSafe } from '../../bus.js';
import { emitToUsers } from '../../realtime.js';
import { loadAccess, hasPrivilege } from '../../perms.js';
import { sendOutput } from '../../outputs.js';
import { lockOutputOf, recordManualDoor } from '../door.js';
import { activateAlarm, eventAudience } from '../alarms.js';
import { usersOfRoles } from '../alarmOps.js';
import { ari, isRegistered } from './runtime.js';
import { getSettings } from './settings.js';
import { isModuleEnabled } from '../modules.js';
import { findIntercomByExtension, listIntercoms } from './intercomConfig.js';
import { userByExtension, userExtension } from './provisioning.js';
import { active, chanMap, safe, hangupChannel, insertCall, userName, audience, notify, updatePayload, teardown, finish, forgetChannels } from './core.js';

const cleanName = (s) => String(s ?? '').replace(/[<>"\r\n]/g, '').trim() || 'Intercomunicador';

/** Id del endpoint PJSIP de un canal ("PJSIP/1001-00000007" -> "1001"). */
export function endpointOf(channel) {
  const m = /^(?:PJSIP|SIP)\/(.+)-[0-9a-f]{4,}$/i.exec(String(channel?.name ?? ''));
  return m ? m[1] : String(channel?.caller?.number ?? '');
}

/** Usuario con los datos de acceso (roles, privilegios) para evaluar privilegios del lado servidor. */
const accessUser = (id) => ({ id, ...loadAccess(id) });

const deviceInfo = (id) => {
  const d = listIntercoms().find((x) => x.id === id);
  return d ? { id: d.id, name: d.name, location: d.location, extension: d.config.extension, config: d.config } : null;
};

const fromOf = (call) => {
  if (call.direction === 'internal' || call.direction === 'out') {
    const ext = call.fromUserId != null ? userExtension(call.fromUserId) : null;
    return { type: 'user', id: call.fromUserId, name: userName(call.fromUserId), extension: ext };
  }
  const d = deviceInfo(call.deviceId);
  return { type: 'device', id: call.deviceId, name: d?.name ?? null, extension: d?.extension ?? null, location: d?.location ?? '' };
};

/** Vista de una llamada para la API y los sockets. */
export function serializeCall(call) {
  const d = call.deviceId != null ? deviceInfo(call.deviceId) : null;
  return {
    id: call.id, callId: call.id, direction: call.direction, status: call.status, deviceId: call.deviceId ?? null, deviceName: d?.name ?? null,
    from: fromOf(call), fromUserId: call.fromUserId ?? null, fromName: userName(call.fromUserId), toUserId: call.toUserId ?? null,
    toName: userName(call.toUserId), number: call.number ?? null, cameraId: d?.config.cameraId ?? null,
    alarmEventId: call.alarmEventId ?? null, doorAvailable: !!d && d.config.door.mode !== 'none', startedAt: call.startedAt,
    answeredBy: call.answeredBy ?? null, answeredByName: userName(call.answeredBy), answeredAt: call.answeredAt ?? null,
    endedAt: null, durationS: null, hasRecording: false,
  };
}

const incomingPayload = (call) => {
  const s = serializeCall(call);
  return { callId: s.callId, direction: call.direction === 'internal' ? 'internal' : 'in', from: s.from, cameraId: s.cameraId, alarmEventId: s.alarmEventId, doorAvailable: s.doorAvailable, startedAt: s.startedAt };
};

function newCall(f) {
  const startedAt = now();
  const id = insertCall({ ...f, startedAt });
  const call = {
    id, direction: f.direction, deviceId: f.deviceId ?? null, fromUserId: f.fromUserId ?? null, toUserId: f.toUserId ?? null, number: f.number ?? null,
    status: 'ringing', reason: null, startedAt, answeredAt: null, answeredBy: null, alarmEventId: null, callerChannel: null, intercomChannel: null,
    attempts: new Set(), recipients: new Set(), bridgeId: null, ringTimer: null, done: false,
  };
  active.set(id, call);
  return call;
}

const ringSecondsFor = (cfg) => cfg?.ringSeconds ?? getSettings().ringSeconds;

function armRingTimer(call, seconds) {
  call.ringTimer = setTimeout(() => {
    if (call.done || call.status !== 'ringing') return;
    ringFailed(call, 'missed', 'timeout').catch(() => {});
  }, seconds * 1000 + 1500);
  call.ringTimer.unref?.();
}

/** Corta los intentos de timbrado y el canal que llama, y cierra la llamada con el estado indicado. */
async function ringFailed(call, status, reason) {
  if (call.done) return;
  const caller = call.callerChannel;
  finish(call, status, reason); // marca done y olvida los canales antes de colgar (sus eventos de cierre no se procesan)
  for (const id of [...call.attempts]) await hangupChannel(id);
  call.attempts.clear();
  if (caller) await hangupChannel(caller);
}

/** Origina un canal hacia `PJSIP/<ext>` que entrará en Stasis al contestar. Devuelve true si Asterisk aceptó la orden. */
async function originate(call, { ext, channelId, appArgs, callerId, seconds, headers = {} }) {
  const variables = {};
  for (const [k, v] of Object.entries(headers)) variables[`PJSIP_HEADER(add,${k})`] = v;
  try {
    await ari.request('POST', '/channels', {
      query: { endpoint: `PJSIP/${ext}`, app: getSettings().appName, appArgs, callerId, timeout: seconds, channelId },
      body: { variables },
    });
    return true;
  } catch (e) {
    console.error(`[telefonía] no se pudo llamar a ${ext}: ${e.message}`);
    return false;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Entrada: StasisStart
// ---------------------------------------------------------------------------------------------------------------------
export async function onStasisStart(ev) {
  const [kind, a] = ev.args ?? [];
  const ch = ev.channel;
  if (!ch?.id) return;
  if (kind === 'in') return inbound(ch, a);
  if (kind === 'ring') return ringAnswered(ch, Number(a));
}

async function inbound(ch, exten) {
  const ep = endpointOf(ch);
  const dev = findIntercomByExtension(ep);
  if (dev) return intercomCall(ch, { id: dev.id, name: dev.name, location: dev.location, extension: dev.config.extension, config: dev.config }, exten);
  const user = userByExtension(ep);
  if (user?.active) return userCall(ch, user, exten);
  audit(null, 'call_rejected_unknown', { endpoint: ep, number: ch.caller?.number ?? null, dialed: exten ?? null });
  await hangupChannel(ch.id);
}

/** Usuarios que deben sonar (mismo conjunto que se filtra luego por conexión y registro). */
function ringCandidates(cfg, event) {
  const everyone = () => db.prepare('SELECT id FROM users WHERE active = 1 ORDER BY id').all().map((r) => r.id);
  const activeOnly = (ids) => ids.length ? db.prepare(`SELECT id FROM users WHERE active = 1 AND id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((r) => r.id) : [];
  switch (cfg.ring.mode) {
    case 'roles':
      return usersOfRoles(cfg.ring.roleIds);
    case 'users':
      return activeOnly(cfg.ring.userIds);
    case 'alarm': {
      if (!event) return everyone();
      const aud = eventAudience(event);
      return aud.all ? everyone() : activeOnly(aud.userIds);
    }
    default:
      return everyone();
  }
}

async function intercomCall(ch, dev, exten) {
  const cfg = dev.config;
  const call = newCall({ direction: 'in', deviceId: dev.id, number: exten || dev.extension });
  call.callerChannel = ch.id;
  call.intercomChannel = ch.id;
  chanMap.set(ch.id, { callId: call.id, role: 'caller' });
  await safe(ari.request('POST', `/channels/${encodeURIComponent(ch.id)}/ring`));
  emitSafe('intercom:call', { deviceId: dev.id, callId: call.id, depth: 0 });

  let event = null;
  if (cfg.alarmId) {
    try {
      const r = activateAlarm(cfg.alarmId, { source: 'intercom', by: dev.name, deviceId: dev.id, detail: `Llamada de ${dev.name}` });
      event = r.event ?? null;
    } catch (e) {
      console.error('[telefonía] no se pudo activar la alarma de la llamada:', e.message);
    }
    if (event) {
      call.alarmEventId = event.id;
      db.prepare('UPDATE calls SET alarm_event_id = ? WHERE id = ?').run(event.id, call.id);
    }
  }
  if (call.done) return; // el intercomunicador colgó mientras se activaba la alarma

  // Basta con que el softphone del usuario esté registrado: la app solo registra con sesión iniciada,
  // y un corte breve del socket no debe impedir que suene el teléfono.
  const targets = ringCandidates(cfg, event).filter((uid) => isRegistered(userExtension(uid)));
  if (!targets.length) return ringFailed(call, 'missed', 'no_operators');

  const seconds = ringSecondsFor(cfg);
  for (const uid of targets) {
    const channelId = `og-${call.id}-${uid}`;
    call.attempts.add(channelId);
    call.recipients.add(uid);
    chanMap.set(channelId, { callId: call.id, role: 'callee', userId: uid });
  }
  emitToUsers(targets, 'call:incoming', incomingPayload(call));
  armRingTimer(call, seconds);
  const results = await Promise.all(
    targets.map(async (uid) => {
      const channelId = `og-${call.id}-${uid}`;
      const ok = await originate(call, {
        ext: userExtension(uid), channelId, appArgs: `ring,${call.id}`, callerId: `${cleanName(dev.name)} <${dev.extension}>`, seconds,
        headers: { 'X-OmniGuard-Call': String(call.id) },
      });
      if (!ok) {
        call.attempts.delete(channelId);
        chanMap.delete(channelId);
      }
      return ok;
    })
  );
  if (!call.done && call.status === 'ringing' && !results.some(Boolean) && !call.attempts.size) await ringFailed(call, 'failed', 'originate_failed');
}

async function userCall(ch, user, number) {
  const ext = userExtension(user.id);
  const dest = String(number ?? '');
  const fail = async (reason, direction = 'out', extra = {}) => {
    const call = newCall({ direction, fromUserId: user.id, number: dest, ...extra });
    call.callerChannel = ch.id;
    finish(call, 'failed', reason);
    await hangupChannel(ch.id);
  };
  if (!hasPrivilege(accessUser(user.id), 'make_calls')) return fail('forbidden');
  const dev = findIntercomByExtension(dest);
  const target = dev ? null : userByExtension(dest);
  if (!dev && !(target?.active && target.id !== user.id)) return fail('not_found');
  const destExt = dev ? dev.config.extension : dest;
  if (!isRegistered(destExt)) return fail('offline', dev ? 'out' : 'internal', { deviceId: dev?.id ?? null, toUserId: target?.id ?? null });

  const call = newCall({ direction: dev ? 'out' : 'internal', deviceId: dev?.id ?? null, fromUserId: user.id, toUserId: target?.id ?? null, number: dest });
  call.callerChannel = ch.id;
  chanMap.set(ch.id, { callId: call.id, role: 'caller', userId: user.id });
  await safe(ari.request('POST', `/channels/${encodeURIComponent(ch.id)}/ring`));
  const channelId = `og-${call.id}-${dev ? `d${dev.id}` : target.id}`;
  call.attempts.add(channelId);
  chanMap.set(channelId, { callId: call.id, role: 'callee', userId: target?.id ?? null });
  if (target) {
    call.recipients.add(target.id);
    emitToUsers([target.id], 'call:incoming', incomingPayload(call));
  }
  const seconds = ringSecondsFor(dev?.config);
  armRingTimer(call, seconds);
  // La app que llama conoce así el callId de su llamada.
  emitToUsers([user.id], 'call:update', { ...updatePayload(call), direction: call.direction, number: dest, deviceId: dev?.id ?? null, toUserId: target?.id ?? null });
  const ok = await originate(call, {
    ext: destExt, channelId, appArgs: `ring,${call.id}`, callerId: `${cleanName(user.username)} <${ext}>`, seconds, headers: { 'X-OmniGuard-Call': String(call.id) },
  });
  if (!ok && !call.done) await ringFailed(call, 'failed', 'originate_failed');
}

// ---------------------------------------------------------------------------------------------------------------------
// Contestada: el canal originado entró en Stasis (args ring,<callId>)
// ---------------------------------------------------------------------------------------------------------------------
async function ringAnswered(ch, callId) {
  const call = active.get(callId);
  const meta = chanMap.get(ch.id);
  if (!call || call.done || call.status !== 'ringing' || !meta || meta.callId !== callId) return void (await hangupChannel(ch.id));
  call.status = 'answered';
  call.answeredAt = now();
  clearTimeout(call.ringTimer);
  const others = [...call.attempts].filter((id) => id !== ch.id);
  for (const id of others) chanMap.delete(id);
  call.attempts.clear();
  call.answeredChannel = ch.id;
  if (call.direction === 'in') call.answeredBy = meta.userId ?? null;
  else if (call.direction === 'internal') call.answeredBy = meta.userId ?? null;
  else call.intercomChannel = ch.id; // 'out': el intercomunicador es el extremo llamado
  db.prepare('UPDATE calls SET status = ?, answered_by = ?, answered_at = ? WHERE id = ?').run('answered', call.answeredBy, call.answeredAt, call.id);
  await Promise.all(others.map((id) => hangupChannel(id)));
  try {
    await ari.request('POST', `/channels/${encodeURIComponent(call.callerChannel)}/answer`);
    const bridge = await ari.request('POST', '/bridges', { query: { type: 'mixing', name: `call-${call.id}` } });
    call.bridgeId = bridge?.id ?? `call-${call.id}`;
    await ari.request('POST', `/bridges/${encodeURIComponent(call.bridgeId)}/addChannel`, { query: { channel: [call.callerChannel, ch.id].join(',') } });
    if (getSettings().recordCalls) {
      await safe(ari.request('POST', `/bridges/${encodeURIComponent(call.bridgeId)}/record`, { query: { name: `call-${call.id}`, format: 'wav', ifExists: 'overwrite' } }));
    }
  } catch (e) {
    console.error(`[telefonía] no se pudo conectar la llamada #${call.id}: ${e.message}`);
    await teardown(call);
    finish(call, 'failed', 'bridge_error');
    return;
  }
  notify(call, 'call:update', updatePayload(call));
}

// ---------------------------------------------------------------------------------------------------------------------
// Cierre de canales
// ---------------------------------------------------------------------------------------------------------------------
const CAUSE_TEXT = { 17: 'busy', 19: 'no_answer', 21: 'rejected', 16: 'no_answer', 34: 'no_answer' };

/** Un canal de la llamada terminó (StasisEnd o ChannelDestroyed). Idempotente. */
export async function onChannelGone(channelId, cause = null) {
  const m = chanMap.get(channelId);
  if (!m || m.role === 'page') return;
  chanMap.delete(channelId);
  const call = active.get(m.callId);
  if (!call || call.done) return;
  if (call.status === 'answered') {
    await teardown(call);
    finish(call, 'ended');
    return;
  }
  if (m.role === 'caller') return ringFailed(call, 'missed', 'caller_hangup');
  call.attempts.delete(channelId);
  if (!call.attempts.size) await ringFailed(call, 'missed', CAUSE_TEXT[cause] ?? 'no_answer');
}

/** Cuelga la llamada por orden de un usuario. */
export async function hangupCall(call) {
  if (call.status === 'answered') {
    await teardown(call);
    finish(call, 'ended');
  } else await ringFailed(call, 'missed', 'cancelled');
}

/** Si el websocket ARI se pierde no se puede seguir el estado de las llamadas: se cierran todas. */
export async function failAll(reason) {
  for (const call of [...active.values()]) {
    forgetChannels(call);
    finish(call, call.status === 'answered' ? 'ended' : 'failed', reason);
  }
}

/** Una grabación terminó: guarda su nombre en la llamada. */
export function onRecordingFinished(ev) {
  const name = ev.recording?.name;
  const m = /^call-(\d+)$/.exec(String(name ?? ''));
  if (m) db.prepare('UPDATE calls SET recording = ? WHERE id = ?').run(name, Number(m[1]));
}

// ---------------------------------------------------------------------------------------------------------------------
// Acciones de usuario sobre una llamada
// ---------------------------------------------------------------------------------------------------------------------
/** ¿Puede el usuario actuar sobre la llamada? (participante o con manage_telephony). */
export function isParticipant(call, user) {
  if (hasPrivilege(user, 'manage_telephony')) return true;
  return audience(call).includes(user.id);
}

export const activeFor = (user) => [...active.values()].filter((c) => isParticipant(c, user)).map(serializeCall);

/** Abre la puerta asociada al intercomunicador de la llamada. Devuelve { ok } o { status, error, message }. */
export async function openDoor(call, user) {
  const devId = call.deviceId;
  const dev = devId != null ? deviceInfo(devId) : null;
  const door = dev?.config.door;
  if (!dev || !door || door.mode === 'none') return { status: 409, error: 'NO_DOOR', message: 'Este intercomunicador no tiene una puerta configurada.' };
  let name = dev.name;
  let output;
  try {
    if (door.mode === 'dtmf') {
      const ch = call.intercomChannel;
      if (!ch) return { status: 409, error: 'NOT_ACTIVE', message: 'La llamada ya terminó.' };
      await ari.request('POST', `/channels/${encodeURIComponent(ch)}/dtmf`, { query: { dtmf: door.dtmf } });
    } else if (door.mode === 'output') {
      output = door.output;
      await sendOutput(door.deviceId, door.output, 'pulse');
    } else {
      const d = db.prepare(`SELECT id, name, door_mode AS doorMode FROM devices WHERE id = ? AND category = 'access'`).get(door.doorDeviceId);
      if (!d) return { status: 409, error: 'NO_DOOR', message: 'La puerta configurada ya no existe.' };
      if (!isModuleEnabled('access')) return { status: 409, error: 'NO_DOOR', message: 'El módulo Control de acceso está desactivado.' };
      if (d.doorMode === 'locked') return { status: 409, error: 'DOOR_LOCKED', message: 'La puerta está bloqueada.' };
      output = lockOutputOf(d.id);
      if (d.doorMode !== 'released') await sendOutput(d.id, output, 'pulse');
      recordManualDoor(d, 'open', user.username);
      name = d.name;
    }
  } catch (e) {
    return { status: 502, error: 'DOOR_ERROR', message: `No se pudo abrir la puerta: ${e.message}` };
  }
  audit(user.id, 'door_open', { deviceId: dev.id, name, ...(output != null ? { output } : {}), via: 'intercom_call', callId: call.id });
  return { ok: true };
}
