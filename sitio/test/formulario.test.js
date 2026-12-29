import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearPublico } from '../servidor/publico.js';
import { leerMultipart, limiteDe } from '../servidor/multipart.js';
import { listar, leerArchivoReq } from '../servidor/almacen.js';
import { leerReq } from '../servidor/solicitud.js';
import { abrir, borrar, cerrar, formulario, pedir, reqDePrueba, temporal, VALIDO } from './ayuda.js';

const PUERTO = 8191;
const JSON_ = { accept: 'application/json' };

async function conSitio(extra, fn) {
  const datos = temporal();
  const servidor = await abrir(crearPublico({ datos, limites: { intentos: 1000, porIp: 1000, total: 1000 }, ...extra }), PUERTO);
  const enviar = (campos, archivo, headers = {}) => {
    const f = formulario(campos, archivo);
    return pedir(PUERTO, '/licencia', { method: 'POST', body: f.body, headers: { ...f.headers, ...headers } });
  };
  try {
    await fn({ datos, enviar });
  } finally {
    await cerrar(servidor);
    borrar(datos);
  }
}

test('envío válido: 303 con número, confirmación y datos guardados', () =>
  conSitio({}, async ({ datos, enviar }) => {
    const r = await enviar({ ...VALIDO, modulos: ['alarms', 'automations'], comentario: 'uno\r\ndos' });
    assert.equal(r.estado, 303);
    const numero = /^\/licencia\/gracias\?n=(SOL-\d{8}-[0-9A-F]{8})$/.exec(r.cabeceras.location)[1];
    assert.match((await pedir(PUERTO, r.cabeceras.location)).texto, new RegExp(numero));
    assert.doesNotMatch((await pedir(PUERTO, '/licencia/gracias?n=<script>x')).texto, /<script>x/);
    const [s] = listar(datos);
    assert.equal(s.numero, numero);
    assert.deepEqual(s.modulos, ['alarms', 'automations']);
    assert.equal(s.comentario, 'uno\ndos');
    assert.equal(s.consentimiento, true);
    assert.equal(s.tieneReq, false);
  }));

test('demo: se guarda con su tipo, sin exigir dependencias ni .req, y valida sus campos', () =>
  conSitio({}, async ({ datos }) => {
    const enviar = (campos, archivo, headers = {}) => {
      const f = formulario(campos, archivo);
      return pedir(PUERTO, '/demo', { method: 'POST', body: f.body, headers: { ...f.headers, ...headers } });
    };
    const r = await enviar({ ...VALIDO, modulos: ['automations', 'credentials'], horario: 'Martes por la mañana' }, 'no es un .req');
    assert.equal(r.estado, 303);
    const numero = /^\/demo\/gracias\?n=(SOL-\d{8}-[0-9A-F]{8})$/.exec(r.cabeceras.location)[1];
    assert.match((await pedir(PUERTO, r.cabeceras.location)).texto, new RegExp(numero));
    const [s] = listar(datos);
    assert.equal(s.tipo, 'demo');
    assert.equal(s.horario, 'Martes por la mañana');
    assert.deepEqual(s.modulos, ['automations', 'credentials']);
    assert.equal(s.tieneReq, false);
    for (const [cambio, campo] of [[{ correo: 'mal' }, 'correo'], [{ horario: 'x'.repeat(121) }, 'horario'], [{ consentimiento: undefined }, 'consentimiento'], [{ modulos: ['inventado'] }, 'modulos']]) {
      const e = await enviar({ ...VALIDO, ...cambio }, undefined, JSON_);
      assert.equal(e.estado, 422);
      assert.deepEqual(Object.keys(JSON.parse(e.texto).errores), [campo]);
    }
    const html = await enviar({ ...VALIDO, horario: '"><script>x</script>', correo: 'mal' });
    assert.match(html.texto, /action="\/demo"/);
    assert.doesNotMatch(html.texto, /<script>x|name="req"|data-requiere/);
    assert.equal((await enviar({ ...VALIDO, sitio_web: 'x' })).estado, 303);
    assert.equal(listar(datos).length, 1);
    const licencia = (await pedir(PUERTO, '/licencia')).texto;
    assert.match(licencia, /name="req"/);
    assert.match(licencia, /data-requiere/);
    assert.doesNotMatch(licencia, /name="horario"/);
  }));

