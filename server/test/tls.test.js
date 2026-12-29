// Certificados (en proceso, carpeta temporal): CA con restricciones de nombre, TLS real, renovación en caliente y
// certificado propio PEM/PFX. Si no hay `openssl` se verifica solo con Node.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import forge from 'node-forge';
import { createTlsManager, CertError } from '../src/services/tls/manager.js';
import { createServerCert, readCustom, caHostOf, splitPem } from '../src/services/tls/certs.js';
import { ipPermitted } from '../src/services/tls/names.js';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-tls-'));
after(() => fs.rmSync(WORK, { recursive: true, force: true }));
let openssl = null;
try {
  execFileSync('openssl', ['version']);
  openssl = 'openssl';
} catch {
  /* sin openssl */
}

const DAY = 86_400_000;
const audits = [];
let addresses = ['192.168.10.20', '8.8.8.8'];
let shift = 0;
let key = crypto.randomBytes(32);
// Cifrado de prueba con clave cambiable (para simular que cambió el secreto del servidor).
const encrypt = (t) => {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(t, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
};
const decrypt = (s) => {
  const b = Buffer.from(s, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
};
const DIR = path.join(WORK, 'tls');
const make = (dir = DIR) =>
  createTlsManager({ dir, encrypt, decrypt, audit: (a, d) => audits.push([a, d]), hostname: () => 'Equipo-Prueba', addresses: () => addresses, now: () => new Date(Date.now() + shift) });
const readFile = (n) => fs.readFileSync(path.join(DIR, n), 'utf8');
const x509 = (pem) => new crypto.X509Certificate(pem);

/** Conexión TLS real confiando solo en `ca`; devuelve la huella presentada. */
function connect(port, ca, { servername = 'localhost', host = '127.0.0.1' } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request({ host, port, ca, agent: false, path: '/', ...(servername ? { servername } : {}) }, (res) => {
      const fp = res.socket.getPeerCertificate().fingerprint256;
      res.resume();
      res.on('end', () => resolve(fp));
    });
    req.on('error', reject);
    req.end();
  });
}
async function serve(ctx, fn) {
  const server = https.createServer(ctx, (req, res) => res.end('ok'));
  await new Promise((r) => server.listen(0, r));
  try {
    return await fn(server, server.address().port);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test('CA y certificado: restricciones, SAN, cifrado de claves y conexión TLS real', async () => {
  const m = make();
  await m.ensure();
  assert.equal(audits.filter((a) => a[0] === 'tls_ca_created').length, 1);
  for (const n of ['ca.key.enc', 'server.key.enc']) assert.ok(!readFile(n).includes('PRIVATE KEY'));
  const ca = x509(readFile('ca.crt'));
  const leaf = x509(readFile('server.crt'));
  assert.equal(ca.ca, true);
  assert.equal(leaf.ca, false);
  assert.equal(caHostOf(readFile('ca.crt')), 'equipo-prueba');
  const ext = forge.pki.certificateFromPem(readFile('ca.crt')).extensions;
  assert.equal(ext.find((e) => e.id === '2.5.29.30').critical, true);
  assert.equal(ext.find((e) => e.name === 'basicConstraints').pathLenConstraint, 0);
  assert.ok(leaf.verify(ca.publicKey));
  for (const n of ['DNS:equipo-prueba', 'DNS:equipo-prueba.local', 'DNS:localhost', 'IP Address:192.168.10.20', 'IP Address:127.0.0.1']) assert.ok(leaf.subjectAltName.includes(n), n);
  assert.ok(!leaf.subjectAltName.includes('8.8.8.8'), 'una IP pública se omite');
  assert.ok((Date.parse(leaf.validTo) - Date.parse(leaf.validFrom)) / DAY === 397);
  assert.ok(Date.parse(leaf.validFrom) < Date.now() - 0.9 * DAY);
  assert.ok((Date.parse(ca.validTo) - Date.now()) / DAY > 3600);
  assert.ok(ipPermitted('10.1.2.3') && ipPermitted('fd00::5') && !ipPermitted('172.32.0.1') && !ipPermitted('2001:db8::1'));
  if (openssl) execFileSync(openssl, ['verify', '-CAfile', path.join(DIR, 'ca.crt'), '-purpose', 'sslserver', path.join(DIR, 'server.crt')], { stdio: 'pipe' });
  await serve(m.context(), async (server, port) => {
    await connect(port, readFile('ca.crt'));
    await connect(port, readFile('ca.crt'), { servername: '' }); // por IP
    await assert.rejects(connect(port, undefined), /self.signed|unable to/i);
  });
});

test('un certificado para example.com o una IP pública firmado por la CA es rechazado', async () => {
  const caPem = readFile('ca.crt');
  const caKey = decrypt(readFile('ca.key.enc'));
  for (const [dns, ips, name] of [[['example.com'], [], 'example.com'], [['localhost'], ['8.8.8.8'], 'localhost']]) {
    const bad = await createServerCert({ caCertPem: caPem, caKeyPem: caKey, dns, ips });
    await serve({ cert: bad.certPem, key: bad.keyPem }, async (server, port) => {
      await assert.rejects(connect(port, caPem, { servername: name }), /permitted|constraint|subtree/i, name);
    });
    if (openssl) {
      const f = path.join(WORK, 'bad.crt');
      fs.writeFileSync(f, bad.certPem);
      assert.throws(() => execFileSync(openssl, ['verify', '-CAfile', path.join(DIR, 'ca.crt'), f], { stdio: 'pipe' }));
    }
  }
});

test('renovación por cambio de IP y por vencimiento, aplicada en caliente; CA nueva si no se puede leer', async () => {
  const m = make();
  await m.ensure();
  await serve(m.context(), async (server, port) => {
    m.onChange((ctx) => server.setSecureContext(ctx));
    const ca = readFile('ca.crt');
    const first = await connect(port, ca);
    audits.length = 0;
    await m.ensure();
    assert.equal(await connect(port, ca), first, 'sin cambios no se renueva');
    addresses = [...addresses, '192.168.50.7'];
    await m.ensure();
    const second = await connect(port, ca);
    assert.notEqual(second, first);
    assert.ok(x509(readFile('server.crt')).subjectAltName.includes('192.168.50.7'));
    assert.deepEqual([audits[0][0], audits[0][1].reason], ['tls_cert_renewed', 'nombres']);
    shift = 370 * DAY; // quedan 26 días
    audits.length = 0;
    await m.ensure();
    assert.deepEqual([audits[0][0], audits[0][1].reason], ['tls_cert_renewed', 'vencimiento']);
    assert.ok(Date.parse(x509(readFile('server.crt')).validTo) > Date.now() + 700 * DAY);
    shift = 0;
    assert.equal(readFile('ca.crt'), ca);
    key = crypto.randomBytes(32); // cambió el secreto
    audits.length = 0;
    await m.ensure();
    assert.equal(audits[0][0], 'tls_ca_created');
    assert.notEqual(readFile('ca.crt'), ca);
    await connect(port, readFile('ca.crt'));
  });
});

/** Par RSA de node:crypto (mucho más rápido que el de forge) como objetos forge. */
function forgeKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  return { publicKey: forge.pki.publicKeyFromPem(publicKey), privateKey: forge.pki.privateKeyFromPem(privateKey) };
}

function ownCert({ days = 30, cn = 'seguridad.lan' } = {}) {
  const keys = forgeKeys();
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 10 * DAY);
  cert.validity.notAfter = new Date(Date.now() + days * DAY);
  cert.setSubject([{ name: 'commonName', value: cn }]);
  cert.setIssuer([{ name: 'commonName', value: cn }]);
  cert.setExtensions([{ name: 'subjectAltName', altNames: [{ type: 2, value: cn }] }]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return { keys, cert, certPem: forge.pki.certificateToPem(cert), keyPem: forge.pki.privateKeyToPem(keys.privateKey) };
}

test('certificado propio: PEM con frase, PFX, clave ajena, vencido y vuelta al de OmniGuard', async () => {
  const dir = path.join(WORK, 'custom');
  const m = make(dir);
  await m.ensure();
  const caPem = m.caPem();
  const mine = ownCert();
  const encrypted = crypto.createPrivateKey(mine.keyPem).export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'frase-1' });
  assert.throws(() => readCustom({ format: 'pem', cert: mine.certPem, key: encrypted, passphrase: 'otra' }), CertError);
  assert.throws(() => readCustom({ format: 'pem', cert: mine.certPem, key: ownCert().keyPem }), /no corresponde/);
  const old = ownCert({ days: -1 });
  assert.throws(() => readCustom({ format: 'pem', cert: old.certPem, key: old.keyPem }), /vencido/);
  assert.throws(() => readCustom({ format: 'pem', cert: 'basura', key: mine.keyPem }), CertError);

  await serve(m.context(), async (server, port) => {
    m.onChange((ctx) => server.setSecureContext(ctx));
    await m.installCustom({ format: 'pem', cert: mine.certPem, key: encrypted, passphrase: 'frase-1' });
    await connect(port, mine.certPem, { servername: 'seguridad.lan' });
    assert.equal(m.caPem(), null);
    assert.ok(!fs.readFileSync(path.join(dir, 'custom.key.enc'), 'utf8').includes('PRIVATE KEY'));
    const s = m.status('otro.lan');
    assert.equal(s.source, 'custom');
    assert.deepEqual(s.names, ['seguridad.lan']);
    assert.ok(s.warnings.some((w) => w.includes('no cubre')) && s.warnings.some((w) => w.includes('vence en')));
    assert.equal(m.status('seguridad.lan').warnings.some((w) => w.includes('no cubre')), false);
    await m.removeCustom();
    assert.equal(m.status().source, 'omniguard');
    await connect(port, caPem);

    // PFX (node-forge, 3DES y AES).
    for (const algorithm of ['3des', 'aes256']) {
      const p12 = forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(mine.keys.privateKey, [mine.cert], 'clave-pfx', { algorithm })).getBytes();
      const pfx = Buffer.from(p12, 'binary').toString('base64');
      assert.throws(() => readCustom({ format: 'pfx', pfx, passphrase: 'mala' }), /PEM/);
      await m.installCustom({ format: 'pfx', pfx, passphrase: 'clave-pfx' });
      await connect(port, mine.certPem, { servername: 'seguridad.lan' });
    }
  });

  // Vencido al arrancar: se usa el de OmniGuard y se informa.
  shift = 40 * DAY;
  const later = make(dir);
  await later.ensure();
  shift = 0;
  assert.equal(later.status().source, 'omniguard');
  assert.match(later.customError(), /venció/);
});

test('PFX creado por OpenSSL (RSA y EC)', { skip: !openssl && 'no hay openssl' }, () => {
  for (const [i, keyArgs] of [['-newkey', 'rsa:2048'], ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1']].entries()) {
    const [k, c, p] = ['k', 'c', 'p'].map((n) => path.join(WORK, `${n}${i}`));
    execFileSync(openssl, ['req', '-x509', ...keyArgs, '-nodes', '-keyout', k, '-out', c, '-days', '10', '-subj', '/CN=ssl.lan'], { stdio: 'pipe', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
    execFileSync(openssl, ['pkcs12', '-export', '-inkey', k, '-in', c, '-out', p, '-passout', 'pass:x1'], { stdio: 'pipe' });
    const r = readCustom({ format: 'pfx', pfx: fs.readFileSync(p).toString('base64'), passphrase: 'x1' });
    assert.equal(splitPem(r.certPem).length, 1);
    assert.ok(r.x509.subject.includes('ssl.lan'));
  }
});
