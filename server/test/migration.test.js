// Migraciones de Acreditaciones 1.5.1 sobre una base temporal (nunca server/data). Variables: OMNI_TEST_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-mig-'));
fs.mkdirSync(WORK, { recursive: true });
const dbFile = path.join(WORK, 'migration-test.db');
for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
process.env.DB_FILE = dbFile;
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex');

const { db, migrate, nextSeq, now } = await import('../src/db.js');
const { insertProfile, getRevisionFull, migrateProfilesFull, fullFromRow } = await import('../src/services/profiles.js');
const { defaultConfig, completeKeys } = await import('../src/services/desfire/profile.js');

test('contadores correlativos: se inicializan con el máximo, no se reutilizan y las empresas reciben número', () => {
  migrate();
  assert.equal(db.prepare(`SELECT value FROM meta WHERE key = 'credential_seq'`).get().value, '0');
  // Estado "heredado": acreditaciones con números salteados y empresas sin número.
  const ts = now();
  for (const n of [5, 9]) db.prepare(`INSERT INTO credentials(credential_number, first_name, created_at, updated_at) VALUES (?,?,?,?)`).run(n, `P${n}`, ts, ts);
  for (const name of ['Uno', 'Dos', 'Tres']) db.prepare(`INSERT INTO companies(name, created_at) VALUES (?,?)`).run(name, ts);
  db.prepare(`DELETE FROM meta WHERE key IN ('credential_seq','company_seq')`).run();
  migrate();
  assert.equal(db.prepare(`SELECT value FROM meta WHERE key = 'credential_seq'`).get().value, '9');
  assert.deepEqual(db.prepare('SELECT name, number FROM companies ORDER BY id').all(), [{ name: 'Uno', number: 1 }, { name: 'Dos', number: 2 }, { name: 'Tres', number: 3 }]);
  migrate(); // idempotente
  assert.equal(db.prepare(`SELECT value FROM meta WHERE key = 'credential_seq'`).get().value, '9');
  assert.equal(nextSeq('credential_seq'), 10);
  db.prepare('DELETE FROM credentials WHERE credential_number IN (5, 9)').run();
  assert.equal(nextSeq('credential_seq'), 11); // jamás vuelve atrás
  assert.equal(nextSeq('company_seq'), 4);
});

test('permiso card_reader: Administrador write, resto none', () => {
  const rows = db.prepare(`SELECT r.name, p.level FROM role_permissions p JOIN roles r ON r.id = p.role_id WHERE p.module = 'card_reader'`).all();
  const by = Object.fromEntries(rows.map((r) => [r.name, r.level]));
  assert.equal(by.Administrador, 'write');
  assert.equal(by.Supervisor, 'none');
  assert.equal(by.Operador, 'none');
});

test('perfiles heredados con modo plain/mac pasan a cifrado completo con revisión nueva', () => {
  const mk = (name, comm) => {
    const cfg = defaultConfig();
    cfg.file.comm = comm;
    return insertProfile({ name, ...cfg, keys: completeKeys({}, cfg) }, { active: name === 'A', by: 't' });
  };
  const a = mk('A', 'plain');
  const b = mk('B', 'mac');
  const c = mk('C', 'full');
  db.prepare(`DELETE FROM meta WHERE key = 'desfire_comm_full_v1'`).run();
  assert.equal(migrateProfilesFull(), 2);
  assert.equal(migrateProfilesFull(), 0); // una sola vez
  for (const id of [a, b, c]) assert.equal(JSON.parse(db.prepare('SELECT config FROM desfire_profiles WHERE id = ?').get(id).config).file.comm, 'full');
  assert.equal(db.prepare('SELECT revision FROM desfire_profiles WHERE id = ?').get(a).revision, 2);
  assert.equal(db.prepare('SELECT revision FROM desfire_profiles WHERE id = ?').get(c).revision, 1);
  assert.equal(getRevisionFull(a, 1).file.comm, 'plain'); // la revisión anterior se conserva
  assert.equal(getRevisionFull(a, 2).file.comm, 'full');
  assert.equal(fullFromRow(db.prepare('SELECT * FROM desfire_profiles WHERE id = ?').get(a)).keys.appMaster.length, 32);
});
