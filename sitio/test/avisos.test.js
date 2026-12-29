import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { crearAvisos } from '../servidor/avisos.js';
import { configurar, leerAviso } from '../servidor/config.js';
import { crearPublico } from '../servidor/publico.js';
import { crearBandeja } from '../servidor/bandeja.js';
import { guardarClave } from '../servidor/credencial.js';
import { eliminar, guardar, leer, listar, marcar } from '../servidor/almacen.js';
import { abrir, borrar, cerrar, formulario, pedir, reqDePrueba, temporal, VALIDO } from './ayuda.js';

// Clave desechable, generada en cada corrida. Todos los puertos son libres (0).
const CLAVE = crypto.randomBytes(32).toString('base64url');
const TOPES = { solicitudes: 100, bytes: 1e7 };
const BANDEJA_URL = 'http://192.168.1.11:8081';

const bien = (cuerpo, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, numero: cuerpo.numero }));

/** n8n simulado: guarda lo recibido y responde con n8n.responder, que se puede cambiar. */
async function simulado() {
  const n8n = { recibidos: [], responder: bien };
  const servidor = http.createServer((req, res) => {
    const trozos = [];
    req.on('data', (d) => trozos.push(d));
    req.on('end', () => {
      const cuerpo = JSON.parse(Buffer.concat(trozos).toString('utf8'));
      n8n.recibidos.push({ metodo: req.method, ruta: req.url, cabeceras: req.headers, cuerpo });
      n8n.responder(cuerpo, res);
    });
  });
  await abrir(servidor, 0);
  n8n.puerto = servidor.address().port;
  n8n.url = `http://127.0.0.1:${n8n.puerto}/webhook/omniguard`;
  n8n.cerrar = () => cerrar(servidor);
  return n8n;
}

async function con(fn) {
  const datos = temporal();
  const n8n = await simulado();
  const registros = [];
  const crear = (aviso = {}, deps = {}) =>
    crearAvisos({ datos, aviso: { url: n8n.url, clave: CLAVE, urlBandeja: BANDEJA_URL, ...aviso } }, { registrar: (m) => registros.push(m), ...deps });
  const nueva = (cambios = {}) =>
    guardar(datos, { tipo: 'licencia', ...VALIDO, modulos: [], consentimiento: true, equipo: null, aviso: { estado: 'pendiente', intentos: 0 }, ...cambios }, null, TOPES);
  try {
    await fn({ datos, n8n, crear, nueva, registros });
  } finally {
    await n8n.cerrar();
    borrar(datos);
  }
}

