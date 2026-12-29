// Las pruebas lanzan este archivo en lugar de src/index.js: registra una clave desechable y un equipo simulado, deja
// cargada una licencia con todos los módulos y arranca el servidor real.
// Con --sin-licencia no carga nada; OMNI_TEST_PUBKEY (solo lo lee este archivo) fija la clave con la que firma la prueba.
import { fakeReader, makeLic, newKey } from './_licencia-prueba.mjs';
import { setLicenseKeysForTests } from '../src/licenseFile.js';

const withLicense = !process.argv.includes('--sin-licencia');
const key = withLicense ? newKey() : null;
setLicenseKeysForTests([key ? key.pub : JSON.parse(process.env.OMNI_TEST_PUBKEY)]);

const { db, migrate } = await import('../src/db.js');
const license = await import('../src/license.js');
license.setMachineReaderForTests(fakeReader);

if (withLicense) {
  const fresh = !db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'`).get();
  migrate();
  if (fresh) {
    // Base nueva: se anota la versión para que el arranque no la tome como una actualización.
    const { readAppVersion } = await import('../src/services/appVersion.js');
    const { saveAppVersion } = await import('../src/services/preUpdate.js');
    saveAppVersion(db, readAppVersion());
  }
  license.ensureLicense();
  const r = await license.installLicense({ fileName: 'prueba.lic', buf: makeLic(key), username: 'pruebas' });
  if (!r.ok) throw new Error(`licencia de prueba: ${r.code}`);
}

await import('../src/index.js');
