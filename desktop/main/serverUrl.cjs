'use strict';
// Direcciones del servidor: lógica pura (sin Electron), probada desde server/test/ui-server-url.test.js.

/** Normaliza una URL http(s) a su origen (sin ruta ni puerto por defecto). Devuelve '' si no es válida. */
function normalizeOrigin(value) {
  try {
    const u = new URL(String(value).trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    if (u.username || u.password) return '';
    return u.origin;
  } catch {
    return '';
  }
}

/**
 * Direcciones a probar para lo que escribió el usuario. Con esquema se respeta tal cual; con puerto, por HTTP;
 * solo un nombre o IP: primero el 80 y luego el 3000 (servidores anteriores).
 */
function serverCandidates(value) {
  let text = String(value ?? '').trim().replace(/\/+$/, '');
  if (!text) return [];
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return [normalizeOrigin(text)].filter(Boolean);
  if (/[\s/?#@]/.test(text)) return [];
  if ((text.match(/:/g) ?? []).length > 1 && !text.startsWith('[')) text = `[${text}]`; // IPv6 sin corchetes
  const hasPort = /:\d+$/.test(text) && !text.endsWith(']');
  return (hasPort ? [`http://${text}`] : [`http://${text}`, `http://${text}:3000`]).map(normalizeOrigin).filter(Boolean);
}

/** Mensaje comprensible para un fallo de la prueba de conexión (códigos de red de Chromium). */
function probeErrorMessage(error) {
  const text = String(error?.message ?? error ?? '');
  if (/ERR_CERT_COMMON_NAME_INVALID/.test(text)) return 'El certificado del servidor no corresponde a esta dirección. Use el nombre o la IP que figura en Seguridad.';
  if (/ERR_CERT_DATE_INVALID/.test(text)) return 'El certificado del servidor está vencido o la fecha de este equipo es incorrecta.';
  if (/ERR_CERT_|ERR_SSL_/.test(text))
    return 'Este equipo no confía en el certificado del servidor. Instale la autoridad de OmniGuard (Seguridad > Descargar la CA) o use la dirección http://.';
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return 'No se pudo conectar: el servidor no respondió a tiempo.';
  return `No se pudo conectar: ${/net::(\w+)/.exec(text)?.[1] ?? (text || 'error de red')}.`;
}

module.exports = { normalizeOrigin, serverCandidates, probeErrorMessage };
