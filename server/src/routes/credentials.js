// Acreditaciones: empresas, departamentos, zonas, credenciales, perfiles DESFire y grabación de tarjetas.
// Las claves DESFire nunca salen del servidor (salvo "revelar" de un Administrador, con contraseña y auditado).
import express, { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { compare } from '../services/passwordHash.js';
import { db, audit, now, nextSeq } from '../db.js';
import { config } from '../config.js';
import { detectImage } from '../services/mapImage.js';
import { requirePerm, requireAnyPerm, requireAdminRole } from '../middleware.js';
import { emitConfig } from '../realtime.js';
import {
  defaultConfig, validateConfig, validateKeys, completeKeys, maskProfile, toEngineProfile, KEY_SLOTS,
} from '../services/desfire/profile.js';
import { keyFromHex, KEY_TYPES } from '../services/desfire/crypto.js';
import { encodeCardData } from '../services/desfire/layout.js';
import { burnCredential, revokeOnCard, EncodeError, STEPS } from '../services/desfire/encoder.js';
import {
  fullFromRow, getRow, getActiveRow, getRevisionFull, insertProfile, updateProfile, crypticChange, exportBackup, openBackup,
} from '../services/profiles.js';
import { encoderLocks } from '../services/nfcRelay.js';
import { parseEncoder } from '../services/encoderSelect.js';
import { normalizeRun, formatRun, normalizePhone, normalizeEmail } from '../services/run.js';
import { encryptSecret } from '../secrets.js';
import { parseBandColor, effectiveBand } from '../services/bandColors.js';

const router = Router();
const MOD = 'credentials';
const bad = (res, message, status = 400, error = 'VALIDATION') => res.status(status).json({ error, message });
const notFound = (res) => res.status(404).json({ error: 'NOT_FOUND' });
const emit = (req, entity, id, action) => emitConfig({ module: MOD, entity, id, action, by: req.user.username });
const R = requirePerm(MOD, 'read');
const W = requirePerm(MOD, 'write');
/** Fecha de hoy (AAAA-MM-DD) en hora local del servidor. */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const pad6 = (n) => String(n).padStart(6, '0');
const MAX_COMPANY = 65535;
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s) => DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

// =============== Empresas ===============
router.get('/companies', R, (req, res) => {
  res.json(
    db.prepare(`SELECT c.id, c.number, c.name, c.band_color AS bandColor, c.created_at AS createdAt, (SELECT COUNT(*) FROM credentials x WHERE x.company_id = c.id) AS credentials
                FROM companies c ORDER BY c.name COLLATE NOCASE`).all()
  );
});
router.post('/companies', W, (req, res) => {
  const name = text(req.body?.name, 120);
  if (!name) return bad(res, 'El nombre es requerido.');
  const band = parseBandColor(req.body?.bandColor);
  if (band.error) return bad(res, band.error);
  if (db.prepare('SELECT 1 FROM companies WHERE name = ? COLLATE NOCASE').get(name)) return bad(res, 'Ya existe una empresa con ese nombre.', 409, 'DUPLICATE');
  let created;
  try {
    created = db.transaction(() => {
      const number = nextSeq('company_seq');
      if (number > MAX_COMPANY) throw new RangeError('limit');
      const id = Number(db.prepare('INSERT INTO companies(name, number, band_color, created_at) VALUES (?,?,?,?)').run(name, number, band.value ?? null, now()).lastInsertRowid);
      return { id, number };
    })();
  } catch (e) {
    if (e instanceof RangeError) return bad(res, `Se alcanzó el máximo de empresas (${MAX_COMPANY}).`, 409, 'LIMIT');
    throw e;
  }
  audit(req.user.id, 'company_created', { id: created.id, number: created.number, name });
  emit(req, 'company', created.id, 'created');
  res.status(201).json({ id: created.id, number: created.number, name, bandColor: band.value ?? null });
});
router.put('/companies/:id', W, (req, res) => {
  const row = db.prepare('SELECT * FROM companies WHERE id = ?').get(req.params.id);
  if (!row) return notFound(res);
  const name = text(req.body?.name ?? row.name, 120);
  if (!name) return bad(res, 'El nombre es requerido.');
  if (db.prepare('SELECT 1 FROM companies WHERE name = ? COLLATE NOCASE AND id != ?').get(name, row.id)) return bad(res, 'Ya existe una empresa con ese nombre.', 409, 'DUPLICATE');
  const band = parseBandColor(req.body?.bandColor);
  if (band.error) return bad(res, band.error);
  const bandColor = band.value === undefined ? row.band_color : band.value;
  db.prepare('UPDATE companies SET name = ?, band_color = ? WHERE id = ?').run(name, bandColor, row.id);
  audit(req.user.id, 'company_updated', { id: row.id, name });
  emit(req, 'company', row.id, 'updated');
  res.json({ id: row.id, number: row.number, name, bandColor });
});
router.delete('/companies/:id', W, (req, res) => {
  const row = db.prepare('SELECT * FROM companies WHERE id = ?').get(req.params.id);
  if (!row) return notFound(res);
  if (db.prepare('SELECT 1 FROM credentials WHERE company_id = ?').get(row.id)) return bad(res, 'La empresa tiene acreditaciones asociadas.', 409, 'IN_USE');
  db.prepare('DELETE FROM companies WHERE id = ?').run(row.id);
  audit(req.user.id, 'company_deleted', { id: row.id, name: row.name });
  emit(req, 'company', row.id, 'deleted');
  res.json({ ok: true });
});

