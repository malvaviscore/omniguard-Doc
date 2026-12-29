// 1.25.5: conversión de H.265 con FFmpeg (FFmpeg y MediaMTX simulados): rutas, permisos de trabajo, cupo, compartir,
// apagado, ajuste apagado, FFmpeg ausente, cámaras de NVR, grabaciones y autenticación interna.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-transcode-'));
process.env.DB_FILE = path.join(WORK, 'test.db');
process.env.SESSION_SECRET = 'test-secret-transcode';
process.env.MEDIAMTX_API = 'http://127.0.0.1:1'; // sin MediaMTX

const { db, migrate } = await import('../src/db.js');
migrate();
const { basePath, makeTicket, parseTicket } = await import('../src/services/mediamtx.js');
const { createTranscoder, makePermit, parsePermit, maskSecrets, outputSize, weightOf } = await import('../src/services/transcode.js');
const { default: internalRouter } = await import('../src/routes/internal.js');

after(() => {
  db.close();
  fs.rmSync(WORK, { recursive: true, force: true });
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cam = (id, { height = 1080, width = 1920, sub = true, nvr = null } = {}) => ({
  id,
  nvr_id: nvr,
  live_uri: sub ? 'rtsp://10.0.0.5/sub' : 'rtsp://10.0.0.5/main',
  record_uri: 'rtsp://10.0.0.5/main',
  profiles: JSON.stringify([
    { token: 'p1', width, height, encoding: 'H265' },
    { token: 'p2', width: 640, height: 360, encoding: 'H265' },
  ]),
  live_profile_token: sub ? 'p2' : 'p1',
  record_profile_token: 'p1',
});

/** MediaMTX y FFmpeg simulados. */
function rig(opts = {}) {
  const r = { t: 1_000_000, paths: new Map(), readers: new Map(), children: [], calls: [], logs: [], enabled: true, notReady: false };
  const mtx = async (method, url, body) => {
    r.calls.push(`${method} ${url}`);
    let m;
    if ((m = /^\/v3\/config\/paths\/(add|replace)\/(.+)$/.exec(url))) {
      if (m[1] === 'replace' && !r.paths.has(m[2])) throw Object.assign(new Error('HTTP 404'), { status: 404 });
      r.paths.set(m[2], body);
      return null;
    }
    if ((m = /^\/v3\/config\/paths\/delete\/(.+)$/.exec(url))) {
      if (!r.paths.delete(m[1])) throw Object.assign(new Error('HTTP 404'), { status: 404 });
      return null;
    }
    if (url.startsWith('/v3/config/paths/list')) return { pageCount: 1, items: [...r.paths.keys()].map((name) => ({ name })) };
    if ((m = /^\/v3\/paths\/get\/(.+)$/.exec(url))) return { ready: r.paths.has(m[1]) && !r.notReady, readers: r.readers.get(m[1]) ?? [] };
    throw new Error(`no simulado: ${url}`);
  };
  const spawn = (cmd, args, options) => {
    const child = new EventEmitter();
    Object.assign(child, { cmd, args, options, killed: false, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    child.finish = (code) => {
      child.emit('exit', code, null);
      child.stdout.end();
      child.emit('close', code, null);
    };
    child.kill = () => {
      if (child.killed) return;
      child.killed = true;
      setImmediate(() => child.finish(null));
    };
    r.children.push(child);
    return child;
  };
  r.tc = createTranscoder({
    spawn,
    mtx,
    now: () => r.t,
    cores: 2,
    ffmpegPath: 'ffmpeg-simulado',
    exists: () => true,
    rtsp: 'rtsp://127.0.0.1:8554',
    enabled: () => r.enabled,
    nodeSource: () => ({ source: 'whep://10.0.0.9:8889/cam3/whep', whepBearerToken: 'ticket-nodo' }),
    pollMs: 1,
    reapMs: 3_600_000,
    log: (...a) => r.logs.push(a.join(' ')),
    ...opts,
  });
  return r;
}

const argAfter = (child, flag, from = 0) => child.args[child.args.indexOf(flag, from) + 1];
const permitOf = (url) => parsePermit(/^rtsp:\/\/w:([^@]+)@/.exec(url)[1], 0); // el reloj simulado está en 1970
const rejectsWith = (p, code) => assert.rejects(p, (e) => e.code === code);

test('permisos de trabajo: ruta, acción, caducidad y sin mezclarse con los tickets', () => {
  const p = makePermit('cam1c', 'publish');
  assert.match(p, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(parsePermit(p), { path: 'cam1c', action: 'publish' });
  assert.equal(parsePermit(p, Date.now() + 61_000), null);
  assert.equal(parsePermit(`${p}x`), null);
  assert.equal(parsePermit(makeTicket(1, 'cam1')), null);
  assert.equal(parseTicket(p), null);
});

test('basePath reduce las rutas de conversión; tamaños, pesos y enmascarado', () => {
  for (const p of ['cam12', 'cam12s', 'cam12c', 'cam12sc', 'cam12n', 'cam12sn']) assert.equal(basePath(p), 'cam12', p);
  assert.equal(basePath('cam12x'), 'cam12x');
  assert.deepEqual(outputSize({ width: 3840, height: 2160 }), { width: 1920, height: 1080 });
  assert.deepEqual(outputSize({ width: 640, height: 360 }), { width: 640, height: 360 });
  assert.equal(weightOf({ width: 3840, height: 2160 }), 1);
  assert.equal(weightOf({ width: 640, height: 360 }), (640 * 360) / (1920 * 1080));
  assert.equal(weightOf({ width: 160, height: 90 }), 0.1);
  assert.equal(maskSecrets('rtsp://w:abc.def@127.0.0.1:8554/cam1?token=xyz'), 'rtsp://***@127.0.0.1:8554/cam1?token=***');
});

test('acquire: crea la ruta, lanza FFmpeg sin shell con permisos y comparte entre visores', async () => {
  const r = rig();
  const [a, b] = await Promise.all([r.tc.acquire(cam(1, { width: 3840, height: 2160 }), 'main'), r.tc.acquire(cam(1, { width: 3840, height: 2160 }), 'main')]);
  assert.deepEqual(a, b);
  assert.deepEqual(a, { path: 'cam1c', quality: 'main', limited: false, codec: 'H264', width: 1920, height: 1080 });
  assert.equal(r.children.length, 1);
  assert.deepEqual(r.paths.get('cam1c'), {});
  const c = r.children[0];
  assert.equal(c.cmd, 'ffmpeg-simulado');
  assert.equal(c.options.windowsHide, true);
  assert.ok(!c.options.shell);
  assert.equal(argAfter(c, '-vf'), 'scale=-2:1080');
  assert.equal(argAfter(c, '-c:v'), 'libx264');
  assert.equal(argAfter(c, '-c:a'), 'libopus');
  const input = argAfter(c, '-i');
  const output = c.args.at(-1);
  assert.match(input, /@127\.0\.0\.1:8554\/cam1$/);
  assert.match(output, /@127\.0\.0\.1:8554\/cam1c$/);
  assert.deepEqual(permitOf(input), { path: 'cam1', action: 'read' });
  assert.deepEqual(permitOf(output), { path: 'cam1c', action: 'publish' });
  const sd = await r.tc.acquire(cam(1), 'sub');
  assert.equal(sd.path, 'cam1sc');
  assert.match(argAfter(r.children[1], '-i'), /\/cam1s$/);
  assert.ok(!r.children[1].args.includes('-vf'));
});

test('cupo: la primera siempre; HD sin cupo pasa a SD; sin SD, TRANSCODE_BUSY', async () => {
  const r = rig(); // 2 núcleos: cupo 1
  assert.equal((await r.tc.acquire(cam(1), 'main')).limited, false);
  const second = await r.tc.acquire(cam(2), 'main');
  assert.deepEqual([second.path, second.quality, second.limited], ['cam2sc', 'sub', true]);
  await rejectsWith(r.tc.acquire(cam(3, { sub: false }), 'main'), 'TRANSCODE_BUSY');
  assert.equal((await r.tc.acquire(cam(1), 'main')).limited, false, 'la que ya está en marcha se comparte');
  assert.equal(r.children.length, 2);

  const big = rig({ cores: 8 });
  for (const id of [1, 2, 3, 4]) assert.equal((await big.tc.acquire(cam(id), 'main')).limited, false);
  assert.equal((await big.tc.acquire(cam(5), 'main')).limited, true);
});

test('apagado: 20 s de gracia al empezar y 10 s sin lectores', async () => {
  const r = rig();
  await r.tc.acquire(cam(1), 'main');
  r.t += 19_000;
  await r.tc.reap();
  assert.equal(r.children[0].killed, false);
  r.readers.set('cam1c', [{}]);
  r.t += 5_000;
  await r.tc.reap();
  r.readers.set('cam1c', []);
  r.t += 9_000;
  await r.tc.reap();
  assert.equal(r.children[0].killed, false);
  r.t += 1_500;
  await r.tc.reap();
  assert.equal(r.children[0].killed, true);
  assert.equal(r.paths.size, 0);

  await r.tc.acquire(cam(1), 'main'); // sin ningún lector: se apaga al vencer la gracia
  r.t += 20_000;
  await r.tc.reap();
  assert.equal(r.children[1].killed, true);
});

test('ajuste apagado o sin FFmpeg: no se lanza nada; apagar el ajuste termina las activas', async () => {
  const off = rig();
  off.enabled = false;
  await rejectsWith(off.tc.acquire(cam(1), 'main'), 'TRANSCODE_OFF');
  assert.throws(() => off.tc.checkClip(cam(1), '1:1'), { code: 'TRANSCODE_OFF' });
  const missing = rig({ exists: () => false });
  assert.equal(missing.tc.available(), false);
  await rejectsWith(missing.tc.acquire(cam(1), 'main'), 'TRANSCODE_MISSING');
  assert.equal(rig({ ffmpegPath: '' }).tc.available(), false);
  assert.equal(off.children.length + missing.children.length, 0);

  const r = rig();
  await r.tc.acquire(cam(1), 'main');
  await r.tc.stopLive();
  assert.equal(r.children[0].killed, true);
  assert.equal(r.paths.size, 0);
});

test('cámara de un NVR: toma por WHEP en cam<id>n y la convierte desde ahí', async () => {
  const r = rig();
  await r.tc.acquire(cam(3, { nvr: 7 }), 'main');
  assert.deepEqual(r.paths.get('cam3n'), { source: 'whep://10.0.0.9:8889/cam3/whep', whepBearerToken: 'ticket-nodo', sourceOnDemand: false });
  const input = argAfter(r.children[0], '-i');
  assert.match(input, /\/cam3n$/);
  assert.deepEqual(permitOf(input), { path: 'cam3n', action: 'read' });
  await r.tc.stopLive();
  assert.equal(r.paths.size, 0);
});

test('FFmpeg que termina o no queda listo: TRANSCODE_FAILED, sin rutas y registro sin credenciales', async () => {
  const r = rig();
  r.notReady = true;
  const p = r.tc.acquire(cam(1), 'main');
  while (!r.children.length) await sleep(1);
  r.children[0].stderr.write('Error rtsp://w:secreto@127.0.0.1:8554/cam1: 404\n');
  await sleep(1);
  r.children[0].finish(1);
  await rejectsWith(p, 'TRANSCODE_FAILED');
  assert.equal(r.paths.size, 0);
  assert.ok(r.logs.some((l) => l.includes('rtsp://***@')));
  assert.ok(!r.logs.join('').includes('secreto'));

  const slow = rig();
  slow.notReady = true;
  const q = slow.tc.acquire(cam(1), 'main');
  while (!slow.children.length) await sleep(1);
  slow.t += 16_000;
  await rejectsWith(q, 'TRANSCODE_FAILED');
  assert.equal(slow.children[0].killed, true);
  assert.equal(slow.paths.size, 0);

  r.notReady = false; // el visor la vuelve a pedir
  assert.equal((await r.tc.acquire(cam(1), 'main')).path, 'cam1c');
});

test('al arrancar se borran solo las rutas de conversión que quedaron', async () => {
  const r = rig();
  for (const n of ['cam1', 'cam1s', 'cam1c', 'cam1sc', 'cam2n', 'cam2sn', 'otra']) r.paths.set(n, {});
  await r.tc.cleanupStale();
  assert.deepEqual([...r.paths.keys()], ['cam1', 'cam1s', 'otra']);
});

test('grabaciones: MP4 fragmentado por stdin/stdout, cupo y reemplazo por salto', async () => {
  const r = rig();
  const input = new PassThrough();
  const job = r.tc.startClip(cam(1), { key: '5:1', input });
  const c = r.children[0];
  assert.equal(argAfter(c, '-i'), 'pipe:0');
  assert.equal(argAfter(c, '-movflags'), 'frag_keyframe+empty_moov+default_base_moof');
  assert.equal(c.args.at(-1), 'pipe:1');
  let received = '';
  c.stdin.on('data', (d) => (received += d));
  input.write('mp4');
  await sleep(1);
  assert.equal(received, 'mp4');
  assert.doesNotThrow(() => c.stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })));

  assert.throws(() => r.tc.checkClip(cam(2), '5:2'), { code: 'TRANSCODE_BUSY' });
  assert.throws(() => r.tc.startClip(cam(2), { key: '5:2', input: new PassThrough() }), { code: 'TRANSCODE_BUSY' });
  r.tc.checkClip(cam(1), '5:1'); // su propio salto no se bloquea
  const next = r.tc.startClip(cam(1), { key: '5:1', input: new PassThrough() });
  assert.equal(c.killed, true);
  assert.equal(input.destroyed, true);
  assert.equal(await job.done, false);
  r.children[1].finish(0);
  assert.equal(await next.done, true);
  r.tc.checkClip(cam(2), '5:2');
});

test('autenticación interna de MediaMTX: permisos solo en su ruta, acción y loopback', async () => {
  const uid = db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get().id;
  db.prepare('UPDATE users SET must_change_password = 0 WHERE id = ?').run(uid);
  const app = express();
  app.use(express.json());
  app.use(internalRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const auth = async (b) =>
    (await fetch(`http://127.0.0.1:${server.address().port}/mediamtx/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: 'w', ip: '127.0.0.1', protocol: 'rtsp', ...b }),
    })).status;
  try {
    const read = makePermit('cam1', 'read');
    const pub = makePermit('cam1c', 'publish');
    assert.equal(await auth({ action: 'read', path: 'cam1', password: read }), 200);
    assert.equal(await auth({ action: 'publish', path: 'cam1c', password: pub }), 200);
    assert.equal(await auth({ action: 'read', path: 'cam1n', password: makePermit('cam1n', 'read') }), 200);
    assert.equal(await auth({ action: 'read', path: 'cam1', password: read, ip: '192.168.1.20' }), 401);
    assert.equal(await auth({ action: 'read', path: 'cam1s', password: read }), 401);
    assert.equal(await auth({ action: 'publish', path: 'cam1', password: read }), 401);
    assert.equal(await auth({ action: 'read', path: 'cam1c', password: pub }), 401);
    assert.equal(await auth({ action: 'playback', path: 'cam1', password: read }), 401);
    for (const p of ['cam1c', 'cam1sc', 'cam1n', 'cam1sn']) assert.equal(await auth({ action: 'publish', path: p }), 401, p);
    const ticket = makeTicket(uid, 'cam1c');
    assert.equal(await auth({ action: 'read', path: 'cam1c', token: ticket }), 200);
    assert.equal(await auth({ action: 'read', path: 'cam1sc', token: ticket }), 200);
    assert.equal(await auth({ action: 'read', path: 'cam1n', token: ticket }), 401);
    assert.equal(await auth({ action: 'read', path: 'cam1sn', token: makeTicket(uid, 'cam1') }), 401);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
