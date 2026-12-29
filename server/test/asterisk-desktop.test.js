// Escritorio: cambio de la contraseña ARI (ari.conf, validaciones, restauración). Todo simulado: nunca se ejecuta WSL ni PowerShell.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { CLAVE_RE, generarClave } from '../../shared/components/telephony/ariClave.mjs';
import { MSG_BAD_PASSWORD } from '../src/services/telephony/ariClient.js';

const require = createRequire(import.meta.url);
const { cambiarClaveAriConf, esServidorLocal, elegirIpLan, crearAsterisk, registerAsteriskIpc } = require('../../desktop/main/asterisk.cjs');

const CLAVE = 'Nueva-clave_123!';
const CONF = [
  '; comentario con password=no-tocar',
  '[general]',
  'enabled=yes',
  '',
  ';-- bloque',
  '[omniguard]',
  'password=comentada',
  '--;',
  '[omniguard]',
  'type=user',
  'password_format=plain',
  'password = vieja ; nota',
  '',
  '[otro]',
  'type=user',
  'password=ajena',
  '',
].join('\n');

test('ari.conf: cambia solo la clave de omniguard y conserva lo demás', () => {
  const out = cambiarClaveAriConf(CONF, CLAVE);
  assert.equal(out, CONF.replace('password = vieja ; nota', `password = ${CLAVE} ; nota`));
});

test('ari.conf: CRLF, clave cifrada, clave vacía y BOM', () => {
  const crlf = CONF.replace(/\n/g, '\r\n').replace('password_format=plain', 'password_format=crypt');
  const out = cambiarClaveAriConf(crlf, CLAVE);
  assert.ok(out.includes(`password_format=plain\r\npassword = ${CLAVE} ; nota\r\n`));
  assert.equal(out.split('\r\n').length, crlf.split('\r\n').length);
  assert.ok(!/(?<!\r)\n/.test(out));
  assert.equal(cambiarClaveAriConf('[omniguard]\ntype=user\npassword= ;x\n', CLAVE), `[omniguard]\ntype=user\npassword=${CLAVE} ;x\n`);
  assert.equal(cambiarClaveAriConf('\uFEFF[omniguard]\ntype=user\npassword=a\n', CLAVE), `\uFEFF[omniguard]\ntype=user\npassword=${CLAVE}\n`);
});

test('ari.conf: agrega la clave o la sección si faltan', () => {
  assert.equal(
    cambiarClaveAriConf('[omniguard]\ntype=user\n;-- fin\n--;\n[otro]\ntype=user\n', CLAVE),
    `[omniguard]\ntype=user\npassword=${CLAVE}\n;-- fin\n--;\n[otro]\ntype=user\n`
  );
  assert.equal(cambiarClaveAriConf('[omniguard]', CLAVE), `[omniguard]\ntype=user\npassword=${CLAVE}`);
  assert.equal(
    cambiarClaveAriConf('[general]\nenabled=yes', CLAVE),
    `[general]\nenabled=yes\n\n[omniguard]\ntype=user\nread_only=no\npassword_format=plain\npassword=${CLAVE}\n`
  );
});

test('claves inválidas', () => {
  for (const mala of ['corta', 'con espacio 1234', 'punto;coma-123', 'barra\\invertida', 'comillas"123456', "comilla'1234567", 'dolar$123456789', 'salto\nde-linea-1', 'x'.repeat(65)]) {
    assert.equal(CLAVE_RE.test(mala), false, mala);
    assert.throws(() => cambiarClaveAriConf(CONF, mala));
  }
  for (let i = 0; i < 50; i++) assert.match(generarClave(), CLAVE_RE);
});

const IFACES = {
  'VMware Network Adapter VMnet8': [{ family: 'IPv4', address: '192.168.80.1', mac: '00:50:56:c0:00:08', internal: false }],
  Ethernet: [{ family: 'IPv4', address: '192.168.1.11', mac: 'aa:bb:cc:dd:ee:ff', internal: false }],
};

test('servidor local e IP propuesta', () => {
  for (const u of ['http://localhost', 'http://127.0.0.1:3000', 'http://[::1]', 'https://192.168.1.11', 'http://mi-pc']) assert.equal(esServidorLocal(u, IFACES, 'MI-PC'), true, u);
  for (const u of ['http://192.168.1.50', 'http://otra-pc', '', 'file:///x']) assert.equal(esServidorLocal(u, IFACES, 'MI-PC'), false, u);
  assert.equal(elegirIpLan('192.168.80.1', IFACES), '192.168.1.11');
  assert.equal(elegirIpLan('192.168.1.11', IFACES), '192.168.1.11');
});

