// Avisos en vivo sin licencia: ninguna sala read:*, sin avisos operativos; al desbloquear vuelven las salas.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-rt-lock-'));
process.env.DB_FILE = path.join(WORK, 'test.db');
process.env.SESSION_SECRET = 'test-secret-realtime';

const { db, migrate } = await import('../src/db.js');
migrate();
const { bus } = await import('../src/bus.js');
const rt = await import('../src/realtime.js');

after(() => {
  db.close();
  fs.rmSync(WORK, { recursive: true, force: true });
});

test('bloqueo: solo salas personal y de administradores, y solo avisos de licencia y módulos', () => {
  const rooms = new Set(['id-del-socket']);
  const socket = { data: { userId: db.prepare(`SELECT id FROM users WHERE username = 'admin'`).get().id }, rooms, join: (r) => rooms.add(r), leave: (r) => rooms.delete(r) };
  const sent = [];
  rt.__setIoForTests({ sockets: { sockets: new Map([['s', socket]]) }, emit: (e) => sent.push(e), to: () => ({ emit: (e) => sent.push(e) }) });
  const reads = () => [...rooms].filter((r) => r.startsWith('read:')).length;

  bus.emit('license:lock', { locked: true });
  assert.equal(reads(), 0);
  assert.ok(rooms.has(`user:${socket.data.userId}`) && rooms.has('role:admin'));
  rt.emitAll('system:health', {});
  rt.emitAll('telephony:status', {});
  rt.emitToUsers([socket.data.userId], 'alarm:event', {});
  rt.emitAll('license:status', {});
  rt.emitAll('modules:changed', {});
  assert.deepEqual(sent, ['license:status', 'modules:changed']);

  bus.emit('license:lock', { locked: false });
  assert.ok(reads() > 0);
  sent.length = 0;
  rt.emitAll('system:health', {});
  rt.emitToUsers([socket.data.userId], 'alarm:event', {});
  assert.deepEqual(sent, ['system:health', 'alarm:event']);
});
