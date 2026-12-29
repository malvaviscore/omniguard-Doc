// Detección de IPs locales y elección de la IP de anuncio.
import os from 'node:os';
import { execFile } from 'node:child_process';

export function ipv4Locales() {
  const out = [];
  for (const [name, lista] of Object.entries(os.networkInterfaces())) {
    for (const i of lista || []) {
      if (i.family === 'IPv4' || i.family === 4) {
        out.push({ name, address: i.address, netmask: i.netmask, internal: !!i.internal });
      }
    }
  }
  return out;
}

const aNum = (ip) => ip.split('.').reduce((a, b) => ((a << 8) | Number(b)) >>> 0, 0) >>> 0;

export function esIpLocal(ip) {
  return ipv4Locales().some((i) => i.address === ip);
}

// IPv4 local cuya subred contiene a `ip` (o null).
export function ipLocalEnSubred(ip) {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return null;
  const n = aNum(ip);
  for (const i of ipv4Locales()) {
    if (i.internal) continue;
    const m = aNum(i.netmask);
    if ((aNum(i.address) & m) >>> 0 === (n & m) >>> 0) return i.address;
  }
  return null;
}

let ipRutaDefecto = null;

// Lee `route print` para saber qué IP sale por la ruta por defecto (mejor métrica).
export function refrescarRutaPorDefecto() {
  return new Promise((resolve) => {
    execFile('route', ['print', '-4', '0.0.0.0'], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      if (!err && stdout) {
        let mejor = null;
        for (const l of stdout.split(/\r?\n/)) {
          const p = l.trim().split(/\s+/);
          if (p.length >= 5 && p[0] === '0.0.0.0' && p[1] === '0.0.0.0' && /^\d+\.\d+\.\d+\.\d+$/.test(p[3])) {
            const metrica = Number(p[4]);
            if (!mejor || metrica < mejor.metrica) mejor = { ip: p[3], metrica };
          }
        }
        if (mejor) ipRutaDefecto = mejor.ip;
      }
      resolve(ipRutaDefecto);
    });
  });
}

export function ipDeAnuncio(settings) {
  const cfg = settings?.advertiseIp;
  if (cfg && cfg !== 'auto') return cfg;
  const lista = ipv4Locales().filter((i) => !i.internal && !i.address.startsWith('169.254.'));
  if (ipRutaDefecto && lista.some((i) => i.address === ipRutaDefecto)) return ipRutaDefecto;
  return lista[0]?.address || '127.0.0.1';
}

export function ipsLan() {
  return ipv4Locales()
    .filter((i) => !i.internal && !i.address.startsWith('169.254.'))
    .map((i) => ({ name: i.name, address: i.address }));
}
