import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn as nodeSpawn } from 'node:child_process';
import { db } from '../db.js';
import { config } from '../config.js';
import { mtx as mtxRequest, streamsOf, pathFor, subPathFor } from './mediamtx.js';
import { getVideoSettings } from './videoSettings.js';
import { makeNodeTicket, nodeKey, hostPart } from './nvrClient.js';

// Conversión a H.264 con FFmpeg para los equipos que no pueden mostrar el video original (H.265 sin decodificador).
// El servidor arranca y detiene FFmpeg. Rutas en el MediaMTX local:
//   cam<id>c / cam<id>sc = video convertido (principal / liviana)
//   cam<id>n / cam<id>sn = toma por WHEP del video de un nodo NVR (entrada de la conversión)
// Se graba siempre el original. Las grabaciones se convierten al vuelo (stdin -> FFmpeg -> MP4 fragmentado).

export const CONVERTED_RE = /^cam\d+s?[cna]$/;
export const PERMIT_TTL_SEC = 60;
const MAX_HEIGHT = 1080;
const FULL_HD = 1920 * 1080;
const IDLE_MS = 10_000; // sin lectores: se apaga
const GRACE_MS = 20_000; // al empezar todavía no hay lectores
const STDERR_LINES = 8;

const MESSAGES = {
  TRANSCODE_OFF: 'La conversión de video está desactivada (Video, Ajustes de video).',
  TRANSCODE_MISSING: 'Falta FFmpeg en el servidor: no se puede convertir el video.',
  TRANSCODE_BUSY: 'El servidor ya está convirtiendo todos los videos que puede. Cierre otra cámara convertida y vuelva a intentar.',
  TRANSCODE_FAILED: 'No se pudo convertir el video de la cámara.',
};

export class TranscodeError extends Error {
  constructor(code, message = MESSAGES[code]) {
    super(message);
    this.code = code;
  }
}

// --- Permisos de trabajo (HMAC con clave propia): una ruta y una acción exactas, de corta duración ---
const PERMIT_KEY = crypto.createHash('sha256').update(`omnicontrol-transcode-permit:${config.sessionSecret}`).digest();
const signPermit = (payload) => crypto.createHmac('sha256', PERMIT_KEY).update(payload).digest('base64url');

export function makePermit(path, action, ttl = PERMIT_TTL_SEC, nowMs = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ p: path, a: action, e: Math.floor(nowMs / 1000) + ttl })).toString('base64url');
  return `${payload}.${signPermit(payload)}`;
}

/** Devuelve { path, action } si la firma y la expiración son válidas; si no, null. */
export function parsePermit(permit, nowMs = Date.now()) {
  if (typeof permit !== 'string' || permit.length > 400) return null;
  const [payload, sig, ...rest] = permit.split('.');
  if (!payload || !sig || rest.length) return null;
  const a = Buffer.from(sig);
  const b = Buffer.from(signPermit(payload));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof d.p !== 'string' || (d.a !== 'publish' && d.a !== 'read') || !(d.e > nowMs / 1000)) return null;
    return { path: d.p, action: d.a };
  } catch {
    return null;
  }
}

