// Direcciones y nombres de los certificados: conversión de IP a bytes y lo que la CA de OmniGuard tiene permitido firmar
// (nameConstraints). Sirve para la CA, el certificado del servidor y los avisos de cobertura.
import net from 'node:net';
import os from 'node:os';

/** Redes IP permitidas por la CA: [dirección, bits de prefijo]. */
export const PERMITTED_NETS = [
  ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['127.0.0.0', 8], ['169.254.0.0', 16], ['100.64.0.0', 10],
  ['::1', 128], ['fc00::', 7], ['fe80::', 10],
];
export const PERMITTED_SUFFIXES = ['localhost', 'local', 'lan', 'internal', 'home.arpa'];

/** IP (v4 o v6, sin zona) a Buffer de 4 o 16 bytes; null si no es una IP. */
export function ipToBytes(ip) {
  const s = String(ip ?? '').replace(/^\[|\]$/g, '').split('%')[0];
  if (net.isIPv4(s)) return Buffer.from(s.split('.').map(Number));
  if (!net.isIPv6(s)) return null;
  const toWords = (part) =>
    part
      ? part.split(':').flatMap((g) => {
          if (!g.includes('.')) return [parseInt(g, 16)];
          const b = g.split('.').map(Number);
          return [(b[0] << 8) | b[1], (b[2] << 8) | b[3]];
        })
      : [];
  const [head, tail] = s.split('::');
  const a = toWords(head);
  const b = tail === undefined ? [] : toWords(tail);
  const words = tail === undefined ? a : [...a, ...new Array(8 - a.length - b.length).fill(0), ...b];
  const out = Buffer.alloc(16);
  words.forEach((w, i) => out.writeUInt16BE(w, i * 2));
  return out;
}

export function netMask(bits, length) {
  const out = Buffer.alloc(length);
  for (let i = 0; i < bits; i++) out[i >> 3] |= 0x80 >> (i % 8);
  return out;
}

export function ipPermitted(ip) {
  const b = ipToBytes(ip);
  if (!b) return false;
  return PERMITTED_NETS.some(([base, bits]) => {
    const n = ipToBytes(base);
    if (n.length !== b.length) return false;
    const m = netMask(bits, b.length);
    return b.every((v, i) => (v & m[i]) === (n[i] & m[i]));
  });
}

/** Nombre del equipo como etiqueta DNS válida (minúsculas, sin caracteres raros). */
export function hostLabel(name = os.hostname()) {
  const s = String(name)
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, '-')
    .split('.')
    .map((l) => l.replace(/^-+|-+$/g, '').slice(0, 63))
    .filter(Boolean)
    .join('.')
    .slice(0, 100);
  return s || 'omniguard';
}

export const dnsPermitted = (name, caHost) =>
  [caHost, ...PERMITTED_SUFFIXES].some((c) => name === c || name.endsWith(`.${c}`));

/** Direcciones propias del equipo (sin las internas). */
export const ownAddresses = () =>
  Object.values(os.networkInterfaces())
    .flat()
    .filter((a) => a && !a.internal)
    .map((a) => a.address.split('%')[0]);

/** Nombres e IP que debe llevar el certificado del servidor (lo no permitido por la CA se omite). */
export function wantedNames({ host, caHost, addresses }) {
  const dns = [...new Set([host, `${host}.local`, 'localhost'])].filter((n) => dnsPermitted(n, caHost));
  const ips = [...new Set(['127.0.0.1', '::1', ...addresses])].filter(ipPermitted);
  return { dns, ips };
}
