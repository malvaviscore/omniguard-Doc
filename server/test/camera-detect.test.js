// Detección de streams: parser de SPS (H.264/H.265), diccionario de rutas RTSP contra una cámara RTSP falsa y clasificación.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import crypto from 'node:crypto';
import { spsResolution, hevcSpsResolution, parseSdp } from '../src/services/rtsp.js';
import { detect, detectRtspDictionary, classifyStreams, DetectError, RTSP_FAMILIES } from '../src/services/cameraDetect.js';

const hex = (h) => Buffer.from(h, 'hex');

// NAL de SPS generados con ffmpeg (libx264 / libx265) para cada resolución.
const H264 = {
  // yuv420p High 1920x1080 (recorte de 8 filas)
  b1080: '67640028acd940780227e5c044000003000400000300283c60c658',
  // yuv420p Main 640x360 (recorte de 8 filas)
  b360: '674d4016eca05017fcb808800000030080000005078b16cb',
  // High 4:4:4 Predictive 1920x1080 y 640x360 (el SPS lleva extensiones de chroma)
  a1080: '67f40028919b280f0044fc4e022000000300200000030141e30632c0',
  a360: '67f40016919b281405ff1380880000030008000003005078b16cb0',
};
const H265 = {
  h720: '4201010408000003009e0800000300005d9000501005a2cb2b349265780b702020004000000300400000030142',
  h1080: '4201010408000003009e0800000300007890007810021cb2cacd24995e02dc080800100000030010000003005080',
  h1440: '4201010408000003009e080000030000969000280400b42cb2b349265780b7020200040000030004000003001420',
};

test('SPS H.264: resolución con recorte (1080p, 360p) y perfiles High/4:4:4', () => {
  assert.deepEqual(spsResolution(hex(H264.b1080)), { width: 1920, height: 1080 });
  assert.deepEqual(spsResolution(hex(H264.b360)), { width: 640, height: 360 });
  assert.deepEqual(spsResolution(hex(H264.a1080)), { width: 1920, height: 1080 });
  assert.deepEqual(spsResolution(hex(H264.a360)), { width: 640, height: 360 });
  assert.equal(spsResolution(hex('6764')), null); // truncado
});

test('SPS H.265: 1280x720, 1920x1080 y 2560x1440', () => {
  assert.deepEqual(hevcSpsResolution(hex(H265.h720)), { width: 1280, height: 720 });
  assert.deepEqual(hevcSpsResolution(hex(H265.h1080)), { width: 1920, height: 1080 });
  assert.deepEqual(hevcSpsResolution(hex(H265.h1440)), { width: 2560, height: 1440 });
  assert.equal(hevcSpsResolution(hex('4201')), null);
});

test('SDP: resolución desde sprop-parameter-sets (H.264) y sprop-sps (H.265); fps si el SDP lo trae', () => {
  const pps = 'aM4G4g=='; // PPS cualquiera: se debe elegir el SPS aunque no sea el primero
  const sdp264 = (sps) =>
    `v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=fmtp:96 packetization-mode=1;sprop-parameter-sets=${pps},${Buffer.from(hex(sps)).toString('base64')}\r\na=framerate:25\r\n`;
  const v = parseSdp(sdp264(H264.b1080)).video;
  assert.equal(v.codec, 'H264');
  assert.equal(`${v.width}x${v.height}`, '1920x1080');
  assert.equal(v.fps, 25);
  const sdp265 = `v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H265/90000\r\na=fmtp:96 sprop-vps=QAEM;sprop-sps=${Buffer.from(hex(H265.h720)).toString('base64')};sprop-pps=RAHA\r\n`;
  const v2 = parseSdp(sdp265).video;
  assert.equal(v2.codec, 'H265');
  assert.equal(`${v2.width}x${v2.height}`, '1280x720');
  // sin datos: resolución desconocida (null), no inventada
  const v3 = parseSdp('v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\n').video;
  assert.equal(v3.width, null);
});

