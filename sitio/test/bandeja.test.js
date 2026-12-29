import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { crearBandeja, esRedPrivada, hostLocal } from '../servidor/bandeja.js';
import { crearPublico } from '../servidor/publico.js';
import { guardarClave } from '../servidor/credencial.js';
import { listar } from '../servidor/almacen.js';
import { abrir, borrar, cerrar, formulario, pedir, reqDePrueba, temporal, VALIDO } from './ayuda.js';

const WEB = 8192;
const BANDEJA = 8193;
// Clave desechable, generada en cada corrida.
const CLAVE = crypto.randomBytes(12).toString('base64url');
let datos, web, bandeja;

before(async () => {
  datos = temporal();
  web = await abrir(crearPublico({ datos }), WEB);
  bandeja = await abrir(crearBandeja({ datos }), BANDEJA);
});
after(async () => {
  await cerrar(web);
  await cerrar(bandeja);
  borrar(datos);
});

const post = (ruta, campos, headers = {}) => {
  const body = new URLSearchParams(campos).toString();
  return pedir(BANDEJA, ruta, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body), ...headers } });
};

test('sin contraseña solo explica cómo crearla', async () => {
  const r = await pedir(BANDEJA, '/');
  assert.equal(r.estado, 200);
  assert.match(r.texto, /servidor\/clave\.js/);
  assert.doesNotMatch(r.texto, /name="clave"/);
  assert.equal((await post('/ingresar', { clave: 'x' })).estado, 403);
  await assert.rejects(guardarClave(datos, 'corta'));
});

test('rechaza IP pública, cabeceras de reenvío y nombres que no son locales', async () => {
  await guardarClave(datos, CLAVE);
  assert.doesNotMatch(fs.readFileSync(`${datos}/clave.json`, 'utf8'), new RegExp(CLAVE));
  for (const ip of ['127.0.0.1', '::1', '10.1.2.3', '172.16.0.1', '172.31.9.9', '192.168.1.20', '::ffff:192.168.1.20', '100.64.0.1', '100.127.9.9', 'fd00::1', 'fe80::1%eth0']) assert.ok(esRedPrivada(ip), ip);
  for (const ip of ['8.8.8.8', '::ffff:203.0.113.5', '172.32.0.1', '100.63.0.1', '100.128.0.1', '2001:db8::1', '', undefined]) assert.ok(!esRedPrivada(ip), String(ip));
  const salida = await new Promise((resolve) => {
    const res = { headersSent: false, writeHead: (estado) => (res.estado = estado), end: () => resolve(res.estado) };
    bandeja.emit('request', { method: 'GET', url: '/', headers: { host: '192.168.1.2:8081' }, socket: { remoteAddress: '203.0.113.5' }, resume() {}, destroy() {} }, res);
  });
  assert.equal(salida, 403);
  for (const h of [{ 'x-forwarded-for': '10.0.0.1' }, { 'x-forwarded-proto': 'https' }, { 'x-forwarded-host': 'a' }, { 'ngrok-skip-browser-warning': '1' }, { forwarded: 'for=1.1.1.1' }])
    assert.equal((await pedir(BANDEJA, '/', { headers: h })).estado, 403, Object.keys(h)[0]);
  for (const host of ['abc.ngrok-free.app', '0.tcp.ngrok.io:12345', 'ejemplo.com', '8.8.8.8'])
    assert.equal((await pedir(BANDEJA, '/', { headers: { host } })).estado, 403, host);
  for (const host of ['localhost:8081', '192.168.1.5:8081', 'raspberrypi.local', 'raspberrypi', '[::1]:8081', '100.101.102.103:8081', 'omniguard:8081']) assert.ok(hostLocal(host), host);
});

