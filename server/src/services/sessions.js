// Revocación de sesiones de un usuario: sube su versión (las sesiones web guardan la versión con la que ingresaron),
// borra sus tokens de escritorio y desconecta sus sockets. `keep` conserva únicamente la sesión o el token que hizo el cambio.
import { db } from '../db.js';
import { revokeUserTokens } from '../tokens.js';
import { disconnectUserSockets } from '../realtime.js';
import { closeUserSip } from './telephony/sipProxy.js';

export function revokeSessions(userId, { keepTokenId = null, keepSid = null } = {}) {
  const id = Number(userId);
  db.prepare('UPDATE users SET session_version = session_version + 1 WHERE id = ?').run(id);
  revokeUserTokens(id, keepTokenId);
  disconnectUserSockets(id, { keepTokenId, keepSid });
  closeUserSip(id, { keepSid });
  return db.prepare('SELECT session_version AS v FROM users WHERE id = ?').get(id)?.v ?? 0;
}
