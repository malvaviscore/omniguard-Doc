import test from 'node:test';
import assert from 'node:assert/strict';
import { signRequest, verifyRequest, makeTicket, parseTicket, generateKey, formatKey, normalizeKey, SKEW_MS } from '../src/sign.js';

const KEY = generateKey();
const lower = (h) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));

test('clave generada: 32 caracteres sin ambiguos; formato con guiones y normalización', () => {
  const k = generateKey();
  assert.match(k, /^[A-HJ-NP-Z2-9]{32}$/);
  const f = formatKey(k);
  assert.match(f, /^([A-Z2-9]{4}-){7}[A-Z2-9]{4}$/);
  assert.equal(normalizeKey(f), k);
  assert.equal(normalizeKey(` ${f.toLowerCase()} `), k);
  assert.notEqual(generateKey(), generateKey());
});

test('pedido firmado válido; cualquier cambio de método, ruta, cuerpo o clave lo invalida', () => {
  const body = JSON.stringify({ source: 'rtsp://u:p@10.0.0.9/1', record: true });
  const h = lower(signRequest(KEY, 'PUT', '/cameras/cam5', body));
  assert.deepEqual(verifyRequest(KEY, { method: 'PUT', url: '/cameras/cam5', headers: h, body }), { ok: true });
  assert.equal(verifyRequest(KEY, { method: 'DELETE', url: '/cameras/cam5', headers: h, body }).reason, 'bad-signature');
  assert.equal(verifyRequest(KEY, { method: 'PUT', url: '/cameras/cam6', headers: h, body }).reason, 'bad-signature');
  assert.equal(verifyRequest(KEY, { method: 'PUT', url: '/cameras/cam5', headers: h, body: body + ' ' }).reason, 'bad-signature');
  assert.equal(verifyRequest(generateKey(), { method: 'PUT', url: '/cameras/cam5', headers: h, body }).reason, 'bad-signature');
  // La clave se acepta con guiones y en minúsculas (como la escribe una persona)
  assert.equal(verifyRequest(formatKey(KEY).toLowerCase(), { method: 'PUT', url: '/cameras/cam5', headers: h, body }).ok, true);
});

test('pedido con más de 60 s de antigüedad (o del futuro) se rechaza; dentro del margen se acepta', () => {
  const now = Date.now();
  const mk = (ts) => lower(signRequest(KEY, 'GET', '/status', '', ts));
  assert.equal(verifyRequest(KEY, { method: 'GET', url: '/status', headers: mk(now - SKEW_MS - 1000) }, now).reason, 'stale');
  assert.equal(verifyRequest(KEY, { method: 'GET', url: '/status', headers: mk(now + SKEW_MS + 1000) }, now).reason, 'stale');
  assert.equal(verifyRequest(KEY, { method: 'GET', url: '/status', headers: mk(now - 30_000) }, now).ok, true);
});

test('sin cabeceras o con cabeceras mal formadas: missing', () => {
  assert.equal(verifyRequest(KEY, { method: 'GET', url: '/status', headers: {} }).reason, 'missing');
  assert.equal(verifyRequest(KEY, { method: 'GET', url: '/status', headers: { 'x-og-timestamp': 'abc', 'x-og-signature': 'zz' } }).reason, 'missing');
});

test('tickets: firma, vigencia, acción y clave', () => {
  const now = Math.floor(Date.now() / 1000);
  const t = makeTicket(KEY, { userId: 7, path: 'cam3', action: 'read', ttl: 60 }, now);
  assert.deepEqual(parseTicket(KEY, t, now), { userId: 7, path: 'cam3', action: 'read' });
  assert.equal(parseTicket(KEY, t, now + 61), null, 'vencido');
  assert.equal(parseTicket(generateKey(), t, now), null, 'otra clave');
  assert.equal(parseTicket(KEY, `${t}x`, now), null, 'firma alterada');
  const [p, s] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ u: 7, p: 'cam9', a: 'read', e: now + 60 })).toString('base64url');
  assert.equal(parseTicket(KEY, `${forged}.${s}`, now), null, 'payload alterado');
  assert.equal(parseTicket(KEY, p, now), null);
  assert.equal(parseTicket(KEY, 'a.b.c', now), null);
  assert.equal(parseTicket(KEY, makeTicket(KEY, { path: 'cam3', action: 'admin' }, now), now), null, 'acción desconocida');
  assert.equal(parseTicket(KEY, makeTicket(KEY, { path: 'cam3', action: 'playback' }, now), now).action, 'playback');
});
