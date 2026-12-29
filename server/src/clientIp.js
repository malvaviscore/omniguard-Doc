import net from 'node:net';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** True si la conexión TCP física viene de loopback (p.ej. cloudflared en el mismo equipo). */
export const isLoopbackConn = (req) => LOOPBACK.has(req.socket?.remoteAddress ?? '');

/**
 * IP real del cliente. CF-Connecting-IP solo se acepta si la conexión física
 * viene de loopback (cloudflared); desde la LAN se ignora para evitar spoofing.
 */
export function clientIp(req) {
  if (isLoopbackConn(req)) {
    const cf = req.headers['cf-connecting-ip'];
    if (typeof cf === 'string' && net.isIP(cf.trim())) return cf.trim();
  }
  return req.ip;
}
