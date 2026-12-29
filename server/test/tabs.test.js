// Pestañas del shell: transición a cerrado, cálculo tras cerrar (dos cierres seguidos) e incidencias abiertas.
import test from 'node:test';
import assert from 'node:assert/strict';

const { justClosed, closeTab, openIncidents } = await import('../../shared/shell/tabs.mjs');

test('justClosed: solo el paso de no cerrado a cerrado mientras la pestaña está abierta', () => {
  assert.equal(justClosed('active', 'closed'), true);
  assert.equal(justClosed('ack', 'closed'), true);
  assert.equal(justClosed(null, 'closed'), false); // se abrió ya cerrada (historial o «Ver»)
  assert.equal(justClosed(undefined, 'closed'), false);
  assert.equal(justClosed('closed', 'closed'), false);
  assert.equal(justClosed('active', 'ack'), false);
  assert.equal(justClosed('active', undefined), false);
});

test('closeTab: la activa vuelve a la anterior o a Inicio; en segundo plano no cambia la activa', () => {
  const s = { tabs: ['alarms', 'alarm:1', 'alarm:2'], active: 'alarm:1' };
  assert.deepEqual(closeTab(s, 'alarm:1'), { tabs: ['alarms', 'alarm:2'], active: 'alarms' });
  assert.deepEqual(closeTab(s, 'alarm:2'), { tabs: ['alarms', 'alarm:1'], active: 'alarm:1' });
  assert.deepEqual(closeTab({ tabs: ['alarm:1'], active: 'alarm:1' }, 'alarm:1'), { tabs: [], active: 'home' });
  assert.equal(closeTab(s, 'video'), s);
});

test('closeTab: dos cierres en el mismo tick (padre e hijo) no pierden ninguno', () => {
  let s = { tabs: ['alarms', 'alarm:1', 'alarm:2'], active: 'alarm:2' };
  for (const v of ['alarm:2', 'alarm:1']) s = closeTab(s, v);
  assert.deepEqual(s, { tabs: ['alarms'], active: 'alarms' });
});

test('openIncidents cuenta las abiertas', () => {
  assert.equal(openIncidents([{ state: 'open' }, { state: 'closed' }]), 1);
  assert.equal(openIncidents([{ state: 'closed' }]), 0);
  assert.equal(openIncidents([]), 0);
});