// =============== Departamentos ===============
router.get('/departments', R, (req, res) => {
  const args = [];
  let where = '';
  if (req.query.companyId) {
    where = 'WHERE d.company_id = ?';
    args.push(Number(req.query.companyId));
  }
  res.json(
    db.prepare(`SELECT d.id, d.company_id AS companyId, d.name, d.band_color AS bandColor, (SELECT COUNT(*) FROM credentials x WHERE x.department_id = d.id) AS credentials
                FROM departments d ${where} ORDER BY d.name COLLATE NOCASE`).all(...args)
  );
});
router.post('/departments', W, (req, res) => {
  const name = text(req.body?.name, 120);
  const companyId = Number(req.body?.companyId);
  if (!name) return bad(res, 'El nombre es requerido.');
  if (!db.prepare('SELECT 1 FROM companies WHERE id = ?').get(companyId)) return bad(res, 'La empresa no existe.');
  const band = parseBandColor(req.body?.bandColor);
  if (band.error) return bad(res, band.error);
  if (db.prepare('SELECT 1 FROM departments WHERE company_id = ? AND name = ? COLLATE NOCASE').get(companyId, name)) return bad(res, 'Ya existe ese departamento en la empresa.', 409, 'DUPLICATE');
  const id = Number(db.prepare('INSERT INTO departments(company_id, name, band_color, created_at) VALUES (?,?,?,?)').run(companyId, name, band.value ?? null, now()).lastInsertRowid);
  audit(req.user.id, 'department_created', { id, companyId, name });
  emit(req, 'department', id, 'created');
  res.status(201).json({ id, companyId, name, bandColor: band.value ?? null });
});
router.put('/departments/:id', W, (req, res) => {
  const row = db.prepare('SELECT * FROM departments WHERE id = ?').get(req.params.id);
  if (!row) return notFound(res);
  const name = text(req.body?.name ?? row.name, 120);
  if (!name) return bad(res, 'El nombre es requerido.');
  if (db.prepare('SELECT 1 FROM departments WHERE company_id = ? AND name = ? COLLATE NOCASE AND id != ?').get(row.company_id, name, row.id)) return bad(res, 'Ya existe ese departamento en la empresa.', 409, 'DUPLICATE');
  const band = parseBandColor(req.body?.bandColor);
  if (band.error) return bad(res, band.error);
  const bandColor = band.value === undefined ? row.band_color : band.value;
  db.prepare('UPDATE departments SET name = ?, band_color = ? WHERE id = ?').run(name, bandColor, row.id);
  audit(req.user.id, 'department_updated', { id: row.id, name });
  emit(req, 'department', row.id, 'updated');
  res.json({ id: row.id, companyId: row.company_id, name, bandColor });
});
router.delete('/departments/:id', W, (req, res) => {
  const row = db.prepare('SELECT * FROM departments WHERE id = ?').get(req.params.id);
  if (!row) return notFound(res);
  if (db.prepare('SELECT 1 FROM credentials WHERE department_id = ?').get(row.id)) return bad(res, 'El departamento tiene acreditaciones asociadas.', 409, 'IN_USE');
  db.prepare('DELETE FROM departments WHERE id = ?').run(row.id);
  audit(req.user.id, 'department_deleted', { id: row.id, name: row.name });
  emit(req, 'department', row.id, 'deleted');
  res.json({ ok: true });
});

// =============== Zonas ===============
const zoneDevices = (zoneId) =>
  db.prepare(`SELECT zd.device_id AS deviceId, d.name AS deviceName, zd.door FROM zone_devices zd JOIN devices d ON d.id = zd.device_id
              WHERE zd.zone_id = ? ORDER BY d.name`).all(zoneId);
const getZone = (id) => {
  const z = db.prepare('SELECT id, number, name, description FROM zones WHERE id = ?').get(id);
  if (!z) return null;
  return { ...z, devices: zoneDevices(z.id), credentials: db.prepare('SELECT COUNT(*) AS n FROM credential_zones WHERE zone_id = ?').get(z.id).n };
};
/** Las credenciales activas con esta zona deben regrabarse (la zona cambió de número o se eliminó). */
const markZoneReburn = (zoneId) =>
  db.prepare(`UPDATE credentials SET status = 'needs_reburn', updated_at = ? WHERE status = 'active' AND id IN (SELECT credential_id FROM credential_zones WHERE zone_id = ?)`).run(now(), zoneId);

function parseZoneDevices(list) {
  if (list === undefined) return { value: undefined };
  if (!Array.isArray(list) || list.length > 200) return { error: 'Lista de dispositivos inválida.' };
  const out = [];
  for (const it of list) {
    const deviceId = Number(it?.deviceId);
    const door = it?.door === undefined || it?.door === null || it?.door === '' ? null : Number(it.door);
    if (!Number.isInteger(deviceId) || (door !== null && (!Number.isInteger(door) || door < 1 || door > 64))) return { error: 'Dispositivo o puerta/salida inválidos.' };
    const dev = db.prepare('SELECT category FROM devices WHERE id = ?').get(deviceId);
    if (!dev || dev.category !== 'access') return { error: 'Solo se pueden asignar dispositivos de Control de Acceso.' };
    if (out.some((o) => o.deviceId === deviceId)) return { error: 'Dispositivo repetido en la zona.' };
    out.push({ deviceId, door });
  }
  return { value: out };
}
const setZoneDevices = (zoneId, list) => {
  db.prepare('DELETE FROM zone_devices WHERE zone_id = ?').run(zoneId);
  const ins = db.prepare('INSERT INTO zone_devices(zone_id, device_id, door) VALUES (?,?,?)');
  for (const d of list) ins.run(zoneId, d.deviceId, d.door);
};

router.get('/zones', R, (req, res) => {
  res.json(db.prepare('SELECT id FROM zones ORDER BY number').all().map((z) => getZone(z.id)));
});
router.post('/zones', W, (req, res) => {
  const b = req.body ?? {};
  let number = b.number === undefined || b.number === '' || b.number === null ? null : Number(b.number);
  if (number === null) {
    const used = new Set(db.prepare('SELECT number FROM zones').all().map((r) => r.number));
    number = 1;
    while (used.has(number)) number++;
  }
  if (!Number.isInteger(number) || number < 1 || number > 256) return bad(res, 'El número de zona debe estar entre 1 y 256.');
  if (db.prepare('SELECT 1 FROM zones WHERE number = ?').get(number)) return bad(res, 'Ya existe una zona con ese número.', 409, 'DUPLICATE');
  const name = text(b.name, 120);
  if (!name) return bad(res, 'El nombre es requerido.');
  const devs = parseZoneDevices(b.devices);
  if (devs.error) return bad(res, devs.error);
  const id = db.transaction(() => {
    const zid = Number(db.prepare('INSERT INTO zones(number, name, description, created_at) VALUES (?,?,?,?)').run(number, name, text(b.description, 500), now()).lastInsertRowid);
    if (devs.value) setZoneDevices(zid, devs.value);
    return zid;
  })();
  audit(req.user.id, 'zone_created', { id, number, name });
  emit(req, 'zone', id, 'created');
  res.status(201).json(getZone(id));
});
router.put('/zones/:id', W, (req, res) => {
  const row = db.prepare('SELECT * FROM zones WHERE id = ?').get(req.params.id);
  if (!row) return notFound(res);
  const b = req.body ?? {};
  const number = b.number === undefined ? row.number : Number(b.number);
  if (!Number.isInteger(number) || number < 1 || number > 256) return bad(res, 'El número de zona debe estar entre 1 y 256.');
  if (db.prepare('SELECT 1 FROM zones WHERE number = ? AND id != ?').get(number, row.id)) return bad(res, 'Ya existe una zona con ese número.', 409, 'DUPLICATE');
  const name = text(b.name ?? row.name, 120);
  if (!name) return bad(res, 'El nombre es requerido.');
  const devs = parseZoneDevices(b.devices);
  if (devs.error) return bad(res, devs.error);
  db.transaction(() => {
    db.prepare('UPDATE zones SET number = ?, name = ?, description = ? WHERE id = ?').run(number, name, b.description === undefined ? row.description : text(b.description, 500), row.id);
    if (devs.value) setZoneDevices(row.id, devs.value);
    if (number !== row.number) markZoneReburn(row.id);
  })();
  audit(req.user.id, 'zone_updated', { id: row.id, number, name });
  emit(req, 'zone', row.id, 'updated');
  if (number !== row.number) emit(req, 'credential', null, 'updated');
  res.json(getZone(row.id));
});
router.delete('/zones/:id', W, (req, res) => {
  const row = db.prepare('SELECT * FROM zones WHERE id = ?').get(req.params.id);
  if (!row) return notFound(res);
  db.transaction(() => {
    markZoneReburn(row.id);
    db.prepare('DELETE FROM zones WHERE id = ?').run(row.id);
  })();
  audit(req.user.id, 'zone_deleted', { id: row.id, number: row.number, name: row.name });
  emit(req, 'zone', row.id, 'deleted');
  emit(req, 'credential', null, 'updated');
  res.json({ ok: true });
});

