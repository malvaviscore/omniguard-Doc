// Intermediario SIP sobre WebSocket: el navegador se conecta a /sip (mismo origen, con su sesión) y el servidor reenvía a
// wss://Asterisk:<puerto>/ws comprobando la huella del certificado ANTES de enviar nada.
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import { WebSocket, WebSocketServer } from 'ws';
import { loadUser } from '../../middleware.js';
import { sessionMiddleware, sessionStore } from '../webSession.js';
import { totpInfo } from '../totp.js';
import { sameOrigin } from '../urls.js';
import { isLocked } from '../../license.js';
import { getSettings } from './settings.js';
import { certFingerprint } from './index.js';

export const MAX_PER_USER = 5;
const MAX_MESSAGE = 64 * 1024;
const MAX_QUEUE_MESSAGES = 32;
const MAX_QUEUE_BYTES = 256 * 1024;
const MAX_BUFFERED = 1024 * 1024;
const CONNECT_MS = 10_000;
const HEARTBEAT_MS = 30_000;

const connections = new Set(); // { userId, sid, version, client, upstream, ... }
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE, perMessageDeflate: false, handleProtocols: () => 'sip' });

/** Código de rechazo o null: las mismas reglas que la API. */
function accessError(userId, version) {
  const u = userId ? loadUser(userId) : null;
  if (!u || !u.active || (version ?? 0) !== u.session_version) return 401;
  if (u.must_change_password || totpInfo(u.id).mustSetup || isLocked()) return 403;
  return getSettings().enabled ? null : 503;
}

const readSession = (req) =>
  new Promise((resolve) => {
    const res = new http.ServerResponse(req);
    sessionMiddleware(req, res, (err) => resolve(err ? null : req.session));
  });

