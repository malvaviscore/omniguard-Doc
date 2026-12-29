// Respaldo real -> restauración por comando en una carpeta limpia con OTRO secreto previo; reversión ante fallos,
// rechazo de versiones más nuevas, horario, rotación y copia previa a actualizaciones. Todo en carpetas temporales.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(here, '..');
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-restore-'));
const SRC = path.join(WORK, 'origen');
fs.mkdirSync(SRC);
const SECRET = `origen-${crypto.randomBytes(24).toString('hex')}`;
process.env.DB_FILE = path.join(SRC, 'omnicontrol.db');
process.env.SESSION_SECRET = SECRET;

const { db, migrate } = await import('../src/db.js');
migrate();
const { encryptSecret } = await import('../src/secrets.js');
const { insertProfile } = await import('../src/services/profiles.js');
const { defaultConfig, completeKeys } = await import('../src/services/desfire/profile.js');
const { setPassword, patchState } = await import('../src/services/backup/settings.js');
const { startBackup } = await import('../src/services/backup/backup.js');
const { restore } = await import('../src/services/backup/restore.js');
const { writeBackup, newKdf, deriveMasterKey } = await import('../src/services/backup/format.js');
const { isDue, lastSlot, toDelete, rotate } = await import('../src/services/backup/schedule.js');
const { preUpdateSnapshot, saveAppVersion } = await import('../src/services/preUpdate.js');

after(() => {
  db.close();
  fs.rmSync(WORK, { recursive: true, force: true });
});

const PASSWORD = 'clave-de-respaldo-2';
const CAM_PASSWORD = `cam-${crypto.randomBytes(6).toString('hex')}`;
db.prepare(`INSERT INTO cameras(name, host, password, created_at) VALUES ('Puerta', '10.0.0.5', ?, ?)`).run(encryptSecret(CAM_PASSWORD), new Date().toISOString());
const config0 = defaultConfig();
const keys = completeKeys({}, config0);
insertProfile({ name: 'Perfil', ...config0, keys }, { active: true });
db.prepare(`INSERT INTO api_tokens(user_id, token_hash, created_at, expires_at) VALUES (1, 'h', ?, '2999-01-01')`).run(new Date().toISOString());
const put = (rel, text) => {
  const f = path.join(SRC, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
for (const rel of ['credential-photos/1.jpg', 'maps/plano.png', 'sip-sounds/1.wav', 'license/license.lic', 'tls/ca.crt', 'tls/ca.key.enc', 'telephony.json']) put(rel, `contenido de ${rel}`);
for (const rel of ['recordings/cam1/a.mp4', 'exports/x.pdf', 'codigo-inicial.txt', 'pre-actualizacion/v.db']) put(rel, 'no debe ir');

await setPassword(PASSWORD);
patchState({ enabled: true });
const made = await startBackup({ kind: 'manual' }).promise;
const archive = path.join(SRC, 'backups', made.name ?? 'x');

const freePort = () => new Promise((res) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => res(p));
  });
});

