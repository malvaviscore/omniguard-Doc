// Retención de grabaciones: se envía también con la grabación apagada, la sincronización corrige las paths con el 1d por
// defecto y el barrido de grabaciones huérfanas del central (cámaras borradas o pasadas a un NVR).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-retention-'));
const REC = path.join(WORK, 'recordings').replace(/\\/g, '/');
fs.mkdirSync(REC, { recursive: true });

// MediaMTX falso: paths configuradas + pathdefaults.
const paths = new Map();
let writes = [];
let recordPath = `${REC}/%path/%Y-%m-%d_%H-%M-%S-%f`;
const mtx = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const json = (s, d) => res.writeHead(s, { 'Content-Type': 'application/json' }).end(JSON.stringify(d));
    let m;
    if (u.pathname === '/v3/config/pathdefaults/get') return json(200, { recordPath });
    if (u.pathname === '/v3/config/paths/list') return json(200, { pageCount: 1, items: [...paths].map(([name, c]) => ({ name, ...c })) });
    if ((m = /^\/v3\/config\/paths\/(add|replace)\/(cam\d+s?)$/.exec(u.pathname))) {
      writes.push(m[2]);
      paths.set(m[2], JSON.parse(body));
      return json(200, {});
    }
    if ((m = /^\/v3\/config\/paths\/delete\/(cam\d+s?)$/.exec(u.pathname))) return paths.delete(m[1]) ? json(200, {}) : json(404, {});
    res.writeHead(404).end();
  });
});
const port = await new Promise((r) => mtx.listen(0, '127.0.0.1', () => r(mtx.address().port)));

process.env.DB_FILE = path.join(WORK, 'test.db');
process.env.SESSION_SECRET = 'test-secret-retention';
process.env.MEDIAMTX_API = `http://127.0.0.1:${port}`;

const { db, migrate } = await import('../src/db.js');
migrate();
migrate(); // idempotente
const { confsFor, syncAll } = await import('../src/services/mediamtx.js');
const sweep = await import('../src/services/recordingsSweep.js');
const { moveCamera } = await import('../src/services/nvr.js');

after(() => {
  mtx.close();
  db.close();
  fs.rmSync(WORK, { recursive: true, force: true });
});

const row = (extra = {}) => ({ id: 7, live_uri: 'rtsp://10.0.0.5/main', record_uri: 'rtsp://10.0.0.5/main', record_mode: 'off', retention_days: null, ...extra });
const DAY = 86_400_000;
function file(dir, name, ageDays) {
  fs.mkdirSync(path.join(REC, dir), { recursive: true });
  const f = path.join(REC, dir, name);
  fs.writeFileSync(f, 'x');
  const t = new Date(Date.now() - ageDays * DAY);
  fs.utimesSync(f, t, t);
  return f;
}
const addCamera = (name) =>
  Number(db.prepare(`INSERT INTO cameras(name, host, live_uri, record_uri, created_at) VALUES (?, '10.0.0.5', 'rtsp://10.0.0.5/main', 'rtsp://10.0.0.5/main', ?)`).run(name, new Date().toISOString()).lastInsertRowid);

test('confsFor: con la grabación apagada envía la retención de la cámara (360h por defecto)', () => {
  const off = confsFor(row(), { quickStart: true }).cam7;
  assert.equal(off.record, false);
  assert.equal(off.recordDeleteAfter, '360h');
  assert.equal(confsFor(row({ retention_days: 30 }), { quickStart: true }).cam7.recordDeleteAfter, '720h');
});

test('sincronización: una path con 1d se corrige y luego no se reemplaza de nuevo', async () => {
  const id = addCamera('A');
  const name = `cam${id}`;
  await syncAll();
  for (const bad of ['24h0m0s', '1d']) {
    paths.set(name, { ...paths.get(name), recordDeleteAfter: bad });
    writes = [];
    await syncAll();
    assert.deepEqual(writes, [name]);
    assert.equal(paths.get(name).recordDeleteAfter, '360h');
  }
  paths.set(name, { ...paths.get(name), recordDeleteAfter: '15d' }); // mismo valor en otro formato
  writes = [];
  await syncAll();
  await syncAll();
  assert.deepEqual(writes, []);
});

