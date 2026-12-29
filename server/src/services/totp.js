// Segundo factor TOTP (RFC 6238: SHA-1, 6 dígitos, 30 s, ventana ±1), códigos de recuperación de un solo uso, plazo de
// alta por rol y retos de ingreso en memoria. La clave TOTP se guarda cifrada y los códigos solo como HMAC.
import crypto from 'node:crypto';
import qrcode from 'qrcode-generator';
import { db, now } from '../db.js';
import { config } from '../config.js';
import { encryptSecret, decryptSecret } from '../secrets.js';

export const PERIOD = 30;
export const DIGITS = 6;
export const DEADLINE_MS = 7 * 24 * 60 * 60 * 1000;
export const RECOVERY_COUNT = 10;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I/L
const RECOVERY_KEY = crypto.createHmac('sha256', config.sessionSecret).update('omniguard-recovery-v1').digest();

export function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of buf) {
    value = ((value << 8) | b) & 0xffffff;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const c of String(text).toUpperCase().replace(/[\s=-]/g, '')) {
    const i = B32.indexOf(c);
    if (i === -1) throw new Error('Base32 inválido');
    value = ((value << 5) | i) & 0xffffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const newSecret = () => base32Encode(crypto.randomBytes(20));

export function totpCode(key, step, digits = DIGITS) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', key).update(counter).digest();
  const off = h[h.length - 1] & 0x0f;
  return String((h.readUInt32BE(off) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}

/** Paso de tiempo al que corresponde el código (ventana ±1), o null. Comparación en tiempo constante. */
export function matchStep(secretB32, code, at = Date.now()) {
  const c = String(code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const key = base32Decode(secretB32);
  const step = Math.floor(at / 1000 / PERIOD);
  let found = null;
  for (const s of [step - 1, step, step + 1]) {
    if (crypto.timingSafeEqual(Buffer.from(totpCode(key, s)), Buffer.from(c)) && found === null) found = s;
  }
  return found;
}

export const otpauthUri = (username, secret) =>
  `otpauth://totp/${encodeURIComponent(`OmniGuard:${username}`)}?secret=${secret}&issuer=OmniGuard&algorithm=SHA1&digits=${DIGITS}&period=${PERIOD}`;

export function qrDataUri(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return `data:image/svg+xml;base64,${Buffer.from(qr.createSvgTag({ cellSize: 5, margin: 20, scalable: true })).toString('base64')}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Estado por usuario
// ---------------------------------------------------------------------------------------------------------------------
const row = (userId) => db.prepare('SELECT * FROM user_totp WHERE user_id = ?').get(userId);
export const isEnabled = (userId) => !!row(userId);
export const isRequired = (userId) =>
  !!db.prepare('SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? AND r.totp_required = 1 LIMIT 1').get(userId);

/** { enabled, required, deadline, mustSetup }. El plazo de 7 días se fija una sola vez, la primera vez que hace falta. */
export function totpInfo(userId, at = Date.now()) {
  const enabled = isEnabled(userId);
  const required = isRequired(userId);
  let deadline = null;
  if (required && !enabled) {
    db.prepare('UPDATE users SET totp_deadline = ? WHERE id = ? AND totp_deadline IS NULL').run(new Date(at + DEADLINE_MS).toISOString(), userId);
    deadline = db.prepare('SELECT totp_deadline AS d FROM users WHERE id = ?').get(userId)?.d ?? null;
  }
  return { enabled, required, deadline, mustSetup: !!deadline && Date.parse(deadline) <= at };
}

export function totpDetails(userId) {
  const r = row(userId);
  return {
    enabled: !!r,
    required: isRequired(userId),
    enabledAt: r?.enabled_at ?? null,
    recoveryCodesLeft: r ? recoveryLeft(userId) : 0,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Códigos de recuperación
// ---------------------------------------------------------------------------------------------------------------------
const normalize = (s) => String(s ?? '').replace(/[\s-]/g, '').toUpperCase();
const hashRecovery = (code) => crypto.createHmac('sha256', RECOVERY_KEY).update(normalize(code)).digest('hex');
/** Tres grupos de 5 (≈ 74 bits). */
const recoveryCode = () =>
  Array.from({ length: 3 }, () => Array.from({ length: 5 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('')).join('-');

export const recoveryLeft = (userId) =>
  db.prepare('SELECT COUNT(*) AS n FROM totp_recovery WHERE user_id = ? AND used_at IS NULL').get(userId).n;

export function regenerateRecovery(userId) {
  const codes = Array.from({ length: RECOVERY_COUNT }, recoveryCode);
  db.transaction(() => {
    db.prepare('DELETE FROM totp_recovery WHERE user_id = ?').run(userId);
    const ins = db.prepare('INSERT INTO totp_recovery(user_id, code_hash) VALUES (?, ?)');
    for (const c of codes) ins.run(userId, hashRecovery(c));
  })();
  return codes;
}

/** Alta confirmada. `step` es el paso del código usado para confirmar: ese código ya no sirve. Devuelve los códigos. */
export function enableTotp(userId, secretB32, step) {
  return db.transaction(() => {
    db.prepare('INSERT OR REPLACE INTO user_totp(user_id, secret_enc, enabled_at, last_step) VALUES (?,?,?,?)').run(userId, encryptSecret(secretB32), now(), step);
    return regenerateRecovery(userId);
  })();
}

export function removeTotp(userId) {
  db.transaction(() => {
    db.prepare('DELETE FROM totp_recovery WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM user_totp WHERE user_id = ?').run(userId);
  })();
}

/**
 * Comprueba y consume un código (TOTP o de recuperación) de un usuario con alta.
 * El paso TOTP usado se guarda con un UPDATE condicional: el mismo código no sirve dos veces.
 */
export function consumeCode(userId, code, at = Date.now()) {
  const r = row(userId);
  if (!r) return { ok: false };
  if (/^\s*\d{3}\s?\d{3}\s*$/.test(String(code ?? ''))) {
    let step = null;
    try {
      step = matchStep(decryptSecret(r.secret_enc), code, at);
    } catch {
      console.error('[2fa] no se pudo descifrar una clave TOTP (¿cambió el secreto del servidor?)');
    }
    if (step === null) return { ok: false };
    return { ok: db.prepare('UPDATE user_totp SET last_step = ? WHERE user_id = ? AND last_step < ?').run(step, userId, step).changes === 1 };
  }
  const text = normalize(code);
  if (text.length < 10 || text.length > 40) return { ok: false };
  const used = db
    .prepare('UPDATE totp_recovery SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL')
    .run(now(), userId, hashRecovery(text)).changes;
  return used === 1 ? { ok: true, recovery: true, left: recoveryLeft(userId) } : { ok: false };
}

// ---------------------------------------------------------------------------------------------------------------------
// Retos de ingreso (entre la contraseña y el código)
// ---------------------------------------------------------------------------------------------------------------------
export function createChallengeStore({ now: clock = Date.now, ttlMs = 5 * 60 * 1000, attempts = 5, max = 10000 } = {}) {
  const map = new Map();
  return {
    ttlSec: ttlMs / 1000,
    create(data) {
      for (const [k, v] of map) if (v.exp <= clock() || map.size >= max) map.delete(k);
      const id = crypto.randomBytes(32).toString('base64url');
      map.set(id, { ...data, exp: clock() + ttlMs, left: attempts });
      return id;
    },
    /** El reto, solo si sigue vigente y coincide la IP y el tipo de cliente. */
    get(id, { ip, accepts }) {
      const c = map.get(String(id ?? ''));
      if (!c) return null;
      if (c.exp <= clock()) {
        map.delete(id);
        return null;
      }
      return c.ip === ip && accepts(c.kind) ? c : null;
    },
    fail(id) {
      const c = map.get(id);
      if (c && --c.left <= 0) map.delete(id);
    },
    delete: (id) => map.delete(id),
  };
}