test('clasificación: principal = mayor resolución, secundaria = menor distinta; un solo stream = solo principal', () => {
  const [a, b, c] = classifyStreams([
    { token: 'a', width: 640, height: 360 },
    { token: 'b', width: 1920, height: 1080 },
    { token: 'c', width: 1280, height: 720 },
  ]);
  assert.equal(b.role, 'main');
  assert.equal(a.role, 'sub');
  assert.equal(c.role, null);
  assert.deepEqual(classifyStreams([{ token: 'x', width: 1280, height: 720 }]).map((s) => s.role), ['main']);
  // misma resolución: sin secundario
  assert.deepEqual(classifyStreams([{ width: 640, height: 360 }, { width: 640, height: 360 }]).map((s) => s.role), ['main', null]);
  // desconocida en ambos: el segundo declarado es el secundario
  assert.deepEqual(classifyStreams([{ token: 'p' }, { token: 's' }]).map((s) => s.role), ['main', 'sub']);
});

// ---------- cámara RTSP falsa ----------
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const sdpFor = (sps) =>
  `v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=cam\r\nt=0 0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=fmtp:96 packetization-mode=1;sprop-parameter-sets=${Buffer.from(hex(sps)).toString('base64')}\r\na=control:track1\r\n`;

/**
 * routes: { '/11': sdp } ; authFirst: true = pide credenciales antes de revisar la ruta (404 solo con credenciales buenas).
 * Digest sin qop, con el nonce atado a la conexión.
 */
function fakeCamera({ user, pass, routes, authFirst = false }) {
  const seen = [];
  const server = net.createServer((sock) => {
    let buf = '';
    sock.on('data', (d) => {
      buf += d.toString('latin1');
      let end;
      while ((end = buf.indexOf('\r\n\r\n')) !== -1) {
        const head = buf.slice(0, end).split('\r\n');
        buf = buf.slice(end + 4);
        const uriFull = /^(\w+)\s+(\S+)\s+RTSP/.exec(head[0])[2];
        const cseq = /CSeq:\s*(\d+)/i.exec(head.join('\n'))?.[1] ?? '0';
        const pathName = new URL(uriFull).pathname + new URL(uriFull).search;
        seen.push(pathName);
        const auth = head.find((h) => /^authorization:/i.test(h));
        const reply = (code, text, extra = '', body = '') =>
          sock.write(`RTSP/1.0 ${code} ${text}\r\nCSeq: ${cseq}\r\n${extra}${body ? `Content-Type: application/sdp\r\nContent-Length: ${Buffer.byteLength(body)}\r\n` : ''}\r\n${body}`);
        const challenge = () => reply(401, 'Unauthorized', 'WWW-Authenticate: Digest realm="fake", nonce="n0nc3"\r\n');
        const known = Object.hasOwn(routes, pathName);
        if (!known && !authFirst) return reply(404, 'Not Found');
        let authed = false;
        if (auth) {
          const resp = /response="([^"]+)"/.exec(auth)?.[1];
          const u = /username="([^"]*)"/.exec(auth)?.[1];
          const expected = md5(`${md5(`${user}:fake:${pass}`)}:n0nc3:${md5(`DESCRIBE:${uriFull}`)}`);
          authed = u === user && resp === expected;
        }
        if (!authed) return challenge();
        if (!known) return reply(404, 'Not Found');
        reply(200, 'OK', '', routes[pathName]);
      }
    });
    sock.on('error', () => {});
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, seen, close: () => server.close() })));
}

const cams = [];
after(() => cams.forEach((c) => c.close()));

