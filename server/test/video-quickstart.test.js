// "Inicio rápido": configuración de paths con la calidad SD siempre conectada (MediaMTX local y descripciones para NVR).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-quick-'));
process.env.DB_FILE = path.join(WORK, 'test.db');
process.env.SESSION_SECRET = 'test-secret-quick';

const { confsFor, nodeDescsFor } = await import('../src/services/mediamtx.js');
const { getVideoSettings, saveVideoSettings } = await import('../src/services/videoSettings.js');
const { db, migrate } = await import('../src/db.js');
migrate();

const profiles = JSON.stringify([
  { token: 'p1', width: 1920, height: 1080, encoding: 'H264' },
  { token: 'p2', width: 640, height: 360, encoding: 'H264' },
]);
const row = (extra = {}) => ({
  id: 7, username: null, password: null, live_uri: 'rtsp://10.0.0.5/sub', record_uri: 'rtsp://10.0.0.5/main', profiles,
  live_profile_token: 'p2', record_profile_token: 'p1', record_mode: 'off', retention_days: null, ...extra,
});

test('por defecto el ajuste está activo y se guarda en meta', () => {
  assert.deepEqual(getVideoSettings(), { quickStart: true, centralNvr: true, convertVideo: true });
  assert.deepEqual(saveVideoSettings({ quickStart: false }), { quickStart: false, centralNvr: true, convertVideo: true });
  assert.deepEqual(getVideoSettings(), { quickStart: false, centralNvr: true, convertVideo: true });
  assert.ok(db.prepare("SELECT 1 FROM meta WHERE key = 'video_settings'").get());
  saveVideoSettings({ quickStart: true });
  assert.equal(getVideoSettings().quickStart, true);
});

test('confsFor: con el ajuste, la SD queda conectada y la principal a demanda; sin él, ambas a demanda', () => {
  const on = confsFor(row(), { quickStart: true });
  assert.equal(on.cam7s.sourceOnDemand, false);
  assert.equal(on.cam7s.record, false);
  assert.equal(on.cam7.sourceOnDemand, true);
  const off = confsFor(row(), { quickStart: false });
  assert.equal(off.cam7s.sourceOnDemand, true);
  assert.equal(off.cam7.sourceOnDemand, true);
  // sin ajuste explícito usa el guardado (activo por defecto)
  assert.equal(confsFor(row()).cam7s.sourceOnDemand, false);
});

test('confsFor: la que graba queda conectada con o sin el ajuste; sin SD la principal sigue a demanda', () => {
  for (const quickStart of [true, false]) {
    const rec = confsFor(row({ record_mode: 'continuous', retention_days: 3 }), { quickStart });
    assert.equal(rec.cam7.sourceOnDemand, false);
    assert.equal(rec.cam7.record, true);
    assert.equal(rec.cam7.recordDeleteAfter, '72h');
    assert.equal(rec.cam7s.record, false);
  }
  const single = confsFor(row({ live_uri: 'rtsp://10.0.0.5/main', live_profile_token: 'p1' }), { quickStart: true });
  assert.deepEqual(Object.keys(single), ['cam7']);
  assert.equal(single.cam7.sourceOnDemand, true);
});

test('nodeDescsFor: alwaysOn solo en la SD; la principal nunca', () => {
  const d = nodeDescsFor(row(), { default_retention_days: 15 }, { quickStart: true });
  assert.equal(d.cam7s.alwaysOn, true);
  assert.equal(d.cam7.alwaysOn, false);
  assert.equal(nodeDescsFor(row(), null, { quickStart: false }).cam7s.alwaysOn, false);
  assert.equal(nodeDescsFor(row({ record_mode: 'continuous' }), null, { quickStart: true }).cam7.record, true);
});
