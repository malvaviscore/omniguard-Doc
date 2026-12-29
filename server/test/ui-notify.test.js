// Interfaz: cuándo avisar con el sistema y cómo se agrupan los avisos.
import test from 'node:test';
import assert from 'node:assert/strict';

const { alarmNotifies, shouldNotify, createGrouper } = await import('../../shared/notifications.mjs');

test('alarma nueva con sonido o protocolo', () => {
  const base = { id: 1, state: 'active', status: 'new', sound: { file: 'a.wav', mode: 'loop' } };
  assert.equal(alarmNotifies(base), true);
  assert.equal(alarmNotifies({ ...base, sound: { file: null, mode: 'none' }, protocolId: 3 }), true);
  assert.equal(alarmNotifies({ ...base, sound: { file: 'a.wav', mode: 'none' } }), false);
  assert.equal(alarmNotifies({ ...base, status: 'ack' }), false);
  assert.equal(alarmNotifies({ ...base, state: 'closed' }), false);
  assert.equal(alarmNotifies(null), false);
});

test('solo con la ventana oculta o sin foco, activados y con permiso', () => {
  const on = { enabled: true, permission: 'granted', hidden: true, focused: false };
  assert.equal(shouldNotify(on), true);
  assert.equal(shouldNotify({ ...on, hidden: false }), true);
  assert.equal(shouldNotify({ ...on, hidden: false, focused: true }), false);
  assert.equal(shouldNotify({ ...on, enabled: false }), false);
  assert.equal(shouldNotify({ ...on, permission: 'default' }), false);
});

test('más de 3 en 10 s se agrupan', () => {
  const g = createGrouper();
  assert.deepEqual([0, 1000, 2000].map((t) => g.add(t).grouped), [false, false, false]);
  assert.deepEqual(g.add(3000), { grouped: true, count: 4 });
  assert.deepEqual(g.add(30000), { grouped: false, count: 1 });
});
