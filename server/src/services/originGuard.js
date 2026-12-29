// Origen de los pedidos (auditoría M6): otra página web no puede actuar con la sesión (cookie) del usuario.
import { sameOrigin } from './urls.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const allowed = (origin, hosts, desktopOrigins) => desktopOrigins.includes(origin) || hosts.some((h) => sameOrigin(origin, h));

/** Texto apto para mostrar: sin caracteres de control ni de formato y recortado. */
const printable = (s) => String(s).replace(/[^\x20-\x7e]/g, '').slice(0, 100);

/**
 * Middleware de /api. Quedan fuera los pedidos con Authorization (app de escritorio) y /api/internal.
 * req.host aplica X-Forwarded-Host solo si `trust proxy` confía en quien conecta.
 */
export const originGuard = (desktopOrigins) => (req, res, next) => {
  if (SAFE_METHODS.has(req.method) || req.headers.authorization || /^\/internal(\/|$)/i.test(req.path)) return next();
  const { origin } = req.headers;
  const site = req.headers['sec-fetch-site'];
  const ok = origin === undefined ? !site || site === 'same-origin' || site === 'none' : allowed(origin, [req.headers.host, req.host], desktopOrigins);
  if (ok) return next();
  const from = origin === undefined ? 'El pedido viene de otro sitio' : `El origen «${printable(origin)}» no coincide con la dirección del servidor`;
  res.status(403).json({ error: 'BAD_ORIGIN', message: `${from} y se rechazó. Abra OmniGuard con la dirección propia del servidor.` });
};

/** La misma regla para el ingreso de Socket.IO (allowRequest). `trust` = la función 'trust proxy fn' de Express. */
export const socketAllowRequest = (desktopOrigins, trust) => (req, callback) => {
  const { origin } = req.headers;
  const hosts = [req.headers.host];
  const forwarded = req.headers['x-forwarded-host'];
  if (forwarded && trust?.(req.socket.remoteAddress, 0)) hosts.push(String(forwarded).split(',')[0].trim());
  callback(null, origin === undefined || allowed(origin, hosts, desktopOrigins));
};
