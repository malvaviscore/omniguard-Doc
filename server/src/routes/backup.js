// Respaldo cifrado: ajustes, ejecución, lista y descarga. Solo Administrador (funciona también con la licencia vencida).
import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { db, audit, now } from '../db.js';
import { requireAdminRole } from '../middleware.js';
import { compare } from '../services/passwordHash.js';
import { emitConfigAdmin } from '../realtime.js';
import { getRecordingsRoot } from '../services/diskMonitor.js';
import { startBackup, backupStatus, listBackups, backupAlert } from '../services/backup/backup.js';
import {
  getBackupSettings, readState, patchState, setPassword, checkDestination, defaultDir, dataDir, sameDisk, MIN_PASSWORD,
} from '../services/backup/settings.js';

const router = Router();
router.use(requireAdminRole);

const bad = (res, message, error = 'VALIDATION', status = 400) => res.status(status).json({ error, message });

function view() {
  const state = readState();
  const s = getBackupSettings(state);
  const warnings = [];
  if (sameDisk(s.dir, dataDir())) warnings.push('La carpeta de destino está en el mismo disco que los datos: si el disco falla se pierden ambos.');
  if (process.platform === 'win32')
    warnings.push('El servicio se ejecuta con la cuenta LocalService: no puede entrar en carpetas de red que pidan usuario.');
  return {
    ...s,
    defaultDir: defaultDir(),
    status: backupStatus(),
    lastOk: state.lastOk ?? null,
    lastError: state.lastError ?? null,
    alert: backupAlert(state),
    warnings,
    minPassword: MIN_PASSWORD,
  };
}

router.get('/', (req, res) => res.json(view()));

router.put('/settings', async (req, res) => {
  const b = req.body ?? {};
  const cur = getBackupSettings();
  const changed = [];
  const patch = {};

  if (b.time !== undefined) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.time))) return bad(res, 'La hora debe tener el formato HH:MM.');
    if (b.time !== cur.time) changed.push('time');
    patch.time = String(b.time);
  }
  if (b.dir !== undefined) {
    const d = checkDestination(b.dir, await getRecordingsRoot());
    if (d.error) return bad(res, d.error);
    if (d.dir !== cur.dir) changed.push('dir');
    patch.dir = d.dir === defaultDir() ? '' : d.dir;
  }
  const password = typeof b.password === 'string' ? b.password : '';
  if (password) {
    if (password.length < MIN_PASSWORD || password.length > 200) return bad(res, `La contraseña de respaldo debe tener al menos ${MIN_PASSWORD} caracteres.`);
    if (password !== b.passwordRepeat) return bad(res, 'Las contraseñas de respaldo no coinciden.');
    if (b.acknowledged !== true) return bad(res, 'Marque «Entiendo que si la olvido no se puede recuperar».');
    const u = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    if (!u?.password_hash || !(await compare(String(b.currentPassword ?? ''), u.password_hash)))
      return bad(res, 'Su contraseña actual es incorrecta.', 'INVALID_CURRENT_PASSWORD', 403);
  }
  const willBeConfigured = cur.configured || !!password;
  if (b.enabled !== undefined) {
    if (b.enabled && !willBeConfigured) return bad(res, 'Defina primero la contraseña de respaldo.');
    if (!!b.enabled !== cur.enabled) changed.push('enabled');
    patch.enabled = !!b.enabled;
  }
  if (password) {
    await setPassword(password);
    changed.push('password');
  }
  // Al activar o cambiar la hora, el diario cuenta desde ahora (no se ejecuta por una hora ya pasada).
  if (changed.includes('time') || changed.includes('enabled')) {
    patch.scheduledAt = now();
    patch.enabledAt = now();
  }
  patchState(patch);
  if (changed.length) {
    const s = getBackupSettings();
    audit(req.user.id, 'backup_settings_updated', { changed, dir: s.dir, time: s.time, enabled: s.enabled });
    emitConfigAdmin({ module: 'backup', entity: 'backup', id: 1, action: 'updated', by: req.user.username });
  }
  res.json(view());
});

router.post('/test-folder', async (req, res) => {
  const d = checkDestination(req.body?.dir, await getRecordingsRoot());
  if (d.error) return bad(res, d.error);
  const file = path.join(d.dir, `omniguard-prueba-${crypto.randomBytes(8).toString('hex')}.tmp`);
  try {
    fs.mkdirSync(d.dir, { recursive: true });
    const data = crypto.randomBytes(32);
    fs.writeFileSync(file, data, { flag: 'wx' });
    try {
      if (!fs.readFileSync(file).equals(data)) throw new Error('lo leído no coincide con lo escrito');
    } finally {
      fs.rmSync(file, { force: true });
    }
  } catch (e) {
    const why = e.code === 'EACCES' || e.code === 'EPERM' ? 'el servicio no tiene permiso' : e.message;
    return bad(res, `No se puede usar la carpeta: ${why}.`, 'FOLDER_ERROR', 422);
  }
  res.json({ ok: true, dir: d.dir, sameDisk: sameDisk(d.dir, dataDir()) });
});

router.post('/run', (req, res) => {
  if (!getBackupSettings().configured) return bad(res, 'El respaldo no está configurado.', 'NOT_CONFIGURED', 409);
  if (!startBackup({ kind: 'manual', userId: req.user.id }).started) return bad(res, 'Ya hay un respaldo en curso.', 'BUSY', 409);
  res.status(202).json(view());
});

router.get('/files', (req, res) => res.json(listBackups()));

router.get('/files/:name', async (req, res) => {
  // El nombre se valida contra la lista: no se arma ninguna ruta con datos sin comprobar.
  const item = listBackups().find((f) => f.name === req.params.name);
  if (!item) return res.status(404).json({ error: 'NOT_FOUND' });
  const full = path.join(getBackupSettings().dir, item.name);
  res.set({
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(item.size),
    'Content-Disposition': `attachment; filename="${item.name}"`,
    'Cache-Control': 'no-store',
  });
  audit(req.user.id, 'backup_downloaded', { file: item.name, size: item.size });
  try {
    await pipeline(fs.createReadStream(full), res);
  } catch {
    res.destroy();
  }
});

export default router;
