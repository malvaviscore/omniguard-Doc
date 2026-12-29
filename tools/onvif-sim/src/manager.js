// Gestión de cámaras: configuración, ONVIF y supervisor de ffmpeg.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  VIDEOS, EXT_VIDEO, ONVIF_PORT_START, PUERTOS_RESERVADOS, RTSP_PORT, log,
} from './paths.js';
import { guardarConfig } from './config.js';
import { registrarHijo, olvidarHijo } from './children.js';
import {
  herramientas, ffmpegDisponible, probeVideo, decidirModo, datosAnunciados, argsPublicar, argsPublicarCache, generarSnapshot,
} from './media.js';
import { prepararCache, claveCache, limpiarCache } from './convert.js';
import { crearServidorOnvif } from './onvif.js';
import { escribirConfig, estadoMediamtx } from './mediamtx.js';
import { PtzState, ptzArchivo } from './ptz.js';

const VIDEO_DEFECTO = {
  width: 1280, height: 720, fps: 25, h264Profile: 'Main', gop: 50, bitrate: 2500,
  sub: { width: 640, height: 360, fps: 25, h264Profile: 'Main', gop: 50, bitrate: 900 },
};

function claveAleatoria(n = 10) {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < n; i++) s += abc[crypto.randomInt(abc.length)];
  return s;
}

const puertoLibre = (p) =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(p, '0.0.0.0', () => s.close(() => resolve(true)));
  });

export class Manager {
  constructor(cfg) {
    this.cfg = cfg;
    this.rt = new Map(); // id -> runtime
  }

  get camaras() {
    return this.cfg.cameras;
  }

  guardar() {
    guardarConfig(this.cfg);
  }

  runtime(id) {
    if (!this.rt.has(id)) {
      this.rt.set(id, {
        running: false, status: 'detenida', error: null, mode: null, info: null,
        anunciado: VIDEO_DEFECTO, server: null, proc: null, timer: null, backoff: 3000, tail: [],
        cache: null, prep: null, progreso: 0, nota: null,
      });
    }
    return this.rt.get(id);
  }

  buscar(id) {
    return this.camaras.find((c) => c.id === Number(id));
  }

  camarasActivas() {
    return this.camaras.filter((c) => this.runtime(c.id).running);
  }

  // ---- validación ----
  async validar(entrada, existente) {
    const e = entrada || {};
    const str = (v) => (typeof v === 'string' ? v.trim() : '');
    const nueva = existente ? { ...existente } : {};
    const campo = (k, def, max = 64) => {
      if (e[k] !== undefined || !existente) {
        const v = str(e[k]) || def;
        if (v.length > max) throw new Error(`El campo ${k} es demasiado largo`);
        nueva[k] = v;
      }
    };
    campo('name', `Cámara ${nueva.id ?? ''}`.trim());
    campo('manufacturer', 'OmniGuard Sim');
    campo('model', 'VirtualCam-1');
    campo('firmware', '1.0.0', 32);
    campo('username', 'admin', 32);
    if (!/^[\w.@-]+$/.test(nueva.username)) throw new Error('Usuario inválido (solo letras, números y . _ - @)');
    if (e.password !== undefined || !existente) {
      const p = typeof e.password === 'string' && e.password ? e.password : claveAleatoria();
      if (p.length > 64 || /[\s\x00-\x1f]/.test(p)) throw new Error('Contraseña inválida (sin espacios, máx. 64)');
      nueva.password = p;
    }
    if (e.forceTranscode !== undefined || !existente) nueva.forceTranscode = !!e.forceTranscode;
    // PTZ simulado: las cámaras existentes sin el campo quedan sin PTZ; el overlay con la posición obliga a recodificar.
    if (e.ptz !== undefined || !existente) nueva.ptz = !!e.ptz;
    // video
    if (e.video !== undefined || !existente) {
      const v = str(e.video);
      if (!v) throw new Error('Elegí un video');
      const abs = path.isAbsolute(v) ? v : path.join(VIDEOS, path.basename(v));
      if (!EXT_VIDEO.has(path.extname(abs).toLowerCase())) throw new Error('Extensión de video no permitida (mp4, mkv, avi, mov)');
      let st;
      try {
        st = fs.statSync(abs);
      } catch {
        throw new Error('El archivo de video no existe');
      }
      if (!st.isFile()) throw new Error('La ruta de video no es un archivo');
      nueva.video = path.normalize(abs);
    }
    // puerto
    const pedido = e.onvifPort === '' || e.onvifPort == null ? null : Number(e.onvifPort);
    if (pedido !== null || !existente) {
      if (pedido !== null) {
        if (!Number.isInteger(pedido) || pedido < 1024 || pedido > 65535) throw new Error('Puerto ONVIF inválido (1024-65535)');
        if (PUERTOS_RESERVADOS.has(pedido)) throw new Error(`El puerto ${pedido} está reservado`);
        if (this.camaras.some((c) => c.id !== nueva.id && c.onvifPort === pedido)) throw new Error('Otra cámara ya usa ese puerto');
        nueva.onvifPort = pedido;
      } else {
        nueva.onvifPort = await this.puertoAuto();
      }
    }
    return nueva;
  }

