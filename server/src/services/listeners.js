// Puertos adicionales al de compatibilidad (PORT): HTTP estándar (HTTP_PORT) y HTTPS (HTTPS_PORT, con alternativa
// HTTPS_FALLBACK_PORT). Todos entregan sus peticiones y `upgrade` al mismo servidor HTTP, así Express, Socket.IO y /sip
// son únicos. Si un puerto está ocupado nunca se toca al otro programa: se informa y el servidor sigue.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { config } from '../config.js';
import { tlsManager, redirectEnabled } from './tls/index.js';
import { ownAddresses } from './tls/names.js';
import { redirectTarget } from './urls.js';

const state = {
  http: { port: null, error: null },
  https: { port: null, error: null },
  starting: true, // hasta que startListeners termina (bien o mal)
};
const HOUR = 60 * 60 * 1000;

/** ¿Alguien atiende ya en esta dirección? */
const answers = (host, port) =>
  new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (v) => {
      s.destroy();
      resolve(v);
    };
    s.setTimeout(700, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });

const bindError = (options) =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', (e) => resolve(e.code));
    s.listen(options, () => s.close(() => resolve(null)));
  });

/**
 * ¿El puerto está ocupado o sin permiso? En Windows escuchar en doble pila puede "funcionar" aunque otro programa ya
 * escuche solo en IPv4, solo en IPv6 o en una dirección concreta, por eso además de probar el enlace se intenta conectar.
 */
export async function portBusy(port) {
  const hosts = ['127.0.0.1', '::1', ...ownAddresses().filter((a) => net.isIPv4(a))];
  if ((await Promise.all(hosts.map((h) => answers(h, port)))).some(Boolean)) return true;
  for (const options of [{ port, host: '0.0.0.0' }, { port, host: '::', ipv6Only: true }]) {
    const code = await bindError(options);
    if (code === 'EADDRINUSE' || code === 'EACCES') return true;
  }
  return false;
}

async function tryListen(server, port) {
  if (await portBusy(port)) return false;
  return new Promise((resolve) => {
    const fail = () => resolve(false);
    server.once('error', fail);
    server.listen(port, () => {
      server.removeListener('error', fail);
      server.on('error', (e) => console.error(`[http] puerto ${port}: ${e.message}`));
      resolve(true);
    });
  });
}

function forwardTo(server, main) {
  server.on('request', (req, res) => main.emit('request', req, res));
  server.on('upgrade', (req, socket, head) => main.emit('upgrade', req, socket, head));
  server.on('clientError', (err, socket) => socket.destroy());
}

async function startHttp(main) {
  const port = config.standardHttpPort;
  if (!port || port === config.httpPort) {
    if (port) state.http.port = port;
    return;
  }
  const server = http.createServer();
  forwardTo(server, main);
  if (await tryListen(server, port)) {
    state.http.port = port;
    console.log(`[http] también en el puerto ${port}`);
  } else {
    state.http.error = `El puerto ${port} está ocupado por otro programa o no hay permiso para usarlo; se sigue solo con el ${config.httpPort}.`;
    console.warn(`[http] ${state.http.error}`);
  }
}

async function startHttps(main) {
  const requested = config.httpsPort;
  if (!requested) return;
  let server = null;
  tlsManager.onChange((ctx) => server?.setSecureContext({ ...ctx, minVersion: 'TLSv1.2' }));
  await tlsManager.ensure();
  server = https.createServer({ ...tlsManager.context(), minVersion: 'TLSv1.2' });
  forwardTo(server, main);
  server.on('tlsClientError', () => {});
  const fallback = config.httpsFallbackPort;
  if (await tryListen(server, requested)) state.https.port = requested;
  else if (fallback && fallback !== requested && (await tryListen(server, fallback))) {
    state.https.port = fallback;
    state.https.error = `El puerto ${requested} está ocupado por otro programa o no hay permiso para usarlo; se usa el ${fallback}.`;
  } else {
    state.https.error = `No se pudo abrir HTTPS: el puerto ${requested}${fallback && fallback !== requested ? ` y el ${fallback}` : ''} está ocupado o sin permiso.`;
  }
  if (state.https.error) console.warn(`[https] ${state.https.error}`);
  if (state.https.port) console.log(`[https] OmniGuard en https://localhost:${state.https.port}`);
  setInterval(() => tlsManager.ensure().catch((e) => console.error(`[https] revisión del certificado: ${e.message}`)), HOUR).unref();
}

/** Abre los puertos adicionales. Un fallo aquí nunca impide que el servidor siga funcionando. */
export async function startListeners(main) {
  try {
    await startHttp(main);
  } catch (e) {
    state.http.error = 'No se pudo abrir el puerto HTTP. Revise el registro del servidor.';
    console.error(`[http] ${e.message}`);
  }
  try {
    await startHttps(main);
  } catch (e) {
    state.https.error = 'No se pudo iniciar HTTPS. Revise el registro del servidor.';
    console.error(`[https] ${e.message}`);
  }
  state.starting = false;
  // Puertos reales, para el instalador y los scripts (sin datos sensibles).
  try {
    fs.writeFileSync(path.join(path.dirname(config.dbFile), 'puertos.json'), JSON.stringify({ compat: config.httpPort, http: state.http.port, https: state.https.port }));
  } catch (e) {
    console.warn(`[http] no se pudo escribir puertos.json: ${e.message}`);
  }
}

export const httpsPort = () => state.https.port;

export function portsStatus() {
  const customError = tlsManager.customError();
  return {
    https: {
      enabled: !!config.httpsPort,
      listening: !!state.https.port,
      port: state.https.port,
      requestedPort: config.httpsPort || null,
      error: [state.https.error, customError].filter(Boolean).join(' ') || null,
      starting: state.starting && !!config.httpsPort,
    },
    http: { port: state.http.port, requestedPort: config.standardHttpPort || null, compatPort: config.httpPort, error: state.http.error, starting: state.starting },
  };
}

/** Redirección opcional de HTTP a HTTPS: solo navegación (GET/HEAD de páginas), nunca la API ni localhost. */
export function redirectToHttps(req, res, next) {
  const port = state.https.port;
  if (!port || req.secure || (req.method !== 'GET' && req.method !== 'HEAD') || !redirectEnabled()) return next();
  if (/^\/(api|socket\.io|sip)(\/|\?|$)/i.test(req.originalUrl) || !String(req.headers.accept ?? '').includes('text/html')) return next();
  const target = redirectTarget(req.headers.host, req.originalUrl, port);
  if (!target) return next();
  res.redirect(302, target);
}
