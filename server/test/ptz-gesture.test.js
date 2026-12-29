// Conversión arrastre -> vector PTZ (control por gestos del escritorio).
import test from 'node:test';
import assert from 'node:assert/strict';

const { vectorFromDrag, dragRadius, vectorSig, DEADZONE_PX } = await import('../../shared/components/ptzGesture.mjs');

test('zona muerta: sin movimiento', () => {
  assert.equal(vectorFromDrag(0, 0, 100), null);
  assert.equal(vectorFromDrag(6, 6, 100), null);
  assert.equal(DEADZONE_PX, 10);
});

test('direcciones: arriba positivo, derecha positivo', () => {
  assert.deepEqual(vectorFromDrag(0, -50, 100), { x: 0, y: 0.5, zoom: 0 });
  assert.deepEqual(vectorFromDrag(0, 50, 100), { x: 0, y: -0.5, zoom: 0 });
  assert.deepEqual(vectorFromDrag(50, 0, 100), { x: 0.5, y: 0, zoom: 0 });
  assert.deepEqual(vectorFromDrag(-50, 0, 100), { x: -0.5, y: 0, zoom: 0 });
});

test('saturación a +-1 y cuantización a 0,1', () => {
  assert.deepEqual(vectorFromDrag(500, -500, 100), { x: 1, y: 1, zoom: 0 });
  assert.deepEqual(vectorFromDrag(-500, 500, 100), { x: -1, y: -1, zoom: 0 });
  const v = vectorFromDrag(33, 0, 100);
  assert.equal(v.x, 0.3);
});

test('radio: 25 % del lado menor, mínimo 60 px', () => {
  assert.equal(dragRadius(800, 400), 100);
  assert.equal(dragRadius(100, 100), 60);
  assert.equal(dragRadius(0, 0), 60);
});

test('firma de vector', () => {
  assert.equal(vectorSig(null), '');
  assert.equal(vectorSig({ x: 0.5, y: 0, zoom: 0 }), '0.5|0|0');
});
