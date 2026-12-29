// Code 128 (juego B) y HTML de la credencial impresa: módulos puros de shared/ (sin DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const shared = (f) => import(pathToFileURL(path.resolve(here, '../../shared', f)).href);
const { code128Values, code128Modules, code128Svg } = await shared('code128.js');
const print = await shared('credentialPrint.js');

test('Code 128B: valores, dígito de control y módulos', () => {
  // Ejemplo de la norma: "PJJ123C" no aplica al juego B puro; se verifica con cálculo propio y valores conocidos.
  const v = code128Values('000001');
  assert.equal(v[0], 104); // inicio B
  assert.deepEqual(v.slice(1, 7), [16, 16, 16, 16, 16, 17]); // '0' = 48-32 = 16, '1' = 17
  const sum = 104 + [16, 16, 16, 16, 16, 17].reduce((acc, x, i) => acc + x * (i + 1), 0);
  assert.equal(v[7], sum % 103);
  assert.equal(v.at(-1), 106); // parada
  // "Hola" (referencia calculada a mano): H=40 o=79 l=76 a=65 -> 104 + 40*1 + 79*2 + 76*3 + 65*4 = 790 -> 790 % 103 = 69
  assert.equal(code128Values('Hola').at(-2), 69);
  // Cada símbolo suma 11 módulos; la parada, 13
  const { widths, total } = code128Modules('000001');
  assert.equal(total, 11 * (1 + 6 + 1) + 13);
  assert.equal(widths.length, 6 * 8 + 7);
  assert.equal(widths.length % 2, 1); // empieza y termina en barra
});

test('Code 128B: texto no ASCII se reemplaza y el SVG es válido', () => {
  assert.deepEqual(code128Values('Ñ'), code128Values('?'));
  const svg = code128Svg('000123', { width: '40mm', height: '7mm', bg: '#fff' });
  assert.match(svg, /^<svg [^>]*viewBox="0 0 \d+ 1"/);
  assert.match(svg, /<path d="M\d+ 0h\d+v1h-\d+z/);
  assert.ok(!/undefined|NaN/.test(svg));
});

test('credencial impresa: frente y dorso con los datos visibles y sin datos del chip', () => {
  const card = print.cardFromCredential({
    credentialNumber: 12, firstName: 'Ana', lastNames: 'Pérez <b>', run: '12345678-5', companyName: 'ACME', departmentName: 'Compras',
    bandColor: 'graphite', validTo: '2026-12-31', zones: [{ name: 'Planta' }, { name: 'Oficinas' }, { name: 'Bodega' }, { name: 'Taller' }, { name: 'Patio' }],
    cardUid: '04AABBCCDD', issueCounter: 3,
  });
  assert.equal(card.code, '000012');
  assert.equal(card.run, '12.345.678-5');
  assert.equal(card.band, 'graphite');
  const front = print.cardFrontHtml(card);
  assert.ok(front.includes('N° 000012 · ACCESO'));
  assert.ok(front.includes('Ana Pérez &lt;b&gt;'), 'el nombre se escapa');
  assert.ok(front.includes('linear-gradient(135deg,#3a3435,#1a1617)'));
  const back = print.cardBackHtml(card, 'Recepción, +56 2 2345 6789');
  for (const s of ['000012', '12.345.678-5', 'ACME', '31-12-2026', 'Planta, Oficinas, Bodega +2', 'Credencial personal e intransferible. Si la encuentra, devuélvala a: Recepción, +56 2 2345 6789']) assert.ok(back.includes(s), s);
  assert.ok(!/04AABBCCDD|issue/i.test(front + back), 'nada del chip');
  assert.ok(print.cardBackHtml({ ...card, validTo: '' }, '').includes('Sin vencimiento'));
  assert.ok(!print.cardBackHtml(card, '').includes('devuélvala'));
});

test('documento de impresión: CR80 (frente y dorso por tarjeta) y A4 (8 por hoja, dorso espejado)', () => {
  const mk = (n) => print.cardFromCredential({ credentialNumber: n, firstName: `P${n}`, lastNames: '', run: null, zones: [] });
  const cards = Array.from({ length: 9 }, (_, i) => mk(i + 1));
  const cr80 = print.buildPrintHtml({ cards: cards.slice(0, 2), format: 'cr80', duplex: true, contact: 'X' });
  assert.match(cr80, /@page\{size:53\.98mm 85\.6mm;margin:0\}/);
  const order = [...cr80.matchAll(/class="og-card og-(front|back)" data-code="(\d+)"/g)].map((m) => `${m[1]}${m[2]}`);
  assert.deepEqual(order, ['front000001', 'back000001', 'front000002', 'back000002']);
  assert.equal((cr80.match(/<section class="og-page og-cr80">/g) || []).length, 4);
  const a4 = print.buildPrintHtml({ cards, format: 'a4', duplex: true, contact: 'X' });
  assert.match(a4, /@page\{size:297mm 210mm;margin:0\}/);
  assert.equal((a4.match(/<section class="og-page og-a4">/g) || []).length, 4); // 9 tarjetas = 2 hojas de frentes + 2 de dorsos
  assert.equal((a4.match(/class="og-card og-front"/g) || []).length, 9);
  assert.equal((a4.match(/class="og-card og-back"/g) || []).length, 9);
  assert.ok(a4.includes('og-marks'));
  // Dorso espejado: en la primera hoja de dorsos la tarjeta 1 (columna 0) queda en la columna 3 (la más a la derecha).
  const backSheet = a4.split('<section class="og-page og-a4">')[2];
  const left1 = /left:([\d.]+)mm;top:[\d.]+mm"><div class="og-card og-back" data-code="000001"/.exec(backSheet);
  const left4 = /left:([\d.]+)mm;top:[\d.]+mm"><div class="og-card og-back" data-code="000004"/.exec(backSheet);
  assert.ok(left1 && left4 && Number(left1[1]) > Number(left4[1]), 'la tarjeta 1 va a la derecha del dorso');
  assert.ok(Number(left1[1]) > 200);
});
