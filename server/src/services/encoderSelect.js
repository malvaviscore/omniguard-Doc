// Elección del codificador/lector de una operación con tarjeta (grabación, revocación, lectura):
// dispositivo de acceso en línea (MQTT) o lector PC/SC de la app de escritorio (Socket.IO).
import { db } from '../db.js';
import { getSocket } from '../realtime.js';
import { DeviceTransport, SocketTransport } from './nfcRelay.js';

const text = (v, max) => String(v ?? '').trim().slice(0, max);

/** req.body.encoder -> { transport, label, lock } | { error, status, code? }. */
export function parseEncoder(req, sid) {
  const e = req.body?.encoder ?? {};
  if (e.type === 'device') {
    const id = Number(e.deviceId);
    const d = db.prepare(`SELECT id, name, category, status FROM devices WHERE id = ?`).get(id);
    if (!d || d.category !== 'access') return { error: 'El dispositivo de acceso no existe.', status: 400 };
    if (d.status !== 'online' && d.status !== 'alarm') return { error: `El dispositivo "${d.name}" no está en línea.`, status: 409, code: 'DEVICE_OFFLINE' };
    return { transport: new DeviceTransport(d.id, sid), label: `Dispositivo: ${d.name}`, lock: `device:${d.id}` };
  }
  if (e.type === 'pcsc') {
    const s = typeof e.clientId === 'string' ? getSocket(e.clientId) : null;
    if (!s || s.data?.userId !== req.user.id) return { error: 'Lector PC/SC no disponible: solo la aplicación de escritorio puede usarlo.', status: 400 };
    const reader = text(e.reader, 200);
    if (!reader) return { error: 'Elija un lector PC/SC.', status: 400 };
    return { transport: new SocketTransport(s.id, sid, reader), label: `PC/SC: ${reader}`, lock: `pcsc:${s.id}` };
  }
  return { error: 'Codificador inválido (pcsc o device).', status: 400 };
}
