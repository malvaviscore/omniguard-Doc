// Agente NVR contra un MediaMTX falso (API de control, WHEP y reproducción). Cubre: autenticación firmada, cámaras (PUT/GET/DELETE
// sin filtrar la fuente), persistencia y reconciliación, /auth de MediaMTX, intermediario WHEP y reproducción con Range.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createAgent } from '../src/app.js';
import { loadConfig, loadOrCreateKey, readKey } from '../src/config.js';
import { signRequest, makeTicket, generateKey, formatKey } from '../src/sign.js';
import { sweepRetention, State } from '../src/state.js';

const KEY = generateKey();
const SECRET_SOURCE = 'rtsp://admin:S3cr3tP4ss@192.168.50.9:554/11';
let work;
let mtxServer;
let agent;
let base;
let mtxPaths; // nombre -> conf (API de control falsa)
let calls; // pedidos recibidos por el MediaMTX falso
let logs;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function listen(server) {
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
}

before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'nvr-agent-'));
  mtxPaths = new Map();
  calls = [];
  logs = [];
  // MediaMTX falso: un solo servidor atiende API, WHEP y playback (el agente usa tres bases distintas, aquí la misma).
  mtxServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      calls.push({ method: req.method, url: req.url, headers: req.headers, body });
      const u = new URL(req.url, 'http://x');
      const json = (s, d) => res.writeHead(s, { 'Content-Type': 'application/json' }).end(JSON.stringify(d));
      let m;
      if (u.pathname === '/v3/config/paths/list') return json(200, { pageCount: 1, items: [...mtxPaths].map(([name, c]) => ({ name, ...c })) });
      if (u.pathname === '/v3/paths/list') return json(200, { pageCount: 1, items: [...mtxPaths.keys()].map((name) => ({ name, ready: true })) });
      if ((m = /^\/v3\/config\/paths\/(add|replace)\/(cam\d+s?)$/.exec(u.pathname))) {
        if (m[1] === 'replace' && !mtxPaths.has(m[2])) return json(404, { error: 'path configuration not found' });
        mtxPaths.set(m[2], JSON.parse(body));
        return json(200, {});
      }
      if ((m = /^\/v3\/config\/paths\/delete\/(cam\d+s?)$/.exec(u.pathname))) {
        if (!mtxPaths.delete(m[1])) return json(404, { error: 'not found' });
        return json(200, {});
      }
      if ((m = /^\/(cam\d+s?)\/whep(?:\/([A-Za-z0-9-]+))?$/.exec(u.pathname))) {
        if (req.method === 'POST') return res.writeHead(201, { 'Content-Type': 'application/sdp', Location: `/${m[1]}/whep/sess-1` }).end('ANSWER');
        return res.writeHead(200).end();
      }
      if (u.pathname === '/list' && u.searchParams.get('path') === 'cam400') return json(400, { status: 'error', error: 'path is not configured' });
      if (u.pathname === '/list') return json(200, [{ start: '2026-12-20T10:00:00Z', duration: 600.5, url: 'http://127.0.0.1:1/get?x' }]);
      if (u.pathname === '/get') {
        if (u.searchParams.get('path') === 'cam400') return json(400, { status: 'error', error: 'GetFileAttributesEx: no such file' });
        if (u.searchParams.get('path') === 'cam404') return json(404, { error: 'recording not found' });
        if (req.headers.range) return res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Range': 'bytes 2-5/10', 'Content-Length': '4', 'Accept-Ranges': 'bytes' }).end('cdef');
        return res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': '10', 'Accept-Ranges': 'bytes' }).end('abcdefghij');
      }
      res.writeHead(404).end();
    });
  });
  const mport = await listen(mtxServer);
  const mbase = `http://127.0.0.1:${mport}`;
  const cfg = {
    ...loadConfig({ NVR_DATA_DIR: path.join(work, 'data'), NVR_RECORDINGS_DIR: path.join(work, 'rec'), NVR_PORT: '0', NVR_BIND: '127.0.0.1' }),
    mediamtxApi: mbase,
    mediamtxWebrtc: mbase,
    mediamtxPlayback: mbase,
    reconcileMs: 3_600_000,
    janitorMs: 3_600_000,
  };
  fs.mkdirSync(cfg.recordingsDir, { recursive: true });
  agent = createAgent(cfg, { key: KEY, log: (m) => logs.push(m) });
  await agent.start();
  base = `http://127.0.0.1:${agent.server.address().port}`;
});

