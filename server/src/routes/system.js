// Salud del sistema para la franja de avisos (disco para todos; cifras, respaldo y puertos solo para Administradores) y
// configuración de seguridad (solo rol Administrador): certificados HTTPS y roles con segundo factor obligatorio.
import express, { Router } from 'express';
import { db, audit } from '../db.js';
import { requireAdminRole } from '../middleware.js';
import { isAdminUser } from '../perms.js';
import { diskMonitor } from '../services/diskMonitor.js';
import { backupAlert } from '../services/backup/backup.js';
import { getBackupSettings, readState } from '../services/backup/settings.js';
import { tlsManager, redirectEnabled, setRedirect, CertError } from '../services/tls/index.js';
import { portsStatus } from '../services/listeners.js';

const router = Router();

router.get('/health', (req, res) => {
  const out = diskMonitor.health();
  if (isAdminUser(req.user)) {
    const state = readState();
    const s = getBackupSettings(state);
    out.disks = diskMonitor.disks();
    out.backup = { configured: s.configured, enabled: s.enabled, lastOk: state.lastOk ?? null, lastError: state.lastError ?? null, alert: backupAlert(state) };
    const { https, http } = portsStatus();
    const cert = tlsManager.status();
    out.https = { ...https, notAfter: cert.notAfter, source: cert.source };
    out.http = http;
  }
  res.json(out);
});

const tlsView = (req) => {
  const { https, http } = portsStatus();
  return { ...tlsManager.status(req.hostname === 'localhost' ? '' : req.hostname), ...https, redirectHttp: redirectEnabled(), http };
};

router.get('/tls', requireAdminRole, (req, res) => res.json(tlsView(req)));

router.put('/tls', requireAdminRole, (req, res) => {
  if (typeof req.body?.redirectHttp !== 'boolean') return res.status(400).json({ error: 'VALIDATION', message: 'Falta el valor de la redirección.' });
  if (req.body.redirectHttp !== redirectEnabled()) {
    setRedirect(req.body.redirectHttp);
    audit(req.user.id, 'tls_redirect_changed', { enabled: req.body.redirectHttp });
  }
  res.json(tlsView(req));
});

router.post('/tls/custom', requireAdminRole, express.json({ limit: '256kb' }), async (req, res) => {
  try {
    const r = await tlsManager.installCustom(req.body);
    audit(req.user.id, 'tls_custom_installed', { format: req.body.format, names: r.names, notAfter: r.notAfter });
    res.json(tlsView(req));
  } catch (e) {
    if (e instanceof CertError) return res.status(400).json({ error: 'VALIDATION', message: e.message });
    throw e;
  }
});

router.delete('/tls/custom', requireAdminRole, async (req, res) => {
  if (await tlsManager.removeCustom()) audit(req.user.id, 'tls_custom_removed', {});
  res.json(tlsView(req));
});

const policy = () => ({
  roles: db.prepare('SELECT id, name, totp_required AS required FROM roles ORDER BY id').all().map((r) => ({ ...r, required: !!r.required })),
});

router.get('/totp-policy', requireAdminRole, (req, res) => res.json(policy()));

router.put('/totp-policy', requireAdminRole, (req, res) => {
  const ids = req.body?.roleIds;
  const roles = policy().roles;
  if (!Array.isArray(ids) || ids.some((id) => !roles.some((r) => r.id === id))) return res.status(400).json({ error: 'VALIDATION', message: 'Rol inválido.' });
  db.transaction(() => {
    for (const r of roles) db.prepare('UPDATE roles SET totp_required = ? WHERE id = ?').run(ids.includes(r.id) ? 1 : 0, r.id);
  })();
  audit(req.user.id, 'totp_policy_changed', { roles: roles.filter((r) => ids.includes(r.id)).map((r) => r.name) });
  res.json(policy());
});

export default router;
