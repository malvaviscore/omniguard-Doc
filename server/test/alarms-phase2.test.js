// Fase 2 (paridad con Mission Control): activación manual, estados, propiedad, destinatarios y visibilidad, tiempos de
// respuesta/resolución, vínculos, recordatorios, privilegios por rol e informe. Base temporal (nunca server/data).
// Usa usuarios y roles reales de la base (el usuario simulado se arma con buildUser) y un socket.io falso para ver los avisos.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-alarms2-'));
fs.mkdirSync(WORK, { recursive: true });
const dbFile = path.join(WORK, 'alarms-phase2-test.db');
for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
process.env.DB_FILE = dbFile;
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex');

const { db, migrate } = await import('../src/db.js');
const { default: express } = await import('express');
const { buildUser, loadUser } = await import('../src/middleware.js');
const { alarmsRouter, alarmEventsRouter } = await import('../src/routes/alarms.js');
const { incidentStatesRouter, alarmCategoriesRouter, privilegesRouter, ownershipRequestsRouter } = await import('../src/routes/alarmAdmin.js');
const { protocolsRouter, incidentsRouter } = await import('../src/routes/incidents.js');
const { rolesRouter } = await import('../src/routes/misc.js');
const { default: reportsRouter } = await import('../src/routes/reports.js');
const { default: authRouter } = await import('../src/routes/auth.js');
const { activateAlarm, getEvent, ackEvent } = await import('../src/services/alarms.js');
const { processDueTimers, initAlarmRuntime } = await import('../src/services/alarmOps.js');
const { loadAccess } = await import('../src/perms.js');
const { createToken } = await import('../src/tokens.js');
const { __setIoForTests, userConnected, userDisconnected, connectedUserIds } = await import('../src/realtime.js');
const { bus } = await import('../src/bus.js');
const { PRIVILEGES, PRIVILEGE_KEYS, ALARM_ICONS, ALARM_SOUNDS } = await import('../src/constants.js');
migrate();

// ---- usuarios, roles y socket falso ----
const roleId = (n) => db.prepare('SELECT id FROM roles WHERE name = ?').get(n).id;
const OP = roleId('Operador');
const SUP = roleId('Supervisor');
const ADM = roleId('Administrador');
const U = { admin: db.prepare(`SELECT id FROM users WHERE username = 'admin'`).get().id };
function mkUser(name, role) {
  const id = Number(db.prepare(`INSERT INTO users(username, password_hash, role_id, must_change_password, active, created_at) VALUES (?, NULL, ?, 0, 1, ?)`).run(name, role, new Date().toISOString()).lastInsertRowid);
  db.prepare('INSERT INTO user_roles(user_id, role_id) VALUES (?,?)').run(id, role);
  U[name] = id;
}
for (const n of ['ana', 'bruno', 'luis', 'sofia']) mkUser(n, OP);
mkUser('sup', SUP);

const emitted = [];
__setIoForTests({
  to(rooms) {
    const r = Array.isArray(rooms) ? rooms : [rooms];
    return { emit: (event, payload) => emitted.push({ rooms: r, event, payload }) };
  },
  emit: (event, payload) => emitted.push({ rooms: ['*'], event, payload }),
});
const sent = (event, pred = () => true) => emitted.filter((e) => e.event === event && pred(e));
const toUser = (name) => `user:${U[name]}`;

let server;
let base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const h = req.headers['x-test-user'];
    if (h) req.user = buildUser(loadUser(Number(h)));
    next();
  });
  app.use('/api/auth', authRouter);
  app.use('/api/roles', rolesRouter);
  app.use('/api/alarms', alarmsRouter);
  app.use('/api/alarm-events', alarmEventsRouter);
  app.use('/api/incident-states', incidentStatesRouter);
  app.use('/api/alarm-categories', alarmCategoriesRouter);
  app.use('/api/privileges', privilegesRouter);
  app.use('/api/ownership-requests', ownershipRequestsRouter);
  app.use('/api/protocols', protocolsRouter);
  app.use('/api/incidents', incidentsRouter);
  app.use('/api/reports', reportsRouter);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  initAlarmRuntime();
});
after(() => new Promise((r) => server.close(r)));

async function call(method, url, body, who = 'admin', extraHeaders = {}) {
  const r = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(who ? { 'x-test-user': String(U[who]) } : {}), ...extraHeaders },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* sin JSON */
  }
  return { status: r.status, data, text, headers: r.headers };
}

let seq = 0;
const mkAlarm = async (body = {}) => {
  const r = await call('POST', '/api/alarms', { name: `Alarma F2 ${++seq}`, priority: 3, ...body });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const fire = (alarm, opts = {}) => {
  const r = activateAlarm(alarm.id, { source: 'manual', by: 'admin', userId: U.admin, ...opts });
  assert.ok(r.event, JSON.stringify(r));
  return r.event;
};
const status = (id, to, body = {}, who = 'ana') => call('POST', `/api/alarm-events/${id}/status`, { status: to, ...body }, who);
const get = (id) => getEvent(id);
const iso = () => new Date().toISOString();
const connect = (...names) => names.forEach((n) => userConnected(U[n]));
const disconnectAll = () => {
  for (const id of connectedUserIds()) while (connectedUserIds().includes(id)) userDisconnected(id);
};
/** Cierra todo lo abierto y limpia temporizadores (aísla los escenarios). */
function resetEvents() {
  db.prepare(`UPDATE alarm_events SET state = 'closed', status = 'closed' WHERE state != 'closed'`).run();
  db.prepare('DELETE FROM alarm_event_timers').run();
  db.prepare(`UPDATE ownership_requests SET status = 'cancelled' WHERE status = 'pending'`).run();
  disconnectAll();
  emitted.length = 0;
}
/** Ejecuta `fn` con un privilegio quitado al rol y lo restituye. */
async function withoutPriv(role, key, fn) {
  db.prepare('DELETE FROM role_privileges WHERE role_id = ? AND key = ?').run(role, key);
  try {
    return await fn();
  } finally {
    db.prepare('INSERT OR IGNORE INTO role_privileges(role_id, key) VALUES (?,?)').run(role, key);
  }
}
const idsOf = (list) => list.map((e) => e.id);
const insDevice = (name, group = null) => {
  const id = Number(db.prepare(`INSERT INTO devices(name, mqtt_username, mqtt_password_hash, created_at, category) VALUES (?,?,?,?, 'generic')`).run(name, `f2-${name}`, 'x', iso()).lastInsertRowid);
  if (group) db.prepare('UPDATE devices SET group_id = ? WHERE id = ?').run(group, id);
  return id;
};

// ---------------------------------------------------------------------------------------------------------------------
// Migraciones
// ---------------------------------------------------------------------------------------------------------------------
test('migración: tablas, estados predefinidos, state->status, allow_manual y privilegios (idempotente)', () => {
  for (const t of ['incident_states', 'alarm_categories', 'alarm_event_recipients', 'alarm_event_links', 'alarm_event_reminders', 'alarm_event_timers', 'ownership_requests', 'role_privileges', 'alarm_event_log'])
    assert.ok(db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(t), t);
  assert.deepEqual(db.prepare('SELECT key FROM incident_states WHERE builtin = 1 ORDER BY ord').all().map((s) => s.key), ['new', 'in_progress', 'on_hold', 'resolved', 'closed']);

  // Datos "antiguos": sin status, y alarmas con allow_manual sin migrar.
  const insAlarm = db.prepare(`INSERT INTO alarms(name, priority, trigger_type, created_at, allow_manual) VALUES (?,?,?,?,?)`);
  const aMan = Number(insAlarm.run('Vieja manual', 3, 'manual', iso(), 0).lastInsertRowid);
  const aDev = Number(insAlarm.run('Vieja dispositivo', 3, 'device_status', iso(), 1).lastInsertRowid);
  const insEv = db.prepare(`INSERT INTO alarm_events(alarm_id, state, source, activated_at, ack_at, ack_by, closed_at, closed_by) VALUES (?,?,?,?,?,?,?,?)`);
  const e1 = Number(insEv.run(aMan, 'active', 'manual', iso(), null, null, null, null).lastInsertRowid);
  const e2 = Number(insEv.run(aMan, 'acknowledged', 'manual', iso(), iso(), 'ana', null, null).lastInsertRowid);
  const e3 = Number(insEv.run(aMan, 'closed', 'manual', iso(), iso(), 'ana', iso(), 'ana').lastInsertRowid);
  db.prepare(`DELETE FROM meta WHERE key = 'alarm_manual_v1'`).run();
  migrate();
  assert.equal(db.prepare('SELECT allow_manual AS a FROM alarms WHERE id = ?').get(aMan).a, 1, 'las manuales existentes conservan su uso');
  assert.equal(db.prepare('SELECT allow_manual AS a FROM alarms WHERE id = ?').get(aDev).a, 0);
  assert.deepEqual([e1, e2, e3].map((id) => db.prepare('SELECT status FROM alarm_events WHERE id = ?').get(id).status), ['new', 'in_progress', 'closed']);
  assert.ok(db.prepare('SELECT response_at FROM alarm_events WHERE id = ?').get(e2).response_at, 'response_at = ack_at');
  assert.ok(db.prepare('SELECT resolved_at FROM alarm_events WHERE id = ?').get(e3).resolved_at);
  // El evento antiguo se lee con las claves nuevas
  assert.equal(get(e2).statusName, 'En curso');

  // Segunda y tercera ejecución: no cambian nada (la marca meta evita volver a tocar allow_manual y privilegios)
  db.prepare('UPDATE alarms SET allow_manual = 1 WHERE id = ?').run(aDev);
  db.prepare(`DELETE FROM role_privileges WHERE role_id = ? AND key = 'hold'`).run(OP);
  migrate();
  migrate();
  assert.equal(db.prepare('SELECT allow_manual AS a FROM alarms WHERE id = ?').get(aDev).a, 1);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM role_privileges WHERE role_id = ? AND key = 'hold'`).get(OP).n, 0, 'los privilegios no se vuelven a sembrar');
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM incident_states`).get().n, 5);
  db.prepare(`INSERT INTO role_privileges(role_id, key) VALUES (?, 'hold')`).run(OP);
  db.prepare('DELETE FROM alarm_events WHERE id IN (?,?,?)').run(e1, e2, e3);
  db.prepare('DELETE FROM alarms WHERE id IN (?,?)').run(aMan, aDev);
});