after(async () => {
  await agent?.stop();
  await new Promise((r) => mtxServer?.close(r));
  fs.rmSync(work, { recursive: true, force: true });
});

/** Pedido firmado como el servidor central. */
async function signed(method, url, { json, body, headers = {}, key = KEY, ts } = {}) {
  const payload = json !== undefined ? JSON.stringify(json) : body ?? '';
  const r = await fetch(base + url, {
    method,
    headers: { ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers, ...signRequest(key, method, url, payload, ts) },
    body: payload && method !== 'GET' ? payload : undefined,
  });
  const text = await r.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* no JSON */
  }
  return { status: r.status, data, text, headers: r.headers };
}

test('sin firma, firma ajena o pedido vencido: 401; nada llega a MediaMTX', async () => {
  await sleep(150); // la reconciliación inicial del arranque ya terminó
  calls.length = 0;
  assert.equal((await fetch(`${base}/status`)).status, 401);
  assert.equal((await signed('GET', '/status', { key: generateKey() })).status, 401);
  const stale = await signed('GET', '/status', { ts: Date.now() - 61_000 });
  assert.equal(stale.status, 401);
  assert.equal(stale.data.reason, 'stale');
  assert.equal(calls.length, 0);
  assert.equal((await signed('PUT', '/cameras/cam1', { json: { source: SECRET_SOURCE }, key: generateKey() })).status, 401);
  assert.equal(mtxPaths.size, 0);
});

test('GET /status: versión, CPU, RAM, disco de la carpeta de grabación, MediaMTX y cámaras que graban', async () => {
  const r = await signed('GET', '/status');
  assert.equal(r.status, 200, r.text);
  assert.match(r.data.version, /^\d+\.\d+\.\d+/);
  assert.ok(r.data.cpuPercent >= 0 && r.data.cpuPercent <= 100);
  assert.ok(r.data.memPercent > 0 && r.data.memPercent <= 100);
  assert.ok(r.data.disk.total > 0 && r.data.disk.free >= 0 && r.data.disk.free <= r.data.disk.total);
  assert.equal(r.data.mediamtx, true);
  assert.equal(r.data.cameras, 0);
});

test('PUT /cameras: configura MediaMTX (grabación fMP4, retención, recordPath), valida y nunca devuelve la fuente', async () => {
  const put = await signed('PUT', '/cameras/cam5', { json: { source: SECRET_SOURCE, record: true, retentionDays: 15 } });
  assert.equal(put.status, 200, put.text);
  assert.deepEqual(put.data, { ok: true, applied: true });
  const c = mtxPaths.get('cam5');
  assert.equal(c.source, SECRET_SOURCE);
  assert.equal(c.record, true);
  assert.equal(c.sourceOnDemand, false);
  assert.equal(c.recordFormat, 'fmp4');
  assert.equal(c.recordSegmentDuration, '10m');
  assert.equal(c.recordDeleteAfter, '360h');
  assert.match(c.recordPath, /\/rec\/%path\/%Y-%m-%d_%H-%M-%S-%f$/);
  // sub-calidad: solo visualización, bajo demanda y sin grabar
  assert.equal((await signed('PUT', '/cameras/cam5s', { json: { source: 'rtsp://admin:S3cr3tP4ss@192.168.50.9:554/12', record: false } })).status, 200);
  assert.equal(mtxPaths.get('cam5s').record, false);
  assert.equal(mtxPaths.get('cam5s').sourceOnDemand, true);
  // inicio rápido: alwaysOn deja la SD conectada (sin grabar); sin él vuelve a demanda
  assert.equal((await signed('PUT', '/cameras/cam5s', { json: { source: 'rtsp://admin:S3cr3tP4ss@192.168.50.9:554/12', record: false, alwaysOn: true } })).status, 200);
  assert.equal(mtxPaths.get('cam5s').sourceOnDemand, false);
  assert.equal(mtxPaths.get('cam5s').record, false);
  assert.equal((await signed('GET', '/cameras')).data.cameras.find((x) => x.path === 'cam5s').alwaysOn, true);
  assert.equal((await signed('PUT', '/cameras/cam5s', { json: { source: 'rtsp://admin:S3cr3tP4ss@192.168.50.9:554/12', record: false } })).status, 200);
  assert.equal(mtxPaths.get('cam5s').sourceOnDemand, true);

  assert.equal((await signed('PUT', '/cameras/otra', { json: { source: SECRET_SOURCE } })).status, 404);
  assert.equal((await signed('PUT', '/cameras/cam6', { json: { source: 'http://x/y' } })).status, 400);
  assert.equal((await signed('PUT', '/cameras/cam6', { json: { source: SECRET_SOURCE, retentionDays: 0 } })).status, 400);
  assert.equal((await signed('PUT', '/cameras/cam6', { body: '{no', headers: { 'Content-Type': 'application/json' } })).status, 400);

  const list = await signed('GET', '/cameras');
  assert.equal(list.status, 200);
  assert.equal(list.data.cameras.length, 2);
  const cam5 = list.data.cameras.find((x) => x.path === 'cam5');
  assert.equal(cam5.record, true);
  assert.equal(cam5.retentionDays, 15);
  assert.equal(cam5.ready, true);
  assert.match(cam5.sourceHash, /^[0-9a-f]{64}$/);
  for (const body of [put.text, list.text, (await signed('GET', '/status')).text]) assert.ok(!/S3cr3tP4ss|admin:/.test(body), 'la fuente con contraseña no debe salir del agente');
  assert.ok(!logs.join('\n').includes('S3cr3tP4ss'), 'ni en los logs');
});

