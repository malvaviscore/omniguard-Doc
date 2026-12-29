// Reglas de decisión de acceso (evaluate) sobre una base temporal (nunca server/data). Variables: OMNI_TEST_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-dec-'));
fs.mkdirSync(WORK, { recursive: true });
const dbFile = path.join(WORK, 'decision-unit.db');
for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
process.env.DB_FILE = dbFile;
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex');

const { db, migrate, now } = await import('../src/db.js');
const { evaluate, localToday, CARD_REASONS, handleCardEvent } = await import('../src/services/accessDecision.js');
const { encodeCardData, encodeCardDataV1, decodeCardData, dateToUnix } = await import('../src/services/desfire/layout.js');

migrate();
const UID = '04A1B2C3D4E5F6';
let deviceId;
let credId;

test('preparación', () => {
  const ts = now();
  deviceId = Number(db.prepare(`INSERT INTO devices(name, category, mqtt_username, mqtt_password_hash, created_at) VALUES ('Lector', 'access', 'u1', 'x', ?)`).run(ts).lastInsertRowid);
  const zone = Number(db.prepare(`INSERT INTO zones(number, name, created_at) VALUES (3, 'Z3', ?)`).run(ts).lastInsertRowid);
  db.prepare('INSERT INTO zone_devices(zone_id, device_id) VALUES (?,?)').run(zone, deviceId);
  const co = Number(db.prepare(`INSERT INTO companies(name, number, created_at) VALUES ('ACME', 4, ?)`).run(ts).lastInsertRowid);
  credId = Number(
    db.prepare(
      `INSERT INTO credentials(credential_number, first_name, run, company_id, valid_to, status, card_uid, issue_counter, created_at, updated_at)
       VALUES (12, 'Ana', '12345678-5', ?, '2099-12-31', 'active', ?, 3, ?, ?)`
    ).run(co, UID, ts, ts).lastInsertRowid
  );
  db.prepare('INSERT INTO credential_zones(credential_id, zone_id) VALUES (?,?)').run(credId, zone);
  for (const r of ['run_no_coincide', 'empresa_no_coincide']) assert.ok(CARD_REASONS.includes(r));
});

const v2 = (over = {}) => decodeCardData(encodeCardData({ siteCode: 1, credentialNumber: 12, issueCounter: 3, run: '12345678-5', companyNumber: 4, expiry: '2099-12-31', zones: [3], ...over }));
const decide = (data) => evaluate(deviceId, { data, uid: UID });

test('tarjeta v2 correcta: acceso autorizado', () => {
  const r = decide(v2());
  assert.equal(r.granted, true, r.reason);
  assert.equal(r.reason, 'acceso_autorizado');
});

test('tarjeta v1 (formato antiguo): tarjeta_desactualizada', () => {
  const v1 = decodeCardData(encodeCardDataV1({ siteCode: 1, credentialNumber: 12, issueCounter: 3, validFrom: dateToUnix('2026-01-01'), validTo: dateToUnix('2099-12-31', true), zones: [3] }));
  assert.equal(v1.version, 1);
  const r = decide(v1);
  assert.equal(r.granted, false);
  assert.equal(r.reason, 'tarjeta_desactualizada');
});

test('RUN, empresa, emisión y zonas distintos', () => {
  assert.equal(decide(v2({ run: '11111111-1' })).reason, 'run_no_coincide');
  assert.equal(decide(v2({ companyNumber: 5 })).reason, 'empresa_no_coincide');
  assert.equal(decide(v2({ companyNumber: 0 })).reason, 'empresa_no_coincide');
  assert.equal(decide(v2({ issueCounter: 2 })).reason, 'tarjeta_desactualizada');
  assert.equal(decide(v2({ zones: [4] })).reason, 'fuera_de_zona');
  assert.equal(decide(v2({ zones: [] })).reason, 'fuera_de_zona');
});

test('caducidad de la tarjeta: hasta el fin del día local', () => {
  const t = localToday();
  const day = (off) => {
    const d = new Date();
    d.setDate(d.getDate() + off);
    return localToday(d).date;
  };
  assert.equal(decide(v2({ expiry: t.date })).granted, true);
  assert.equal(decide(v2({ expiry: day(1) })).granted, true);
  assert.equal(decide(v2({ expiry: day(-1) })).reason, 'vencida');
  assert.equal(decide(v2({ expiry: null })).granted, true); // sin caducidad en la tarjeta: manda la base
  db.prepare(`UPDATE credentials SET valid_to = ? WHERE id = ?`).run(day(-1), credId);
  assert.equal(decide(v2()).reason, 'vencida');
  db.prepare(`UPDATE credentials SET valid_to = '2099-12-31' WHERE id = ?`).run(credId);
});

test('credencial sin empresa: la tarjeta lleva empresa 0', () => {
  db.prepare('UPDATE credentials SET company_id = NULL WHERE id = ?').run(credId);
  assert.equal(decide(v2({ companyNumber: 0 })).granted, true);
  assert.equal(decide(v2({ companyNumber: 4 })).reason, 'empresa_no_coincide');
});

test("puerta bloqueada: se deniega con 'puerta_bloqueada' sin leer la tarjeta", async () => {
  assert.ok(CARD_REASONS.includes('puerta_bloqueada'));
  db.prepare(`UPDATE devices SET door_mode = 'locked' WHERE id = ?`).run(deviceId);
  const ev = await handleCardEvent(deviceId, { card: { uid: UID }, reader: 1 });
  assert.equal(ev.granted, false);
  assert.equal(ev.reason, 'puerta_bloqueada');
  db.prepare(`UPDATE devices SET door_mode = 'normal' WHERE id = ?`).run(deviceId);
});