// Dispositivos de acceso (codificadores) disponibles para grabar.
router.get('/encoders', R, (req, res) => {
  res.json(
    db.prepare(`SELECT id, name, status, kind FROM devices WHERE category = 'access' ORDER BY name COLLATE NOCASE`).all()
      .map((d) => ({ id: d.id, name: d.name, kind: d.kind, online: d.status === 'online' || d.status === 'alarm' }))
  );
});

// =============== Perfiles DESFire ===============
const profileView = (row) => maskProfile(row, JSON.parse(row.config));
const checkPassword = async (req, password) => {
  const u = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  return !!u?.password_hash && (await compare(String(password ?? ''), u.password_hash));
};
const failed = new Map(); // userId -> [timestamps] intentos fallidos de contraseña (revelar/exportar)
function throttled(userId) {
  const now_ = Date.now();
  const list = (failed.get(userId) ?? []).filter((t) => now_ - t < 10 * 60 * 1000);
  failed.set(userId, list);
  return list.length >= 5;
}
/** Cuenta el intento antes de verificar (los pedidos en paralelo no esquivan el freno). Devuelve cómo anularlo si acierta. */
function noteAttempt(userId) {
  const at = Date.now();
  failed.set(userId, [...(failed.get(userId) ?? []), at]);
  return () => {
    const list = failed.get(userId) ?? [];
    const i = list.lastIndexOf(at);
    if (i !== -1) list.splice(i, 1);
  };
}

/** Combina entrada de API con el perfil actual (o por defecto). Devuelve { full } o { error }. */
function buildFull(body, current = null) {
  const baseCfg = current ? (({ keys, name, ...c }) => c)(current) : defaultConfig();
  const r = validateConfig(body, baseCfg);
  if (r.error) return r;
  const name = text(body?.name ?? current?.name, 80);
  if (!name) return { error: 'El nombre es requerido.' };
  const k = validateKeys(body?.keys, r.config);
  if (k.error) return k;
  let keys = { ...(current?.keys ?? {}), ...k.keys };
  if (!current) keys = completeKeys(keys, r.config);
  // Si cambió el tipo de una clave y no se entregó una nueva, se pide explícitamente (o se restablece la actual de fábrica).
  if (current) {
    if (r.config.picc.currentType !== baseCfg.picc.currentType && !k.keys.piccCurrent) keys.piccCurrent = '00'.repeat(KEY_TYPES[r.config.picc.currentType].input);
  }
  const typeOf = { piccCurrent: r.config.picc.currentType, piccNew: r.config.picc.newType, appMaster: 'AES', read: 'AES', write: 'AES' };
  for (const s of KEY_SLOTS) {
    try {
      keyFromHex(typeOf[s], keys[s]);
    } catch {
      return { error: s === 'piccNew' ? 'Cambió el tipo de la nueva clave PICC: genere o ingrese una clave nueva.' : `Falta una clave válida (${s}).` };
    }
  }
  return { full: { name, ...r.config, keys } };
}

router.get('/desfire-profiles', R, (req, res) => {
  res.json(db.prepare('SELECT * FROM desfire_profiles ORDER BY name COLLATE NOCASE').all().map(profileView));
});

router.post('/desfire-profiles/export', requireAdminRole, async (req, res) => {
  const { password, currentPassword } = req.body ?? {};
  if (throttled(req.user.id)) return bad(res, 'Demasiados intentos fallidos. Espere unos minutos.', 429, 'RATE_LIMIT');
  const passed = noteAttempt(req.user.id);
  if (!(await checkPassword(req, currentPassword))) {
    return bad(res, 'Su contraseña actual es incorrecta.', 403, 'FORBIDDEN');
  }
  passed();
  if (typeof password !== 'string' || password.length < 10) return bad(res, 'La contraseña del respaldo debe tener al menos 10 caracteres.');
  const backup = exportBackup(password);
  audit(req.user.id, 'desfire_backup_exported', { profiles: db.prepare('SELECT COUNT(*) AS n FROM desfire_profiles').get().n });
  res.set('Cache-Control', 'no-store').json(backup);
});

router.post('/desfire-profiles/import', requireAdminRole, (req, res) => {
  const { password, backup } = req.body ?? {};
  if (typeof password !== 'string' || !password) return bad(res, 'Ingrese la contraseña del respaldo.');
  let data;
  try {
    data = openBackup(password, backup);
  } catch (e) {
    return bad(res, e.message);
  }
  const imported = [];
  try {
    db.transaction(() => {
      const hadActive = !!getActiveRow();
      let first = true;
      for (const p of data.profiles ?? []) {
        const full = p.full;
        // Revalida todo el perfil (también las claves) antes de aceptarlo.
        const baseCfg = (({ keys, name, ...c }) => c)(full);
        baseCfg.file = { ...(baseCfg.file ?? {}), comm: 'full' }; // respaldos antiguos: el cifrado completo ahora es obligatorio
        const vr = validateConfig(baseCfg, defaultConfig());
        if (vr.error) throw new Error(`Perfil "${full?.name}": ${vr.error}`);
        for (const s of KEY_SLOTS) keyFromHex(s === 'piccCurrent' ? vr.config.picc.currentType : s === 'piccNew' ? vr.config.picc.newType : 'AES', full.keys?.[s]);
        let name = text(full.name, 70) || 'Perfil importado';
        let n = 1;
        const base = name;
        while (db.prepare('SELECT 1 FROM desfire_profiles WHERE name = ? COLLATE NOCASE').get(name)) name = `${base} (importado${n++ > 1 ? ` ${n - 1}` : ''})`;
        const id = insertProfile({ ...full, ...vr.config, name, keys: full.keys }, { active: !hadActive && first && p.active !== false, by: req.user.username, revision: Number(p.revision) || 1 });
        for (const rv of p.revisions ?? []) {
          if (Number.isInteger(rv.revision) && rv.full) {
            db.prepare('INSERT OR REPLACE INTO desfire_profile_revisions(profile_id, revision, snapshot_enc, created_at, created_by) VALUES (?,?,?,?,?)').run(
              id, rv.revision, encryptForRevision(rv.full), now(), req.user.username
            );
          }
        }
        imported.push({ id, name });
        first = false;
      }
    })();
  } catch (e) {
    return bad(res, `Respaldo inválido: ${e.message}`);
  }
  audit(req.user.id, 'desfire_backup_imported', { profiles: imported.map((p) => p.name) });
  emit(req, 'desfire-profile', null, 'created');
  res.status(201).json({ imported });
});

const encryptForRevision = (full) => encryptSecret(JSON.stringify(full));

