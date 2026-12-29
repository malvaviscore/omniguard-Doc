// Direcciones seguras y avisos de puertos y certificado: lógica pura, probada desde server/test/ui-tls.test.js.

const DAY = 86_400_000;

/** `https://host[:puerto]` (sin puerto si es 443). '' si no hay puerto o host. */
export function secureUrl(hostname, port, path = '') {
  const p = Number(port);
  const host = String(hostname ?? '').trim();
  if (!host || !Number.isInteger(p) || p < 1) return '';
  const h = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  return `https://${h}${p === 443 ? '' : `:${p}`}${path}`;
}

/** Avisos sobre los puertos (GET /api/system/tls y /api/system/health comparten estos campos). */
export function portNotices({ https, http } = {}) {
  const out = [];
  if (https?.enabled) {
    if (!https.listening) {
      if (!https.starting) out.push({ key: 'https-down', bad: true, text: `HTTPS no pudo iniciar${https.requestedPort ? ` (puerto ${https.requestedPort})` : ''}${https.error ? `: ${https.error}` : '.'}` });
    } else if (https.requestedPort && https.port !== https.requestedPort)
      out.push({ key: 'https-port', text: `El puerto ${https.requestedPort} está ocupado por otro programa o no se pudo usar: HTTPS responde en el ${https.port}.` });
  }
  if (http?.requestedPort && (http.error || (!http.starting && http.port !== http.requestedPort)))
    out.push({ key: 'http-port', text: `El puerto ${http.requestedPort} está ocupado por otro programa o no se pudo usar: HTTP responde solo en el ${http.compatPort ?? 3000}.` });
  return out;
}

/**
 * Líneas de la franja global para el Administrador: HTTPS caído y certificado propio por vencer o vencido. Que se use un
 * puerto alternativo no es una falla: solo se muestra en la página Seguridad.
 */
export function tlsBannerLines(health, now = Date.now()) {
  const https = health?.https;
  const lines = portNotices({ https }).filter((l) => l.bad);
  const end = https?.source === 'custom' && https.notAfter ? Date.parse(https.notAfter) : NaN;
  if (Number.isFinite(end)) {
    if (end <= now) lines.push({ key: 'cert', bad: true, text: 'El certificado propio de HTTPS está vencido.' });
    else if (end - now < 30 * DAY) {
      const days = Math.ceil((end - now) / DAY);
      lines.push({ key: 'cert', text: `El certificado propio de HTTPS vence en ${days} ${days === 1 ? 'día' : 'días'}.` });
    }
  }
  return lines;
}