test('cada error se asocia a su campo y no se guarda nada', () =>
  conSitio({}, async ({ datos, enviar }) => {
    const casos = [
      [{ nombre: '' }, 'nombre'],
      [{ nombre: 'x'.repeat(81) }, 'nombre'],
      [{ empresa: '   ' }, 'empresa'],
      [{ empresa: 'x'.repeat(121) }, 'empresa'],
      [{ correo: '' }, 'correo'],
      [{ correo: 'sin-arroba' }, 'correo'],
      [{ telefono: 'abc' }, 'telefono'],
      [{ comentario: 'x'.repeat(1001) }, 'comentario'],
      [{ consentimiento: undefined }, 'consentimiento'],
      [{ modulos: ['inventado'] }, 'modulos'],
      [{ modulos: ['automations'] }, 'modulos'],
      [{ modulos: ['credentials', 'alarms'] }, 'modulos'],
    ];
    for (const [cambio, campo] of casos) {
      const r = await enviar({ ...VALIDO, ...cambio }, undefined, JSON_);
      assert.equal(r.estado, 422, JSON.stringify(cambio));
      assert.deepEqual(Object.keys(JSON.parse(r.texto).errores), [campo], JSON.stringify(cambio));
    }
    // Sin JavaScript: la página vuelve con los datos y el error enlazado al campo.
    const html = await enviar({ ...VALIDO, nombre: '"><script>alert(1)</script>', correo: 'mal' });
    assert.equal(html.estado, 422);
    assert.match(html.texto, /id="correo"[^>]*aria-invalid="true"[^>]*aria-describedby="e-correo"/);
    assert.match(html.texto, /value="Empresa Ficticia"/);
    assert.match(html.texto, /value="&quot;&gt;&lt;script&gt;/);
    assert.doesNotMatch(html.texto, /<script>alert/);
    assert.equal(listar(datos).length, 0);
  }));

test('.req correcto se guarda tal cual; los dañados se rechazan', () =>
  conSitio({}, async ({ datos, enviar }) => {
    const bueno = reqDePrueba();
    assert.equal((await enviar(VALIDO, bueno)).estado, 303);
    const [s] = listar(datos);
    assert.equal(s.equipo.nombre, 'SERVIDOR-PRUEBA');
    assert.equal(s.equipo.sistema, 'Linux de prueba');
    assert.equal(leerArchivoReq(datos, s.numero).toString(), bueno);
    assert.ok(leerReq(Buffer.from('\uFEFF' + bueno.replace(/\n/g, '\r\n'))).equipo, 'tolera BOM y CRLF');
    const malos = {
      suma: bueno.replace('Modelo X', 'Modelo Y'),
      cabecera: bueno.replace('OMNIGUARD-REQ 1', 'OTRA-COSA 1'),
      texto: 'hola',
      vacio: '',
      binario: Buffer.from([0xff, 0xfe, 0x00]),
      producto: reqDePrueba({ product: 'Otro' }),
      huella: reqDePrueba({ fingerprint: { boardUuid: null, boardSerial: null, diskSerial: 'D', osId: null, macs: [] } }),
      grande: reqDePrueba({ note: 'x'.repeat(66 * 1024) }),
    };
    for (const [nombre, archivo] of Object.entries(malos)) {
      const r = await enviar(VALIDO, archivo, JSON_);
      assert.equal(r.estado, 422, nombre);
      assert.ok(JSON.parse(r.texto).errores.req, nombre);
    }
    assert.equal(listar(datos).length, 1);
  }));

test('cuerpo grande se corta, con y sin Content-Length; otro formato se rechaza', () =>
  conSitio({}, async ({ datos, enviar }) => {
    // El servidor responde 413 y corta: a veces el corte llega antes que la respuesta. Las dos cosas valen, guardar no.
    const estado = (envio) => envio.then((r) => r.estado, (e) => (e.code === 'ECONNRESET' ? 413 : Promise.reject(e)));
    assert.equal(await estado(enviar(VALIDO, 'x'.repeat(200 * 1024))), 413);
    const f = formulario(VALIDO, 'x'.repeat(200 * 1024));
    const troceado = pedir(PUERTO, '/licencia', { method: 'POST', body: f.body, headers: { 'content-type': f.headers['content-type'], 'transfer-encoding': 'chunked' } });
    assert.equal(await estado(troceado), 413);
    const url = await pedir(PUERTO, '/licencia', { method: 'POST', body: 'nombre=a', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    assert.equal(url.estado, 415);
    const roto = await pedir(PUERTO, '/licencia', { method: 'POST', body: '--abc\r\nbasura', headers: { 'content-type': 'multipart/form-data; boundary=abc' } });
    assert.equal(roto.estado, 400);
    assert.equal(listar(datos).length, 0);
  }));

test('campo trampa: parece aceptado y no se guarda', () =>
  conSitio({}, async ({ datos, enviar }) => {
    assert.equal((await enviar({ ...VALIDO, sitio_web: 'http://robot.invalid' })).estado, 303);
    assert.equal(listar(datos).length, 0);
  }));

test('límite por IP (X-Forwarded-For desde loopback, último valor) y límite global', () =>
  conSitio({ limites: { intentos: 100, porIp: 2, total: 3 } }, async ({ datos, enviar }) => {
    const desde = (ip) => enviar(VALIDO, undefined, { 'x-forwarded-for': ip });
    assert.equal((await desde('203.0.113.1')).estado, 303);
    assert.equal((await desde('203.0.113.1')).estado, 303);
    assert.equal((await desde('198.51.100.9, 203.0.113.1')).estado, 429);
    assert.equal((await desde('203.0.113.2')).estado, 303);
    assert.equal((await desde('203.0.113.3')).estado, 429);
    assert.equal(listar(datos).length, 3);
  }));

test('límite de intentos, aunque fallen', () =>
  conSitio({ limites: { intentos: 3, porIp: 9, total: 9 } }, async ({ enviar }) => {
    for (let i = 0; i < 3; i++) assert.equal((await enviar({ ...VALIDO, nombre: '' })).estado, 422);
    assert.equal((await enviar(VALIDO)).estado, 429);
  }));

test('topes de almacenamiento', () =>
  conSitio({ topes: { solicitudes: 1, bytes: 1e6 } }, async ({ datos, enviar }) => {
    assert.equal((await enviar(VALIDO)).estado, 303);
    assert.equal((await enviar(VALIDO)).estado, 503);
    assert.equal(listar(datos).length, 1);
  }));

test('multipart: casos límite', () => {
  assert.equal(limiteDe('multipart/form-data; boundary="a b"'), 'a b');
  assert.equal(limiteDe('text/plain'), null);
  const cuerpo = Buffer.from('--x\r\nContent-Disposition: form-data; name="a"\r\n\r\nuno\r\n--\r\ny\r\n--x\r\nContent-Disposition: form-data; name="f"; filename=""\r\n\r\n\r\n--x--\r\n');
  const [a, f] = leerMultipart(cuerpo, 'x');
  assert.equal(a.data.toString(), 'uno\r\n--\r\ny');
  assert.equal(f.filename, '');
  assert.equal(f.data.length, 0);
  assert.throws(() => leerMultipart(cuerpo.subarray(0, 30), 'x'));
  assert.throws(() => leerMultipart(Buffer.from('--x\r\n\r\n\r\n--x--'), 'x'));
  assert.throws(() => leerMultipart(Buffer.from('--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n'.repeat(1) + '--x--'), 'x', 0));
});
