// Seguimiento de procesos hijos (mediamtx, ffmpeg) para no dejar huérfanos.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { PIDS_FILE } from './paths.js';

const hijos = new Map(); // pid -> nombre

function guardar() {
  try {
    fs.writeFileSync(PIDS_FILE, JSON.stringify([...hijos].map(([pid, nombre]) => ({ pid, nombre }))));
  } catch {
    /* la carpeta data puede no existir todavía */
  }
}

export function registrarHijo(pid, nombre) {
  if (!pid) return;
  hijos.set(pid, nombre);
  guardar();
}

export function olvidarHijo(pid) {
  if (hijos.delete(pid)) guardar();
}

function nombreDeImagen(pid) {
  try {
    const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    const m = out.match(/^"([^"]+)"/m);
    return m ? m[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

export function matarArbol(pid) {
  try {
    execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } catch {
    /* ya no existe */
  }
}

// Mata los hijos que hayan quedado vivos de una corrida anterior.
export function limpiarHuerfanos() {
  let lista = [];
  try {
    lista = JSON.parse(fs.readFileSync(PIDS_FILE, 'utf8'));
  } catch {
    return 0;
  }
  let n = 0;
  for (const { pid } of Array.isArray(lista) ? lista : []) {
    const img = nombreDeImagen(pid);
    if (img === 'mediamtx.exe' || img === 'ffmpeg.exe') {
      matarArbol(pid);
      n++;
    }
  }
  try {
    fs.unlinkSync(PIDS_FILE);
  } catch {
    /* nada */
  }
  return n;
}

export function matarTodosLosHijos() {
  for (const pid of hijos.keys()) matarArbol(pid);
  hijos.clear();
  try {
    fs.unlinkSync(PIDS_FILE);
  } catch {
    /* nada */
  }
}
