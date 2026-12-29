// Modo de puerta de los dispositivos de acceso: normal | released (liberada, sin límite de tiempo) | locked (bloqueada).
import { db, now } from '../db.js';
import { sendOutput } from '../outputs.js';
import { emitTo } from '../realtime.js';
import { emitSafe } from '../bus.js';
import { isModuleEnabled } from './modules.js';

export const DOOR_MODES = ['normal', 'released', 'locked'];
export const DOOR_ACTIONS = ['open', 'release', 'lock', 'normal'];

/** Salida de la cerradura: 1.ª de tipo 'lock'; si no, la asociada a una entrada door/rex; si no, la 1. */
export function lockOutputOf(deviceId) {
  let io = null;
  try {
    io = JSON.parse(db.prepare('SELECT io_config FROM devices WHERE id = ?').get(deviceId)?.io_config ?? 'null');
  } catch {
    io = null;
  }
  const lock = io?.outputs?.find((o) => o.type === 'lock');
  if (lock) return lock.n;
  const inp = io?.inputs?.find((i) => (i.type === 'door' || i.type === 'rex') && i.output != null);
  return inp?.output ?? 1;
}

/** Mensajes de las acciones manuales de puerta (copia de shared/eventDetail.js MANUAL_DOOR_TEXT). */
export const MANUAL_DOOR_TEXT = { open: 'Apertura manual', release: 'Liberación manual', lock: 'Bloqueo manual', normal: 'Vuelta a modo normal' };

/** Nombre de la puerta: entrada tipo puerta asociada a la salida de la cerradura (si tiene nombre propio); si no, el nombre del dispositivo. */
export function doorNameOf(deviceId, deviceName) {
  try {
    const io = JSON.parse(db.prepare('SELECT io_config FROM devices WHERE id = ?').get(deviceId)?.io_config ?? 'null');
    const out = lockOutputOf(deviceId);
    const inp = io?.inputs?.find((i) => i.type === 'door' && i.output === out);
    if (inp?.name && !/^Entrada \d+$/.test(inp.name)) return inp.name;
  } catch {
    /* sin io válido */
  }
  return deviceName;
}

/** Registra una acción manual de puerta en access_card_events y la emite en vivo ('access:card'). Devuelve el evento publicado. */
export function recordManualDoor(dev, action, operator) {
  const ts = now();
  const doorName = doorNameOf(dev.id, dev.name);
  const reason = `manual_${action}`;
  const id = Number(
    db
      .prepare(
        `INSERT INTO access_card_events(ts, device_id, granted, reason, kind, action, operator, door_name) VALUES (?,?,1,?, 'manual', ?,?,?)`
      )
      .run(ts, dev.id, reason, action, operator, doorName).lastInsertRowid
  );
  const ev = {
    id, ts, kind: 'manual', action, operator, deviceId: dev.id, deviceName: dev.name, doorName, message: MANUAL_DOOR_TEXT[action] ?? action,
    credentialId: null, cardUid: null, credentialNumber: null, granted: true, reason, person: null, hasPhoto: false, photoUpdatedAt: null,
  };
  emitTo(['access', 'monitor', 'credentials'], 'access:card', ev);
  emitSafe('access:card', { ...ev, type: reason });
  return ev;
}

export const getDoorMode = (deviceId) => db.prepare('SELECT door_mode FROM devices WHERE id = ?').get(deviceId)?.door_mode ?? 'normal';

export function setDoorMode(deviceId, mode, by) {
  db.prepare('UPDATE devices SET door_mode = ?, door_mode_by = ?, door_mode_at = ? WHERE id = ?').run(mode, by ?? null, now(), deviceId);
}

/** Reaplica el modo 'released' (salida activa) tras una reconexión del dispositivo. */
export async function reapplyDoorMode(deviceId) {
  if (!isModuleEnabled('access')) return;
  const mode = getDoorMode(deviceId);
  if (mode === 'released') await sendOutput(deviceId, lockOutputOf(deviceId), 'on');
  else if (mode === 'locked') await sendOutput(deviceId, lockOutputOf(deviceId), 'off');
}
