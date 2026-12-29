// Regla de contraseñas nuevas (M7) y bcrypt en el hilo auxiliar (A2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPassword } from '../src/services/passwordPolicy.js';
import { compare, hash, isBusy, terminateWorkerForTests } from '../src/services/passwordHash.js';

const rejects = (p, opts) => assert.equal(typeof checkPassword(p, opts), 'string', JSON.stringify(p));
const accepts = (p, opts) => assert.equal(checkPassword(p, opts), null, JSON.stringify(p));

test('largo: 8 para los demás y 12 para los Administradores', () => {
  rejects('Xk3-9qz');
  accepts('Xk3-9qzT');
  rejects('Xk3-9qzTab1', { isAdmin: true }); // 11
  accepts('Xk3-9qzTab1!', { isAdmin: true });
  for (const p of [undefined, null, 12345678, '', '            ']) rejects(p);
});

test('máximo 72 bytes UTF-8', () => {
  accepts('Ab3-'.repeat(18)); // 72
  rejects(`${'Ab3-'.repeat(18)}x`);
  rejects('ñandú-'.repeat(10)); // menos de 72 caracteres, más de 72 bytes
});

test('rechaza el nombre de usuario (desde 4 letras), las comunes, las repeticiones y las secuencias', () => {
  rejects('xx-Portero-99', { username: 'portero' });
  accepts('ana-Kj82-pq', { username: 'ana' });
  for (const p of ['admin123', 'ADMIN123', 'Password1', 'password123', 'contraseña', 'Contraseña123', 'omniguard', 'seguridad', 'Omniguard2026']) rejects(p);
  for (const p of ['aaaaaaaa', 'AAAAaaaa', '12345678', '1234567890', '98765432', 'abcdefgh', 'hgfedcba', 'qwertyui', '77777777777777']) rejects(p);
  accepts('Puerta-Norte-41');
});

test('bcrypt en el hilo auxiliar: verifica igual que antes y no bloquea el hilo principal', async () => {
  const h = await hash('Clave-Buena-41', 10);
  let ticks = 0;
  const timer = setInterval(() => ticks++, 5);
  assert.deepEqual(await Promise.all([compare('Clave-Buena-41', h), compare('Clave-Mala-41', h), compare('Clave-Buena-41', h)]), [true, false, true]);
  clearInterval(timer);
  assert.ok(ticks > 3, `el hilo principal siguió atendiendo (${ticks})`);
});

test('cola máxima de 50 en espera: llena responde BUSY', async () => {
  const h = await hash('Clave-Buena-41', 4);
  const jobs = Array.from({ length: 51 }, () => compare('Clave-Buena-41', h)); // 1 en curso + 50 en espera
  assert.equal(isBusy(), true);
  await assert.rejects(compare('Clave-Buena-41', h), { code: 'BUSY' });
  assert.equal((await Promise.all(jobs)).every(Boolean), true);
  assert.equal(isBusy(), false);
});

test('la fila mqtt llena no ocupa la de la web, que se atiende primero', async () => {
  const h = await hash('Clave-Buena-41', 4);
  let mqttDone = 0;
  const jobs = Array.from({ length: 51 }, () => compare('Clave-Buena-41', h, 'mqtt').then(() => mqttDone++)); // 1 en curso + 50 en espera
  assert.equal(isBusy('mqtt'), true);
  assert.equal(isBusy(), false);
  assert.equal(await compare('Clave-Buena-41', h), true);
  assert.ok(mqttDone <= 1, `la web pasó delante de los pendientes (${mqttDone})`);
  await Promise.all(jobs);
  assert.equal(isBusy('mqtt'), false);
});

test('si el hilo muere, lo pendiente se rechaza (nunca autentica) y se recrea', async () => {
  const h = await hash('Clave-Buena-41', 12);
  const jobs = [compare('Clave-Buena-41', h), compare('Clave-Buena-41', h)];
  const results = Promise.allSettled(jobs);
  await terminateWorkerForTests();
  for (const r of await results) assert.equal(r.status, 'rejected');
  assert.equal(await compare('Clave-Buena-41', h), true);
  assert.equal(await compare('Clave-Mala-41', h), false);
});
