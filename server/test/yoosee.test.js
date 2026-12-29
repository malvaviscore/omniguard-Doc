// Cámaras Yoosee (1.23.1) contra la cámara simulada de yoosee-sim.mjs: detección, clave mala, IP anunciada distinta,
// transporte TCP/UDP, "Posible Yoosee" y el cliente ONVIF mínimo. Solo 127.0.0.1.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';
import { yooseeSim } from './yoosee-sim.mjs';
import { detect, onvifAnswers, withBrandHints, DetectError } from '../src/services/cameraDetect.js';
import { probeTransport } from '../src/services/rtsp.js';
import { OnvifLite, parseXml, escapeXml } from '../src/services/onvifLite.js';

const PW = `Yo${crypto.randomBytes(8).toString('hex')}`;
const sims = [];
const sim = async (opts) => {
  const s = await yooseeSim({ password: PW, ...opts });
  sims.push(s);
  return s;
};
after(() => sims.forEach((s) => s.close()));

const closedPort = () =>
  new Promise((res) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });

test('onvifAnswers: reconoce la cámara aunque corte GetSystemDateAndTime; un puerto cerrado no repite la espera', async () => {
  const cam = await sim();
  assert.equal(await onvifAnswers('127.0.0.1', cam.port), true);
  assert.deepEqual(cam.ops.map((o) => o.op), ['GetSystemDateAndTime', 'GetDeviceInformation']);
  const cap = await sim({ cut: ['GetSystemDateAndTime', 'GetDeviceInformation'] });
  assert.equal(await onvifAnswers('127.0.0.1', cap.port), true);
  const auth = await sim({ onvifAuth: true });
  assert.equal(await onvifAnswers('127.0.0.1', auth.port), true); // Fault de autorización
  assert.equal(await onvifAnswers('127.0.0.1', await closedPort()), false);
});

test('detección Yoosee: ONVIF mínimo, usuario admin por omisión, host del usuario, TCP y sin posiciones PTZ', async () => {
  const cam = await sim();
  const t0 = Date.now();
  const r = await detect({ host: '127.0.0.1', password: PW, onvifPort: cam.port, brand: 'yoosee' });
  assert.ok(Date.now() - t0 < 10_000);
  assert.equal(r.method, 'onvif');
  assert.equal(r.brand, 'yoosee');
  assert.equal(r.username, 'admin');
  assert.equal(r.rtspTransport, 'tcp');
  assert.deepEqual(r.streams.map((s) => [s.token, s.role, s.width, s.url]), [
    ['IPCProfilesToken0', 'main', 2304, `rtsp://127.0.0.1:${cam.rtspPort}/onvif1`],
    ['IPCProfilesToken1', 'sub', 640, `rtsp://127.0.0.1:${cam.rtspPort}/onvif2`],
  ]);
  assert.equal(r.ptz.supported, true);
  assert.equal(r.ptz.presets, false);
  assert.equal(r.device.manufacturer, 'Technology');
  assert.ok(!cam.methods.includes('ANNOUNCE'));
  assert.ok(cam.methods.includes('TEARDOWN'), 'la prueba de transporte cierra la sesión');
  assert.ok(!JSON.stringify(r).includes(PW));
});

test('detección Yoosee: clave mala -> AUTH con la explicación; puerto de video cerrado -> mensaje específico', async () => {
  const cam = await sim();
  await assert.rejects(
    detect({ host: '127.0.0.1', username: 'admin', password: 'mala', onvifPort: cam.port, brand: 'yoosee' }),
    (e) => e instanceof DetectError && e.code === 'AUTH' && e.message === 'La cámara respondió, pero la contraseña no es correcta. En las cámaras Yoosee es la contraseña del dispositivo (conexión NVR), no la de la cuenta.'
  );
  const off = await sim();
  off.rtspPort = await closedPort();
  await assert.rejects(
    detect({ host: '127.0.0.1', password: PW, onvifPort: off.port, brand: 'yoosee' }),
    (e) => e.code === 'UNREACHABLE' && /Active ONVIF\/RTSP/.test(e.message)
  );
});