test('reconciliación: re-crea lo que MediaMTX perdió y quita paths cam<id> que el agente no conoce', async () => {
  mtxPaths.delete('cam5'); // MediaMTX reiniciado: pierde las paths creadas por API
  mtxPaths.set('cam77', { source: 'rtsp://x/y' }); // path ajena al estado
  await agent.reconcile();
  assert.equal(mtxPaths.get('cam5')?.source, SECRET_SOURCE);
  assert.equal(mtxPaths.has('cam77'), false);
  // y no reemplaza lo que ya está bien (reemplazar cortaría la grabación)
  calls.length = 0;
  await agent.reconcile();
  assert.equal(calls.filter((c) => /config\/paths\/(add|replace)/.test(c.url)).length, 0);
});

test('el estado sobrevive a un reinicio del agente', () => {
  const s = new State(path.join(work, 'data'));
  assert.equal(s.paths.cam5.source, SECRET_SOURCE);
  assert.equal(s.paths.cam5.record, true);
});

test('MediaMTX caído al guardar: la cámara queda guardada (applied:false) y se aplica al reconciliar', async () => {
  mtxServer.closeAllConnections?.();
  const saved = agent.mtx.base;
  agent.mtx.base = 'http://127.0.0.1:1';
  const r = await signed('PUT', '/cameras/cam8', { json: { source: SECRET_SOURCE, record: false } });
  agent.mtx.base = saved;
  assert.equal(r.status, 200);
  assert.equal(r.data.applied, false);
  assert.ok(!mtxPaths.has('cam8'));
  await agent.reconcile();
  assert.ok(mtxPaths.has('cam8'));
});

test('DELETE /cameras/:path quita la path; las grabaciones quedan para el barrido de retención', async () => {
  const d = await signed('DELETE', '/cameras/cam5s');
  assert.equal(d.status, 200);
  assert.equal(mtxPaths.has('cam5s'), false);
  assert.equal(agent.state.paths.cam5s, undefined);
  const d2 = await signed('DELETE', '/cameras/cam5');
  assert.equal(d2.status, 200);
  assert.ok(agent.state.removed.cam5, 'cam5 grababa: se recuerda su retención');
  assert.equal(agent.state.removed.cam5.retentionDays, 15);
});

test('barrido de retención: borra .mp4 vencidos de paths quitadas y deja los vigentes y las carpetas ajenas', () => {
  const rec = path.join(work, 'rec');
  const old = Date.now() - 20 * 86_400_000;
  const mk = (dir, name, mtime) => {
    fs.mkdirSync(path.join(rec, dir), { recursive: true });
    const f = path.join(rec, dir, name);
    fs.writeFileSync(f, 'x');
    fs.utimesSync(f, new Date(mtime), new Date(mtime));
    return f;
  };
  const oldFile = mk('cam5', 'a.mp4', old);
  const newFile = mk('cam5', 'b.mp4', Date.now() - 86_400_000);
  const foreign = mk('otras', 'c.mp4', old);
  assert.equal(sweepRetention(rec, agent.state), 1);
  assert.equal(fs.existsSync(oldFile), false);
  assert.equal(fs.existsSync(newFile), true);
  assert.equal(fs.existsSync(foreign), true);
  // al vencer lo último, la carpeta de una path quitada desaparece y se olvida
  fs.utimesSync(newFile, new Date(old), new Date(old));
  sweepRetention(rec, agent.state);
  assert.equal(fs.existsSync(path.join(rec, 'cam5')), false);
  assert.equal(agent.state.removed.cam5, undefined);
});

