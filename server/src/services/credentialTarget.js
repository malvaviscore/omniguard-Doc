// Contraseñas guardadas (auditoría M2 y M3): nunca se envían a un destino nuevo sin volver a escribirlas.
import { parseRtspUrl } from './rtsp.js';

export const PASSWORD_REQUIRED = { error: 'PASSWORD_REQUIRED', message: 'Cambió la dirección: escriba de nuevo la contraseña.' };

/** `host:puerto` efectivo de una URL RTSP (host sin mayúsculas), o null. */
export function rtspDestination(uri) {
  const v = uri ? parseRtspUrl(uri).value : null;
  return v ? `${v.host.toLowerCase()}:${v.port}` : null;
}

/** ¿Alguna de las URL `next` apunta a un host y puerto que no estaba entre los de `known`? */
export function newRtspDestination(known, next) {
  const had = new Set(known.map(rtspDestination));
  return next.some((u) => !had.has(rtspDestination(u)));
}

/** Origen (protocolo, host y puerto, sin el puerto por defecto) de una URL http(s), o null. */
export function httpOrigin(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}