function reject(socket, status) {
  socket.write(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

/** Socket TLS ya verificado contra la huella; null si no se pudo conectar. Lanza si la huella no coincide. */
function openTls(host, port, fingerprint, timeout) {
  return new Promise((resolve, rejectPromise) => {
    const sock = tls.connect({ host, port, rejectUnauthorized: false, ...(net.isIP(host) ? {} : { servername: host }) });
    const fail = () => {
      sock.destroy();
      resolve(null);
    };
    const timer = setTimeout(fail, timeout);
    sock.once('error', () => {
      clearTimeout(timer);
      fail();
    });
    sock.once('secureConnect', () => {
      clearTimeout(timer);
      const raw = sock.getPeerCertificate()?.raw;
      const got = raw ? crypto.createHash('sha256').update(raw).digest('hex') : '';
      if (got !== fingerprint) {
        sock.destroy();
        return rejectPromise(new Error('huella del certificado de Asterisk no coincide'));
      }
      sock.on('error', () => {});
      resolve(sock);
    });
  });
}

async function connectUpstream(c) {
  const s = getSettings();
  const fingerprint = await certFingerprint();
  if (!fingerprint) throw new Error('no se pudo obtener la huella del certificado de Asterisk');
  let socket = null;
  let host = null;
  for (const h of [...new Set(['127.0.0.1', s.publicHost].filter(Boolean))]) {
    host = h.replace(/^\[|\]$/g, '');
    socket = await openTls(host, s.wssPort, fingerprint, CONNECT_MS / 2);
    if (socket) break;
  }
  if (!socket) throw new Error('Asterisk no responde');
  if (c.closed) return socket.destroy();
  const url = `wss://${host.includes(':') ? `[${host}]` : host}:${s.wssPort}/ws`;
  const up = new WebSocket(url, 'sip', { createConnection: () => socket, maxPayload: MAX_MESSAGE, perMessageDeflate: false, handshakeTimeout: CONNECT_MS });
  c.upstream = up;
  up.on('open', () => {
    clearTimeout(c.connectTimer);
    for (const [data, binary] of c.queue) up.send(data, { binary });
    c.queue = [];
  });
  up.on('message', (data, binary) => relay(c, c.client, data, binary));
  up.on('pong', () => (c.upAlive = true));
  up.on('error', () => drop(c, 1011));
  up.on('close', () => drop(c, 1000));
}

function relay(c, to, data, binary) {
  if (to.readyState !== WebSocket.OPEN) return;
  if (to.bufferedAmount > MAX_BUFFERED) return drop(c, 1008, true);
  to.send(data, { binary });
}

/** Cierra ambos lados. `hard` corta sin esperar (revocaciones y abusos). */
function drop(c, code = 1000, hard = false) {
  if (c.closed) return;
  c.closed = true;
  connections.delete(c);
  clearTimeout(c.connectTimer);
  clearInterval(c.heartbeat);
  c.queue = [];
  for (const ws of [c.client, c.upstream]) {
    if (!ws) continue;
    if (hard || ws.readyState === WebSocket.CONNECTING) ws.terminate();
    else {
      ws.close(code);
      setTimeout(() => ws.terminate(), 2000).unref();
    }
  }
}

function accept(c, client) {
  c.client = client;
  client.on('error', () => drop(c, 1002));
  client.on('close', () => drop(c, 1000));
  client.on('pong', () => (c.alive = true));
  client.on('message', (data, binary) => {
    if (c.upstream?.readyState === WebSocket.OPEN) return relay(c, c.upstream, data, binary);
    c.queuedBytes += data.length;
    if (c.queue.length >= MAX_QUEUE_MESSAGES || c.queuedBytes > MAX_QUEUE_BYTES) return drop(c, 1008, true);
    c.queue.push([data, binary]);
  });
  if (c.closed) return client.terminate();
  c.connectTimer = setTimeout(() => drop(c, 1011, true), CONNECT_MS);
  c.heartbeat = setInterval(() => {
    // La sesión puede haber vencido o sido revocada desde fuera del servidor (línea de comandos).
    sessionStore.get(c.sid, (err, sess) => {
      if (err || !sess || accessError(sess.userId, sess.sessionVersion)) return drop(c, 1008, true);
      if (!c.alive || (c.upstream?.readyState === WebSocket.OPEN && !c.upAlive)) return drop(c, 1001, true);
      c.alive = false;
      c.upAlive = false;
      client.ping();
      if (c.upstream?.readyState === WebSocket.OPEN) c.upstream.ping();
    });
  }, HEARTBEAT_MS);
  connectUpstream(c).catch((e) => {
    console.warn(`[telefonía] intermediario SIP: ${e.message}`);
    drop(c, 1011);
  });
}

async function handle(req, socket, head) {
  if (!sameOrigin(req.headers.origin, req.headers.host)) return reject(socket, 403);
  const offered = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((p) => p.trim());
  if (!offered.includes('sip')) return reject(socket, 400);
  const sess = await readSession(req);
  const userId = sess?.userId;
  const status = userId ? accessError(userId, sess.sessionVersion) : 401;
  if (status) return reject(socket, status);
  if (socket.destroyed) return;
  if ([...connections].filter((c) => c.userId === userId).length >= MAX_PER_USER) return reject(socket, 503);
  const c = { userId, sid: req.sessionID, client: null, upstream: null, queue: [], queuedBytes: 0, closed: false, alive: true, upAlive: true };
  connections.add(c);
  const aborted = () => {
    if (!c.client) {
      c.closed = true;
      connections.delete(c);
    }
  };
  socket.once('close', aborted);
  wss.handleUpgrade(req, socket, head, (client) => accept(c, client));
}

/**
 * Único manejador de `upgrade` del servidor: /socket.io lo atiende engine.io (con destroyUpgrade: false), /sip este
 * módulo y todo lo demás se cierra.
 */
export function attachSipProxy(server) {
  server.on('upgrade', (req, socket, head) => {
    const url = String(req.url);
    if (url.startsWith('/socket.io/')) return;
    socket.on('error', () => {});
    if (url.split('?')[0] !== '/sip') return socket.destroy();
    handle(req, socket, head).catch((e) => {
      console.error(`[telefonía] intermediario SIP: ${e.message}`);
      socket.destroy();
    });
  });
}

export function closeUserSip(userId, { keepSid = null } = {}) {
  for (const c of [...connections]) if (c.userId === Number(userId) && !(keepSid && c.sid === keepSid)) drop(c, 1008, true);
}
export function closeSessionSip(sid) {
  for (const c of [...connections]) if (c.sid === sid) drop(c, 1008, true);
}
export function closeAllSip() {
  for (const c of [...connections]) drop(c, 1001, true);
}
