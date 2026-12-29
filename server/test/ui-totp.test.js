// Interfaz: cuándo pedir el alta del segundo factor, errores del segundo paso y QR.
import test from 'node:test';
import assert from 'node:assert/strict';

const { needsTotpScreen, totpStepError, safeQr, recoveryFileText } = await import('../../shared/totp.mjs');

const user = (totp) => ({ totp: { enabled: false, required: true, mustSetup: false, ...totp } });

test('pantalla de alta: obligatoria al vencer; con plazo, solo tras ingresar', () => {
  assert.equal(needsTotpScreen(user({}), true), true);
  assert.equal(needsTotpScreen(user({}), false), false);
  assert.equal(needsTotpScreen(user({ mustSetup: true }), false), true);
  assert.equal(needsTotpScreen(user({ required: false }), true), false);
  assert.equal(needsTotpScreen(user({ enabled: true }), true), false);
  assert.equal(needsTotpScreen({}, true), false);
});

test('errores del segundo paso', () => {
  assert.equal(totpStepError({ status: 401, code: 'INVALID_CODE' }).restart, false);
  assert.equal(totpStepError({ status: 401, code: 'CHALLENGE_EXPIRED' }).restart, true);
  assert.match(totpStepError({ status: 429, code: 'TOO_MANY_ATTEMPTS', data: { retryAfterSec: 30 } }).text, /30 segundos/);
  assert.match(totpStepError(new TypeError('Failed to fetch')).text, /contactar/);
});

test('solo se muestra un QR SVG en data:; archivo de códigos', () => {
  assert.equal(safeQr('data:image/svg+xml;base64,PHN2Zz4='), 'data:image/svg+xml;base64,PHN2Zz4=');
  assert.equal(safeQr('<svg onload=x>'), '');
  assert.equal(safeQr('https://example.invalid/a.svg'), '');
  assert.match(recoveryFileText(['aaaa-bbbb'], 'ana'), /ana[\s\S]*aaaa-bbbb/);
});
