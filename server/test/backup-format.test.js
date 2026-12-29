// Formato .ogbak: ida y vuelta, contraseña errónea, byte alterado, truncado, bloques reordenados y ruta maliciosa.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { writeBackup, readBackup, deriveMasterKey, newKdf, checkKdf, CHUNK, MAGIC } from '../src/services/backup/format.js';
import { restore, allowedEntry } from '../src/services/backup/restore.js';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-format-'));
after(() => fs.rmSync(WORK, { recursive: true, force: true }));

const PASSWORD = 'clave-de-respaldo-1';
const kdf = newKdf();
const masterKey = await deriveMasterKey(PASSWORD, kdf);
const big = crypto.randomBytes(3 * CHUNK + 1234); // no comprimible: varios bloques
const bigFile = path.join(WORK, 'grande.bin');
fs.writeFileSync(bigFile, big);
const good = path.join(WORK, 'bueno.ogbak');
await writeBackup(good, {
  masterKey, kdf, meta: { createdAt: new Date().toISOString() },
  entries: [{ name: 'maps/grande.bin', file: bigFile, size: big.length }, { name: 'maps/vacio', data: Buffer.alloc(0) }],
});

const damaged = (buf, name) => {
  const f = path.join(WORK, name);
  fs.writeFileSync(f, buf);
  return f;
};
/** Posiciones [inicio, fin] de cada bloque cifrado. */
function blocks(buf) {
  let pos = MAGIC.length + 4 + buf.readUInt32BE(MAGIC.length);
  const out = [];
  while (pos < buf.length) {
    const end = pos + 5 + buf.readUInt32BE(pos) + 16;
    out.push([pos, end]);
    pos = end;
  }
  return out;
}

test('ida y vuelta con contraseña', async () => {
  const got = {};
  await readBackup(good, {
    password: PASSWORD,
    onEntry: async (name, size, chunks) => {
      const parts = [];
      for await (const c of chunks) parts.push(c);
      got[name] = Buffer.concat(parts);
    },
  });
  assert.ok(got['maps/grande.bin'].equals(big));
  assert.equal(got['maps/vacio'].length, 0);
  assert.ok(blocks(fs.readFileSync(good)).length >= 4);
});

test('contraseña errónea, byte alterado, truncado, bloques reordenados y datos agregados se detectan', async () => {
  await assert.rejects(readBackup(good, { password: 'otra-clave-distinta' }), { code: 'DAMAGED' });
  const buf = fs.readFileSync(good);
  const b = blocks(buf);
  const altered = Buffer.from(buf);
  altered[b[1][0] + 100] ^= 1;
  const header = Buffer.from(buf);
  header[MAGIC.length + 6] ^= 1;
  const reordered = Buffer.concat([buf.subarray(0, b[0][0]), buf.subarray(...b[1]), buf.subarray(...b[0]), buf.subarray(b[2][0])]);
  const cases = {
    'alterado.ogbak': altered,
    'cabecera.ogbak': header,
    'truncado.ogbak': buf.subarray(0, buf.length - 10),
    'sin-ultimo.ogbak': buf.subarray(0, b.at(-1)[0]),
    'reordenado.ogbak': reordered,
    'agregado.ogbak': Buffer.concat([buf, Buffer.from('x')]),
  };
  for (const [name, data] of Object.entries(cases)) await assert.rejects(readBackup(damaged(data, name), { masterKey }), (e) => !!e.code, name);
  await assert.rejects(readBackup(damaged(Buffer.from('cualquier cosa'), 'otro.ogbak'), { masterKey }), { code: 'NOT_BACKUP' });
});

test('parámetros scrypt desmedidos se rechazan', () => {
  for (const bad of [{ N: 2 ** 24 }, { r: 1000 }, { p: 100 }, { N: 3 }, { N: 2 ** 20, r: 16 }]) assert.throws(() => checkKdf({ ...kdf, ...bad }), { code: 'DAMAGED' });
});

test('lista blanca de rutas', () => {
  for (const ok of ['omnicontrol.db', '.secret', 'telephony.json', 'maps/a.png', 'license/license.lic', 'sip-sounds/1.wav']) assert.equal(allowedEntry(ok), true, ok);
  for (const bad of ['../x', 'maps/../../x', '/etc/passwd', 'C:/x', 'maps\\x', 'maps/..', 'maps/', 'maps', 'otra/x', 'recordings/a.mp4', 'codigo-inicial.txt', 'maps/x:flujo'])
    assert.equal(allowedEntry(bad), false, bad);
});

test('un respaldo con una ruta maliciosa no escribe nada', async () => {
  for (const name of ['../escapado.txt', 'maps/../../escapado.txt', path.join(WORK, 'absoluto.txt').replace(/\\/g, '/')]) {
    const f = path.join(WORK, `malo-${crypto.randomBytes(4).toString('hex')}.ogbak`);
    await writeBackup(f, { masterKey, kdf, entries: [{ name, data: Buffer.from('x') }] });
    const data = path.join(WORK, 'datos-malo');
    await assert.rejects(restore({ file: f, dataDir: data, password: PASSWORD }), { code: 'BAD_PATH' });
    assert.deepEqual(fs.readdirSync(data), []);
    assert.equal(fs.existsSync(path.join(WORK, 'escapado.txt')), false);
    assert.equal(fs.existsSync(path.join(WORK, 'absoluto.txt')), false);
  }
});

test('base dañada dentro del respaldo: no se toca nada', async () => {
  const f = path.join(WORK, 'sin-base.ogbak');
  await writeBackup(f, { masterKey, kdf, entries: [{ name: 'omnicontrol.db', data: Buffer.from('no soy una base') }, { name: '.secret', data: Buffer.from('s') }] });
  const data = path.join(WORK, 'datos-base');
  fs.mkdirSync(data);
  const db = new Database(path.join(data, 'omnicontrol.db'));
  db.exec('CREATE TABLE users(x)');
  db.close();
  await assert.rejects(restore({ file: f, dataDir: data, password: PASSWORD }), { code: 'DB_INTEGRITY' });
  assert.deepEqual(fs.readdirSync(data), ['omnicontrol.db']);
});
