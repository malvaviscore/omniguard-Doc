// Ayudas de las pruebas. Todos los datos son ficticios.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

export const temporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sitio-prueba-'));
export const borrar = (dir) => fs.rmSync(dir, { recursive: true, force: true });

export const abrir = (servidor, puerto) =>
  new Promise((resolve, reject) => {
    servidor.once('error', reject);
    servidor.listen(puerto, '127.0.0.1', () => resolve(servidor));
  });
export const cerrar = (servidor) =>
  new Promise((resolve) => {
    servidor.close(resolve);
    servidor.closeAllConnections();
  });

/** Petición cruda: la ruta va tal cual (sin normalizar). */
export function pedir(puerto, ruta, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    let respondio = false;
    const req = http.request({ host: '127.0.0.1', port: puerto, path: ruta, method, headers: { connection: 'close', ...headers } }, (res) => {
      respondio = true;
      const trozos = [];
      res.on('data', (d) => trozos.push(d));
      res.on('end', () => {
        const buf = Buffer.concat(trozos);
        resolve({ estado: res.statusCode, cabeceras: res.headers, buf, texto: buf.toString('utf8') });
      });
    });
    req.on('error', (e) => respondio || reject(e));
    req.end(body);
  });
}

export function reqDePrueba(cambios = {}) {
  const contenido = {
    id: 'REQ-0A1B2C3D',
    createdAt: '2026-01-01T12:00:00.000Z',
    product: 'OmniGuard',
    version: '0.0.0',
    client: 'Cliente Ficticio',
    note: '',
    machine: { name: 'SERVIDOR-PRUEBA', manufacturer: 'Fabricante Ficticio', model: 'Modelo X', os: 'Linux de prueba', platform: 'linux', cpu: 'CPU', memoryGb: 4 },
    fingerprint: { boardUuid: null, boardSerial: 'PLACA-FICTICIA', biosSerial: null, diskSerial: 'DISCO-FICTICIO', cpuId: null, osId: 'SO-FICTICIO', macs: ['020000000001'] },
    modules: [{ key: 'alarms', name: 'Alarmas y protocolos', description: '', requires: null }],
    ...cambios,
  };
  const json = JSON.stringify(contenido, null, 2);
  return `OMNIGUARD-REQ 1\n${json}\nSHA256 ${crypto.createHash('sha256').update(json, 'utf8').digest('hex')}\n`;
}

export const VALIDO = { nombre: 'Persona de Prueba', empresa: 'Empresa Ficticia', correo: 'prueba@ejemplo.invalid', telefono: '', comentario: '', consentimiento: 'si' };

/** Arma un multipart como el del navegador. */
export function formulario(campos = {}, archivo) {
  const limite = `----prueba${crypto.randomBytes(8).toString('hex')}`;
  const partes = [];
  for (const [nombre, valor] of Object.entries(campos))
    for (const v of [valor].flat()) if (v !== undefined) partes.push(Buffer.from(`--${limite}\r\nContent-Disposition: form-data; name="${nombre}"\r\n\r\n${v}\r\n`));
  if (archivo !== undefined)
    partes.push(
      Buffer.from(`--${limite}\r\nContent-Disposition: form-data; name="req"; filename="solicitud.req"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      Buffer.from(archivo),
      Buffer.from('\r\n'),
    );
  partes.push(Buffer.from(`--${limite}--\r\n`));
  const body = Buffer.concat(partes);
  return { body, headers: { 'content-type': `multipart/form-data; boundary=${limite}`, 'content-length': body.length } };
}
