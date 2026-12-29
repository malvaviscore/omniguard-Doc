// Filtros de auditoría de la interfaz (1.22.1): armado de URL y acumulación de opciones. Lógica pura de shared/auditFilters.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_FILTERS, auditUrl, collectOptions, toOptions } from '../../shared/auditFilters.mjs';

test('auditUrl: omite vacíos y codifica', () => {
  assert.equal(auditUrl(EMPTY_FILTERS), '/api/audit');
  assert.equal(auditUrl(EMPTY_FILTERS, { page: 1, pageSize: 25 }), '/api/audit?page=1&pageSize=25');
  const u = new URL(auditUrl({ from: '2026-12-01', to: '2026-12-22', userId: '3', action: 'login_ok', q: ' cámara & x ' }, { format: 'csv' }), 'http://x');
  assert.deepEqual(Object.fromEntries(u.searchParams), { format: 'csv', from: '2026-12-01', to: '2026-12-22', userId: '3', action: 'login_ok', q: 'cámara & x' });
});

test('collectOptions: acumula y ordena', () => {
  const s = collectOptions({ users: {}, actions: {} }, [{ userId: 2, username: 'zoe', action: 'b', actionText: 'B' }, { userId: null, action: 'a' }]);
  assert.deepEqual(toOptions(s.users), [{ value: '2', label: 'zoe' }]);
  assert.deepEqual(toOptions(s.actions).map((o) => o.value), ['a', 'b']);
});