router.post('/desfire-profiles',requireAdminRole, (req, res) => {
  const r = buildFull(req.body ?? {});
  if (r.error) return bad(res, r.error);
  if (db.prepare('SELECT 1 FROM desfire_profiles WHERE name = ? COLLATE NOCASE').get(r.full.name)) return bad(res, 'Ya existe un perfil con ese nombre.', 409, 'DUPLICATE');
  const first = !getActiveRow();
  const id = insertProfile(r.full, { active: first, by: req.user.username });
  audit(req.user.id, 'desfire_profile_created', { id, name: r.full.name });
  emit(req, 'desfire-profile', id, 'created');
  res.status(201).json(profileView(getRow(id)));
});

router.get('/desfire-profiles/:id', R, (req, res) => {
  const row = getRow(req.params.id);
  if (!row) return notFound(res);
  res.json(profileView(row));
});

router.put('/desfire-profiles/:id', requireAdminRole, (req, res) => {
  const row = getRow(req.params.id);
  if (!row) return notFound(res);
  const cur = fullFromRow(row);
  const r = buildFull(req.body ?? {}, cur);
  if (r.error) return bad(res, r.error);
  if (db.prepare('SELECT 1 FROM desfire_profiles WHERE name = ? COLLATE NOCASE AND id != ?').get(r.full.name, row.id)) return bad(res, 'Ya existe un perfil con ese nombre.', 409, 'DUPLICATE');
  const bump = crypticChange(cur, r.full);
  const revision = updateProfile(row.id, r.full, { bumpRevision: bump, by: req.user.username });
  audit(req.user.id, 'desfire_profile_updated', { id: row.id, name: r.full.name, revision, keysChanged: bump });
  emit(req, 'desfire-profile', row.id, 'updated');
  res.json(profileView(getRow(row.id)));
});

router.delete('/desfire-profiles/:id', requireAdminRole, (req, res) => {
  const row = getRow(req.params.id);
  if (!row) return notFound(res);
  if (row.active) return bad(res, 'No se puede eliminar el perfil activo: active otro primero.', 409, 'IN_USE');
  if (db.prepare('SELECT 1 FROM credentials WHERE profile_id = ?').get(row.id)) return bad(res, 'Hay credenciales grabadas con este perfil: sus claves se perderían y las tarjetas quedarían irrecuperables.', 409, 'IN_USE');
  db.prepare('DELETE FROM desfire_profiles WHERE id = ?').run(row.id);
  audit(req.user.id, 'desfire_profile_deleted', { id: row.id, name: row.name });
  emit(req, 'desfire-profile', row.id, 'deleted');
  res.json({ ok: true });
});

router.post('/desfire-profiles/:id/activate', requireAdminRole, (req, res) => {
  const row = getRow(req.params.id);
  if (!row) return notFound(res);
  db.transaction(() => {
    db.prepare('UPDATE desfire_profiles SET active = 0').run();
    db.prepare('UPDATE desfire_profiles SET active = 1 WHERE id = ?').run(row.id);
  })();
  audit(req.user.id, 'desfire_profile_activated', { id: row.id, name: row.name });
  emit(req, 'desfire-profile', row.id, 'updated');
  res.json(profileView(getRow(row.id)));
});

/** Revela una clave (Administrador + contraseña propia). Auditado; la clave NO se registra. */
router.post('/desfire-profiles/:id/reveal', requireAdminRole, async (req, res) => {
  const row = getRow(req.params.id);
  if (!row) return notFound(res);
  const slot = req.body?.slot;
  if (!KEY_SLOTS.includes(slot)) return bad(res, 'Clave inválida.');
  if (throttled(req.user.id)) return bad(res, 'Demasiados intentos fallidos. Espere unos minutos.', 429, 'RATE_LIMIT');
  const passed = noteAttempt(req.user.id);
  if (!(await checkPassword(req, req.body?.password))) {
    audit(req.user.id, 'desfire_key_reveal_denied', { profileId: row.id, slot });
    return bad(res, 'Contraseña incorrecta.', 403, 'FORBIDDEN');
  }
  passed();
  const full = fullFromRow(row);
  audit(req.user.id, 'desfire_key_revealed', { profileId: row.id, profile: row.name, slot });
  const type = slot === 'piccCurrent' ? full.picc.currentType : slot === 'piccNew' ? full.picc.newType : 'AES';
  res.set('Cache-Control', 'no-store').json({ slot, type, hex: full.keys[slot] });
});

// =============== Credenciales ===============
const SELECT = `SELECT c.*, co.name AS company_name, co.number AS company_number, d.name AS department_name,
  co.band_color AS company_band, d.band_color AS department_band,
  (SELECT COUNT(*) FROM credential_prints p WHERE p.credential_id = c.id) AS print_count,
  (SELECT MAX(p.printed_at) FROM credential_prints p WHERE p.credential_id = c.id) AS last_printed_at FROM credentials c
  LEFT JOIN companies co ON co.id = c.company_id LEFT JOIN departments d ON d.id = c.department_id`;
const zonesOf = (ids) => {
  const map = new Map();
  if (!ids.length) return map;
  const rows = db.prepare(`SELECT cz.credential_id AS cid, z.id, z.number, z.name FROM credential_zones cz JOIN zones z ON z.id = cz.zone_id
    WHERE cz.credential_id IN (${ids.map(() => '?').join(',')}) ORDER BY z.number`).all(...ids);
  for (const r of rows) {
    if (!map.has(r.cid)) map.set(r.cid, []);
    map.get(r.cid).push({ id: r.id, number: r.number, name: r.name });
  }
  return map;
};
function shape(r, zones) {
  const t = today();
  return {
    id: r.id, credentialNumber: r.credential_number, credentialCode: pad6(r.credential_number), firstName: r.first_name, lastNames: r.last_names,
    run: r.run ?? null, runFormatted: r.run ? formatRun(r.run) : null, address: r.address ?? '', phone: r.phone ?? '', email: r.email ?? '',
    companyId: r.company_id, companyName: r.company_name, companyNumber: r.company_number ?? null, departmentId: r.department_id, departmentName: r.department_name,
    validFrom: r.valid_from, validTo: r.valid_to, status: r.status,
    expired: !!r.valid_to && r.valid_to < t, notYetValid: !!r.valid_from && r.valid_from > t,
    cardUid: r.card_uid, issueCounter: r.issue_counter, profileId: r.profile_id, profileRev: r.profile_rev,
    burnedAt: r.burned_at, burnedBy: r.burned_by, encoder: r.encoder, notes: r.notes,
    zones: zones ?? [], zoneIds: (zones ?? []).map((z) => z.id), createdAt: r.created_at, updatedAt: r.updated_at,
    hasPhoto: !!r.photo_mime, photoUpdatedAt: r.photo_mime ? r.photo_updated_at : null,
    bandColor: effectiveBand(r.department_band, r.company_band), printCount: r.print_count ?? 0, lastPrintedAt: r.last_printed_at ?? null,
  };
}

