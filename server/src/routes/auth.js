import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { clientIp } from '../clientIp.js';
import { db, audit, now } from '../db.js';
import { config } from '../config.js';
import { sessionAuth, passwordGate, totpGate } from '../middleware.js';
import { cookieNameFor } from '../services/webSession.js';
import { closeSessionSip } from '../services/telephony/sipProxy.js';
import { totpInfo, totpDetails, isEnabled, isRequired, consumeCode, matchStep, newSecret, otpauthUri, qrDataUri, enableTotp, removeTotp, regenerateRecovery, createChallengeStore } from '../services/totp.js';
import { loadAccess, isAdminUser } from '../perms.js';
import { enabledModules } from '../services/modules.js';
import { createToken, verifyToken, revokeToken, bearerFrom } from '../tokens.js';
import { loginThrottle, createLoginThrottle } from '../services/loginThrottle.js';
import { compare, hash, isBusy } from '../services/passwordHash.js';
import { checkPassword } from '../services/passwordPolicy.js';
import { revokeSessions } from '../services/sessions.js';

const router = Router();
const DUMMY_HASH = await hash('dummy-password', config.bcryptCost);
// Freno propio para códigos: acertar la contraseña no lo reinicia, solo un código correcto.
const codeThrottle = createLoginThrottle();
const challenges = createChallengeStore();
const pendingSetups = new Map(); // userId -> { secret, exp }
const SETUP_TTL_MS = 10 * 60 * 1000;

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.loginRateMax,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(clientIp(req)),
  message: { error: 'TOO_MANY_ATTEMPTS' },
});

const publicUser = (u) => {
  const access = u.roles && u.permissions ? u : loadAccess(u.id);
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    roles: access.roles,
    permissions: access.permissions,
    privileges: access.privileges,
    modules: enabledModules(), // opcionales activos (la interfaz oculta lo demás)
    operator: access.operator,
    capabilities: { operate: access.operator, manageOperatorPasswords: !!access.manageOperatorPasswords },
    mustChangePassword: !!u.mustChangePassword,
    totp: totpInfo(u.id),
  };
};

/**
 * Cuenta el intento en el freno de fuerza bruta. Si hay que esperar responde 429 y devuelve null (no se comprueba nada).
 */
function throttle(req, res, username, limiter = loginThrottle) {
  // Cola de verificación llena: se avisa antes de contar el intento.
  if (limiter === loginThrottle && isBusy()) {
    res.status(503).json({ error: 'BUSY', message: 'El servidor está ocupado. Intente de nuevo en unos segundos.' });
    return null;
  }
  const t = limiter.begin(username, clientIp(req));
  if (t.allowed) return t;
  res.set('Retry-After', String(t.retryAfterSec));
  res.status(429).json({
    error: 'TOO_MANY_ATTEMPTS',
    message: `Demasiados intentos. Espere ${t.retryAfterSec} segundos.`,
    retryAfterSec: t.retryAfterSec,
  });
  return null;
}

/** Se audita una sola vez, al empezar la espera (los rechazos durante la espera no se registran). */
function auditThrottled(req, attempt, userId, username) {
  if (attempt.enteredWait) audit(userId, 'login_throttled', { username: String(username).slice(0, 64), ip: clientIp(req), seconds: attempt.enteredWait });
}

/** Valida usuario/contraseña (misma lógica para web y escritorio). Devuelve la fila de usuario o null. */
async function checkCredentials(req, attempt, extraAudit = {}) {
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  const row = db
    .prepare(
      `SELECT u.*, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.username = ?`
    )
    .get(username);

  let ok = false;
  if (row && row.active) {
    if (row.password_hash == null) {
      // Solo `admin` puede estar sin contraseña (instalación nueva): entra con ella en blanco y debe cambiarla.
      ok = row.username === 'admin' && row.must_change_password === 1 && password === '';
    } else if (password !== '') {
      ok = await compare(password, row.password_hash);
    }
  } else {
    // mitiga diferencias de tiempo
    await compare(password, DUMMY_HASH);
  }

  if (!ok) {
    audit(row?.id ?? null, 'login_failed', { username, ip: clientIp(req), ...extraAudit });
    auditThrottled(req, attempt, row?.id ?? null, username);
    return null;
  }
  loginThrottle.success(attempt.ticket);
  return row;
}

