// 1.25.4: dirección MAC de las cámaras (ARP y ONVIF) y corrección del códec informado por la cámara.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-caminfo-'));
process.env.DB_FILE = path.join(WORK, 'test.db');
process.env.SESSION_SECRET = 'test-secret-caminfo';
process.env.MEDIAMTX_API = 'http://127.0.0.1:1';

const { db, migrate, now } = await import('../src/db.js');
migrate();
const { normMac, macFromArp, macFromInterfaces, learnMac, createMacFiller } = await import('../src/services/cameraMac.js');
const { createCameraHealth } = await import('../src/services/cameraHealth.js');
const { videoCodecOf } = await import('../src/services/mediamtx.js');
const { unsupportedMessage, noWebrtcCodec } = await import('../../shared/components/whep.js');

after(() => {
  db.close();
  fs.rmSync(WORK, { recursive: true, force: true });
});

const MAC = '00:07:5F:AA:BB:01';
const main = 'rtsp://10.9.2.56/main';
const sub = 'rtsp://10.9.2.56/sub';
function addCamera(name, { host = '10.9.2.56', protocol = 'onvif', status = 'online' } = {}) {
  const profiles = JSON.stringify([
    { token: '0', name: 'Main', encoding: 'H264', width: 1920, height: 1080, uri: main },
    { token: '1', name: 'Sub', encoding: 'H264', width: 640, height: 360, uri: sub },
  ]);
  return Number(
    db
      .prepare(
        `INSERT INTO cameras(name, protocol, host, port, profiles, live_profile_token, record_profile_token, live_uri, record_uri, record_mode, status, created_at)
         VALUES (?,?,?,80,?,'1','0',?,?,'continuous',?,?)`
      )
      .run(name, protocol, host, profiles, sub, main, status, now()).lastInsertRowid
  );
}
const macDe = (id) => db.prepare('SELECT mac FROM cameras WHERE id = ?').get(id).mac;

test('MAC: formatos válidos y descarte de ceros, difusión e incompletas', () => {
  assert.equal(normMac('00-07-5f-aa-bb-01'), MAC);
  assert.equal(normMac('00075faabb01'), MAC);
  for (const v of [null, '', '00:00:00:00:00:00', 'ff-ff-ff-ff-ff-ff', '01-00-5e-00-00-16', '00:07:5f', 'incomplete']) assert.equal(normMac(v), null, String(v));
});

test('MAC: tabla ARP de Windows y de Linux, sin confundir direcciones parecidas', () => {
  const win = '\r\nInterfaz: 10.9.2.112 --- 0x5\r\n  Dirección de Internet          Dirección física      Tipo\r\n  10.9.2.5              00-07-5f-aa-bb-99     dinámico\r\n  10.9.2.56             00-07-5f-aa-bb-01     dinámico\r\n';
  assert.equal(macFromArp(win, '10.9.2.56'), MAC);
  assert.equal(macFromArp(win, '10.9.2.6'), null);
  assert.equal(macFromArp(win, '10.9.2.112'), null);
  const lin = 'IP address       HW type     Flags       HW address            Mask     Device\n10.9.2.56        0x1         0x2         00:07:5f:aa:bb:01     *        eth0\n10.9.2.57        0x1         0x0         00:00:00:00:00:00     *        eth0\n';
  assert.equal(macFromArp(lin, '10.9.2.56'), MAC);
  assert.equal(macFromArp(lin, '10.9.2.57'), null);
});

test('MAC por ONVIF: la interfaz con esa IP; si no se sabe cuál es, no se adivina', () => {
  const eth = { info: { hwAddress: '00:07:5f:aa:bb:01' }, IPv4: { config: { manual: [{ address: '10.9.2.56' }] } } };
  const wifi = { info: { hwAddress: '00:07:5f:aa:bb:02' }, IPv4: { config: { manual: [{ address: '10.9.9.9' }] } } };
  assert.equal(macFromInterfaces([wifi, eth], '10.9.2.56'), MAC);
  assert.equal(macFromInterfaces([eth], '10.0.0.1'), MAC);
  assert.equal(macFromInterfaces([wifi, eth], '10.0.0.1'), null);
  assert.equal(macFromInterfaces(undefined, '10.0.0.1'), null);
});