// =============== Foto de perfil ===============
// Archivo en <carpeta de DB_FILE>/credential-photos/<id>.<ext>. Se valida por magic bytes (nunca por el tipo declarado).
export const photosDir = () => path.join(path.dirname(config.dbFile), 'credential-photos');
const PHOTO_MAX = 5 * 1024 * 1024;
const PHOTO_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
const PHOTO_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const photoJson = express.json({ limit: '8mb' });
const photoPath = (id, mime) => path.join(photosDir(), `${Number(id)}.${PHOTO_EXT[mime]}`);
function removePhotoFiles(id) {
  for (const ext of Object.values(PHOTO_EXT)) {
    try {
      fs.rmSync(path.join(photosDir(), `${Number(id)}.${ext}`), { force: true });
    } catch {
      /* ignorar */
    }
  }
}
/** Decodifica el cuerpo ({dataUrl} o {mime, data}). Devuelve { buf, img } o { error: { status, message } }. */
function readPhoto(body) {
  let declared = null;
  let b64;
  if (typeof body?.dataUrl === 'string') {
    const m = /^data:([a-zA-Z0-9.+/-]+);base64,([A-Za-z0-9+/]*={0,2})$/.exec(body.dataUrl);
    if (!m) return { error: { status: 400, message: 'La imagen no es válida.' } };
    [, declared, b64] = m;
  } else if (typeof body?.data === 'string') {
    declared = typeof body.mime === 'string' ? body.mime : null;
    b64 = body.data;
  } else return { error: { status: 400, message: 'La imagen es requerida.' } };
  if (declared && !PHOTO_MIMES.includes(declared.toLowerCase())) return { error: { status: 400, message: 'Formato no permitido: solo JPG, PNG o WebP.' } };
  if (b64.length > Math.ceil((PHOTO_MAX * 4) / 3) + 8) return { error: { status: 413, message: 'La foto supera 5 MB.' } };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return { error: { status: 400, message: 'Contenido de imagen inválido.' } };
  const buf = Buffer.from(b64, 'base64');
  if (buf.length === 0) return { error: { status: 400, message: 'La imagen está vacía.' } };
  if (buf.length > PHOTO_MAX) return { error: { status: 413, message: 'La foto supera 5 MB.' } };
  const img = detectImage(buf);
  if (!img || !PHOTO_MIMES.includes(img.mime)) return { error: { status: 400, message: 'Formato de imagen no soportado: solo JPG, PNG o WebP válidos.' } };
  return { buf, img };
}
const getCred = (id) => {
  const r = db.prepare(`${SELECT} WHERE c.id = ?`).get(id);
  return r ? shape(r, zonesOf([r.id]).get(r.id)) : null;
};

/** Acreditación no revocada que ya tiene ese RUN (distinta de `exceptId`), o undefined. */
const runOwner = (run, exceptId = 0) =>
  db.prepare(`SELECT id, credential_number FROM credentials WHERE run = ? AND status != 'revoked' AND id != ?`).get(run, exceptId);
const dupRunMsg = (o) => `El RUN ya está asignado a la acreditación N° ${pad6(o.credential_number)}.`;

function validateCred(body, cur = null) {
  const b = body ?? {};
  const firstName = text(b.firstName ?? cur?.firstName, 80);
  if (!firstName) return { error: 'El nombre es requerido.' };
  let run = cur?.run ?? null;
  if (b.run !== undefined && b.run !== null && String(b.run).trim() !== '') {
    const r = normalizeRun(b.run);
    if (r.error) return { error: r.error };
    run = r.value;
  } else if (!cur || (b.run !== undefined && cur.run)) {
    return { error: 'El RUN es requerido.' }; // obligatorio al crear; una acreditación con RUN no puede quedar sin él
  }
  const address = text(b.address ?? cur?.address, 200);
  const ph = normalizePhone(b.phone ?? cur?.phone);
  if (ph.error) return { error: ph.error };
  const em = normalizeEmail(b.email ?? cur?.email);
  if (em.error) return { error: em.error };
  const lastNames = text(b.lastNames ?? cur?.lastNames, 120);
  const companyId = b.companyId === undefined ? (cur?.companyId ?? null) : b.companyId === null || b.companyId === '' ? null : Number(b.companyId);
  if (companyId !== null && !db.prepare('SELECT 1 FROM companies WHERE id = ?').get(companyId)) return { error: 'La empresa no existe.' };
  let departmentId = b.departmentId === undefined ? (cur?.departmentId ?? null) : b.departmentId === null || b.departmentId === '' ? null : Number(b.departmentId);
  if (departmentId !== null) {
    const d = db.prepare('SELECT company_id FROM departments WHERE id = ?').get(departmentId);
    if (!d) return { error: 'El departamento no existe.' };
    if (d.company_id !== companyId) return { error: 'El departamento no pertenece a la empresa elegida.' };
  }
  if (companyId === null) departmentId = null;
  const date = (v, cv) => (v === undefined ? (cv ?? null) : v === null || v === '' ? null : String(v));
  const validFrom = date(b.validFrom, cur?.validFrom);
  const validTo = date(b.validTo, cur?.validTo);
  for (const d of [validFrom, validTo]) if (d !== null && !validDate(d)) return { error: 'Fecha de vigencia inválida (AAAA-MM-DD).' };
  if (validFrom && validTo && validFrom > validTo) return { error: 'La vigencia "desde" no puede ser posterior a "hasta".' };
  let zoneIds = cur?.zoneIds ?? [];
  if (b.zoneIds !== undefined) {
    if (!Array.isArray(b.zoneIds) || b.zoneIds.length > 256) return { error: 'Zonas inválidas.' };
    zoneIds = [...new Set(b.zoneIds.map(Number))];
    for (const z of zoneIds) if (!Number.isInteger(z) || !db.prepare('SELECT 1 FROM zones WHERE id = ?').get(z)) return { error: 'Alguna zona no existe.' };
  }
  const notes = text(b.notes ?? cur?.notes, 500);
  return { value: { firstName, lastNames, run, address, phone: ph.value, email: em.value, companyId, departmentId, validFrom, validTo, zoneIds, notes } };
}
const setCredZones = (id, zoneIds) => {
  db.prepare('DELETE FROM credential_zones WHERE credential_id = ?').run(id);
  const ins = db.prepare('INSERT INTO credential_zones(credential_id, zone_id) VALUES (?,?)');
  for (const z of zoneIds) ins.run(id, z);
};

// --- Sesiones de grabación (declaradas aquí porque las rutas /burn/:sid van antes de /:id) ---
const sessions = new Map();
const locks = encoderLocks;
const SESSION_TTL_MS = 10 * 60 * 1000;
const sessionView = (s) => ({
  sid: s.sid, kind: s.kind, credentialId: s.credentialId, status: s.status, steps: s.steps, encoder: s.encoderLabel,
  result: s.result ?? null, error: s.error ?? null, startedAt: s.startedAt, finishedAt: s.finishedAt ?? null,
});

