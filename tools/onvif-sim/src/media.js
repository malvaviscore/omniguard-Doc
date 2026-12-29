// ffmpeg / ffprobe: localización, análisis de video, decisión copy/transcode y snapshots.
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { BIN, SNAPSHOTS } from './paths.js';

function buscarRec(dir, nombre, prof = 0) {
  if (prof > 4) return null;
  let ents;
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of ents) if (e.isFile() && e.name.toLowerCase() === nombre) return path.join(dir, e.name);
  for (const e of ents) {
    if (e.isDirectory()) {
      const r = buscarRec(path.join(dir, e.name), nombre, prof + 1);
      if (r) return r;
    }
  }
  return null;
}

function enPath(nombre) {
  try {
    const out = execFileSync('where', [nombre], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split(/\r?\n/).find((l) => l.trim()) || null;
  } catch {
    return null;
  }
}

function localizar(exe) {
  const env = process.env.FFMPEG_PATH;
  if (env) {
    const dir = fs.existsSync(env) && fs.statSync(env).isDirectory() ? env : path.dirname(env);
    const c = path.join(dir, exe);
    if (fs.existsSync(c)) return c;
  }
  return buscarRec(path.join(BIN, 'ffmpeg'), exe) || enPath(exe.replace(/\.exe$/, ''));
}

let cache = null;
export function herramientas(refrescar = false) {
  if (!cache || refrescar || !cache.ffmpeg) {
    cache = { ffmpeg: localizar('ffmpeg.exe'), ffprobe: localizar('ffprobe.exe') };
  }
  return cache;
}

export function ffmpegDisponible() {
  const h = herramientas();
  return !!(h.ffmpeg && h.ffprobe);
}

export function probeVideo(file) {
  const { ffprobe } = herramientas();
  return new Promise((resolve, reject) => {
    if (!ffprobe) return reject(new Error('ffprobe no encontrado'));
    execFile(
      ffprobe,
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
        'stream=codec_name,profile,width,height,avg_frame_rate,r_frame_rate,pix_fmt,has_b_frames:format=duration',
        '-of', 'json', file],
      { windowsHide: true, timeout: 30000, maxBuffer: 1 << 20 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error('ffprobe falló: ' + (stderr || err.message).trim().split('\n').pop()));
        let s;
        let dur = 0;
        try {
          const j = JSON.parse(stdout);
          s = j.streams?.[0];
          dur = Number(j.format?.duration) || 0;
        } catch {
          /* nada */
        }
        if (!s) return reject(new Error('El archivo no tiene stream de video'));
        resolve({
          codec: s.codec_name,
          profile: s.profile || '',
          width: Number(s.width) || 0,
          height: Number(s.height) || 0,
          pixFmt: s.pix_fmt || '',
          hasBFrames: Number(s.has_b_frames) || 0,
          fps: parseFps(s.avg_frame_rate) || parseFps(s.r_frame_rate) || 0,
          duration: dur,
        });
      },
    );
  });
}

function parseFps(v) {
  if (!v) return 0;
  const [a, b] = String(v).split('/').map(Number);
  if (!b) return a || 0;
  return a / b;
}

export function decidirModo(info, forceTranscode) {
  if (forceTranscode) return 'transcode';
  const profOk = ['baseline', 'constrained baseline', 'main', 'high'].includes((info.profile || '').toLowerCase());
  const ok = info.codec === 'h264' && ['yuv420p', 'yuvj420p'].includes(info.pixFmt) && profOk && info.hasBFrames === 0;
  return ok ? 'copy' : 'transcode';
}

// Sub-stream liviano: 640 px de ancho máximo (manteniendo aspecto, alto par), 15 fps, ~600 kbps, GOP de 1 s.
export const SUB = { maxWidth: 640, fps: 15, bitrateK: 600, gop: 15 };
// Ajustes de la conversión previa (data/cache). Subir la versión invalida los archivos ya convertidos.
export const AJUSTES_VERSION = 1;
export const MAIN_BITRATE_K = 2500;
export const fpsMain = (info) => (info.fps > 0 && info.fps <= 30 ? Math.round(info.fps) : 25);
export const fpsSub = (info) => (info.fps > 0 ? Math.max(1, Math.min(SUB.fps, Math.round(info.fps))) : SUB.fps);
export const subPathDe = (rtspPath) => `${rtspPath}_sub`;