/** Quita credenciales y permisos de un texto antes de registrarlo. */
export const maskSecrets = (s) =>
  String(s)
    .replace(/\b(rtsps?|wheps?|https?):\/\/[^\s/'"]*@/gi, '$1://***@')
    .replace(/token=[^&\s'"]+/gi, 'token=***')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/g, 'Bearer ***');

// --- Tamaños y cupo ---
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/** Dimensiones de salida (máx. 1080 de alto, pares). */
export function outputSize(stream) {
  const { width, height } = stream ?? {};
  if (!width || !height || height <= MAX_HEIGHT) return { width: width ?? null, height: height ?? null };
  return { width: even((width * MAX_HEIGHT) / height), height: MAX_HEIGHT };
}

/** Peso de una conversión en el cupo: píxeles de salida / 1920x1080, entre 0,1 y 1. */
export function weightOf(stream, quality = 'main') {
  const { width, height } = outputSize(stream);
  if (!width || !height) return quality === 'main' ? 1 : 0.12; // resolución desconocida
  return Math.min(1, Math.max(0.1, (width * height) / FULL_HD));
}

/** Filtro de escala: solo si la fuente mide (o puede medir) más de 1080 líneas. */
function scaleArgs(stream) {
  const h = stream?.height;
  if (!h) return ['-vf', "scale=-2:'min(1080,trunc(ih/2)*2)'"];
  return h > MAX_HEIGHT ? ['-vf', `scale=-2:${MAX_HEIGHT}`] : [];
}

const videoArgs = (stream) => [
  '-map', '0:v:0', '-map', '0:a:0?', ...scaleArgs(stream),
  '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-profile:v', 'baseline', '-pix_fmt', 'yuv420p',
  '-force_key_frames', 'expr:gte(t,n_forced*1)',
];

export const liveArgs = (input, output, stream) => [
  '-nostdin', '-hide_banner', '-loglevel', 'warning',
  '-fflags', 'nobuffer', '-analyzeduration', '1000000', '-probesize', '1000000', '-fpsprobesize', '0',
  '-rtsp_transport', 'tcp', '-i', input,
  ...videoArgs(stream),
  '-c:a', 'libopus', '-ac', '1', '-b:a', '32k', '-max_interleave_delta', '200000',
  '-f', 'rtsp', '-rtsp_transport', 'tcp', output,
];

export const clipArgs = (stream) => [
  '-hide_banner', '-loglevel', 'warning', '-i', 'pipe:0',
  ...videoArgs(stream),
  '-c:a', 'aac', '-b:a', '64k',
  '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1',
];

/** Toma del video de una cámara de NVR: ruta `whep` en el MediaMTX local con un ticket de lectura firmado con la clave del nodo. */
function defaultNodeSource(cam, quality, userId) {
  const node = db.prepare('SELECT * FROM nvr_nodes WHERE id = ?').get(cam.nvr_id);
  if (!node || node.status === 'offline') throw new TranscodeError('TRANSCODE_FAILED', 'El NVR de esta cámara no está disponible.');
  const path = quality === 'main' ? pathFor(cam.id) : subPathFor(cam.id);
  return {
    source: `whep://${hostPart(node.host)}:${node.webrtc_port}/${path}/whep`,
    whepBearerToken: makeNodeTicket(nodeKey(node), { userId, path, action: 'read' }),
  };
}

export function createTranscoder({
  spawn = nodeSpawn,
  mtx = mtxRequest,
  now = Date.now,
  cores = os.availableParallelism(),
  ffmpegPath = config.ffmpegPath,
  exists = fs.existsSync,
  rtsp = config.mediamtxRtsp,
  enabled = () => getVideoSettings().convertVideo,
  nodeSource = defaultNodeSource,
  pollMs = 250,
  readyTimeoutMs = 15_000,
  reapMs = 3000,
  log = (...a) => console.log('[conversión]', ...a),
} = {}) {
  const sessions = new Map(); // ruta convertida -> sesión en vivo
  const clips = new Set(); // conversiones de grabaciones en curso
  const closing = new Map(); // ruta convertida -> borrado de rutas pendiente
  let reaper = null;

  const total = Math.max(1, cores / 2);
  const available = () => !!ffmpegPath && exists(ffmpegPath);
  function assertReady() {
    if (!enabled()) throw new TranscodeError('TRANSCODE_OFF');
    if (!available()) throw new TranscodeError('TRANSCODE_MISSING');
  }
  const used = (skipKey) =>
    [...sessions.values()].reduce((a, s) => a + s.weight, 0) +
    [...clips].reduce((a, c) => a + (skipKey != null && c.key === skipKey ? 0 : c.weight), 0);
  // La primera conversión siempre se admite.
  const fits = (weight, skipKey) => {
    const u = used(skipKey);
    return u === 0 || u + weight <= total + 1e-9;
  };

  function launch(args, stdio, tail) {
    const child = spawn(ffmpegPath, args, { stdio, windowsHide: true });
    // Prioridad normal a propósito: con una más baja, en un equipo muy ocupado FFmpeg no recibe procesador y no arranca nunca.
    // Lo que protege al servidor es el cupo de conversiones simultáneas.
    child.stderr?.on('data', (d) => {
      for (const line of String(d).split(/[\r\n]+/)) if (line.trim()) tail.push(maskSecrets(line.trim()).slice(0, 300));
      tail.splice(0, Math.max(0, tail.length - STDERR_LINES));
    });
    return child;
  }

  const kill = (child) => {
    try {
      child?.kill();
    } catch {
      /* ya terminó */
    }
  };

  async function removeRoutes(path) {
    for (const name of [path, `${path.slice(0, -1)}n`]) {
      try {
        await mtx('DELETE', `/v3/config/paths/delete/${name}`);
      } catch (e) {
        if (e.status !== 404) log(`no se pudo eliminar ${name}: ${maskSecrets(e.message)}`);
      }
    }
  }

  async function putRoute(name, conf) {
    try {
      await mtx('POST', `/v3/config/paths/replace/${name}`, conf);
    } catch (e) {
      if (e.status !== 404) throw e;
      await mtx('POST', `/v3/config/paths/add/${name}`, conf);
    }
  }

  /** Termina una conversión en vivo y borra sus rutas. */
  function stop(s) {
    if (sessions.get(s.path) !== s) return Promise.resolve();
    sessions.delete(s.path);
    s.stopped = true;
    kill(s.child);
    const p = removeRoutes(s.path).finally(() => {
      if (closing.get(s.path) === p) closing.delete(s.path);
    });
    closing.set(s.path, p);
    return p;
  }

  async function waitReady(s, name, deadline) {
    for (;;) {
      if (s.stopped || s.exited) throw new TranscodeError('TRANSCODE_FAILED');
      try {
        if ((await mtx('GET', `/v3/paths/get/${name}`))?.ready) return;
      } catch {
        /* todavía no existe */
      }
      if (now() >= deadline) throw new TranscodeError('TRANSCODE_FAILED', 'La conversión del video no arrancó a tiempo.');
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  async function start(s, cam, quality, stream, userId) {
    const deadline = now() + readyTimeoutMs;
    const check = () => {
      if (s.stopped) throw new TranscodeError(enabled() ? 'TRANSCODE_FAILED' : 'TRANSCODE_OFF');
    };
    await closing.get(s.path);
    check();
    let input = quality === 'main' ? pathFor(cam.id) : subPathFor(cam.id);
    if (cam.nvr_id) {
      const conf = nodeSource(cam, quality, userId);
      input = `${s.path.slice(0, -1)}n`;
      await putRoute(input, { ...conf, sourceOnDemand: false });
      check();
    }
    await putRoute(s.path, {});
    check();
    if (cam.nvr_id) await waitReady(s, input, deadline); // sin fuente lista, FFmpeg terminaría enseguida
    check();
    const url = (path, action) => `${rtsp.replace('://', `://w:${makePermit(path, action, PERMIT_TTL_SEC, now())}@`)}/${path}`;
    const tail = [];
    s.child = launch(liveArgs(url(input, 'read'), url(s.path, 'publish'), stream), ['ignore', 'ignore', 'pipe'], tail);
    const ended = (why) => {
      if (s.exited) return;
      s.exited = true;
      if (s.stopped) return;
      log(`${s.path}: FFmpeg terminó (${why})${tail.length ? `: ${tail.join(' | ')}` : ''}`);
      stop(s);
    };
    s.child.on('error', (e) => ended(maskSecrets(e.message)));
    s.child.on('exit', (code, signal) => ended(`código ${code ?? signal}`));
    await waitReady(s, s.path, deadline);
    s.readyAt = now();
  }

  function ensureReaper() {
    if (reaper) return;
    reaper = setInterval(() => reap().catch(() => {}), reapMs);
    reaper.unref?.();
  }

  /** Apaga las conversiones en vivo sin lectores. */
  async function reap() {
    for (const s of [...sessions.values()]) {
      if (s.readyAt == null) continue;
      let readers = 0;
      try {
        readers = (await mtx('GET', `/v3/paths/get/${s.path}`))?.readers?.length ?? 0;
      } catch {
        /* MediaMTX no responde o la ruta ya no está: cuenta como sin lectores */
      }
      if (sessions.get(s.path) !== s) continue;
      if (readers > 0) s.lastReaderAt = now();
      else if (now() - (s.lastReaderAt ?? s.readyAt) >= (s.lastReaderAt == null ? GRACE_MS : IDLE_MS)) await stop(s);
    }
    if (!sessions.size && reaper) {
      clearInterval(reaper);
      reaper = null;
    }
  }

  /**
   * Deja en marcha la conversión en vivo de una cámara (fila de la DB) y espera a que esté lista. Las llamadas para la
   * misma ruta la comparten. Sin cupo para la principal se entrega la liviana (`limited`); la liviana siempre se admite.
   */
  async function acquire(cam, quality, userId = 0) {
    assertReady();
    const { main, sub } = streamsOf(cam);
    if (!main) throw new TranscodeError('TRANSCODE_FAILED', 'La cámara no tiene perfil de video.');
    let q = quality === 'sub' && sub ? 'sub' : 'main';
    let limited = false;
    const pathOf = (x) => `${x === 'main' ? pathFor(cam.id) : subPathFor(cam.id)}c`;
    if (q === 'main' && !sessions.has(pathOf('main')) && !fits(weightOf(main, 'main'))) {
      if (!sub) throw new TranscodeError('TRANSCODE_BUSY');
      q = 'sub';
      limited = true;
    }
    const stream = q === 'main' ? main : sub;
    const path = pathOf(q);
    let s = sessions.get(path);
    if (s) {
      if (s.readyAt != null) {
        // un visor nuevo: vuelve a tener el plazo de gracia para conectarse
        s.readyAt = now();
        s.lastReaderAt = null;
      }
    } else {
      s = { path, cameraId: cam.id, weight: weightOf(stream, q), child: null, readyAt: null, lastReaderAt: null, stopped: false, exited: false, promise: null };
      sessions.set(path, s);
      s.promise = start(s, cam, q, stream, userId).catch(async (e) => {
        const err = e instanceof TranscodeError ? e : new TranscodeError('TRANSCODE_FAILED');
        if (!(e instanceof TranscodeError)) log(`${path}: ${maskSecrets(e.message)}`);
        if (sessions.get(path) === s) await stop(s);
        else if (!sessions.has(path)) await removeRoutes(path);
        throw err;
      });
      ensureReaper();
    }
    await s.promise;
    return { path, quality: q, limited, codec: 'H264', ...outputSize(stream) };
  }

  /** Antes de emitir el ticket de una grabación convertida: lanza TranscodeError si no se podrá. `key` = usuario y cámara. */
  function checkClip(cam, key) {
    assertReady();
    if (!fits(weightOf(streamsOf(cam).main, 'main'), key)) throw new TranscodeError('TRANSCODE_BUSY');
  }

  /**
   * Convierte un MP4 (`input`, Readable) a MP4 fragmentado. Devuelve { stdout, stop, done } (done resuelve true si FFmpeg
   * terminó bien). Sin cupo, se reemplaza la conversión anterior del mismo usuario y cámara (salto en la línea de tiempo).
   */
  function startClip(cam, { key, input }) {
    assertReady();
    const stream = streamsOf(cam).main;
    const weight = weightOf(stream, 'main');
    if (!fits(weight)) {
      if (!fits(weight, key)) throw new TranscodeError('TRANSCODE_BUSY');
      for (const c of [...clips]) if (c.key === key) c.stop();
    }
    const tail = [];
    const child = launch(clipArgs(stream), ['pipe', 'pipe', 'pipe'], tail);
    const job = { key, weight, child, stopped: false };
    job.stop = () => {
      job.stopped = true;
      clips.delete(job);
      input.destroy();
      kill(child);
    };
    job.done = new Promise((resolve) => {
      const end = (ok, why) => {
        clips.delete(job);
        input.destroy();
        if (!ok && !job.stopped) log(`grabación: FFmpeg terminó (${why})${tail.length ? `: ${tail.join(' | ')}` : ''}`);
        resolve(ok);
      };
      child.on('error', (e) => end(false, maskSecrets(e.message)));
      child.on('close', (code, signal) => end(code === 0 && !job.stopped, `código ${code ?? signal}`));
    });
    clips.add(job);
    child.stdin.on('error', () => {}); // EPIPE: FFmpeg terminó antes de leer todo
    input.on('error', () => job.stop());
    input.pipe(child.stdin);
    return { stdout: child.stdout, stop: job.stop, done: job.done };
  }

  /** Borra las rutas de conversión que hayan quedado de una ejecución anterior (eso corta un FFmpeg huérfano). */
  async function cleanupStale() {
    try {
      const names = [];
      for (let page = 0; ; page++) {
        const r = await mtx('GET', `/v3/config/paths/list?page=${page}&itemsPerPage=500`);
        for (const it of r?.items ?? []) if (CONVERTED_RE.test(it.name)) names.push(it.name);
        if (!r || page + 1 >= (r.pageCount ?? 1)) break;
      }
      for (const name of names) {
        if (sessions.has(name) || sessions.has(`${name.slice(0, -1)}c`)) continue;
        await mtx('DELETE', `/v3/config/paths/delete/${name}`);
      }
    } catch (e) {
      log(`no se pudieron limpiar las rutas anteriores: ${maskSecrets(e.message)}`);
    }
  }

  /** Termina las conversiones en vivo (p. ej. al apagar el ajuste). */
  const stopLive = () => Promise.all([...sessions.values()].map(stop));

  /** Cierre del servidor: mata todos los FFmpeg (síncrono). */
  function killAll() {
    for (const s of sessions.values()) {
      s.stopped = true;
      kill(s.child);
    }
    for (const c of [...clips]) c.stop();
  }

  return { available, acquire, checkClip, startClip, reap, cleanupStale, stopLive, killAll };
}

export const transcoder = createTranscoder();
