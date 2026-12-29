import crypto from 'node:crypto';
import { db, now } from './db.js';

// Tokens Bearer de la app de escritorio. Solo se guarda el hash SHA-256; el token en claro se muestra una vez.
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const RENEW_AFTER_MS = 60 * 60 * 1000; // renueva la expiración por uso, como mucho una vez por hora
const MAX_PER_USER = 20;

const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');
const inFuture = (ms) => new Date(Date.now() + ms).toISOString();

export function createToken(userId, name = '', kind = 'desktop', { legacy = false } = {}) {
  const token = crypto.randomBytes(32).toString('base64url');
  const ts = now();
  db.prepare('DELETE FROM api_tokens WHERE expires_at < ?').run(ts);
  // Limita tokens por usuario: se descartan los menos usados.
  const extra = db.prepare('SELECT COUNT(*) AS n FROM api_tokens WHERE user_id = ?').get(userId).n - (MAX_PER_USER - 1);
  if (extra > 0) {
    db.prepare(
      `DELETE FROM api_tokens WHERE id IN (
         SELECT id FROM api_tokens WHERE user_id = ? ORDER BY COALESCE(last_used_at, created_at) ASC LIMIT ?)`
    ).run(userId, extra);
  }
  const info = db
    .prepare('INSERT INTO api_tokens(user_id, token_hash, kind, name, created_at, last_used_at, expires_at, legacy_client) VALUES (?,?,?,?,?,?,?,?)')
    .run(userId, hash(token), kind, String(name).slice(0, 80), ts, ts, inFuture(TTL_MS), legacy ? 1 : 0);
  return { token, id: Number(info.lastInsertRowid) };
}

/** Devuelve {id, userId, legacy} si el token es válido y no expiró (renueva por uso), o null. */
export function verifyToken(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
  const row = db.prepare('SELECT id, user_id, last_used_at, expires_at, legacy_client FROM api_tokens WHERE token_hash = ?').get(hash(token));
  if (!row) return null;
  const ts = now();
  if (row.expires_at <= ts) {
    db.prepare('DELETE FROM api_tokens WHERE id = ?').run(row.id);
    return null;
  }
  if (!row.last_used_at || Date.parse(row.last_used_at) < Date.now() - RENEW_AFTER_MS) {
    db.prepare('UPDATE api_tokens SET last_used_at = ?, expires_at = ? WHERE id = ?').run(ts, inFuture(TTL_MS), row.id);
  }
  return { id: row.id, userId: row.user_id, legacy: !!row.legacy_client };
}

export const revokeToken = (token) => db.prepare('DELETE FROM api_tokens WHERE token_hash = ?').run(hash(token)).changes;

/** Revoca todos los tokens de un usuario (salvo exceptId, si se indica). */
export const revokeUserTokens = (userId, exceptId = null) =>
  db.prepare('DELETE FROM api_tokens WHERE user_id = ? AND id != ?').run(userId, exceptId ?? -1).changes;

/** Extrae el token de "Authorization: Bearer <token>". undefined si no hay cabecera Bearer. */
export function bearerFrom(req) {
  const h = req.headers?.authorization;
  if (typeof h !== 'string') return undefined;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(h);
  return m ? m[1] : undefined;
}
