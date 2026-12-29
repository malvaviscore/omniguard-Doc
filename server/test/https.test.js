// De punta a punta con el servidor real y puertos altos: tres puertos, cookies por transporte, Socket.IO, redirección,
// intermediario SIP contra un WSS falso y puertos ocupados. Base temporal.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import forge from 'node-forge';
import { SERVER, request, startServer, setupAdmin, newPassword, freePort, waitFor, sleep } from './server123.mjs';
import { redirectTarget, sameOrigin } from '../src/services/urls.js';

const require = createRequire(path.join(SERVER, '../client/package.json'));
const { io } = require('socket.io-client');
const { WebSocket, WebSocketServer } = createRequire(path.join(SERVER, 'package.json'))('ws');

let srv;
let ports;
let ca;
let adminPw;
let token;
let fake; // WSS falso con certificado autofirmado
const seen = { requests: 0, messages: [] };

/** Par RSA de node:crypto (mucho más rápido que el de forge) como objetos forge. */
function forgeKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  return { publicKey: forge.pki.publicKeyFromPem(publicKey), privateKey: forge.pki.privateKeyFromPem(privateKey) };
}

function selfSigned() {
  const keys = forgeKeys();
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 86_400_000);
  cert.setSubject([{ name: 'commonName', value: 'asterisk' }]);
  cert.setIssuer([{ name: 'commonName', value: 'asterisk' }]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return { cert: forge.pki.certificateToPem(cert), key: forge.pki.privateKeyToPem(keys.privateKey) };
}

const api = (method, url, opts = {}) => request(opts.port ?? ports.http0, method, url, opts);
const tlsApi = (method, url, opts = {}) => request(ports.https, method, url, { secure: true, ca, ...opts });
const login = (fn, username, password, opts) => fn('POST', '/api/auth/login', { body: { username, password, totp: true }, ...opts });

before(async () => {
  const env = { HTTP_PORT: String(await freePort()), HTTPS_PORT: String(await freePort()), HTTPS_FALLBACK_PORT: String(await freePort()) };
  srv = await startServer({ env });
  ports = { http0: srv.port, http: srv.ports.http, https: srv.ports.https };
  assert.deepEqual([ports.http, ports.https], [Number(env.HTTP_PORT), Number(env.HTTPS_PORT)], srv.log);
  adminPw = await setupAdmin(srv);
  token = (await api('POST', '/api/auth/desktop/login', { body: { username: 'admin', password: adminPw, totp: true } })).data.token;
  ca = fs.readFileSync(path.join(srv.work, 'tls', 'ca.crt'), 'utf8');

  const cred = selfSigned();
  const server = https.createServer(cred);
  const wss = new WebSocketServer({ server, path: '/ws', handleProtocols: () => 'sip' });
  server.on('upgrade', () => seen.requests++);
  wss.on('connection', (ws) => ws.on('message', (d) => {
    seen.messages.push(String(d));
    ws.send(`eco:${d}`);
  }));
  await new Promise((r) => server.listen(0, r));
  fake = { server, wss, port: server.address().port, fingerprint: new crypto.X509Certificate(cred.cert).fingerprint256.replace(/:/g, '').toLowerCase() };
});

after(async () => {
  await srv?.stop();
  fake?.wss.clients.forEach((c) => c.terminate());
  fake?.server.closeAllConnections();
  fake?.server.close();
  if (srv) fs.rmSync(srv.work, { recursive: true, force: true });
});

