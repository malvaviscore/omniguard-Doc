// Instancia del servidor: certificados en <carpeta de la base>/tls y ajustes (redirección) en la tabla meta.
import path from 'node:path';
import { db, audit } from '../../db.js';
import { config } from '../../config.js';
import { encryptSecret, decryptSecret } from '../../secrets.js';
import { createTlsManager, CertError } from './manager.js';

export { CertError };
export const tlsManager = createTlsManager({
  dir: path.join(path.dirname(config.dbFile), 'tls'),
  encrypt: encryptSecret,
  decrypt: decryptSecret,
  audit: (action, detail) => audit(null, action, detail),
});

const KEY = 'tls_settings';
let cache = null;
export function redirectEnabled() {
  if (cache === null) {
    try {
      cache = !!JSON.parse(db.prepare('SELECT value FROM meta WHERE key = ?').get(KEY)?.value ?? '{}').redirectHttp;
    } catch {
      cache = false;
    }
  }
  return cache;
}
export function setRedirect(on) {
  db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify({ redirectHttp: !!on }));
  cache = !!on;
}