const userView = (row) => publicUser({ id: row.id, username: row.username, role: row.role, mustChangePassword: row.must_change_password === 1 });
const userRow = (id) => db.prepare('SELECT u.*, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').get(id);

/** Ingreso de escritorio completo: token Bearer. `totpAware` = false marca el token como de un cliente anterior. */
function finishDesktop(req, res, row, { deviceName, totpAware }, extra = {}) {
  db.prepare('UPDATE users SET last_login = ? WHERE id = ?').run(now(), row.id);
  const { token } = createToken(row.id, deviceName, 'desktop', { legacy: !totpAware });
  audit(row.id, 'login_ok', { username: row.username, ip: clientIp(req), client: 'desktop', deviceName });
  res.json({ token, user: userView(row), ...extra });
}

/** Ingreso web completo: sesión nueva. */
function finishWeb(req, res, row, extra = {}) {
  db.prepare('UPDATE users SET last_login = ? WHERE id = ?').run(now(), row.id);
  audit(row.id, 'login_ok', { username: row.username, ip: clientIp(req) });
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'SESSION_ERROR' });
    req.session.userId = row.id;
    req.session.sessionVersion = row.session_version;
    req.session.save((err2) => {
      if (err2) return res.status(500).json({ error: 'SESSION_ERROR' });
      res.json({ user: userView(row), ...extra });
    });
  });
}

/** Con segundo factor activo responde el reto (o el aviso de cliente antiguo) y devuelve true. */
function secondStep(req, res, row, kind, data = {}) {
  if (!isEnabled(row.id)) return false;
  if (req.body?.totp !== true) {
    audit(row.id, 'totp_failed', { username: row.username, ip: clientIp(req), reason: 'client_outdated' });
    res.status(403).json({ error: 'TOTP_CLIENT_OUTDATED', message: 'Su usuario usa segundo factor y esta versión de la aplicación no lo admite. Actualice OmniGuard.' });
    return true;
  }
  const challenge = challenges.create({ ...data, userId: row.id, version: row.session_version, ip: clientIp(req), kind });
  res.json({ totpRequired: true, challenge, expiresIn: challenges.ttlSec });
  return true;
}

// Login de la app de escritorio: devuelve un token Bearer (las cookies SameSite no viajan desde la app).
router.post('/desktop/login', loginLimiter, async (req, res) => {
  const deviceName = String(req.body?.deviceName ?? '').trim().slice(0, 80) || 'Escritorio';
  const attempt = throttle(req, res, req.body?.username);
  if (!attempt) return;
  const row = await checkCredentials(req, attempt, { client: 'desktop', deviceName });
  if (!row) return res.status(401).json({ error: 'INVALID_CREDENTIALS' });
  if (secondStep(req, res, row, 'desktop', { deviceName })) return;
  finishDesktop(req, res, row, { deviceName, totpAware: req.body?.totp === true });
});

router.post('/desktop/logout', (req, res) => {
  const token = bearerFrom(req);
  const t = token && verifyToken(token);
  if (!t) return res.status(401).json({ error: 'UNAUTHENTICATED' });
  revokeToken(token);
  audit(t.userId, 'logout', { client: 'desktop' });
  res.json({ ok: true });
});

router.post('/login', loginLimiter, async (req, res) => {
  const attempt = throttle(req, res, req.body?.username);
  if (!attempt) return;
  const row = await checkCredentials(req, attempt);
  if (!row) return res.status(401).json({ error: 'INVALID_CREDENTIALS' });
  if (secondStep(req, res, row, 'web')) return;
  finishWeb(req, res, row);
});