test('tres puertos a la vez, CA pública, información y salud', async () => {
  for (const r of [await api('GET', '/api/tls/info'), await api('GET', '/api/tls/info', { port: ports.http }), await tlsApi('GET', '/api/tls/info')]) {
    assert.deepEqual(r.data, { httpsPort: ports.https });
    assert.equal(r.headers['strict-transport-security'], undefined);
  }
  const crt = await api('GET', '/api/tls/ca.crt');
  assert.equal(crt.headers['content-type'], 'application/x-x509-ca-cert');
  assert.match(crt.headers['content-disposition'], /OmniGuard-CA\.crt/);
  assert.equal(crt.text, ca);
  const t = (await api('GET', '/api/system/tls', { token })).data;
  assert.deepEqual([t.enabled, t.listening, t.port, t.requestedPort, t.source, t.redirectHttp, t.error], [true, true, ports.https, ports.https, 'omniguard', false, null]);
  assert.deepEqual(t.http, { port: ports.http, requestedPort: ports.http, compatPort: ports.http0, error: null, starting: false });
  assert.equal(t.starting, false);
  for (const k of ['names', 'notBefore', 'notAfter', 'fingerprint', 'issuer', 'caFingerprint', 'caNotAfter', 'warnings']) assert.ok(t[k], k);
  const h = (await api('GET', '/api/system/health', { token })).data;
  assert.deepEqual([h.https.listening, h.https.port, h.https.requestedPort, h.https.source], [true, ports.https, ports.https, 'omniguard']);
  assert.equal(h.http.compatPort, ports.http0);
});

test('sesiones a la vez en HTTP y HTTPS con cookies distintas, también por Socket.IO', async () => {
  const plain = await login(api, 'admin', adminPw);
  const secure = await login(tlsApi, 'admin', adminPw, { cookie: plain.cookie });
  assert.match(plain.cookie, /^omnicontrol\.sid=/);
  assert.doesNotMatch(plain.setCookie, /Secure/i);
  assert.match(secure.cookie, /^omnicontrol\.tls=/);
  assert.match(secure.setCookie, /Secure/i);
  const both = `${plain.cookie}; ${secure.cookie}`; // el navegador manda las dos (las cookies no distinguen el puerto)
  assert.equal((await api('GET', '/api/auth/me', { cookie: both })).status, 200);
  assert.equal((await tlsApi('GET', '/api/auth/me', { cookie: both })).status, 200);
  assert.equal((await tlsApi('GET', '/api/auth/me', { cookie: plain.cookie })).status, 401);

  const socket = (url, cookie, extra = {}) =>
    new Promise((resolve) => {
      const s = io(url, { transports: ['websocket'], extraHeaders: { Cookie: cookie }, reconnection: false, ...extra });
      s.on('connect', () => resolve(s));
      s.on('connect_error', () => (s.close(), resolve(null)));
    });
  const sockets = [await socket(`http://127.0.0.1:${ports.http0}`, both), await socket(`https://localhost:${ports.https}`, both, { ca }), await socket(`http://127.0.0.1:${ports.http}`, both)];
  assert.ok(sockets.every(Boolean));
  sockets.forEach((s) => s.close());

  const out = await tlsApi('POST', '/api/auth/logout', { cookie: both });
  assert.match(out.setCookie, /^omnicontrol\.tls=;/);
  assert.equal((await tlsApi('GET', '/api/auth/me', { cookie: both })).status, 401);
  assert.equal((await api('GET', '/api/auth/me', { cookie: both })).status, 200, 'la sesión HTTP sigue');
});

test('redirección opcional: solo páginas, nunca la API ni localhost', async () => {
  assert.equal(redirectTarget('srv', '/a?b=1', 443), 'https://srv/a?b=1');
  assert.equal(redirectTarget('srv:80', '/', 3443), 'https://srv:3443/');
  assert.equal(redirectTarget('[fd00::1]:3000', '/', 443), 'https://[fd00::1]/');
  for (const bad of ['localhost:3000', '127.0.0.1', '[::1]', 'a b', 'x/@evil', '', 'u:p@h']) assert.equal(redirectTarget(bad, '/', 443), null, bad);
  const page = (url, port, host = 'equipo.lan') => api('GET', url, { port, headers: { Accept: 'text/html,*/*', Host: `${host}:${port}` } });
  assert.notEqual((await page('/x', ports.http0)).status, 302);
  assert.equal((await api('PUT', '/api/system/tls', { token, body: { redirectHttp: true } })).data.redirectHttp, true);
  for (const port of [ports.http0, ports.http]) {
    const r = await page('/video?cam=2', port);
    assert.deepEqual([r.status, r.headers.location], [302, `https://equipo.lan:${ports.https}/video?cam=2`]);
  }
  assert.notEqual((await page('/api/tls/info', ports.http0)).status, 302);
  assert.notEqual((await page('/socket.io/?EIO=4&transport=polling', ports.http0)).status, 302);
  assert.notEqual((await page('/', ports.http0, 'localhost')).status, 302);
  assert.notEqual((await api('GET', '/', { headers: { Host: 'equipo.lan' } })).status, 302, 'sin text/html');
  assert.notEqual((await tlsApi('GET', '/', { headers: { Accept: 'text/html', Host: 'equipo.lan' } })).status, 302);
  await api('PUT', '/api/system/tls', { token, body: { redirectHttp: false } });
});

