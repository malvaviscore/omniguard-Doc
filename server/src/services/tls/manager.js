// Certificados de <datos>/tls: CA propia, certificado del servidor y certificado propio opcional. Las claves se guardan
// cifradas (encrypt) y la escritura es atómica. No depende de la base: se le pasan el cifrado y la auditoría.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import tls from 'node:tls';
import { createCa, createServerCert, readCustom, caHostOf, sanOf, splitPem, covers, CertError } from './certs.js';
import { hostLabel, ownAddresses, wantedNames, ipToBytes } from './names.js';

export { CertError };
const DAY = 24 * 60 * 60 * 1000;
const RENEW_BEFORE = 30 * DAY;
const iso = (s) => new Date(s).toISOString();

export function createTlsManager({ dir, encrypt, decrypt, audit = () => {}, hostname = () => os.hostname(), addresses = ownAddresses, now = () => new Date() }) {
  const file = (n) => path.join(dir, n);
  let server = null; // { certPem, keyPem }
  let custom = null; // { certPem, keyPem }
  let customError = null;
  let customLoaded = false;
  let listener = () => {};
  let applied = '';
  let queue = Promise.resolve();
  /** Una operación a la vez (revisión horaria y cargas desde la API). */
  const serial = (fn) => {
    const next = queue.then(fn);
    queue = next.catch(() => {});
    return next;
  };

  const read = (n) => {
    try {
      return fs.readFileSync(file(n), 'utf8');
    } catch {
      return null;
    }
  };
  function write(n, text) {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = file(`${n}.tmp`);
    fs.writeFileSync(tmp, text, { mode: 0o600 });
    fs.renameSync(tmp, file(n));
  }
  /** { certPem, keyPem, x509 } si el par se lee y corresponde; null si no. */
  function readPair(name) {
    const certPem = read(`${name}.crt`);
    const enc = read(`${name}.key.enc`);
    if (!certPem || !enc) return null;
    try {
      const keyPem = decrypt(enc.trim());
      const x509 = new crypto.X509Certificate(certPem);
      return x509.checkPrivateKey(crypto.createPrivateKey(keyPem)) ? { certPem, keyPem, x509 } : null;
    } catch {
      return null;
    }
  }
  function writePair(name, { certPem, keyPem }) {
    write(`${name}.key.enc`, encrypt(keyPem));
    write(`${name}.crt`, certPem);
  }

  const active = () => (custom ? { source: 'custom', ...custom } : server ? { source: 'omniguard', ...server } : null);
  function notify() {
    const a = active();
    if (!a) return;
    const key = crypto.createHash('sha256').update(a.certPem).digest('hex');
    if (key === applied) return;
    applied = key;
    listener({ cert: a.certPem, key: a.keyPem });
  }

  function loadCustom() {
    customLoaded = true;
    custom = null;
    customError = null;
    if (!fs.existsSync(file('custom.crt'))) return;
    let pair = readPair('custom');
    try {
      if (pair) tls.createSecureContext({ cert: pair.certPem, key: pair.keyPem });
    } catch {
      pair = null;
    }
    if (!pair) customError = 'No se pudo leer el certificado propio; se usa el de OmniGuard.';
    else if (Date.parse(pair.x509.validTo) <= now().getTime()) customError = `El certificado propio venció el ${new Date(pair.x509.validTo).toLocaleDateString('es-CL')}; se usa el de OmniGuard.`;
    else custom = { certPem: pair.certPem, keyPem: pair.keyPem };
    if (customError) console.warn(`[https] ${customError}`);
  }

  async function ensureOwn() {
    const t = now().getTime();
    let ca = readPair('ca');
    let reason = null;
    if (!ca || Date.parse(ca.x509.validTo) - t < RENEW_BEFORE || !caHostOf(ca.certPem)) {
      const host = hostLabel(hostname());
      writePair('ca', await createCa(host, now()));
      ca = readPair('ca');
      audit('tls_ca_created', { name: `OmniGuard CA ${host}`, notAfter: iso(ca.x509.validTo) });
      reason = 'ca';
    }
    const caHost = caHostOf(ca.certPem);
    const want = wantedNames({ host: hostLabel(hostname()), caHost, addresses: addresses() });
    const cur = readPair('server');
    const first = !fs.existsSync(file('server.crt'));
    if (!reason) {
      if (!cur || !cur.x509.verify(ca.x509.publicKey)) reason = 'ca';
      else if (Date.parse(cur.x509.validTo) - t < RENEW_BEFORE) reason = 'vencimiento';
      else {
        const have = sanOf(cur.x509);
        const haveIps = new Set(have.ips.map((i) => ipToBytes(i)?.toString('hex')));
        if (want.dns.some((n) => !have.dns.includes(n)) || want.ips.some((i) => !haveIps.has(ipToBytes(i).toString('hex')))) reason = 'nombres';
      }
    }
    if (!reason) {
      server = { certPem: cur.certPem, keyPem: cur.keyPem };
      return;
    }
    const issued = await createServerCert({ caCertPem: ca.certPem, caKeyPem: ca.keyPem, ...want, now: now() });
    writePair('server', issued);
    server = issued;
    if (!first) audit('tls_cert_renewed', { reason, names: [...want.dns, ...want.ips] });
  }

  return {
    onChange(fn) {
      listener = fn;
    },
    /** Crea o renueva lo que haga falta y, si cambió el certificado en uso, avisa a onChange. */
    ensure: () =>
      serial(async () => {
        await ensureOwn();
        if (!customLoaded) loadCustom();
        notify();
      }),
    context() {
      const a = active();
      return a ? { cert: a.certPem, key: a.keyPem } : null;
    },
    /** Certificado público de la CA (null si no existe o hay un certificado propio activo). */
    caPem() {
      if (!customLoaded) loadCustom();
      return custom ? null : read('ca.crt');
    },
    installCustom: (body) =>
      serial(async () => {
        const c = readCustom(body ?? {}, now());
        writePair('custom', c);
        custom = { certPem: c.certPem, keyPem: c.keyPem };
        customError = null;
        customLoaded = true;
        notify();
        return { names: [...sanOf(c.x509).dns, ...sanOf(c.x509).ips], notAfter: iso(c.x509.validTo) };
      }),
    removeCustom: () =>
      serial(async () => {
        const had = fs.existsSync(file('custom.crt'));
        for (const n of ['custom.crt', 'custom.key.enc']) fs.rmSync(file(n), { force: true });
        custom = null;
        customError = null;
        customLoaded = true;
        notify();
        return had;
      }),
    customError: () => customError,
    /** Datos públicos del certificado en uso; `host` es la dirección con que se llegó (para avisar si no la cubre). */
    status(host = '') {
      if (!customLoaded) loadCustom();
      if (!server) {
        const pair = readPair('server');
        if (pair) server = { certPem: pair.certPem, keyPem: pair.keyPem };
      }
      const a = active();
      const caPem = read('ca.crt');
      const ca = caPem ? new crypto.X509Certificate(caPem) : null;
      const x = a ? new crypto.X509Certificate(splitPem(a.certPem)[0]) : null;
      const warnings = [];
      if (customError) warnings.push(customError);
      if (x) {
        if (a.source === 'custom') {
          const left = Date.parse(x.validTo) - now().getTime();
          if (left <= 0) warnings.push('El certificado propio está vencido.');
          else if (left < RENEW_BEFORE) warnings.push(`El certificado propio vence en ${Math.ceil(left / DAY)} días.`);
        }
        if (host && !covers(x, host)) warnings.push(`El certificado no cubre la dirección «${String(host).slice(0, 100)}».`);
      }
      const san = x ? sanOf(x) : { dns: [], ips: [] };
      return {
        source: a?.source ?? 'omniguard',
        names: [...san.dns, ...san.ips],
        notBefore: x ? iso(x.validFrom) : null,
        notAfter: x ? iso(x.validTo) : null,
        fingerprint: x?.fingerprint256 ?? null,
        issuer: x ? x.issuer.replace(/\n/g, ', ') : null,
        caFingerprint: ca?.fingerprint256 ?? null,
        caNotAfter: ca ? iso(ca.validTo) : null,
        warnings,
      };
    },
  };
}