// Segundo paso del ingreso: código TOTP o de recuperación.
router.post('/login/totp', loginLimiter, (req, res) => {
  const origin = req.headers.origin;
  const fromDesktop = !!origin && config.desktopOrigins.includes(origin);
  const id = String(req.body?.challenge ?? '');
  // Un reto web no se completa desde el origen del escritorio ni uno de escritorio desde una página web.
  const ch = challenges.get(id, { ip: clientIp(req), accepts: (kind) => (kind === 'web' ? !fromDesktop : !origin || fromDesktop) });
  const row = ch && userRow(ch.userId);
  if (!row || !row.active || row.session_version !== ch.version || !isEnabled(row.id)) {
    return res.status(401).json({ error: 'CHALLENGE_EXPIRED', message: 'El ingreso venció. Vuelva a escribir su usuario y contraseña.' });
  }
  const attempt = throttle(req, res, row.username, codeThrottle);
  if (!attempt) return;
  const r = consumeCode(row.id, req.body?.code);
  if (!r.ok) {
    challenges.fail(id);
    audit(row.id, 'totp_failed', { username: row.username, ip: clientIp(req) });
    auditThrottled(req, attempt, row.id, row.username);
    return res.status(401).json({ error: 'INVALID_CODE', message: 'El código no es válido.' });
  }
  codeThrottle.success(attempt.ticket);
  challenges.delete(id);
  const extra = {};
  if (r.recovery) {
    audit(row.id, 'totp_recovery_used', { username: row.username, ip: clientIp(req), left: r.left });
    extra.recoveryCodesLeft = r.left;
  }
  if (ch.kind === 'desktop') return finishDesktop(req, res, row, { deviceName: ch.deviceName, totpAware: true }, extra);
  finishWeb(req, res, row, extra);
});

router.post('/logout', (req, res) => {
  const uid = req.session?.userId;
  const sid = req.sessionID;
  req.session.destroy(() => {
    if (uid) audit(uid, 'logout');
    closeSessionSip(sid);
    res.clearCookie(cookieNameFor(req));
    res.json({ ok: true });
  });
});

router.get('/me', sessionAuth, (req, res) => res.json({ user: publicUser(req.user) }));

// ---------------------------------------------------------------------------------------------------------------------
// Segundo factor del propio usuario
// ---------------------------------------------------------------------------------------------------------------------
const own = [sessionAuth, passwordGate, totpGate];

/** Comprueba la contraseña actual con el freno de fuerza bruta; si falla ya respondió. */
async function checkOwnPassword(req, res) {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  const password = String(req.body?.password ?? '');
  const attempt = throttle(req, res, row.username);
  if (!attempt) return null;
  if (password !== '' && row.password_hash != null && (await compare(password, row.password_hash))) {
    loginThrottle.success(attempt.ticket);
    return row;
  }
  auditThrottled(req, attempt, row.id, row.username);
  res.status(400).json({ error: 'INVALID_CURRENT_PASSWORD', message: 'La contraseña actual es incorrecta.' });
  return null;
}

/** Contraseña + código vigente (para regenerar o desactivar). Con error ya respondió. */
async function checkPasswordAndCode(req, res) {
  if (!isEnabled(req.user.id)) return void res.status(409).json({ error: 'TOTP_NOT_ENABLED', message: 'No tiene el segundo factor activado.' });
  const row = await checkOwnPassword(req, res);
  if (!row) return null;
  const attempt = throttle(req, res, row.username, codeThrottle);
  if (!attempt) return null;
  const r = consumeCode(row.id, req.body?.code);
  if (!r.ok) {
    audit(row.id, 'totp_failed', { username: row.username, ip: clientIp(req) });
    auditThrottled(req, attempt, row.id, row.username);
    return void res.status(400).json({ error: 'INVALID_CODE', message: 'El código no es válido.' });
  }
  codeThrottle.success(attempt.ticket);
  if (r.recovery) audit(row.id, 'totp_recovery_used', { username: row.username, ip: clientIp(req), left: r.left });
  return row;
}

router.get('/totp', own, (req, res) => res.json(totpDetails(req.user.id)));

router.post('/totp/setup', own, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  // Con segundo factor activo solo se puede cambiar de teléfono: contraseña + código vigente (o de recuperación).
  const replace = isEnabled(req.user.id);
  if (replace && !String(req.body?.code ?? '').trim())
    return res.status(409).json({ error: 'TOTP_ALREADY_ENABLED', message: 'El segundo factor ya está activado.' });
  const row = replace ? await checkPasswordAndCode(req, res) : await checkOwnPassword(req, res);
  if (!row) return;
  const secret = newSecret();
  pendingSetups.set(row.id, { secret, replace, exp: Date.now() + SETUP_TTL_MS });
  const otpauth = otpauthUri(row.username, secret);
  res.json({ secret, otpauth, qr: qrDataUri(otpauth) });
});