export function resolucionSub(width, height) {
  if (!width || !height) return { width: 640, height: 360 };
  const w = Math.min(SUB.maxWidth, width);
  const h = Math.max(2, Math.round(((height * w) / width) / 2) * 2);
  return { width: w - (w % 2), height: h };
}

// Datos que se anuncian por ONVIF (resolución real o la escalada en transcode). `sub` describe el SubStream.
export function datosAnunciados(info, modo) {
  let { width, height } = info;
  if (modo === 'transcode' && width > 1920) {
    height = Math.round(((height * 1920) / width) / 2) * 2;
    width = 1920;
  }
  const fps = info.fps > 0 && (modo === 'copy' || info.fps <= 30) ? Math.round(info.fps) : 25;
  let h264 = 'Main';
  if (modo === 'copy') {
    const p = (info.profile || '').toLowerCase();
    h264 = p.includes('baseline') ? 'Baseline' : p === 'high' ? 'High' : 'Main';
  }
  return {
    width, height, fps: fps || 25, h264Profile: h264,
    gop: Math.max(1, Math.round((fps || 25) * (modo === 'copy' ? 2 : 1))), bitrate: MAIN_BITRATE_K,
    sub: { ...resolucionSub(width, height), fps: fpsSub(info), h264Profile: 'Main', gop: fpsSub(info), bitrate: SUB.bitrateK },
  };
}

// Escapa una ruta de Windows para un valor entre comillas simples de un filtro de ffmpeg (C:/x/y -> C\:/x/y).
const escFiltro = (p) => String(p).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, '');

/**
 * Filtro drawtext con la posición PTZ (archivo de texto que se relee en cada cuadro). '' si no hay overlay.
 * Va después del scale, así el tamaño de letra es relativo al video ya escalado.
 */
export function overlayVf(archivo, size = 28) {
  if (!archivo) return '';
  const font = process.env.SIM_FONT || 'C:/Windows/Fonts/arial.ttf';
  return (
    `,drawtext=fontfile='${escFiltro(font)}':textfile='${escFiltro(archivo)}':reload=1:x=10:y=10:fontsize=${size}:` +
    'fontcolor=yellow:box=1:boxcolor=black@0.6:boxborderw=6'
  );
}

/**
 * Argumentos de ffmpeg: UN solo proceso (una decodificación) con DOS salidas: la principal (copy o transcode)
 * y la liviana `<rtspPath>_sub` (siempre recodificada). `destinos` ({main, sub, format}) permite probar contra
 * archivos en vez de RTSP.
 */
