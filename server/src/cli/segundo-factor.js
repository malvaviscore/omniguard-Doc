// Recuperación local: quita el segundo factor de un usuario (si el único administrador perdió el teléfono y los códigos).
//   node src/cli/segundo-factor.js <usuario> [--data-dir <carpeta>]
// Cierra además sus sesiones y tokens. Puede ejecutarse con el servidor en marcha. No necesita el secreto del servidor.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
let dataDir = null;
const i = args.indexOf('--data-dir');
if (i !== -1) dataDir = args.splice(i, 2)[1] ?? '';
if (args.length !== 1 || args[0].startsWith('--') || dataDir === '') {
  console.error('Uso: node src/cli/segundo-factor.js <usuario> [--data-dir <carpeta>]');
  process.exit(2);
}
const dbFile = dataDir
  ? path.join(path.resolve(dataDir), 'omnicontrol.db')
  : path.resolve(process.env.DB_FILE || path.join(SERVER_ROOT, 'data', 'omnicontrol.db'));

let db;
try {
  if (!fs.existsSync(dbFile)) throw new Error(`No existe la base de datos ${dbFile}.`);
  db = new Database(dbFile, { fileMustExist: true, timeout: 10_000 });
  const user = db.prepare('SELECT id, username FROM users WHERE username = ?').get(args[0]);
  if (!user) throw new Error(`No existe el usuario «${args[0]}».`);
  if (!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_totp'`).get())
    throw new Error('La base de datos todavía no tiene segundo factor (arranque una vez el servidor nuevo).');
  db.transaction(() => {
    db.prepare('DELETE FROM totp_recovery WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM user_totp WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM api_tokens WHERE user_id = ?').run(user.id);
    db.prepare('UPDATE users SET session_version = session_version + 1 WHERE id = ?').run(user.id);
    db.prepare('INSERT INTO audit_log(user_id, action, detail, ts) VALUES (NULL, ?, ?, ?)').run(
      'totp_reset',
      JSON.stringify({ id: user.id, username: user.username, target: user.username, via: 'consola' }),
      new Date().toISOString(),
    );
  })();
  console.log(`Segundo factor restablecido para «${user.username}». Ya puede ingresar con su contraseña.`);
} catch (e) {
  console.error(`ERROR: ${e.message}`);
  process.exitCode = 1;
} finally {
  db?.close();
}