test('certificado propio por la API: validación y vuelta atrás', async () => {
  const mine = selfSigned();
  let r = await api('POST', '/api/system/tls/custom', { token, body: { format: 'pem', cert: mine.cert, key: selfSigned().key } });
  assert.deepEqual([r.status, r.data.error], [400, 'VALIDATION']);
  r = await api('POST', '/api/system/tls/custom', { token, body: { format: 'pem', cert: mine.cert, key: mine.key } });
  assert.equal(r.data.source, 'custom', r.text);
  assert.ok(!r.text.includes('PRIVATE KEY'));
  assert.equal((await api('GET', '/api/tls/ca.crt')).status, 404);
  await assert.rejects(tlsApi('GET', '/api/tls/info'), 'en caliente: ya no presenta el certificado de OmniGuard');
  r = await api('DELETE', '/api/system/tls/custom', { token });
  assert.equal(r.data.source, 'omniguard');
  assert.equal((await tlsApi('GET', '/api/tls/info')).status, 200);
});

/** WebSocket a /sip; resuelve { ws, messages } o { status }. */
function sip(cookie, { secure = false, origin, protocol = 'sip', url = '/sip' } = {}) {
  const port = secure ? ports.https : ports.http0;
  const host = secure ? 'localhost' : '127.0.0.1';
  return new Promise((resolve) => {
    const ws = new WebSocket(`${secure ? 'wss' : 'ws'}://${host}:${port}${url}`, protocol, {
      ca, headers: { ...(cookie ? { Cookie: cookie } : {}), Origin: origin ?? `${secure ? 'https' : 'http'}://${host}:${port}` },
    });
    const messages = [];
    let closed;
    const done = new Promise((r) => (closed = r));
    ws.on('message', (d) => messages.push(String(d)));
    ws.on('close', (code) => closed(code));
    ws.on('open', () => resolve({ ws, messages, done }));
    ws.on('unexpected-response', (req, res) => (resolve({ status: res.statusCode }), req.destroy()));
    ws.on('error', () => resolve({ status: 0 }));
  });
}