// ---------- /auth de MediaMTX ----------
async function auth(body, { forwardedIp } = {}) {
  void forwardedIp;
  const r = await fetch(`${base}/auth`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.status;
}

test('grabación apagada: se envía la retención; al quitar la cámara sus archivos se conservan hasta vencer', async () => {
  assert.equal((await signed('PUT', '/cameras/cam20', { json: { source: SECRET_SOURCE, record: false, retentionDays: 3 } })).status, 200);
  assert.equal((await signed('PUT', '/cameras/cam21', { json: { source: SECRET_SOURCE, record: false } })).status, 200);
  const c = mtxPaths.get('cam20');
  assert.equal(c.record, false);
  assert.equal(c.recordDeleteAfter, '72h');
  assert.equal(c.recordFormat, 'fmp4');
  assert.match(c.recordPath, /\/rec\/%path\//);
  assert.equal(mtxPaths.get('cam21').recordDeleteAfter, '360h');

  // una path con el 1d por defecto se corrige; después no se reemplaza de nuevo
  const writes = () => calls.filter((x) => /\/v3\/config\/paths\/(add|replace)\/cam20$/.test(x.url)).length;
  for (const bad of ['24h0m0s', '1d']) {
    mtxPaths.set('cam20', { ...mtxPaths.get('cam20'), recordDeleteAfter: bad });
    await agent.reconcile();
    assert.equal(mtxPaths.get('cam20').recordDeleteAfter, '72h');
  }
  const n = writes();
  await agent.reconcile();
  assert.equal(writes(), n);

  const rec = path.join(work, 'rec');
  fs.mkdirSync(path.join(rec, 'cam20'), { recursive: true });
  const f = path.join(rec, 'cam20', 'a.mp4');
  fs.writeFileSync(f, 'x');
  assert.equal((await signed('DELETE', '/cameras/cam20')).status, 200);
  assert.equal((await signed('DELETE', '/cameras/cam21')).status, 200);
  assert.equal(agent.state.removed.cam20.retentionDays, 3);
  agent.sweep();
  assert.ok(fs.existsSync(f), 'vigente: se conserva');
  assert.equal(agent.state.removed.cam21, undefined, 'sin carpeta: se descarta la anotación');
  assert.ok(agent.state.removed.cam20);
  sweepRetention(rec, agent.state, Date.now() + 4 * 86_400_000);
  assert.equal(fs.existsSync(path.join(rec, 'cam20')), false);
  assert.equal(agent.state.removed.cam20, undefined);
});

test('/auth: lectura con ticket de la clave del nodo, reproducción con su propia acción, y todo lo demás denegado', async () => {
  const read = makeTicket(KEY, { userId: 1, path: 'cam5', action: 'read' });
  const pb = makeTicket(KEY, { userId: 1, path: 'cam5', action: 'playback' });
  assert.equal(await auth({ action: 'read', path: 'cam5', token: read, ip: '10.0.0.2' }), 200);
  assert.equal(await auth({ action: 'read', path: 'cam5s', token: read, ip: '10.0.0.2' }), 200, 'misma cámara, otra calidad');
  assert.equal(await auth({ action: 'read', path: 'cam5', password: read, ip: '10.0.0.2' }), 200, 'ticket como contraseña');
  assert.equal(await auth({ action: 'read', path: 'cam5', query: `token=${encodeURIComponent(read)}`, ip: '10.0.0.2' }), 200, 'ticket en la query');
  assert.equal(await auth({ action: 'read', path: 'cam6', token: read }), 401, 'otra cámara');
  assert.equal(await auth({ action: 'read', path: 'cam5' }), 401, 'sin ticket');
  assert.equal(await auth({ action: 'read', path: 'cam5', token: pb }), 401, 'un ticket de reproducción no sirve para ver en vivo');
  assert.equal(await auth({ action: 'playback', path: 'cam5', token: read }), 401, 'ni al revés');
  assert.equal(await auth({ action: 'playback', path: 'cam5', token: pb }), 200);
  assert.equal(await auth({ action: 'read', path: 'cam5', token: makeTicket(generateKey(), { path: 'cam5', action: 'read' }) }), 401, 'ticket de otra clave');
  assert.equal(await auth({ action: 'read', path: 'cam5', token: makeTicket(KEY, { path: 'cam5', action: 'read', ttl: -5 }) }), 401, 'vencido');
  assert.equal(await auth({ action: 'api', ip: '127.0.0.1' }), 200);
  assert.equal(await auth({ action: 'api', ip: '10.0.0.2' }), 401);
  assert.equal(await auth({ action: 'publish', path: 'cam5', ip: '127.0.0.1' }), 401, 'nadie publica en cam<id>');
  assert.equal(await auth({ action: 'publish', path: 'prueba', ip: '127.0.0.1' }), 200);
  assert.equal(await auth({ action: 'publish', path: 'prueba', ip: '10.0.0.2' }), 401);
  assert.equal(await auth({ action: 'rtsp-lo-que-sea', path: 'cam5', token: read }), 401);
});

// ---------- WHEP ----------
test('/whep: reenvía la oferta con el ticket del puesto y devuelve SDP + Location; sesión: DELETE/PATCH', async () => {
  calls.length = 0;
  const ticket = makeTicket(KEY, { userId: 3, path: 'cam5', action: 'read' });
  const r = await signed('POST', '/whep/cam5', { body: 'v=0 OFFER', headers: { 'Content-Type': 'application/sdp', Authorization: `Bearer ${ticket}` } });
  assert.equal(r.status, 201, r.text);
  assert.equal(r.text, 'ANSWER');
  assert.match(r.headers.get('content-type'), /^application\/sdp/);
  assert.equal(r.headers.get('location'), '/cam5/whep/sess-1');
  const up = calls.at(-1);
  assert.equal(up.method, 'POST');
  assert.equal(up.url, '/cam5/whep');
  assert.equal(up.body, 'v=0 OFFER');
  assert.equal(up.headers.authorization, `Bearer ${ticket}`);
  assert.ok(!up.headers['x-og-signature'], 'la firma del central no se reenvía a MediaMTX');
  assert.equal((await signed('DELETE', '/whep/cam5/sess-1', { headers: { Authorization: `Bearer ${ticket}` } })).status, 200);
  assert.equal(calls.at(-1).url, '/cam5/whep/sess-1');
  const p = await signed('PATCH', '/whep/cam5/sess-1', { body: 'a=candidate', headers: { 'Content-Type': 'application/trickle-ice-sdpfrag', Authorization: `Bearer ${ticket}` } });
  assert.equal(p.status, 200);
  assert.equal(calls.at(-1).body, 'a=candidate');
  assert.equal((await signed('POST', '/whep/foo', { body: 'x', headers: { 'Content-Type': 'application/sdp' } })).status, 400);
  assert.equal((await fetch(`${base}/whep/cam5`, { method: 'POST', body: 'x' })).status, 401, 'el intermediario exige la firma del central');
});

// ---------- Reproducción ----------
test('/playback/list: tramos del MediaMTX local (con ticket de reproducción); validaciones', async () => {
  calls.length = 0;
  const s = '2026-12-20T09:00:00.000Z';
  const e = '2026-12-20T11:00:00.000Z';
  const r = await signed('GET', `/playback/list?path=cam5&start=${s}&end=${e}`);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.data.segments, [{ start: '2026-12-20T10:00:00Z', duration: 600.5 }]);
  const up = new URL(calls.at(-1).url, 'http://x');
  assert.equal(up.pathname, '/list');
  assert.equal(up.searchParams.get('path'), 'cam5');
  const tk = up.searchParams.get('token');
  assert.ok(tk && tk.includes('.'));
  // MediaMTX responde 400 si la cámara no está configurada o aún no tiene carpeta de grabación: es "sin grabaciones", no un error
  assert.deepEqual((await signed('GET', `/playback/list?path=cam400&start=${s}&end=${e}`)).data, { segments: [] });
  assert.equal((await signed('GET', `/playback/list?path=foo&start=${s}&end=${e}`)).status, 400);
  assert.equal((await signed('GET', '/playback/list?path=cam5&start=ayer&end=hoy')).status, 400);
  assert.equal((await fetch(`${base}/playback/list?path=cam5&start=${s}&end=${e}`)).status, 401);
});

test('/playback/get: retransmite el MP4, reenvía Range (206) y mapea "sin grabación" a 404', async () => {
  const q = 'path=cam5&start=2026-12-20T10:00:00.000Z&duration=30';
  calls.length = 0;
  const full = await signed('GET', `/playback/get?${q}`);
  assert.equal(full.status, 200);
  assert.equal(full.text, 'abcdefghij');
  assert.match(full.headers.get('content-type'), /video\/mp4/);
  const up = new URL(calls.at(-1).url, 'http://x');
  assert.equal(up.searchParams.get('format'), 'mp4');
  assert.equal(up.searchParams.get('duration'), '30');
  const part = await signed('GET', `/playback/get?${q}`, { headers: { Range: 'bytes=2-5' } });
  assert.equal(part.status, 206);
  assert.equal(part.text, 'cdef');
  assert.equal(part.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(calls.at(-1).headers.range, 'bytes=2-5');
  assert.equal((await signed('GET', 'path=cam404'.replace(/^/, '/playback/get?') + '&start=2026-12-20T10:00:00.000Z&duration=30')).status, 404);
  assert.equal((await signed('GET', '/playback/get?path=cam400&start=2026-12-20T10:00:00.000Z&duration=30')).status, 404);
  assert.equal((await signed('GET', '/playback/get?path=cam5&start=2026-12-20T10:00:00.000Z&duration=99999')).status, 400);
  assert.equal((await signed('GET', '/playback/get?path=cam5&duration=30')).status, 400);
});

// ---------- Clave ----------
test('clave: se genera la primera vez, se conserva y se puede leer para mostrarla', () => {
  const dir = path.join(work, 'keydata');
  const cfg = loadConfig({ NVR_DATA_DIR: dir });
  assert.equal(readKey(cfg), null);
  const a = loadOrCreateKey(cfg);
  assert.equal(a.created, true);
  assert.match(a.key, /^[A-Z2-9]{32}$/);
  const b = loadOrCreateKey(cfg);
  assert.equal(b.created, false);
  assert.equal(b.key, a.key);
  assert.equal(readKey(cfg), a.key);
  assert.match(formatKey(readKey(cfg)), /^([A-Z2-9]{4}-){7}[A-Z2-9]{4}$/);
  assert.equal(loadOrCreateKey(loadConfig({ NVR_DATA_DIR: dir, NVR_KEY: 'abcd-efgh-ijkl-mnop-qrst' })).key, 'ABCDEFGHIJKLMNOPQRST');
});

test('rutas desconocidas: 404 firmado; método no soportado en cámaras', async () => {
  assert.equal((await signed('GET', '/nada')).status, 404);
  assert.equal((await signed('POST', '/status', { json: {} })).status, 404);
  await sleep(0);
});

test('transporte (1.23.1): se anuncia la capacidad; UDP llega a MediaMTX, TCP no se guarda y otro valor es 400', async () => {
  const send = async (method, p, data) => {
    const body = data === undefined ? '' : JSON.stringify(data);
    const r = await fetch(base + p, { method, headers: signRequest(KEY, method, p, body), body: body || undefined });
    return { status: r.status, data: await r.json() };
  };
  assert.deepEqual((await send('GET', '/status')).data.features, ['rtspTransport']);
  const desc = { source: SECRET_SOURCE, record: false, retentionDays: 3 };
  assert.equal((await send('PUT', '/cameras/cam900', { ...desc, transport: 'auto' })).status, 400);
  assert.equal((await send('PUT', '/cameras/cam900', { ...desc, transport: 'udp' })).status, 200);
  assert.equal(mtxPaths.get('cam900').rtspTransport, 'udp');
  assert.equal(new State(agent.state.file.replace(/state\.json$/, '')).paths.cam900.transport, 'udp');
  assert.equal((await send('GET', '/cameras')).data.cameras.find((c) => c.path === 'cam900').transport, 'udp');
  // Sin el campo: TCP, como siempre.
  assert.equal((await send('PUT', '/cameras/cam900', desc)).status, 200);
  assert.equal(mtxPaths.get('cam900').rtspTransport, 'tcp');
  assert.ok(!('transport' in agent.state.paths.cam900));
  await send('DELETE', '/cameras/cam900');
});