// ---------------------------------------------------------------------------------------------------------------------
// Privilegios
// ---------------------------------------------------------------------------------------------------------------------
test('privilegios: valores por defecto por rol, catálogo, edición solo del Administrador y /auth/me', async () => {
  const keysOf = (name) => loadAccess(U[name]).privileges;
  assert.deepEqual(keysOf('admin'), PRIVILEGE_KEYS, 'el Administrador siempre tiene todos');
  // Fase 3A agrega export_incident y change_profile (Operador, Supervisor, Administrador) y assign_profiles (Supervisor, Administrador).
  const expectOp = ['alarm_manual_trigger', 'take', 'forward', 'link', 'reminders', 'change_priority', 'hold', 'export_incident', 'change_profile', 'make_calls'];
  assert.deepEqual([...keysOf('ana')].sort(), [...expectOp].sort());
  const expectSup = [...expectOp, 'take_override', 'release_override', 'transfer', 'force_resolve', 'force_close', 'view_all_alarms', 'assign_profiles', 'video:playback'];
  assert.deepEqual([...keysOf('sup')].sort(), [...expectSup].sort());
  assert.ok(!keysOf('sup').includes('manage_states'));

  const cat = await call('GET', '/api/privileges', undefined, 'ana');
  assert.equal(cat.status, 200);
  assert.equal(cat.data.length, PRIVILEGES.length);
  assert.ok(cat.data.every((p) => p.name && p.description && Array.isArray(p.defaultRoles)));

  const g = await call('GET', `/api/roles/${OP}/privileges`, undefined, 'admin');
  assert.equal(g.status, 200);
  assert.deepEqual([...g.data.privileges].sort(), [...expectOp].sort());
  assert.equal((await call('GET', `/api/roles/${OP}/privileges`, undefined, 'ana')).status, 403);
  assert.equal((await call('PUT', `/api/roles/${OP}/privileges`, { privileges: [] }, 'sup')).status, 403);
  assert.equal((await call('PUT', `/api/roles/${ADM}/privileges`, { privileges: [] }, 'admin')).status, 409);
  assert.equal((await call('PUT', `/api/roles/${OP}/privileges`, { privileges: ['inventado'] }, 'admin')).status, 400);
  assert.equal((await call('PUT', `/api/roles/${OP}/privileges`, {}, 'admin')).status, 400);
  const put = await call('PUT', `/api/roles/${OP}/privileges`, { privileges: [...expectOp, 'transfer'] }, 'admin');
  assert.equal(put.status, 200);
  assert.ok(keysOf('ana').includes('transfer'));
  assert.ok((await call('GET', '/api/roles', undefined, 'admin')).data.find((r) => r.id === OP).privileges.includes('transfer'));
  await call('PUT', `/api/roles/${OP}/privileges`, { privileges: expectOp }, 'admin');
  assert.ok(!keysOf('ana').includes('transfer'));
  assert.ok(db.prepare(`SELECT 1 FROM audit_log WHERE action = 'role_privileges_updated'`).get());

  // /api/auth/me entrega los privilegios del usuario
  const { token } = createToken(U.ana, 'prueba', 'desktop');
  const me = await call('GET', '/api/auth/me', undefined, null, { Authorization: `Bearer ${token}` });
  assert.equal(me.status, 200);
  assert.deepEqual([...me.data.user.privileges].sort(), [...expectOp].sort());
  assert.deepEqual(me.data.user.roles, ['Operador']);
});

// ---------------------------------------------------------------------------------------------------------------------
// Activación manual (el Operador aún no tiene lectura de alarmas: igual puede activar)
// ---------------------------------------------------------------------------------------------------------------------
test('activación manual: operador, supervisor y administrador; allow_manual; permisos y validaciones', async () => {
  const dev = insDevice('Sensor puerta');
  const a = await mkAlarm({ name: 'Pánico', allowManual: true, icon: 'panic', color: '#ff0000', priority: 5 });
  const noManual = await mkAlarm({ name: 'Solo automática', allowManual: false });
  const off = await mkAlarm({ name: 'Apagada', allowManual: true, enabled: false });
  assert.equal(a.allowManual, true);
  // por omisión: las alarmas manuales nuevas admiten la activación manual; las de dispositivo no
  assert.equal((await mkAlarm({ name: 'Por omisión' })).allowManual, true);
  assert.equal((await mkAlarm({ name: 'Por dispositivo', triggerType: 'device_status', triggerConfig: { deviceId: dev, status: 'offline' } })).allowManual, false);

  assert.equal(loadAccess(U.ana).permissions.alarms, 'none', 'el Operador no lee alarmas por defecto');
  const r = await call('POST', `/api/alarms/${a.id}/trigger`, { comment: 'Llamada de la recepción', deviceId: dev }, 'ana');
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual([r.data.source, r.data.activatedBy, r.data.detail, r.data.deviceId, r.data.status, r.data.state], ['manual', 'ana', 'Llamada de la recepción', dev, 'new', 'active']);
  assert.deepEqual([r.data.icon, r.data.color], ['panic', '#ff0000']);
  const au = JSON.parse(db.prepare(`SELECT detail FROM audit_log WHERE action = 'alarm_manual_trigger' ORDER BY id DESC LIMIT 1`).get().detail);
  assert.deepEqual([au.eventId, au.by, au.comment], [r.data.id, 'ana', 'Llamada de la recepción']);
  // la misma alarma no se duplica
  assert.equal((await call('POST', `/api/alarms/${a.id}/trigger`, {}, 'sup')).status, 409);
  resetEvents();
  assert.equal((await call('POST', `/api/alarms/${a.id}/trigger`, {}, 'sup')).status, 201);
  resetEvents();
  const adm = await call('POST', `/api/alarms/${a.id}/trigger`, { detail: 'texto antiguo' }, 'admin');
  assert.equal(adm.status, 201);
  assert.equal(adm.data.detail, 'texto antiguo', 'detail se acepta como alias de comment');
  resetEvents();
  assert.equal((await call('POST', `/api/alarms/${a.id}/trigger`, {}, 'ana')).data.detail, 'Activación manual');
  resetEvents();

  // errores
  const nm = await call('POST', `/api/alarms/${noManual.id}/trigger`, {}, 'ana');
  assert.equal(nm.status, 403);
  assert.equal(nm.data.error, 'MANUAL_NOT_ALLOWED');
  assert.equal((await call('POST', `/api/alarms/${off.id}/trigger`, {}, 'ana')).data.error, 'DISABLED');
  assert.equal((await call('POST', '/api/alarms/99999/trigger', {}, 'ana')).status, 404);
  assert.equal((await call('POST', `/api/alarms/${a.id}/trigger`, { comment: 'x'.repeat(501) }, 'ana')).status, 400);
  assert.equal((await call('POST', `/api/alarms/${a.id}/trigger`, { comment: 5 }, 'ana')).status, 400);
  assert.equal((await call('POST', `/api/alarms/${a.id}/trigger`, { deviceId: 99999 }, 'ana')).status, 400);
  assert.equal((await call('POST', `/api/alarms/${a.id}/trigger`, { mapId: 99999 }, 'ana')).status, 400);
  assert.equal((await call('POST', `/api/alarms/${a.id}/trigger`, {}, null)).status, 403);
  await withoutPriv(OP, 'alarm_manual_trigger', async () => {
    const x = await call('POST', `/api/alarms/${a.id}/trigger`, {}, 'ana');
    assert.equal(x.status, 403);
    assert.equal(x.data.privilege, 'alarm_manual_trigger');
    assert.deepEqual((await call('GET', '/api/alarms/manual', undefined, 'ana')).data, []);
  });

  // lista de alarmas activables
  const list = (await call('GET', '/api/alarms/manual', undefined, 'ana')).data;
  assert.ok(list.some((x) => x.id === a.id && x.name === 'Pánico' && x.priority === 5 && x.icon === 'panic' && x.color === '#ff0000' && 'category' in x));
  assert.ok(!list.some((x) => x.id === noManual.id || x.id === off.id));
  // el motor (automatizaciones, protocolos, dispositivos) activa cualquier alarma sin permisos de usuario
  const auto = activateAlarm(noManual.id, { source: 'automation', by: 'automatización "x"', detail: 'x' });
  assert.ok(auto.event && !auto.error);
  resetEvents();
});

test('permisos de prueba: Operador y Supervisor leen alarmas', () => {
  for (const r of [OP, SUP]) db.prepare(`UPDATE role_permissions SET level = 'read' WHERE role_id = ? AND module = 'alarms'`).run(r);
  assert.equal(loadAccess(U.ana).permissions.alarms, 'read');
});

// ---------------------------------------------------------------------------------------------------------------------
// Configuración por tipo de alarma
// ---------------------------------------------------------------------------------------------------------------------
test('configuración de alarma: icono, color, sonido, tiempos, categoría, cierre automático y catálogo', async () => {
  const cat = await call('GET', '/api/alarms/catalog', undefined, 'admin');
  assert.deepEqual([cat.data.icons, cat.data.sounds, cat.data.soundModes], [ALARM_ICONS, ALARM_SOUNDS, ['none', 'once', 'loop']]);
  const c = (await call('POST', '/api/alarm-categories', { name: 'Seguridad' })).data;
  const a = await mkAlarm({
    icon: 'fire', color: '#00AA11', sound: { mode: 'loop', file: 'siren' }, categoryId: c.id, autoCloseMinutes: 10, autoOpen: true,
    times: { responseMaxMin: 2, resolutionMinMin: 5, resolutionMaxMin: 60 },
  });
  assert.deepEqual([a.icon, a.color, a.sound, a.categoryId, a.categoryName, a.autoCloseMinutes, a.autoOpen], ['fire', '#00AA11', { mode: 'loop', file: 'siren' }, c.id, 'Seguridad', 10, true]);
  assert.deepEqual(a.times, { responseMaxMin: 2, resolutionMinMin: 5, resolutionMaxMin: 60 });
  assert.equal(a.recipients.mode, 'everyone');
  // PUT parcial conserva lo demás
  const put = await call('PUT', `/api/alarms/${a.id}`, { description: 'x' });
  assert.deepEqual([put.data.icon, put.data.sound.file, put.data.times.resolutionMaxMin, put.data.autoOpen], ['fire', 'siren', 60, true]);
  // limpiar
  const clr = await call('PUT', `/api/alarms/${a.id}`, { icon: null, color: null, sound: null, categoryId: null, autoCloseMinutes: null, times: null, autoOpen: false });
  assert.deepEqual([clr.data.icon, clr.data.color, clr.data.sound, clr.data.categoryId, clr.data.times.resolutionMaxMin], [null, null, { mode: 'none', file: null }, null, null]);
  const bad = (body) => call('POST', '/api/alarms', { name: 'Mala', ...body });
  for (const body of [
    { icon: 'inexistente' }, { color: 'rojo' }, { color: '#fff' }, { sound: { mode: 'loop', file: 'x.mp3' } }, { sound: { mode: 'siempre' } }, { categoryId: 9999 },
    { autoCloseMinutes: 0 }, { autoCloseMinutes: 99999 }, { times: { responseMaxMin: -1 } }, { times: { resolutionMinMin: 30, resolutionMaxMin: 10 } },
    { recipients: { mode: 'raros' } }, { recipients: { mode: 'roles', roleIds: [] } }, { recipients: { mode: 'users', userIds: [99999] } }, { recipients: { mode: 'advanced', rules: [] } },
    { recipients: { mode: 'advanced', rules: [{ userIds: [U.ana], schedule: { days: [], from: '08:00', to: '10:00' } }] } },
    { recipients: { mode: 'advanced', rules: [{ userIds: [U.ana], schedule: { days: [1], from: '8:00', to: '10:00' } }] } },
    { recipients: { mode: 'advanced', rules: [{ userIds: [U.ana], areas: { deviceGroupIds: [9999] } }] } },
    { recipients: { mode: 'everyone', autoAssign: { roleId: 9999 } } },
  ])
    assert.equal((await bad(body)).status, 400, JSON.stringify(body));
  assert.equal((await call('POST', '/api/alarms', { name: 'x', icon: 'fire' }, 'ana')).status, 403, 'el Operador no edita tipos de alarma');
});

