// Disco casi lleno: umbrales, histéresis y pausa/reanudación de la grabación local sin tocar la retención.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-disk-'));
process.env.DB_FILE = path.join(WORK, 'test.db');
process.env.SESSION_SECRET = 'test-secret-disk';

const { db, migrate } = await import('../src/db.js');
migrate();
const { createDiskMonitor, evaluateDisk, criticalLimit } = await import('../src/services/diskMonitor.js');
const { confsFor, setRecordingPaused } = await import('../src/services/mediamtx.js');

after(() => {
  db.close();
  fs.rmSync(WORK, { recursive: true, force: true });
});

const GB = 1024 ** 3;
const TB = 1024 * GB;

test('límite crítico: 3 % del total entre 2 y 10 GB; aviso por porcentaje o por libre', () => {
  assert.equal(criticalLimit(20 * GB), 2 * GB);
  assert.equal(criticalLimit(200 * GB), 6 * GB);
  assert.equal(criticalLimit(4 * TB), 10 * GB);
  assert.equal(evaluateDisk({ total: 4 * TB, free: 420 * GB }).level, 'normal');
  assert.equal(evaluateDisk({ total: 4 * TB, free: 120 * GB }).level, 'warning'); // >= 90 % usado, pero no crítico
  assert.equal(evaluateDisk({ total: 50 * GB, free: 9 * GB }).level, 'warning');
});

test('histéresis: entra tras 2 lecturas y sale al superar 1,5 veces el límite', () => {
  const total = 200 * GB; // límite 6 GB
  let s = evaluateDisk({ total, free: 5 * GB });
  assert.equal(s.level, 'warning');
  s = evaluateDisk({ total, free: 5 * GB }, s);
  assert.equal(s.level, 'critical');
  s = evaluateDisk({ total, free: 8 * GB }, s);
  assert.equal(s.level, 'critical');
  s = evaluateDisk({ total, free: 9.5 * GB }, s);
  assert.equal(s.level, 'warning');
});

function monitor(shared) {
  const free = { data: 100 * GB, rec: 100 * GB, fail: false };
  const events = { pause: [], audit: [], health: [] };
  const m = createDiskMonitor({
    statfs: async (dir) => {
      if (free.fail) throw new Error('sin disco');
      return { total: 200 * GB, free: dir === '/rec' ? free.rec : free.data };
    },
    dbDir: () => '/data',
    recordingsRoot: async () => '/rec',
    shared: () => shared,
    onPause: (v) => events.pause.push(v),
    onAudit: (a) => events.audit.push(a),
    onChange: (h) => events.health.push(h),
  });
  return { m, free, events };
}

test('mismo disco: pausa en crítico, reanuda al recuperar y audita solo los cambios', async () => {
  const { m, free, events } = monitor(true);
  await m.tick();
  assert.deepEqual(events.audit, []);
  free.data = 1 * GB;
  await m.tick();
  await m.tick();
  await m.tick();
  assert.deepEqual(events.pause, [true]);
  assert.deepEqual(m.health(), { level: 'critical', recordingPaused: true });
  free.fail = true;
  await m.tick();
  assert.deepEqual(m.health(), { level: 'critical', recordingPaused: true }, 'sin lectura no cambia nada');
  free.fail = false;
  free.data = 100 * GB;
  await m.tick();
  assert.deepEqual(events.pause, [true, false]);
  assert.deepEqual(events.audit, ['disk_warning', 'disk_critical', 'recording_paused', 'disk_normal', 'recording_resumed']);
  assert.equal(events.health.length, 3);
});

test('discos distintos: solo avisa', async () => {
  const { m, free, events } = monitor(false);
  free.rec = 1 * GB;
  await m.tick();
  await m.tick();
  assert.equal(m.health().level, 'critical');
  assert.equal(m.health().recordingPaused, false);
  assert.deepEqual(events.pause, []);
  assert.equal(m.disks().length, 2);
});

test('la pausa solo apaga record: conserva recordDeleteAfter y la conexión permanente; no toca las que no graban', () => {
  const row = { id: 3, live_uri: 'rtsp://10.0.0.5/main', record_uri: 'rtsp://10.0.0.5/main', record_mode: 'continuous', retention_days: 30 };
  const normal = confsFor(row, { quickStart: false, paused: false }).cam3;
  try {
    setRecordingPaused(true);
    const paused = confsFor(row, { quickStart: false }).cam3;
    assert.deepEqual(paused, { ...normal, record: false });
    assert.equal(paused.recordDeleteAfter, '720h');
    assert.equal(paused.sourceOnDemand, false);
    const off = confsFor({ ...row, record_mode: 'off' }, { quickStart: false }).cam3;
    assert.equal(off.recordDeleteAfter, '720h');
    assert.equal(off.sourceOnDemand, true);
  } finally {
    setRecordingPaused(false);
  }
  assert.equal(confsFor(row, { quickStart: false }).cam3.record, true);
});
