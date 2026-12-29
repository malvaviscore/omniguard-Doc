import { mtx as mtxRequest, streamsOf, sourceFor, transportOf, altPathFor } from './mediamtx.js';
import { describeRtsp } from './rtsp.js';
import { passwordOf } from './video.js';

// Stream alternativo: cuando un equipo no puede mostrar las calidades elegidas de una cámara, se busca entre sus otros
// perfiles uno en H.264 (lo muestra cualquier equipo) y se usa ese, sin convertir ni cambiar lo que se graba.
// El códec se comprueba contra la cámara (RTSP DESCRIBE): por ONVIF muchas informan H.264 aunque envíen otro.
// Solo para cámaras conectadas a este servidor; las de un nodo NVR pasan directo a la conversión.

const FOUND_MS = 10 * 60_000;
const NONE_MS = 2 * 60_000; // sin alternativa (o la cámara no respondió): se vuelve a buscar antes
const MAX_CANDIDATES = 6;
const PROBE_TIMEOUT_MS = 4000;
const PARALLEL = 2; // las cámaras aceptan pocas conexiones a la vez

const px = (s) => (s?.width ?? 0) * (s?.height ?? 0);
const looksH264 = (p) => /264/.test(String(p.encoding ?? ''));
const profilesOf = (row) => {
  if (Array.isArray(row.profiles)) return row.profiles;
  try {
    const v = JSON.parse(row.profiles ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/** Entre las opciones, la de resolución más cercana a la pedida (sin datos: la mayor para HD y la menor para SD). */
export function closest(options, wanted, quality) {
  const score = (o) => {
    if (!px(o)) return Number.MAX_SAFE_INTEGER;
    if (px(wanted)) return Math.abs(Math.log(px(o) / px(wanted)));
    return quality === 'main' ? -px(o) : px(o);
  };
  return [...options].sort((a, b) => score(a) - score(b))[0] ?? null;
}

export function createAltStreams({ mtx = mtxRequest, describe = describeRtsp, passwordFor = passwordOf, now = Date.now, log = (...a) => console.log('[stream alternativo]', ...a) } = {}) {
  const cache = new Map(); // cámara -> { key, until, promise }

  async function probeAll(row, candidates) {
    const opts = { username: row.username || '', password: passwordFor(row), timeoutMs: PROBE_TIMEOUT_MS };
    const found = [];
    const queue = [...candidates];
    const worker = async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        const r = await describe(p.uri, opts).catch(() => null);
        if (r?.ok && r.video?.codec === 'H264') found.push({ uri: p.uri, name: p.name ?? String(p.token), width: r.video.width ?? p.width ?? null, height: r.video.height ?? p.height ?? null });
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    return found;
  }

  /** Streams en H.264 de la cámara distintos de los elegidos para verla y grabarla. */
  function options(row) {
    const { main, sub } = streamsOf(row);
    const used = new Set([main?.uri, sub?.uri]);
    const candidates = [];
    for (const p of profilesOf(row)) {
      if (!p?.uri || used.has(p.uri)) continue;
      used.add(p.uri);
      candidates.push(p);
    }
    if (!candidates.length) return Promise.resolve([]);
    candidates.sort((a, b) => Number(looksH264(b)) - Number(looksH264(a)));
    const list = candidates.slice(0, MAX_CANDIDATES);
    const key = JSON.stringify([row.host, row.username, row.password, list.map((p) => p.uri)]);
    const hit = cache.get(row.id);
    if (hit && hit.key === key && hit.until > now()) return hit.promise;
    const entry = { key, until: Infinity, promise: null };
    entry.promise = Promise.resolve()
      .then(() => probeAll(row, list))
      .catch(() => [])
      .then((found) => {
        entry.until = now() + (found.length ? FOUND_MS : NONE_MS);
        return found;
      });
    cache.set(row.id, entry);
    return entry.promise;
  }

  async function ensurePath(row, quality, uri) {
    const name = altPathFor(row.id, quality);
    const conf = { source: sourceFor(row, uri), sourceOnDemand: true, rtspTransport: transportOf(row), record: false };
    if (!conf.source) return null;
    try {
      // Si ya está igual no se toca: reemplazarla cortaría a quien la está mirando.
      const cur = await mtx('GET', `/v3/config/paths/get/${name}`);
      if (cur?.source === conf.source && cur?.rtspTransport === conf.rtspTransport) return name;
      await mtx('POST', `/v3/config/paths/replace/${name}`, conf);
    } catch (e) {
      if (e.status !== 404) throw e;
      await mtx('POST', `/v3/config/paths/add/${name}`, conf);
    }
    return name;
  }

  /**
   * Stream compatible para la calidad pedida, listo para verse: { path, name, width, height, adequate } o null.
   * adequate = false: tiene bastante menos resolución que la HD pedida (conviene convertir y usarlo solo como respaldo).
   */
  async function acquire(row, quality) {
    if (row.nvr_id) return null;
    const { main, sub } = streamsOf(row);
    const wanted = quality === 'sub' && sub ? sub : main;
    const best = closest(await options(row), wanted, quality);
    if (!best) return null;
    try {
      const path = await ensurePath(row, quality, best.uri);
      if (!path) return null;
      const adequate = quality !== 'main' || !px(best) || !px(wanted) || px(best) >= px(wanted) / 2;
      return { path, name: best.name, width: best.width, height: best.height, adequate };
    } catch (e) {
      log(`cámara #${row.id}: ${String(e.message).replace(/(rtsps?:\/\/)[^\s/@]*@/gi, '$1***@')}`);
      return null;
    }
  }

  return { acquire };
}

export const altStreams = createAltStreams();