test('categorías de alarma: jerarquía, sin ciclos, borrado que reubica', async () => {
  const mk = async (name, parentId) => (await call('POST', '/api/alarm-categories', { name, parentId })).data;
  const a = await mk('Raíz');
  const b = await mk('Hijo', a.id);
  const c = await mk('Nieto', b.id);
  assert.equal(c.path, 'Raíz / Hijo / Nieto');
  assert.equal((await call('POST', '/api/alarm-categories', { name: '' })).status, 400);
  assert.equal((await call('POST', '/api/alarm-categories', { name: 'X', parentId: 9999 })).status, 400);
  assert.equal((await call('PUT', `/api/alarm-categories/${a.id}`, { parentId: a.id })).data.error, 'CYCLE');
  assert.equal((await call('PUT', `/api/alarm-categories/${a.id}`, { parentId: c.id })).data.error, 'CYCLE');
  assert.equal((await call('PUT', `/api/alarm-categories/${c.id}`, { parentId: a.id })).status, 200);
  assert.equal((await call('PUT', '/api/alarm-categories/9999', { name: 'x' })).status, 404);
  const alarm = await mkAlarm({ categoryId: b.id });
  assert.equal((await call('DELETE', `/api/alarm-categories/${b.id}`)).status, 200);
  assert.equal((await call('GET', `/api/alarms/${alarm.id}`)).data.categoryId, null);
  const list = (await call('GET', '/api/alarm-categories', undefined, 'ana')).data;
  assert.equal(list.find((x) => x.id === c.id).parentId, a.id);
  assert.equal((await call('POST', '/api/alarm-categories', { name: 'Y' }, 'ana')).status, 403);
});

