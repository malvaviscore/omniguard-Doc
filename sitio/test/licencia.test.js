import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { crearAvisos } from '../servidor/avisos.js';
import { configurar, leerCorreo, RAIZ } from '../servidor/config.js';
import { crearPublico } from '../servidor/publico.js';
import { crearBandeja } from '../servidor/bandeja.js';
import { guardarClave } from '../servidor/credencial.js';
import { cambiarEmision, eliminar, guardar, leer, listar } from '../servidor/almacen.js';
import { comprobarLicencia, estadoLicencia, nuevoEnlace } from '../servidor/licencia.js';
import { abrir, borrar, cerrar, formulario, pedir, reqDePrueba, temporal, VALIDO } from './ayuda.js';

const WEB = 8194;
const BANDEJA = 8195;
const N8N = 8197;
const TOPES = { solicitudes: 100, bytes: 1e7 };
const CLAVE = crypto.randomBytes(32).toString('base64url'); // clave compartida con n8n, desechable
const CONTRASENA = crypto.randomBytes(12).toString('base64url');

// Pares de claves de prueba, generados en cada corrida. La clave real no se usa nunca.
function parDeClaves() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' });
  const keyId = crypto.createHash('sha256').update(Buffer.concat([Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')])).digest('hex').slice(0, 16);
  return { privateKey, publica: { keyId, x, y, name: 'prueba' } };
}
const PAR = parDeClaves();
const OTRO = parDeClaves();
const CLAVES = [PAR.publica];

const HUELLA = { boardUuid: null, boardSerial: 'PLACA-FICTICIA', biosSerial: null, diskSerial: 'DISCO-FICTICIO', cpuId: null, osId: 'SO-FICTICIO', macs: ['020000000001'] };

function lic(cambios = {}, { par = PAR, keyId = par.publica.keyId } = {}) {
  const data = Buffer.from(JSON.stringify({
    number: 'OG-2026-0001', client: VALIDO.empresa, issuedAt: '2026-01-02T10:00:00.000Z', expiresOn: '2099-12-31',
    modules: ['alarms'], requestId: 'REQ-0A1B2C3D', machine: { name: 'SERVIDOR-PRUEBA' }, fingerprint: HUELLA, ...cambios,
  }));
  const firma = crypto.sign('sha256', Buffer.concat([Buffer.from('OmniGuard-LIC-v1\n'), data]), { key: par.privateKey, dsaEncoding: 'ieee-p1363' });
  return Buffer.from(JSON.stringify({ format: 'omniguard-lic', version: 1, keyId, data: data.toString('base64'), signature: firma.toString('base64') }));
}

/** .lic defectuosos con el código que les corresponde. */
function malos() {
  const alterado = JSON.parse(lic());
  alterado.data = Buffer.from(Buffer.from(alterado.data, 'base64').toString().replace('OG-2026-0001', 'OG-2026-0002')).toString('base64');
  return {
    basura: [Buffer.from('hola'), 'INVALID_FORMAT'],
    grande: [Buffer.alloc(70 * 1024, 'x'), 'INVALID_FORMAT'],
    'clave desconocida': [lic({}, { par: OTRO }), 'UNKNOWN_KEY'],
    'otra clave con el mismo keyId': [lic({}, { par: OTRO, keyId: PAR.publica.keyId }), 'BAD_SIGNATURE'],
    alterado: [Buffer.from(JSON.stringify(alterado)), 'BAD_SIGNATURE'],
    'otro .req': [lic({ requestId: 'REQ-FFFFFFFF' }), 'OTHER_REQUEST'],
    'otro equipo': [lic({ fingerprint: { ...HUELLA, boardSerial: 'OTRA-PLACA' } }), 'OTHER_MACHINE'],
    vencido: [lic({ expiresOn: '2020-01-01' }), 'EXPIRED'],
  };
}

const n8n = { recibidos: [], responder: null };
const bien = (c, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, numero: c.numero }));
let falso;

before(async () => {
  falso = http.createServer((req, res) => {
    const trozos = [];
    req.on('data', (d) => trozos.push(d));
    req.on('end', () => {
      const cuerpo = JSON.parse(Buffer.concat(trozos).toString('utf8'));
      n8n.recibidos.push({ ruta: req.url, cabeceras: req.headers, cuerpo });
      n8n.responder(cuerpo, res);
    });
  });
  await abrir(falso, N8N);
});
after(() => cerrar(falso));

