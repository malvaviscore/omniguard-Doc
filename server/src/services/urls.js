// Comparación de direcciones (sin dependencias): Origin contra Host y destino de la redirección a HTTPS.
const LOCAL_HOSTS = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i;

/** Mismo host y puerto en Origin y Host (normalizando el puerto por defecto). */
export function sameOrigin(origin, host) {
  if (typeof origin !== 'string' || typeof host !== 'string') return false;
  try {
    const o = new URL(origin);
    if (o.protocol !== 'http:' && o.protocol !== 'https:') return false;
    return new URL(`${o.protocol}//${host}`).host === o.host;
  } catch {
    return false;
  }
}

/** Destino HTTPS para el host de la petición (validado), o null. El 443 no se escribe. */
export function redirectTarget(hostHeader, url, port) {
  const m = /^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9._-]+)(:\d{1,5})?$/.exec(String(hostHeader ?? ''));
  if (!m || LOCAL_HOSTS.test(m[1]) || !url.startsWith('/')) return null;
  return `https://${m[1]}${port === 443 ? '' : `:${port}`}${url}`;
}
