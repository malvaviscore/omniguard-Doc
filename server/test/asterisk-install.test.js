// Avance de la instalación de Asterisk en Linux e importación de telephony.json.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-ast-'));
process.env.DB_FILE = path.join(DIR, 'test.db');
process.env.SESSION_SECRET = 'solo-para-pruebas-'.repeat(3);
delete process.env.OMNICONTROL_SIP_SOUNDS;
const { db, migrate } = await import('../src/db.js');
migrate();
const { installStatus } = await import('../src/services/telephony/installStatus.js');
const { getSettings, invalidateSettings } = await import('../src/services/telephony/settings.js');
const { certFingerprint, checkInstall, publicStatus, stopTelephony } = await import('../src/services/telephony/index.js');

after(() => {
  stopTelephony();
  db.close();
  fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5 });
});

const STATE = path.join(DIR, 'asterisk-instalacion.json');
const TEL = path.join(DIR, 'telephony.json');
const since = '2026-12-24T20:25:06Z';
const write = (o) => fs.writeFileSync(STATE, JSON.stringify(o));

test('lee el paso; si el instalador ya no existe informa la falla', () => {
  assert.equal(installStatus(), null);
  const proc = path.join(DIR, 'proc');
  fs.mkdirSync(path.join(proc, '77'), { recursive: true });
  fs.writeFileSync(path.join(proc, '77', 'cmdline'), 'bash\0/root/install-asterisk-linux.sh\0');
  write({ step: 'compiling', since, pid: 77 });
  assert.deepEqual(installStatus({ proc }), { step: 'compiling', since });
  write({ step: 'compiling', since, pid: 78 }); // apagón a mitad de camino
  assert.deepEqual(installStatus({ proc }), { step: 'failed', since });
  fs.writeFileSync(path.join(proc, '77', 'cmdline'), 'otro programa'); // número de proceso reutilizado
  write({ step: 'starting', since, pid: 77 });
  assert.equal(installStatus({ proc }).step, 'failed');
  for (const bad of ['', '{', '{"step":"x"}', JSON.stringify({ step: 'compiling', since: 'ayer', pid: 1 })]) {
    fs.writeFileSync(STATE, bad);
    assert.equal(installStatus({ proc }), null, bad);
  }
  fs.rmSync(STATE);
});

test('pantalla guardada sin contraseña antes de tiempo: al terminar se toma la configuración del instalador', () => {
  const save = (o) => db.prepare("INSERT INTO meta(key, value) VALUES ('telephony_settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(o));
  save({ enabled: false, ariUrl: 'http://127.0.0.1:8088', ariPassword: '', publicHost: '', ringSeconds: 45, recordCalls: true });
  invalidateSettings();
  assert.equal(getSettings().ariPassword, '');
  checkInstall({ step: 'compiling', since });
  const clave = 'x'.repeat(24);
  fs.writeFileSync(TEL, JSON.stringify({ enabled: false, ariUrl: 'http://127.0.0.1:8088', ariUser: 'omniguard', ariPassword: clave, publicHost: '192.168.1.11', soundsDirLocal: '/a', soundsDirAsterisk: '/a' }));
  checkInstall(null);
  const s = getSettings();
  assert.deepEqual([s.ariPassword === clave, s.publicHost, s.ringSeconds, s.recordCalls, s.soundsDirLocal], [true, '192.168.1.11', 45, true, '/a']);
  assert.equal(publicStatus().install, null);

  // Con otro Asterisk o con contraseña propia no se toca nada.
  for (const own of [{ ariUrl: 'http://10.0.0.5:8088', ariPassword: '' }, { ariUrl: 'http://127.0.0.1:8088', ariPassword: 'guardada' }]) {
    save({ enabled: false, publicHost: 'propio', ...own });
    invalidateSettings();
    assert.equal(getSettings().publicHost, 'propio');
  }
});

test('la huella AB:CD:… del instalador se lee en hexadecimal simple, también si ya estaba guardada así', async () => {
  const hex = '0a1b2c3d'.repeat(8);
  const conPuntos = hex.toUpperCase().match(/../g).join(':');
  db.prepare("DELETE FROM meta WHERE key = 'telephony_settings'").run();
  fs.writeFileSync(TEL, JSON.stringify({ enabled: false, ariPassword: 'x'.repeat(24), certFingerprint: conPuntos }));
  invalidateSettings();
  assert.equal(getSettings().certFingerprint, hex);
  assert.equal(await certFingerprint(), hex); // la que compara el intermediario SIP
  fs.rmSync(TEL);
  db.prepare("UPDATE meta SET value = json_set(value, '$.certFingerprint', ?) WHERE key = 'telephony_settings'").run(conPuntos);
  invalidateSettings();
  assert.equal(getSettings().certFingerprint, hex);
});
