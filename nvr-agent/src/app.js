import http from 'node:http';
import os from 'node:os';
import { Readable } from 'node:stream';
import { verifyRequest, makeTicket, parseTicket } from './sign.js';
import { Mtx, PATH_RE, basePath, confFromDesc, durationSec, redact, sourceHash } from './mediamtx.js';
import { cpuPercent, memPercent, diskInfo } from './status.js';
import { State, sweepRetention } from './state.js';
import { readVersion } from './config.js';

// Agente del nodo NVR. Todos los pedidos del servidor central llevan firma HMAC (ver sign.js); /auth lo llama MediaMTX
// (solo desde loopback) para validar los tickets de video firmados con la clave del nodo.

const MAX_BODY = 300_000;
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const MAX_PLAYBACK_SEC = 3600;
const FEATURES = ['rtspTransport']; // 1.23.1: cámaras por TCP o UDP

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', (c) => {
      n += c.length;
      if (n > MAX_BODY) {
        reject(new HttpError(413, 'TOO_LARGE', 'Cuerpo demasiado grande.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const json = (res, status, data) => {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
};

const isoOrNull = (v) => {
  const d = new Date(String(v ?? ''));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** ¿La path de MediaMTX ya tiene la configuración deseada? (solo lo estable: reemplazar corta la grabación). */
function sameConf(cur, conf) {
  if (cur.source !== conf.source || cur.rtspTransport !== conf.rtspTransport) return false;
  if (!!cur.sourceOnDemand !== !!conf.sourceOnDemand || !!cur.record !== !!conf.record) return false;
  // La retención se compara siempre (también sin grabar): corrige las paths que quedaron con el 1d por defecto.
  return durationSec(cur.recordDeleteAfter) === durationSec(conf.recordDeleteAfter);
}

/**
 * Crea el agente. `cfg` = loadConfig(); `key` = clave del nodo. Devuelve { server, state, mtx, reconcile, sweep, start, stop }.
 * `log` (opcional) recibe mensajes sin secretos.
 */
export function createAgent(cfg, { key, fetchImpl = fetch, log = () => {} } = {}) {
  const state = new State(cfg.dataDir);
  const mtx = new Mtx(cfg.mediamtxApi, { fetchImpl });
  const version = readVersion();
  let timers = [];

  // ---------- Cámaras ----------
  function validateDesc(b) {
    const source = typeof b?.source === 'string' ? b.source.trim() : '';
    if (!source || source.length > 2000 || !/^rtsps?:\/\//i.test(source)) throw new HttpError(400, 'VALIDATION', 'La fuente debe ser una URL rtsp:// o rtsps://.');
    const retentionDays = b.retentionDays === undefined ? 15 : Number(b.retentionDays);
    if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650) throw new HttpError(400, 'VALIDATION', 'Retención inválida (1 a 3650 días).');
    if (b.transport !== undefined && b.transport !== 'tcp' && b.transport !== 'udp') throw new HttpError(400, 'VALIDATION', 'Transporte inválido (tcp o udp).');
    return { source, record: b.record === true, retentionDays, alwaysOn: b.alwaysOn === true, ...(b.transport === 'udp' ? { transport: 'udp' } : {}) };
  }

  async function applyPath(name, desc) {
    await mtx.put(name, confFromDesc(desc, cfg.recordingsDir));
  }

  /** Reconcilia MediaMTX con el estado guardado (tras un reinicio de MediaMTX o del equipo, sin esperar al central). */
  async function reconcile() {
    const items = await mtx.listPaths();
    const have = new Map(items.map((i) => [i.name, i]));
    for (const [name, desc] of Object.entries(state.paths)) {
      const conf = confFromDesc(desc, cfg.recordingsDir);
      const cur = have.get(name);
      if (!cur || !sameConf(cur, conf)) await mtx.put(name, conf);
    }
    for (const name of have.keys()) if (PATH_RE.test(name) && !state.paths[name]) await mtx.remove(name);
  }

  function sweep() {
    const n = sweepRetention(cfg.recordingsDir, state);
    if (n) log(`retención: ${n} archivo(s) vencido(s) borrado(s)`);
    return n;
  }

  // ---------- Rutas ----------
  async function status() {
    const [cpu, disk] = await Promise.all([cpuPercent(), diskInfo(cfg.recordingsDir)]);
    let mediamtx = false;
    let recording = 0;
    try {
      const items = await mtx.listPaths();
      mediamtx = true;
      recording = items.filter((i) => /^cam\d+$/.test(i.name) && i.record).length;
    } catch {
      /* MediaMTX no responde */
    }
    return {
      version,
      features: FEATURES, // capacidades que el central consulta antes de asignar cámaras
      hostname: cfg.hostname ?? os.hostname(),
      platform: process.platform,
      cpuPercent: cpu,
      memPercent: memPercent(),
      disk,
      mediamtx,
      cameras: recording,
      paths: Object.keys(state.paths).length,
      time: new Date().toISOString(),
    };
  }

  async function listCameras() {
    let runtime = new Map();
    try {
      runtime = await mtx.runtimePaths();
    } catch {
      /* sin estado de ejecución */
    }
    return {
      cameras: Object.entries(state.paths).map(([path, d]) => ({
        path,
        sourceHash: sourceHash(d.source), // la fuente (con contraseña) nunca sale del agente
        record: d.record,
        retentionDays: d.retentionDays,
        alwaysOn: !!d.alwaysOn,
        ...(d.transport === 'udp' ? { transport: 'udp' } : {}),
        ready: !!runtime.get(path)?.ready,
      })),
    };
  }

  async function putCamera(name, body) {
    let b;
    try {
      b = JSON.parse(body.toString('utf8') || '{}');
    } catch {
      throw new HttpError(400, 'VALIDATION', 'Cuerpo JSON inválido.');
    }
    const desc = validateDesc(b);
    state.set(name, desc);
    try {
      await applyPath(name, desc);
      return { ok: true, applied: true };
    } catch (e) {
      // Queda guardada: el ciclo de reconciliación la aplica cuando MediaMTX responda.
      log(`no se pudo aplicar ${name} ahora: ${redact(e.message)}`);
      return { ok: true, applied: false };
    }
  }

  async function deleteCamera(name) {
    state.remove(name);
    try {
      await mtx.remove(name);
    } catch (e) {
      log(`no se pudo quitar ${name} ahora: ${redact(e.message)}`);
    }
    return { ok: true };
  }

  /** Autenticación HTTP de MediaMTX. 200 = permitido, 401 = denegado. Solo desde loopback. */
  function auth(req, res, body) {
    if (!LOOPBACK.has(req.socket.remoteAddress ?? '')) return json(res, 403, { error: 'FORBIDDEN' });
    let b = {};
    try {
      b = JSON.parse(body.toString('utf8') || '{}');
    } catch {
      return json(res, 400, { error: 'VALIDATION' });
    }
    const action = String(b.action ?? '');
    const path = String(b.path ?? '');
    const fromLocal = LOOPBACK.has(String(b.ip ?? ''));
    const ok = () => json(res, 200, {});
    const deny = () => json(res, 401, { error: 'UNAUTHORIZED' });
    if (action === 'api' || action === 'metrics' || action === 'pprof') return fromLocal ? ok() : deny();
    if (action === 'publish') return fromLocal && !PATH_RE.test(path) ? ok() : deny();
    if (action !== 'read' && action !== 'playback') return deny();
    let token = typeof b.token === 'string' && b.token ? b.token : '';
    if (!token) {
      try {
        token = new URLSearchParams(typeof b.query === 'string' ? b.query : '').get('token') ?? '';
      } catch {
        token = '';
      }
    }
    if (!token && typeof b.password === 'string') token = b.password;
    const t = parseTicket(key, token);
    // Un ticket de lectura sirve para las dos calidades de la cámara (cam<id> y cam<id>s); el de reproducción, para su cámara.
    if (!t || t.action !== action || basePath(t.path) !== basePath(path)) return deny();
    return ok();
  }

  /** Señalización WHEP hacia el MediaMTX local. */
  async function whep(req, res, body, m) {
    const [, path, session] = m;
    if (!PATH_RE.test(path)) throw new HttpError(400, 'VALIDATION', 'Ruta de video inválida.');
    const method = req.method;
    if ((method === 'POST' && session) || ((method === 'DELETE' || method === 'PATCH') && !session)) throw new HttpError(405, 'METHOD', 'Método no permitido.');
    if (method !== 'POST' && method !== 'DELETE' && method !== 'PATCH') throw new HttpError(405, 'METHOD', 'Método no permitido.');
    const headers = {};
    if (req.headers.authorization) headers.Authorization = req.headers.authorization;
    if (req.headers['content-type']) headers['Content-Type'] = req.headers['content-type'];
    let up;
    try {
      up = await fetchImpl(`${cfg.mediamtxWebrtc}/${path}/whep${session ? `/${session}` : ''}`, {
        method,
        headers,
        body: method === 'DELETE' ? undefined : body.length ? body : undefined,
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new HttpError(502, 'VIDEO_UNAVAILABLE', 'MediaMTX del NVR no disponible.');
    }
    const text = await up.text();
    const h = { 'Content-Type': /^application\/sdp/i.test(up.headers.get('content-type') ?? '') ? 'application/sdp' : 'text/plain; charset=utf-8' };
    const loc = up.headers.get('location');
    if (loc) h.Location = loc;
    res.writeHead(up.status, h);
    res.end(text);
  }

  const playbackTicket = (path) => makeTicket(key, { path, action: 'playback', ttl: 120 });

  async function playbackList(res, q) {
    const path = q.get('path') ?? '';
    if (!PATH_RE.test(path)) throw new HttpError(400, 'VALIDATION', 'Ruta de video inválida.');
    const start = isoOrNull(q.get('start'));
    const end = isoOrNull(q.get('end'));
    if (!start || !end) throw new HttpError(400, 'VALIDATION', 'start y end son requeridos (fecha ISO).');
    let up;
    try {
      up = await fetchImpl(`${cfg.mediamtxPlayback}/list?path=${encodeURIComponent(path)}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&token=${encodeURIComponent(playbackTicket(path))}`, {
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new HttpError(502, 'PLAYBACK_UNAVAILABLE', 'La reproducción del NVR no está disponible.');
    }
    // MediaMTX: 404 = sin grabaciones; 400 = la cámara no está configurada en este NVR o su carpeta de grabación aún no existe
    if (up.status === 404 || up.status === 400) return json(res, 200, { segments: [] });
    if (!up.ok) throw new HttpError(502, 'PLAYBACK_UNAVAILABLE', `La reproducción del NVR respondió con error ${up.status}.`);
    const items = await up.json().catch(() => []);
    json(res, 200, { segments: (Array.isArray(items) ? items : []).map((i) => ({ start: i.start, duration: Number(i.duration) })).filter((s) => s.start && Number.isFinite(s.duration)) });
  }

  async function playbackGet(req, res, q) {
    const path = q.get('path') ?? '';
    if (!PATH_RE.test(path)) throw new HttpError(400, 'VALIDATION', 'Ruta de video inválida.');
    const start = isoOrNull(q.get('start'));
    const duration = Number(q.get('duration'));
    if (!start || !Number.isFinite(duration) || duration < 1 || duration > MAX_PLAYBACK_SEC) throw new HttpError(400, 'VALIDATION', `start y duration (1 a ${MAX_PLAYBACK_SEC} s) son requeridos.`);
    const ctrl = new AbortController();
    res.on('close', () => ctrl.abort());
    let up;
    try {
      up = await fetchImpl(
        `${cfg.mediamtxPlayback}/get?path=${encodeURIComponent(path)}&start=${encodeURIComponent(start)}&duration=${encodeURIComponent(String(duration))}&format=mp4&token=${encodeURIComponent(playbackTicket(path))}`,
        { headers: req.headers.range ? { Range: req.headers.range } : {}, signal: ctrl.signal }
      );
    } catch {
      throw new HttpError(502, 'PLAYBACK_UNAVAILABLE', 'La reproducción del NVR no está disponible.');
    }
    if (!up.ok) {
      await up.body?.cancel().catch(() => {});
      const none = up.status === 404 || up.status === 400;
      throw new HttpError(none ? 404 : 502, none ? 'NO_RECORDING' : 'PLAYBACK_UNAVAILABLE', none ? 'No hay grabación en ese momento.' : `La reproducción del NVR respondió con error ${up.status}.`);
    }
    const h = { 'Cache-Control': 'no-store' };
    for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = up.headers.get(name);
      if (v) h[name] = v;
    }
    res.writeHead(up.status, h);
    if (!up.body) return res.end();
    const src = Readable.fromWeb(up.body);
    src.on('error', () => res.destroy());
    src.pipe(res);
  }

  // ---------- Servidor ----------
  async function handle(req, res) {
    const url = new URL(req.url, 'http://agent');
    const p = url.pathname;
    const body = req.method === 'GET' || req.method === 'HEAD' ? Buffer.alloc(0) : await readBody(req);
    if (req.method === 'POST' && p === '/auth') return auth(req, res, body);

    const v = verifyRequest(key, { method: req.method, url: req.url, headers: req.headers, body });
    if (!v.ok) {
      log(`pedido rechazado (${v.reason}) ${req.method} ${p}`);
      return json(res, 401, {
        error: 'UNAUTHORIZED',
        reason: v.reason,
        message: v.reason === 'stale' ? 'Pedido vencido: la hora del servidor central y la del NVR difieren más de 60 s.' : 'Firma inválida: la clave de emparejamiento no coincide.',
      });
    }

    if (req.method === 'GET' && p === '/status') return json(res, 200, await status());
    if (req.method === 'GET' && p === '/cameras') return json(res, 200, await listCameras());
    let m = /^\/cameras\/(cam\d+s?)$/.exec(p);
    if (m && req.method === 'PUT') return json(res, 200, await putCamera(m[1], body));
    if (m && req.method === 'DELETE') return json(res, 200, await deleteCamera(m[1]));
    if ((m = /^\/whep\/([^/]+)(?:\/([A-Za-z0-9-]+))?$/.exec(p))) return whep(req, res, body, m);
    if (req.method === 'GET' && p === '/playback/list') return playbackList(res, url.searchParams);
    if (req.method === 'GET' && p === '/playback/get') return playbackGet(req, res, url.searchParams);
    return json(res, 404, { error: 'NOT_FOUND' });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (res.headersSent) return res.destroy();
      if (e instanceof HttpError) return json(res, e.status, { error: e.code, message: e.message });
      log(`error interno: ${redact(e?.message)}`);
      json(res, 500, { error: 'INTERNAL', message: 'Error interno del agente.' });
    });
  });

  function start() {
    const loop = (fn, ms) => {
      const t = setInterval(() => Promise.resolve().then(fn).catch((e) => log(`${fn.name}: ${redact(e?.message)}`)), ms);
      t.unref?.();
      timers.push(t);
    };
    // Primera pasada enseguida; después periódicas.
    Promise.resolve().then(reconcile).catch(() => {});
    loop(reconcile, cfg.reconcileMs);
    try {
      sweep();
    } catch {
      /* sin carpeta aún */
    }
    loop(sweep, cfg.janitorMs);
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(cfg.port, cfg.bind, () => resolve(server));
    });
  }

  function stop() {
    for (const t of timers) clearInterval(t);
    timers = [];
    return new Promise((r) => server.close(() => r()));
  }

  return { server, state, mtx, reconcile, sweep, start, stop };
}
