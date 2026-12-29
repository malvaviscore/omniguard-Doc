// Avance de la instalación de Asterisk en Linux: <datos>/asterisk-instalacion.json lo escribe
// tools/asterisk/install-asterisk-linux.sh ({ step, since, pid }) y lo borra al terminar bien.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../config.js';

export const INSTALL_STEPS = ['packages', 'downloading', 'compiling', 'installing', 'configuring', 'starting', 'failed'];
const fileOf = () => path.join(path.dirname(config.dbFile), 'asterisk-instalacion.json');

/** El instalador sigue vivo. Sin /proc (otro sistema) no se puede saber: se da por vivo. */
function alive(pid, proc) {
  if (!fs.existsSync(proc)) return true;
  try {
    return fs.readFileSync(path.join(proc, String(pid), 'cmdline'), 'utf8').includes('install-asterisk-linux');
  } catch {
    return false;
  }
}

/** { step, since } o null si no hay una instalación en curso ni fallida. Si se cortó (p. ej. un apagón) informa 'failed'. */
export function installStatus({ file = fileOf(), proc = '/proc' } = {}) {
  let s;
  try {
    s = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  if (!INSTALL_STEPS.includes(s?.step) || !Number.isFinite(Date.parse(s.since)) || !Number.isInteger(s.pid)) return null;
  return { step: s.step === 'failed' || alive(s.pid, proc) ? s.step : 'failed', since: s.since };
}
