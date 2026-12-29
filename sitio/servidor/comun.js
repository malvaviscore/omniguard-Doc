// Utilidades HTTP comunes: escape, cabeceras de seguridad, respuestas con ETag y compresión, estáticos y límites.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ENT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapar = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ENT[c]);

export const CABECERAS = {
  'Content-Security-Policy':
    "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

export const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const comprimible = (tipo) => /^(text\/|image\/svg|font\/ttf|application\/json)/.test(tipo);
const cache = new Map(); // solo estáticos: etag+codificación -> Buffer

function comprimir(buf, enc) {
  return enc === 'br'
    ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 } })
    : zlib.gzipSync(buf);
}

export function enviar(req, res, estado, cuerpo, tipo, { cacheControl = 'no-cache', cabeceras = {}, estatico = false } = {}) {
  let buf = Buffer.isBuffer(cuerpo) ? cuerpo : Buffer.from(String(cuerpo));
  const h = { ...CABECERAS, 'Content-Type': tipo, 'Cache-Control': cacheControl, ...cabeceras };
  const acepta = String(req.headers['accept-encoding'] ?? '');
  const enc = comprimible(tipo) && buf.length > 600 ? (/\bbr\b/.test(acepta) ? 'br' : /\bgzip\b/.test(acepta) ? 'gzip' : null) : null;
  if (comprimible(tipo)) h.Vary = 'Accept-Encoding';
  if (estado === 200 && cacheControl !== 'no-store') {
    const etag = `"${crypto.createHash('sha1').update(buf).digest('base64url')}${enc ? `-${enc}` : ''}"`;
    h.ETag = etag;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, h);
      return res.end();
    }
  }
  if (enc) {
    const clave = estatico ? h.ETag : null;
    const listo = clave && cache.get(clave);
    buf = listo || comprimir(buf, enc);
    if (clave && !listo && cache.size < 200) cache.set(clave, buf);
    h['Content-Encoding'] = enc;
  }
  h['Content-Length'] = buf.length;
  res.writeHead(estado, h);
  res.end(req.method === 'HEAD' ? undefined : buf);
}

/** Ruta de la petición decodificada una sola vez, o null si es sospechosa. */
export function rutaSegura(url) {
  const cruda = String(url).split('?')[0];
  if (!cruda.startsWith('/')) return null;
  let r;
  try {
    r = decodeURIComponent(cruda);
  } catch {
    return null;
  }
  if (r === '/') return r;
  const ok = r
    .slice(1)
    .split('/')
    .every((s) => /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(s) && !s.endsWith('.') && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s));
  return ok ? r : null;
}

/** Sirve un archivo de la carpeta pública. Devuelve false si no existe o no está permitido. */
export function servirEstatico(req, res, carpeta, ruta) {
  const tipo = TIPOS[path.extname(ruta).toLowerCase()];
  if (!tipo || tipo.startsWith('text/html') || ruta.endsWith('.json')) return false;
  let datos;
  try {
    const real = fs.realpathSync(path.join(carpeta, ruta));
    const base = fs.realpathSync(carpeta) + path.sep;
    if (!real.startsWith(base) || !fs.statSync(real).isFile()) return false;
    datos = fs.readFileSync(real);
  } catch {
    return false;
  }
  const largo = /^\/(fuentes|img)\//.test(ruta) && !ruta.startsWith('/img/capturas/');
  enviar(req, res, 200, datos, tipo, { cacheControl: largo ? 'public, max-age=604800' : 'public, max-age=3600', estatico: true });
  return true;
}

/** Lee el cuerpo con tope; corta apenas se supera. Rechaza con e.estado = 413 o 400. */
export function leerCuerpo(req, max) {
  return new Promise((resolve, reject) => {
    const error = (estado) => Object.assign(new Error('cuerpo'), { estado });
    if (Number(req.headers['content-length']) > max) return reject(error(413));
    const trozos = [];
    let total = 0;
    const alDato = (d) => {
      total += d.length;
      if (total > max) {
        req.off('data', alDato);
        reject(error(413));
      } else trozos.push(d);
    };
    req.on('data', alDato);
    req.on('end', () => resolve(Buffer.concat(trozos)));
    req.on('error', () => reject(error(400)));
    req.on('aborted', () => reject(error(400)));
  });
}

/** Tras un corte: descarta lo que siga llegando y cierra al poco rato. */
export function cortar(req) {
  req.resume();
  setTimeout(() => req.destroy(), 2000).unref();
}

/** Contador con ventana deslizante en memoria. */
export class Limite {
  constructor(max, ventanaMs) {
    this.max = max;
    this.ventana = ventanaMs;
    this.mapa = new Map();
  }
  recientes(clave) {
    const desde = Date.now() - this.ventana;
    const l = (this.mapa.get(clave) ?? []).filter((t) => t > desde);
    if (l.length) this.mapa.set(clave, l);
    else this.mapa.delete(clave);
    return l;
  }
  lleno(clave) {
    return this.recientes(clave).length >= this.max;
  }
  sumar(clave) {
    if (this.mapa.size > 5000) for (const k of [...this.mapa.keys()]) this.recientes(k);
    this.mapa.set(clave, [...this.recientes(clave), Date.now()]);
  }
  borrar(clave) {
    this.mapa.delete(clave);
  }
}

export const esLoopback = (ip) => /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/.test(ip ?? '');

/** IP del visitante. Solo se cree X-Forwarded-For si la conexión llega de loopback (el último valor lo pone el túnel). */
export function ipCliente(req) {
  const ip = req.socket.remoteAddress ?? '';
  if (!esLoopback(ip)) return ip;
  const xff = String(req.headers['x-forwarded-for'] ?? '').split(',').pop().trim();
  return /^[0-9a-fA-F:.]{3,45}$/.test(xff) ? xff : ip;
}

/** Tiempos y conexiones acotados para ambos servidores. */
export function endurecer(servidor) {
  servidor.headersTimeout = 15_000;
  servidor.requestTimeout = 30_000;
  servidor.maxConnections = 200;
  return servidor;
}