router.get('/burn/:sid', R, (req, res) => {
  const s = sessions.get(req.params.sid);
  if (!s || s.userId !== req.user.id) return notFound(res);
  res.json(sessionView(s));
});
router.delete('/burn/:sid', W, (req, res) => {
  const s = sessions.get(req.params.sid);
  if (!s || s.userId !== req.user.id) return notFound(res);
  s.ac.abort();
  res.json({ ok: true });
});

router.get('/', R, (req, res) => {
  const where = [];
  const args = [];
  const q = text(req.query.q, 80).toLowerCase();
  if (q) {
    // Nombre, N° (con o sin ceros a la izquierda), UID y RUN (con o sin puntos/guion).
    const num = q.replace(/^0+(?=\d)/, '');
    const runQ = q.replace(/[.\-\s]/g, '');
    where.push(`(LOWER(c.first_name || ' ' || c.last_names) LIKE ? OR CAST(c.credential_number AS TEXT) LIKE ? OR LOWER(COALESCE(c.card_uid,'')) LIKE ?
      OR (? != '' AND REPLACE(LOWER(COALESCE(c.run,'')), '-', '') LIKE ?))`);
    args.push(`%${q}%`, `%${num}%`, `%${q}%`, runQ, `%${runQ}%`);
  }
  if (req.query.companyId) {
    where.push('c.company_id = ?');
    args.push(Number(req.query.companyId));
  }
  const st = String(req.query.status ?? '');
  if (['pending', 'active', 'needs_reburn', 'revoked'].includes(st)) {
    where.push('c.status = ?');
    args.push(st);
  } else if (st === 'expired') {
    where.push(`c.valid_to IS NOT NULL AND c.valid_to < ? AND c.status != 'revoked'`);
    args.push(today());
  }
  const rows = db.prepare(`${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.credential_number DESC LIMIT 2000`).all(...args);
  const zm = zonesOf(rows.map((r) => r.id));
  res.json(rows.map((r) => shape(r, zm.get(r.id))));
});

// =============== Impresión de credenciales ===============
// Ajustes de impresión (clave global en la tabla meta). Los lee quien ve Acreditaciones; solo un Administrador los cambia.
const PRINT_CONTACT_KEY = 'credential_print_contact';
const PRINT_CONTACT_MAX = 160;
const getPrintContact = () => db.prepare('SELECT value FROM meta WHERE key = ?').get(PRINT_CONTACT_KEY)?.value ?? '';
router.get('/print-settings', R, (req, res) => {
  res.json({ contact: getPrintContact() });
});
router.put('/print-settings', requireAdminRole, (req, res) => {
  const raw = req.body?.contact;
  if (typeof raw !== 'string') return bad(res, 'El contacto debe ser un texto.');
  const contact = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (contact.length > PRINT_CONTACT_MAX) return bad(res, `El contacto admite hasta ${PRINT_CONTACT_MAX} caracteres.`);
  db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(PRINT_CONTACT_KEY, contact);
  audit(req.user.id, 'credential_print_settings', { contact });
  res.json({ contact });
});

const PRINT_FORMATS = ['cr80', 'a4', 'pdf'];
/** Registra que se imprimieron credenciales (el navegador no puede saber si la impresión salió; lo confirma la persona). */
router.post('/print-log', W, (req, res) => {
  const b = req.body ?? {};
  if (!Array.isArray(b.ids) || b.ids.length < 1 || b.ids.length > 500) return bad(res, 'Indique entre 1 y 500 credenciales.');
  const ids = [...new Set(b.ids.map(Number))];
  if (ids.some((n) => !Number.isInteger(n) || n < 1)) return bad(res, 'Identificadores de credencial inválidos.');
  if (!PRINT_FORMATS.includes(b.format)) return bad(res, 'Formato de impresión inválido.');
  const duplex = b.duplex === true || b.duplex === 1 ? 1 : 0;
  const rows = db.prepare(`SELECT id, credential_number FROM credentials WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY credential_number`).all(...ids);
  if (rows.length !== ids.length) return bad(res, 'Alguna credencial no existe.', 404, 'NOT_FOUND');
  const ts = now();
  const ins = db.prepare('INSERT INTO credential_prints(credential_id, printed_at, printed_by, format, duplex) VALUES (?,?,?,?,?)');
  db.transaction(() => {
    for (const r of rows) ins.run(r.id, ts, req.user.username, b.format, duplex);
  })();
  audit(req.user.id, 'credential_print', { count: rows.length, numbers: rows.map((r) => pad6(r.credential_number)), format: b.format, duplex: !!duplex });
  for (const r of rows) emit(req, 'credential', r.id, 'updated');
  res.status(201).json({ ok: true, count: rows.length, printedAt: ts });
});

router.post('/', W, (req, res) => {
  const v = validateCred(req.body);
  if (v.error) return bad(res, v.error);
  const c = v.value;
  let id;
  try {
    id = db.transaction(() => {
      const dup = runOwner(c.run);
      if (dup) throw Object.assign(new Error(dupRunMsg(dup)), { dupRun: true });
      const number = nextSeq('credential_seq'); // correlativo: nunca se reutiliza, aunque se eliminen acreditaciones
      const ts = now();
      const cid = Number(
        db.prepare(
          `INSERT INTO credentials(credential_number, first_name, last_names, run, address, phone, email, company_id, department_id, valid_from, valid_to, status, notes, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,'pending',?,?,?)`
        ).run(number, c.firstName, c.lastNames, c.run, c.address, c.phone, c.email, c.companyId, c.departmentId, c.validFrom, c.validTo, c.notes, ts, ts).lastInsertRowid
      );
      setCredZones(cid, c.zoneIds);
      return cid;
    })();
  } catch (e) {
    if (e.dupRun) return bad(res, e.message, 409, 'DUPLICATE');
    if (String(e.code).startsWith('SQLITE_CONSTRAINT')) {
      const dup = runOwner(c.run);
      return bad(res, dup ? dupRunMsg(dup) : 'El RUN ya está asignado a otra acreditación.', 409, 'DUPLICATE');
    }
    throw e;
  }
  audit(req.user.id, 'credential_created', { id, number: pad6(getCred(id).credentialNumber), name: `${c.firstName} ${c.lastNames}`.trim() });
  emit(req, 'credential', id, 'created');
  res.status(201).json(getCred(id));
});

router.get('/:id', R, (req, res) => {
  const c = getCred(req.params.id);
  if (!c) return notFound(res);
  res.json(c);
});

