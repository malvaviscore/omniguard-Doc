// Paleta por defecto de los PDF: server/brand.json {"palette":"blue"|"red"}; sin archivo o invalido = rojo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readBrandPalette, normalizePalette } from '../src/services/reports/pdf.js';

test('readBrandPalette: lee brand.json, y cae a rojo si falta o es invalido', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brand-'));
  try {
    const f = path.join(dir, 'brand.json');
    assert.equal(readBrandPalette(f), 'red'); // no existe
    fs.writeFileSync(f, '{"palette":"blue"}');
    assert.equal(readBrandPalette(f), 'blue');
    fs.writeFileSync(f, '{"palette":"red"}');
    assert.equal(readBrandPalette(f), 'red');
    fs.writeFileSync(f, '{"palette":"verde"}');
    assert.equal(readBrandPalette(f), 'red');
    fs.writeFileSync(f, 'no es json');
    assert.equal(readBrandPalette(f), 'red');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('normalizePalette: una paleta valida gana; si no, el valor por defecto', () => {
  assert.equal(normalizePalette('blue', 'red'), 'blue');
  assert.equal(normalizePalette('red', 'blue'), 'red');
  assert.equal(normalizePalette(undefined, 'blue'), 'blue');
  assert.equal(normalizePalette('xx', 'blue'), 'blue');
  assert.equal(normalizePalette(undefined, 'red'), 'red');
});
