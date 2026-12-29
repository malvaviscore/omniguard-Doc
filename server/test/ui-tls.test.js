// Interfaz: enlaces a la dirección segura y avisos de puertos y certificado.
import test from 'node:test';
import assert from 'node:assert/strict';

const { secureUrl, portNotices, tlsBannerLines } = await import('../../shared/tls.mjs');

test('dirección segura sin puerto cuando es 443', () => {
  assert.equal(secureUrl('srv', 443), 'https://srv');
  assert.equal(secureUrl('srv', 3443, '/#/video'), 'https://srv:3443/#/video');
  assert.equal(secureUrl('::1', 443), 'https://[::1]');
  assert.equal(secureUrl('srv', null), '');
});

const http = { port: 80, requestedPort: 80, compatPort: 3000, error: null };
const https = { enabled: true, listening: true, port: 443, requestedPort: 443, source: 'omniguard' };
const keys = (l) => l.map((x) => x.key);

test('puertos ocupados y HTTPS caído', () => {
  assert.deepEqual(portNotices({ https, http }), []);
  assert.deepEqual(keys(portNotices({ https: { ...https, port: 3443 }, http })), ['https-port']);
  assert.deepEqual(keys(portNotices({ https, http: { ...http, port: null, error: 'EADDRINUSE' } })), ['http-port']);
  assert.deepEqual(keys(portNotices({ https: { ...https, listening: false }, http })), ['https-down']);
  assert.deepEqual(portNotices({ https: { ...https, enabled: false, listening: false }, http: { ...http, port: null, requestedPort: 0 } }), []);
  assert.deepEqual(portNotices({}), []);
});

test('certificado propio por vencer o vencido; el de OmniGuard no avisa', () => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  const line = (notAfter, source = 'custom') => tlsBannerLines({ https: { ...https, source, notAfter }, http }, now);
  assert.match(line('2027-01-11T00:00:00Z')[0].text, /10 días/);
  assert.equal(line('2026-12-31T00:00:00Z')[0].bad, true);
  assert.deepEqual(line('2027-06-01T00:00:00Z'), []);
  assert.deepEqual(line('2027-01-11T00:00:00Z', 'omniguard'), []);
});

test('mientras los puertos se están abriendo no se avisa que fallaron', () => {
  const abriendo = { https: { ...https, listening: false, port: null, starting: true }, http: { ...http, port: null, starting: true } };
  assert.deepEqual(portNotices(abriendo), []);
  assert.deepEqual(tlsBannerLines(abriendo), []);
  assert.deepEqual(keys(tlsBannerLines({ https: { ...https, listening: false, port: null, starting: false } })), ['https-down']);
});
