// Interfaz: estado del teléfono y URL del SIP en la web.
import test from 'node:test';
import assert from 'node:assert/strict';

const { sipSocketUrl, webPhoneGate, ignoresIncoming, PHONE_LABEL, retryDelayMs, shouldRetry, retryMode, phoneStatusAction, installText, INSTALL_LABEL } = await import('../../shared/phone/phoneState.mjs');

test('URL del SIP: mismo host y puerto que la página', () => {
  assert.equal(sipSocketUrl({ protocol: 'https:', host: 'srv' }, '/sip'), 'wss://srv/sip');
  assert.equal(sipSocketUrl({ protocol: 'https:', host: 'srv:3443' }, '/sip'), 'wss://srv:3443/sip');
  assert.equal(sipSocketUrl({ protocol: 'http:', host: 'localhost:3000' }), 'ws://localhost:3000/sip');
});

test('quién registra en la web', () => {
  assert.equal(webPhoneGate({ secure: false, leader: null }), 'insecure');
  assert.equal(webPhoneGate({ secure: true, leader: null }), 'waiting');
  assert.equal(webPhoneGate({ secure: true, leader: false }), 'othertab');
  assert.equal(webPhoneGate({ secure: true, leader: true }), 'register');
});

test('las pestañas sin teléfono no muestran llamadas; todos los estados tienen texto', () => {
  assert.deepEqual(['insecure', 'othertab', 'off', 'registered', 'connecting', 'failed'].map(ignoresIncoming), [true, true, true, false, false, false]);
  for (const s of ['off', 'noaudio', 'connecting', 'registered', 'failed', 'insecure', 'othertab']) assert.ok(PHONE_LABEL[s], s);
});

test('reintento del registro: espera creciente hasta 60 s y solo si falló', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 50].map(retryDelayMs), [3000, 6000, 12000, 24000, 48000, 60000, 60000]);
  for (const s of ['registered', 'connecting', 'noaudio', 'insecure', 'othertab', 'off']) assert.equal(shouldRetry(s), false, s);
  assert.equal(shouldRetry('failed'), true);
  assert.equal(retryMode(0), 'restart');
  assert.equal(retryMode(1), 'register'); // no se corta una llamada
});

test('telephony:status: reintenta si falló y vuelve a registrar si Asterisk se cayó y volvió', () => {
  const act = (state, connected, wasConnected) => phoneStatusAction({ state, connected, wasConnected });
  assert.equal(act('failed', true, true), 'retry');
  assert.equal(act('failed', false, true), null);
  assert.equal(act('registered', true, false), 'register');
  assert.equal(act('registered', true, true), null);
  assert.equal(act('registered', true, null), null);
  assert.equal(act('noaudio', true, false), null);
});

test('instalación de Asterisk: cada paso tiene su texto, con los minutos que lleva', async () => {
  const { INSTALL_STEPS } = await import('../src/services/telephony/installStatus.js');
  assert.deepEqual(Object.keys(INSTALL_LABEL).sort(), [...INSTALL_STEPS].sort());
  const at = (min) => Date.parse('2026-12-24T20:00:00Z') + min * 60_000;
  const since = '2026-12-24T20:00:00Z';
  assert.equal(installText({ step: 'compiling', since }, at(0.5)), 'Asterisk: compilando…');
  assert.equal(installText({ step: 'compiling', since }, at(12.4)), 'Asterisk: compilando… 12 min');
  assert.equal(installText({ step: 'compiling', since }, at(-3)), 'Asterisk: compilando…'); // reloj del puesto atrasado
  assert.equal(installText({ step: 'failed', since }, at(40)), 'Asterisk: la instalación falló');
  assert.deepEqual([installText(null), installText(undefined), installText({ step: 'otro', since })], [null, null, null]);
});
