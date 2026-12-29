// Pruebas completas: ejecuta Pruebas.exe y comprueba la interoperabilidad con Node en ambos sentidos.
// Uso: node probar.mjs [carpeta temporal]   (compilar antes con compilar.ps1)
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const exe = join(aqui, 'dist', 'Pruebas.exe');
if (!existsSync(exe)) throw new Error('Falta dist/Pruebas.exe: ejecutá compilar.ps1');
const base = resolve(process.argv[2] ?? tmpdir());
const tmp = mkdtempSync(join(base, 'og-node-'));

let fallas = 0;
const ok = (cond, nombre) => {
  if (!cond) fallas++;
  console.log(`${cond ? '  ok    ' : '  FALLA '}${nombre}`);
};

try {
  try {
    process.stdout.write(execFileSync(exe, ['probar', '--tmp', tmp], { encoding: 'utf8' }));
  } catch (e) {
    process.stdout.write(e.stdout ?? String(e));
    ok(false, 'Pruebas.exe');
  }

  console.log('\nInteroperabilidad con Node');
  const solicitud = {
    id: 'REQ-0A1B2C3D',
    createdAt: new Date().toISOString(),
    product: 'OmniGuard',
    version: '1.26.0',
    client: 'Peña & Ñandú <Córdoba> "Sur"',
    note: 'línea 1\nlínea 2',
    machine: { name: 'SERVIDOR-ÑU', manufacturer: 'ASUS', model: 'PRIME', os: 'Windows 11 Pro', platform: 'win32', cpu: 'x', memoryGb: 16 },
    fingerprint: { boardUuid: null, boardSerial: 'PLACA-1', biosSerial: null, diskSerial: 'DISCO-1', cpuId: null, osId: null, macs: ['AABBCCDDEEFF', 'AABBCCDDEF00'] },
    modules: [
      { key: 'alarms', name: 'Alarmas y protocolos', description: 'Alarmas.', requires: null },
      { key: 'automations', name: 'Automatizaciones', description: 'Reglas.', requires: 'alarms' },
    ],
  };
  const json = JSON.stringify(solicitud, null, 2);
  const req = join(tmp, 'a.req');
  writeFileSync(req, `OMNIGUARD-REQ 1\n${json}\nSHA256 ${createHash('sha256').update(json, 'utf8').digest('hex')}\n`);
  const licPath = join(tmp, 'a.lic');
  const pubPath = join(tmp, 'a.pub');
  execFileSync(exe, ['emitir', req, licPath, pubPath, '--tmp', tmp]);

  const licBytes = readFileSync(licPath);
  const pubBytes = readFileSync(pubPath);
  ok(licBytes[0] === 0x7b && pubBytes[0] === 0x7b, '.lic y .pub en UTF-8 sin BOM');
  ok(licBytes.length <= 64 * 1024, '.lic menor de 64 KB');
  const lic = JSON.parse(licBytes.toString('utf8'));
  const pub = JSON.parse(pubBytes.toString('utf8'));
  ok(lic.format === 'omniguard-lic' && lic.version === 1, 'formato del .lic');
  ok(pub.format === 'omniguard-pub' && pub.version === 1 && pub.alg === 'ECDSA-P256-SHA256', 'formato del .pub');
  const x = Buffer.from(pub.x, 'base64url');
  const y = Buffer.from(pub.y, 'base64url');
  const keyId = createHash('sha256').update(Buffer.concat([x, y])).digest('hex').slice(0, 16);
  ok(x.length === 32 && y.length === 32 && pub.keyId === keyId && lic.keyId === keyId, 'keyId');

  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y }, format: 'jwk' });
  const data = Buffer.from(lic.data, 'base64');
  const firma = Buffer.from(lic.signature, 'base64');
  const valida = (d, f) => verify('sha256', Buffer.concat([Buffer.from('OmniGuard-LIC-v1\n', 'ascii'), d]), { key, dsaEncoding: 'ieee-p1363' }, f);
  ok(firma.length === 64 && valida(data, firma), 'Node valida la firma');
  const alterado = Buffer.from(data);
  alterado[alterado.indexOf('alarms')] ^= 1;
  ok(!valida(alterado, firma), 'Node detecta datos alterados');
  const otraFirma = Buffer.from(firma);
  otraFirma[10] ^= 1;
  ok(!valida(data, otraFirma), 'Node detecta firma alterada');

  const d = JSON.parse(data.toString('utf8'));
  ok(d.client === solicitud.client, 'cliente con tildes, ñ y símbolos intacto');
  ok(d.number === 'OG-2026-0001' && d.requestId === solicitud.id, 'número y solicitud');
  ok(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(d.issuedAt) && /^\d{4}-\d\d-\d\d$/.test(d.expiresOn), 'fechas');
  ok(JSON.stringify(d.modules) === '["alarms","automations"]', 'módulos');
  ok(JSON.stringify(d.machine) === JSON.stringify({ name: 'SERVIDOR-ÑU', manufacturer: 'ASUS', model: 'PRIME', platform: 'win32' }), 'equipo');
  ok(JSON.stringify(d.fingerprint) === JSON.stringify(solicitud.fingerprint), 'huella copiada tal cual');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(fallas ? `\n${fallas} comprobaciones fallidas` : '\nTodo correcto');
process.exit(fallas ? 1 : 0);
