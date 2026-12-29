// Rutas y puertos del sitio. Todo se puede cambiar por variables de entorno.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Flujos de n8n. Solo se admite un destino de este mismo equipo; la clave (una sola) se lee de un archivo.
function destino(e, variable) {
  const url = (e[variable] || '').trim();
  if (!url) return { url: '', clave: '' };
  const apagado = (error) => ({ url: '', clave: '', error });
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}\//.test(url) || !URL.canParse(url)) return apagado(`${variable} debe tener la forma http://127.0.0.1:<puerto>/... o http://localhost:<puerto>/...`);
  const archivo = e.AVISO_CLAVE_ARCHIVO || (e.CREDENTIALS_DIRECTORY && path.join(e.CREDENTIALS_DIRECTORY, 'aviso-clave'));
  let clave = '';
  try {
    if (archivo) clave = fs.readFileSync(archivo, 'utf8').trim();
  } catch {
    // ilegible: se informa abajo, sin detalles
  }
  if (!/^[ -~]{32,}$/.test(clave)) return apagado('falta la clave (AVISO_CLAVE_ARCHIVO o la credencial aviso-clave), ilegible o de menos de 32 caracteres.');
  return { url, clave };
}

export function leerAviso(e = process.env) {
  const { url, clave, error } = destino(e, 'AVISO_URL');
  const aviso = { url, clave, urlBandeja: (e.BANDEJA_URL || '').replace(/\/+$/, ''), cadaMs: 5 * 60e3, esperaMs: 60e3 };
  return error ? { ...aviso, error: `Aviso por correo apagado: ${error}` } : aviso;
}

/** Correos a clientes (pedir el .req y enviar la licencia). */
export function leerCorreo(e = process.env) {
  const { error, ...correo } = destino(e, 'CORREO_URL');
  return error ? { ...correo, error: `Correos a clientes apagados: ${error}` } : correo;
}

// Claves públicas con que se comprueban los .lic (copia de server/src/license-keys.json).
function leerClaves() {
  try {
    return JSON.parse(fs.readFileSync(path.join(RAIZ, 'servidor', 'claves-licencia.json'), 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    console.warn(`No se pudieron leer las claves de licencia: ${e.message}`);
    return [];
  }
}

export function configurar(extra = {}) {
  const e = process.env;
  return {
    puerto: Number(e.SITIO_PORT) || 3842,
    puertoBandeja: Number(e.BANDEJA_PORT) || 8081,
    host: e.SITIO_HOST || '0.0.0.0',
    hostBandeja: e.BANDEJA_HOST || '0.0.0.0',
    datos: path.resolve(e.SITIO_DATOS || path.join(RAIZ, 'datos')),
    empresa: path.resolve(e.SITIO_EMPRESA || path.join(RAIZ, 'empresa.json')),
    publico: path.join(RAIZ, 'publico'),
    // URL pública (opcional) para las etiquetas Open Graph, sin barra final.
    url: (e.SITIO_URL || '').replace(/\/+$/, ''),
    // Envíos: intentos por IP cada 10 min; solicitudes guardadas por hora (por IP y en total).
    limites: { intentos: 20, porIp: 5, total: 40 },
    topes: { solicitudes: 2000, bytes: 100 * 1024 * 1024 },
    aviso: leerAviso(e),
    correo: leerCorreo(e),
    claves: leerClaves(),
    ...extra,
  };
}
