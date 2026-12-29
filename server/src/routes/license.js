// Licencia:
//  GET    /api/license/status    (cualquier usuario)  estado reducido
//  GET    /api/license           (Administrador)      estado completo
//  POST   /api/license/request   (Administrador)      { client, note } → { fileName, content } (.req)
//  POST   /api/license/preview   (Administrador)      { fileName, fileBase64 } → qué trae el .lic, sin guardarlo
//  POST   /api/license           (Administrador)      { fileName, fileBase64 } → carga el .lic (422 si no es válido)
//  DELETE /api/license           (Administrador)      quita la licencia cargada
import { Router } from 'express';
import { audit } from '../db.js';
import { bus } from '../bus.js';
import { requireAdminRole } from '../middleware.js';
import { emitConfigAdmin, emitAll, connectedUserIds } from '../realtime.js';
import { closeAllSip } from '../services/telephony/sipProxy.js';
import { stopControlledBy } from '../services/ptz.js';
import { closeAllWhep } from './whep.js';
import {
  getLicenseStatus, getPublicStatus, previewLicense, installLicense, clearLicense, buildLicenseRequest, MAX_LICENSE_FILE_BYTES,
} from '../license.js';

const router = Router();

const bad = (res, message) => res.status(400).json({ error: 'VALIDATION', message });

// Al bloquearse se corta lo que ya estaba abierto (las salas las quita realtime.js). La grabación no se toca.
bus.on('license:lock', ({ locked }) => {
  if (!locked) return;
  closeAllSip();
  for (const id of connectedUserIds()) stopControlledBy(id);
  return closeAllWhep();
});

// Cambios por el paso del tiempo o por el equipo (revisión horaria).
bus.on('license:changed', () => {
  emitConfigAdmin({ module: 'license', entity: 'license', id: 1, action: 'updated', by: null });
  emitAll('license:status', getPublicStatus());
});

// Estado reducido: cualquier usuario autenticado (franja de aviso de la app).
router.get('/status', (req, res) => res.json(getPublicStatus()));

// Detalle completo: solo Administrador.
router.get('/', requireAdminRole, (req, res) => res.json(getLicenseStatus()));

function announce(req, action) {
  emitConfigAdmin({ module: 'license', entity: 'license', id: 1, action, by: req.user.username });
  emitAll('license:status', getPublicStatus()); // datos no sensibles: la franja se actualiza para todos
}

/** Valida nombre y contenido del .lic enviado. Devuelve { fileName, buf } o responde 400 y devuelve null. */
function readUpload(req, res) {
  const fail = (m) => (bad(res, m), null);
  const fileName = String(req.body?.fileName ?? '').trim();
  if (!fileName) return fail('El archivo de licencia (.lic) es requerido.');
  if (!/\.lic$/i.test(fileName) || /[\\/\0]/.test(fileName) || fileName.length > 120) return fail('El archivo debe tener extensión .lic.');
  const b64 = req.body?.fileBase64;
  if (typeof b64 !== 'string' || b64 === '') return fail('El archivo de licencia (.lic) es requerido.');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return fail('Contenido del archivo inválido.');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length === 0) return fail('El archivo de licencia está vacío.');
  if (buf.length > MAX_LICENSE_FILE_BYTES) return fail('El archivo de licencia supera 64 KB.');
  return { fileName, buf };
}

const text = (v, max) => (v === undefined || v === null ? '' : typeof v === 'string' && v.trim().length <= max ? v.trim() : null);

router.post('/request', requireAdminRole, async (req, res) => {
  const client = text(req.body?.client, 120);
  const note = text(req.body?.note, 500);
  if (client === null) return bad(res, 'El nombre del cliente admite hasta 120 caracteres.');
  if (note === null) return bad(res, 'La nota admite hasta 500 caracteres.');
  const r = await buildLicenseRequest({ client, note });
  if (!r.ok) return res.status(409).json({ error: r.code, message: r.message });
  audit(req.user.id, 'license_request_created', { requestId: r.requestId, fileName: r.fileName, client });
  res.json({ fileName: r.fileName, content: r.content });
});

router.post('/preview', requireAdminRole, async (req, res) => {
  const up = readUpload(req, res);
  if (up) res.json(await previewLicense(up.buf));
});

router.post('/', requireAdminRole, async (req, res) => {
  const up = readUpload(req, res);
  if (!up) return;
  const r = await installLicense({ ...up, username: req.user.username });
  if (!r.ok) {
    audit(req.user.id, 'license_rejected', { fileName: up.fileName, code: r.code, reason: r.message });
    return res.status(r.code === 'MACHINE_UNREADABLE' ? 409 : 422).json({ error: r.code, message: r.message });
  }
  const status = getLicenseStatus();
  audit(req.user.id, 'license_uploaded', {
    fileName: up.fileName, number: r.data.number, client: r.data.client, expiresOn: r.data.expiresOn,
    modules: status.modules.map((m) => m.name), sha256: r.sha256,
  });
  announce(req, 'updated');
  res.status(201).json(status);
});

router.delete('/', requireAdminRole, (req, res) => {
  const cur = getLicenseStatus();
  if (!cur.file) return res.status(404).json({ error: 'NOT_FOUND', message: 'No hay una licencia cargada.' });
  clearLicense();
  audit(req.user.id, 'license_removed', { number: cur.number, fileName: cur.file.name, sha256: cur.file.sha256 });
  announce(req, 'deleted');
  res.json(getLicenseStatus());
});

export default router;