router.put('/:id', W, (req, res) => {
  const cur = getCred(req.params.id);
  if (!cur) return notFound(res);
  const v = validateCred(req.body, cur);
  if (v.error) return bad(res, v.error);
  const c = v.value;
  const sameZones = JSON.stringify([...c.zoneIds].sort()) === JSON.stringify([...cur.zoneIds].sort());
  // Datos que viajan en la tarjeta: RUN, empresa, zonas y caducidad (la vigencia "desde" solo la valida la base de datos).
  const cardChanged = !sameZones || c.validTo !== cur.validTo || c.run !== cur.run || c.companyId !== cur.companyId;
  const status = cur.status === 'active' && cardChanged ? 'needs_reburn' : cur.status;
  try {
    db.transaction(() => {
      if (c.run && c.run !== cur.run && cur.status !== 'revoked') {
        const dup = runOwner(c.run, cur.id);
        if (dup) throw Object.assign(new Error(dupRunMsg(dup)), { dupRun: true });
      }
      db.prepare(
        `UPDATE credentials SET first_name=?, last_names=?, run=?, address=?, phone=?, email=?, company_id=?, department_id=?, valid_from=?, valid_to=?, notes=?, status=?, updated_at=? WHERE id=?`
      ).run(c.firstName, c.lastNames, c.run, c.address, c.phone, c.email, c.companyId, c.departmentId, c.validFrom, c.validTo, c.notes, status, now(), cur.id);
      if (!sameZones) setCredZones(cur.id, c.zoneIds);
    })();
  } catch (e) {
    if (e.dupRun) return bad(res, e.message, 409, 'DUPLICATE');
    if (String(e.code).startsWith('SQLITE_CONSTRAINT')) {
      const dup = runOwner(c.run, cur.id);
      return bad(res, dup ? dupRunMsg(dup) : 'El RUN ya está asignado a otra acreditación.', 409, 'DUPLICATE');
    }
    throw e;
  }
  audit(req.user.id, 'credential_updated', { id: cur.id, status, cardChanged });
  emit(req, 'credential', cur.id, 'updated');
  res.json(getCred(cur.id));
});

router.delete('/:id', W, (req, res) => {
  const cur = getCred(req.params.id);
  if (!cur) return notFound(res);
  if (cur.status === 'active' || cur.status === 'needs_reburn')
    return bad(res, 'La credencial tiene una tarjeta grabada: revóquela antes de eliminarla.', 409, 'IN_USE');
  db.prepare('DELETE FROM credentials WHERE id = ?').run(cur.id);
  removePhotoFiles(cur.id);
  audit(req.user.id, 'credential_deleted', { id: cur.id, number: pad6(cur.credentialNumber) });
  emit(req, 'credential', cur.id, 'deleted');
  res.json({ ok: true });
});

router.put('/:id/photo', W, photoJson, (req, res) => {
  const cur = getCred(req.params.id);
  if (!cur) return notFound(res);
  const r = readPhoto(req.body);
  if (r.error) return bad(res, r.error.message, r.error.status, r.error.status === 413 ? 'FILE_TOO_LARGE' : 'VALIDATION');
  const dest = photoPath(cur.id, r.img.mime);
  const tmp = `${dest}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.mkdirSync(photosDir(), { recursive: true });
    fs.writeFileSync(tmp, r.buf);
    removePhotoFiles(cur.id); // otras extensiones de una foto anterior
    fs.renameSync(tmp, dest);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    console.error('[credentials] no se pudo guardar la foto:', e.message);
    return res.status(500).json({ error: 'INTERNAL', message: 'No se pudo guardar la foto.' });
  }
  db.prepare('UPDATE credentials SET photo_mime = ?, photo_updated_at = ? WHERE id = ?').run(r.img.mime, now(), cur.id);
  audit(req.user.id, 'credential_photo_set', { id: cur.id });
  emit(req, 'credential', cur.id, 'updated');
  res.json(getCred(cur.id));
});

// También la leen quienes ven el panel "Accesos en tiempo real" (access, maps).
router.get('/:id/photo', requireAnyPerm(['credentials', 'card_reader', 'access', 'maps']),(req, res) => {
  const row = db.prepare('SELECT photo_mime, photo_updated_at FROM credentials WHERE id = ?').get(req.params.id);
  if (!row?.photo_mime || !PHOTO_EXT[row.photo_mime]) return notFound(res);
  const etag = `"${req.params.id}-${crypto.createHash('sha1').update(String(row.photo_updated_at)).digest('hex').slice(0, 12)}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'private, no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  if (req.headers['if-none-match'] === etag) return res.status(304).end();
  let buf;
  try {
    buf = fs.readFileSync(photoPath(req.params.id, row.photo_mime));
  } catch {
    return notFound(res);
  }
  res.setHeader('Content-Type', row.photo_mime);
  res.setHeader('Content-Length', buf.length);
  res.end(buf);
});

router.delete('/:id/photo', W, (req, res) => {
  const cur = getCred(req.params.id);
  if (!cur) return notFound(res);
  removePhotoFiles(cur.id);
  db.prepare('UPDATE credentials SET photo_mime = NULL, photo_updated_at = NULL WHERE id = ?').run(cur.id);
  audit(req.user.id, 'credential_photo_delete', { id: cur.id });
  emit(req, 'credential', cur.id, 'updated');
  res.json(getCred(cur.id));
});

router.get('/:id/burns', R, (req, res) => {
  if (!db.prepare('SELECT 1 FROM credentials WHERE id = ?').get(req.params.id)) return notFound(res);
  res.json(
    db.prepare(`SELECT id, ts, user, op, encoder, uid, result, error_step AS errorStep, error FROM credential_burns WHERE credential_id = ? ORDER BY id DESC LIMIT 200`).all(req.params.id)
  );
});

router.get('/:id/access-events', R, (req, res) => {
  if (!db.prepare('SELECT 1 FROM credentials WHERE id = ?').get(req.params.id)) return notFound(res);
  res.json(
    db.prepare(`SELECT e.id, e.ts, e.device_id AS deviceId, d.name AS deviceName, e.card_uid AS cardUid, e.credential_number AS credentialNumber, e.granted, e.reason
                FROM access_card_events e LEFT JOIN devices d ON d.id = e.device_id WHERE e.credential_id = ? ORDER BY e.id DESC LIMIT 200`)
      .all(req.params.id).map((r) => ({ ...r, granted: !!r.granted }))
  );
});

router.post('/:id/reactivate', W, (req, res) => {
  const cur = getCred(req.params.id);
  if (!cur) return notFound(res);
  if (cur.status !== 'revoked') return bad(res, 'La credencial no está revocada.', 409, 'CONFLICT');
  const dup = cur.run ? runOwner(cur.run, cur.id) : null;
  if (dup) return bad(res, dupRunMsg(dup), 409, 'DUPLICATE');
  db.prepare(`UPDATE credentials SET status = 'pending', card_uid = NULL, updated_at = ? WHERE id = ?`).run(now(), cur.id);
  audit(req.user.id, 'credential_reactivated', { id: cur.id });
  emit(req, 'credential', cur.id, 'updated');
  res.json(getCred(cur.id));
});

// =============== Grabación / revocación ===============
/** Perfil activo + historial (revisión con que se grabó antes la tarjeta) como perfiles de motor. */
function loadEngine(cred) {
  const row = getActiveRow();
  if (!row) return null;
  const profile = toEngineProfile(fullFromRow(row));
  const history = [];
  if (cred.profileId && cred.profileRev && !(cred.profileId === row.id && cred.profileRev === row.revision)) {
    const snap = getRevisionFull(cred.profileId, cred.profileRev);
    if (snap) history.push(toEngineProfile(snap));
  }
  return { row, profile, history, config: JSON.parse(row.config) };
}