test('diccionario RTSP: encuentra la familia HiSilicon (/11 y /12) con resolución desde el SDP y URL sin credenciales', async () => {
  const cam = await fakeCamera({ user: 'admin', pass: 'p@ss:w/rd', routes: { '/11': sdpFor(H264.b1080), '/12': sdpFor(H264.b360) } });
  cams.push(cam);
  const r = await detect({ host: '127.0.0.1', username: 'admin', password: 'p@ss:w/rd', rtspPort: cam.port, only: 'rtsp' });
  assert.equal(r.method, 'rtsp');
  assert.equal(r.rtspPort, cam.port);
  assert.deepEqual(r.streams.map((s) => [s.role, s.token, s.width, s.height, s.codec]), [
    ['main', 'rtsp_main', 1920, 1080, 'H264'],
    ['sub', 'rtsp_sub', 640, 360, 'H264'],
  ]);
  assert.equal(r.streams[0].url, `rtsp://127.0.0.1:${cam.port}/11`);
  assert.ok(!JSON.stringify(r).includes('p@ss'), 'la respuesta no debe llevar la contraseña');
  assert.ok(!r.streams.some((s) => /@/.test(s.url)));
  assert.equal(r.ptz.supported, false);
  // Corte temprano: Hikvision/Dahua se probaron antes de /11, pero no se siguió recorriendo todo el diccionario.
  assert.ok(!cam.seen.includes('/ch0_0.h264'), `no debía probar las rutas genéricas: ${cam.seen.join(',')}`);
});

test('diccionario RTSP: solo principal cuando no hay secundario; la ruta de Dahua con query se detecta', async () => {
  const cam = await fakeCamera({ user: 'u', pass: 'p', routes: { '/cam/realmonitor?channel=1&subtype=0': sdpFor(H264.a1080) } });
  cams.push(cam);
  const r = await detect({ host: '127.0.0.1', username: 'u', password: 'p', rtspPort: cam.port, only: 'rtsp' });
  assert.deepEqual(r.streams.map((s) => [s.role, s.width, s.height]), [['main', 1920, 1080]]);
  assert.ok(r.warnings.some((w) => /un stream/i.test(w)));
});

test('diccionario RTSP: credenciales incorrectas se distinguen de "la ruta no existe"', async () => {
  // La cámara pide autenticación antes de mirar la ruta (caso habitual): con clave mala, todo es 401.
  const camAuth = await fakeCamera({ user: 'admin', pass: 'buena', routes: { '/11': sdpFor(H264.b1080) }, authFirst: true });
  cams.push(camAuth);
  await assert.rejects(
    detect({ host: '127.0.0.1', username: 'admin', password: 'mala', rtspPort: camAuth.port, only: 'rtsp' }),
    (e) => e instanceof DetectError && e.code === 'AUTH' && /credenciales incorrectas/i.test(e.message)
  );
  // Misma cámara con la clave buena pero ninguna ruta del diccionario: "no existe", no "credenciales".
  const camNone = await fakeCamera({ user: 'admin', pass: 'buena', routes: { '/ruta-rara': sdpFor(H264.b1080) }, authFirst: true });
  cams.push(camNone);
  await assert.rejects(
    detect({ host: '127.0.0.1', username: 'admin', password: 'buena', rtspPort: camNone.port, only: 'rtsp' }),
    (e) => e instanceof DetectError && e.code === 'NOT_FOUND' && /no existe/i.test(e.message)
  );
  // Sin respuesta en el puerto RTSP: inalcanzable.
  const closed = await new Promise((res) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });
  await assert.rejects(
    detect({ host: '127.0.0.1', username: 'a', password: 'b', rtspPort: closed, only: 'rtsp' }),
    (e) => e instanceof DetectError && e.code === 'UNREACHABLE'
  );
});

test('diccionario RTSP: una cámara que devuelve el mismo stream en cualquier ruta no genera falso secundario', async () => {
  const same = {};
  for (const f of RTSP_FAMILIES) for (const p of [f.main, f.sub]) if (p) same[p] = sdpFor(H264.b1080);
  const cam = await fakeCamera({ user: 'a', pass: 'b', routes: same });
  cams.push(cam);
  const d = await detectRtspDictionary({ host: '127.0.0.1', port: cam.port, username: 'a', password: 'b' });
  assert.equal(d.found.streams.length, 1);
});

test('validación de entrada de detect()', async () => {
  await assert.rejects(detect({ host: 'a b' }), (e) => e.code === 'INVALID');
  await assert.rejects(detect({ host: '127.0.0.1', rtspPort: 70000 }), (e) => e.code === 'INVALID');
  await assert.rejects(detect({ host: '127.0.0.1', onvifPort: 0 }), (e) => e.code === 'INVALID');
});
