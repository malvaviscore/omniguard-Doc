import crypto from 'node:crypto';
import { decryptSecret } from '../secrets.js';

// Cliente firmado hacia el agente de un nodo NVR (nvr-agent/). Protocolo (idéntico en nvr-agent/src/sign.js):
//   X-OG-Timestamp: milisegundos Unix
//   X-OG-Signature: HMAC-SHA256 hex con la clave del nodo sobre  METODO \n ruta+query \n timestamp \n sha256(cuerpo) hex
// El agente rechaza pedidos con más de 60 s de diferencia. La clave del nodo nunca sale del servidor ni se registra.
// Los tickets de video (lectura/reproducción) se firman con la misma clave: el NVR los valida sin consultar al central.

export const SKEW_MS = 60_000;
export const AGENT_TIMEOUT_MS = 8000;

export class NvrError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.code = code; // UNREACHABLE | AUTH | BAD_RESPONSE | HTTP
    this.status = status;
  }
}

/** Normaliza la clave de emparejamiento (ignora guiones y espacios, mayúsculas). */
export const normalizeKey = (k) => String(k ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();

const sha256hex = (b) => crypto.createHash('sha256').update(b ?? '').digest('hex');

export function signRequest(key, method, pathWithQuery, body = '', ts = Date.now()) {
  const sig = crypto
    .createHmac('sha256', normalizeKey(key))
    .update([String(method).toUpperCase(), pathWithQuery, String(ts), sha256hex(body)].join('\n'))
    .digest('hex');
  return { 'X-OG-Timestamp': String(ts), 'X-OG-Signature': sig };
}

/** Ticket firmado con la clave del nodo: { u: usuario, p: path cam<id>, a: 'read'|'playback', e: expiración (s) }. */
export function makeNodeTicket(key, { userId, path, action = 'read', ttl = 120 }) {
  const payload = Buffer.from(JSON.stringify({ u: userId, p: path, a: action, e: Math.floor(Date.now() / 1000) + ttl })).toString('base64url');
  const sig = crypto.createHmac('sha256', normalizeKey(key)).update(`og-ticket\n${payload}`).digest('base64url');
  return `${payload}.${sig}`;
}

export const hostPart = (h) => (String(h).includes(':') && !String(h).startsWith('[') ? `[${h}]` : String(h));
export const agentBase = (node) => `http://${hostPart(node.host)}:${node.agent_port ?? node.agentPort}`;

/** Clave en claro de un nodo (fila de la tabla). Solo para firmar; nunca se devuelve en respuestas. */
export function nodeKey(node) {
  return decryptSecret(node.key_enc);
}

/**
 * Pide algo al agente. Devuelve el JSON (o la Response cruda con `raw: true`, que el llamador debe consumir).
 * `key` opcional: por defecto se descifra la del nodo.
 */
export async function agentRequest(node, method, pathWithQuery, { json, body, headers = {}, raw = false, timeoutMs = AGENT_TIMEOUT_MS, signal, key } = {}) {
  const k = key ?? nodeKey(node);
  const payload = json !== undefined ? JSON.stringify(json) : body ?? '';
  const sigHeaders = signRequest(k, method, pathWithQuery, payload);
  // El plazo cubre hasta recibir las cabeceras (y el cuerpo si no es raw): un stream largo (clip) no se corta por tiempo.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const cleanup = () => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  };
  let res;
  try {
    res = await fetch(agentBase(node) + pathWithQuery, {
      method,
      headers: { ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers, ...sigHeaders },
      body: payload === '' || method === 'GET' || method === 'HEAD' ? undefined : payload,
      signal: ctrl.signal,
    });
  } catch (e) {
    cleanup();
    throw new NvrError('UNREACHABLE', signal?.aborted ? 'Cancelado.' : e?.name === 'AbortError' || e?.name === 'TimeoutError' ? 'El NVR no respondió a tiempo.' : 'No se pudo conectar con el NVR (revise la dirección, el puerto y el firewall).');
  }
  if (raw) {
    clearTimeout(timer); // cabeceras recibidas; el llamador consume el cuerpo (y puede cancelar con `signal`)
    return res;
  }
  try {
    if (res.status === 401 || res.status === 403) {
      await res.body?.cancel().catch(() => {});
      throw new NvrError('AUTH', 'El NVR rechazó la clave de emparejamiento (o la hora de ambos equipos difiere más de 60 s).', res.status);
    }
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      let msg = '';
      try {
        msg = JSON.parse(text)?.message ?? '';
      } catch {
        /* no es JSON */
      }
      throw new NvrError('HTTP', msg || `El NVR respondió con error ${res.status}.`, res.status);
    }
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new NvrError('BAD_RESPONSE', 'Respuesta inválida del NVR (¿es el puerto del agente?).');
    }
  } finally {
    cleanup();
  }
}

/** Prueba de conexión con datos sin guardar (host, puerto y clave del formulario). */
export async function probeAgent({ host, agentPort, key }) {
  const node = { host, agent_port: agentPort };
  return agentRequest(node, 'GET', '/status', { key });
}
