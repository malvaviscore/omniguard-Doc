// Tokens de perfil ONVIF numÃ©ricos (la librerÃ­a onvif convierte "0","1","2" en nÃºmeros): deben tratarse siempre como texto.
// Cubre chooseTokens, ptzInfoOf, streamsOf, loadRow y el PTZ tolerante (solo componentes en uso, sin Timeout, stop sin args).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-tokens-'));
process.env.DB_FILE = path.join(WORK, 'test.db');
process.env.SESSION_SECRET = 'test-secret-tokens';

const { chooseTokens, columnsFromDetection } = await import('../src/services/cameraApply.js');
const { ptzInfoOf } = await import('../src/services/video.js');
const { streamsOf } = await import('../src/services/mediamtx.js');
const { buildVelocity, _internals } = await import('../src/services/ptz.js');
const { db, migrate } = await import('../src/db.js');
migrate();

const result = () => ({
  method: 'onvif',
  onvifPort: 80,
  streams: [
    { token: 0, name: 'OnvdV1VidE1S1', url: 'rtsp://h/rtsp_tunnel?p=0', width: 1920, height: 1080, role: 'main' },
    { token: 1, name: 'OnvdV1VidE1S2', url: 'rtsp://h/rtsp_tunnel?p=1', width: 640, height: 360, role: 'sub' },
    { token: 2, name: 'OnvdV1VidE1S3', url: 'rtsp://h/rtsp_tunnel?p=2', width: 320, height: 180, role: null },
  ],
  ptz: { supported: true, profileToken: 0, xaddr: 'http://h/onvif/ptz' },
});

test('chooseTokens: tokens numÃ©ricos (0) se eligen y se conservan como texto', () => {
  assert.deepEqual(chooseTokens(result()), { live: '1', rec: '0' });
  assert.deepEqual(chooseTokens(result(), { liveToken: 0, recordToken: '2' }), { live: '0', rec: '2' });
  assert.deepEqual(chooseTokens(result(), { cur: { live: '2', record: '0' } }), { live: '2', rec: '0' });
  assert.deepEqual(chooseTokens(result(), { liveToken: 'inexistente' }), { live: '1', rec: '0' });
});

test('columnsFromDetection: tokens y URIs con perfil 0', () => {
  const c = columnsFromDetection(result(), { liveToken: '0', recordToken: 0 });
  assert.equal(c.live_profile_token, '0');
  assert.equal(c.record_profile_token, '0');
  assert.equal(c.live_uri, 'rtsp://h/rtsp_tunnel?p=0');
  assert.equal(c.ptz_profile_token, '0');
  assert.ok(JSON.parse(c.profiles).every((p) => typeof p.token === 'string'));
});

test('ptzInfoOf: profileToken siempre texto', () => {
  const cam = { uri: { ptz: { href: 'http://h/onvif/ptz' } }, profiles: [{ token: 0, PTZConfiguration: {} }, { token: 1 }] };
  assert.equal(ptzInfoOf(cam).profileToken, '0');
});

test('streamsOf: perfiles guardados con token numÃ©rico y columnas de texto', () => {
  const s = streamsOf({
    profiles: JSON.stringify([{ token: 0, width: 1920, height: 1080, encoding: 'H264' }, { token: 1, width: 640, height: 360, encoding: 'H264' }]),
    live_profile_token: '1',
    record_profile_token: '0',
    live_uri: 'rtsp://h/1',
    record_uri: 'rtsp://h/0',
  });
  assert.equal(s.main.width, 1920);
  assert.equal(s.sub.width, 640);
});

test('buildVelocity: solo los componentes en uso', () => {
  const ranges = { x: { min: -1, max: 1 }, y: { min: -1, max: 1 }, zoom: { min: -1, max: 1 } };
  assert.deepEqual(buildVelocity({ x: 0, y: 0, zoom: 0.5 }, ranges), { zoom: { x: 0.5 } });
  assert.deepEqual(buildVelocity({ x: 0.5, y: 0, zoom: 0 }, ranges), { panTilt: { x: 0.5, y: 0 } });
  assert.deepEqual(buildVelocity({ x: 0.5, y: -1, zoom: 1 }, ranges), { panTilt: { x: 0.5, y: -1 }, zoom: { x: 1 } });
});

test('loadRow: ptz_profile_token "0" no se pierde', () => {
  db.prepare(`INSERT INTO cameras(name, protocol, host, port, status, created_at, ptz_supported, ptz_profile_token) VALUES ('c','onvif','h',80,'unknown',?,1,?)`).run(
    new Date().toISOString(),
    0
  );
  const id = Number(db.prepare('SELECT id FROM cameras ORDER BY id DESC LIMIT 1').get().id);
  assert.equal(_internals.loadRow(id).ptz_profile_token, '0');
});

test('PTZ: ContinuousMove sin Timeout si la cÃ¡mara lo rechaza; token "0" y solo zoom', async () => {
  const calls = [];
  const cam = {
    ptz: {
      async continuousMove(o) {
        calls.push(o);
        if (o.timeout) throw new Error('ONVIF SOAP Fault: Invalid Timeout');
      },
    },
  };
  const c = { id: 99, cam, profileToken: '0', noTimeout: false, altTried: false, ptzProfiles: ['0'] };
  await _internals.sendMove(c, buildVelocity({ x: 0, y: 0, zoom: 1 }, { x: {}, y: {}, zoom: { min: -1, max: 1 } }));
  assert.equal(c.noTimeout, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].profileToken, '0');
  assert.equal('timeout' in calls[1], false);
  assert.equal('panTilt' in calls[1].velocity, false);
  await _internals.sendMove(c, { panTilt: { x: 1, y: 0 } });
  assert.equal(calls.length, 3); // ya no vuelve a mandar Timeout
  assert.equal('zoom' in calls[2].velocity, false);
});

test('PTZ: si un perfil falla prueba el siguiente con PTZ', async () => {
  const cam = {
    ptz: {
      async continuousMove(o) {
        if (o.profileToken !== '1') throw new Error('ONVIF SOAP Fault: no PTZ');
      },
    },
  };
  const c = { id: 98, cam, profileToken: '0', noTimeout: true, altTried: false, ptzProfiles: ['0', '1'] };
  await _internals.sendMove(c, { zoom: { x: 1 } });
  assert.equal(c.profileToken, '1');
});

test('PTZ: Stop reintenta sin PanTilt/Zoom explÃ­citos', async () => {
  const reqs = [];
  const cam = {
    ptz: {
      async stop() {
        throw new Error('ONVIF SOAP Fault');
      },
      async request(r) {
        reqs.push(r);
      },
    },
  };
  await _internals.sendStop({ cam, profileToken: '0' });
  assert.deepEqual(reqs, [{ Stop: { ProfileToken: '0' } }]);
});