test('mover a un NVR anota la cámara con su retención y volver al central quita la anotación', () => {
  const id = addCamera('B');
  db.prepare('UPDATE cameras SET retention_days = 4 WHERE id = ?').run(id);
  const node = Number(db.prepare(`INSERT INTO nvr_nodes(name, host, key_enc, created_at) VALUES ('n', '127.0.0.1', 'x', ?)`).run(new Date().toISOString()).lastInsertRowid);
  moveCamera(id, node, { sync: false });
  assert.deepEqual(sweep.pendingRemovals(), [{ cameraId: id, retentionDays: 4 }]);
  moveCamera(id, null, { sync: false });
  assert.deepEqual(sweep.pendingRemovals(), []);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM removed_recordings').get().c, 0);
});

test('barrido: borra lo vencido, deja lo vigente y lo ajeno, y elimina carpeta y anotación al vaciarse', async () => {
  const kept = addCamera('Sigue en el central');
  const old = file('cam901', 'viejo.mp4', 10);
  const oldSub = file('cam901s', 'viejo.mp4', 10);
  const fresh = file('cam901', 'nuevo.mp4', 1);
  const unknown = file('cam902', 'viejo.mp4', 100);
  const back = file(`cam${kept}`, 'viejo.mp4', 100);
  const other = file('cam903', 'notas.txt', 100);
  sweep.noteRemovedRecordings(901, 5);
  sweep.noteRemovedRecordings(903, 5);
  sweep.noteRemovedRecordings(kept, 5); // anotada pero está hoy en el central

  await sweep.runRecordingsSweep();
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(oldSub), false);
  assert.equal(fs.existsSync(path.dirname(oldSub)), false);
  for (const f of [fresh, unknown, back, other]) assert.ok(fs.existsSync(f), f);
  assert.ok(sweep.pendingRemovals().some((r) => r.cameraId === 901));

  // función pura con `now` adelantado
  const out = sweep.sweepRemovedRecordings(REC, [{ cameraId: 901, retentionDays: 5 }], Date.now() + 10 * DAY);
  assert.deepEqual(out, { deleted: 1, done: [901] });
  assert.equal(fs.existsSync(path.join(REC, 'cam901')), false);

  await sweep.runRecordingsSweep();
  assert.ok(!sweep.pendingRemovals().some((r) => r.cameraId === 901), 'sin archivos: se quita la anotación');
});

test('barrido: no sigue enlaces ni actúa sin una carpeta utilizable', async () => {
  const outside = path.join(WORK, 'fuera');
  fs.mkdirSync(outside);
  const f = path.join(outside, 'x.mp4');
  fs.writeFileSync(f, 'x');
  fs.symlinkSync(outside, path.join(REC, 'cam904'), 'junction');
  assert.deepEqual(sweep.sweepRemovedRecordings(REC, [{ cameraId: 904, retentionDays: 1 }], Date.now() + 10 * DAY), { deleted: 0, done: [] });
  assert.ok(fs.existsSync(f));
  assert.deepEqual(sweep.sweepRemovedRecordings(path.join(WORK, 'no-existe'), [{ cameraId: 1, retentionDays: 1 }]), { deleted: 0, done: [] });

  assert.equal(sweep.recordingsRootOf('./recordings/%path/%Y'), null);
  assert.equal(sweep.recordingsRootOf(`${REC}/%Y`), null);
  assert.equal(sweep.recordingsRootOf(`${REC}/%path/%Y`), REC);
  const due = file('cam905', 'viejo.mp4', 100);
  sweep.noteRemovedRecordings(905, 1);
  recordPath = './recordings/%path/%Y';
  await sweep.runRecordingsSweep();
  assert.ok(fs.existsSync(due), 'ruta relativa: no se hace nada');
});
