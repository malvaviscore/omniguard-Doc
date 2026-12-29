// Directorio de la llamada rápida: filtro, orden y metadatos de marcado.
import test from 'node:test';
import assert from 'node:assert/strict';

const { prepareDirectory, phoneNotice } = await import('../../shared/components/quickCallData.mjs');

const dir = {
  users: [
    { userId: 1, fullName: 'yo', extension: '1001', online: true, registered: true },
    { userId: 2, fullName: 'Zoe', extension: '1002', online: false, registered: true },
    { userId: 3, fullName: 'Ángel', extension: '1003', online: true, registered: false },
    { userId: 4, fullName: 'berta', extension: '1004', online: true, registered: true },
  ],
  intercoms: [{ deviceId: 9, name: 'Portón', extension: '2001', location: 'Recepción Sur', registered: true, cameraId: 5 }],
};
const names = (l) => l.map((e) => e.name);

test('excluye al propio usuario; disponibles primero y luego alfabético', () => {
  const r = prepareDirectory(dir, { selfId: 1 });
  assert.deepEqual(names(r.users), ['berta', 'Zoe', 'Ángel']);
});

test('filtra por nombre, extensión y ubicación sin mayúsculas ni tildes', () => {
  assert.deepEqual(names(prepareDirectory(dir, { query: 'ANGEL' }).users), ['Ángel']);
  assert.deepEqual(names(prepareDirectory(dir, { query: '1004' }).users), ['berta']);
  const r = prepareDirectory(dir, { query: 'recepcion' });
  assert.deepEqual(names(r.intercoms), ['Portón']);
  assert.equal(r.users.length, 0);
  assert.deepEqual(prepareDirectory(null), { users: [], intercoms: [] });
});

test('metadatos de marcado y aviso de teléfono', () => {
  const r = prepareDirectory(dir);
  assert.deepEqual(r.intercoms[0].meta, { name: 'Portón', location: 'Recepción Sur', deviceId: 9, cameraId: 5, isIntercom: true, door: true });
  assert.deepEqual(r.users.find((u) => u.name === 'Zoe').meta, { name: 'Zoe', userId: 2 });
  assert.match(phoneNotice(null), /web con HTTPS/);
  assert.equal(phoneNotice({ reg: { state: 'registered' } }), null);
  assert.equal(phoneNotice({ reg: { state: 'failed', message: '' } }), 'El teléfono no está registrado.');
});
