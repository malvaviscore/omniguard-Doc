'use strict';
// Puente PC/SC del proceso principal. Lanza nfc-helper.ps1 (Windows PowerShell + P/Invoke a winscard.dll)
// como proceso hijo y le habla por JSON-lineas. Es un relevo transparente de APDU: no maneja claves.
// Por que PowerShell y no un modulo nativo: evita electron-rebuild y toolchain de C++ en el equipo de build,
// y no agrega dependencias. Solo Windows (que es la plataforma soportada de la app).
const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

let child = null;
let buf = '';
let nextId = 1;
const pending = new Map();

function scriptPath() {
  // Empaquetado: el .ps1 se desempaqueta del asar (asarUnpack) para que PowerShell pueda leerlo.
  const p = path.join(__dirname, 'nfc-helper.ps1').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
  return fs.existsSync(p) ? p : path.join(__dirname, 'nfc-helper.ps1');
}

function failAll(msg) {
  for (const [, p] of pending) {
    clearTimeout(p.timer);
    p.reject(new Error(msg));
  }
  pending.clear();
}

function ensure() {
  if (child) return;
  if (process.platform !== 'win32') throw new Error('PC/SC solo esta disponible en Windows.');
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  child = spawn(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath()], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const m = JSON.parse(line);
        const p = pending.get(m.id);
        if (!p) continue;
        pending.delete(m.id);
        clearTimeout(p.timer);
        if (m.ok) p.resolve(m);
        else p.reject(new Error(m.error || 'Error del lector PC/SC.'));
      } catch {
        /* linea no JSON (ruido de PowerShell): se ignora */
      }
    }
  });
  child.stderr.on('data', () => {});
  child.on('error', (e) => {
    child = null;
    failAll(`No se pudo iniciar PowerShell: ${e.message}`);
  });
  child.on('exit', () => {
    child = null;
    failAll('El ayudante PC/SC terminó inesperadamente.');
  });
}

function call(cmd, args = {}, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    try {
      ensure();
    } catch (e) {
      return reject(e);
    }
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('El lector PC/SC no respondió a tiempo.'));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    child.stdin.write(`${JSON.stringify({ id, cmd, ...args })}\n`);
  });
}

const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : '');

function registerNfcIpc(ipcMain) {
  ipcMain.handle('nfc:listReaders', async () => (await call('list', {}, 15000)).readers ?? []);
  ipcMain.handle('nfc:waitCard', async (_e, reader, timeoutMs) => {
    const t = Math.min(Math.max(Number(timeoutMs) || 30000, 1000), 120000);
    const r = await call('wait', { reader: str(reader, 256), timeoutMs: t }, t + 8000);
    return { uid: r.uid ?? '', atr: r.atr ?? '', atqa: null, sak: null };
  });
  ipcMain.handle('nfc:transmit', async (_e, reader, apduHex) => {
    const hex = str(apduHex, 600);
    if (!/^([0-9A-Fa-f]{2}){4,300}$/.test(hex)) throw new Error('APDU inválido.');
    // Nunca se registra el contenido de la APDU (puede llevar material de claves).
    return (await call('transmit', { apdu: hex }, 8000)).resp ?? '';
  });
  ipcMain.handle('nfc:release', async () => {
    if (!child) return true;
    await call('release', {}, 5000).catch(() => {});
    return true;
  });
  app.on('before-quit', () => {
    try {
      child?.kill();
    } catch {
      /* ya terminó */
    }
  });
}

module.exports = { registerNfcIpc };
