// Contraseña de la bandeja: <datos>/clave.json con sal y scrypt. Nunca se guarda en claro.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

export const MIN_CLAVE = 10;
const scrypt = promisify(crypto.scrypt);
const derivar = (clave, sal) => scrypt(clave.normalize('NFC'), sal, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const archivoDe = (datos) => path.join(datos, 'clave.json');

export function leerCredencial(datos) {
  try {
    const c = JSON.parse(fs.readFileSync(archivoDe(datos), 'utf8'));
    return c?.sal && c?.hash ? c : null;
  } catch {
    return null;
  }
}

export async function guardarClave(datos, clave) {
  if (String(clave).length < MIN_CLAVE) throw new Error(`La contraseña debe tener al menos ${MIN_CLAVE} caracteres.`);
  fs.mkdirSync(datos, { recursive: true, mode: 0o700 });
  const sal = crypto.randomBytes(16);
  const hash = await derivar(clave, sal);
  const archivo = archivoDe(datos);
  fs.writeFileSync(`${archivo}.tmp`, JSON.stringify({ sal: sal.toString('base64'), hash: hash.toString('base64') }), { mode: 0o600 });
  fs.renameSync(`${archivo}.tmp`, archivo);
  // Si se ejecutó como root, el archivo queda del dueño de la carpeta para que el servicio pueda leerlo.
  if (process.getuid?.() === 0) {
    const { uid, gid } = fs.statSync(datos);
    fs.chownSync(archivo, uid, gid);
  }
}

export async function verificarClave(credencial, clave) {
  const esperado = Buffer.from(credencial.hash, 'base64');
  const hash = await derivar(String(clave), Buffer.from(credencial.sal, 'base64'));
  return hash.length === esperado.length && crypto.timingSafeEqual(hash, esperado);
}