// ---------------------------------------------------------------------------------------------------------------------
// Estados
// ---------------------------------------------------------------------------------------------------------------------
test('estados: ack = en curso; transiciones válidas e inválidas; cerrado final', async () => {
  const alarm = await mkAlarm();
  const ev = fire(alarm);
  assert.deepEqual([ev.status, ev.state, ev.statusName], ['new', 'active', 'Nuevo']);
  assert.equal((await status(ev.id, 'new')).data.error, 'INVALID_TRANSITION');
  assert.equal((await status(ev.id, 'inventado')).status, 400);
  assert.equal((await call('POST', `/api/alarm-events/${ev.id}/status`, {}, 'ana')).status, 400);
  assert.equal((await status(ev.id, 'resolved', {}, null)).status, 403);
  const r = await status(ev.id, 'in_progress');
  assert.equal(r.status, 200);
  assert.deepEqual([r.data.status, r.data.state, r.data.ackBy], ['in_progress', 'acknowledged', 'ana']);
  assert.ok(r.data.responseAt && r.data.ackAt);
  assert.equal((await status(ev.id, 'in_progress')).data.error, 'INVALID_TRANSITION');
  assert.equal((await status(ev.id, 'new')).data.error, 'INVALID_TRANSITION');
  assert.equal((await status(ev.id, 'resolved')).status, 200);
  assert.equal(get(ev.id).state, 'acknowledged');
  // resuelto -> en curso (reabrir)
  const re = await status(ev.id, 'in_progress');
  assert.deepEqual([re.status, re.data.resolvedAt], [200, null]);
  assert.equal((await status(ev.id, 'resolved')).status, 200);
  const cl = await status(ev.id, 'closed');
  assert.deepEqual([cl.status, cl.data.status, cl.data.state, cl.data.resolvedBy, cl.data.closedBy], [200, 'closed', 'closed', 'ana', 'ana']);
  assert.equal((await status(ev.id, 'in_progress')).data.error, 'INVALID_TRANSITION');
  assert.equal((await status(ev.id, 'closed')).data.error, 'INVALID_TRANSITION');
  // bitácora y auditoría
  const log = (await call('GET', `/api/alarm-events/${ev.id}/log`, undefined, 'ana')).data;
  assert.ok(log.some((l) => l.type === 'status' && /Resuelto/.test(l.text)) && log.some((l) => /Cerrado/.test(l.text)));
  assert.ok(db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'alarm_event_status'`).get().n >= 4);
  // el ack heredado sigue funcionando
  const ev2 = fire(await mkAlarm());
  const k = await call('POST', `/api/alarm-events/${ev2.id}/ack`, {}, 'ana');
  assert.deepEqual([k.status, k.data.state, k.data.status], [200, 'acknowledged', 'in_progress']);
  assert.equal((await call('POST', `/api/alarm-events/${ev2.id}/ack`, {}, 'ana')).data.error, 'INVALID_STATE');
  // el cierre heredado resuelve y cierra
  const c2 = await call('POST', `/api/alarm-events/${ev2.id}/close`, {}, 'ana');
  assert.deepEqual([c2.status, c2.data.state, c2.data.status], [200, 'closed', 'closed']);
  assert.ok(c2.data.resolvedAt);
  resetEvents();
});

test('en espera: duración 1 min a 480 h, privilegio, vencimiento que vuelve al estado anterior y persistencia', async () => {
  const ev = fire(await mkAlarm());
  await status(ev.id, 'in_progress');
  for (const holdMinutes of [undefined, 0, -5, 28801, 'x', 1.5]) assert.equal((await status(ev.id, 'on_hold', { holdMinutes })).status, 400, String(holdMinutes));
  await withoutPriv(OP, 'hold', async () => assert.equal((await status(ev.id, 'on_hold', { holdMinutes: 5 })).status, 403));
  const h = await status(ev.id, 'on_hold', { holdMinutes: 30, reason: 'Espera al técnico' });
  assert.equal(h.status, 200, JSON.stringify(h.data));
  assert.deepEqual([h.data.status, h.data.holdPrevStatus], ['on_hold', 'in_progress']);
  const dueIn = Date.parse(h.data.holdUntil) - Date.now();
  assert.ok(dueIn > 29 * 60000 && dueIn <= 30 * 60000);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM alarm_event_timers WHERE event_id = ? AND kind = 'hold'`).get(ev.id).n, 1);
  assert.equal(processDueTimers(Date.now() + 10 * 60000), 0, 'aún no vence');
  assert.equal(get(ev.id).status, 'on_hold');
  assert.equal(processDueTimers(Date.now() + 31 * 60000), 1);
  const back = get(ev.id);
  assert.deepEqual([back.status, back.holdUntil, back.state], ['in_progress', null, 'acknowledged']);
  assert.ok((await call('GET', `/api/alarm-events/${ev.id}/log`)).data.some((l) => /Terminó la espera/.test(l.text)));

  // salir de la espera a mano cancela el temporizador
  await status(ev.id, 'on_hold', { holdMinutes: 60 });
  assert.equal((await status(ev.id, 'in_progress')).status, 200);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM alarm_event_timers WHERE event_id = ? AND kind = 'hold'`).get(ev.id).n, 0);

  // sobrevive al reinicio: se reprograma desde la base y los vencidos se procesan al arrancar
  await status(ev.id, 'on_hold', { holdMinutes: 60 });
  initAlarmRuntime();
  assert.equal(get(ev.id).status, 'on_hold');
  db.prepare(`UPDATE alarm_event_timers SET due_at = ? WHERE event_id = ? AND kind = 'hold'`).run(new Date(Date.now() - 1000).toISOString(), ev.id);
  initAlarmRuntime();
  assert.equal(get(ev.id).status, 'in_progress');

  // desde «Nuevo» también se puede poner en espera y vuelve a «En curso» (no se regresa a «Nuevo»)
  const ev2 = fire(await mkAlarm());
  assert.equal((await status(ev2.id, 'on_hold', { holdMinutes: 5 })).status, 200);
  processDueTimers(Date.now() + 6 * 60000);
  assert.equal(get(ev2.id).status, 'in_progress');
  resetEvents();
});

test('resuelto: exige el procedimiento completo salvo force_resolve con motivo; cerrado exige resuelto salvo force_close', async () => {
  const proto = (await call('POST', '/api/protocols', {
    name: 'Proc F2',
    nodes: [
      { key: 'start', type: 'start', text: 'Inicio', x: 0, y: 0 },
      { key: 'a1', type: 'action', text: 'Revisar', x: 0, y: 0 },
      { key: 'end', type: 'end', text: 'Fin', x: 0, y: 0 },
    ],
    edges: [{ from: 'start', to: 'a1', branch: null }, { from: 'a1', to: 'end', branch: null }],
  })).data;
  const alarm = await mkAlarm({ protocolId: proto.id });
  let ev = fire(alarm);
  const url = (id) => `/api/alarm-events/${id}/status`;
  const inc = ev.incidentId;
  // incompleto
  let r = await status(ev.id, 'resolved');
  assert.deepEqual([r.status, r.data.error], [409, 'PROCEDURE_INCOMPLETE']);
  r = await status(ev.id, 'resolved', { force: true, reason: 'x' }, 'ana');
  assert.deepEqual([r.status, r.data.privilege], [403, 'force_resolve']);
  r = await status(ev.id, 'resolved', { force: true }, 'sup');
  assert.deepEqual([r.status, r.data.error], [400, 'REASON_REQUIRED']);
  // no se puede cerrar sin resolver (ni forzando sin permiso ni sin motivo)
  assert.equal((await status(ev.id, 'closed')).data.error, 'INVALID_TRANSITION');
  assert.equal((await status(ev.id, 'closed', { force: true, reason: 'x' }, 'ana')).data.privilege, 'force_close');
  assert.equal((await status(ev.id, 'closed', { force: true }, 'sup')).data.error, 'REASON_REQUIRED');
  r = await status(ev.id, 'resolved', { force: true, reason: 'Falsa alarma confirmada' }, 'sup');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([r.data.status, r.data.resolvedBy, r.data.resolveReason], ['resolved', 'sup', 'Falsa alarma confirmada']);
  // ahora se puede cerrar; la incidencia queda cerrada sin completar con ese motivo
  r = await status(ev.id, 'closed', {}, 'ana');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(get(ev.id).state, 'closed');
  const incRow = (await call('GET', `/api/incidents/${inc}`)).data;
  assert.deepEqual([incRow.state, incRow.closeReason], ['closed', 'Falsa alarma confirmada']);
  resetEvents();

  // completo: resuelve sin forzar
  ev = fire(alarm);
  assert.equal((await call('POST', `/api/incidents/${ev.incidentId}/advance`, { key: 'a1', result: 'done' }, 'admin')).status, 200);
  r = await status(ev.id, 'resolved', {}, 'ana');
  assert.deepEqual([r.status, r.data.status, r.data.resolveReason], [200, 'resolved', null]);
  assert.equal((await status(ev.id, 'closed', {}, 'ana')).status, 200);
  assert.equal((await call('GET', `/api/incidents/${ev.incidentId}`)).data.closeReason, null);
  resetEvents();

  // cierre forzado directo (sin resolver) con motivo: queda registrado y no marca resuelto
  ev = fire(alarm);
  r = await status(ev.id, 'closed', { force: true, reason: 'Cierre administrativo' }, 'sup');
  assert.deepEqual([r.status, r.data.status, r.data.closeReason, r.data.resolvedAt], [200, 'closed', 'Cierre administrativo', null]);
  assert.equal((await call('GET', `/api/incidents/${ev.incidentId}`)).data.closeReason, 'Cierre administrativo');
  // sin procedimiento: cierre forzado de un evento simple guarda el motivo
  const ev3 = fire(await mkAlarm());
  r = await status(ev3.id, 'closed', { force: true, reason: 'Duplicada' }, 'sup');
  assert.deepEqual([r.status, r.data.closeReason, r.data.resolvedAt], [200, 'Duplicada', null]);
  // el cierre heredado con force exige el privilegio force_close
  const ev4 = fire(alarm);
  const legacy = await call('POST', `/api/alarm-events/${ev4.id}/close`, { force: true, reason: 'x' }, 'ana');
  assert.deepEqual([legacy.status, legacy.data.privilege], [403, 'force_close']);
  assert.equal((await call('POST', `/api/alarm-events/${ev4.id}/close`, { force: true, reason: 'x' }, 'sup')).status, 200);
  assert.equal((await call('POST', `/api/alarm-events/${fire(alarm).id}/close`, {}, 'ana')).data.error, 'FLOW_INCOMPLETE');
  resetEvents();
  void url;
});

test('cierre por el procedimiento (fin con closeAlarm): queda resuelto y cerrado por «protocolo»', async () => {
  const proto = (await call('POST', '/api/protocols', {
    name: 'Cierra solo',
    nodes: [
      { key: 'start', type: 'start', text: 'Inicio', x: 0, y: 0 },
      { key: 'a1', type: 'action', text: 'Revisar', x: 0, y: 0 },
      { key: 'end', type: 'end', text: 'Fin', x: 0, y: 0, config: { closeAlarm: true } },
    ],
    edges: [{ from: 'start', to: 'a1', branch: null }, { from: 'a1', to: 'end', branch: null }],
  })).data;
  const ev = fire(await mkAlarm({ protocolId: proto.id }));
  assert.equal(get(ev.id).status, 'new');
  assert.equal((await call('POST', `/api/incidents/${ev.incidentId}/advance`, { key: 'a1', result: 'done' }, 'ana')).status, 200);
  const done = get(ev.id);
  assert.deepEqual([done.status, done.state, done.resolvedBy], ['closed', 'closed', 'protocolo']);
  assert.ok(done.resolvedAt && done.closedAt);
  const log = (await call('GET', `/api/alarm-events/${ev.id}/log`)).data.map((l) => l.text);
  assert.ok(log.includes('Resuelto por el protocolo') && log.includes('Cerrado por el protocolo'));
});

test('espera del procedimiento por estado: acepta in_progress, acknowledged (alias), on_hold, resolved y closed', async () => {
  const mk = async (state) =>
    (await call('POST', '/api/protocols', {
      name: `Espera ${state} ${++seq}`,
      nodes: [
        { key: 'start', type: 'start', text: 'Inicio', x: 0, y: 0 },
        { key: 'w', type: 'wait', text: 'Esperar', x: 0, y: 0, config: { mode: 'state', state } },
        { key: 'a', type: 'action', text: 'Después', x: 0, y: 0 },
        { key: 'end', type: 'end', text: 'Fin', x: 0, y: 0 },
      ],
      edges: [{ from: 'start', to: 'w', branch: null }, { from: 'w', to: 'a', branch: null }, { from: 'a', to: 'end', branch: null }],
    }));
  const active = async (id) => (await call('GET', `/api/incidents/${id}`)).data.activeKeys;
  for (const s of ['in_progress', 'acknowledged']) {
    const p = await mk(s);
    assert.equal(p.status, 201, JSON.stringify(p.data));
    const ev = fire(await mkAlarm({ protocolId: p.data.id }));
    assert.deepEqual(await active(ev.incidentId), ['w']);
    await status(ev.id, 'in_progress');
    assert.deepEqual(await active(ev.incidentId), ['a'], s);
  }
  const ph = await mk('on_hold');
  const evh = fire(await mkAlarm({ protocolId: ph.data.id }));
  await status(evh.id, 'in_progress');
  assert.deepEqual(await active(evh.incidentId), ['w'], 'en curso no cumple la espera por «en espera»');
  await status(evh.id, 'on_hold', { holdMinutes: 10 });
  assert.deepEqual(await active(evh.incidentId), ['a']);
  const pr = await mk('resolved');
  const evr = fire(await mkAlarm({ protocolId: pr.data.id }));
  await status(evr.id, 'in_progress');
  assert.deepEqual(await active(evr.incidentId), ['w']);
  await status(evr.id, 'resolved', { force: true, reason: 'Prueba' }, 'sup');
  assert.deepEqual(await active(evr.incidentId), ['a']);
  assert.equal((await mk('inventado')).status, 400);
  // el estado personalizado debe existir
  assert.equal((await call('POST', '/api/incident-states', { key: 'esperando', name: 'Esperando' })).status, 201);
  assert.equal((await mk('esperando')).status, 201);
  assert.equal((await call('DELETE', '/api/incident-states/esperando')).status, 200);
  resetEvents();
});

test('estados personalizados: CRUD, claves protegidas, transiciones por accepted_from y roles permitidos', async () => {
  const list = (await call('GET', '/api/incident-states', undefined, 'ana')).data;
  assert.deepEqual(list.map((s) => s.key), ['new', 'in_progress', 'on_hold', 'resolved', 'closed']);
  assert.ok(list.every((s) => s.builtin && s.allowedRoles === null && Array.isArray(s.acceptedFrom)));
  assert.equal((await call('POST', '/api/incident-states', { key: 'x1', name: 'X' }, 'ana')).status, 403);
  await withoutPriv(SUP, 'manage_states', async () => assert.equal((await call('POST', '/api/incident-states', { key: 'x1', name: 'X' }, 'sup')).status, 403));
  for (const body of [{ key: 'Mala Clave', name: 'x' }, { key: 'a', name: 'x' }, { key: 'ok_key', name: '' }, { key: 'ok_key', name: 'x', color: 'rojo' }, { key: 'ok_key', name: 'x', acceptedFrom: ['inexistente'] }, { key: 'ok_key', name: 'x', acceptedFrom: ['closed'] }, { key: 'ok_key', name: 'x', allowedRoles: [9999] }])
    assert.equal((await call('POST', '/api/incident-states', body)).status, 400, JSON.stringify(body));
  assert.equal((await call('POST', '/api/incident-states', { key: 'new', name: 'Otro' })).status, 409);
  const s = await call('POST', '/api/incident-states', { key: 'esperando_policia', name: 'Esperando a la policía', color: '#8e24aa', acceptedFrom: ['in_progress'], allowedRoles: [SUP] });
  assert.equal(s.status, 201, JSON.stringify(s.data));
  assert.deepEqual([s.data.builtin, s.data.acceptedFrom, s.data.allowedRoles], [false, ['in_progress'], [SUP]]);

  const ev = fire(await mkAlarm());
  // «Nuevo» pasa a cualquiera, pero el rol debe estar permitido
  assert.equal((await status(ev.id, 'esperando_policia', {}, 'ana')).status, 403);
  await status(ev.id, 'in_progress', {}, 'ana');
  const go = await status(ev.id, 'esperando_policia', {}, 'sup');
  assert.deepEqual([go.status, go.data.status, go.data.statusName, go.data.statusColor, go.data.state], [200, 'esperando_policia', 'Esperando a la policía', '#8e24aa', 'acknowledged']);
  // desde el personalizado se llega a los predefinidos
  assert.equal((await status(ev.id, 'resolved', {}, 'ana')).status, 200);
  // desde resuelto no se llega al personalizado (accepted_from solo admite en curso)
  assert.equal((await status(ev.id, 'esperando_policia', {}, 'sup')).data.error, 'INVALID_TRANSITION');
  // en uso: no se puede eliminar
  await status(ev.id, 'in_progress', {}, 'ana');
  await status(ev.id, 'esperando_policia', {}, 'sup');
  assert.equal((await call('DELETE', '/api/incident-states/esperando_policia')).data.error, 'IN_USE');
  // edición: nombre y color, no la clave; los predefinidos no se borran ni cambian de clave
  const up = await call('PUT', '/api/incident-states/esperando_policia', { name: 'En espera de policía', color: '#000000', allowedRoles: null });
  assert.deepEqual([up.status, up.data.name, up.data.allowedRoles], [200, 'En espera de policía', null]);
  assert.equal((await call('PUT', '/api/incident-states/esperando_policia', { key: 'otra' })).status, 400);
  assert.equal((await call('PUT', '/api/incident-states/in_progress', { name: 'En proceso', color: '#112233' })).data.name, 'En proceso');
  await call('PUT', '/api/incident-states/in_progress', { name: 'En curso', color: '#1976d2' });
  assert.equal((await call('PUT', '/api/incident-states/in_progress', { key: 'otra' })).status, 400);
  assert.equal((await call('DELETE', '/api/incident-states/closed')).data.error, 'BUILTIN');
  assert.equal((await call('DELETE', '/api/incident-states/nada')).status, 404);
  await status(ev.id, 'resolved', {}, 'ana');
  await status(ev.id, 'closed', {}, 'ana');
  assert.equal((await call('DELETE', '/api/incident-states/esperando_policia')).status, 200);
  // un evento cerrado con ese estado antiguo se sigue leyendo
  assert.equal(get(ev.id).status, 'closed');
  assert.ok(db.prepare(`SELECT 1 FROM audit_log WHERE action = 'incident_state_changed'`).get());
  resetEvents();
});

// ---------------------------------------------------------------------------------------------------------------------
// Propiedad
// ---------------------------------------------------------------------------------------------------------------------
test('propiedad: tomar (libre), consentimiento aceptado/rechazado/15 s, override, liberar', async () => {
  resetEvents();
  const ev = fire(await mkAlarm());
  const id = ev.id;
  const take = (who, body = {}) => call('POST', `/api/alarm-events/${id}/take`, body, who);
  let r = await take('ana');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([r.data.ownerUserId, r.data.ownerName, r.data.status], [U.ana, 'ana', 'in_progress']);
  assert.ok(r.data.ownerSince);
  assert.equal((await take('ana')).status, 200, 'tomar lo propio es inocuo');
  await withoutPriv(OP, 'take', async () => assert.equal((await take('bruno')).status, 403));

  // bruno pide tomarlo: solicitud de consentimiento a ana (202)
  emitted.length = 0;
  const t0 = Date.now();
  r = await take('bruno');
  assert.equal(r.status, 202, JSON.stringify(r.data));
  const { requestId, expiresAt } = r.data;
  assert.ok(Date.parse(expiresAt) - t0 > 13000 && Date.parse(expiresAt) - t0 <= 15500, 'expira a los 15 s');
  const req = sent('ownership:request');
  assert.equal(req.length, 1);
  assert.deepEqual(req[0].rooms, [toUser('ana')]);
  assert.deepEqual([req[0].payload.requestId, req[0].payload.eventId, req[0].payload.from.username, req[0].payload.to.username, req[0].payload.expiresAt], [requestId, id, 'ana', 'bruno', expiresAt]);
  assert.equal(get(id).ownerUserId, U.ana, 'sigue siendo de ana mientras no responde');
  assert.equal((await take('sofia')).data.error, 'REQUEST_PENDING');
  // solo el dueño responde
  assert.equal((await call('POST', `/api/ownership-requests/${requestId}`, { accept: true }, 'bruno')).status, 403);
  assert.equal((await call('POST', `/api/ownership-requests/${requestId}`, { accept: 'si' }, 'ana')).status, 400);
  assert.equal((await call('GET', '/api/ownership-requests/pending', undefined, 'ana')).data[0].requestId, requestId);
  // rechaza
  emitted.length = 0;
  r = await call('POST', `/api/ownership-requests/${requestId}`, { accept: false }, 'ana');
  assert.deepEqual([r.status, r.data.result, r.data.transferred], [200, 'rejected', false]);
  assert.equal(get(id).ownerUserId, U.ana);
  const res1 = sent('ownership:result');
  assert.equal(res1.length, 1);
  assert.deepEqual(new Set(res1[0].rooms), new Set([toUser('ana'), toUser('bruno')]));
  assert.equal((await call('POST', `/api/ownership-requests/${requestId}`, { accept: true }, 'ana')).data.error, 'REQUEST_CLOSED');
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM alarm_event_timers WHERE kind = 'ownership'`).get().n, 0);

  // acepta
  r = await take('bruno');
  r = await call('POST', `/api/ownership-requests/${r.data.requestId}`, { accept: true }, 'ana');
  assert.deepEqual([r.data.result, r.data.transferred, r.data.owner.username], ['accepted', true, 'bruno']);
  assert.equal(get(id).ownerUserId, U.bruno);

  // sin respuesta en 15 s: se transfiere (comportamiento Mission Control)
  emitted.length = 0;
  r = await take('sofia');
  assert.equal(r.status, 202);
  assert.equal(processDueTimers(Date.now() + 10000), 0);
  assert.equal(get(id).ownerUserId, U.bruno);
  assert.equal(processDueTimers(Date.now() + 16000), 1);
  assert.equal(get(id).ownerUserId, U.sofia);
  const to = sent('ownership:result')[0].payload;
  assert.deepEqual([to.result, to.transferred, to.owner.username], ['timeout', true, 'sofia']);

  // override: requiere take_override
  assert.equal((await take('ana', { force: true })).status, 403);
  r = await take('sup', { force: true });
  assert.deepEqual([r.status, r.data.ownerUserId], [200, U.sup]);
  assert.ok(sent('ownership:result').some((e) => e.payload.result === 'forced' && e.rooms.includes(toUser('sofia'))));

  // liberar: el dueño, o de otro con release_override
  assert.equal((await call('POST', `/api/alarm-events/${id}/release`, {}, 'ana')).data.privilege, 'release_override');
  r = await call('POST', `/api/alarm-events/${id}/release`, {}, 'sup');
  assert.deepEqual([r.status, r.data.ownerUserId], [200, null]);
  assert.equal((await call('POST', `/api/alarm-events/${id}/release`, {}, 'sup')).data.error, 'NO_OWNER');
  await take('ana');
  assert.equal((await call('POST', `/api/alarm-events/${id}/release`, {}, 'sup')).status, 200, 'release_override');
  await take('ana');
  assert.equal((await call('POST', `/api/alarm-events/${id}/release`, {}, 'ana')).status, 200);
  const log = (await call('GET', `/api/alarm-events/${id}/log`)).data.map((l) => l.text).join('|');
  assert.match(log, /ana tomó el incidente/);
  assert.match(log, /el dueño no respondió en 15 s/);
  assert.ok(db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'alarm_event_owner'`).get().n >= 8);
  resetEvents();
});

test('propiedad: reenviar y transferir (usuario directo, rol, con consentimiento aceptado/rechazado/sin respuesta)', async () => {
  const ev = fire(await mkAlarm());
  const id = ev.id;
  await call('POST', `/api/alarm-events/${id}/take`, {}, 'ana');
  // reenviar: agrega destinatarios sin cambiar el dueño
  const fw = (body, who = 'ana') => call('POST', `/api/alarm-events/${id}/forward`, body, who);
  assert.equal((await fw({})).status, 400);
  assert.equal((await fw({ userIds: [99999] })).status, 400);
  assert.equal((await fw({ roleIds: [99999] })).status, 400);
  await withoutPriv(OP, 'forward', async () => assert.equal((await fw({ userIds: [U.luis] })).status, 403));
  let r = await fw({ userIds: [U.luis], roleIds: [SUP] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.ownerUserId, U.ana);
  assert.deepEqual(db.prepare(`SELECT user_id, role_id, via FROM alarm_event_recipients WHERE event_id = ? ORDER BY id`).all(id), [
    { user_id: U.luis, role_id: null, via: 'forward' }, { user_id: null, role_id: SUP, via: 'forward' },
  ]);
  await fw({ userIds: [U.luis] });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM alarm_event_recipients WHERE event_id = ?').get(id).n, 2, 'sin duplicados');

  // transferir: privilegio 'transfer' (Supervisor y Administrador)
  const tr = (body, who = 'sup') => call('POST', `/api/alarm-events/${id}/transfer`, body, who);
  assert.equal((await tr({ userId: U.bruno }, 'ana')).data.privilege, 'transfer');
  for (const body of [{}, { userId: U.bruno, roleId: OP }, { userId: 99999 }, { roleId: 99999 }, { roleId: OP, consent: true }, { userId: U.ana }])
    assert.equal((await tr(body)).status, 400, JSON.stringify(body));
  r = await tr({ userId: U.bruno });
  assert.deepEqual([r.status, r.data.ownerUserId], [200, U.bruno]);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM alarm_event_recipients WHERE event_id = ? AND user_id = ? AND via = 'transfer'`).get(id, U.bruno).n, 1);
  // a un rol: queda sin dueño pero visible para ese rol
  r = await tr({ roleId: OP });
  assert.deepEqual([r.status, r.data.ownerUserId], [200, null]);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM alarm_event_recipients WHERE event_id = ? AND role_id = ? AND via = 'transfer'`).get(id, OP).n, 1);

  // con consentimiento
  emitted.length = 0;
  r = await tr({ userId: U.sofia, consent: true });
  assert.equal(r.status, 202, JSON.stringify(r.data));
  const q = sent('ownership:request')[0];
  assert.deepEqual([q.rooms, q.payload.kind, q.payload.to.username], [[toUser('sofia')], 'transfer', 'sofia'], 'se le pregunta al destinatario');
  assert.equal(get(id).ownerUserId, null);
  r = await call('POST', `/api/ownership-requests/${r.data.requestId}`, { accept: false }, 'sofia');
  assert.deepEqual([r.data.result, r.data.transferred], ['rejected', false]);
  assert.equal(get(id).ownerUserId, null);
  r = await tr({ userId: U.sofia, consent: true });
  assert.equal((await call('POST', `/api/ownership-requests/${r.data.requestId}`, { accept: true }, 'ana')).status, 403, 'solo el destinatario responde');
  processDueTimers(Date.now() + 16000);
  assert.equal(get(id).ownerUserId, null, 'sin respuesta no se transfiere');
  assert.equal(sent('ownership:result').at(-1).payload.result, 'timeout');
  assert.equal(sent('ownership:result').at(-1).payload.transferred, false);
  r = await tr({ userId: U.sofia, consent: true });
  r = await call('POST', `/api/ownership-requests/${r.data.requestId}`, { accept: true }, 'sofia');
  assert.deepEqual([r.data.result, r.data.transferred, get(id).ownerUserId], ['accepted', true, U.sofia]);
  // cerrar el evento cancela solicitudes pendientes
  const p = await tr({ userId: U.luis, consent: true });
  assert.equal(p.status, 202);
  await call('POST', `/api/alarm-events/${id}/close`, {}, 'sup');
  assert.equal(db.prepare('SELECT status FROM ownership_requests WHERE id = ?').get(p.data.requestId).status, 'cancelled');
  assert.equal((await call('POST', `/api/alarm-events/${id}/take`, {}, 'ana')).status, 409, 'cerrado');
  resetEvents();
});

// ---------------------------------------------------------------------------------------------------------------------
// Destinatarios y visibilidad
// ---------------------------------------------------------------------------------------------------------------------
test('destinatarios: todos (compatibilidad), roles y usuarios; visibilidad en listados, detalle y sockets', async () => {
  resetEvents();
  const open = fire(await mkAlarm({ name: 'Para todos' }));
  assert.equal(open.visibleAll, true);
  const byRole = fire(await mkAlarm({ name: 'Solo supervisores', recipients: { mode: 'roles', roleIds: [SUP] } }));
  const byUser = fire(await mkAlarm({ name: 'Solo luis', recipients: { mode: 'users', userIds: [U.luis] } }));
  assert.equal(byRole.visibleAll, false);
  assert.deepEqual(db.prepare('SELECT user_id, role_id, via FROM alarm_event_recipients WHERE event_id = ?').all(byRole.id), [{ user_id: null, role_id: SUP, via: 'dispatch' }]);
  const active = async (who) => idsOf((await call('GET', '/api/alarm-events/active', undefined, who)).data);
  assert.deepEqual((await active('ana')).sort(), [open.id].sort());
  assert.deepEqual((await active('luis')).sort(), [open.id, byUser.id].sort());
  assert.deepEqual((await active('sup')).sort(), [open.id, byRole.id, byUser.id].sort(), 'view_all_alarms ve todo');
  assert.deepEqual((await active('admin')).sort(), [open.id, byRole.id, byUser.id].sort());
  // detalle, contexto, bitácora y acciones: 404 para quien no lo ve
  for (const p of ['', '/context', '/log', '/links']) assert.equal((await call('GET', `/api/alarm-events/${byRole.id}${p}`, undefined, 'ana')).status, 404, p);
  assert.equal((await call('GET', `/api/alarm-events/${byRole.id}/context`, undefined, 'sup')).status, 200);
  assert.equal((await call('POST', `/api/alarm-events/${byRole.id}/take`, {}, 'ana')).status, 404);
  assert.equal((await call('POST', `/api/alarm-events/${byUser.id}/ack`, {}, 'ana')).status, 404);
  assert.equal((await call('GET', `/api/alarm-events/${byUser.id}`, undefined, 'luis')).status, 200);
  const hist = async (who) => idsOf((await call('GET', '/api/alarm-events/history?limit=500', undefined, who)).data);
  assert.ok(!(await hist('ana')).includes(byUser.id) && (await hist('luis')).includes(byUser.id) && (await hist('sup')).includes(byUser.id));
  // el dueño ve lo que toma; un reenvío lo hace visible
  assert.equal((await call('POST', `/api/alarm-events/${byRole.id}/take`, {}, 'sup')).status, 200);
  assert.equal((await call('POST', `/api/alarm-events/${byRole.id}/forward`, { userIds: [U.ana] }, 'sup')).status, 200);
  assert.ok((await active('ana')).includes(byRole.id));
  // sockets: solo a quienes lo ven (salas por usuario); lo abierto a todos va a la sala del módulo
  emitted.length = 0;
  const open2 = fire(await mkAlarm({ name: 'Otra para todos' }));
  const e1 = sent('alarm:event', (e) => e.payload.id === open2.id);
  assert.deepEqual(e1[0].rooms, ['read:alarms']);
  emitted.length = 0;
  const priv = fire(await mkAlarm({ name: 'Privada', recipients: { mode: 'users', userIds: [U.bruno] } }));
  const e2 = sent('alarm:event', (e) => e.payload.id === priv.id);
  assert.equal(e2.length, 1);
  const rooms = new Set(e2[0].rooms);
  assert.ok(rooms.has(toUser('bruno')) && rooms.has(toUser('sup')) && rooms.has(`user:${U.admin}`), 'destinatario y view_all');
  assert.ok(!rooms.has(toUser('ana')) && !rooms.has(toUser('luis')) && !e2[0].rooms.includes('read:alarms'));
  // al cambiar de dueño, el dueño anterior recibe la actualización (para que lo quite)
  await call('POST', `/api/alarm-events/${priv.id}/take`, {}, 'bruno');
  emitted.length = 0;
  await call('POST', `/api/alarm-events/${priv.id}/transfer`, { userId: U.luis }, 'sup');
  assert.ok(new Set(sent('alarm:event').at(-1).rooms).has(toUser('luis')));
  resetEvents();
});

test('destinatarios avanzados: áreas (grupo de dispositivos y mapa), horario, respaldo', async () => {
  resetEvents();
  const g1 = Number(db.prepare(`INSERT INTO device_groups(name, created_at) VALUES ('Norte F2', ?)`).run(iso()).lastInsertRowid);
  const g2 = Number(db.prepare(`INSERT INTO device_groups(name, created_at) VALUES ('Sur F2', ?)`).run(iso()).lastInsertRowid);
  const map1 = Number(db.prepare(`INSERT INTO maps(name, image_file, image_mime, width, height, created_at, updated_at) VALUES ('Piso F2','x.png','image/png',10,10,?,?)`).run(iso(), iso()).lastInsertRowid);
  const dN = insDevice('Puerta norte', g1);
  const dS = insDevice('Puerta sur', g2);
  const dM = insDevice('Puerta del mapa');
  const dX = insDevice('Puerta suelta');
  db.prepare(`INSERT INTO map_items(map_id, kind, ref_id, x, y) VALUES (?, 'device', ?, 1, 1)`).run(map1, dM);
  const day = new Date().getDay();
  const alarm = await mkAlarm({
    name: 'Avanzada',
    recipients: {
      mode: 'advanced',
      rules: [
        { areas: { deviceGroupIds: [g1] }, schedule: { days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '23:59' }, userIds: [U.ana] },
        { areas: { deviceGroupIds: [g2] }, userIds: [U.bruno] },
        { areas: { mapIds: [map1] }, roleIds: [], userIds: [U.luis] },
        { schedule: { days: [(day + 1) % 7], from: '00:00', to: '23:59' }, userIds: [U.sofia] },
      ],
      fallback: { userIds: [U.sofia] },
    },
  });
  const who = async (deviceId, mapId) => {
    const ev = fire(alarm, { deviceId, mapId });
    const users = db.prepare('SELECT user_id FROM alarm_event_recipients WHERE event_id = ? ORDER BY user_id').all(ev.id).map((r) => r.user_id);
    await call('POST', `/api/alarm-events/${ev.id}/close`, {}, 'admin');
    return users;
  };
  assert.deepEqual(await who(dN), [U.ana], 'grupo + horario vigente');
  assert.deepEqual(await who(dS), [U.bruno], 'grupo sin horario');
  assert.deepEqual(await who(dM), [U.luis], 'el dispositivo está en el mapa');
  assert.deepEqual(await who(dX, map1), [U.luis], 'mapa indicado en la activación');
  assert.deepEqual(await who(dX), [U.sofia], 'ninguna regla: respaldo (la regla de mañana no aplica hoy)');
  assert.deepEqual(await who(null), [U.sofia], 'sin dispositivo no coincide ninguna área');
  // el horario fuera de ventana excluye la regla
  const off = await mkAlarm({ name: 'Fuera de horario', recipients: { mode: 'advanced', rules: [{ schedule: { days: [(day + 3) % 7], from: '00:00', to: '23:59' }, userIds: [U.ana] }], fallback: { userIds: [U.luis] } } });
  const ev = fire(off);
  assert.deepEqual(db.prepare('SELECT user_id FROM alarm_event_recipients WHERE event_id = ?').all(ev.id).map((r) => r.user_id), [U.luis]);
  // visibles para el destinatario del área
  const ev2 = fire(alarm, { deviceId: dN });
  assert.ok(idsOf((await call('GET', '/api/alarm-events/active', undefined, 'ana')).data).includes(ev2.id));
  assert.ok(!idsOf((await call('GET', '/api/alarm-events/active', undefined, 'bruno')).data).includes(ev2.id));
  resetEvents();
});

test('destinatarios: solo disponibles (conectados) y respaldo', async () => {
  resetEvents();
  const alarm = await mkAlarm({ name: 'Solo conectados', recipients: { mode: 'roles', roleIds: [OP], onlyAvailable: true, fallback: { userIds: [U.sup] } } });
  const rows = (id) => db.prepare('SELECT user_id, role_id FROM alarm_event_recipients WHERE event_id = ? ORDER BY id').all(id);
  // nadie conectado: se usan todos los resueltos (el rol completo)
  let ev = fire(alarm);
  assert.deepEqual(rows(ev.id), [{ user_id: null, role_id: OP }]);
  await call('POST', `/api/alarm-events/${ev.id}/close`, {}, 'admin');
  // conectados ana y luis: solo ellos
  connect('luis', 'ana');
  ev = fire(alarm);
  assert.deepEqual(rows(ev.id).map((r) => r.user_id).sort(), [U.ana, U.luis].sort());
  assert.ok(!idsOf((await call('GET', '/api/alarm-events/active', undefined, 'bruno')).data).includes(ev.id));
  assert.ok(idsOf((await call('GET', '/api/alarm-events/active', undefined, 'ana')).data).includes(ev.id));
  await call('POST', `/api/alarm-events/${ev.id}/close`, {}, 'admin');
  disconnectAll();
  // rol sin usuarios: respaldo
  const vacio = Number(db.prepare(`INSERT INTO roles(name) VALUES ('Sin personas F2')`).run().lastInsertRowid);
  const fb = await mkAlarm({ name: 'Con respaldo', recipients: { mode: 'roles', roleIds: [vacio], fallback: { userIds: [U.sofia], roleIds: [] } } });
  ev = fire(fb);
  assert.deepEqual(rows(ev.id).map((r) => r.user_id), [U.sofia]);
  // sin resueltos ni respaldo: solo ven los 'view_all_alarms'
  const nada = await mkAlarm({ name: 'Sin nadie', recipients: { mode: 'roles', roleIds: [vacio] } });
  ev = fire(nada);
  assert.equal(rows(ev.id).length, 0);
  assert.ok(!idsOf((await call('GET', '/api/alarm-events/active', undefined, 'ana')).data).includes(ev.id));
  assert.ok(idsOf((await call('GET', '/api/alarm-events/active', undefined, 'sup')).data).includes(ev.id));
  resetEvents();
});

test('asignación automática: primer conectado del rol, en orden de conexión, que no tenga otra alarma tomada', async () => {
  resetEvents();
  connect('sofia', 'ana', 'bruno');
  assert.deepEqual(connectedUserIds(), [U.sofia, U.ana, U.bruno]);
  const mk = () => mkAlarm({ recipients: { mode: 'everyone', autoAssign: { roleId: OP } } });
  const e1 = fire(await mk());
  assert.deepEqual([get(e1.id).ownerUserId, get(e1.id).status], [U.sofia, 'new'], 'autoAssign asigna el dueño pero no abre el incidente');
  const e2 = fire(await mk());
  assert.equal(get(e2.id).ownerUserId, U.ana, 'sofia ya tiene una tomada');
  const e3 = fire(await mk());
  assert.equal(get(e3.id).ownerUserId, U.bruno);
  const e4 = fire(await mk());
  assert.equal(get(e4.id).ownerUserId, null, 'todos ocupados (luis no está conectado)');
  // al resolver su incidente, sofia queda libre y se le asigna el pendiente
  assert.equal((await status(e1.id, 'resolved', {}, 'sofia')).status, 200);
  assert.equal(get(e4.id).ownerUserId, U.sofia);
  assert.ok((await call('GET', `/api/alarm-events/${e4.id}/log`)).data.some((l) => /Asignado automáticamente a sofia/.test(l.text)));
  resetEvents();
});

test('apertura automática (auto_open): cola por prioridad al conectarse un operador disponible', async () => {
  resetEvents();
  const lo = fire(await mkAlarm({ autoOpen: true, priority: 2 }));
  const hi = fire(await mkAlarm({ autoOpen: true, priority: 5 }));
  assert.deepEqual([get(lo.id).ownerUserId, get(hi.id).ownerUserId], [null, null], 'sin nadie conectado quedan en la cola');
  userConnected(U.bruno); // el evento 'user:connected' dispara la cola
  assert.deepEqual([get(hi.id).ownerUserId, get(hi.id).status], [U.bruno, 'in_progress'], 'primero la de mayor prioridad, abierta');
  assert.equal(get(lo.id).ownerUserId, null, 'bruno ya está ocupado');
  userConnected(U.luis);
  assert.equal(get(lo.id).ownerUserId, U.luis);
  // los supervisores/administradores no reciben aperturas automáticas si hay operadores libres
  const e = fire(await mkAlarm({ autoOpen: true }));
  userConnected(U.sup);
  assert.equal(get(e.id).ownerUserId, U.sup, 'sin operadores libres se asigna a quien esté conectado');
  resetEvents();
});

// ---------------------------------------------------------------------------------------------------------------------
// Cierre automático y tiempos de respuesta/resolución
// ---------------------------------------------------------------------------------------------------------------------
test('cierre automático: si nadie la toma ni sale de «Nuevo» en N minutos la cierra el sistema', async () => {
  resetEvents();
  const alarm = await mkAlarm({ autoCloseMinutes: 5 });
  const ev = fire(alarm);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM alarm_event_timers WHERE event_id = ? AND kind = 'auto_close'`).get(ev.id).n, 1);
  assert.equal(processDueTimers(Date.now() + 4 * 60000), 0);
  assert.equal(processDueTimers(Date.now() + 6 * 60000), 1);
  const c = get(ev.id);
  assert.deepEqual([c.status, c.state, c.closedBy], ['closed', 'closed', 'sistema']);
  assert.match(c.closeReason, /nadie la tomó en 5 min/);
  assert.ok((await call('GET', `/api/alarm-events/${ev.id}/log`)).data.some((l) => l.by === 'sistema' && /Cerrado sin/.test(l.text)));
  // si salió de «Nuevo», no se cierra
  const ev2 = fire(alarm);
  await status(ev2.id, 'in_progress');
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM alarm_event_timers WHERE event_id = ? AND kind = 'auto_close'`).get(ev2.id).n, 0);
  processDueTimers(Date.now() + 10 * 60000);
  assert.equal(get(ev2.id).status, 'in_progress');
  // con protocolo: cierra también la incidencia
  const proto = (await call('POST', '/api/protocols', { name: 'P auto', nodes: [{ key: 'start', type: 'start', text: 'i', x: 0, y: 0 }, { key: 'a', type: 'action', text: 'a', x: 0, y: 0 }, { key: 'end', type: 'end', text: 'f', x: 0, y: 0 }], edges: [{ from: 'start', to: 'a', branch: null }, { from: 'a', to: 'end', branch: null }] })).data;
  const ev3 = fire(await mkAlarm({ autoCloseMinutes: 1, protocolId: proto.id }));
  processDueTimers(Date.now() + 2 * 60000);
  assert.equal(get(ev3.id).status, 'closed');
  assert.equal((await call('GET', `/api/incidents/${ev3.incidentId}`)).data.state, 'closed');
  resetEvents();
});

test('tiempos de respuesta y resolución: vencimientos, alarm:ttr, indicadores y TOO_EARLY', async () => {
  resetEvents();
  const alarm = await mkAlarm({ times: { responseMaxMin: 1, resolutionMinMin: 10, resolutionMaxMin: 30 } });
  let ev = fire(alarm);
  assert.ok(ev.responseDueAt && ev.resolutionDueAt && ev.resolutionMinAt);
  assert.ok(Math.abs(Date.parse(ev.resolutionDueAt) - Date.parse(ev.activatedAt) - 30 * 60000) < 2000);
  assert.deepEqual([ev.responseOverdue, ev.resolutionOverdue], [false, false]);
  emitted.length = 0;
  assert.equal(processDueTimers(Date.now() + 90000), 1);
  assert.equal(get(ev.id).responseOverdue, true);
  let t = sent('alarm:ttr');
  assert.equal(t.length, 1);
  assert.deepEqual([t[0].payload.eventId, t[0].payload.kind, t[0].payload.dueAt], [ev.id, 'response', ev.responseDueAt]);
  assert.ok((await call('GET', `/api/alarm-events/${ev.id}/log`)).data.some((l) => /tiempo máximo de respuesta/.test(l.text)));
  // resolver antes del mínimo: TOO_EARLY; con force_resolve + motivo se puede
  await status(ev.id, 'in_progress');
  let r = await status(ev.id, 'resolved');
  assert.deepEqual([r.status, r.data.error], [409, 'TOO_EARLY']);
  assert.equal((await status(ev.id, 'resolved', { force: true, reason: 'x' }, 'ana')).data.privilege, 'force_resolve');
  r = await status(ev.id, 'resolved', { force: true, reason: 'Resuelto por teléfono' }, 'sup');
  assert.deepEqual([r.status, r.data.resolveReason], [200, 'Resuelto por teléfono']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM alarm_event_timers WHERE event_id = ?').get(ev.id).n, 0, 'al resolver se cancelan los temporizadores');

  // cumplido el mínimo: se avisa y ya se puede resolver sin forzar
  await call('POST', `/api/alarm-events/${ev.id}/close`, {}, 'admin');
  ev = fire(alarm);
  await status(ev.id, 'in_progress');
  emitted.length = 0;
  processDueTimers(Date.now() + 11 * 60000);
  assert.deepEqual(sent('alarm:ttr').map((e) => e.payload.kind), ['resolution_min']);
  assert.equal(get(ev.id).responseOverdue, false, 'respondió a tiempo');
  r = await status(ev.id, 'resolved', {}, 'ana');
  assert.equal(r.status, 200);
  assert.equal(r.data.resolutionOverdue, false);
  await call('POST', `/api/alarm-events/${ev.id}/close`, {}, 'admin');

  // máximo de resolución vencido
  ev = fire(alarm);
  await status(ev.id, 'in_progress');
  emitted.length = 0;
  processDueTimers(Date.now() + 31 * 60000);
  assert.ok(sent('alarm:ttr').some((e) => e.payload.kind === 'resolution_max' && e.payload.eventId === ev.id));
  assert.equal(get(ev.id).resolutionOverdue, true);
  assert.equal(get(ev.id).responseOverdue, false);
  // el tiempo de resolución también se marca si se resuelve tarde (aunque el temporizador no haya corrido)
  await call('POST', `/api/alarm-events/${ev.id}/close`, {}, 'admin');
  ev = fire(alarm);
  db.prepare('UPDATE alarm_events SET resolution_due_at = ?, resolution_min_at = NULL WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), ev.id);
  await status(ev.id, 'in_progress');
  assert.equal((await status(ev.id, 'resolved')).data.resolutionOverdue, true);
  resetEvents();
});

// ---------------------------------------------------------------------------------------------------------------------
// Vínculos y similares
// ---------------------------------------------------------------------------------------------------------------------
test('vínculos: sin duplicados ni autovínculo, permiso, listado y desvincular', async () => {
  resetEvents();
  const a = fire(await mkAlarm());
  const b = fire(await mkAlarm());
  const priv = fire(await mkAlarm({ recipients: { mode: 'users', userIds: [U.luis] } }));
  const link = (x, y, who = 'ana', method = 'POST') => call(method, `/api/alarm-events/${x}/links/${y}`, undefined, who);
  assert.equal((await link(a.id, a.id)).status, 400);
  assert.equal((await link(a.id, 99999)).status, 404);
  assert.equal((await link(a.id, priv.id)).status, 404, 'no se puede vincular lo que no se ve');
  await withoutPriv(OP, 'link', async () => assert.equal((await link(a.id, b.id)).data.privilege, 'link'));
  const r = await link(a.id, b.id);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.map((x) => x.id), [b.id]);
  assert.equal((await link(a.id, b.id)).data.error, 'ALREADY_LINKED');
  assert.equal((await link(b.id, a.id, 'sup')).data.error, 'ALREADY_LINKED', 'el vínculo es simétrico');
  assert.deepEqual((await call('GET', `/api/alarm-events/${b.id}/links`, undefined, 'ana')).data.map((x) => x.id), [a.id]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM alarm_event_links').get().n, 1);
  assert.equal((await link(b.id, a.id, 'ana', 'DELETE')).status, 200);
  assert.equal((await link(b.id, a.id, 'ana', 'DELETE')).status, 404);
  assert.deepEqual((await call('GET', `/api/alarm-events/${a.id}/links`, undefined, 'ana')).data, []);
  assert.ok(db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'alarm_event_link'`).get().n >= 2);
  resetEvents();
});

