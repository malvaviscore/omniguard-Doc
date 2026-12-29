import crypto from 'node:crypto';

// Cliente de la API de control del MediaMTX local (solo 127.0.0.1:9997) y construcción de la configuración de cada path.

export const PATH_RE = /^cam\d+s?$/;
export const basePath = (p) => String(p).replace(/^(cam\d+)s$/, '$1');

/** Quita credenciales rtsp://usuario:clave@ de cualquier texto (los errores nunca deben filtrar contraseñas de cámaras). */
export const redact = (s) => String(s ?? '').replace(/(rtsps?:\/\/)[^\s/@]*@/gi, '$1***@');

export const sourceHash = (source) => crypto.createHash('sha256').update(String(source)).digest('hex');

/** Duración de MediaMTX ("15d", "360h", "1h0m0s", "10m") en segundos; NaN si no se entiende. */
export function durationSec(s) {
  const str = String(s ?? '').trim();
  if (!str) return NaN;
  const mult = { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400 };
  let total = 0;
  let used = 0;
  for (const m of str.matchAll(/(\d+(?:\.\d+)?)(ms|d|h|m|s)/g)) {
    total += Number(m[1]) * mult[m[2]];
    used += m[0].length;
  }
  return used === str.length ? total : NaN;
}

/**
 * Configuración de MediaMTX para una cámara. Si graba: fMP4, segmentos de 10 min, borrado por retención y la cámara se
 * mantiene conectada (sin "bajo demanda"). Si no: se conecta solo cuando alguien mira.
 * La retención (y dónde están los archivos) se envía siempre: sin ella MediaMTX aplica 1d y borra lo ya grabado.
 */
export function confFromDesc(desc, recordingsDir) {
  const base = { source: desc.source, rtspTransport: desc.transport === 'udp' ? 'udp' : 'tcp' };
  const days = Math.max(1, Math.round(Number(desc.retentionDays) || 15));
  const keep = {
    recordPath: `${String(recordingsDir).replace(/\\/g, '/')}/%path/%Y-%m-%d_%H-%M-%S-%f`,
    recordFormat: 'fmp4',
    recordDeleteAfter: `${days * 24}h`,
  };
  // alwaysOn ("inicio rápido"): la calidad SD sin grabar queda conectada para que abrir la cámara no espere la conexión RTSP.
  if (!desc.record) return { ...base, sourceOnDemand: !desc.alwaysOn, record: false, ...keep };
  return {
    ...base,
    sourceOnDemand: false,
    record: true,
    ...keep,
    recordPartDuration: '1s',
    recordSegmentDuration: '10m',
  };
}

export class Mtx {
  constructor(base, { timeoutMs = 5000, fetchImpl = fetch } = {}) {
    this.base = base;
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
  }

  async call(method, url, body) {
    const res = await this.fetch(`${this.base}${url}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(redact(`MediaMTX HTTP ${res.status} ${text.slice(0, 160)}`));
      err.status = res.status;
      throw err;
    }
    return res.status === 204 ? null : res.json().catch(() => null);
  }

  /** Todas las paths configuradas (con su estado de config). */
  async listPaths() {
    const out = [];
    for (let page = 0; ; page++) {
      const r = await this.call('GET', `/v3/config/paths/list?page=${page}&itemsPerPage=500`);
      out.push(...(r?.items ?? []));
      if (!r || page + 1 >= (r.pageCount ?? 1)) break;
    }
    return out;
  }

  /** Estado en ejecución (¿hay fuente lista?). */
  async runtimePaths() {
    const m = new Map();
    for (let page = 0; ; page++) {
      const r = await this.call('GET', `/v3/paths/list?page=${page}&itemsPerPage=500`);
      for (const it of r?.items ?? []) m.set(it.name, it);
      if (!r || page + 1 >= (r.pageCount ?? 1)) break;
    }
    return m;
  }

  async put(name, conf) {
    try {
      await this.call('POST', `/v3/config/paths/replace/${name}`, conf);
    } catch (e) {
      if (e.status !== 404) throw e;
      await this.call('POST', `/v3/config/paths/add/${name}`, conf);
    }
  }

  async remove(name) {
    try {
      await this.call('DELETE', `/v3/config/paths/delete/${name}`);
    } catch (e) {
      if (e.status !== 404) throw e;
    }
  }
}