const URL_AVISO = `http://127.0.0.1:${N8N}/webhook/omniguard-solicitud`;
const URL_CORREO = `http://127.0.0.1:${N8N}/webhook/omniguard-cliente`;

async function esperar(condicion) {
  for (let i = 0; i < 500; i++) {
    if (condicion()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail('no ocurrió a tiempo');
}

/** Sitio y bandeja con una cola compartida, como en index.js. */
async function con({ correo = true, sitioUrl = 'https://prueba.invalid', reloj, extra = {} } = {}, fn) {
  const datos = temporal();
  const registros = [];
  n8n.recibidos = [];
  n8n.responder = bien;
  const cfg = {
    datos, claves: CLAVES, url: sitioUrl,
    aviso: { url: URL_AVISO, clave: CLAVE, urlBandeja: '' },
    correo: correo ? { url: URL_CORREO, clave: CLAVE } : { url: '', clave: '' },
    limites: { intentos: 1000, porIp: 1000, total: 1000 },
    ...extra,
  };
  const avisos = crearAvisos(configurar(cfg), { registrar: (m) => registros.push(m), ...(reloj && { ahora: reloj }) });
  await guardarClave(datos, CONTRASENA);
  const web = await abrir(crearPublico(cfg, { avisos }), WEB);
  const bandeja = await abrir(crearBandeja(cfg, { avisos }), BANDEJA);

  const clave = new URLSearchParams({ clave: CONTRASENA }).toString();
  const ingreso = await pedir(BANDEJA, '/ingresar', { method: 'POST', body: clave, headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': clave.length } });
  const cookie = ingreso.cabeceras['set-cookie'][0].split(';')[0];
  const ver = (ruta) => pedir(BANDEJA, ruta, { headers: { cookie } });
  const csrf = async () => /name="csrf" value="([\w-]+)"/.exec((await ver('/')).texto)[1];
  const token = await csrf();
  const post = (ruta, campos = {}, headers = {}) => {
    const body = new URLSearchParams({ csrf: token, ...campos }).toString();
    return pedir(BANDEJA, ruta, { method: 'POST', body, headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', 'content-length': body.length, ...headers } });
  };
  const subir = (ruta, archivo, { campos = { csrf: token }, headers = {} } = {}) => {
    const f = multipart(campos, 'archivo', archivo);
    return pedir(BANDEJA, ruta, { method: 'POST', body: f.body, headers: { cookie, ...f.headers, ...headers } });
  };
  const nueva = (cambios = {}, req = null) =>
    guardar(datos, { tipo: 'licencia', ...VALIDO, modulos: ['alarms'], consentimiento: true, equipo: null, ...cambios }, req, TOPES);
  const envio = (n, t) => leer(datos, n)?.emision?.envios?.[t];
  try {
    await fn({ datos, avisos, registros, ver, post, subir, nueva, envio, token, cookie });
  } finally {
    await cerrar(web);
    await cerrar(bandeja);
    borrar(datos);
  }
}

function multipart(campos, nombre, archivo) {
  const limite = `----prueba${crypto.randomBytes(8).toString('hex')}`;
  const partes = Object.entries(campos).map(([n, v]) => Buffer.from(`--${limite}\r\nContent-Disposition: form-data; name="${n}"\r\n\r\n${v}\r\n`));
  if (archivo !== undefined)
    partes.push(Buffer.from(`--${limite}\r\nContent-Disposition: form-data; name="${nombre}"; filename="archivo"\r\n\r\n`), Buffer.from(archivo), Buffer.from('\r\n'));
  partes.push(Buffer.from(`--${limite}--\r\n`));
  const body = Buffer.concat(partes);
  return { body, headers: { 'content-type': `multipart/form-data; boundary=${limite}`, 'content-length': body.length } };
}

const adjuntar = (ruta, archivo, campos = {}) => {
  const f = multipart(campos, 'req', archivo);
  return pedir(WEB, ruta, { method: 'POST', body: f.body, headers: f.headers });
};

/** Ruta pública del enlace que llegó en un correo. */
const enlaceDe = (cuerpo) => /https:\/\/prueba\.invalid(\/licencia\/archivo\/\S+)/.exec(cuerpo.texto)[1];
const enDisco = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath, e.name), 'latin1')).join('\n');

test('recorrido sin .req: pedirlo, subirlo por el enlace, cargar el .lic y enviarlo', (t) =>
  con({}, async ({ datos, ver, post, subir, nueva, envio, registros }) => {
    const consola = [];
    for (const m of ['log', 'error', 'warn']) t.mock.method(console, m, (...a) => consola.push(a.join(' ')));
    const numero = nueva();
    const base = `/solicitud/${numero}`;
    assert.match((await ver('/')).texto, /Falta el \.req/);
    assert.match((await ver(base)).texto, /class="boton" href="[^"]+\/licencia">Generar licencia</);
    const previa = (await ver(`${base}/licencia`)).texto;
    assert.match(previa, /\[enlace personal\]/);
    assert.match(previa, /Visit Site/);
    assert.match(previa, /Enviar correo al cliente/);
    assert.equal(n8n.recibidos.length, 0, 'ver la vista previa no envía');

    const r = await post(`${base}/pedir-req`);
    assert.equal(r.estado, 303);
    assert.equal(r.cabeceras.location, `${base}/licencia`);
    await esperar(() => envio(numero, 'pedir-req')?.estado === 'enviado');
    const [pedido] = n8n.recibidos;
    assert.equal(pedido.ruta, '/webhook/omniguard-cliente');
    assert.equal(pedido.cabeceras['x-omniguard-clave'], CLAVE);
    assert.deepEqual(Object.keys(pedido.cuerpo), ['numero', 'tipo', 'para', 'asunto', 'texto']);
    assert.equal(pedido.cuerpo.para, VALIDO.correo);
    assert.equal(estadoLicencia(leer(datos, numero)), 'Esperando el .req (ya se pidió)');

    const enlace = enlaceDe(pedido.cuerpo);
    const tokenEnlace = enlace.split('/').pop();
    assert.equal(tokenEnlace.length, 43);
    const antes = enDisco(datos);
    const pagina = await pedir(WEB, enlace);
    assert.equal(pagina.estado, 200);
    assert.equal(pagina.cabeceras['cache-control'], 'no-store');
    assert.equal(pagina.cabeceras['referrer-policy'], 'no-referrer');
    assert.match(pagina.texto, /noindex/);
    assert.match(pagina.texto, new RegExp(numero));
    assert.match(pagina.texto, /enctype="multipart\/form-data"/);
    for (const privado of [VALIDO.nombre, VALIDO.empresa, VALIDO.correo]) assert.ok(!pagina.texto.includes(privado));
    assert.doesNotMatch(pagina.texto, /\{\{|\sstyle=|\son\w+=|og:url/);
    assert.equal((await pedir(WEB, enlace, { method: 'HEAD' })).estado, 200);
    assert.equal(enDisco(datos), antes, 'abrir el enlace no cambia nada');

    const danado = await adjuntar(enlace, reqDePrueba().replace('Modelo X', 'Modelo Y'));
    assert.equal(danado.estado, 422);
    assert.match(danado.texto, /role="alert">El archivo \.req está dañado/);
    assert.equal((await adjuntar(enlace, undefined)).estado, 422);
    assert.equal((await adjuntar(enlace, reqDePrueba(), { otro: '1' })).estado, 422);
    assert.equal(leer(datos, numero).tieneReq, false);

    const ok = await adjuntar(enlace, reqDePrueba());
    assert.equal(ok.estado, 303);
    assert.equal(ok.cabeceras.location, `${enlace}?ok=1`);
    assert.match((await pedir(WEB, ok.cabeceras.location)).texto, /Recibimos su archivo/);
    await esperar(() => envio(numero, 'req-recibido')?.estado === 'enviado');
    assert.equal(n8n.recibidos[1].ruta, '/webhook/omniguard-solicitud');
    assert.equal(n8n.recibidos[1].cuerpo.evento, 'req-recibido');
    assert.equal(n8n.recibidos[1].cuerpo.tieneReq, true);
    assert.equal(leer(datos, numero).equipo.nombre, 'SERVIDOR-PRUEBA');
    assert.equal(estadoLicencia(leer(datos, numero)), '.req recibido');
    assert.equal((await adjuntar(enlace, reqDePrueba())).estado, 303, 'se puede reemplazar');
    await esperar(() => n8n.recibidos.length === 3 && envio(numero, 'req-recibido').estado === 'enviado');

    const pasos = (await ver(`${base}/licencia`)).texto;
    for (const t2 of ['Descargar .req', 'OmniGuard Licencias', 'Cargar .lic', 'SERVIDOR-PRUEBA']) assert.ok(pasos.includes(t2), t2);
    const archivo = lic();
    assert.equal((await subir(`${base}/lic`, archivo)).estado, 303);
    const cargada = (await ver(`${base}/licencia`)).texto;
    for (const t2 of ['OG-2026-0001', '31-12-2099', 'Alarmas y protocolos', 'Enviar licencia al cliente', 'OG-2026-0001.lic']) assert.ok(cargada.includes(t2), t2);
    assert.doesNotMatch(cargada, /difieren|no coincide/);
    const bajada = await ver(`${base}/lic`);
    assert.deepEqual(bajada.buf, archivo);
    assert.equal(bajada.cabeceras['content-disposition'], 'attachment; filename="OG-2026-0001.lic"');
    assert.match((await pedir(WEB, enlace)).texto, /no hace falta enviarlo otra vez/);
    const tarde = await adjuntar(enlace, reqDePrueba());
    assert.equal(tarde.estado, 409);
    assert.match(tarde.texto, /no hace falta enviarlo otra vez/);
    const reemplazo = await subir(`${base}/req`, reqDePrueba());
    assert.equal(reemplazo.estado, 409);
    assert.match(reemplazo.texto, /role="alert">Quite primero/);

    assert.equal((await post(`${base}/enviar-licencia`)).estado, 303);
    await esperar(() => envio(numero, 'enviar-licencia')?.estado === 'enviado');
    const enviada = n8n.recibidos.at(-1).cuerpo;
    assert.equal(enviada.tipo, 'enviar-licencia');
    assert.equal(enviada.para, VALIDO.correo);
    assert.equal(enviada.adjunto.nombre, 'OG-2026-0001.lic');
    assert.deepEqual(Buffer.from(enviada.adjunto.contenido, 'base64'), archivo);
    for (const t2 of ['OG-2026-0001', 'Alarmas y protocolos', '31-12-2099', 'Cargar licencia (.lic)', 'solo para ese equipo']) assert.ok(enviada.texto.includes(t2), t2);
    const final = leer(datos, numero);
    assert.equal(final.atendida, true);
    assert.deepEqual(final.emision.enlaces, []);
    assert.equal(estadoLicencia(final), 'Licencia enviada');
    assert.equal('tieneLic' in JSON.parse(fs.readFileSync(`${datos}/solicitudes/${numero}/solicitud.json`, 'utf8')), false);
    assert.equal((await pedir(WEB, enlace)).estado, 404, 'tras enviar, el enlace deja de servir');
    assert.match((await ver(`${base}/licencia`)).texto, />Reenviar</);

    assert.ok(!enDisco(datos).includes(tokenEnlace), 'el token no queda en disco');
    assert.ok(![...consola, ...registros].join('\n').includes(tokenEnlace), 'ni en consola');
  }));

test('recorrido con .req: cargar, avisar diferencias, enviar, quitar y reemplazar', () =>
  con({}, async ({ datos, ver, post, subir, nueva, envio }) => {
    const numero = nueva({ modulos: ['alarms', 'reports'] }, Buffer.from(reqDePrueba()));
    const base = `/solicitud/${numero}`;
    assert.match((await ver('/')).texto, /\.req recibido/);
    assert.equal((await subir(`${base}/lic`, lic({ client: 'Otra Empresa' }))).estado, 303);
    const p = (await ver(`${base}/licencia`)).texto;
    assert.match(p, /difieren de los pedidos/);
    assert.match(p, /no coincide con la empresa/);
    assert.equal((await post(`${base}/enviar-licencia`)).estado, 303);
    await esperar(() => envio(numero, 'enviar-licencia')?.estado === 'enviado');
    assert.equal(n8n.recibidos.length, 1);

    assert.equal((await subir(`${base}/lic`, lic({ number: 'OG-2026-0002' }))).estado, 303);
    assert.equal(estadoLicencia(leer(datos, numero)), 'Licencia cargada', 'la nueva todavía no se envió');
    assert.equal((await post(`${base}/quitar-lic`)).estado, 303);
    const r = leer(datos, numero);
    assert.equal(r.tieneLic, false);
    assert.equal(r.emision.licencia, undefined);
    assert.equal((await subir(`${base}/req`, reqDePrueba({ id: 'REQ-11111111' }))).estado, 303);
    assert.equal((await subir(`${base}/lic`, lic())).estado, 422, 'ya no corresponde al .req nuevo');
    assert.equal(n8n.recibidos.length, 1, 'adjuntar a mano no avisa');
  }));

test('.lic rechazados: mensaje en la misma página y nada guardado', () =>
  con({}, async ({ datos, subir, nueva }) => {
    const numero = nueva({}, Buffer.from(reqDePrueba()));
    for (const [nombre, [archivo, codigo]] of Object.entries(malos())) {
      assert.equal(comprobarLicencia(archivo, Buffer.from(reqDePrueba()), { claves: CLAVES }).codigo, codigo, nombre);
      const r = await subir(`/solicitud/${numero}/lic`, archivo);
      assert.equal(r.estado, 422, nombre);
      assert.match(r.texto, /role="alert"/, nombre);
      assert.equal(leer(datos, numero).tieneLic, false, nombre);
    }
    const sin = nueva();
    assert.equal((await subir(`/solicitud/${sin}/lic`, lic())).estado, 409);
    const grande = await subir(`/solicitud/${numero}/lic`, Buffer.alloc(200 * 1024)).catch((e) => ({ estado: e.code === 'ECONNRESET' ? 413 : 0 }));
    assert.equal(grande.estado, 413);
    // Último día inclusive, en fecha local.
    const hoy = comprobarLicencia(lic({ expiresOn: '2026-03-10' }), Buffer.from(reqDePrueba()), { claves: CLAVES, ahora: new Date(2026, 2, 10, 23, 30) });
    assert.ok(hoy.datos);
    assert.equal(comprobarLicencia(lic({ expiresOn: '2026-03-10' }), Buffer.from(reqDePrueba()), { claves: CLAVES, ahora: new Date(2026, 2, 11, 0, 30) }).codigo, 'EXPIRED');
  }));

test('enlace vencido, inventado, de demo o eliminada: la misma página 404', () =>
  con({}, async ({ datos, nueva }) => {
    const enlace = (numero, ahora) => {
      const n = nuevoEnlace([], ahora);
      cambiarEmision(datos, numero, (e) => void (e.enlaces = n.enlaces));
      return `/licencia/archivo/${numero}/${n.token}`;
    };
    const buena = enlace(nueva());
    assert.equal((await pedir(WEB, buena)).estado, 200);
    const vencido = enlace(nueva(), Date.now() - 31 * 24 * 3600e3);
    const demo = enlace(nueva({ tipo: 'demo' }));
    const borrada = nueva();
    const deBorrada = enlace(borrada);
    eliminar(datos, borrada);
    const inventado = `${buena.slice(0, -43)}${'A'.repeat(43)}`;
    const paginas = [];
    for (const ruta of [vencido, demo, deBorrada, inventado, '/licencia/archivo/x', '/licencia/archivo/SOL-20260101-00000000/../..']) {
      const r = await pedir(WEB, ruta);
      assert.equal(r.estado, 404, ruta);
      assert.match(r.texto, /El enlace no es válido o venció/);
      paginas.push(r.texto);
      assert.equal((await adjuntar(ruta, reqDePrueba()).catch(() => ({ estado: 404 }))).estado, 404, ruta);
    }
    assert.equal(new Set(paginas).size, 1);
    assert.equal(listar(datos).some((r) => r.tieneReq), false);
    // Se guardan como máximo 5 huellas.
    let lista = [];
    for (let i = 0; i < 8; i++) lista = nuevoEnlace(lista).enlaces;
    assert.equal(lista.length, 5);
  }));

test('intentos por IP compartidos con el formulario', () =>
  con({ extra: { limites: { intentos: 2, porIp: 9, total: 9 } } }, async ({ datos, nueva }) => {
    const numero = nueva();
    const n = nuevoEnlace([]);
    cambiarEmision(datos, numero, (e) => void (e.enlaces = n.enlaces));
    const f = formulario(VALIDO);
    assert.equal((await pedir(WEB, '/licencia', { method: 'POST', body: f.body, headers: f.headers })).estado, 303);
    const ruta = `/licencia/archivo/${numero}/${n.token}`;
    assert.equal((await adjuntar(ruta, 'x')).estado, 422);
    assert.equal((await adjuntar(ruta, reqDePrueba())).estado, 429);
  }));

test('archivos aceptados por el enlace: máximo por IP, para no llenar de avisos', () =>
  con({ extra: { limites: { intentos: 99, porIp: 2, total: 9 } } }, async ({ datos, nueva }) => {
    const numero = nueva();
    const n = nuevoEnlace([]);
    cambiarEmision(datos, numero, (e) => void (e.enlaces = n.enlaces));
    const ruta = `/licencia/archivo/${numero}/${n.token}`;
    for (const estado of [303, 303, 429]) assert.equal((await adjuntar(ruta, reqDePrueba())).estado, estado);
  }));

test('doble POST no duplica; 12 fallos dejan «fallido» y se puede reintentar', () =>
  con({}, async ({ avisos, ver, post, nueva, envio, datos }) => {
    const numero = nueva();
    const base = `/solicitud/${numero}`;
    let soltar;
    n8n.responder = (c, res) => (soltar = () => res.writeHead(500).end());
    await Promise.all([post(`${base}/pedir-req`), post(`${base}/pedir-req`)]);
    await post(`${base}/pedir-req`);
    await esperar(() => soltar);
    assert.equal(n8n.recibidos.length, 1);
    n8n.responder = (c, res) => res.writeHead(500).end();
    soltar();
    await esperar(() => envio(numero, 'pedir-req').intentos === 1);
    for (let i = 0; i < 14; i++) await avisos.revisar();
    assert.equal(envio(numero, 'pedir-req').estado, 'fallido');
    assert.equal(envio(numero, 'pedir-req').intentos, 12);
    assert.equal(n8n.recibidos.length, 12);
    assert.equal(leer(datos, numero).emision.enlaces.length, 5);
    const p = (await ver(`${base}/licencia`)).texto;
    assert.match(p, /No se pudo enviar \(12 intentos/);
    assert.match(p, />Reintentar</);
    n8n.responder = bien;
    await post(`${base}/pedir-req`);
    await esperar(() => envio(numero, 'pedir-req').estado === 'enviado');
    // Cada intento lleva un enlace distinto y los últimos siguen sirviendo.
    const enlaces = n8n.recibidos.map((r) => enlaceDe(r.cuerpo));
    assert.equal(new Set(enlaces).size, 13);
    for (const e of enlaces.slice(-5)) assert.equal((await pedir(WEB, e)).estado, 200);
    assert.equal((await pedir(WEB, enlaces[0])).estado, 404);
  }));

test('envío pendiente: no se quita ni reemplaza el .lic; si desaparece, la cola sigue y nada se recrea', () =>
  con({}, async ({ datos, avisos, post, subir, nueva, envio }) => {
    const numero = nueva({}, Buffer.from(reqDePrueba()));
    const base = `/solicitud/${numero}`;
    await subir(`${base}/lic`, lic());
    let soltar;
    n8n.responder = (c, res) => (soltar = () => bien(c, res));
    await post(`${base}/enviar-licencia`);
    await esperar(() => soltar);
    assert.equal((await post(`${base}/quitar-lic`)).estado, 409);
    assert.equal((await subir(`${base}/lic`, lic())).estado, 409);
    // Se anula por fuera mientras se envía.
    cambiarEmision(datos, numero, (e) => void delete e.envios['enviar-licencia']);
    soltar();
    await avisos.revisar();
    await esperar(() => n8n.recibidos.length === 1);
    assert.equal(envio(numero, 'enviar-licencia'), undefined);
    assert.equal(leer(datos, numero).atendida, false);
    // Eliminada durante el envío.
    n8n.responder = (c, res) => (eliminar(datos, c.numero), bien(c, res));
    await post(`${base}/enviar-licencia`);
    await esperar(() => !leer(datos, numero));
    const otra = nueva();
    n8n.responder = bien;
    await post(`/solicitud/${otra}/pedir-req`);
    await esperar(() => envio(otra, 'pedir-req')?.estado === 'enviado');
    assert.equal(listar(datos).length, 1);
  }));

test('sin CORREO_URL: no hay botón de envío y se marca a mano', () =>
  con({ correo: false }, async ({ datos, ver, post, subir, nueva }) => {
    const numero = nueva();
    const base = `/solicitud/${numero}`;
    assert.doesNotMatch((await ver(`${base}/licencia`)).texto, /action="[^"]+pedir-req"/);
    await post(`${base}/pedir-req`);
    assert.equal(leer(datos, numero).emision, undefined);
    assert.equal((await subir(`${base}/req`, reqDePrueba())).estado, 303);
    assert.equal((await subir(`${base}/lic`, lic())).estado, 303);
    const p = (await ver(`${base}/licencia`)).texto;
    assert.doesNotMatch(p, /action="[^"]+enviar-licencia"/);
    assert.match(p, /Descargar \.lic/);
    assert.match(p, /Marcar como enviada/);
    assert.equal((await post(`${base}/marcar-enviada`)).estado, 303);
    assert.equal(estadoLicencia(leer(datos, numero)), 'Licencia enviada');
    assert.equal(leer(datos, numero).atendida, true);
    assert.equal(n8n.recibidos.length, 0);
  }));

test('csrf, origen ajeno y sin sesión en POST y multipart', () =>
  con({}, async ({ datos, post, subir, nueva, token }) => {
    const numero = nueva({}, Buffer.from(reqDePrueba()));
    const base = `/solicitud/${numero}`;
    const antes = enDisco(datos);
    for (const tipo of ['lic', 'req']) {
      assert.equal((await subir(`${base}/${tipo}`, lic(), { campos: {} })).estado, 403, 'sin csrf');
      assert.equal((await subir(`${base}/${tipo}`, lic(), { campos: { csrf: 'malo' } })).estado, 403);
      assert.equal((await subir(`${base}/${tipo}`, lic(), { headers: { origin: 'http://otro.invalid' } })).estado, 403);
      assert.equal((await subir(`${base}/${tipo}`, lic(), { headers: { 'sec-fetch-site': 'cross-site' } })).estado, 403);
      assert.equal((await subir(`${base}/${tipo}`, lic(), { headers: { cookie: '' } })).estado, 303, 'sin sesión');
    }
    for (const accion of ['pedir-req', 'enviar-licencia', 'quitar-lic', 'marcar-enviada']) {
      assert.equal((await post(`${base}/${accion}`, { csrf: 'malo' })).estado, 403, accion);
      assert.equal((await post(`${base}/${accion}`, {}, { origin: 'http://otro.invalid' })).estado, 403, accion);
    }
    assert.ok(token);
    assert.equal(enDisco(datos), antes);
    assert.equal(n8n.recibidos.length, 0);
  }));

test('textos maliciosos, solicitudes antiguas y demos', () =>
  con({}, async ({ datos, ver, post, nueva, envio }) => {
    const nombre = '<script>alert(1)</script>\r\nBcc: x@ejemplo.invalid';
    const numero = nueva({ nombre, empresa: '"><img src=x>\nAsunto' });
    const p = (await ver(`/solicitud/${numero}/licencia`)).texto;
    assert.doesNotMatch(p, /<script|<img src=x/);
    assert.match(p, /&lt;script&gt;/);
    await post(`/solicitud/${numero}/pedir-req`);
    await esperar(() => envio(numero, 'pedir-req')?.estado === 'enviado');
    const c = n8n.recibidos[0].cuerpo;
    assert.doesNotMatch(c.asunto, /[\r\n]|script/);
    assert.ok(c.texto.includes('Hola, <script>alert(1)</script> Bcc: x@ejemplo.invalid:\n'), 'en una sola línea y como texto');

    // Antigua: sin tipo ni emision.
    const vieja = guardar(datos, { ...VALIDO, modulos: [], consentimiento: true, equipo: null }, null, TOPES);
    assert.match((await ver(`/solicitud/${vieja}/licencia`)).texto, /Falta el archivo \.req/);
    const demo = nueva({ tipo: 'demo' });
    assert.doesNotMatch((await ver(`/solicitud/${demo}`)).texto, /<h2>Licencia|Generar licencia/);
    assert.equal((await ver(`/solicitud/${demo}/licencia`)).estado, 404);
    assert.equal((await post(`/solicitud/${demo}/pedir-req`)).estado, 404);
    assert.equal(leer(datos, demo).emision, undefined);
  }));

test('el formulario público nunca llama a CORREO_URL', () =>
  con({}, async ({ datos, avisos }) => {
    const f = formulario({ ...VALIDO, tipo: 'pedir-req', para: 'x@ejemplo.invalid' }, reqDePrueba());
    assert.equal((await pedir(WEB, '/licencia', { method: 'POST', body: f.body, headers: f.headers })).estado, 303);
    const g = formulario(VALIDO);
    assert.equal((await pedir(WEB, '/demo', { method: 'POST', body: g.body, headers: g.headers })).estado, 303);
    await esperar(() => listar(datos).every((r) => r.aviso?.estado === 'enviado'));
    await avisos.revisar();
    assert.deepEqual([...new Set(n8n.recibidos.map((r) => r.ruta))], ['/webhook/omniguard-solicitud']);
  }));

test('sin SITIO_URL el correo pide responder con el archivo, sin enlace', () =>
  con({ sitioUrl: '' }, async ({ datos, post, nueva, envio }) => {
    const numero = nueva();
    await post(`/solicitud/${numero}/pedir-req`);
    await esperar(() => envio(numero, 'pedir-req')?.estado === 'enviado');
    assert.doesNotMatch(n8n.recibidos[0].cuerpo.texto, /licencia\/archivo|enlace/);
    assert.match(n8n.recibidos[0].cuerpo.texto, /responda este correo/);
    assert.equal(leer(datos, numero).emision.enlaces, undefined);
  }));

test('CORREO_URL: misma validación que AVISO_URL y la misma clave', () => {
  const dir = temporal();
  const archivo = path.join(dir, 'aviso-clave');
  fs.writeFileSync(archivo, CLAVE);
  try {
    assert.deepEqual(leerCorreo({ CORREO_URL: URL_CORREO, AVISO_CLAVE_ARCHIVO: archivo }), { url: URL_CORREO, clave: CLAVE });
    assert.deepEqual(leerCorreo({}), { url: '', clave: '' });
    const mala = leerCorreo({ CORREO_URL: 'http://ejemplo.invalid:5678/x', AVISO_CLAVE_ARCHIVO: archivo });
    assert.equal(mala.url, '');
    assert.match(mala.error, /CORREO_URL/);
  } finally {
    borrar(dir);
  }
});

const PRODUCTO = path.join(RAIZ, '..', 'server', 'src');

test('las claves públicas del sitio son copia de las del producto', (t) => {
  const original = path.join(PRODUCTO, 'license-keys.json');
  if (!fs.existsSync(original)) return t.skip('no está el código del producto');
  assert.equal(fs.readFileSync(path.join(RAIZ, 'servidor', 'claves-licencia.json'), 'utf8'), fs.readFileSync(original, 'utf8'));
});

test('la comprobación coincide con la del producto', async (t) => {
  const original = path.join(PRODUCTO, 'licenseFile.js');
  if (!fs.existsSync(original)) return t.skip('no está el código del producto');
  const producto = await import(pathToFileURL(original));
  producto.setLicenseKeysForTests(CLAVES);
  t.after(() => producto.setLicenseKeysForTests(null));
  const req = Buffer.from(reqDePrueba());
  const casos = { bueno: [lic()], 'sin placa': [lic({ fingerprint: { ...HUELLA, boardSerial: null } })], 'fecha mala': [lic({ expiresOn: '2026-02-30' })], ...malos() };
  for (const [nombre, [archivo]] of Object.entries(casos)) {
    const suyo = producto.parseLicense(archivo);
    const nuestro = comprobarLicencia(archivo, req, { claves: CLAVES });
    if (!suyo.ok) assert.equal(nuestro.codigo, suyo.code, nombre);
    else if (nuestro.codigo === 'OTHER_REQUEST') assert.notEqual(suyo.data.requestId, 'REQ-0A1B2C3D', nombre);
    else if (!producto.sameMachine(suyo.data.fingerprint, HUELLA)) assert.equal(nuestro.codigo, 'OTHER_MACHINE', nombre);
    else if (nuestro.codigo !== 'EXPIRED') assert.equal(nuestro.datos?.number, suyo.data.number, nombre);
  }
});