test('similares: misma alarma o mismo dispositivo dentro de la ventana, sin el propio, visibles y máximo 50', async () => {
  resetEvents();
  const dev = insDevice('Cámara similar');
  const other = insDevice('Otro equipo');
  const aX = await mkAlarm({ name: 'Tipo X' });
  const aY = await mkAlarm({ name: 'Tipo Y' });
  const x1 = fire(aX, { deviceId: dev });
  const y1 = fire(aY, { deviceId: dev });
  const z1 = fire(await mkAlarm({ name: 'Tipo Z' }), { deviceId: other });
  const sim = async (id, w = '', who = 'ana') => call('GET', `/api/alarm-events/${id}/similar${w}`, undefined, who);
  let r = await sim(x1.id);
  assert.deepEqual(idsOf(r.data), [y1.id], 'mismo dispositivo; excluye el propio y el de otro equipo');
  assert.equal((await sim(x1.id, '?window=minuto')).status, 400);
  assert.equal((await sim(99999)).status, 404);
  // misma alarma: eventos anteriores (se cierran para poder reactivar)
  await call('POST', `/api/alarm-events/${x1.id}/close`, {}, 'admin');
  const x2 = fire(aX, { deviceId: dev });
  r = await sim(x2.id, '?window=hour');
  assert.ok(idsOf(r.data).includes(x1.id) && !idsOf(r.data).includes(x2.id));
  // fuera de la ventana
  db.prepare('UPDATE alarm_events SET activated_at = ? WHERE id = ?').run(new Date(Date.now() - 3 * 3600e3).toISOString(), x1.id);
  assert.ok(!idsOf((await sim(x2.id, '?window=hour')).data).includes(x1.id));
  for (const w of ['day', 'week', 'month']) assert.ok(idsOf((await sim(x2.id, `?window=${w}`)).data).includes(x1.id), w);
  // visibilidad: no aparecen los que el usuario no ve
  const hidden = fire(await mkAlarm({ name: 'Oculta', recipients: { mode: 'users', userIds: [U.luis] } }), { deviceId: dev });
  assert.ok(!idsOf((await sim(x2.id, '?window=day')).data).includes(hidden.id));
  assert.ok(idsOf((await sim(x2.id, '?window=day', 'sup')).data).includes(hidden.id));
  assert.equal((await sim(hidden.id, '', 'ana')).status, 404);
  // máximo 50
  const base = Number(db.prepare('SELECT MAX(id) AS m FROM alarm_events').get().m);
  const ins = db.prepare(`INSERT INTO alarm_events(alarm_id, state, status, source, activated_at, device_id) VALUES (?, 'closed', 'closed', 'manual', ?, ?)`);
  for (let i = 0; i < 70; i++) ins.run(aY.id, iso(), dev);
  assert.equal((await sim(x2.id, '?window=day')).data.length, 50);
  void base;
  void z1;
  resetEvents();
});

