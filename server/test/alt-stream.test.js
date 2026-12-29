// 1.25.6: stream alternativo (otro perfil de la cámara en H.264) y elección de streams sin MJPEG/MPEG-4. RTSP y MediaMTX simulados.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-alt-'));
process.env.DB_FILE = path.join(WORK, 'test.db');
process.env.SESSION_SECRET = 'test-secret-alt';
process.env.MEDIAMTX_API = 'http://127.0.0.1:1';

const { db, migrate } = await import('../src/db.js');
migrate();
const { basePath } = await import('../src/services/mediamtx.js');
const { createAltStreams } = await import('../src/services/altStream.js');
const { classifyStreams } = await import('../src/services/cameraDetect.js');
const { chooseTokens } = await import('../src/services/cameraApply.js');

after(() => {
  db.close();
  fs.rmSync(WORK, { recursive: true, force: true });
});

const P = (token, encoding, width, height) => ({ token, name: `Perfil ${token}`, encoding, width, height, uri: `rtsp://10.0.0.5/${token}` });
/** Cámara con principal H.265 (p1), SD MJPEG (p2) y los perfiles que se indiquen. */
const cam = (extra, more = {}) => ({
  id: 7, host: '10.0.0.5', username: '', password: null, nvr_id: null, rtsp_transport: 'tcp',
  profiles: JSON.stringify([P('p1', 'H264', 1920, 1080), P('p2', 'JPEG', 640, 360), ...extra]),
  live_profile_token: 'p2', record_profile_token: 'p1', live_uri: 'rtsp://10.0.0.5/p2', record_uri: 'rtsp://10.0.0.5/p1',
  ...more,
});

function rig(real) {
  const r = { t: 1000, asked: [], paths: new Map(), writes: 0 };
  r.alt = createAltStreams({
    now: () => r.t,
    log: () => {},
    passwordFor: () => '',
    describe: async (uri) => {
      const k = uri.split('/').pop();
      r.asked.push(k);
      return real[k] ? { ok: true, video: { codec: real[k], width: null, height: null } } : { ok: false };
    },
    mtx: async (method, url, body) => {
      const [, op, name] = /^\/v3\/config\/paths\/(\w+)\/(.+)$/.exec(url);
      if (op !== 'add' && !r.paths.has(name)) throw Object.assign(new Error('HTTP 404'), { status: 404 });
      if (op === 'get') return r.paths.get(name);
      r.writes += 1;
      r.paths.set(name, body);
      return null;
    },
  });
  return r;
}

test('usa otro perfil en H.264, comprobado contra la cámara y con la resolución más cercana a la pedida', async () => {
  const r = rig({ p3: 'H265', p4: 'H264', p5: 'H264' });
  const row = cam([P('p3', 'H264', 1280, 720), P('p4', 'H264', 1280, 720), P('p5', 'H264', 704, 480)]);
  const sd = await r.alt.acquire(row, 'sub');
  assert.deepEqual([sd.path, sd.name, sd.width, sd.height], ['cam7sa', 'Perfil p5', 704, 480]);
  const hd = await r.alt.acquire(row, 'main');
  assert.deepEqual([hd.path, hd.name], ['cam7a', 'Perfil p4']); // p3 dice H264 pero envía H265
  assert.equal(hd.adequate, false); // 720p en lugar de 1080p: menos de la mitad de los píxeles
  assert.deepEqual(r.asked.sort(), ['p3', 'p4', 'p5']); // una sola comprobación, sin tocar los perfiles ya elegidos
  const conf = r.paths.get('cam7sa');
  assert.deepEqual([conf.source, conf.sourceOnDemand, conf.record], ['rtsp://10.0.0.5/p5', true, false]);
});

test('no reescribe la ruta si no cambió, y la actualiza si cambia la dirección', async () => {
  const r = rig({ p5: 'H264', p6: 'H264' });
  await r.alt.acquire(cam([P('p5', 'H264', 640, 480)]), 'sub');
  await r.alt.acquire(cam([P('p5', 'H264', 640, 480)]), 'sub');
  assert.equal(r.writes, 1);
  await r.alt.acquire(cam([P('p6', 'H264', 640, 480)]), 'sub');
  assert.equal(r.writes, 2);
  assert.equal(r.paths.get('cam7sa').source, 'rtsp://10.0.0.5/p6');
});

test('sin alternativa devuelve null y vuelve a buscar a los 2 minutos; las cámaras de un NVR no buscan', async () => {
  const real = { p3: 'H265' };
  const r = rig(real);
  const row = cam([P('p3', 'H265', 1280, 720)]);
  assert.equal(await r.alt.acquire(row, 'sub'), null);
  real.p3 = 'H264';
  assert.equal(await r.alt.acquire(row, 'sub'), null); // todavía en memoria
  r.t += 2 * 60_000 + 1;
  assert.equal((await r.alt.acquire(row, 'sub')).path, 'cam7sa');
  assert.equal(await r.alt.acquire(cam([P('p3', 'H264', 1280, 720)], { nvr_id: 1 }), 'sub'), null);
  assert.equal(await rig({}).alt.acquire(cam([]), 'sub'), null);
});

test('al detectar una cámara no se elige MJPEG ni MPEG-4 si hay otro stream', () => {
  const s = (token, codec, width, height) => ({ token, codec, width, height });
  const roles = (list) => Object.fromEntries(classifyStreams(list).map((x) => [x.token, x.role]));
  assert.deepEqual(roles([s('a', 'H265', 1920, 1080), s('b', 'JPEG', 320, 180), s('c', 'H264', 640, 360)]), { a: 'main', b: null, c: 'sub' });
  assert.deepEqual(roles([s('a', 'H264', 1920, 1080), s('b', 'JPEG', 320, 180)]), { a: 'main', b: null });
  assert.deepEqual(roles([s('a', 'JPEG', 1920, 1080), s('b', 'JPEG', 320, 180)]), { a: 'main', b: 'sub' });
  // Volver a detectar una cámara que tenía MJPEG elegido pasa al compatible; una elección expresa se respeta.
  const result = { streams: classifyStreams([s('a', 'H265', 1920, 1080), s('b', 'JPEG', 320, 180), s('c', 'H264', 640, 360)]) };
  assert.deepEqual(chooseTokens(result, { cur: { live: 'b', record: 'a' } }), { live: 'c', rec: 'a' });
  assert.deepEqual(chooseTokens(result, { cur: { live: 'a', record: 'a' } }), { live: 'a', rec: 'a' });
  assert.equal(chooseTokens(result, { liveToken: 'b' }).live, 'b');
});

test('las rutas alternativas cuentan como la misma cámara para los permisos', () => {
  assert.equal(basePath('cam12a'), 'cam12');
  assert.equal(basePath('cam12sa'), 'cam12');
});
