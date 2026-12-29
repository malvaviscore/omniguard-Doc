// Lista de comprobación de seguridad (1.22.1), de solo lectura. Igual que el resto de la pantalla Seguridad: solo Administrador.
import { Router } from 'express';
import { db } from '../db.js';
import { requireAdminRole, ADMIN } from '../middleware.js';
import { diskMonitor } from '../services/diskMonitor.js';
import { backupAlert } from '../services/backup/backup.js';
import { getBackupSettings, readState } from '../services/backup/settings.js';
import { tlsManager } from '../services/tls/index.js';
import { portsStatus } from '../services/listeners.js';

const router = Router();

const item = (id, label, ok, detail, view) => ({ id, label, status: ok ? 'ok' : 'warn', detail, view });
const names = (list) => `${list.slice(0, 5).join(', ')}${list.length > 5 ? ` y ${list.length - 5} más` : ''}`;

function adminPassword() {
  const a = db.prepare(`SELECT active, password_hash AS hash, must_change_password AS must FROM users WHERE username = 'admin'`).get();
  const ok = !a || !a.active || (a.hash != null && a.must === 0);
  return item('admin_password', 'Contraseña de admin', ok, ok ? 'La cuenta admin tiene una contraseña propia.' : 'La cuenta admin todavía no tiene una contraseña propia.', 'users');
}

function adminTotp() {
  const missing = db
    .prepare(
      `SELECT DISTINCT u.username FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
       WHERE u.active = 1 AND r.name = ? AND NOT EXISTS (SELECT 1 FROM user_totp t WHERE t.user_id = u.id) ORDER BY u.username`
    )
    .all(ADMIN)
    .map((r) => r.username);
  return item('admin_totp', 'Segundo factor de administradores', !missing.length,
    missing.length ? `Sin segundo factor: ${names(missing)}.` : 'Todos los administradores activos usan segundo factor.', 'security');
}

function https() {
  const { https: port } = portsStatus();
  const cert = tlsManager.status();
  const problems = [];
  if (!port.listening) problems.push(port.enabled ? (port.error ?? (port.starting ? 'HTTPS está iniciando' : 'HTTPS no está abierto')) : 'HTTPS está desactivado');
  if (!cert.notAfter) problems.push('no hay certificado');
  else if (Date.parse(cert.notAfter) <= Date.now()) problems.push('el certificado está vencido');
  problems.push(...cert.warnings);
  return item('https', 'HTTPS y certificado', !problems.length,
    problems.length ? `${problems.join(' ').replace(/\.$/, '')}.` : 'HTTPS está activo y el certificado está vigente.', 'security');
}

function backup() {
  const state = readState();
  const s = getBackupSettings(state);
  const alert = backupAlert(state);
  let detail = 'El respaldo automático está activo y tiene al menos una ejecución correcta.';
  if (!s.configured) detail = 'El respaldo no está configurado.';
  else if (!s.enabled) detail = 'El respaldo automático está desactivado.';
  else if (!state.lastOk) detail = 'Todavía no hay ninguna ejecución correcta del respaldo.';
  else if (alert === 'failed') detail = 'El último intento de respaldo falló.';
  else if (alert === 'stale') detail = 'Hace más de 48 horas que no hay un respaldo correcto.';
  return item('backup', 'Respaldo', s.enabled && !!state.lastOk && !alert, detail, 'backup');
}

function disk() {
  const disks = diskMonitor.disks();
  const { level } = diskMonitor.health();
  const ok = disks.length > 0 && level === 'normal';
  const detail = !disks.length ? 'Todavía no hay una lectura del espacio en disco.'
    : level === 'normal' ? 'El espacio libre está por encima del umbral de aviso.'
      : level === 'critical' ? 'El disco está casi lleno.' : 'El espacio libre está por debajo del umbral de aviso.';
  return item('disk_space', 'Espacio en disco', ok, detail, null);
}

// ONVIF exige contraseña; RTSP directo, solo si la cámara tiene usuario.
function cameraPasswords() {
  const missing = db
    .prepare(`SELECT name FROM cameras WHERE (password IS NULL OR password = '') AND (protocol = 'onvif' OR COALESCE(username, '') != '') ORDER BY name COLLATE NOCASE`)
    .all()
    .map((r) => r.name);
  return item('camera_passwords', 'Contraseñas de cámaras', !missing.length,
    missing.length ? `Sin contraseña: ${names(missing)}.` : 'Ninguna cámara que la requiera está sin contraseña.', 'cfg-video');
}

router.get('/checklist', requireAdminRole, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ items: [adminPassword(), adminTotp(), https(), backup(), disk(), cameraPasswords()] });
});

export default router;