/** spawn simulado: responde según el script recibido por stdin. */
function simulado(opciones = {}) {
  const { escribir = 0, restaurar = 0, leer = 0, distros = 'Ubuntu\r\nOmniGuard-Asterisk\r\n', estadoHttp = 200, serverUrl = 'http://localhost', ...extra } = opciones;
  const llamadas = [];
  let activos = 0;
  let maximo = 0;
  const spawn = (exe, args, opts) => {
    const hijo = new EventEmitter();
    hijo.stdout = new EventEmitter();
    hijo.stderr = new EventEmitter();
    hijo.stdin = new EventEmitter();
    hijo.kill = () => {};
    const llamada = { exe, args, env: opts.env };
    llamadas.push(llamada);
    maximo = Math.max(maximo, ++activos);
    hijo.stdin.end = (script) => {
      llamada.script = script;
      let codigo = 0;
      let salida = '';
      if (args[0] === '-l') {
        llamada.tipo = 'listar';
        salida = Buffer.from(distros, 'utf16le');
      } else if (args.includes('-Command')) {
        llamada.tipo = 'elevar';
        codigo = extra.elevar ?? 0;
      } else if (script.includes('pidof')) {
        llamada.tipo = 'leer';
        codigo = leer;
        salida = Buffer.from(CONF, 'latin1').toString('base64');
      } else if (script.includes('cp -p')) {
        llamada.tipo = 'escribir';
        codigo = escribir;
      } else if (script.includes('cmp -s')) {
        llamada.tipo = 'restaurar';
        codigo = restaurar;
      } else llamada.tipo = 'confirmar';
      setImmediate(() => {
        activos--;
        hijo.stdout.emit('data', Buffer.from(salida));
        hijo.emit('close', codigo);
      });
    };
    return hijo;
  };
  const pedidos = [];
  const deps = {
    spawn,
    fetch: async (url, o) => {
      pedidos.push({ url, auth: o.headers.Authorization });
      return { status: estadoHttp };
    },
    readConfig: () => ({ serverUrl }),
    interfaces: () => IFACES,
    hostname: () => 'MI-PC',
    salida: async () => '192.168.1.11',
    platform: 'win32',
    systemRoot: 'C:\\Windows',
    esperar: async () => {},
    ...extra,
  };
  const tipos = () => llamadas.map((l) => l.tipo).filter((t) => t !== 'listar');
  return { deps, api: crearAsterisk(deps), llamadas, pedidos, tipos, maximo: () => maximo };
}

const contenidoEnviado = (script) => Buffer.from(/<<'OMNI_FIN'\n(.*)\nOMNI_FIN/.exec(script)[1], 'base64').toString('latin1');

test('estado: lista las distros (UTF-16) sin arrancarlas', async () => {
  const s = simulado();
  assert.deepEqual(await s.api.estado(), { soportado: true, local: true, existe: true, ip: '192.168.1.11', puedePreparar: false });
  assert.deepEqual(s.llamadas.map((l) => l.args), [['-l', '-q']]);
  assert.equal(s.llamadas[0].exe, 'C:\\Windows\\System32\\wsl.exe');
  assert.equal((await simulado({ distros: 'Ubuntu\r\n' }).api.estado()).existe, false);
});

test('cambiar, confirmar: la clave no aparece en argumentos, entorno ni mensajes', async () => {
  const s = simulado();
  assert.deepEqual(await s.api.cambiarClave({ clave: CLAVE }), { ok: true });
  assert.deepEqual(s.tipos(), ['leer', 'escribir']);
  const escrito = s.llamadas.find((l) => l.tipo === 'escribir');
  assert.ok(contenidoEnviado(escrito.script).includes(`password = ${CLAVE} ; nota`));
  assert.ok(escrito.script.includes("module reload res_ari.so"));
  for (const l of s.llamadas) assert.ok(!JSON.stringify([l.args, l.env]).includes(CLAVE));
  assert.ok(!escrito.script.includes(CLAVE)); // va en base64
  assert.equal(s.pedidos[0].url, 'http://127.0.0.1:8088/ari/asterisk/info');
  assert.deepEqual(await s.api.confirmar(), { ok: true });
  assert.match(s.llamadas.at(-1).script, /rm -f "\$b" "\$a"/);
  assert.equal((await s.api.deshacer()).ok, false); // tras confirmar no se puede volver atrás
});

test('deshacer restaura el archivo anterior una sola vez', async () => {
  const s = simulado();
  await s.api.cambiarClave({ clave: CLAVE });
  assert.deepEqual(await s.api.deshacer(), { ok: true });
  assert.equal(contenidoEnviado(s.llamadas.at(-1).script), CONF);
  assert.equal((await s.api.deshacer()).ok, false);
});

test('si falla la recarga, la escritura o la comprobación, se restaura', async () => {
  for (const opciones of [{ escribir: 22 }, { escribir: 1 }, { estadoHttp: 401 }]) {
    const s = simulado(opciones);
    const r = await s.api.cambiarClave({ clave: CLAVE });
    assert.equal(r.ok, false);
    assert.match(r.message, /Se restauró/);
    assert.ok(!r.message.includes(CLAVE));
    assert.deepEqual(s.tipos(), ['leer', 'escribir', 'restaurar']);
    assert.equal(contenidoEnviado(s.llamadas.at(-1).script), CONF);
  }
  const s = simulado({ estadoHttp: 401, restaurar: 1 });
  assert.match((await s.api.cambiarClave({ clave: CLAVE })).message, /omniguard-bak/);
});

