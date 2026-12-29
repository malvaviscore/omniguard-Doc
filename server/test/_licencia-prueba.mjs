// Licencias desechables para las pruebas: clave generada al vuelo, huella simulada y .lic firmado.
// Solo sirve junto a setLicenseKeysForTests (el producto no admite claves por configuración).
import crypto from 'node:crypto';

export const PC = {
  boardUuid: 'AAAAAAAA-1111-2222-3333-BBBBBBBBBBBB', boardSerial: 'PLACA-PRUEBA', biosSerial: 'BIOS-PRUEBA',
  diskSerial: 'DISCO-PRUEBA', cpuId: 'CPU-PRUEBA', osId: 'SO-PRUEBA', macs: ['001122334455'],
};
export const ALL_MODULES = ['alarms', 'automations', 'access', 'credentials', 'reports', 'telephony'];
export const fakeReader = async () => ({
  machine: { name: 'PRUEBA', manufacturer: 'M', model: 'X', os: 'SO', platform: 'win32', cpu: 'C', memoryGb: 16 },
  fingerprint: { ...PC },
  errors: [],
});

export function newKey() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' });
  const keyId = crypto.createHash('sha256').update(Buffer.concat([Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')])).digest('hex').slice(0, 16);
  return { pub: { keyId, x, y, name: 'Clave de prueba' }, privateKey };
}

export function makeLic(key, over = {}) {
  const data = Buffer.from(JSON.stringify({
    number: 'OG-PRUEBA', client: 'Pruebas', issuedAt: '2026-01-01T00:00:00.000Z', expiresOn: null, modules: ALL_MODULES,
    requestId: 'REQ-00000000', machine: { name: 'PRUEBA', manufacturer: 'M', model: 'X', platform: 'win32' }, fingerprint: PC, ...over,
  }), 'utf8');
  const signature = crypto.sign('sha256', Buffer.concat([Buffer.from('OmniGuard-LIC-v1\n'), data]), { key: key.privateKey, dsaEncoding: 'ieee-p1363' });
  return Buffer.from(JSON.stringify({ format: 'omniguard-lic', version: 1, keyId: key.pub.keyId, data: data.toString('base64'), signature: signature.toString('base64') }));
}
