// X.509 con node-forge (claves RSA de node:crypto): CA propia con nameConstraints, certificado del servidor y lectura de
// un certificado propio (PEM o PFX). Nada de aquí registra claves ni contraseñas.
import crypto from 'node:crypto';
import tls from 'node:tls';
import { promisify } from 'node:util';
import forge from 'node-forge';
import { PERMITTED_NETS, PERMITTED_SUFFIXES, ipToBytes, netMask } from './names.js';

const { asn1, pki } = forge;
const generateKeyPair = promisify(crypto.generateKeyPair);
const DAY = 24 * 60 * 60 * 1000;
const NAME_CONSTRAINTS = '2.5.29.30';
export const SERVER_DAYS = 397;

export class CertError extends Error {}

export async function newKeyPair() {
  const { publicKey, privateKey } = await generateKeyPair('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicPem: publicKey, privatePem: privateKey };
}

/** Número de serie aleatorio y positivo (hexadecimal). */
function serial() {
  const b = crypto.randomBytes(16);
  b[0] = (b[0] & 0x7f) | 0x01;
  return b.toString('hex');
}

const ctx = (type, constructed, value) => asn1.create(asn1.Class.CONTEXT_SPECIFIC, type, constructed, value);
const seq = (value) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, value);

/** DER de NameConstraints { permittedSubtrees [0] } como cadena binaria. */
function nameConstraintsDer(caHost) {
  const dns = [...new Set([caHost, ...PERMITTED_SUFFIXES])].map((n) => seq([ctx(2, false, n)]));
  const ips = PERMITTED_NETS.map(([ip, bits]) => {
    const b = ipToBytes(ip);
    return seq([ctx(7, false, Buffer.concat([b, netMask(bits, b.length)]).toString('binary'))]);
  });
  return asn1.toDer(seq([ctx(0, true, [...dns, ...ips])])).getBytes();
}

/** Primer nombre DNS permitido por una CA de OmniGuard (el nombre del equipo con que se creó). */
export function caHostOf(certPem) {
  const ext = pki.certificateFromPem(certPem).extensions.find((e) => e.id === NAME_CONSTRAINTS);
  if (!ext) return null;
  const permitted = asn1.fromDer(ext.value).value.find((v) => v.type === 0);
  const first = permitted?.value.map((s) => s.value[0]).find((g) => g.type === 2);
  return first ? first.value : null;
}

const attrs = (cn) => [
  { name: 'commonName', value: cn.slice(0, 64) },
  { name: 'organizationName', value: 'OmniGuard' },
];

export async function createCa(caHost, now = new Date()) {
  const keys = await newKeyPair();
  const cert = pki.createCertificate();
  cert.publicKey = pki.publicKeyFromPem(keys.publicPem);
  cert.serialNumber = serial();
  cert.validity.notBefore = new Date(now.getTime() - DAY);
  cert.validity.notAfter = new Date(now.getTime() + 3652 * DAY);
  cert.setSubject(attrs(`OmniGuard CA ${caHost}`));
  cert.setIssuer(attrs(`OmniGuard CA ${caHost}`));
  cert.setExtensions([
    { name: 'basicConstraints', critical: true, cA: true, pathLenConstraint: 0 },
    { name: 'keyUsage', critical: true, keyCertSign: true, cRLSign: true },
    { name: 'subjectKeyIdentifier' },
    { id: NAME_CONSTRAINTS, critical: true, value: nameConstraintsDer(caHost) },
  ]);
  cert.sign(pki.privateKeyFromPem(keys.privatePem), forge.md.sha256.create());
  return { certPem: pki.certificateToPem(cert), keyPem: keys.privatePem };
}

export async function createServerCert({ caCertPem, caKeyPem, dns, ips, now = new Date() }) {
  const ca = pki.certificateFromPem(caCertPem);
  const keys = await newKeyPair();
  const cert = pki.createCertificate();
  cert.publicKey = pki.publicKeyFromPem(keys.publicPem);
  cert.serialNumber = serial();
  const from = new Date(now.getTime() - DAY);
  cert.validity.notBefore = from;
  cert.validity.notAfter = new Date(from.getTime() + SERVER_DAYS * DAY);
  cert.setSubject(attrs(dns[0] ?? 'localhost'));
  cert.setIssuer(ca.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', critical: true, cA: false },
    { name: 'keyUsage', critical: true, digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectKeyIdentifier' },
    { name: 'authorityKeyIdentifier', keyIdentifier: ca.generateSubjectKeyIdentifier().getBytes() },
    {
      name: 'subjectAltName',
      altNames: [...dns.map((value) => ({ type: 2, value })), ...ips.map((ip) => ({ type: 7, value: ipToBytes(ip).toString('binary') }))],
    },
  ]);
  cert.sign(pki.privateKeyFromPem(caKeyPem), forge.md.sha256.create());
  return { certPem: pki.certificateToPem(cert), keyPem: keys.privatePem };
}

