// Conversión previa (una sola vez) de los videos a archivos H.264 aptos para publicar con `-c copy`.
// Archivos en data/cache/: <clave>.main.mkv (1080p máx., ~2500 kbps) y <clave>.sub.mkv (640 px, 15 fps, ~600 kbps).
// Una sola conversión a la vez y con prioridad baja, para no saturar la PC.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { CACHE } from './paths.js';
import { registrarHijo, olvidarHijo, matarArbol } from './children.js';
import {
  herramientas, SUB, AJUSTES_VERSION, MAIN_BITRATE_K, fpsMain, fpsSub,
} from './media.js';

/** Clave = hash(ruta + tamaño + fecha de modificación + versión de ajustes). null si el archivo no existe. */
export function claveCache(video) {
  let st;
  try {
    st = fs.statSync(video);
  } catch {
    return null;
  }
  const base = `${path.normalize(video).toLowerCase()}|${st.size}|${Math.floor(st.mtimeMs)}|v${AJUSTES_VERSION}`;
  return crypto.createHash('sha1').update(base).digest('hex').slice(0, 16);
}

export function rutasCache(clave) {
  return { main: path.join(CACHE, `${clave}.main.mkv`), sub: path.join(CACHE, `${clave}.sub.mkv`) };
}

const audio = ['-map', '0:a:0?', '-c:a', 'libopus', '-b:a', '64k', '-ar', '48000', '-ac', '2'];

/** Argumentos de la conversión: una decodificación y hasta dos salidas (main y/o sub). */
export function argsConversion(video, info, salidas) {
  const a = ['-hide_banner', '-loglevel', 'error', '-y', '-nostdin', '-progress', 'pipe:1', '-nostats', '-i', video];
  if (salidas.main) {
    const fps = fpsMain(info);
    a.push('-map', '0:v:0', ...audio,
      '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'main', '-pix_fmt', 'yuv420p',
      '-vf', "scale='min(1920,iw)':-2", '-r', String(fps),
      '-bf', '0', '-g', String(fps), '-keyint_min', String(fps), '-sc_threshold', '0',
      '-b:v', `${MAIN_BITRATE_K}k`, '-maxrate', `${MAIN_BITRATE_K}k`, '-bufsize', `${MAIN_BITRATE_K * 2}k`,
      '-f', 'matroska', salidas.main);
  }
  if (salidas.sub) {
    const fps = fpsSub(info);
    a.push('-map', '0:v:0', ...audio,
      '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'main', '-pix_fmt', 'yuv420p',
      '-vf', `scale='min(${SUB.maxWidth},iw)':-2`, '-r', String(fps),
      '-bf', '0', '-g', String(fps), '-keyint_min', String(fps), '-sc_threshold', '0',
      '-b:v', `${SUB.bitrateK}k`, '-maxrate', `${SUB.bitrateK}k`, '-bufsize', `${SUB.bitrateK * 2}k`,
      '-f', 'matroska', salidas.sub);
  }
  return a;
}

const trabajos = new Map(); // clave -> trabajo (deduplicado: varias cámaras con el mismo video comparten la conversión)
const cola = []; // trabajos esperando turno
let activo = null;

/** Claves con conversión en curso o pendiente (para no borrarlas de la caché). */
export const clavesEnUso = () => new Set(trabajos.keys());

function pasarAlSiguiente() {
  activo = null;
  const t = cola.shift();
  if (t) ejecutar(t);
}

function terminar(t, err) {
  trabajos.delete(t.clave);
  for (const f of t.tmps) fs.rm(f, () => {});
  if (!err) {
    t.listeners.forEach((l) => l.resolve(t.rutas));
  } else {
    t.listeners.forEach((l) => l.reject(err));
  }
  t.listeners.clear();
}

