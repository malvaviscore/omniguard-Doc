// Espera creciente ante intentos fallidos (reloj falso).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoginThrottle } from '../src/services/loginThrottle.js';

const clock = () => {
  let t = 1_000_000;
  return { now: () => t, advance: (s) => (t += s * 1000) };
};

test('cuenta + IP: 3 libres; después 2, 4, 8… s con tope de 5 min; los rechazos no alargan la espera', () => {
  const c = clock();
  const th = createLoginThrottle({ now: c.now });
  const fail = () => th.begin('ana', '10.0.0.1');
  for (let i = 0; i < 3; i++) assert.equal(fail().allowed, true);
  const fourth = fail();
  assert.equal(fourth.allowed, true);
  assert.equal(fourth.enteredWait, 2);
  for (let i = 0; i < 5; i++) assert.deepEqual(fail(), { allowed: false, retryAfterSec: 2 });
  c.advance(2);
  const fifth = fail();
  assert.equal(fifth.allowed, true);
  assert.equal(fifth.enteredWait, 0, 'se avisa una sola vez');
  assert.equal(fail().retryAfterSec, 4);
  let wait = 4;
  for (let i = 0; i < 12; i++) {
    c.advance(wait);
    assert.equal(fail().allowed, true);
    wait = fail().retryAfterSec;
  }
  assert.equal(wait, 300);
  c.advance(15 * 60); // se olvida tras 15 min sin fallos
  assert.equal(fail().allowed, true);
  assert.equal(fail().allowed, true);
});

test('intentos paralelos: se cuentan antes de comprobar la contraseña', () => {
  const th = createLoginThrottle({ now: clock().now });
  const results = Array.from({ length: 20 }, () => th.begin('ana', '10.0.0.1'));
  assert.equal(results.filter((r) => r.allowed).length, 4);
});

test('acertar limpia cuenta + IP; el nombre se normaliza', () => {
  const c = clock();
  const th = createLoginThrottle({ now: c.now });
  for (let i = 0; i < 3; i++) th.begin(' Ana ', '10.0.0.1');
  const ok = th.begin('ANA', '10.0.0.1');
  th.success(ok.ticket);
  for (let i = 0; i < 4; i++) assert.equal(th.begin('ana', '10.0.0.1').allowed, true);
  assert.equal(th.begin('ana', '10.0.0.1').allowed, false);
});

test('cuenta: desde 20 fallos espera corta (tope 30 s), salvo IP donde ya ingresó bien', () => {
  const c = clock();
  const th = createLoginThrottle({ now: c.now });
  th.success(th.begin('admin', '192.168.1.5').ticket);
  for (let i = 0; i < 20; i++) assert.equal(th.begin('admin', `10.0.${i}.1`).allowed, true);
  const blocked = th.begin('admin', '10.9.9.9');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec <= 30);
  assert.equal(th.begin('admin', '192.168.1.5').allowed, true, 'la IP conocida no queda afuera');
  for (let i = 0; i < 15; i++) {
    c.advance(31);
    assert.equal(th.begin('admin', `10.1.${i}.1`).allowed, true, 'nunca es un bloqueo permanente');
  }
  assert.ok(th.begin('admin', '10.2.0.1').retryAfterSec <= 30);
  assert.equal(th.begin('nadie', '10.2.0.1').allowed, true);
});

test('límite de entradas', () => {
  const th = createLoginThrottle({ now: clock().now, maxEntries: 50 });
  for (let i = 0; i < 500; i++) th.begin(`u${i}`, '10.0.0.1');
  assert.ok(th.size().pairs <= 50 && th.size().accounts <= 50);
});
