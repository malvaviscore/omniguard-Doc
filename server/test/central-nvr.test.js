// 1.24.0: el servidor central graba como NVR las cámaras sin nodo (record_mode 'auto'), migración central_nvr_v1 y
// retención automática según el almacenamiento.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-central-'));
process.env.DB_FILE = path.join(WORK, 'test.db');
process.env.SESSION_SECRET = 'test-secret-central';
process.env.MEDIAMTX_API = 'http://127.0.0.1:1'; // sin MediaMTX

const { db, migrate, now } = await import('../src/db.js');
migrate();
const { confsFor, nodeDescsFor } = await import('../src/services/mediamtx.js');
const { getVideoSettings, saveVideoSettings, isRecording } = await import('../src/services/videoSettings.js');
const { moveCamera, assignCameras } = await import('../src/services/nvr.js');
const retention = await import('../src/services/retentionAuto.js');
const sweep = await import('../src/services/recordingsSweep.js');
const { createCameraHealth } = await import('../src/services/cameraHealth.js');
const { criticalLimit } = await import('../src/services/diskMonitor.js');

after(() => {
  db.close();
  fs.rmSync(WORK, { recursive: true, force: true });
});

const GB = 1024 ** 3;
const DAY = 86_400;
const URI = 'rtsp://10.0.0.5/main';
const row = (extra = {}) => ({ id: 7, live_uri: URI, record_uri: URI, record_mode: 'auto', nvr_id: null, retention_days: null, ...extra });
const addCamera = (name, { mode, days = null } = {}) => {
  const id = Number(db.prepare(`INSERT INTO cameras(name, host, live_uri, record_uri, retention_days, created_at) VALUES (?, '10.0.0.5', ?, ?, ?, ?)`).run(name, URI, URI, days, now()).lastInsertRowid);
  if (mode) db.prepare('UPDATE cameras SET record_mode = ? WHERE id = ?').run(mode, id);
  return id;
};
const addNode = () => Number(db.prepare(`INSERT INTO nvr_nodes(name, host, key_enc, created_at) VALUES ('n', '127.0.0.1', 'x', ?)`).run(now()).lastInsertRowid);
const modeOf = (id) => db.prepare('SELECT record_mode FROM cameras WHERE id = ?').get(id).record_mode;
const reset = () => {
  db.prepare('DELETE FROM cameras').run();
  db.prepare('DELETE FROM meta WHERE key = ?').run(retention.RETENTION_KEY);
  saveVideoSettings({ centralNvr: true });
};

test('decisión efectiva: auto según centralNvr y NVR; off nunca; continuous siempre', () => {
  const rec = (r, centralNvr) => confsFor(r, { quickStart: false, centralNvr }).cam7.record;
  assert.equal(rec(row(), true), true);
  assert.equal(rec(row(), false), false);
  assert.equal(rec(row({ record_mode: 'off' }), true), false);
  assert.equal(rec(row({ record_mode: 'continuous' }), false), true);
  assert.equal(isRecording(row({ nvr_id: 3 }), false), true);
  for (const [mode, want] of [['auto', true], ['continuous', true], ['off', false]]) {
    assert.equal(nodeDescsFor(row({ nvr_id: 3, record_mode: mode }), null, { quickStart: false }).cam7.record, want, mode);
  }
  // sin opción explícita se usa el ajuste guardado
  assert.equal(confsFor(row()).cam7.record, true);
  saveVideoSettings({ centralNvr: false });
  assert.equal(confsFor(row()).cam7.record, false);
  saveVideoSettings({ centralNvr: true });
});