test('intermediario SIP: eco, huella, sesión, Origin, límite y cierre al revocar', async () => {
  assert.ok(sameOrigin('https://h:443', 'h') && sameOrigin('http://h', 'h:80') && !sameOrigin('http://h', 'h:3000') && !sameOrigin('null', 'h'));
  const role = (await api('GET', '/api/roles', { token })).data.find((x) => x.name === 'Operador').id;
  const pw = newPassword();
  const first = newPassword();
  const u = await api('POST', '/api/users', { token, body: { username: 'tele', password: first, roleIds: [role] } });
  const t = (await api('POST', '/api/auth/desktop/login', { body: { username: 'tele', password: first, totp: true } })).data.token;
  let cookie = (await login(api, 'tele', first)).cookie;
  assert.equal((await sip(cookie)).status, 403, 'contraseña pendiente de cambio');
  await api('POST', '/api/auth/change-password', { token: t, body: { currentPassword: first, newPassword: pw } });
  cookie = (await login(api, 'tele', pw)).cookie;
  assert.equal((await sip(cookie)).status, 503, 'telefonía deshabilitada');
  const settings = (patch) => api('PUT', '/api/telephony/settings', { token, body: { enabled: true, ariUrl: 'http://127.0.0.1:1', ariPassword: 'x'.repeat(20), wssPort: fake.port, certFingerprint: fake.fingerprint, ...patch } });
  assert.equal((await settings()).status, 200);
  assert.equal((await api('GET', '/api/me/sip', { cookie })).data.proxyPath, '/sip');

  assert.equal((await sip(null)).status, 401);
  assert.equal((await sip(cookie, { origin: 'http://ajeno.example' })).status, 403);
  assert.equal((await sip(cookie, { protocol: 'chat' })).status, 400);
  assert.equal((await sip(cookie, { url: '/otra' })).status, 0, 'upgrade desconocido: cerrado');

  for (const secure of [false, true]) {
    const c = secure ? (await login(tlsApi, 'tele', pw)).cookie : cookie;
    const a = await sip(c, { secure });
    a.ws.send('REGISTER');
    await waitFor(() => a.messages.includes('eco:REGISTER'));
    a.ws.close();
    await a.done;
  }

  // Huella errónea: se corta sin enviar nada a Asterisk.
  await settings({ certFingerprint: 'a'.repeat(64) });
  const before = { ...seen, messages: seen.messages.length };
  const bad = await sip(cookie);
  bad.ws.send('REGISTER secreto');
  assert.equal(await bad.done, 1011);
  assert.deepEqual([seen.requests, seen.messages.length], [before.requests, before.messages]);
  await settings();

  const open = [];
  for (let i = 0; i < 5; i++) open.push(await sip(cookie));
  assert.ok(open.every((x) => x.ws));
  assert.equal((await sip(cookie)).status, 503, 'límite por usuario');
  const big = open.pop();
  big.ws.send('x'.repeat(70 * 1024));
  assert.equal(await big.done, 1009);

  assert.equal((await api('POST', `/api/users/${u.data.id}/reset-password`, { token, body: { password: newPassword() } })).status, 200);
  await Promise.all(open.map((x) => x.done));
  assert.equal((await sip(cookie)).status, 401);

  const admin = (await login(api, 'admin', adminPw)).cookie;
  const s1 = await sip(admin);
  await api('POST', '/api/auth/logout', { cookie: admin });
  await s1.done;
  const s2 = await sip((await login(api, 'admin', adminPw)).cookie);
  await settings({ enabled: false });
  await s2.done;
});

/** Ocupa un puerto en una sola familia de direcciones. */
async function occupy(options) {
  const server = net.createServer((s) => s.destroy());
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options, resolve);
  });
  return server;
}

for (const [label, forHttps, forHttp] of [
  ['solo IPv4 (HTTPS) y solo IPv6 (HTTP)', { host: '127.0.0.1' }, { host: '::1', ipv6Only: true }],
  ['solo IPv6 (HTTPS) y comodín IPv4 (HTTP)', { host: '::', ipv6Only: true }, { host: '0.0.0.0' }],
]) {
  test(`puerto ocupado ${label}: alternativa y arranque igual`, async () => {
    const env = { HTTP_PORT: String(await freePort()), HTTPS_PORT: String(await freePort()), HTTPS_FALLBACK_PORT: String(await freePort()) };
    const blockers = [await occupy({ port: Number(env.HTTPS_PORT), ...forHttps }), await occupy({ port: Number(env.HTTP_PORT), ...forHttp })];
    let other;
    try {
      other = await startServer({ env });
      assert.deepEqual([other.ports.http, other.ports.https], [null, Number(env.HTTPS_FALLBACK_PORT)], other.log);
      const pw = await setupAdmin(other);
      const tk = (await request(other.port, 'POST', '/api/auth/desktop/login', { body: { username: 'admin', password: pw, totp: true } })).data.token;
      const h = (await request(other.port, 'GET', '/api/system/health', { token: tk })).data;
      assert.deepEqual([h.https.listening, h.https.port, h.https.requestedPort], [true, Number(env.HTTPS_FALLBACK_PORT), Number(env.HTTPS_PORT)]);
      assert.match(h.https.error, /ocupado/);
      assert.deepEqual([h.http.port, h.http.requestedPort], [null, Number(env.HTTP_PORT)]);
      assert.match(h.http.error, /ocupado/);
      const info = await request(other.port, 'GET', '/api/tls/info');
      assert.equal(info.data.httpsPort, Number(env.HTTPS_FALLBACK_PORT));
    } finally {
      await other?.stop();
      blockers.forEach((b) => b.close());
      await sleep(50);
      if (other) fs.rmSync(other.work, { recursive: true, force: true });
    }
  });
}
