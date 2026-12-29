// Desarrollo: recompila el renderer al guardar (vite build --watch) y abre Electron.
// La UI se sirve igualmente por app://omnicontrol; recargar con Ctrl+R tras cada cambio.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const electronBin = require('electron'); // ruta al ejecutable
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');

const vite = spawn(process.execPath, [viteBin, 'build', '--watch'], { cwd: root, stdio: 'inherit' });
let electron = null;
// Espera al primer build antes de abrir la ventana.
setTimeout(() => {
  electron = spawn(electronBin, ['.', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
  electron.on('exit', () => {
    vite.kill();
    process.exit(0);
  });
}, 4000);
process.on('SIGINT', () => {
  vite.kill();
  electron?.kill();
  process.exit(0);
});