test('migración central_nvr_v1: off pasa a auto, continuous intacto, default de la columna auto y centralNvr activo', () => {
  reset();
  // Base anterior a 1.24.0: columna con default 'off', sin marca y con el ajuste sin centralNvr.
  db.exec(`ALTER TABLE cameras DROP COLUMN record_mode; ALTER TABLE cameras ADD COLUMN record_mode TEXT NOT NULL DEFAULT 'off'`);
  db.prepare(`DELETE FROM meta WHERE key = 'central_nvr_v1'`).run();
  db.prepare(`UPDATE meta SET value = '{"quickStart":false}' WHERE key = 'video_settings'`).run();
  const a = addCamera('apagada');
  const b = addCamera('continua', { mode: 'continuous' });
  const enNvr = addCamera('apagada en NVR');
  db.prepare('UPDATE cameras SET nvr_id = ? WHERE id = ?').run(addNode(), enNvr);
  assert.equal(modeOf(a), 'off');
  migrate();
  assert.equal(modeOf(a), 'auto');
  assert.equal(modeOf(b), 'continuous');
  assert.equal(modeOf(enNvr), 'off', 'las de un nodo NVR en off no se tocan');
  assert.equal(modeOf(addCamera('nueva')), 'auto');
  assert.deepEqual(getVideoSettings(), { quickStart: false, centralNvr: true, convertVideo: true });
  // una sola vez: un 'off' elegido después se respeta
  db.prepare(`UPDATE cameras SET record_mode = 'off' WHERE id = ?`).run(a);
  migrate();
  assert.equal(modeOf(a), 'off');
  saveVideoSettings({ quickStart: true });
});

test('moveCamera: al volver al central desde Dispositivos queda en auto', () => {
  reset();
  const node = db.prepare('SELECT * FROM nvr_nodes WHERE id = ?').get(addNode());
  const id = addCamera('C', { mode: 'off' });
  assignCameras(node, [id]);
  assert.equal(modeOf(id), 'continuous');
  assignCameras(node, []);
  assert.equal(modeOf(id), 'auto');
  moveCamera(id, node.id, { sync: false, recordOn: true });
  moveCamera(id, null, { sync: false });
  assert.equal(modeOf(id), 'auto');
});

test('«Nunca» se respeta al volver de un NVR (quitar, borrar el nodo o reasignar)', () => {
  reset();
  const node = db.prepare('SELECT * FROM nvr_nodes WHERE id = ?').get(addNode());
  const id = addCamera('C', { mode: 'off' });
  assignCameras(node, [id], { record: false });
  assert.equal(modeOf(id), 'off');
  assignCameras(node, []);
  assert.equal(modeOf(id), 'off');
  moveCamera(id, node.id, { sync: false });
  moveCamera(id, null, { sync: false, recordOn: 'local-auto' }); // lo que hace el borrado del NVR
  assert.equal(modeOf(id), 'off');
});

test('computeDays: presupuesto con margen, límites 1..365 y reserva de la retención manual', () => {
  const bps = 500_000;
  const days = (o) => retention.computeDays({ total: 1000 * GB, free: 500 * GB, recordingsBytes: 100 * GB, auto: [bps], ...o }).days;
  assert.equal(days({}), Math.floor((500 * GB) / (bps * DAY))); // 500 libres + 100 grabados - 100 de margen
  assert.equal(retention.marginOf(50 * GB), 10 * GB);
  assert.equal(days({ free: 100 * GB + 1, recordingsBytes: 0 }), 1);
  const none = retention.computeDays({ total: 1000 * GB, free: 50 * GB, recordingsBytes: 0, auto: [bps] });
  assert.deepEqual([none.days, none.insufficient], [null, true]);
  assert.equal(days({ auto: [10] }), 365);
  assert.equal(days({ auto: [] }), null);
  assert.equal(days({ manual: [{ bytesPerSec: bps, days: 5 }] }), Math.floor((500 * GB - 5 * bps * DAY) / (bps * DAY)));
  assert.equal(retention.isRelevantChange(null, 5), true);
  assert.equal(retention.isRelevantChange(100, 105), false);
  assert.equal(retention.isRelevantChange(100, 90), true);
  assert.equal(retention.isRelevantChange(5, 4), true);
  assert.equal(retention.estimateBytesPerSec(row()), retention.DEFAULT_BYTES_PER_SEC);
  const p = JSON.stringify([{ token: 'a', width: 1920, height: 1080, encoding: 'H265' }]);
  assert.equal(retention.estimateBytesPerSec({ profiles: p, record_profile_token: 'a' }), (2.4 * 1_000_000) / 8);
});