function startOperation(req, res, kind) {
  const cred = getCred(req.params.id);
  if (!cred) return notFound(res);
  if (kind === 'burn' && cred.status === 'revoked') return bad(res, 'La credencial está revocada: reactívela para grabarla.', 409, 'REVOKED');
  if (kind === 'burn' && !cred.run) return bad(res, 'La acreditación no tiene RUN: edítela e ingrese el RUN antes de grabar la tarjeta.');
  const eng = loadEngine(cred);
  if (!eng) return bad(res, 'No hay un perfil DESFire activo. Un Administrador debe configurarlo en Acreditaciones > Configuración DESFire.', 409, 'NO_PROFILE');
  const sid = crypto.randomBytes(8).toString('hex');
  const enc = parseEncoder(req, sid);
  if (enc.error) return bad(res, enc.error, enc.status, enc.code ?? 'VALIDATION');
  if (locks.has(enc.lock)) return bad(res, 'Ese codificador está ocupado con otra grabación.', 409, 'BUSY');
  locks.add(enc.lock);

  const s = {
    sid, kind, credentialId: cred.id, userId: req.user.id, status: 'running', steps: [], encoderLabel: enc.label,
    startedAt: now(), ac: new AbortController(),
  };
  sessions.set(sid, s);
  const progress = (e) => {
    const cur = s.steps.find((x) => x.step === e.step);
    if (cur) Object.assign(cur, { status: e.status, message: e.message ?? cur.message });
    else s.steps.push({ step: e.step, label: STEPS[e.step] ?? e.step, status: e.status, message: e.message ?? '' });
  };
  const issue = (cred.issueCounter + 1) % 256;
  const stamp = cred.updatedAt;
  const user = req.user.username;
  const userId = req.user.id;

  (async () => {
    let outcome = { result: 'error', uid: null, step: null, error: null };
    try {
      const abort = new Promise((_, rej) => s.ac.signal.addEventListener('abort', () => rej(new EncodeError('cancel', 'Operación cancelada.'))));
      let run;
      if (kind === 'burn') {
        const payload = encodeCardData({
          siteCode: eng.config.siteCode, credentialNumber: cred.credentialNumber, issueCounter: issue,
          run: cred.run, companyNumber: cred.companyNumber ?? 0, expiry: cred.validTo, zones: cred.zones.map((z) => z.number),
        });
        run = burnCredential({ transport: enc.transport, profile: eng.profile, history: eng.history, payload, progress, signal: s.ac.signal });
      } else {
        run = revokeOnCard({ transport: enc.transport, profile: eng.profile, history: eng.history, progress, signal: s.ac.signal });
      }
      run.catch(() => {});
      const r = await Promise.race([run, abort]);
      outcome = { result: 'ok', uid: r.uid, step: null, error: null };
      s.result = { uid: r.uid, version: r.version ?? null, appCreated: r.appCreated ?? null, keysChanged: r.keysChanged ?? null, randomUidSet: r.randomUidSet ?? null, deleted: r.deleted ?? null, issueCounter: kind === 'burn' ? issue : null,
        // Resumen de lo grabado en la tarjeta (solo números; sin claves).
        written: kind === 'burn' ? {
          credentialNumber: cred.credentialNumber, credentialCode: pad6(cred.credentialNumber), run: cred.run, runFormatted: formatRun(cred.run),
          companyNumber: cred.companyNumber ?? 0, companyName: cred.companyName ?? null, zones: cred.zones.map((z) => z.number), expiry: cred.validTo ?? null,
        } : null };
      s.status = 'done';
      db.transaction(() => {
        const fresh = db.prepare('SELECT updated_at FROM credentials WHERE id = ?').get(cred.id);
        if (!fresh) return;
        if (kind === 'burn') {
          const edited = fresh.updated_at !== stamp;
          db.prepare(
            `UPDATE credentials SET status = ?, card_uid = ?, issue_counter = ?, profile_id = ?, profile_rev = ?, burned_at = ?, burned_by = ?, encoder = ?, updated_at = ? WHERE id = ?`
          ).run(edited ? 'needs_reburn' : 'active', r.uid, issue, eng.row.id, eng.row.revision, now(), user, enc.label, now(), cred.id);
          // Una tarjeta física solo puede tener una identidad: la credencial anterior con ese UID queda revocada.
          const others = db.prepare(`SELECT id FROM credentials WHERE card_uid = ? AND id != ? AND status != 'revoked'`).all(r.uid, cred.id);
          for (const o of others) {
            db.prepare(`UPDATE credentials SET status = 'revoked', card_uid = NULL, updated_at = ? WHERE id = ?`).run(now(), o.id);
            audit(userId, 'credential_card_reassigned', { id: o.id, newCredential: cred.id });
          }
        } else {
          db.prepare(`UPDATE credentials SET status = 'revoked', card_uid = NULL, updated_at = ? WHERE id = ?`).run(now(), cred.id);
        }
      })();
    } catch (e) {
      s.status = 'error';
      const step = e instanceof EncodeError ? e.step : (s.steps.find((x) => x.status === 'running')?.step ?? null);
      s.error = { step, stepLabel: STEPS[step] ?? step, message: e.message };
      if (step) progress({ step, status: 'error', message: e.message });
      outcome = { result: step === 'cancel' ? 'cancelled' : 'error', uid: null, step, error: e.message };
    } finally {
      s.finishedAt = now();
      await enc.transport.end?.().catch?.(() => {});
      locks.delete(enc.lock);
      try {
        db.prepare('INSERT INTO credential_burns(credential_id, ts, user, op, encoder, uid, result, error_step, error) VALUES (?,?,?,?,?,?,?,?,?)').run(
          cred.id, now(), user, kind, enc.label, outcome.uid, outcome.result, outcome.step, outcome.error
        );
      } catch {
        /* la credencial pudo eliminarse */
      }
      audit(userId, kind === 'burn' ? 'credential_burn' : 'credential_revoke_card', { id: cred.id, encoder: enc.label, result: outcome.result, step: outcome.step });
      emitConfig({ module: MOD, entity: 'credential', id: cred.id, action: 'updated', by: user });
      setTimeout(() => sessions.delete(sid), SESSION_TTL_MS).unref?.();
    }
  })();

  res.status(202).json({ sid });
}

router.post('/:id/burn', W, (req, res) => startOperation(req, res, 'burn'));

router.post('/:id/revoke', W, (req, res) => {
  const cred = getCred(req.params.id);
  if (!cred) return notFound(res);
  if (req.body?.wipeCard) return startOperation(req, res, 'revoke');
  db.prepare(`UPDATE credentials SET status = 'revoked', updated_at = ? WHERE id = ?`).run(now(), cred.id);
  db.prepare('INSERT INTO credential_burns(credential_id, ts, user, op, encoder, uid, result) VALUES (?,?,?,?,?,?,?)').run(cred.id, now(), req.user.username, 'revoke', null, cred.cardUid, 'ok');
  audit(req.user.id, 'credential_revoked', { id: cred.id, wipeCard: false });
  emit(req, 'credential', cred.id, 'updated');
  res.json(getCred(cred.id));
});

export default router;
