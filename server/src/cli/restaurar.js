// Restaurar un respaldo de OmniGuard (con el servidor detenido):
//   node src/cli/restaurar.js <archivo.ogbak|copia.db> [--data-dir <carpeta>] [--port <puerto>] [--si]
// La contraseña se pide por consola (oculta) o se toma de OMNIGUARD_BACKUP_PASSWORD; nunca por argumento.
import path from 'node:path';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { restore, portInUse, assertDbFree } from '../services/backup/restore.js';

const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function parseArgs(argv) {
  const out = { file: null, dataDir: null, port: Number(process.env.PORT || 3000), yes: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--data-dir') out.dataDir = argv[++i];
    else if (a === '--port') out.port = Number(argv[++i]);
    else if (a === '--si') out.yes = true;
    else if (a.startsWith('--') || out.file) return null;
    else out.file = a;
  }
  return out.file && Number.isInteger(out.port) && out.port > 0 && out.port < 65536 ? out : null;
}

function ask(question, { hidden = false } = {}) {
  let muted = false;
  const output = new Writable({
    write(chunk, enc, cb) {
      if (!muted) process.stdout.write(chunk, enc);
      cb();
    },
  });
  const rl = readline.createInterface({ input: process.stdin, output, terminal: !!process.stdin.isTTY });
  return new Promise((resolve) => {
    let answered = false;
    rl.question(question, (a) => {
      answered = true;
      rl.close();
      if (muted) process.stdout.write('\n');
      resolve(a);
    });
    muted = hidden;
    rl.on('close', () => !answered && resolve(''));
  });
}

const args = parseArgs(process.argv.slice(2));
if (!args) {
  console.error('Uso: node src/cli/restaurar.js <archivo.ogbak|copia.db> [--data-dir <carpeta>] [--port <puerto>] [--si]');
  process.exit(2);
}

const envDb = process.env.DB_FILE ? path.resolve(process.env.DB_FILE) : null;
const dataDir = path.resolve(args.dataDir ?? (envDb ? path.dirname(envDb) : path.join(SERVER_ROOT, 'data')));
const dbName = envDb ? path.basename(envDb) : 'omnicontrol.db';
const file = path.resolve(args.file);

try {
  if (await portInUse(args.port)) throw new Error(`Hay un servidor escuchando en el puerto ${args.port}: deténgalo antes de restaurar.`);
  assertDbFree(path.join(dataDir, dbName));
  let password = process.env.OMNIGUARD_BACKUP_PASSWORD;
  if (!password && !/\.db$/i.test(file)) password = await ask('Contraseña del respaldo: ', { hidden: true });
  console.log(`Carpeta de datos: ${dataDir}`);
  const r = await restore({
    file,
    dataDir,
    dbName,
    password,
    confirm: async (info) => {
      console.log(info.snapshot ? 'Copia previa a una actualización: solo se reemplaza la base de datos.' : `Respaldo del ${info.createdAt ?? '¿?'}${info.version ? ` (versión ${info.version})` : ''}.`);
      if (args.yes) return true;
      return /^s[ií]?$/i.test((await ask('Se reemplazarán los datos actuales. ¿Continuar? (s/N): ')).trim());
    },
  });
  console.log(`Restauración completa. Lo anterior quedó en ${r.aside}`);
  if (process.env.SESSION_SECRET && !r.snapshot)
    console.warn('AVISO: está definida la variable SESSION_SECRET y tiene prioridad sobre el .secret restaurado. Quítela (o use el mismo valor) para que se puedan descifrar las claves guardadas.');
} catch (e) {
  console.error(`ERROR: ${e.message}`);
  process.exitCode = 1;
}