/** Trabajo de retención con reloj, disco y MediaMTX simulados. `run` avanza en pasos de 5 min a `rate()` bytes/s. */
function simulate(ids, { total = 5000 * GB, free = 4000 * GB } = {}) {
  const sim = { t: 1_000_000, bytes: 0, applied: [], disk: { total, free }, size: 0, reads: 0 };
  const job = retention.createRetentionAuto({
    clock: () => sim.t,
    runtime: async () => new Map(ids.map((id) => [`cam${id}`, { ready: true, bytesReceived: sim.bytes }])),
    recordingsRoot: async () => WORK,
    statfs: async () => (sim.reads++, sim.disk),
    dirSize: async () => sim.size,
    onChange: (d) => sim.applied.push(d),
  });
  sim.run = async (minutes, rate) => {
    for (let m = 0; m < minutes; m += 5) {
      sim.t += 300_000;
      sim.bytes += 300 * (typeof rate === 'function' ? rate(m) : rate);
      await job.tick();
    }
  };
  sim.job = job;
  return sim;
}
const stored = () => JSON.parse(db.prepare('SELECT value FROM meta WHERE key = ?').get(retention.RETENTION_KEY).value);
const store = (v) => db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(retention.RETENTION_KEY, JSON.stringify(v));

test('retención automática: estima, mide tras 1 h, aplica los días y respeta la manual', async () => {
  reset();
  const auto = addCamera('auto');
  const manual = addCamera('manual', { days: 3 });
  addCamera('apagada', { mode: 'off' });
  assert.equal(retention.autoDays(), null);
  assert.equal(confsFor(row()).cam7.recordDeleteAfter, '360h', 'sin cálculo: 15 días');

  const sim = simulate([auto, manual]);
  await sim.job.tick();
  assert.equal(sim.applied.length, 0, 'recién arrancado todavía no decide');
  await sim.run(5, 100_000);
  const budget = 4000 * GB - 500 * GB;
  const estimated = Math.floor((budget - 3 * 500_000 * DAY) / (500_000 * DAY));
  assert.deepEqual(sim.applied, [estimated], 'con menos de 1 h medida usa la estimación');
  assert.equal(retention.retentionStatus().measured, 0);
  await sim.run(75, 100_000);
  assert.equal(retention.autoDays(), 365, 'con 1 h medida usa el bitrate real');
  assert.deepEqual([retention.retentionStatus().cameras, retention.retentionStatus().measured], [1, 1]);
  assert.equal(confsFor(row()).cam7.recordDeleteAfter, `${365 * 24}h`);
  assert.equal(confsFor(row({ retention_days: 3 })).cam7.recordDeleteAfter, '72h', 'la manual tiene prioridad');
  assert.ok(stored().bitrates[auto].secs >= 3600);
  // al quitarla del central, sus grabaciones se conservan lo que indicaba la retención automática
  sweep.noteRemovedRecordings(auto, null);
  assert.equal(db.prepare('SELECT retention_days AS d FROM removed_recordings WHERE camera_id = ?').get(auto).d, 365);
  sweep.forgetRemovedRecordings(auto);
});

test('promedio de largo plazo: media ponderada por tiempo hasta 24 h y luego móvil', () => {
  let m = retention.addMeasure(undefined, 100, 3600);
  assert.deepEqual(m, { rate: 100, secs: 3600 });
  m = retention.addMeasure(m, 400, 7200);
  assert.deepEqual(m, { rate: 300, secs: 10800 });
  m = retention.addMeasure({ rate: 100, secs: 86400 }, 964, 100);
  assert.deepEqual(m, { rate: 101, secs: 86400 });
});

