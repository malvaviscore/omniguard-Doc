// Cliente ARI de Asterisk: REST (fetch + autenticación Basic) y websocket de eventos con reconexión (backoff exponencial).
// Nunca lanza errores no controlados: los fallos de conexión se informan por el evento 'disconnected' y se reintenta.
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';

export class AriError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

export const MSG_BAD_PASSWORD = 'La contraseña ARI guardada no coincide con la de Asterisk. En Telefonía > Conexión, desde la aplicación de escritorio de la PC del servidor, use «Conectar con Asterisk» para elegir una nueva.';
export const MSG_REFUSED = 'Asterisk no responde en esa dirección (conexión rechazada). Revise que esté encendido y que la URL de ARI sea correcta. Si se acaba de iniciar, puede tardar unos minutos.';

const basic = (u, p) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;

export class AriClient extends EventEmitter {
  /** @param {() => object} getSettings devuelve la configuración efectiva (ariUrl, ariUser, ariPassword, appName, enabled). */
  constructor(getSettings, { minDelayMs, maxDelayMs = 30000 } = {}) {
    super();
    this.getSettings = getSettings;
    this.minDelayMs = Number(minDelayMs ?? process.env.OMNICONTROL_ARI_RECONNECT_MS ?? 1000);
    this.maxDelayMs = maxDelayMs;
    this.connected = false;
    this.ws = null;
    this.timer = null;
    this.attempt = 0;
    this.stopped = true;
    this.lastError = null;
  }

  /** Llamada REST. `query` admite valores repetidos (arrays). Devuelve el JSON (o null si no hay cuerpo). */
  async request(method, path, { query, body, timeoutMs = 8000 } = {}) {
    const s = this.getSettings();
    const url = new URL(`${s.ariUrl}/ari${path.startsWith('/') ? path : `/${path}`}`);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v === undefined || v === null) continue;
      for (const item of Array.isArray(v) ? v : [v]) url.searchParams.append(k, String(item));
    }
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: { Authorization: basic(s.ariUser, s.ariPassword), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      if (e?.cause?.code === 'ECONNREFUSED') throw new AriError(MSG_REFUSED);
      throw new AriError(`No se pudo contactar con Asterisk (${e?.cause?.code ?? e?.name ?? 'error de red'}).`);
    }
    const text = await res.text();
    if (res.status === 401) throw new AriError(MSG_BAD_PASSWORD, 401);
    if (!res.ok) {
      let msg = text;
      try {
        msg = JSON.parse(text)?.message ?? text;
      } catch {
        /* texto plano */
      }
      throw new AriError(`ARI ${method} ${path} -> HTTP ${res.status}${msg ? `: ${String(msg).slice(0, 160)}` : ''}`, res.status);
    }
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  /** Descarga binaria (grabaciones): devuelve { status, contentType, buffer }. */
  async download(path, { timeoutMs = 30000 } = {}) {
    const s = this.getSettings();
    let res;
    try {
      res = await fetch(`${s.ariUrl}/ari${path}`, { headers: { Authorization: basic(s.ariUser, s.ariPassword) }, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new AriError(`No se pudo contactar con Asterisk (${e?.cause?.code ?? e?.name ?? 'error de red'}).`);
    }
    if (!res.ok) throw new AriError(`ARI GET ${path} -> HTTP ${res.status}`, res.status);
    return { status: res.status, contentType: res.headers.get('content-type') ?? 'application/octet-stream', buffer: Buffer.from(await res.arrayBuffer()) };
  }

  /** Inicia (o reinicia) la conexión del websocket de eventos. */
  start() {
    this.stopped = false;
    this.attempt = 0;
    this.#open();
  }

  /** Cierra la conexión y deja de reintentar. */
  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.removeAllListeners();
      ws.on('error', () => {});
      try {
        ws.terminate();
      } catch {
        /* ya cerrado */
      }
    }
    if (this.connected) {
      this.connected = false;
      this.emit('disconnected', null);
    }
  }

  #open() {
    if (this.stopped) return;
    const s = this.getSettings();
    let ws;
    try {
      const u = new URL(s.ariUrl);
      const proto = u.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${u.host}/ari/events?app=${encodeURIComponent(s.appName)}&subscribeAll=true`, {
        headers: { Authorization: basic(s.ariUser, s.ariPassword) },
        handshakeTimeout: 5000,
      });
    } catch (e) {
      this.lastError = e?.message ?? 'URL de ARI inválida';
      this.#retry();
      return;
    }
    this.ws = ws;
    let closed = false;
    const fail = (err) => {
      if (closed) return;
      closed = true;
      if (this.ws === ws) this.ws = null;
      const was = this.connected;
      this.connected = false;
      if (/server response: 401/.test(err?.message ?? '')) err = new AriError(MSG_BAD_PASSWORD, 401);
      else if (err?.code === 'ECONNREFUSED') err = new AriError(MSG_REFUSED);
      this.lastError = err?.message ? String(err.message).slice(0, 300) : this.lastError;
      try {
        ws.terminate();
      } catch {
        /* ya cerrado */
      }
      if (was) this.emit('disconnected', err ?? null);
      else if (err) this.emit('connect-failed', err);
      this.#retry();
    };
    ws.on('open', () => {
      if (this.ws !== ws) return;
      this.attempt = 0;
      this.connected = true;
      this.lastError = null;
      this.emit('connected');
    });
    ws.on('message', (data) => {
      let ev;
      try {
        ev = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (ev && typeof ev.type === 'string') {
        try {
          this.emit('event', ev);
        } catch (e) {
          console.error('[telefonía] error en un manejador de eventos ARI:', e);
        }
      }
    });
    ws.on('error', (e) => fail(e));
    ws.on('close', () => fail(null));
  }

  #retry() {
    if (this.stopped) return;
    const delay = Math.min(this.maxDelayMs, this.minDelayMs * 2 ** Math.min(this.attempt, 10));
    this.attempt++;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.#open(), delay);
    this.timer.unref?.();
  }
}
