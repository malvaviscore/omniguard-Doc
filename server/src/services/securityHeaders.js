// Cabeceras de seguridad de todas las respuestas (auditoría M5). Las rutas con una política más estricta (mapas, fotos)
// la reemplazan. Sin HSTS: HTTP sigue activo.
const HEADERS = Object.entries({
  'Content-Security-Policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'", // React y la impresión de credenciales usan estilos en línea
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' blob: mediastream:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self)',
});

export function securityHeaders(req, res, next) {
  for (const [name, value] of HEADERS) res.setHeader(name, value);
  next();
}
