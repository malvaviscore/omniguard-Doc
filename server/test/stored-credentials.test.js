// Contraseñas guardadas (M2 y M3): al cambiar la dirección hay que escribirlas de nuevo; el destino nuevo no recibe nada.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { createServer, newPassword, sleep } from './_servidor-seguridad.mjs';
import { cameraNeedsPassword, ariNeedsPassword } from '../../shared/components/addressRules.mjs';

/** Equipo falso: cuenta conexiones y guarda todo lo que le llega. */
async function fakeDevice() {
  const d = { connections: 0, data: '', sockets: new Set() };
  d.server = net.createServer((s) => {
    d.connections++;
    d.sockets.add(s);
    s.on('error', () => {});
    s.on('data', (b) => {
      d.data += b.toString('latin1');
      s.end('HTTP/1.1 500 Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    });
  });
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r));
  d.port = d.server.address().port;
  d.close = () => {
    for (const s of d.sockets) s.destroy();
    d.server.close();
  };
  return d;
}

/** ARI falso: anota la cabecera Authorization de cada pedido. */
async function fakeAri() {
  const a = { requests: [] };
  a.server = http.createServer((req, res) => {
    a.requests.push(req.headers.authorization ?? '');
    res.setHeader('Content-Type', 'application/json');
    res.end('{"system":{"version":"20.0"}}');
  });
  await new Promise((r) => a.server.listen(0, '127.0.0.1', r));
  a.port = a.server.address().port;
  a.url = `http://127.0.0.1:${a.port}`;
  a.close = () => {
    a.server.closeAllConnections();
    a.server.close();
  };
  return a;
}
const basic = (u, p) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;

const srv = await createServer('omni-cred-');
let token;
const opened = [];
const device = async () => opened[opened.push(await fakeDevice()) - 1];
const ari = async () => opened[opened.push(await fakeAri()) - 1];

before(async () => {
  await srv.start();
  token = await srv.admin();
});
after(async () => {
  await srv.remove();
  for (const d of opened) d.close();
});

const api = (method, url, body) => srv.http(method, url, { body, token });
const refused = (r) => {
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.deepEqual(r.data, { error: 'PASSWORD_REQUIRED', message: 'Cambió la dirección: escriba de nuevo la contraseña.' });
};
const ok = (r) => assert.equal(r.status, 200, JSON.stringify(r.data));

test('cámara RTSP: ni la principal ni la secundaria llevan la contraseña a un destino nuevo', async () => {
  const legit = await device();
  const evil = await device();
  const main = `rtsp://127.0.0.1:${legit.port}/a`;
  const bad = `rtsp://127.0.0.1:${evil.port}/a`;
  const password = newPassword();
  const created = await api('POST', '/api/video/cameras', { protocol: 'rtsp', name: 'C1', mainUrl: main, username: 'visor', password });
  assert.equal(created.status, 201);
  const url = `/api/video/cameras/${created.data.id}`;

  for (const body of [
    { mainUrl: bad },
    { mainUrl: bad, password: '' },
    { mainUrl: `rtsp://localhost:${legit.port}/a` },
    { subUrl: bad },
    { mainUrl: `rtsp://otro@127.0.0.1:${evil.port}/a` }, // usuario embebido sin clave
    { mainUrl: `rtsp://otro@127.0.0.1:${evil.port}/a`, password: 'x-nueva' }, // la clave suelta se descarta
    { subUrl: `rtsp://otro@127.0.0.1:${evil.port}/b`, password: 'x-nueva' },
    { mainUrl: `rtsp://127.0.0.1\\@127.0.0.1:${evil.port}/a` }, // lo anterior a la @ es solo un usuario
    { mainUrl: bad, name: 'Robada', recordMode: 'off', rtspTransport: 'auto' },
  ]) {
    const r = await api('PUT', url, body);
    assert.ok(r.status === 409 || r.status === 400, `${JSON.stringify(body)} -> ${r.status}`);
    if (r.status === 409) refused(r);
  }
  const now = (await api('GET', url)).data;
  assert.equal(now.mainUrl, main);
  assert.equal(now.name, 'C1');
  assert.equal(now.subUrl, '');
  await api('POST', `${url}/test`);
  await sleep(300);
  assert.equal(evil.connections, 0);

  // Permitido: ruta, nombre, usuario, grabación y transporte; también una secundaria en el mismo destino.
  ok(await api('PUT', url, { name: 'C1b', mainUrl: `rtsp://127.0.0.1:${legit.port}/otra`, username: 'visor2', recordMode: 'off', rtspTransport: 'udp' }));
  ok(await api('PUT', url, { subUrl: `rtsp://127.0.0.1:${legit.port}/sub` }));
  // Con contraseña nueva (suelta o embebida) sí.
  ok(await api('PUT', url, { mainUrl: bad, password: newPassword() }));
  ok(await api('PUT', url, { mainUrl: `rtsp://u:Otra-clave-7@localhost:${evil.port}/a`, subUrl: '' }));
  assert.ok(!evil.data.includes(password) && !evil.data.includes(Buffer.from(`visor:${password}`).toString('base64')));
});

test('cámara ONVIF: cambiar host o puerto pide la contraseña', async () => {
  const legit = await device();
  const evil = await device();
  const created = await api('POST', '/api/video/cameras', { name: 'O1', host: '127.0.0.1', port: legit.port, username: 'visor', password: newPassword() });
  assert.equal(created.status, 201);
  const url = `/api/video/cameras/${created.data.id}`;
  refused(await api('PUT', url, { port: evil.port }));
  refused(await api('PUT', url, { host: 'localhost', port: evil.port, name: 'Robada' }));
  refused(await api('PUT', url, { host: 'localhost' }));
  assert.equal((await api('GET', url)).data.port, legit.port);
  await api('POST', `${url}/probe`);
  await sleep(300);
  assert.equal(evil.connections, 0);
  ok(await api('PUT', url, { name: 'O1b', host: '127.0.0.1', port: legit.port, username: 'otro' }));
  ok(await api('PUT', url, { port: evil.port, password: newPassword() }));

  // Sin contraseña guardada no se pide.
  const free = await api('POST', '/api/video/cameras', { name: 'O2', host: '127.0.0.1', port: legit.port });
  ok(await api('PUT', `/api/video/cameras/${free.data.id}`, { port: evil.port }));
});

test('telefonía: la contraseña de ARI no sale hacia otro origen', async () => {
  const legit = await ari();
  const evil = await ari();
  // Sin contraseña guardada, igual que antes.
  ok(await api('POST', '/api/telephony/test', { ariUrl: legit.url }));
  const password = newPassword();
  ok(await api('PUT', '/api/telephony/settings', { ariUrl: legit.url, ariUser: 'omniguard', ariPassword: password }));

  for (const ariUrl of [evil.url, `http://localhost:${legit.port}`, `https://127.0.0.1:${legit.port}`, `http://127.0.0.1:${legit.port}@127.0.0.1:${evil.port}`]) {
    refused(await api('POST', '/api/telephony/test', { ariUrl }));
    refused(await api('PUT', '/api/telephony/settings', { ariUrl, enabled: true }));
    refused(await api('PUT', '/api/telephony/settings', { ariUrl, ariPassword: '' }));
  }
  const s = (await api('GET', '/api/telephony/settings')).data;
  assert.equal(s.ariUrl, legit.url);
  assert.equal(s.enabled, false);
  assert.equal(evil.requests.length, 0);

  const t = await api('POST', '/api/telephony/test', {});
  assert.equal(t.data.ok, true);
  assert.equal(legit.requests.at(-1), basic('omniguard', password));
  ok(await api('PUT', '/api/telephony/settings', { ariUrl: `${legit.url}/`, ariUser: 'otro', ringSeconds: 20 }));

  const fresh = newPassword();
  ok(await api('POST', '/api/telephony/test', { ariUrl: evil.url, ariPassword: fresh }));
  assert.deepEqual(evil.requests, [basic('otro', fresh)]);
  ok(await api('PUT', '/api/telephony/settings', { ariUrl: evil.url, ariPassword: fresh }));
});

test('telefonía con OMNICONTROL_ARI_PASSWORD: tampoco se envía a otro origen', async () => {
  const legit = await ari();
  const evil = await ari();
  const password = newPassword();
  process.env.OMNICONTROL_ARI_PASSWORD = password; // el servidor copia el entorno al crearse
  const env = await createServer('omni-cred-env-');
  delete process.env.OMNICONTROL_ARI_PASSWORD;
  try {
    await env.start();
    const tok = await env.admin();
    const call = (method, url, body) => env.http(method, url, { body, token: tok });
    // Dirección de fábrica (http://127.0.0.1:8088): ni siquiera con una contraseña escrita se cambia desde aquí.
    const r = await call('PUT', '/api/telephony/settings', { ariUrl: evil.url, ariPassword: 'x-nueva', enabled: true });
    assert.equal(r.status, 409);
    assert.equal(r.data.error, 'PASSWORD_REQUIRED');
    refused(await call('POST', '/api/telephony/test', { ariUrl: evil.url }));
    assert.equal(evil.requests.length, 0);
    ok(await call('POST', '/api/telephony/test', { ariUrl: legit.url, ariPassword: 'x-nueva' }));
    assert.ok(!legit.requests.includes(basic('omniguard', password)));
  } finally {
    await env.remove();
  }
});

test('interfaz: el campo se pide con la misma regla', () => {
  const rtsp = { protocol: 'rtsp', hasPassword: true, mainUrl: 'rtsp://10.0.0.5/11', subUrl: '' };
  const draft = (x) => ({ ...rtsp, password: '', ...x });
  assert.equal(cameraNeedsPassword(rtsp, draft({ mainUrl: 'rtsp://10.0.0.5:554/12' })), false);
  assert.equal(cameraNeedsPassword(rtsp, draft({ mainUrl: 'rtsp://10.0.0.6/11' })), true);
  assert.equal(cameraNeedsPassword(rtsp, draft({ subUrl: 'rtsp://10.0.0.6/12' })), true);
  assert.equal(cameraNeedsPassword(rtsp, draft({ mainUrl: 'rtsp://u@10.0.0.6/11', password: 'x' })), true);
  assert.equal(cameraNeedsPassword(rtsp, draft({ mainUrl: 'rtsp://u:p@10.0.0.6/11' })), false);
  assert.equal(cameraNeedsPassword({ ...rtsp, hasPassword: false }, draft({ mainUrl: 'rtsp://10.0.0.6/11' })), false);
  const onvif = { protocol: 'onvif', hasPassword: true, host: '10.0.0.5', port: 80, onvifPort: null };
  assert.equal(cameraNeedsPassword(onvif, { ...onvif, port: '80', password: '' }), false);
  assert.equal(cameraNeedsPassword(onvif, { ...onvif, port: '8000', password: '' }), true);
  const form = { hasAriPassword: true, ariPassword: '', ariUrl: 'http://127.0.0.1:8088/' };
  assert.equal(ariNeedsPassword('http://127.0.0.1:8088', form), false);
  assert.equal(ariNeedsPassword('http://127.0.0.1:8088', { ...form, ariUrl: 'http://10.0.0.9:8088' }), true);
});
