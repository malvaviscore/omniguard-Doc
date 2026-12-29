// Escritorio: direcciones del servidor sin puerto, mensajes de certificado y appId de los avisos.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { normalizeOrigin, serverCandidates, probeErrorMessage } = require('../../desktop/main/serverUrl.cjs');

test('candidatas: nombre o IP prueba 80 y luego 3000', () => {
  assert.deepEqual(serverCandidates('192.168.1.11'), ['http://192.168.1.11', 'http://192.168.1.11:3000']);
  assert.deepEqual(serverCandidates(' servidor '), ['http://servidor', 'http://servidor:3000']);
  assert.deepEqual(serverCandidates('::1'), ['http://[::1]', 'http://[::1]:3000']);
  assert.deepEqual(serverCandidates('srv:3000'), ['http://srv:3000']);
  assert.deepEqual(serverCandidates('https://srv'), ['https://srv']);
  assert.deepEqual(serverCandidates('http://srv:3000/'), ['http://srv:3000']);
  assert.deepEqual(serverCandidates('ftp://srv'), []);
  assert.deepEqual(serverCandidates('a b'), []);
});

test('los puertos por defecto se omiten', () => {
  assert.equal(normalizeOrigin('http://srv:80/x'), 'http://srv');
  assert.equal(normalizeOrigin('https://srv:443'), 'https://srv');
});

test('certificado no confiable: mensaje comprensible', () => {
  assert.match(probeErrorMessage(new Error('net::ERR_CERT_AUTHORITY_INVALID')), /no confía/);
  assert.match(probeErrorMessage(new Error('net::ERR_CONNECTION_REFUSED')), /ERR_CONNECTION_REFUSED/);
});

test('appUserModelId igual al appId del instalador', () => {
  const pkg = require('../../desktop/package.json');
  assert.ok(fs.readFileSync(new URL('../../desktop/main/main.cjs', import.meta.url), 'utf8').includes(`setAppUserModelId('${pkg.build.appId}')`));
});
