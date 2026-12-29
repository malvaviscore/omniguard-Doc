// TLS para BioStar X: huella SHA-256 fijada (pinning) en lugar de desactivar la verificacion.
import https from 'node:https';
import tls from 'node:tls';
import crypto from 'node:crypto';

export function normalizeFingerprint(fp) {
  return String(fp ?? '').replace(/[^0-9a-fA-F]/g, '').toLowerCase();
}
export function formatFingerprint(fp) {
  return normalizeFingerprint(fp).toUpperCase().replace(/(..)(?=.)/g, '$1:');
}
export function fingerprintsEqual(a, b) {
  const x = Buffer.from(normalizeFingerprint(a)); const y = Buffer.from(normalizeFingerprint(b));
  return x.length === 64 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Normaliza una URL o IP: agrega https:// y conserva el puerto. Devuelve { origin, host, port }. */
export function normalizeBaseUrl(input) {
  let s = String(input ?? '').trim();
  if (!s) throw new Error('Falta la URL o IP de BioStar X');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { throw new Error('URL de BioStar X invalida'); }
  if (u.protocol !== 'https:') throw new Error('BioStar X solo se conecta por HTTPS');
  return { origin: u.origin, host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port || 443) };
}

/**
 * Lee el certificado que presenta el servidor SIN confiar en el ni enviar datos.
 * Devuelve { fingerprint256, subject, issuer, validFrom, validTo, authorized }.
 */
export function probeCertificate(url, { timeoutMs = 10000 } = {}) {
  const { host, port } = normalizeBaseUrl(url);
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port, servername: tls.isIP(host) ? undefined : host, rejectUnauthorized: false });
    const fail = (e) => { socket.destroy(); reject(e); };
    socket.setTimeout(timeoutMs, () => fail(new Error('Tiempo de espera agotado al leer el certificado')));
    socket.once('error', fail);
    socket.once('secureConnect', () => {
      const c = socket.getPeerCertificate();
      const out = {
        fingerprint256: c.fingerprint256, subject: c.subject?.CN ? c.subject : c.subject || {}, issuer: c.issuer || {},
        validFrom: c.valid_from, validTo: c.valid_to, authorized: socket.authorized === true,
      };
      socket.end();
      resolve(out);
    });
  });
}

/**
 * Agente HTTPS que, con huella fijada, solo entrega el socket a la peticion DESPUES de comprobar que el
 * certificado presentado coincide; asi no se envia ningun dato (ni la contrasena) a un servidor distinto.
 * Sin huella usa la verificacion normal de Node.
 */
export function createAgent({ pinnedFingerprint = null, maxSockets = 4 } = {}) {
  const base = { keepAlive: true, maxSockets, timeout: 0 };
  if (!pinnedFingerprint) return new https.Agent(base);
  class PinnedAgent extends https.Agent {
    createConnection(options, cb) {
      const socket = tls.connect({
        host: options.host, port: options.port, servername: tls.isIP(options.host) ? undefined : options.host, rejectUnauthorized: false,
      });
      socket.once('error', (e) => cb(e));
      socket.once('secureConnect', () => {
        socket.removeAllListeners('error');
        const cert = socket.getPeerCertificate();
        if (!fingerprintsEqual(cert.fingerprint256, pinnedFingerprint)) {
          const err = new Error('El certificado de BioStar X no coincide con el aceptado');
          err.code = 'CERT_PINNING_MISMATCH';
          err.presentedFingerprint = cert.fingerprint256;
          socket.destroy();
          return cb(err);
        }
        cb(null, socket);
      });
    }
  }
  return new PinnedAgent(base);
}