  async puertoAuto() {
    for (let p = ONVIF_PORT_START; p < 9000; p++) {
      if (PUERTOS_RESERVADOS.has(p) || this.camaras.some((c) => c.onvifPort === p)) continue;
      if (await puertoLibre(p)) return p;
    }
    throw new Error('No hay puertos ONVIF libres');
  }

  // ---- CRUD ----
  async crear(entrada) {
    const id = this.camaras.reduce((m, c) => Math.max(m, c.id), 0) + 1;
    const base = { id, uuid: crypto.randomUUID(), serial: crypto.randomBytes(5).toString('hex').toUpperCase(), rtspPath: `sim${id}`, autostart: false };
    const e = { ...entrada, name: (entrada?.name || '').trim() || `Cámara ${id}` };
    const cam = await this.validar(e, null).then((v) => ({ ...base, ...v }));
    this.camaras.push(cam);
    this.guardar();
    escribirConfig(this.camaras);
    return cam;
  }

  async actualizar(id, entrada) {
    const cam = this.buscar(id);
    if (!cam) throw new Error('No existe la cámara');
    const nueva = await this.validar(entrada, cam);
    const corriendo = this.runtime(cam.id).running;
    if (corriendo) await this.detener(cam.id, true);
    Object.assign(cam, nueva);
    this.guardar();
    escribirConfig(this.camaras);
    if (corriendo) await this.iniciar(cam.id, true);
    return cam;
  }

  async eliminar(id) {
    const cam = this.buscar(id);
    if (!cam) throw new Error('No existe la cámara');
    await this.detener(cam.id, true);
    this.cfg.cameras = this.camaras.filter((c) => c !== cam);
    this.rt.delete(cam.id);
    this.guardar();
    escribirConfig(this.camaras);
    fs.rm(path.join(path.dirname(VIDEOS), 'snapshots', `${cam.id}.jpg`), () => {});
    this.limpiarCache();
  }

  /** Borra de data/cache lo que ninguna cámara usa (se llama al arrancar y al eliminar una cámara). */
  limpiarCache() {
    const claves = new Set(this.camaras.map((c) => claveCache(c.video)).filter(Boolean));
    const n = limpiarCache(claves);
    if (n) log(`Caché de video: ${n} archivo(s) sin uso eliminado(s)`);
  }

  videoEnUso(abs) {
    const n = path.normalize(abs).toLowerCase();
    return this.camaras.some((c) => path.normalize(c.video).toLowerCase() === n);
  }

  // ---- ciclo de vida ----
  async iniciar(id, mantener = false) {
    const cam = this.buscar(id);
    if (!cam) throw new Error('No existe la cámara');
    const rt = this.runtime(cam.id);
    if (rt.running) return;
    if (!fs.existsSync(cam.video)) throw new Error('El archivo de video ya no existe');
    rt.running = true;
    rt.status = 'iniciando';
    rt.error = null;
    rt.backoff = 3000;
    escribirConfig(this.camaras);
    try {
      if (ffmpegDisponible()) {
        rt.info = await probeVideo(cam.video);
        rt.mode = decidirModo(rt.info, cam.forceTranscode || cam.ptz);
        rt.anunciado = datosAnunciados(rt.info, rt.mode);
      } else {
        rt.info = null;
        rt.mode = null;
        rt.anunciado = VIDEO_DEFECTO;
      }
      rt.ptz?.cerrar();
      rt.ptz = cam.ptz ? new PtzState(cam.id) : null;
      rt.server = crearServidorOnvif(() => cam, () => rt.anunciado, () => rt.ptz);
      await rt.server.iniciar(cam.onvifPort);
    } catch (e) {
      rt.running = false;
      rt.status = 'error';
      rt.error = e.code === 'EADDRINUSE' ? `El puerto ${cam.onvifPort} está ocupado` : e.message;
      rt.server = null;
      throw new Error(rt.error);
    }
    if (!mantener) {
      cam.autostart = true;
      this.guardar();
    }
    log(`Cámara "${cam.name}" activa: ONVIF ${cam.onvifPort}, rtsp ${cam.rtspPath}, modo ${rt.mode || 'sin ffmpeg'}`);
    if (!ffmpegDisponible()) {
      rt.status = 'error';
      rt.error = 'ffmpeg no encontrado: la cámara responde ONVIF pero no transmite. Ejecute scripts\\descargar-ffmpeg.ps1 o: winget install --id Gyan.FFmpeg -e';
      return;
    }
    generarSnapshot(cam.video, cam.id).catch(() => {});
    this.prepararYLanzar(cam);
  }