// ---------------------------------------------------------------------------------------------------------------------
// Recordatorios
// ---------------------------------------------------------------------------------------------------------------------
test('recordatorios: una vez, cada N minutos y diario; permiso, validación, aviso por socket y cierre', async () => {
  resetEvents();
  const ev = fire(await mkAlarm());
  await call('POST', `/api/alarm-events/${ev.id}/take`, {}, 'ana');
  await call('POST', `/api/alarm-events/${ev.id}/forward`, { userIds: [U.luis] }, 'ana');
  const put = (body, who = 'ana') => call('PUT', `/api/alarm-events/${ev.id}/reminder`, body, who);
  const future = (ms) => new Date(Date.now() + ms).toISOString();
  await withoutPriv(OP, 'reminders', async () => assert.equal((await put({ message: 'x', mode: 'interval', everyMinutes: 5 })).data.privilege, 'reminders'));
  for (const body of [
    { mode: 'interval', everyMinutes: 5 }, { message: 'x'.repeat(301), mode: 'interval', everyMinutes: 5 }, { message: 'x', mode: 'siempre' },
    { message: 'x', mode: 'once' }, { message: 'x', mode: 'once', at: 'ayer' }, { message: 'x', mode: 'once', at: new Date(Date.now() - 60000).toISOString() },
    { message: 'x', mode: 'interval', everyMinutes: 0 }, { message: 'x', mode: 'interval', everyMinutes: 1441 }, { message: 'x', mode: 'interval', everyMinutes: 1.5 },
    { message: 'x', mode: 'daily', time: '25:00' }, { message: 'x', mode: 'daily', time: '9:00' }, { message: 'x', mode: 'daily' },
  ])
    assert.equal((await put(body)).status, 400, JSON.stringify(body));

  // una vez
  const at = future(3600e3);
  let r = await put({ message: 'Llamar al cliente', mode: 'once', at });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([r.data.mode, r.data.nextAt, r.data.active], ['once', at, true]);
  let e = get(ev.id);
  assert.deepEqual([e.hasReminder, e.nextReminderAt], [true, at]);
  assert.equal((await call('GET', `/api/alarm-events/${ev.id}`, undefined, 'ana')).data.hasReminder, true);
  assert.equal((await call('GET', `/api/alarm-events/${ev.id}/reminder`, undefined, 'ana')).data.message, 'Llamar al cliente');
  emitted.length = 0;
  assert.equal(processDueTimers(Date.now() + 30 * 60000), 0);
  assert.equal(processDueTimers(Date.now() + 2 * 3600e3), 1);
  const rem = sent('alarm:reminder');
  assert.equal(rem.length, 1);
  assert.deepEqual([rem[0].payload.eventId, rem[0].payload.message], [ev.id, 'Llamar al cliente']);
  assert.deepEqual(new Set(rem[0].rooms), new Set([toUser('ana'), toUser('luis')]), 'dueño y destinatarios');
  e = get(ev.id);
  assert.deepEqual([e.hasReminder, e.nextReminderAt], [false, null], 'una vez: se desactiva');
  assert.ok((await call('GET', `/api/alarm-events/${ev.id}/log`)).data.some((l) => l.type === 'reminder' && /Recordatorio: Llamar/.test(l.text)));

  // cada N minutos: se reprograma
  r = await put({ message: 'Revisar', mode: 'interval', everyMinutes: 5 });
  assert.equal(r.status, 200);
  assert.equal(processDueTimers(Date.now() + 6 * 60000), 1);
  assert.equal(get(ev.id).hasReminder, true);
  const next = Date.parse(get(ev.id).nextReminderAt) - Date.now();
  assert.ok(next > 4 * 60000 && next <= 5 * 60000);
  // reemplaza (uno por evento)
  r = await put({ message: 'Diario', mode: 'daily', time: '23:59' });
  assert.equal(r.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM alarm_event_reminders WHERE event_id = ?').get(ev.id).n, 1);
  const d = new Date(get(ev.id).nextReminderAt);
  assert.deepEqual([d.getHours(), d.getMinutes()], [23, 59]);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM alarm_event_timers WHERE event_id = ? AND kind = 'reminder'`).get(ev.id).n, 1);
  // quitar
  assert.equal((await call('DELETE', `/api/alarm-events/${ev.id}/reminder`, undefined, 'ana')).status, 200);
  assert.equal((await call('DELETE', `/api/alarm-events/${ev.id}/reminder`, undefined, 'ana')).status, 404);
  assert.equal(get(ev.id).hasReminder, false);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM alarm_event_timers WHERE event_id = ? AND kind = 'reminder'`).get(ev.id).n, 0);
  // al cerrar el evento el recordatorio se desactiva y no se puede programar otro
  await put({ message: 'Otra vez', mode: 'interval', everyMinutes: 10 });
  await call('POST', `/api/alarm-events/${ev.id}/close`, {}, 'ana');
  assert.equal(get(ev.id).hasReminder, false);
  assert.equal(db.prepare('SELECT active FROM alarm_event_reminders WHERE event_id = ?').get(ev.id).active, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM alarm_event_timers WHERE event_id = ?').get(ev.id).n, 0);
  assert.equal((await put({ message: 'x', mode: 'interval', everyMinutes: 5 })).status, 409);
  resetEvents();
});

