// RUN chileno, teléfono y correo: validación y formato.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRun, formatRun, runDv, normalizePhone, normalizeEmail } from '../src/services/run.js';

test('RUN: formatos válidos con y sin puntos/guion, mayúscula/minúscula', () => {
  for (const s of ['12345678-5', '12.345.678-5', '123456785', '12 345 678-5', '5126663-3', '5.126.663-3', '11111111-1']) {
    const r = normalizeRun(s);
    assert.ok(r.value, `${s}: ${r.error}`);
  }
  assert.equal(normalizeRun('12.345.678-5').value, '12345678-5');
  assert.equal(normalizeRun('123456785').value, '12345678-5');
  assert.equal(normalizeRun(' 5.126.663-3 ').value, '5126663-3');
});

test('RUN: dígito verificador K (mayúscula o minúscula) y cero', () => {
  assert.equal(runDv(1000005), 'K');
  assert.equal(normalizeRun('1.000.005-k').value, '1000005-K');
  assert.equal(normalizeRun('1000005-K').dv, 'K');
  assert.equal(normalizeRun('1000005K').value, '1000005-K');
  assert.ok(normalizeRun('1000005-3').error); // no es K
  // Un cuerpo cuyo DV es 0 (resto 11)
  const body = [...Array(200000).keys()].map((i) => i + 1000000).find((n) => runDv(n) === '0');
  assert.equal(normalizeRun(`${body}-0`).value, `${body}-0`);
});

test('RUN: inválidos (DV incorrecto, vacío, letras, largo)', () => {
  for (const s of ['12345678-9', '12.345.678-4', '', '   ', 'abc', '12345678-', '-5', '123456789012-3', '0-0', '12345678--5', '12345678-KK', null, undefined]) {
    assert.ok(normalizeRun(s).error, `debería ser inválido: ${s}`);
  }
});

test('RUN: formato de visualización', () => {
  assert.equal(formatRun('12345678-5'), '12.345.678-5');
  assert.equal(formatRun('5126663-3'), '5.126.663-3');
  assert.equal(formatRun('1000005-K'), '1.000.005-K');
  assert.equal(formatRun(null), '');
});

test('teléfono: formatos permitidos y rechazados', () => {
  for (const s of ['+56 9 1234 5678', '(2) 2345 6789', '912345678', '+1 (555) 123-4567', '']) assert.ok(!normalizePhone(s).error, s);
  for (const s of ['1234567', '1234567890123456', 'abc12345678', '12+345678', '+56 9 1234 56x8']) assert.ok(normalizePhone(s).error, s);
});

test('correo: validación', () => {
  assert.equal(normalizeEmail(' ana@empresa.cl ').value, 'ana@empresa.cl');
  assert.equal(normalizeEmail('').value, '');
  for (const s of ['ana', 'ana@', '@x.cl', 'ana@x', 'a b@x.cl', 'ana@x..cl']) assert.ok(normalizeEmail(s).error, s);
});