test('Asterisk apagado, sin distro, clave mala y otro servidor: no se escribe nada', async () => {
  for (const [opciones, clave, patron] of [
    [{ leer: 21 }, CLAVE, /apagado/],
    [{ distros: 'Ubuntu' }, CLAVE, /distribución/],
    [{}, 'corta', /12 a 64/],
    [{ serverUrl: 'http://192.168.1.50' }, CLAVE, /servidor/],
  ]) {
    const s = simulado(opciones);
    const r = await s.api.cambiarClave({ clave });
    assert.equal(r.ok, false);
    assert.match(r.message, patron);
    assert.ok(!s.tipos().includes('escribir'));
  }
  const s = simulado({ serverUrl: 'http://192.168.1.50' });
  for (const r of [await s.api.deshacer(), await s.api.confirmar(), await s.api.preparar({ host: '192.168.1.11' })]) assert.equal(r.ok, false);
  assert.equal((await s.api.estado()).local, false);
  assert.equal(s.llamadas.length, 0);
});

test('las operaciones van de a una', async () => {
  const s = simulado();
  await Promise.all([s.api.cambiarClave({ clave: CLAVE }), s.api.cambiarClave({ clave: `${CLAVE}2` }), s.api.confirmar()]);
  assert.equal(s.maximo(), 1);
  assert.deepEqual(s.tipos(), ['leer', 'escribir', 'leer', 'escribir', 'confirmar']);
});

test('preparar: valida la IP, no corre sin empaquetar y distingue el permiso cancelado', async () => {
  const dev = simulado();
  assert.equal((await dev.api.preparar({ host: '192.168.1.11' })).ok, false);
  assert.equal(dev.llamadas.length, 0);
  const empaquetado = { isPackaged: true, resourcesPath: 'C:\\Program Files\\OmniGuard\\resources', existsSync: () => true };
  const s = simulado({ ...empaquetado, elevar: 1223 });
  for (const host of ['1.2.3.4; calc', 'mi-pc', '', undefined]) assert.equal((await s.api.preparar({ host })).ok, false);
  assert.equal(s.llamadas.length, 0);
  const r = await s.api.preparar({ host: '192.168.1.11' });
  assert.equal(r.codigo, 1223);
  assert.match(r.message, /Se canceló/);
  const l = s.llamadas[0];
  assert.match(l.args.at(-1), /-Verb RunAs -Wait -PassThru -WindowStyle Hidden/);
  assert.ok(!l.args.at(-1).includes('"'));
  assert.equal(l.env.OMNI_PS1, 'C:\\Program Files\\OmniGuard\\resources\\server\\omnicontrol-servidor.ps1');
  assert.equal(l.env.OMNI_HOST, '192.168.1.11');
});

test('los puentes rechazan llamadas de otro origen', async () => {
  const s = simulado();
  const handlers = new Map();
  registerAsteriskIpc({ handle: (n, f) => handlers.set(n, f) }, { appOrigin: 'app://omnicontrol', ...s.deps });
  assert.equal(handlers.size, 5);
  for (const f of handlers.values()) {
    await assert.rejects(f({ senderFrame: { url: 'https://malo.example/' } }, { clave: CLAVE }), /Origen no permitido/);
    await assert.rejects(f({}, {}), /Origen no permitido/);
  }
  assert.equal(s.llamadas.length, 0);
  assert.equal((await handlers.get('asterisk:estado')({ senderFrame: { url: 'app://omnicontrol/index.html' } })).existe, true);
});

test('Asterisk arrancando: espera una respuesta antes de escribir; si no llega, no cambia nada', async () => {
  let intentos = 0;
  const s = simulado({
    fetch: async () => {
      if (++intentos < 4) throw new Error('ECONNREFUSED');
      return { status: intentos === 4 ? 401 : 200 };
    },
  });
  assert.deepEqual(await s.api.cambiarClave({ clave: CLAVE }), { ok: true });
  assert.deepEqual(s.tipos(), ['leer', 'escribir']);

  let reloj = 0;
  const t = simulado({
    fetch: async () => {
      throw new Error('ECONNREFUSED');
    },
    ahora: () => reloj,
    esperar: async (ms) => {
      reloj += ms;
    },
  });
  const r = await t.api.cambiarClave({ clave: CLAVE });
  assert.equal(r.ok, false);
  assert.match(r.message, /todavía está arrancando.*no se cambió nada/);
  assert.equal(reloj, 180000);
  assert.deepEqual(t.tipos(), ['leer']);
});

test('el aviso de clave rechazada apunta al asistente y no al instalador', () => {
  assert.match(MSG_BAD_PASSWORD, /Conectar con Asterisk/);
  assert.doesNotMatch(MSG_BAD_PASSWORD, /instalador/);
});
