// Solicitudes en disco: <datos>/solicitudes/<número>/solicitud.json, solicitud.req y licencia.lic. Los nombres los pone el servidor.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const NUMERO = /^SOL-\d{8}-[0-9A-F]{8}$/;
const base = (datos) => path.join(datos, 'solicitudes');
const carpetaDe = (datos, n) => {
  if (!NUMERO.test(n)) throw new Error('número inválido');
  return path.join(base(datos), n);
};

export const nuevoNumero = (ahora = new Date()) => `SOL-${ahora.toISOString().slice(0, 10).replaceAll('-', '')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

function numeros(datos) {
  try {
    return fs.readdirSync(base(datos)).filter((n) => NUMERO.test(n));
  } catch {
    return [];
  }
}

function ocupado(datos, lista) {
  let total = 0;
  for (const n of lista)
    for (const f of ['solicitud.json', 'solicitud.req', 'licencia.lic']) total += fs.statSync(path.join(base(datos), n, f), { throwIfNoEntry: false })?.size ?? 0;
  return total;
}

/** Escritura atómica: carpeta temporal y luego renombrar. Lanza e.lleno si se alcanzó algún tope. */
export function guardar(datos, registro, req, topes) {
  fs.mkdirSync(base(datos), { recursive: true, mode: 0o700 });
  const lista = numeros(datos);
  if (lista.length >= topes.solicitudes || ocupado(datos, lista) + (req?.length ?? 0) + 4096 > topes.bytes)
    throw Object.assign(new Error('almacén lleno'), { lleno: true });
  const numero = nuevoNumero();
  const tmp = fs.mkdtempSync(path.join(base(datos), '.tmp-'));
  try {
    fs.writeFileSync(path.join(tmp, 'solicitud.json'), JSON.stringify({ numero, fecha: new Date().toISOString(), atendida: false, ...registro }, null, 2), { mode: 0o600 });
    if (req) fs.writeFileSync(path.join(tmp, 'solicitud.req'), req, { mode: 0o600 });
    fs.renameSync(tmp, carpetaDe(datos, numero));
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
  return numero;
}

export function leer(datos, numero) {
  try {
    const dir = carpetaDe(datos, numero);
    const r = JSON.parse(fs.readFileSync(path.join(dir, 'solicitud.json'), 'utf8'));
    return { ...r, numero, tieneReq: fs.existsSync(path.join(dir, 'solicitud.req')), tieneLic: fs.existsSync(path.join(dir, 'licencia.lic')) };
  } catch {
    return null;
  }
}

export const listar = (datos) =>
  numeros(datos).map((n) => leer(datos, n)).filter(Boolean).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));

export const leerArchivoReq = (datos, numero) => fs.readFileSync(path.join(carpetaDe(datos, numero), 'solicitud.req'));
export const leerArchivoLic = (datos, numero) => fs.readFileSync(path.join(carpetaDe(datos, numero), 'licencia.lic'));

/** Agrega o reemplaza el .req o el .lic (escritura atómica). false si no existe la solicitud; lanza e.lleno. */
export function guardarArchivo(datos, numero, nombre, buf, topes) {
  if (!leer(datos, numero)) return false;
  const archivo = path.join(carpetaDe(datos, numero), nombre);
  const antes = fs.statSync(archivo, { throwIfNoEntry: false })?.size ?? 0;
  if (ocupado(datos, numeros(datos)) - antes + buf.length > topes.bytes) throw Object.assign(new Error('almacén lleno'), { lleno: true });
  fs.writeFileSync(`${archivo}.tmp`, buf, { mode: 0o600 });
  fs.renameSync(`${archivo}.tmp`, archivo);
  return true;
}

export const quitarLic = (datos, numero) => fs.rmSync(path.join(carpetaDe(datos, numero), 'licencia.lic'), { force: true });

/** Relee y reescribe en un solo paso síncrono: no recrea lo eliminado ni pisa otros cambios. */
function cambiar(datos, numero, cambios) {
  const actual = leer(datos, numero);
  if (!actual) return false;
  const { tieneReq, tieneLic, ...r } = actual; // calculados: no se guardan
  const archivo = path.join(carpetaDe(datos, numero), 'solicitud.json');
  fs.writeFileSync(`${archivo}.tmp`, JSON.stringify({ ...r, ...cambios }, null, 2), { mode: 0o600 });
  fs.renameSync(`${archivo}.tmp`, archivo);
  return true;
}

export const marcar = (datos, numero, atendida) => cambiar(datos, numero, { atendida });

export const anotarAviso = (datos, numero, aviso) => cambiar(datos, numero, { aviso });

/** fn modifica la copia de `emision` y puede devolver otros cambios; con false no se escribe nada. */
export function cambiarEmision(datos, numero, fn) {
  const r = leer(datos, numero);
  if (!r) return false;
  const emision = structuredClone(r.emision ?? {});
  emision.envios ??= {};
  const otros = fn(emision, r);
  return otros !== false && cambiar(datos, numero, { ...otros, emision });
}

export const eliminar = (datos, numero) => fs.rmSync(carpetaDe(datos, numero), { recursive: true, force: true });