test('detección Yoosee: si la cámara demora o corta al rechazar la clave, el error es de contraseña y no de puerto cerrado', async () => {
  const wrong = (cam) => detect({ host: '127.0.0.1', username: 'admin', password: 'mala', onvifPort: cam.port, brand: 'yoosee' });
  const [slow, cut] = await Promise.all([sim({ rejectMs: 3500 }), sim({ rejectMs: null })]);
  await Promise.all([
    assert.rejects(wrong(slow), (e) => e.code === 'AUTH' && /no es correcta/.test(e.message)),
    assert.rejects(wrong(cut), (e) => e.code === 'AUTH' && /no confirmó la contraseña/.test(e.message)),
  ]);
});

for (const [mode, expected] of [['udp461', 'udp'], ['nonmatching', 'udp'], ['silent', 'udp'], ['none', null]]) {
  test(`transporte: modo ${mode} -> ${expected}`, async () => {
    const cam = await sim({ mode });
    const r = await detect({ host: '127.0.0.1', username: 'admin', password: PW, onvifPort: cam.port });
    assert.equal(r.rtspTransport, expected);
    assert.equal(r.brand, 'yoosee'); // por los perfiles IPCProfilesToken
    assert.equal(r.warnings.some((w) => /se usará TCP/.test(w)), expected === null);
    assert.ok(cam.transports.some((t) => /client_port=/.test(t)), 'debe haber probado UDP');
  });
}

test('transporte: clave mala o puerto cerrado -> null', async () => {
  const cam = await sim();
  assert.equal(await probeTransport(`rtsp://127.0.0.1:${cam.rtspPort}/onvif1`, { username: 'admin', password: 'mala' }), null);
  assert.equal(await probeTransport(`rtsp://127.0.0.1:${await closedPort()}/onvif1`), null);
});

test('cliente mínimo: WS-Security solo si la cámara lo pide; clave mala -> Not Authorized', async () => {
  const cam = await sim({ onvifAuth: true });
  const lite = new OnvifLite({ host: '127.0.0.1', port: cam.port, username: 'admin', password: PW });
  assert.equal((await lite.getProfiles()).length, 2);
  assert.ok(!cam.ops[0].xml.includes('UsernameToken'));
  assert.ok(cam.ops[1].xml.includes('PasswordDigest'));
  assert.ok(!cam.ops[1].xml.includes(PW));
  assert.ok(cam.ops.every((o) => o.path === '/onvif/media_service'), 'ignora las direcciones que anuncia la cámara');
  await assert.rejects(new OnvifLite({ host: '127.0.0.1', port: cam.port, username: 'admin', password: 'x' }).getProfiles(), /Not Authorized/);
});

test('XML: tolera prefijos, rechaza DOCTYPE y escapa lo que entra', () => {
  const x = parseXml('<a:Env><b:Body><c:Uri k="1&amp;2">rtsp://h/?a=1&amp;b=2</c:Uri></b:Body></a:Env>');
  assert.equal(x.children[0].children[0].children[0].text, 'rtsp://h/?a=1&b=2');
  assert.equal(x.children[0].children[0].children[0].attrs.k, '1&2');
  assert.throws(() => parseXml('<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><x>&a;</x>'));
  assert.equal(escapeXml('<a b="c">&\u0001'), '&lt;a b=&quot;c&quot;&gt;&amp;');
});

test('"Buscar": marca Posible Yoosee por los perfiles; cualquier fallo da null', async () => {
  const cam = await sim();
  const locked = await sim({ onvifAuth: true });
  const list = [
    { host: '127.0.0.1', port: cam.port },
    { host: '127.0.0.1', port: locked.port },
    { host: '127.0.0.1', port: await closedPort() },
  ];
  const out = await withBrandHints(list, { ports: list.map((d) => d.port) });
  assert.deepEqual(out.map((d) => d.brandHint), ['yoosee', null, null]);
  // Por omisión solo se consulta el puerto 5000.
  assert.deepEqual((await withBrandHints(list.slice(0, 1))).map((d) => d.brandHint), [null]);
});