// ---------------------------------------------------------------------------------------------------------------------
// Informe, prioridad, contexto
// ---------------------------------------------------------------------------------------------------------------------
test('prioridad: exige el privilegio change_priority además de operar', async () => {
  const ev = fire(await mkAlarm({ priority: 2 }));
  await withoutPriv(OP, 'change_priority', async () => assert.equal((await call('POST', `/api/alarm-events/${ev.id}/priority`, { priority: 4 }, 'ana')).status, 403));
  assert.equal((await call('POST', `/api/alarm-events/${ev.id}/priority`, { priority: 4 }, 'ana')).data.priority, 4);
  // el contexto incluye la operación del incidente
  const ctx = (await call('GET', `/api/alarm-events/${ev.id}/context`, undefined, 'ana')).data;
  for (const k of ['recipients', 'links', 'reminder', 'eventLog', 'pendingRequest']) assert.ok(k in ctx, k);
  resetEvents();
});

test('informe «Tiempos de respuesta y resolución»: por alarma y por operador; pantalla, CSV y PDF', async () => {
  resetEvents();
  db.prepare('DELETE FROM alarm_events').run();
  const aR = await mkAlarm({ name: 'Informe R', times: { responseMaxMin: 1 } });
  const aS = await mkAlarm({ name: 'Informe S' });
  const mkEv = (alarmId, respSec, resolSec, by = 'ana', overdue = 0) => {
    const t0 = Date.now() - 3600e3;
    return Number(
      db.prepare(
        `INSERT INTO alarm_events(alarm_id, state, status, source, activated_at, response_at, ack_at, ack_by, resolved_at, closed_at, closed_by, response_overdue)
         VALUES (?, 'closed', 'closed', 'manual', ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(alarmId, new Date(t0).toISOString(), respSec == null ? null : new Date(t0 + respSec * 1000).toISOString(), respSec == null ? null : new Date(t0 + respSec * 1000).toISOString(),
        respSec == null ? null : by, resolSec == null ? null : new Date(t0 + resolSec * 1000).toISOString(), new Date(t0 + 3000e3).toISOString(), 'x', overdue).lastInsertRowid
    );
  };
  mkEv(aR.id, 30, 600, 'ana', 1);
  mkEv(aR.id, 90, 1800, 'ana');
  mkEv(aR.id, 60, 1200, 'bruno');
  mkEv(aS.id, null, null);
  const j = await call('GET', '/api/reports/response-times?format=json');
  assert.equal(j.status, 200, j.text);
  assert.equal(j.data.title, 'Tiempos de respuesta y resolución');
  assert.deepEqual(j.data.columns.map((c) => c.key), ['groupBy', 'name', 'count', 'avgResponse', 'maxResponse', 'avgResolution', 'maxResolution', 'overdue']);
  const row = (g, n) => j.data.rows.find((r) => r.groupBy === g && r.name === n);
  assert.deepEqual(
    [row('Alarma', 'Informe R').count, row('Alarma', 'Informe R').avgResponse, row('Alarma', 'Informe R').maxResponse, row('Alarma', 'Informe R').avgResolution, row('Alarma', 'Informe R').maxResolution, row('Alarma', 'Informe R').overdue],
    [3, '1 min', '1 min 30 s', '20 min', '30 min', 1]
  );
  assert.deepEqual([row('Operador', 'ana').count, row('Operador', 'ana').avgResponse, row('Operador', 'ana').maxResolution], [2, '1 min', '30 min']);
  assert.equal(row('Operador', 'bruno').count, 1);
  assert.equal(row('Operador', '(sin atender)').count, 1);
  assert.equal(row('Alarma', 'Informe S').avgResponse, '');
  const onlyOp = await call('GET', '/api/reports/response-times?format=json&groupBy=operator');
  assert.ok(onlyOp.data.rows.every((r) => r.groupBy === 'Operador'));
  assert.equal((await call('GET', '/api/reports/response-times?format=json&groupBy=otro')).status, 400);
  assert.equal((await call('GET', `/api/reports/response-times?format=json&alarmId=${aS.id}`)).data.rows.find((r) => r.groupBy === 'Alarma').count, 1);
  assert.equal((await call('GET', '/api/reports/response-times?format=json&from=2099-01-01')).data.rows.length, 0);
  const csv = await call('GET', '/api/reports/response-times?format=csv');
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.text, /Respuesta promedio/);
  const pdf = await fetch(`${base}/api/reports/response-times?format=pdf`, { headers: { 'x-test-user': String(U.admin) } });
  assert.match(pdf.headers.get('content-type'), /application\/pdf/);
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
  assert.ok((await call('GET', '/api/reports/options')).data.types.some((t) => t.type === 'response-times'));
  assert.equal((await call('GET', '/api/reports/response-times?format=json', undefined, 'ana')).status, 403);
  // el informe de alarmas existente sigue funcionando con las filas nuevas
  assert.equal((await call('GET', '/api/reports/alarms?format=json')).status, 200);
  resetEvents();
});

test('bus: alarm:state lleva status y alarm:published describe la audiencia', async () => {
  resetEvents();
  const seen = [];
  const pub = [];
  const f1 = (p) => seen.push(p);
  const f2 = (p) => pub.push(p);
  bus.on('alarm:state', f1);
  bus.on('alarm:published', f2);
  try {
    const ev = fire(await mkAlarm({ recipients: { mode: 'users', userIds: [U.luis] } }));
    ackEvent(ev.id, 'luis', U.luis);
    assert.deepEqual([seen.at(-1).status, seen.at(-1).state], ['in_progress', 'acknowledged']);
    assert.equal(pub.at(-1).audience.all, false);
    assert.ok(pub.at(-1).audience.userIds.includes(U.luis) && !pub.at(-1).audience.userIds.includes(U.ana));
  } finally {
    bus.off('alarm:state', f1);
    bus.off('alarm:published', f2);
  }
  resetEvents();
});