const PEM_CERT_RE = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;
export const splitPem = (text) => (String(text).match(PEM_CERT_RE) ?? []).map((p) => `${p.replace(/\r/g, '')}\n`);

/** { dns: [], ips: [] } del SAN de un certificado. */
export function sanOf(x509) {
  const out = { dns: [], ips: [] };
  for (const part of (x509.subjectAltName ?? '').split(', ')) {
    if (part.startsWith('DNS:')) out.dns.push(part.slice(4));
    else if (part.startsWith('IP Address:')) out.ips.push(part.slice(11));
  }
  return out;
}

export const covers = (x509, host) => !!(ipToBytes(host) ? x509.checkIP(host.replace(/^\[|\]$/g, '')) : x509.checkHost(host));

function derToPem(node, label) {
  const b64 = Buffer.from(asn1.toDer(node).getBytes(), 'binary').toString('base64');
  return `-----BEGIN ${label}-----\n${b64.match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;
}

/** PFX (Buffer) + contraseña -> { certs: [pem], key: pem }. */
function readPfx(buf, passphrase) {
  let p12;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1.fromDer(forge.util.createBuffer(buf.toString('binary'))), false, passphrase);
  } catch {
    throw new CertError('No se pudo abrir el archivo PFX: la contraseña es incorrecta o el formato no es compatible. En ese caso, cargue el certificado en formato PEM.');
  }
  const bags = (oid) => p12.getBags({ bagType: oid })[oid] ?? [];
  const keyBag = [...bags(pki.oids.pkcs8ShroudedKeyBag), ...bags(pki.oids.keyBag)][0];
  const certs = bags(pki.oids.certBag).map((b) => (b.cert ? pki.certificateToPem(b.cert).replace(/\r/g, '') : derToPem(b.asn1, 'CERTIFICATE')));
  if (!keyBag || !certs.length) throw new CertError('El archivo PFX no contiene la clave privada y el certificado. Cargalo en formato PEM.');
  const key = keyBag.key ? pki.privateKeyToPem(keyBag.key) : derToPem(keyBag.asn1, 'PRIVATE KEY');
  return { certs, key };
}

/**
 * Lee y valida un certificado propio. Devuelve { certPem (cadena, primero el del servidor), keyPem (PKCS#8 sin cifrar), x509 }.
 */
export function readCustom({ format, cert, key, pfx, passphrase }, now = new Date()) {
  const pass = typeof passphrase === 'string' ? passphrase : '';
  let certs;
  let keyText;
  if (format === 'pfx') {
    if (typeof pfx !== 'string' || !pfx) throw new CertError('Falta el archivo PFX.');
    ({ certs, key: keyText } = readPfx(Buffer.from(pfx, 'base64'), pass));
  } else if (format === 'pem') {
    certs = splitPem(typeof cert === 'string' ? cert : '');
    keyText = typeof key === 'string' ? key : '';
    if (!certs.length) throw new CertError('El certificado no está en formato PEM.');
    if (!keyText.trim()) throw new CertError('Falta la clave privada.');
  } else {
    throw new CertError('Formato no admitido (use PEM o PFX).');
  }
  let keyObject;
  try {
    keyObject = crypto.createPrivateKey({ key: keyText, format: 'pem', passphrase: pass });
  } catch {
    throw new CertError('No se pudo leer la clave privada: revise el archivo y su contraseña.');
  }
  let parsed;
  try {
    parsed = certs.map((pem) => ({ pem, x509: new crypto.X509Certificate(pem) }));
  } catch {
    throw new CertError('No se pudo leer el certificado.');
  }
  const leaf = parsed.find((c) => c.x509.checkPrivateKey(keyObject));
  if (!leaf) throw new CertError('La clave privada no corresponde al certificado.');
  if (Date.parse(leaf.x509.validTo) <= now.getTime()) throw new CertError('El certificado está vencido.');
  const certPem = [leaf, ...parsed.filter((c) => c !== leaf)].map((c) => c.pem).join('');
  const keyPem = keyObject.export({ type: 'pkcs8', format: 'pem' });
  try {
    tls.createSecureContext({ cert: certPem, key: keyPem });
  } catch {
    throw new CertError('El certificado y la clave no sirven para TLS (revise el tamaño de la clave y la cadena).');
  }
  return { certPem, keyPem, x509: leaf.x509 };
}