test('ingreso, XSS almacenado escapado, CSRF, descarga, atender, eliminar y salir', async () => {
  const ataque = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  const f = formulario({ ...VALIDO, nombre: ataque, empresa: '"><svg onload=alert(3)>', comentario: ataque }, reqDePrueba({ machine: { name: ataque, os: ataque } }));
  assert.equal((await pedir(WEB, '/licencia', { method: 'POST', body: f.body, headers: f.headers })).estado, 303);
  const [s] = listar(datos);
  const ruta = `/solicitud/${s.numero}`;

  assert.equal((await pedir(BANDEJA, ruta)).estado, 303, 'sin sesión');
  assert.equal((await pedir(BANDEJA, `${ruta}/req`)).estado, 303);
  assert.equal((await post('/ingresar', { clave: CLAVE }, { origin: 'http://otro.invalid' })).estado, 403);
  const ingreso = await post('/ingresar', { clave: CLAVE }, { origin: `http://127.0.0.1:${BANDEJA}` });
  assert.equal(ingreso.estado, 303);
  const set = ingreso.cabeceras['set-cookie'][0];
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Strict/);
  const cookie = set.split(';')[0];

  const lista = await pedir(BANDEJA, '/', { headers: { cookie } });
  const detalle = await pedir(BANDEJA, ruta, { headers: { cookie } });
  for (const t of [lista.texto, detalle.texto]) {
    assert.doesNotMatch(t, /<script|<img src=x|<svg/);
    assert.match(t, /&lt;script&gt;|&lt;svg/);
  }
  const csrf = /name="csrf" value="([\w-]+)"/.exec(detalle.texto)[1];

  assert.equal((await post(`${ruta}/eliminar`, {}, { cookie })).estado, 403, 'sin token');
  assert.equal((await post(`${ruta}/atendida`, { csrf: 'malo', valor: '1' }, { cookie })).estado, 403);
  assert.equal((await post(`${ruta}/eliminar`, { csrf }, { cookie, origin: 'http://otro.invalid' })).estado, 403);
  assert.equal((await post(`${ruta}/eliminar`, { csrf }, { cookie, 'sec-fetch-site': 'cross-site' })).estado, 403);
  assert.equal(listar(datos).length, 1);

  const desc = await pedir(BANDEJA, `${ruta}/req`, { headers: { cookie } });
  assert.equal(desc.cabeceras['content-disposition'], `attachment; filename="${s.numero}.req"`);
  assert.match(desc.texto, /^OMNIGUARD-REQ 1\n/);

  assert.equal((await post(`${ruta}/atendida`, { csrf, valor: '1' }, { cookie })).estado, 303);
  assert.equal(listar(datos)[0].atendida, true);
  assert.match((await pedir(BANDEJA, `${ruta}/eliminar`, { headers: { cookie } })).texto, /Eliminar definitivamente/);
  assert.equal(listar(datos).length, 1, 'el GET no borra');
  assert.equal((await post(`${ruta}/eliminar`, { csrf }, { cookie })).estado, 303);
  assert.equal(listar(datos).length, 0);

  assert.equal((await post('/salir', { csrf }, { cookie })).estado, 303);
  assert.match((await pedir(BANDEJA, '/', { headers: { cookie } })).texto, /name="clave"/);
});

test('la bandeja distingue demos de licencias', async () => {
  const f = formulario({ ...VALIDO, horario: '<b>Lunes</b>', modulos: ['access'] });
  const g = formulario(VALIDO);
  assert.equal((await pedir(WEB, '/demo', { method: 'POST', body: f.body, headers: f.headers })).estado, 303);
  assert.equal((await pedir(WEB, '/licencia', { method: 'POST', body: g.body, headers: g.headers })).estado, 303);
  const cookie = (await post('/ingresar', { clave: CLAVE })).cabeceras['set-cookie'][0].split(';')[0];
  const lista = (await pedir(BANDEJA, '/', { headers: { cookie } })).texto;
  assert.match(lista, /<td>Demo<\/td>/);
  assert.match(lista, /<td>Licencia<\/td>/);
  const items = listar(datos);
  const demo = (await pedir(BANDEJA, `/solicitud/${items.find((i) => i.tipo === 'demo').numero}`, { headers: { cookie } })).texto;
  assert.match(demo, /&lt;b&gt;Lunes/);
  assert.match(demo, /Le interesa ver/);
  assert.doesNotMatch(demo, /<h2>Equipo|<b>Lunes/);
  assert.match((await pedir(BANDEJA, `/solicitud/${items.find((i) => i.tipo === 'licencia').numero}`, { headers: { cookie } })).texto, /<h2>Equipo/);
});

test('el puerto público no expone la bandeja ni los datos', async () => {
  for (const ruta of ['/ingresar', '/solicitud/SOL-20260101-00000000', '/clave.json', '/solicitudes', '/bandeja.css']) assert.equal((await pedir(WEB, ruta)).estado, 404, ruta);
  assert.doesNotMatch((await pedir(WEB, '/')).texto, /name="clave"/);
});

test('cambiar la contraseña cierra las sesiones y los fallos se frenan', async () => {
  const cookie = (await post('/ingresar', { clave: CLAVE })).cabeceras['set-cookie'][0].split(';')[0];
  await guardarClave(datos, `${CLAVE}-nueva`);
  assert.match((await pedir(BANDEJA, '/', { headers: { cookie } })).texto, /name="clave"/);
  const respuestas = await Promise.all(Array.from({ length: 8 }, () => post('/ingresar', { clave: 'incorrecta' })));
  assert.equal(respuestas.filter((r) => r.estado === 401).length, 5);
  assert.equal(respuestas.filter((r) => r.estado === 429).length, 3);
  assert.equal((await post('/ingresar', { clave: `${CLAVE}-nueva` })).estado, 429);
});
