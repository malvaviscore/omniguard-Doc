// Navegador (M5, M6, B5): cabeceras de seguridad, origen de los pedidos en la API y en tiempo real, nombre de audio.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import { createServer, newPassword } from './_servidor-seguridad.mjs';

const EVIL = 'http://atacante.example';
const APP = 'app://omnicontrol';
const srv = await createServer('omni-web-');
let token;
let cookie;
const password = newPassword();

/** Pedido con las cabeceras exactas indicadas (como las pondría un navegador). */
const call = (method, url, { headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const data = body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
    const req = http.request(`${srv.base}${url}`, { method, headers: { ...(data !== null ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) => {
      let text = '';
      res.on('data', (d) => (text += d));
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          /* no es JSON */
        }
        resolve({ status: res.statusCode, headers: res.headers, data: json, text });
      });
    });
    req.on('error', reject);
    req.end(data);
  });
const badOrigin = (r, what) => {
  assert.equal(r.status, 403, what);
  assert.equal(r.data.error, 'BAD_ORIGIN', what);
};

before(async () => {
  await srv.start();
  token = await srv.admin(password);
  const l = await call('POST', '/api/auth/login', { headers: { Origin: srv.base }, body: { username: 'admin', password } });
  assert.equal(l.status, 200);
  cookie = l.headers['set-cookie'][0].split(';')[0];
});
after(() => srv.remove());

test('cabeceras de seguridad en la página, la API y los archivos', async () => {
  for (const url of ['/', '/api/auth/me', '/api/no-existe', '/favicon.svg']) {
    const h = (await call('GET', url)).headers;
    assert.equal(
      h['content-security-policy'],
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob: mediastream:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
      url
    );
    assert.equal(h['x-content-type-options'], 'nosniff', url);
    assert.equal(h['x-frame-options'], 'DENY', url);
    assert.equal(h['referrer-policy'], 'same-origin', url);
    assert.equal(h['permissions-policy'], 'camera=(), geolocation=(), microphone=(self)', url);
    assert.equal(h['strict-transport-security'], undefined, url);
  }
});

test('con cookie, otra página no puede modificar, iniciar ni cerrar sesión', async () => {
  const requests = [
    ['POST', '/api/auth/login', { username: 'admin', password }],
    ['POST', '/api/auth/logout', {}],
    ['POST', '/api/auth/change-password', { currentPassword: password, newPassword: newPassword() }],
    ['POST', '/api/auth/desktop/login', { username: 'admin', password }],
    ['POST', '/api/users', { username: 'intruso', password: newPassword() }],
    ['PUT', '/api/video/settings', { quickStart: false }],
    ['DELETE', '/api/video/cameras/1', undefined],
    ['PATCH', '/API/video/settings', {}],
  ];
  for (const headers of [{ Origin: EVIL }, { Origin: 'null' }, { Origin: `${srv.base}.atacante.example` }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }]) {
    for (const [method, url, body] of requests) badOrigin(await call(method, url, { headers: { Cookie: cookie, ...headers }, body }), `${method} ${url} ${JSON.stringify(headers)}`);
  }
  // La sesión sigue abierta y nada cambió; las lecturas no se ven afectadas.
  const me = await call('GET', '/api/auth/me', { headers: { Cookie: cookie, Origin: EVIL } });
  assert.equal(me.status, 200);
  const r = await call('POST', '/api/auth/logout', { headers: { Cookie: cookie, Origin: `http://mal\u00e9.example/${'x'.repeat(300)}` }, body: {} });
  assert.ok(r.data.message.length < 250);
});

test('mismo origen, proxy de confianza, Sec-Fetch-Site propio y sin cabeceras: se aceptan', async () => {
  const login = (headers) => call('POST', '/api/auth/login', { headers, body: { username: 'admin', password } });
  for (const headers of [
    { Origin: srv.base },
    { Origin: 'http://localhost:5173', Host: 'localhost:5173' }, // proxy de desarrollo de Vite
    { Origin: 'https://omni.example', 'X-Forwarded-Host': 'omni.example' }, // TRUST_PROXY=loopback
    { 'Sec-Fetch-Site': 'same-origin' },
    { 'Sec-Fetch-Site': 'none' },
    {},
  ]) assert.equal((await login(headers)).status, 200, JSON.stringify(headers));
  // /api/internal queda fuera de la regla.
  const internal = await call('POST', '/api/internal/mediamtx-auth', { headers: { Origin: EVIL }, body: {} });
  assert.notEqual(internal.data?.error, 'BAD_ORIGIN');
});

test('escritorio: ingreso desde app://omnicontrol y pedidos con Bearer', async () => {
  const l = await call('POST', '/api/auth/desktop/login', { headers: { Origin: APP }, body: { username: 'admin', password } });
  assert.equal(l.status, 200);
  assert.equal(l.headers['access-control-allow-origin'], APP);
  const r = await call('PUT', '/api/video/settings', { headers: { Origin: APP, Authorization: `Bearer ${l.data.token}` }, body: { quickStart: false } });
  assert.equal(r.status, 200);
});

const socketUrl = (transport) => `/socket.io/?EIO=4&transport=${transport}`;

/** Abre Socket.IO por WebSocket e ingresa: 'connected', 'unauthorized' o 'refused' (rechazado en el saludo). */
const realtime = (headers, auth) =>
  new Promise((resolve) => {
    const ws = new WebSocket(`${srv.base.replace('http', 'ws')}${socketUrl('websocket')}`, { headers });
    const done = (v) => {
      ws.terminate();
      resolve(v);
    };
    ws.on('error', () => done('refused'));
    ws.on('message', (m) => {
      const s = String(m);
      if (s.startsWith('0')) ws.send(`40${auth ? JSON.stringify(auth) : ''}`);
      else if (s.startsWith('40')) done('connected');
      else if (s.startsWith('44')) done('unauthorized');
    });
  });

test('tiempo real: solo mismo origen, escritorio o sin Origin', async () => {
  const get = (headers) => call('GET', socketUrl('polling'), { headers });
  assert.equal((await get({ Origin: EVIL, Cookie: cookie })).status, 403);
  assert.equal((await get({ Origin: 'null' })).status, 403);
  for (const headers of [{ Origin: srv.base }, { Origin: APP }, {}]) assert.equal((await get(headers)).status, 200, JSON.stringify(headers));
  assert.equal(await realtime({ Origin: EVIL, Cookie: cookie }), 'refused');
  assert.equal(await realtime({ Origin: srv.base, Cookie: cookie }), 'connected');
  assert.equal(await realtime({ Origin: APP }, { token }), 'connected');
  assert.equal(await realtime({ Origin: 'https://omni.example', 'X-Forwarded-Host': 'omni.example', Cookie: cookie }), 'connected');
});

test('nombre de audio mal codificado: 400', async () => {
  for (const name of ['%E0%A4%A', '%', '%ff']) {
    const r = await call('POST', '/api/telephony/sounds', { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'audio/wav', 'X-Sound-Name': name }, body: 'RIFF' });
    assert.equal(r.status, 400, name);
    assert.equal(r.data.error, 'VALIDATION', name);
  }
});
