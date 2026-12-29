// Licencia vencida: las puertas se pueden operar; las escrituras de configuración siguen bloqueadas.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeReader, makeLic, newKey } from './_licencia-prueba.mjs';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-lic-door-'));
process.env.DB_FILE = path.join(WORK, 'test.db');
process.env.SESSION_SECRET = 'test-secret-license';

const { db, migrate } = await import('../src/db.js');
const { setLicenseKeysForTests } = await import('../src/licenseFile.js');
const { ensureLicense, installLicense, setMachineReaderForTests, licenseGuard, getLicenseStatus } = await import('../src/license.js');
migrate();
ensureLicense();
const key = newKey();
setLicenseKeysForTests([key.pub]);
setMachineReaderForTests(fakeReader);
assert.equal((await installLicense({ fileName: 'p.lic', buf: makeLic(key, { expiresOn: '2098-01-01' }), username: 'pruebas' })).ok, true);
process.env.OMNI_LICENSE_NOW = '2099-01-01T00:00:00Z';

after(() => {
  db.close();
  fs.rmSync(WORK, { recursive: true, force: true });
});

function run(method, p) {
  let status = 0;
  let passed = false;
  const res = { status(s) { status = s; return this; }, json() {} };
  licenseGuard({ method, baseUrl: '/api', path: p }, res, () => (passed = true));
  return passed ? 200 : status;
}

test('licencia vencida: /door permitido y la configuración bloqueada', () => {
  assert.equal(getLicenseStatus().readOnly, true);
  assert.equal(run('POST', '/devices/3/door'), 200);
  assert.equal(run('PUT', '/devices/3'), 403);
  assert.equal(run('POST', '/devices'), 403);
  assert.equal(run('PUT', '/devices/3/door'), 403);
});