test('ciclo día/noche: los días no oscilan', async () => {
  for (const startsAtNight of [false, true]) {
    reset();
    const id = addCamera('A');
    // disco casi en el margen: los días pueden subir y bajar
    const sim = simulate([id], { total: 2000 * GB, free: 230 * GB });
    sim.size = 1670 * GB;
    await sim.job.tick();
    const rate = (m) => ((Math.floor(m / 720) % 2 === 0) !== startsAtNight ? 600_000 : 300_000);
    await sim.run(6 * 1440, rate);
    const settled = sim.applied.length;
    const days = retention.autoDays();
    await sim.run(4 * 1440, rate);
    assert.equal(sim.applied.length, settled, `empieza ${startsAtNight ? 'de noche' : 'de día'}: ${sim.applied}`);
    assert.equal(retention.autoDays(), days);
  }
});

test('con lugar libre no se baja aunque el cálculo sea menor; estimate informa lo que cabe', async () => {
  reset();
  const id = addCamera('A'); // sin medición previa
  store({ days: 100, bitrates: { [id]: 500_000 } }); // formato anterior: número suelto
  const sim = simulate([id], { total: 1000 * GB, free: 600 * GB });
  await sim.job.tick();
  await sim.run(180, 500_000);
  const fits = Math.floor((500 * GB) / (500_000 * DAY));
  assert.deepEqual([retention.autoDays(), retention.retentionStatus().estimate, sim.applied.length], [100, fits, 0]);
});

test('al cruzar el umbral de espacio libre baja a lo calculado, nunca antes de 75 minutos', async () => {
  reset();
  const id = addCamera('A');
  store({ days: 100 });
  const sim = simulate([id], { total: 1000 * GB, free: 110 * GB }); // margen 100 GB, umbral 120 GB
  sim.size = 500 * GB;
  await sim.job.tick();
  await sim.run(70, 500_000);
  const fits = Math.floor((510 * GB) / (500_000 * DAY));
  assert.deepEqual([retention.autoDays(), retention.retentionStatus().estimate], [100, fits]);
  await sim.run(25, 500_000);
  assert.equal(retention.autoDays(), fits);
  assert.deepEqual(sim.applied, [fits]);
});

test('con el margen consumiéndose se aplica también una bajada menor al 10 %', async () => {
  const run = async (free) => {
    reset();
    const id = addCamera('A');
    const perDay = 500_000 * DAY;
    const size = 100 * GB + 95.5 * perDay - free; // caben 95 días (margen 100 GB)
    store({ days: 100 });
    const sim = simulate([id], { total: 1000 * GB, free });
    sim.size = size;
    await sim.job.tick();
    await sim.run(95, 500_000);
    return retention.autoDays();
  };
  assert.equal(await run(110 * GB), 100); // cerca del margen, sin tocarlo: 5 % no alcanza
  assert.equal(await run(90 * GB), 95); // margen ya en uso
});

test('primer cálculo y cámara sin medir con disco holgado: no se baja de 15 días; sin recálculo en cada muestra', async () => {
  reset();
  const id = addCamera('A');
  const sim = simulate([id], { total: 1000 * GB, free: 350 * GB });
  const silent = () => 0; // sin avance: nunca hay medición
  await sim.job.tick();
  await sim.run(240, silent);
  assert.equal(retention.autoDays(), null);
  assert.equal(confsFor(row()).cam7.recordDeleteAfter, '360h');
  assert.equal(retention.retentionStatus().estimate, Math.floor((250 * GB) / (500_000 * DAY)));
  assert.equal(retention.retentionStatus().measured, 0);
  // muestras cada minuto durante una hora: solo los recálculos periódicos
  const before = sim.reads;
  for (let i = 0; i < 60; i++) {
    sim.t += 60_000;
    await sim.job.tick();
  }
  assert.ok(sim.reads - before <= 4, `${sim.reads - before} recálculos en una hora`);
});