export function argsPublicar(file, modo, info, rtspPath, rtspPort, destinos = null, extra = {}) {
  const fmt = destinos?.format ?? 'rtsp';
  const salida = (dest) => (fmt === 'rtsp' ? ['-f', 'rtsp', '-rtsp_transport', 'tcp', dest] : ['-f', fmt, dest]);
  const dMain = destinos?.main ?? `rtsp://127.0.0.1:${rtspPort}/${rtspPath}`;
  const dSub = destinos?.sub ?? `rtsp://127.0.0.1:${rtspPort}/${subPathDe(rtspPath)}`;
  // Audio opcional ("?": si el archivo no tiene audio se publica solo video). Se codifica a Opus 48 kHz,
  // el códec que WebRTC reproduce (AAC no pasa por WebRTC; MediaMTX no transcodifica).
  const audio = ['-map', '0:a:0?', '-c:a', 'libopus', '-b:a', '64k', '-ar', '48000', '-ac', '2'];
  const a = ['-hide_banner', '-loglevel', 'warning', '-re', '-stream_loop', '-1', '-i', file];

  // Salida 1: principal
  a.push('-map', '0:v:0', ...audio);
  if (modo === 'copy') {
    a.push('-c:v', 'copy');
  } else {
    const fps = fpsMain(info);
    a.push('-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-profile:v', 'main',
      '-pix_fmt', 'yuv420p', '-bf', '0', '-g', String(fps), '-keyint_min', String(fps),
      '-sc_threshold', '0', '-b:v', '2500k', '-maxrate', '2500k', '-bufsize', '5000k',
      '-vf', `scale='min(1920,iw)':-2${overlayVf(extra.overlay)}`);
    if (!(info.fps > 0 && info.fps <= 30)) a.push('-r', '25');
  }
  a.push(...salida(dMain));

  // Salida 2: sub-stream 640 px, 15 fps (sin superar los del origen), ~600 kbps, GOP de 1 s, sin B-frames
  const subFps = fpsSub(info);
  const subGop = subFps;
  a.push('-map', '0:v:0', ...audio,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-profile:v', 'main', '-pix_fmt', 'yuv420p',
    '-vf', `scale='min(${SUB.maxWidth},iw)':-2${overlayVf(extra.overlay, 18)}`, '-r', String(subFps),
    '-bf', '0', '-g', String(subGop), '-keyint_min', String(subGop), '-sc_threshold', '0',
    '-b:v', `${SUB.bitrateK}k`, '-maxrate', `${SUB.bitrateK}k`, '-bufsize', `${SUB.bitrateK * 2}k`,
    ...salida(dSub));
  return a;
}

/**
 * Publicación desde archivos ya convertidos (data/cache): UN proceso ffmpeg con dos entradas en bucle y todo en
 * `copy` (CPU casi nula). `entradaMain` es el archivo cacheado principal (modo transcode) o el original (modo copy,
 * donde solo el audio se pasa a Opus). `entradaSub` es el SD cacheado. `destinos` permite probar sin RTSP.
 */
export function argsPublicarCache(entradaMain, entradaSub, modo, rtspPath, rtspPort, destinos = null) {
  const fmt = destinos?.format ?? 'rtsp';
  const salida = (dest) => (fmt === 'rtsp' ? ['-f', 'rtsp', '-rtsp_transport', 'tcp', dest] : ['-f', fmt, dest]);
  const dMain = destinos?.main ?? `rtsp://127.0.0.1:${rtspPort}/${rtspPath}`;
  const dSub = destinos?.sub ?? `rtsp://127.0.0.1:${rtspPort}/${subPathDe(rtspPath)}`;
  const entrada = (f) => ['-fflags', '+genpts', '-re', '-stream_loop', '-1', '-i', f];
  const a = ['-hide_banner', '-loglevel', 'warning', ...entrada(entradaMain), ...entrada(entradaSub)];
  a.push('-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'copy');
  if (modo === 'copy') a.push('-c:a', 'libopus', '-b:a', '64k', '-ar', '48000', '-ac', '2');
  else a.push('-c:a', 'copy');
  a.push('-avoid_negative_ts', 'make_zero', ...salida(dMain));
  a.push('-map', '1:v:0', '-map', '1:a:0?', '-c', 'copy', '-avoid_negative_ts', 'make_zero', ...salida(dSub));
  return a;
}

function correr(args) {
  const { ffmpeg } = herramientas();
  return new Promise((resolve) => {
    execFile(ffmpeg, args, { windowsHide: true, timeout: 60000 }, (err) => resolve(!err));
  });
}

export async function generarSnapshot(file, id) {
  if (!herramientas().ffmpeg) return false;
  const out = path.join(SNAPSHOTS, `${id}.jpg`);
  const vf = "scale='min(1280,iw)':-2";
  const base = ['-y', '-i', file, '-frames:v', '1', '-vf', vf, '-q:v', '4', out];
  if (await correr(['-y', '-ss', '1', ...base.slice(1)])) return true;
  return correr(base);
}