function cli(args, env = {}) {
  return new Promise((resolve) => {
    const clean = { ...process.env, ...env };
    for (const k of ['DB_FILE', 'SESSION_SECRET']) if (!(k in env)) delete clean[k];
    const p = spawn(process.execPath, ['src/cli/restaurar.js', ...args], { cwd: SERVER, env: clean, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.stdin.end();
    p.on('close', (code) => resolve({ code, out }));
  });
}

/** Carpeta de destino con datos y secreto previos distintos. */
function target(name) {
  const dir = path.join(WORK, name);
  fs.mkdirSync(path.join(dir, 'maps'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'recordings'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.secret'), 'secreto-previo');
  fs.writeFileSync(path.join(dir, 'maps', 'viejo.png'), 'viejo');
  fs.writeFileSync(path.join(dir, 'recordings', 'r.mp4'), 'video');
  const d = new Database(path.join(dir, 'omnicontrol.db'));
  d.pragma('journal_mode = WAL');
  d.exec(`CREATE TABLE users(x TEXT); INSERT INTO users VALUES ('previo')`);
  d.close();
  return dir;
}
const snapshotOf = (dir) =>
  fs.readdirSync(dir, { recursive: true }).map(String).sort().map((f) => {
    const full = path.join(dir, f);
    return fs.statSync(full).isFile() ? [f, crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex')] : [f];
  });

test('el respaldo se crea cifrado, sin temporales y sin lo que no corresponde', () => {
  assert.equal(made.ok, true, made.error);
  assert.deepEqual(fs.readdirSync(path.join(SRC, 'backups')), [made.name]);
  assert.equal(fs.readdirSync(SRC).some((f) => f.startsWith('.respaldo-tmp-')), false);
  const raw = fs.readFileSync(archive);
  for (const s of [SECRET, PASSWORD, 'contenido de maps']) assert.equal(raw.includes(s), false);
});

test('comando: contraseña errónea, archivo dañado o servidor en marcha no cambian nada', async () => {
  const dir = target('sin-cambios');
  const before = snapshotOf(dir);
  const port = String(await freePort());
  let r = await cli([archive, '--data-dir', dir, '--port', port, '--si'], { OMNIGUARD_BACKUP_PASSWORD: 'no-es-la-clave' });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /Contraseña incorrecta o archivo/);
  const bad = path.join(WORK, 'danado.ogbak');
  const bytes = fs.readFileSync(archive);
  fs.writeFileSync(bad, bytes.subarray(0, bytes.length - 20));
  r = await cli([bad, '--data-dir', dir, '--port', port, '--si'], { OMNIGUARD_BACKUP_PASSWORD: PASSWORD });
  assert.notEqual(r.code, 0);
  const server = net.createServer().listen(Number(port), '127.0.0.1');
  await new Promise((res) => server.once('listening', res));
  r = await cli([archive, '--data-dir', dir, '--port', port, '--si'], { OMNIGUARD_BACKUP_PASSWORD: PASSWORD });
  server.close();
  assert.notEqual(r.code, 0);
  assert.match(r.out, /puerto/);
  const holder = new Database(path.join(dir, 'omnicontrol.db'));
  holder.prepare('SELECT * FROM users').all();
  r = await cli([archive, '--data-dir', dir, '--port', port, '--si'], { OMNIGUARD_BACKUP_PASSWORD: PASSWORD });
  holder.close();
  assert.notEqual(r.code, 0);
  assert.match(r.out, /en uso/);
  assert.deepEqual(snapshotOf(dir), before);
});

test('comando: restauración completa con otro secreto previo; los secretos se vuelven a descifrar', async () => {
  const dir = target('limpia');
  const r = await cli([archive, '--data-dir', dir, '--port', String(await freePort()), '--si'], { OMNIGUARD_BACKUP_PASSWORD: PASSWORD });
  assert.equal(r.code, 0, r.out);
  assert.equal(r.out.includes(PASSWORD), false);
  assert.equal(fs.readFileSync(path.join(dir, '.secret'), 'utf8'), SECRET);
  for (const rel of ['credential-photos/1.jpg', 'maps/plano.png', 'sip-sounds/1.wav', 'license/license.lic', 'tls/ca.crt', 'tls/ca.key.enc', 'telephony.json'])
    assert.equal(fs.readFileSync(path.join(dir, rel), 'utf8'), `contenido de ${rel}`);
  assert.equal(fs.existsSync(path.join(dir, 'maps', 'viejo.png')), false);
  for (const rel of ['exports', 'codigo-inicial.txt', 'backups', 'pre-actualizacion']) assert.equal(fs.existsSync(path.join(dir, rel)), false, rel);
  assert.equal(fs.readFileSync(path.join(dir, 'recordings', 'r.mp4'), 'utf8'), 'video');
  const aside = path.join(dir, fs.readdirSync(dir).find((f) => f.startsWith('antes-de-restaurar-')));
  assert.equal(fs.readFileSync(path.join(aside, '.secret'), 'utf8'), 'secreto-previo');
  assert.ok(fs.existsSync(path.join(aside, 'omnicontrol.db')) && fs.existsSync(path.join(aside, 'maps', 'viejo.png')));

  // Otro proceso, con el secreto restaurado, descifra la cámara y la clave DESFire.
  const script = `
    const src = ${JSON.stringify(pathToFileURL(path.join(SERVER, 'src')).href)};
    const { db } = await import(src + '/db.js');
    const { decryptSecret } = await import(src + '/secrets.js');
    const { getActiveRow, fullFromRow } = await import(src + '/services/profiles.js');
    const cam = decryptSecret(db.prepare('SELECT password FROM cameras').get().password);
    console.log(JSON.stringify({ cam, keys: fullFromRow(getActiveRow()).keys, tokens: db.prepare('SELECT COUNT(*) AS n FROM api_tokens').get().n }));`;
  const out = await new Promise((resolve, reject) => {
    const env = { ...process.env, DB_FILE: path.join(dir, 'omnicontrol.db'), SESSION_SECRET: fs.readFileSync(path.join(dir, '.secret'), 'utf8') };
    const p = spawn(process.execPath, ['--input-type=module', '-e', script], { cwd: SERVER, env });
    let text = '';
    let err = '';
    p.stdout.on('data', (d) => (text += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (c) => (c === 0 ? resolve(JSON.parse(text)) : reject(new Error(err))));
  });
  assert.equal(out.cam, CAM_PASSWORD);
  assert.deepEqual(out.keys, keys);
  assert.equal(out.tokens, 0);
});

test('un respaldo sin tls/ (1.22.0) se restaura igual y conserva los certificados actuales', async () => {
  const kdf = newKdf();
  const masterKey = await deriveMasterKey(PASSWORD, kdf);
  const copy = path.join(WORK, 'sin-tls.db');
  await db.backup(copy);
  const f = path.join(WORK, 'anterior.ogbak');
  await writeBackup(f, { masterKey, kdf, meta: { appVersion: '1.22.0' }, entries: [{ name: 'omnicontrol.db', file: copy, size: fs.statSync(copy).size }, { name: '.secret', data: Buffer.from(SECRET) }] });
  const dir = target('sin-tls');
  fs.mkdirSync(path.join(dir, 'tls'));
  fs.writeFileSync(path.join(dir, 'tls', 'ca.crt'), 'actual');
  const r = await restore({ file: f, dataDir: dir, password: PASSWORD, appVersion: '1.23.0' });
  assert.equal(fs.readFileSync(path.join(dir, 'tls', 'ca.crt'), 'utf8'), 'actual');
  assert.equal(fs.existsSync(path.join(r.aside, 'tls')), false);
  assert.equal(fs.readFileSync(path.join(dir, '.secret'), 'utf8'), SECRET);
});

test('un fallo a media restauración revierte todo', async () => {
  const dir = target('revertir');
  const before = snapshotOf(dir);
  let placed = 0;
  await assert.rejects(
    restore({ file: archive, dataDir: dir, password: PASSWORD, hooks: { afterPlace: () => { if (++placed === 3) throw new Error('disco roto'); } } }),
    { code: 'RESTORE_FAILED' }
  );
  assert.equal(placed, 3);
  assert.deepEqual(snapshotOf(dir), before);
  await assert.rejects(restore({ file: archive, dataDir: dir, password: PASSWORD, confirm: () => false }), { code: 'CANCELLED' });
  assert.deepEqual(snapshotOf(dir), before);
});

test('se rechaza un respaldo de una versión más nueva', async () => {
  const kdf = newKdf();
  const masterKey = await deriveMasterKey(PASSWORD, kdf);
  const f = path.join(WORK, 'futuro.ogbak');
  await writeBackup(f, { masterKey, kdf, meta: { appVersion: '9.0.0' }, entries: [{ name: '.secret', data: Buffer.from('x') }] });
  const dir = target('futura');
  const before = snapshotOf(dir);
  await assert.rejects(restore({ file: f, dataDir: dir, password: PASSWORD, appVersion: '1.22.0' }), { code: 'NEWER' });
  assert.deepEqual(snapshotOf(dir), before);
});

test('copia previa a la actualización: solo al cambiar de versión, 3 últimas, y el restaurador la acepta', async () => {
  const dir = path.join(WORK, 'preact');
  fs.mkdirSync(dir);
  const file = path.join(dir, 'omnicontrol.db');
  const d = new Database(file);
  d.pragma('journal_mode = WAL');
  d.exec(`CREATE TABLE users(x TEXT); INSERT INTO users VALUES ('a'); CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  assert.equal(preUpdateSnapshot({ db: d, dbFile: file, version: null }), null);
  const snaps = [];
  for (const [i, v] of ['1.22.0', '1.22.1', '1.23.0', '1.24.0'].entries()) {
    const r = preUpdateSnapshot({ db: d, dbFile: file, version: v, now: new Date(2026, 0, i + 1) });
    assert.ok(r.file, r.error);
    snaps.push(path.basename(r.file));
    saveAppVersion(d, v);
    assert.equal(preUpdateSnapshot({ db: d, dbFile: file, version: v }), null);
  }
  assert.match(snaps[0], /^omnicontrol-previa-/);
  assert.match(snaps[1], /^omnicontrol-1\.22\.0-/);
  const left = fs.readdirSync(path.join(dir, 'pre-actualizacion')).sort();
  assert.deepEqual(left, snaps.slice(1).sort());
  d.prepare(`UPDATE users SET x = 'cambiado'`).run();
  d.close();
  fs.writeFileSync(path.join(dir, '.secret'), 'se-queda');
  const r = await cli([path.join(dir, 'pre-actualizacion', snaps[1]), '--data-dir', dir, '--port', String(await freePort()), '--si']);
  assert.equal(r.code, 0, r.out);
  const back = new Database(file, { readonly: true });
  assert.equal(back.prepare('SELECT x FROM users').get().x, 'a');
  back.close();
  assert.equal(fs.readFileSync(path.join(dir, '.secret'), 'utf8'), 'se-queda');
  // Base nueva (sin usuarios): no se copia
  const nueva = new Database(path.join(WORK, 'nueva.db'));
  assert.equal(preUpdateSnapshot({ db: nueva, dbFile: path.join(WORK, 'nueva.db'), version: '1.22.0' }), null);
  nueva.close();
});

test('horario diario: a su hora, o 5 minutos después del arranque si se perdió', () => {
  const at = (d, h, m = 0) => new Date(2026, 2, d, h, m).getTime();
  assert.equal(lastSlot(at(10, 2), '03:00'), at(9, 3));
  assert.equal(isDue({ now: at(10, 3, 1), time: '03:00', lastAt: at(9, 3), startedAt: at(9, 12) }), true);
  assert.equal(isDue({ now: at(10, 2, 59), time: '03:00', lastAt: at(9, 3), startedAt: at(9, 12) }), false);
  assert.equal(isDue({ now: at(10, 4), time: '03:00', lastAt: at(10, 3), startedAt: at(9, 12) }), false);
  assert.equal(isDue({ now: at(10, 8, 1), time: '03:00', lastAt: at(9, 3), startedAt: at(10, 8) }), false);
  assert.equal(isDue({ now: at(10, 8, 5), time: '03:00', lastAt: at(9, 3), startedAt: at(10, 8) }), true);
});

test('rotación: últimos 7 días y 4 semanas de los diarios propios; manuales y ajenos se conservan', () => {
  const dir = path.join(WORK, 'rotar');
  fs.mkdirSync(dir);
  const name = (d, kind = 'diario') => `omniguard-respaldo-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-030000-${kind}.ogbak`;
  const days = Array.from({ length: 60 }, (_, i) => name(new Date(2026, 0, 1 + i)));
  const others = [name(new Date(2025, 0, 1), 'manual'), 'fotos.zip', 'omniguard-respaldo-nota.txt'];
  for (const f of [...days, ...others]) fs.writeFileSync(path.join(dir, f), 'x');
  const removed = rotate(dir);
  const left = fs.readdirSync(dir);
  for (const f of others) assert.ok(left.includes(f), f);
  for (const f of days.slice(-7)) assert.ok(left.includes(f), f);
  const kept = left.filter((f) => days.includes(f));
  assert.ok(kept.length >= 7 && kept.length <= 10, String(kept.length));
  assert.equal(removed.length, 60 - kept.length);
  assert.ok(kept.includes(name(new Date(2026, 1, 15))), 'último de una semana anterior'); // domingo 15/02
  assert.deepEqual(toDelete(kept), []);
});