async function esperar(condicion) {
  for (let i = 0; i < 500; i++) {
    if (condicion()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail('no ocurrió a tiempo');
}

async function sitio(datos, aviso) {
  const servidor = await abrir(crearPublico({ datos, ...(aviso && { aviso }) }), 0);
  const puerto = servidor.address().port;
  const enviar = (ruta, campos, archivo) => {
    const f = formulario(campos, archivo);
    return pedir(puerto, ruta, { method: 'POST', body: f.body, headers: f.headers });
  };
  return { puerto, enviar, cerrar: () => cerrar(servidor) };
}

test('licencia y demo: cabecera y cuerpo exactos, sin .req, equipo ni consentimiento', () =>
  con(async ({ datos, n8n }) => {
    const s = await sitio(datos, { url: n8n.url, clave: CLAVE, urlBandeja: BANDEJA_URL });
    try {
      assert.equal((await s.enviar('/licencia', { ...VALIDO, telefono: '+56 9 1111 1111', modulos: ['alarms', 'automations'], comentario: 'Hola' }, reqDePrueba())).estado, 303);
      await esperar(() => listar(datos)[0]?.aviso.estado === 'enviado');
      const [l] = listar(datos);
      const [r] = n8n.recibidos;
      assert.equal(r.metodo, 'POST');
      assert.equal(r.ruta, '/webhook/omniguard');
      assert.equal(r.cabeceras['x-omniguard-clave'], CLAVE);
      assert.equal(r.cabeceras['content-type'], 'application/json');
      assert.deepEqual(r.cuerpo, {
        numero: l.numero, tipo: 'licencia', fecha: l.fecha, nombre: VALIDO.nombre, empresa: VALIDO.empresa, correo: VALIDO.correo,
        telefono: '+56 9 1111 1111', modulos: ['Alarmas y protocolos', 'Automatizaciones'], preferencia: '', comentario: 'Hola',
        tieneReq: true, enlace: `${BANDEJA_URL}/solicitud/${l.numero}`,
      });
      assert.deepEqual(Object.keys(l.aviso), ['estado', 'intentos', 'fecha']);
      assert.equal(l.aviso.intentos, 1);

      assert.equal((await s.enviar('/demo', { ...VALIDO, modulos: ['access'], horario: 'Martes por la mañana' })).estado, 303);
      await esperar(() => listar(datos).every((x) => x.aviso.estado === 'enviado') && n8n.recibidos.length === 2);
      const demo = listar(datos).find((x) => x.tipo === 'demo');
      assert.deepEqual(n8n.recibidos[1].cuerpo, {
        numero: demo.numero, tipo: 'demo', fecha: demo.fecha, nombre: VALIDO.nombre, empresa: VALIDO.empresa, correo: VALIDO.correo,
        telefono: '', modulos: ['Control de acceso y lector de tarjetas'], preferencia: 'Martes por la mañana', comentario: '',
        tieneReq: false, enlace: `${BANDEJA_URL}/solicitud/${demo.numero}`,
      });
    } finally {
      await s.cerrar();
    }
  }));

test('apagado sin URL: no se agrega el campo ni se llama a nadie', () =>
  con(async ({ datos, n8n, crear }) => {
    const s = await sitio(datos, leerAviso({}));
    try {
      assert.equal((await s.enviar('/licencia', VALIDO)).estado, 303);
      assert.equal('aviso' in listar(datos)[0], false);
      const a = crear({ url: '' });
      assert.equal(a.activo, false);
      await a.iniciar();
      assert.equal(n8n.recibidos.length, 0);
    } finally {
      await s.cerrar();
    }
  }));

test('configuración: solo URL local y clave de 32 caracteres o más; el error no la muestra', () => {
  const dir = temporal();
  const archivo = path.join(dir, 'aviso-clave');
  fs.writeFileSync(archivo, `  ${CLAVE}\n`);
  const url = 'http://127.0.0.1:5678/webhook/x';
  try {
    const bueno = leerAviso({ AVISO_URL: url, AVISO_CLAVE_ARCHIVO: archivo, BANDEJA_URL: `${BANDEJA_URL}/` });
    assert.deepEqual(bueno, { url, clave: CLAVE, urlBandeja: BANDEJA_URL, cadaMs: 300_000, esperaMs: 60_000 });
    assert.equal(leerAviso({ AVISO_URL: 'http://localhost:5678/x', CREDENTIALS_DIRECTORY: dir }).clave, CLAVE);
    for (const mala of ['http://192.168.1.11:5678/x', 'https://127.0.0.1:5678/x', 'http://ejemplo.invalid:5678/x', 'http://127.0.0.1/x', 'http://127.0.0.1:5678@ejemplo.invalid/x', 'http://localhost.ejemplo.invalid:5678/x', 'http://127.0.0.1:99999/x']) {
      const r = leerAviso({ AVISO_URL: mala, AVISO_CLAVE_ARCHIVO: archivo });
      assert.equal(r.url, '', mala);
      assert.match(r.error, /AVISO_URL/, mala);
    }
    const corta = path.join(dir, 'corta');
    fs.writeFileSync(corta, 'x'.repeat(31));
    for (const e of [{}, { AVISO_CLAVE_ARCHIVO: corta }, { AVISO_CLAVE_ARCHIVO: path.join(dir, 'no-existe'), CREDENTIALS_DIRECTORY: dir }]) {
      const r = leerAviso({ AVISO_URL: url, ...e });
      assert.equal(r.url, '');
      assert.equal(r.clave, '');
      assert.match(r.error, /clave/);
      assert.doesNotMatch(r.error, /xxxx/);
      const registros = [];
      assert.equal(crearAvisos({ aviso: r }, { registrar: (m) => registros.push(m) }).activo, false);
      assert.deepEqual(registros, [r.error]);
    }
    assert.equal(configurar({ aviso: bueno }).aviso, bueno);
  } finally {
    borrar(dir);
  }
});

test('n8n caído, error, sin ok, otro número, redirección, respuesta enorme o lenta: pendiente y luego sale', () =>
  con(async ({ datos, n8n, crear, nueva, registros }) => {
    const numero = nueva({ comentario: 'dato-privado' });
    const fallos = [
      [(c, res) => res.writeHead(500).end('{}'), /HTTP 500/],
      [(c, res) => res.writeHead(200).end('{}'), /sin confirmación/],
      [(c, res) => res.writeHead(200).end('no es JSON'), /sin confirmación/],
      [(c, res) => res.writeHead(200).end('{"ok":true,"numero":"SOL-20260101-00000000"}'), /sin confirmación/],
      [(c, res) => res.writeHead(200).end(JSON.stringify({ ok: true, numero: c.numero, relleno: 'x'.repeat(5000) })), /sin confirmación/],
      [(c, res) => res.writeHead(307, { location: '/otra' }).end(), /TypeError/],
      [() => {}, /TimeoutError/],
    ];
    const caido = await simulado();
    await caido.cerrar();
    await crear({ url: caido.url }).revisar();
    assert.match(registros.at(-1), /ECONNREFUSED/);
    for (const [responder, motivo] of fallos) {
      n8n.responder = responder;
      await crear({ esperaMs: 200 }).revisar();
      assert.match(registros.at(-1), motivo);
    }
    const { aviso } = leer(datos, numero);
    assert.equal(aviso.estado, 'pendiente');
    assert.equal(aviso.intentos, 8);
    assert.ok(Date.parse(aviso.ultimo));
    assert.equal(n8n.recibidos.length, 7, 'la redirección no se sigue');
    n8n.responder = bien;
    await crear().revisar();
    assert.equal(leer(datos, numero).aviso.estado, 'enviado');
    assert.equal(leer(datos, numero).aviso.intentos, 9);
    const todo = registros.join('\n');
    for (const secreto of [CLAVE, 'dato-privado', VALIDO.nombre, VALIDO.empresa, VALIDO.correo]) assert.ok(!todo.includes(secreto));
  }));

test('tras 12 fallos, un intento por hora, sin límite final', () =>
  con(async ({ datos, n8n, crear, nueva }) => {
    let reloj = Date.parse('2026-01-01T00:00:00Z');
    const numero = nueva({ aviso: { estado: 'pendiente', intentos: 11 } });
    n8n.responder = (c, res) => res.writeHead(500).end();
    const a = crear({}, { ahora: () => reloj });
    await a.revisar();
    reloj += 59 * 60_000;
    await a.revisar();
    assert.equal(n8n.recibidos.length, 1);
    reloj += 60_000;
    await a.revisar();
    assert.equal(leer(datos, numero).aviso.intentos, 13);
  }));

test('reinicio: al abrir el sitio se envían los pendientes, y se reintenta con el temporizador', () =>
  con(async ({ datos, n8n, nueva }) => {
    const numero = nueva();
    let veces = 0;
    n8n.responder = (c, res) => (++veces < 3 ? res.writeHead(500).end() : bien(c, res));
    const s = await sitio(datos, { url: n8n.url, clave: CLAVE, cadaMs: 20 });
    try {
      await esperar(() => leer(datos, numero).aviso.estado === 'enviado');
      assert.equal(leer(datos, numero).aviso.intentos, 3);
      assert.equal(n8n.recibidos[0].cuerpo.enlace, '');
    } finally {
      await s.cerrar();
    }
  }));

test('revisar varias veces a la vez no duplica y los envíos van de a uno', () =>
  con(async ({ n8n, crear, nueva }) => {
    const numeros = [nueva(), nueva(), nueva()];
    let abiertos = 0;
    let maximo = 0;
    n8n.responder = (c, res) => {
      maximo = Math.max(maximo, ++abiertos);
      setTimeout(() => (abiertos--, bien(c, res)), 30);
    };
    const a = crear();
    a.revisar();
    a.encolar(numeros[0]);
    a.revisar();
    await a.revisar();
    await a.revisar();
    assert.deepEqual(n8n.recibidos.map((r) => r.cuerpo.numero).sort(), [...numeros].sort());
    assert.equal(maximo, 1);
  }));

test('la respuesta al cliente no espera a n8n y el aviso se guarda pendiente de una vez', () =>
  con(async ({ datos, n8n }) => {
    let soltar;
    n8n.responder = (c, res) => (soltar = () => bien(c, res));
    const s = await sitio(datos, { url: n8n.url, clave: CLAVE });
    try {
      assert.equal((await s.enviar('/licencia', VALIDO)).estado, 303);
      assert.deepEqual(listar(datos)[0].aviso, { estado: 'pendiente', intentos: 0 });
      await esperar(() => soltar);
      soltar();
      await esperar(() => listar(datos)[0].aviso.estado === 'enviado');
    } finally {
      await s.cerrar();
    }
  }));

test('eliminada o atendida durante el envío: no se recrea ni se pierde el cambio', () =>
  con(async ({ datos, n8n, crear, nueva }) => {
    const borrada = nueva();
    n8n.responder = (c, res) => (eliminar(datos, c.numero), bien(c, res));
    await crear().revisar();
    assert.equal(leer(datos, borrada), null);
    assert.equal(listar(datos).length, 0);
    for (const responder of [bien, (c, res) => res.writeHead(500).end()]) {
      const numero = nueva();
      n8n.responder = (c, res) => (marcar(datos, c.numero, true), responder(c, res));
      await crear().encolar(numero);
      assert.equal(leer(datos, numero).atendida, true);
      assert.equal(leer(datos, numero).aviso.intentos, 1);
    }
  }));

test('texto malicioso llega literal; antiguas y robots no se avisan', () =>
  con(async ({ datos, n8n, nueva }) => {
    nueva({ aviso: undefined });
    const s = await sitio(datos, { url: n8n.url, clave: CLAVE });
    try {
      assert.equal((await s.enviar('/licencia', { ...VALIDO, sitio_web: 'http://robot.invalid' })).estado, 303);
      const nombre = '<script>alert(1)</script> {{ $env }}';
      const comentario = '={{ $env.CLAVE }}\n"},"ok":true\n<b>fin</b>';
      assert.equal((await s.enviar('/licencia', { ...VALIDO, nombre, comentario })).estado, 303);
      await esperar(() => listar(datos).some((x) => x.aviso?.estado === 'enviado'));
      assert.equal(n8n.recibidos.length, 1);
      assert.equal(n8n.recibidos[0].cuerpo.nombre, nombre);
      assert.equal(n8n.recibidos[0].cuerpo.comentario, comentario);
      assert.equal(listar(datos).length, 2);
    } finally {
      await s.cerrar();
    }
  }));

test('la bandeja muestra el estado del aviso solo cuando corresponde', () =>
  con(async ({ datos, nueva }) => {
    await guardarClave(datos, CLAVE);
    const antigua = nueva({ aviso: undefined });
    const ver = async (aviso, ruta = '/') => {
      const servidor = await abrir(crearBandeja({ datos, aviso }), 0);
      const puerto = servidor.address().port;
      try {
        const body = new URLSearchParams({ clave: CLAVE }).toString();
        const ingreso = await pedir(puerto, '/ingresar', { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': body.length } });
        return (await pedir(puerto, ruta, { headers: { cookie: ingreso.cabeceras['set-cookie'][0].split(';')[0] } })).texto;
      } finally {
        await cerrar(servidor);
      }
    };
    const apagado = leerAviso({});
    const activo = { url: 'http://127.0.0.1:1/x', clave: CLAVE };
    assert.doesNotMatch(await ver(apagado), /Aviso/);
    assert.match(await ver(activo), /<th>Aviso<\/th>[\s\S]*<td>—<\/td>/);
    assert.doesNotMatch(await ver(activo, `/solicitud/${antigua}`), /<dt>Aviso/);
    const enviada = nueva({ aviso: { estado: 'enviado', intentos: 1, fecha: '2026-01-02T12:00:00.000Z' } });
    const pendiente = nueva({ aviso: { estado: 'pendiente', intentos: 2, ultimo: '2026-01-02T12:00:00.000Z' } });
    const lista = await ver(apagado);
    for (const t of ['<th>Aviso</th>', '<td>Enviado</td>', '<td>—</td>']) assert.ok(lista.includes(t), t);
    assert.match(lista, /<td>Pendiente<\/td><td>Pendiente<\/td>/);
    assert.match(await ver(apagado, `/solicitud/${enviada}`), /<dt>Aviso<\/dt><dd>Enviado el [^<]*2026/);
    assert.match(await ver(apagado, `/solicitud/${pendiente}`), /<dt>Aviso<\/dt><dd>Pendiente \(2 intentos, último el [^<]*2026/);
  }));
