// Acceso a datos de los perfiles DESFire (claves cifradas con secrets.js) y respaldo cifrado con contraseña.
import crypto from 'node:crypto';
import { db, now, audit } from '../db.js';
import { encryptSecret, decryptSecret } from '../secrets.js';
import { KEY_SLOTS } from './desfire/profile.js';

const parse = (s) => JSON.parse(s);

/** Perfil completo (config + claves hex) desde la fila. NUNCA devolver esto por la API. */
export function fullFromRow(row) {
  return { name: row.name, ...parse(row.config), keys: parse(decryptSecret(row.keys_enc)) };
}

export const getRow = (id) => db.prepare('SELECT * FROM desfire_profiles WHERE id = ?').get(id);
export const getActiveRow = () => db.prepare('SELECT * FROM desfire_profiles WHERE active = 1').get();

const splitFull = (full) => {
  const { keys, name: _n, ...config } = full;
  return { config, keys };
};

export function saveRevision(profileId, revision, full, by) {
  db.prepare(
    `INSERT OR REPLACE INTO desfire_profile_revisions(profile_id, revision, snapshot_enc, created_at, created_by) VALUES (?,?,?,?,?)`
  ).run(profileId, revision, encryptSecret(JSON.stringify(full)), now(), by ?? null);
}

/** Snapshot completo de una revisión anterior (para regrabar tarjetas con claves previas). */
export function getRevisionFull(profileId, revision) {
  const r = db.prepare('SELECT snapshot_enc FROM desfire_profile_revisions WHERE profile_id = ? AND revision = ?').get(profileId, revision);
  return r ? parse(decryptSecret(r.snapshot_enc)) : null;
}

export function insertProfile(full, { active = false, by = null, revision = 1 } = {}) {
  const { config, keys } = splitFull(full);
  const ts = now();
  const info = db
    .prepare('INSERT INTO desfire_profiles(name, active, revision, config, keys_enc, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
    .run(full.name, active ? 1 : 0, revision, JSON.stringify(config), encryptSecret(JSON.stringify(keys)), ts, ts);
  const id = Number(info.lastInsertRowid);
  saveRevision(id, revision, full, by);
  return id;
}

export function updateProfile(id, full, { bumpRevision = false, by = null } = {}) {
  const row = getRow(id);
  const { config, keys } = splitFull(full);
  const revision = row.revision + (bumpRevision ? 1 : 0);
  db.prepare('UPDATE desfire_profiles SET name = ?, revision = ?, config = ?, keys_enc = ?, updated_at = ? WHERE id = ?').run(
    full.name, revision, JSON.stringify(config), encryptSecret(JSON.stringify(keys)), now(), id
  );
  if (bumpRevision) saveRevision(id, revision, full, by);
  return revision;
}

/**
 * Migración única (marca meta 'desfire_comm_full_v1'): los perfiles con modo de comunicación distinto de "full" pasan a
 * cifrado completo, con una revisión nueva (la anterior se conserva para regrabar tarjetas viejas).
 */
export function migrateProfilesFull() {
  if (db.prepare(`SELECT 1 FROM meta WHERE key = 'desfire_comm_full_v1'`).get()) return 0;
  let changed = 0;
  db.transaction(() => {
    for (const row of db.prepare('SELECT * FROM desfire_profiles').all()) {
      const cfg = parse(row.config);
      if (cfg.file?.comm === 'full') continue;
      cfg.file = { ...(cfg.file ?? {}), comm: 'full' };
      const revision = row.revision + 1;
      db.prepare('UPDATE desfire_profiles SET config = ?, revision = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(cfg), revision, now(), row.id);
      saveRevision(row.id, revision, { name: row.name, ...cfg, keys: parse(decryptSecret(row.keys_enc)) }, 'migración');
      changed++;
    }
    db.prepare(`INSERT INTO meta(key, value) VALUES ('desfire_comm_full_v1', ?)`).run(now());
    if (changed) audit(null, 'desfire_profiles_comm_full', { profiles: changed });
  })();
  return changed;
}

/** ¿Cambió algo que afecta cómo se autentican las tarjetas ya grabadas? (claves, versiones, tipos, AID, diversificación). */
export function crypticChange(a, b) {
  const pick = (f) => JSON.stringify([f.keys, f.picc.currentType, f.picc.newType, f.picc.currentVersion, f.picc.newVersion, f.picc.changeKey,
    f.app.aid, f.app.diversify, f.app.systemId, f.app.keyCount, f.app.versions, f.app.isoFid]);
  return pick(a) !== pick(b);
}

// ---------- respaldo cifrado (scrypt + AES-256-GCM) ----------
const SCRYPT = { N: 2 ** 15, r: 8, p: 1 };
const deriveKey = (password, salt, { N, r, p }) => crypto.scryptSync(password, salt, 32, { N, r, p, maxmem: 256 * N * r });

export function exportBackup(password) {
  const profiles = db.prepare('SELECT * FROM desfire_profiles ORDER BY id').all().map((row) => ({
    full: fullFromRow(row),
    active: !!row.active,
    revision: row.revision,
    revisions: db.prepare('SELECT revision FROM desfire_profile_revisions WHERE profile_id = ? ORDER BY revision').all(row.id)
      .map((r) => ({ revision: r.revision, full: getRevisionFull(row.id, r.revision) })),
  }));
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', deriveKey(password, salt, SCRYPT), iv);
  const aad = Buffer.from('omnicontrol-desfire-backup-v1');
  c.setAAD(aad);
  const data = Buffer.concat([c.update(JSON.stringify({ exportedAt: now(), profiles }), 'utf8'), c.final()]);
  return {
    format: 'omnicontrol-desfire-backup', version: 1, kdf: 'scrypt', ...SCRYPT,
    salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64'),
  };
}

/** Descifra un respaldo. Lanza Error con mensaje en español si la contraseña/archivo no es válido. */
export function openBackup(password, b) {
  if (!b || b.format !== 'omnicontrol-desfire-backup' || b.version !== 1 || b.kdf !== 'scrypt') throw new Error('El archivo no es un respaldo de claves DESFire válido.');
  const { N, r, p } = b;
  if (![N, r, p].every(Number.isInteger) || N < 2 ** 12 || N > 2 ** 17 || (N & (N - 1)) !== 0 || r < 1 || r > 16 || p < 1 || p > 4)
    throw new Error('Parámetros de derivación de clave no admitidos.');
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', deriveKey(password, Buffer.from(b.salt, 'base64'), { N, r, p }), Buffer.from(b.iv, 'base64'));
    d.setAAD(Buffer.from('omnicontrol-desfire-backup-v1'));
    d.setAuthTag(Buffer.from(b.tag, 'base64'));
    const plain = Buffer.concat([d.update(Buffer.from(b.data, 'base64')), d.final()]).toString('utf8');
    return parse(plain);
  } catch {
    throw new Error('Contraseña incorrecta o respaldo dañado.');
  }
}

export { KEY_SLOTS };
