// Validación de los formularios de licencia y de demo, y del archivo .req (docs/formato-licencias.md).
import crypto from 'node:crypto';
import { MODULOS, nombreModulo } from './modulos.js';

export const MAX_REQ = 64 * 1024;
export const LARGOS = { nombre: 80, empresa: 120, correo: 120, telefono: 30, comentario: 1000 };
export const LARGOS_DEMO = { ...LARGOS, horario: 120 };

const texto = (v) => typeof v === 'string' && v.trim() !== '';
const corto = (v) => (typeof v === 'string' ? v.slice(0, 200) : '');
const utf8 = (buf) => new TextDecoder('utf-8', { fatal: true }).decode(buf); // quita el BOM

export function leerReq(buf) {
  const danado = { error: 'El archivo .req está dañado o no es una solicitud de OmniGuard. Genérelo de nuevo en Configuración, Licencia.' };
  if (buf.length > MAX_REQ) return { error: 'El archivo .req supera los 64 KB.' };
  let t;
  try {
    t = utf8(buf);
  } catch {
    return danado;
  }
  t = t.replace(/\r/g, '').replace(/\n+$/, '');
  const a = t.indexOf('\n');
  const b = t.lastIndexOf('\n');
  if (a < 0 || b <= a || t.slice(0, a) !== 'OMNIGUARD-REQ 1') return danado;
  const json = t.slice(a + 1, b);
  const suma = /^SHA256 ([0-9a-f]{64})$/.exec(t.slice(b + 1))?.[1];
  if (!suma || crypto.createHash('sha256').update(json, 'utf8').digest('hex') !== suma) return danado;
  let d;
  try {
    d = JSON.parse(json);
  } catch {
    return danado;
  }
  if (d?.product !== 'OmniGuard') return danado;
  // Misma regla que usa OmniGuard para decidir si la huella sirve.
  const f = d.fingerprint ?? {};
  const util = texto(f.boardUuid) || texto(f.boardSerial)
    ? texto(f.diskSerial) || texto(f.osId) || (Array.isArray(f.macs) && f.macs.length > 0)
    : texto(f.diskSerial) && texto(f.osId);
  if (!util) return { error: 'La solicitud no tiene datos suficientes del equipo para emitir una licencia. Genérela de nuevo en el servidor.' };
  const m = d.machine ?? {};
  return {
    datos: d,
    equipo: {
      solicitud: corto(d.id), creada: corto(d.createdAt), version: corto(d.version), cliente: corto(d.client),
      nombre: corto(m.name), sistema: corto(m.os) || corto(m.platform), fabricante: corto(m.manufacturer), modelo: corto(m.model),
    },
  };
}

// Sin caracteres de control (en el comentario se conservan los saltos de línea).
const limpiar = (s, lineas) => s.replace(/\r\n?/g, '\n').replace(lineas ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, ' ').trim();

/** partes del multipart -> { valores, errores, req, equipo, trampa }. En una demo los módulos son solo temas de interés y no hay .req. */
export function validar(partes, tipo = 'licencia') {
  const demo = tipo === 'demo';
  const largos = demo ? LARGOS_DEMO : LARGOS;
  const errores = {};
  const campo = (n) => partes.find((p) => p.name === n && p.filename === null);
  const leer = (n, lineas) => {
    const p = campo(n);
    if (!p) return '';
    try {
      return limpiar(utf8(p.data), lineas);
    } catch {
      errores[n] = 'El texto tiene caracteres no válidos.';
      return '';
    }
  };

  const valores = Object.fromEntries(Object.keys(largos).map((n) => [n, leer(n, n === 'comentario')]));
  const obligatorios = { nombre: 'Escriba su nombre.', empresa: 'Escriba el nombre de su empresa.', correo: 'Escriba su correo.' };
  for (const [n, max] of Object.entries(largos)) {
    if (errores[n]) continue;
    if (!valores[n] && obligatorios[n]) errores[n] = obligatorios[n];
    else if (valores[n].length > max) errores[n] = `Use como máximo ${max} caracteres.`;
  }
  if (!errores.correo && !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/.test(valores.correo)) errores.correo = 'Escriba un correo válido, por ejemplo nombre@dominio.com.';
  if (!errores.telefono && valores.telefono && !(/^[0-9 +()-]+$/.test(valores.telefono) && valores.telefono.replace(/\D/g, '').length >= 6))
    errores.telefono = 'Use solo números, espacios, +, guiones y paréntesis.';

  const pedidos = partes.filter((p) => p.name === 'modulos' && p.filename === null).map((p) => p.data.toString('utf8'));
  valores.modulos = MODULOS.map((m) => m.key).filter((k) => pedidos.includes(k));
  if (pedidos.some((k) => !MODULOS.some((m) => m.key === k))) errores.modulos = 'La lista de módulos no es válida.';
  else if (!demo) {
    const falta = MODULOS.find((m) => m.requires && valores.modulos.includes(m.key) && !valores.modulos.includes(m.requires));
    if (falta) errores.modulos = `«${falta.name}» requiere «${nombreModulo(falta.requires)}».`;
  }

  valores.consentimiento = campo('consentimiento')?.data.toString() === 'si';
  if (!valores.consentimiento) errores.consentimiento = 'Para enviar la solicitud debe aceptar el uso de sus datos.';

  let req = null;
  let equipo = null;
  const archivo = !demo && partes.find((p) => p.name === 'req' && p.filename !== null);
  if (archivo && (archivo.filename || archivo.data.length)) {
    const r = leerReq(archivo.data);
    if (r.error) errores.req = r.error;
    else {
      req = archivo.data;
      equipo = r.equipo;
    }
  }
  return { valores, errores, req, equipo, trampa: !!campo('sitio_web')?.data.length };
}