  /**
   * Si hay que recodificar (o el sub siempre), convierte UNA vez a data/cache y publica con copy.
   * Con PTZ (overlay en vivo) o si la conversión falla, cae al modo en vivo.
   */
  prepararYLanzar(cam) {
    const rt = this.runtime(cam.id);
    rt.cache = null;
    rt.nota = null;
    rt.progreso = 0;
    if (cam.ptz || process.env.SIM_SIN_CACHE) return this.lanzarFfmpeg(cam);
    rt.status = 'preparando';
    const prep = prepararCache(cam.video, rt.info, { main: rt.mode === 'transcode', sub: true }, (p) => {
      rt.progreso = p;
    });
    rt.prep = prep;
    prep.promesa.then(
      (rutas) => {
        if (rt.prep !== prep || !rt.running) return;
        rt.prep = null;
        rt.cache = rutas;
        this.lanzarFfmpeg(cam);
      },
      (e) => {
        if (rt.prep !== prep || !rt.running) return;
        rt.prep = null;
        rt.nota = `No se pudo preparar el video (${e.message}); se recodifica en vivo (más CPU).`;
        log(`Cámara "${cam.name}": ${rt.nota}`);
        this.lanzarFfmpeg(cam);
      },
    );
  }

  lanzarFfmpeg(cam) {
    const rt = this.runtime(cam.id);
    if (!rt.running) return;
    if (rt.cache && !(fs.existsSync(rt.cache.sub) && (rt.mode !== 'transcode' || fs.existsSync(rt.cache.main)))) {
      rt.cache = null;
      rt.nota = 'Falta un archivo de la caché de video; se recodifica en vivo (más CPU).';
    }
    const args = rt.cache
      ? argsPublicarCache(rt.mode === 'transcode' ? rt.cache.main : cam.video, rt.cache.sub, rt.mode, cam.rtspPath, RTSP_PORT)
      : argsPublicar(cam.video, rt.mode, rt.info, cam.rtspPath, RTSP_PORT, null, cam.ptz ? { overlay: ptzArchivo(cam.id) } : {});
    rt.tail = [];
    rt.status = 'iniciando';
    const p = spawn(herramientas().ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    rt.proc = p;
    registrarHijo(p.pid, 'ffmpeg.exe');
    const tFin = Date.now();
    p.stderr.on('data', (d) => {
      rt.tail.push(...d.toString().split(/\r?\n/).filter(Boolean));
      rt.tail = rt.tail.slice(-6);
    });
    const marca = setTimeout(() => {
      if (rt.proc === p && rt.running) {
        rt.status = 'transmitiendo';
        rt.error = null;
      }
    }, 2500);
    p.on('error', (e) => {
      rt.error = 'No se pudo lanzar ffmpeg: ' + e.message;
    });
    p.on('exit', (code) => {
      clearTimeout(marca);
      olvidarHijo(p.pid);
      if (rt.proc !== p) return;
      rt.proc = null;
      if (!rt.running) return;
      rt.status = 'error';
      rt.error = `ffmpeg terminó (código ${code}). ${rt.tail.slice(-2).join(' | ')}`.trim();
      if (Date.now() - tFin > 20000) rt.backoff = 3000;
      const espera = rt.backoff;
      rt.backoff = Math.min(15000, Math.round(rt.backoff * 1.6));
      rt.timer = setTimeout(() => this.lanzarFfmpeg(cam), espera);
    });
  }

  async detener(id, mantener = false) {
    const cam = this.buscar(id);
    if (!cam) throw new Error('No existe la cámara');
    const rt = this.runtime(cam.id);
    rt.running = false;
    clearTimeout(rt.timer);
    const p = rt.proc;
    rt.proc = null;
    const prep = rt.prep;
    rt.prep = null;
    prep?.cancelar();
    rt.progreso = 0;
    rt.cache = null;
    if (p) {
      try {
        p.kill();
      } catch {
        /* nada */
      }
    }
    const srv = rt.server;
    rt.server = null;
    if (srv) await srv.detener();
    rt.ptz?.cerrar();
    rt.ptz = null;
    rt.status = 'detenida';
    rt.error = null;
    if (!mantener) {
      cam.autostart = false;
      this.guardar();
    }
  }

  async detenerTodo() {
    for (const c of this.camaras) {
      try {
        await this.detener(c.id, true);
      } catch {
        /* nada */
      }
    }
  }

  async arrancarAutostart() {
    for (const c of this.camaras) {
      if (c.autostart) {
        try {
          await this.iniciar(c.id, true);
        } catch (e) {
          log(`No se pudo iniciar "${c.name}": ${e.message}`);
        }
      }
    }
  }

  estado() {
    return this.camaras.map((c) => {
      const r = this.runtime(c.id);
      return {
        ...c,
        running: r.running, status: r.status, error: r.error, mode: r.mode,
        progreso: r.status === 'preparando' ? r.progreso : null, nota: r.nota, desdeCache: !!r.cache, ptzPos: r.ptz ? { ...r.ptz.pos } : null,
        videoInfo: r.info ? { codec: r.info.codec, profile: r.info.profile, width: r.info.width, height: r.info.height, fps: Math.round(r.info.fps * 100) / 100 } : null,
        hasSnapshot: fs.existsSync(path.join(path.dirname(VIDEOS), 'snapshots', `${c.id}.jpg`)),
      };
    });
  }

  estadoMediamtx() {
    return estadoMediamtx();
  }
}
