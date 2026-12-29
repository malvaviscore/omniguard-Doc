// Interfaz: marca Yoosee, errores de detección, transporte de video y posiciones PTZ.
import test from 'node:test';
import assert from 'node:assert/strict';

const { applyBrand, userEdit, stopAfterOnvif, detectErrorText, transportToSend, transportLabel, ptzPresetsVisible, YOOSEE_GUIDE } = await import('../../shared/components/cameraBrand.mjs');

const empty = { username: '', password: '', onvifPortAdv: '', rtspPortAdv: '' };

test('Yoosee completa los campos vacíos y volver a Automática los deshace', () => {
  const y = applyBrand(empty, 'yoosee');
  assert.deepEqual([y.brand, y.username, y.onvifPortAdv, y.rtspPortAdv], ['yoosee', 'admin', '5000', '554']);
  const back = applyBrand(y, '');
  assert.deepEqual([back.brand, back.username, back.onvifPortAdv, back.rtspPortAdv], ['', '', '', '']);
  assert.equal(YOOSEE_GUIDE.length, 4);
});

test('lo escrito por el usuario no se pisa ni se borra', () => {
  let d = applyBrand({ ...empty, username: 'ana', onvifPortAdv: '8000' }, 'yoosee');
  assert.deepEqual([d.username, d.onvifPortAdv, d.rtspPortAdv], ['ana', '8000', '554']);
  d = applyBrand(d, '');
  assert.deepEqual([d.username, d.onvifPortAdv, d.rtspPortAdv], ['ana', '8000', '']);
  // Reescribir el mismo valor completado lo vuelve del usuario
  d = applyBrand(userEdit(applyBrand(empty, 'yoosee'), 'username', 'admin'), '');
  assert.equal(d.username, 'admin');
});

test('clave rechazada: se conserva el mensaje', () => {
  const auth = { code: 'DETECT_AUTH', message: 'clave' };
  assert.equal(stopAfterOnvif(auth, 'yoosee'), true);
  assert.equal(stopAfterOnvif(auth, ''), false);
  assert.equal(stopAfterOnvif({ code: 'DETECT_NOT_FOUND' }, 'yoosee'), false);
  assert.equal(detectErrorText(auth, { code: 'DETECT_UNREACHABLE', message: 'sin red' }), 'clave');
  assert.equal(detectErrorText({ code: 'DETECT_NOT_FOUND', message: 'a' }, { message: 'b' }), 'b');
});

test('transporte: solo se envía si el usuario lo eligió', () => {
  assert.equal(transportToSend({ rtspTransport: 'udp' }), undefined);
  assert.equal(transportToSend({}), undefined);
  assert.equal(transportToSend({ rtspTransport: 'auto', transportChosen: true }), 'auto');
  assert.equal(transportToSend({ rtspTransport: 'udp', transportChosen: true }), 'udp');
  assert.equal(transportLabel('udp'), 'UDP');
  assert.equal(transportLabel(undefined), 'TCP');
});

test('posiciones PTZ: ocultas solo con ptzPresets false', () => {
  assert.equal(ptzPresetsVisible({ ptzPresets: false }), false);
  assert.equal(ptzPresetsVisible({ ptzPresets: true }), true);
  assert.equal(ptzPresetsVisible({ ptzPresets: null }), true);
  assert.equal(ptzPresetsVisible({}), true);
});