test('learnMac: ARP primero, ONVIF solo si falta; un fallo no borra lo guardado', async () => {
  const id = addCamera('LA SERENA');
  let onvif = 0;
  const viaOnvif = async () => (onvif++, '00:07:5F:AA:BB:02');
  assert.equal(await learnMac(id, { arp: async () => MAC, viaOnvif }), MAC);
  assert.equal(onvif, 0);
  assert.equal(macDe(id), MAC);
  assert.equal(await learnMac(id, { arp: async () => null, viaOnvif: async () => { throw new Error('x'); } }), null);
  assert.equal(macDe(id), MAC);
  await learnMac(id, { onvif: false, arp: async () => null, viaOnvif });
  assert.equal(onvif, 0);
  await learnMac(id, { arp: async () => { throw new Error('arp'); }, viaOnvif });
  assert.equal(macDe(id), '00:07:5F:AA:BB:02');
  const local = addCamera('Simulada', { host: '127.0.0.1' });
  assert.equal(await learnMac(local, { arp: async () => MAC, viaOnvif }), null);
  db.prepare('DELETE FROM cameras').run();
});

test('completado periódico: solo cámaras en línea sin MAC, sin insistir', async () => {
  const a = addCamera('A');
  addCamera('Caída', { status: 'error' });
  let t = 1000;
  const seen = [];
  const fill = createMacFiller({ learn: async (id) => void seen.push(id), clock: () => t });
  await fill();
  await fill();
  assert.deepEqual(seen, [a]);
  t += 7 * 3600_000;
  await fill();
  assert.deepEqual(seen, [a, a]);
  db.prepare('DELETE FROM cameras').run();
});

test('códec: se corrige con el que entrega de verdad la cámara (Bosch informa H264 y envía H.265)', async () => {
  assert.equal(videoCodecOf({ tracks: ['H265'], tracks2: [{ codec: 'H265', codecProps: {} }] }), 'H265');
  assert.equal(videoCodecOf({ tracks: ['MPEG-4 Audio', 'M-JPEG'] }), 'JPEG');
  assert.equal(videoCodecOf({ tracks: null }), null);
  const id = addCamera('LA SERENA');
  const enc = () => JSON.parse(db.prepare('SELECT profiles FROM cameras WHERE id = ?').get(id).profiles).map((p) => p.encoding);
  const live = (codecs) => new Map(Object.entries(codecs).map(([p, codec], i) => [p, { ready: true, bytesReceived: Date.now() + i + Math.random(), readers: 0, codec }]));
  let map = live({ [`cam${id}`]: 'H265', [`cam${id}s`]: null });
  const health = createCameraHealth({ runtime: async () => map });
  await health.tick();
  assert.deepEqual(enc(), ['H265', 'H264']); // sin dato del secundario no se toca
  map = live({ [`cam${id}`]: 'H264', [`cam${id}s`]: 'H265' });
  await health.tick();
  assert.deepEqual(enc(), ['H264', 'H265']);
});

test('aviso de códec: nombra el formato y dice qué hacer', () => {
  assert.match(unsupportedMessage('H265'), /H\.265.*Configúrela en H\.264/);
  assert.match(unsupportedMessage('JPEG'), /MJPEG/);
  assert.match(unsupportedMessage('H264'), /suele ser H\.265/);
});

test('el 400 de MediaMTX por un códec sin WebRTC (MJPEG) se trata como formato no soportado, no como falla pasajera', () => {
  const body = JSON.stringify({ status: 'error', error: "the stream doesn't contain any supported codec, which are currently AV1, VP9, VP8, H265, H264, Opus, G722, G711, LPCM" });
  assert.equal(noWebrtcCodec(400, body), true);
  assert.equal(noWebrtcCodec(400, JSON.stringify({ status: 'error', error: "path 'cam1' is not configured" })), false);
  assert.equal(noWebrtcCodec(502, body), false);
  assert.equal(noWebrtcCodec(400, undefined), false);
});