function ejecutar(t) {
  activo = t;
  const { ffmpeg } = herramientas();
  const args = argsConversion(t.video, t.info, t.tmpMap);
  const p = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  t.proc = p;
  registrarHijo(p.pid, 'ffmpeg.exe');
  try {
    os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    /* nada */
  }
  const err = [];
  let buf = '';
  p.stdout.on('data', (d) => {
    buf += d.toString();
    const lineas = buf.split(/\r?\n/);
    buf = lineas.pop();
    for (const l of lineas) {
      const m = /^out_time_(?:us|ms)=(\d+)/.exec(l);
      if (m && t.info.duration > 0) {
        const pct = Math.max(0, Math.min(99, Math.round((Number(m[1]) / 1e6 / t.info.duration) * 100)));
        t.progreso = pct;
        t.listeners.forEach((x) => x.onProgreso?.(pct));
      }
    }
  });
  p.stderr.on('data', (d) => {
    err.push(...d.toString().split(/\r?\n/).filter(Boolean));
    if (err.length > 6) err.splice(0, err.length - 6);
  });
  p.on('error', (e) => {
    olvidarHijo(p.pid);
    terminar(t, new Error('No se pudo lanzar ffmpeg: ' + e.message));
    pasarAlSiguiente();
  });
  p.on('exit', (code) => {
    olvidarHijo(p.pid);
    if (t.cancelado || !trabajos.has(t.clave)) {
      for (const f of t.tmps) fs.rm(f, { force: true }, () => {});
      return pasarAlSiguiente();
    }
    if (code !== 0) {
      terminar(t, new Error(`la conversión terminó con código ${code}. ${err.slice(-2).join(' | ')}`.trim()));
      return pasarAlSiguiente();
    }
    try {
      for (const [k, tmp] of Object.entries(t.tmpMap)) fs.renameSync(tmp, t.rutas[k]);
      t.tmps = [];
    } catch (e) {
      terminar(t, new Error('No se pudo guardar el archivo convertido: ' + e.message));
      return pasarAlSiguiente();
    }
    t.listeners.forEach((x) => x.onProgreso?.(100));
    terminar(t, null);
    pasarAlSiguiente();
  });
}

/**
 * Pide la conversión de las salidas que falten (`necesita`: {main?: bool, sub?: bool}).
 * Devuelve { rutas, promesa, cancelar }. Si todo ya existe, resuelve al instante.
 * `promesa` resuelve con las rutas ({main, sub}) o rechaza si falla / se cancela.
 */
export function prepararCache(video, info, necesita, onProgreso) {
  const clave = claveCache(video);
  if (!clave) return { rutas: null, promesa: Promise.reject(new Error('El archivo de video no existe')), cancelar() {} };
  const rutas = rutasCache(clave);
  const faltan = {};
  if (necesita.main && !fs.existsSync(rutas.main)) faltan.main = true;
  if (necesita.sub && !fs.existsSync(rutas.sub)) faltan.sub = true;
  if (!faltan.main && !faltan.sub) return { rutas, promesa: Promise.resolve(rutas), cancelar() {} };

  fs.mkdirSync(CACHE, { recursive: true });
  let t = trabajos.get(clave);
  const l = { onProgreso };
  const promesa = new Promise((resolve, reject) => {
    l.resolve = resolve;
    l.reject = reject;
  });
  if (t && ((faltan.main && !t.tmpMap.main) || (faltan.sub && !t.tmpMap.sub))) {
    // Trabajo ya en curso pero con otras salidas: se espera a que termine y se vuelve a pedir.
    const previo = new Promise((res) => { t.listeners.add({ resolve: res, reject: res }); });
    let hijo = null;
    let cancelado = false;
    const p2 = previo.then(() => {
      if (cancelado) throw new Error('cancelado');
      hijo = prepararCache(video, info, necesita, onProgreso);
      return hijo.promesa;
    });
    return { rutas, promesa: p2, cancelar() { cancelado = true; hijo?.cancelar(); } };
  }
  if (!t) {
    const tmpMap = {};
    for (const k of Object.keys(faltan)) tmpMap[k] = path.join(CACHE, `${clave}.${k}.tmp.mkv`);
    t = {
      clave, video, info, rutas, tmpMap, tmps: Object.values(tmpMap), listeners: new Set(), proc: null, progreso: 0, cancelado: false,
    };
    trabajos.set(clave, t);
    if (activo) cola.push(t);
    else ejecutar(t);
  }
  t.listeners.add(l);
  if (t.progreso) onProgreso?.(t.progreso);
  const cancelar = () => {
    if (!t.listeners.delete(l)) return;
    l.reject(new Error('cancelado'));
    if (t.listeners.size > 0) return;
    t.cancelado = true;
    trabajos.delete(t.clave);
    const i = cola.indexOf(t);
    if (i >= 0) cola.splice(i, 1);
    if (t.proc && activo === t) {
      matarArbol(t.proc.pid); // los temporales se borran en el 'exit' (en Windows siguen abiertos hasta ahí)
    }
  };
  return { rutas, promesa, cancelar };
}

/** Borra de data/cache lo que no pertenezca a una de las claves indicadas (ni a una conversión en curso). */
export function limpiarCache(clavesVigentes) {
  const vivas = new Set([...clavesVigentes, ...clavesEnUso()]);
  let n = 0;
  let ents = [];
  try {
    ents = fs.readdirSync(CACHE);
  } catch {
    return 0;
  }
  for (const f of ents) {
    const clave = f.split('.')[0];
    if (vivas.has(clave) && !f.includes('.tmp.')) continue;
    if (vivas.has(clave) && trabajos.has(clave)) continue;
    try {
      fs.rmSync(path.join(CACHE, f), { force: true });
      n++;
    } catch {
      /* nada */
    }
  }
  return n;
}