test('disco chico durante varios días: el espacio libre nunca llega al nivel crítico', async (t) => {
  reset();
  const ids = ['A', 'B', 'C', 'D'].map((n) => addCamera(n));
  const total = 476 * GB;
  const initialFree = 217 * GB;
  const rate = 500_000; // 4 Mbps por cámara
  const sim = simulate(ids, { total, free: initialFree });
  await sim.job.tick();
  const segments = []; // lo grabado, como lo borraría MediaMTX según los días aplicados
  let minFree = initialFree;
  for (let step = 0; step < 10 * 288; step++) {
    segments.push({ at: sim.t + 300_000, bytes: ids.length * rate * 300 });
    const keep = (retention.autoDays() ?? retention.DEFAULT_RETENTION_DAYS) * DAY * 1000;
    while (segments.length && sim.t + 300_000 - segments[0].at > keep) segments.shift();
    sim.size = segments.reduce((a, s) => a + s.bytes, 0);
    sim.disk = { total, free: initialFree - sim.size };
    minFree = Math.min(minFree, sim.disk.free);
    await sim.run(5, rate); // avanza el reloj y el contador de cada cámara
  }
  t.diagnostic(`libre mínimo ${(minFree / GB).toFixed(1)} GB, crítico ${(criticalLimit(total) / GB).toFixed(1)} GB, días ${retention.autoDays()}`);
  assert.ok(minFree > criticalLimit(total), `libre mínimo ${(minFree / GB).toFixed(1)} GB`);
});

test('sin presupuesto se conservan los días y se informa', async () => {
  reset();
  const id = addCamera('A');
  const sim = simulate([id], { total: 5000 * GB, free: 4000 * GB });
  await sim.job.tick();
  await sim.run(90, 500_000);
  const days = retention.autoDays();
  assert.ok(days > 1);
  assert.equal(retention.retentionStatus().insufficient, false);
  sim.disk = { total: 5000 * GB, free: 20 * GB };
  await sim.run(120, 500_000);
  assert.equal(retention.autoDays(), days, 'no baja a 1 día');
  assert.equal(retention.retentionStatus().insufficient, true);
  assert.equal(retention.retentionStatus().estimate, null);
  sim.disk = { total: 5000 * GB, free: 4000 * GB };
  await sim.run(30, 500_000);
  assert.equal(retention.retentionStatus().insufficient, false);
});

test('retención automática: sin lectura del disco no se cambia nada', async () => {
  reset();
  addCamera('A');
  const job = retention.createRetentionAuto({ runtime: async () => null, recordingsRoot: async () => null });
  assert.equal(await job.recalc(), null);
  assert.equal(retention.autoDays(), null);
});

test('salud: «sin grabar» sigue la decisión efectiva (auto + centralNvr)', async () => {
  reset();
  const open = () => db.prepare(`SELECT COUNT(*) AS n FROM alarm_events e JOIN alarms a ON a.id = e.alarm_id WHERE a.system_key = 'camera_not_recording' AND e.state != 'closed'`).get().n;
  addCamera('A');
  const health = createCameraHealth({ runtime: async () => new Map(), probe: async () => ({ ok: true }) });
  await health.tick();
  await health.tick();
  assert.equal(open(), 1);
  saveVideoSettings({ centralNvr: false });
  await health.tick();
  assert.equal(open(), 0, 'ya no debe grabar: se cierra');
  await health.tick();
  assert.equal(open(), 0);
  saveVideoSettings({ centralNvr: true });
});

test('salud: «auto» sin streams configurados no genera «sin grabar»; «continuous» sí', async () => {
  reset();
  const open = () => db.prepare(`SELECT e.camera_id AS id FROM alarm_events e JOIN alarms a ON a.id = e.alarm_id WHERE a.system_key = 'camera_not_recording' AND e.state != 'closed'`).all().map((r) => r.id);
  const auto = addCamera('sin configurar');
  const cont = addCamera('continua', { mode: 'continuous' });
  db.prepare('UPDATE cameras SET live_uri = NULL, record_uri = NULL').run();
  const health = createCameraHealth({ runtime: async () => new Map() });
  for (let i = 0; i < 3; i++) await health.tick();
  assert.deepEqual(open(), [cont]);
  assert.ok(auto);
});