router.post('/totp/enable', own, (req, res) => {
  res.set('Cache-Control', 'no-store');
  const uid = req.user.id;
  const pending = pendingSetups.get(uid);
  if (isEnabled(uid) && !pending?.replace) return res.status(409).json({ error: 'TOTP_ALREADY_ENABLED', message: 'El segundo factor ya está activado.' });
  if (!pending || pending.exp <= Date.now()) {
    return res.status(400).json({ error: 'TOTP_SETUP_EXPIRED', message: 'El alta venció. Empiece de nuevo.' });
  }
  const step = matchStep(pending.secret, req.body?.code);
  if (step === null) return res.status(400).json({ error: 'INVALID_CODE', message: 'El código no es válido.' });
  const recoveryCodes = enableTotp(uid, pending.secret, step);
  pendingSetups.delete(uid);
  const viaToken = req.tokenId != null;
  const version = revokeSessions(uid, { keepTokenId: req.tokenId ?? null, keepSid: viaToken ? null : req.sessionID });
  audit(uid, 'totp_enabled', { username: req.user.username });
  if (viaToken) return res.json({ recoveryCodes });
  req.session.sessionVersion = version;
  req.session.save((err) => (err ? res.status(500).json({ error: 'SESSION_ERROR' }) : res.json({ recoveryCodes })));
});

router.post('/totp/recovery-codes', own, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const row = await checkPasswordAndCode(req, res);
  if (!row) return;
  const recoveryCodes = regenerateRecovery(row.id);
  audit(row.id, 'totp_codes_regenerated', { username: row.username });
  res.json({ recoveryCodes });
});

router.post('/totp/disable', own, async (req, res) => {
  if (isRequired(req.user.id)) {
    return res.status(409).json({ error: 'TOTP_REQUIRED_BY_ROLE', message: 'Su rol exige el segundo factor: no se puede desactivar.' });
  }
  const row = await checkPasswordAndCode(req, res);
  if (!row) return;
  removeTotp(row.id);
  audit(row.id, 'totp_disabled', { username: row.username });
  res.json({ ok: true });
});

router.post('/change-password', sessionAuth, passwordGate, totpGate, async (req, res) => {
  const currentPassword = String(req.body?.currentPassword ?? '');
  const newPassword = String(req.body?.newPassword ?? '');
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);

  const weak = checkPassword(newPassword, { username: row.username, isAdmin: isAdminUser(req.user) });
  if (weak) return res.status(400).json({ error: 'WEAK_PASSWORD', message: weak });
  const attempt = throttle(req, res, row.username);
  if (!attempt) return;
  let okCurrent;
  // Sin contraseña (primer ingreso de admin) la "contraseña actual" es la vacía.
  if (row.password_hash == null) okCurrent = row.username === 'admin' && currentPassword === '';
  else okCurrent = currentPassword !== '' && (await compare(currentPassword, row.password_hash));
  if (okCurrent) loginThrottle.success(attempt.ticket);
  if (!okCurrent) {
    audit(row.id, 'password_change_failed', 'contraseña actual incorrecta');
    auditThrottled(req, attempt, row.id, row.username);
    return res.status(400).json({ error: 'INVALID_CURRENT_PASSWORD', message: 'La contraseña actual es incorrecta.' });
  }
  if (newPassword === currentPassword) {
    return res.status(400).json({ error: 'SAME_PASSWORD', message: 'La nueva contraseña debe ser distinta de la actual.' });
  }
  const newHash = await hash(newPassword, config.bcryptCost);
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(newHash, row.id);
  // Cierra las demás sesiones, tokens y conexiones; se conserva solo la que hizo el cambio.
  const viaToken = req.tokenId != null;
  const version = revokeSessions(row.id, { keepTokenId: req.tokenId ?? null, keepSid: viaToken ? null : req.sessionID });
  audit(row.id, 'password_changed', { username: row.username });
  if (viaToken) return res.json({ ok: true });
  req.session.sessionVersion = version;
  req.session.save((err) => (err ? res.status(500).json({ error: 'SESSION_ERROR' }) : res.json({ ok: true })));
});

export default router;
