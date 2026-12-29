// v1.8.0: protocolos como diagrama, ejecución del protocolo, prioridad por evento, cámaras y contexto de la alarma.
// Base temporal (nunca server/data); monta solo los routers con un usuario simulado.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-flow-'));
fs.mkdirSync(WORK, { recursive: true });
const dbFile = path.join(WORK, 'flow-test.db');
for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
process.env.DB_FILE = dbFile;
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex');

const { db, migrate } = await import('../src/db.js');
const { default: express } = await import('express');
const { protocolsRouter, incidentsRouter } = await import('../src/routes/incidents.js');
const { alarmsRouter, alarmEventsRouter } = await import('../src/routes/alarms.js');
const { activateAlarm } = await import('../src/services/alarms.js');
const { describeRow } = await import('../src/services/auditDescribe.js');
migrate();

const adminId = db.prepare(`SELECT id FROM users WHERE username = 'admin'`).get().id;
const FULL = { permissions: { alarms: 'write', incidents: 'write', video: 'write', maps: 'write' }, operator: true };
let server;
let base;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const h = req.headers['x-test-user'];
    if (h) req.user = { id: adminId, username: 'admin', ...JSON.parse(h) };
    next();
  });
  app.use('/api/protocols', protocolsRouter);
  app.use('/api/incidents', incidentsRouter);
  app.use('/api/alarms', alarmsRouter);
  app.use('/api/alarm-events', alarmEventsRouter);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

async function call(method, url, body, user = FULL) {
  const r = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(user ? { 'x-test-user': JSON.stringify(user) } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* sin cuerpo */
  }
  return { status: r.status, data };
}

const N = (key, type, text = key, extra = {}) => ({ key, type, text, x: 0, y: 0, ...extra });
const E = (from, to, branch = null) => ({ from, to, branch });
const iso = () => new Date().toISOString();

// Diagrama con decisión y ciclo: start -> a1 -> d (Sí -> p(5) -> end ; No -> a1)
const FLOW = {
  nodes: [N('start', 'start'), N('a1', 'action', 'Revisar el lugar', { required: true }), N('d', 'decision', '¿Resuelto?'), N('p', 'priority', 'Subir prioridad', { priority: 5 }), N('end', 'end')],
  edges: [E('start', 'a1'), E('a1', 'd'), E('d', 'p', 'yes'), E('d', 'a1', 'no'), E('p', 'end')],
};
const mkProtocol = async (name, body = FLOW) => (await call('POST', '/api/protocols', { name, ...body })).data;

test('migración: columnas, tablas y protocolos lineales antiguos pasan a diagrama (idempotente)', () => {
  for (const t of ['protocol_edges', 'incident_edges', 'incident_log']) assert.ok(db.prepare(`SELECT 1 FROM sqlite_master WHERE name = ?`).get(t), t);
  const old = Number(db.prepare(`INSERT INTO protocols(name, description, created_at) VALUES ('Viejo', '', ?)`).run(iso()).lastInsertRowid);
  const ins = db.prepare('INSERT INTO protocol_steps(protocol_id, ord, text, required) VALUES (?,?,?,?)');
  ins.run(old, 1, 'Paso uno', 1);
  ins.run(old, 2, 'Paso dos', 0);
  const empty = Number(db.prepare(`INSERT INTO protocols(name, description, created_at) VALUES ('Vacío', '', ?)`).run(iso()).lastInsertRowid);
  migrate();
  const snap = () => JSON.stringify([db.prepare('SELECT * FROM protocol_steps ORDER BY id').all(), db.prepare('SELECT * FROM protocol_edges ORDER BY id').all()]);
  const before1 = snap();
  migrate();
  assert.equal(snap(), before1, 'idempotente');
  const nodes = db.prepare('SELECT key, type, text, required FROM protocol_steps WHERE protocol_id = ? ORDER BY ord').all(old);
  assert.deepEqual(nodes.map((n) => [n.type, n.text]), [['start', 'Inicio'], ['action', 'Paso uno'], ['action', 'Paso dos'], ['end', 'Fin']]);
  assert.equal(nodes[1].required, 1);
  const edges = db.prepare('SELECT from_key, to_key FROM protocol_edges WHERE protocol_id = ? ORDER BY id').all(old);
  assert.deepEqual(edges.map((e) => `${e.from_key}>${e.to_key}`), ['start>a1', 'a1>a2', 'a2>end']);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM protocol_edges WHERE protocol_id = ?').get(empty).c, 1);
});

test('API de protocolos: diagrama válido, compatibilidad con steps y conversión de pasos lineales', async () => {
  const p = await call('POST', '/api/protocols', { name: 'Con decisión', ...FLOW });
  assert.equal(p.status, 201);
  assert.equal(p.data.nodes.length, 5);
  assert.equal(p.data.edges.length, 5);
  assert.deepEqual(p.data.steps.map((s) => s.text), ['Revisar el lugar'], 'steps = acciones linealizadas');
  const lin = await call('POST', '/api/protocols', { name: 'Lineal', steps: [{ text: 'Uno', required: true }, { text: 'Dos' }] });
  assert.equal(lin.status, 201);
  assert.deepEqual(lin.data.nodes.map((n) => n.type), ['start', 'action', 'action', 'end']);
  assert.deepEqual(lin.data.edges.map((e) => `${e.from}>${e.to}`), ['start>a1', 'a1>a2', 'a2>end']);
  assert.deepEqual(lin.data.steps.map((s) => [s.text, s.required]), [['Uno', true], ['Dos', false]]);
  const get = await call('GET', `/api/protocols/${lin.data.id}`);
  assert.equal(get.data.nodes.length, 4);
  // PUT con el formato lineal reemplaza el diagrama; PUT sin pasos lo conserva
  assert.equal((await call('PUT', `/api/protocols/${lin.data.id}`, { name: 'Lineal 2', steps: [{ text: 'Solo' }] })).data.nodes.length, 3);
  assert.equal((await call('PUT', `/api/protocols/${lin.data.id}`, { name: 'Lineal 3' })).data.nodes.length, 3);
  // Sin permiso de escritura
  assert.equal((await call('POST', '/api/protocols', { name: 'X', ...FLOW }, { permissions: { incidents: 'read' }, operator: true })).status, 403);
});

test('validación del diagrama: mensajes claros en español', async () => {
  const bad = async (nodes, edges, re) => {
    const r = await call('POST', '/api/protocols', { name: 'Malo', nodes, edges });
    assert.equal(r.status, 400, re.toString());
    assert.match(r.data.message, re);
  };
  const start = N('start', 'start');
  const end = N('end', 'end');
  await bad([N('a', 'action'), end], [E('a', 'end')], /nodo de inicio/);
  await bad([start, N('s2', 'start'), end], [E('start', 'end'), E('s2', 'end')], /único nodo de inicio/);
  await bad([start, N('a', 'action')], [E('start', 'a')], /al menos un nodo de fin/);
  await bad([start, N('d', 'decision', '¿Sí?'), end], [E('start', 'd'), E('d', 'end', 'yes')], /no tiene ninguna conexión en la salida «No»/);
  await bad([start, N('a', 'action'), N('b', 'action', 'huérfano'), end], [E('start', 'a'), E('a', 'end'), E('b', 'end')], /«huérfano» no es alcanzable/);
  await bad([start, N('a', 'action'), end], [E('start', 'a'), E('a', 'a')], /consigo mismo/);
  await bad([start, N('a', 'action'), end], [E('start', 'a')], /al menos una conexión de salida/);
  await bad([start, N('a', 'action'), end], [E('start', 'a'), E('a', 'zzz')], /inexistente/);
  await bad([start, N('a', 'action', ''), end], [E('start', 'a'), E('a', 'end')], /deben tener texto/);
  await bad([start, N('p', 'priority', 'P', { priority: 9 }), end], [E('start', 'p'), E('p', 'end')], /prioridad de 1 a 5/);
  await bad([start, end, N('end', 'end')], [E('start', 'end')], /repetido/);
  await bad([start, N('a', 'action'), end], [E('start', 'a'), E('a', 'end'), E('end', 'a')], /fin .*no puede tener conexiones de salida/);
  await bad([start, N('a', 'action', 'x'.repeat(501)), end], [E('start', 'a'), E('a', 'end')], /demasiado largo/);
  // Ciclo sin salida: a <-> b nunca llega a un fin
  await bad(
    [start, N('d', 'decision', '¿Ir?'), N('a', 'action', 'A'), N('b', 'action', 'B'), end],
    [E('start', 'd'), E('d', 'end', 'yes'), E('d', 'a', 'no'), E('a', 'b'), E('b', 'a')],
    /no se puede llegar a ningún fin/
  );
  // Un ciclo con salida es válido (ya probado con FLOW) y 300 nodos es el máximo
  const many = [start, ...Array.from({ length: 300 },(_, i) => N(`n${i}`, 'action')), end];
  await bad(many, [], /demasiados nodos/);
});

// ---- Ejecución ----
let gid;
let devWith;
let devNone;
let camA;
let camB;
let camC;
test('preparación de dispositivos, cámaras y mapa', () => {
  gid = Number(db.prepare(`INSERT INTO device_groups(name, created_at) VALUES ('Planta', ?)`).run(iso()).lastInsertRowid);
  const insDev = db.prepare(`INSERT INTO devices(name, mqtt_username, mqtt_password_hash, created_at, category, group_id, location) VALUES (?,?,?,?,?,?,?)`);
  devWith = Number(insDev.run('Sensor puerta', 'sp', 'x', iso(), 'generic', gid, 'Hall').lastInsertRowid);
  devNone = Number(insDev.run('Sensor suelto', 'ss', 'x', iso(), 'generic', null, '').lastInsertRowid);
  const insCam = db.prepare(`INSERT INTO cameras(name, host, port, created_at, group_id) VALUES (?, '10.0.0.5', 554, ?, ?)`);
  camA = Number(insCam.run('Cam A', iso(), gid).lastInsertRowid);
  camB = Number(insCam.run('Cam B', iso(), gid).lastInsertRowid);
  camC = Number(insCam.run('Cam C', iso(), null).lastInsertRowid);
  assert.ok(gid && devWith && camC);
});

const mkAlarm = async (body) => (await call('POST', '/api/alarms', { name: 'Intrusión', priority: 2, ...body })).data;
const auditsOf = (action) => db.prepare('SELECT detail FROM audit_log WHERE action = ? ORDER BY id').all(action).map((r) => JSON.parse(r.detail));

test('ejecución: acción, decisión Sí/No con ciclo, nodo de prioridad automático, 409 y cierre', async () => {
  const proto = await mkProtocol('Intrusión');
  const alarm = await mkAlarm({ name: 'Intrusión A', protocolId: proto.id });
  const r = activateAlarm(alarm.id, { source: 'manual', by: 'admin', userId: adminId });
  const ev = r.event;
  assert.equal(ev.priority, 2, 'prioridad del evento = la de la alarma al activar');
  const inc = (await call('GET', `/api/incidents/${ev.incidentId}`)).data;
  assert.equal(inc.flow, true);
  assert.equal(inc.currentKey, 'a1', 'arranca en el nodo posterior al inicio');
  assert.equal(inc.edges.length, 5);

  // Cierre prematuro: exige motivo
  assert.equal((await call('POST', `/api/alarm-events/${ev.id}/close`, {})).data.error, 'FLOW_INCOMPLETE');

  // Clave equivocada -> 409
  const stale = await call('POST', `/api/incidents/${inc.id}/advance`, { key: 'd', result: 'yes' });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.error, 'STALE_STEP');
  assert.equal(stale.data.incident.currentKey, 'a1');
  // Resultado inválido para una acción
  assert.equal((await call('POST', `/api/incidents/${inc.id}/advance`, { key: 'a1', result: 'yes' })).status, 400);
  assert.equal((await call('POST', `/api/incidents/${inc.id}/advance`, { key: 'a1', result: 'quizas' })).status, 400);

  // Acción hecha -> decisión
  let a = await call('POST', `/api/incidents/${inc.id}/advance`, { key: 'a1', result: 'done', note: 'Todo despejado' });
  assert.equal(a.status, 200);
  assert.equal(a.data.currentKey, 'd');
  // Decisión "No" -> vuelve a a1 (ciclo); el paso se reinicia pero el historial conserva cada pasada
  a = await call('POST', `/api/incidents/${inc.id}/advance`, { key: 'd', result: 'no', note: 'Sigue el ruido' });
  assert.equal(a.data.currentKey, 'a1');
  assert.equal(a.data.steps.find((s) => s.key === 'a1').done, false);
  assert.equal((await call('GET', `/api/alarm-events/${ev.id}`)).data.priority, 2);
  a = await call('POST', `/api/incidents/${inc.id}/advance`, { key: 'a1', result: 'done' });
  assert.equal(a.data.currentKey, 'd');
  // Decisión "Sí" -> pasa por el nodo de prioridad (automático) y llega al fin
  a = await call('POST', `/api/incidents/${inc.id}/advance`, { key: 'd', result: 'yes' });
  assert.equal(a.data.currentKey, 'end');
  assert.deepEqual(
    a.data.log.map((l) => `${l.key}:${l.result}`),
    ['a1:done', 'd:no', 'a1:done', 'd:yes', 'p:priority:5', 'end:done']
  );
  assert.equal(a.data.log[0].note, 'Todo despejado');
  assert.equal((await call('GET', `/api/alarm-events/${ev.id}`)).data.priority, 5, 'el nodo de prioridad cambió la prioridad del evento');
  const pa = auditsOf('alarm_priority_change').at(-1);
  assert.deepEqual([pa.eventId, pa.from, pa.to, pa.source], [ev.id, 2, 5, 'protocolo']);
  assert.match(describeRow({ action: 'alarm_priority_change', detail: JSON.stringify(pa) }).detailText, /de Baja a Crítica por el protocolo/);

  // Ya completo
  assert.equal((await call('POST', `/api/incidents/${inc.id}/advance`, { key: 'end', result: 'done' })).status, 409);
  // Cerrar la alarma con el protocolo completo cierra también la incidencia
  const close = await call('POST', `/api/alarm-events/${ev.id}/close`, {});
  assert.equal(close.status, 200);
  assert.equal(close.data.state, 'closed');
  const after = (await call('GET', `/api/incidents/${inc.id}`)).data;
  assert.equal(after.state, 'closed');
  assert.equal(after.closeReason, null);
  assert.equal((await call('POST', `/api/incidents/${inc.id}/advance`, { key: 'end', result: 'done' })).data.error, 'INCIDENT_CLOSED');
});

test('cerrar sin completar exige motivo, queda auditado y cierra incidencia y alarma (también al revés)', async () => {
  const proto = await mkProtocol('Para cerrar');
  const alarm = await mkAlarm({ name: 'Intrusión B', protocolId: proto.id });
  const ev = activateAlarm(alarm.id, { source: 'manual', by: 'admin', userId: adminId }).event;
  const url = `/api/alarm-events/${ev.id}/close`;
  assert.equal((await call('POST', url, { force: true })).data.error, 'REASON_REQUIRED');
  assert.equal((await call('POST', url, { force: true, reason: '   ' })).status, 400);
  const ok = await call('POST', url, { force: true, reason: 'Falsa alarma' });
  assert.equal(ok.status, 200);
  const inc = (await call('GET', `/api/incidents/${ev.incidentId}`)).data;
  assert.equal(inc.state, 'closed');
  assert.equal(inc.closeReason, 'Falsa alarma');
  assert.equal(inc.log.at(-1).result, 'skipped');
  const ac = auditsOf('alarm_event_closed').at(-1);
  assert.deepEqual([ac.eventId, ac.incomplete, ac.reason], [ev.id, true, 'Falsa alarma']);
  assert.match(describeRow({ action: 'alarm_event_closed', detail: JSON.stringify(ac) }).detailText, /sin completar el protocolo: Falsa alarma/);

  // Cerrar la incidencia cierra el evento
  const alarm2 = await mkAlarm({ name: 'Intrusión C', protocolId: proto.id });
  const ev2 = activateAlarm(alarm2.id, { source: 'manual', by: 'admin', userId: adminId }).event;
  assert.equal((await call('POST', `/api/incidents/${ev2.incidentId}/close`, {})).data.error, 'FLOW_INCOMPLETE');
  assert.equal((await call('POST', `/api/incidents/${ev2.incidentId}/close`, { force: true, reason: 'Pruebas' })).status, 200);
  assert.equal((await call('GET', `/api/alarm-events/${ev2.id}`)).data.state, 'closed');
});

test('incidencias lineales anteriores siguen funcionando con PUT /steps/:id y cierre por obligatorios', async () => {
  const inc = Number(db.prepare(`INSERT INTO incidents(title, state, opened_at) VALUES ('Vieja', 'open', ?)`).run(iso()).lastInsertRowid);
  const sid = Number(db.prepare(`INSERT INTO incident_steps(incident_id, ord, text, required) VALUES (?,1,'Paso',1)`).run(inc).lastInsertRowid);
  assert.equal((await call('POST', `/api/incidents/${inc}/close`, {})).data.error, 'REQUIRED_STEPS_PENDING');
  assert.equal((await call('PUT', `/api/incidents/${inc}/steps/${sid}`, { done: true })).status, 200);
  assert.equal((await call('POST', `/api/incidents/${inc}/close`, {})).status, 200);
  assert.equal((await call('POST', `/api/incidents/${inc}/advance`, { key: 'a1', result: 'done' })).status, 409);
});

test('prioridad del evento: endpoint, permisos, auditoría, línea de tiempo y orden de activas', async () => {
  const proto = await mkProtocol('Prioridad');
  const a1 = await mkAlarm({ name: 'Baja', priority: 1, protocolId: proto.id });
  const a2 = await mkAlarm({ name: 'Media', priority: 3 });
  const e1 = activateAlarm(a1.id, { source: 'manual', by: 'admin', userId: adminId }).event;
  const e2 = activateAlarm(a2.id, { source: 'manual', by: 'admin', userId: adminId }).event;
  const url = `/api/alarm-events/${e1.id}/priority`;
  assert.equal((await call('POST', url, { priority: 0 })).status, 400);
  assert.equal((await call('POST', url, { priority: 6 })).status, 400);
  assert.equal((await call('POST', url, { priority: 'x' })).status, 400);
  assert.equal((await call('POST', '/api/alarm-events/9999/priority', { priority: 4 })).status, 404);
  // Sin permiso de operar / sin permiso de alarmas
  assert.equal((await call('POST', url, { priority: 4 }, { permissions: { alarms: 'read' }, operator: false })).status, 403);
  assert.equal((await call('POST', url, { priority: 4 }, { permissions: { incidents: 'write' }, operator: true })).status, 403);
  assert.equal((await call('POST', url, { priority: 4 }, null)).status, 403);
  // Orden: antes e2 (3) por encima de e1 (1)
  let active = (await call('GET', '/api/alarm-events/active')).data;
  assert.equal(active.findIndex((e) => e.id === e2.id) < active.findIndex((e) => e.id === e1.id), true);
  const ok = await call('POST', url, { priority: 5 });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.priority, 5);
  active = (await call('GET', '/api/alarm-events/active')).data;
  assert.equal(active[0].id, e1.id, 'ahora la de mayor prioridad va primera');
  const au = auditsOf('alarm_priority_change').at(-1);
  assert.deepEqual([au.eventId, au.from, au.to, au.source, au.by], [e1.id, 1, 5, 'usuario', 'admin']);
  assert.equal(describeRow({ action: 'alarm_priority_change', detail: JSON.stringify(au) }).detailText, 'Cambió la prioridad de la alarma «Baja» de Muy baja a Crítica');
  const inc = (await call('GET', `/api/incidents/${e1.incidentId}`)).data;
  assert.equal(inc.log.at(-1).result, 'priority:5');
  // Misma prioridad: sin cambios; la definición de la alarma no se toca
  assert.equal((await call('POST', url, { priority: 5 })).status, 200);
  assert.equal(auditsOf('alarm_priority_change').filter((x) => x.eventId === e1.id).length, 1);
  assert.equal((await call('GET', `/api/alarms/${a1.id}`)).data.priority, 1);
  // Evento cerrado: no se puede cambiar
  await call('POST', `/api/alarm-events/${e2.id}/close`, {});
  assert.equal((await call('POST', `/api/alarm-events/${e2.id}/priority`, { priority: 2 })).status, 409);
  // Los eventos antiguos sin prioridad usan la de la alarma
  db.prepare('UPDATE alarm_events SET priority = NULL WHERE id = ?').run(e1.id);
  assert.equal((await call('GET', `/api/alarm-events/${e1.id}`)).data.priority, 1);
});

test('cámaras del evento: asignadas, grupo del dispositivo o ninguna; permiso de video y mapa', async () => {
  // Asignadas a la alarma (ignora las inexistentes)
  assert.equal((await call('POST', '/api/alarms', { name: 'Mala', cameraIds: [99999] })).status, 400);
  const assigned = await mkAlarm({ name: 'Con cámaras', cameraIds: [camC, camA] });
  assert.deepEqual(assigned.cameraIds, [camC, camA]);
  const e1 = activateAlarm(assigned.id, { source: 'device', by: 'x', userId: adminId, deviceId: devWith }).event;
  let ctx = (await call('GET', `/api/alarm-events/${e1.id}/context`)).data;
  assert.deepEqual(ctx.cameras.map((c) => c.id), [camC, camA], 'las asignadas mandan sobre el grupo');
  assert.equal(ctx.event.device.name, 'Sensor puerta');
  assert.equal(ctx.event.device.location, 'Hall');
  assert.equal(ctx.run, null);

  // Sin asignar: cámaras del grupo del dispositivo de origen
  const grp = await mkAlarm({ name: 'Por grupo' });
  const e2 = activateAlarm(grp.id, { source: 'mqtt', by: 'x', userId: adminId, deviceId: devWith }).event;
  ctx = (await call('GET', `/api/alarm-events/${e2.id}/context`)).data;
  assert.deepEqual(ctx.cameras.map((c) => c.id).sort(), [camA, camB].sort());
  assert.equal(ctx.map, null, 'sin mapas no hay mapa');

  // Sin grupo / manual: ninguna
  const none = await mkAlarm({ name: 'Sin nada' });
  const e3 = activateAlarm(none.id, { source: 'device', by: 'x', userId: adminId, deviceId: devNone }).event;
  assert.deepEqual((await call('GET', `/api/alarm-events/${e3.id}/context`)).data.cameras, []);
  const manual = await mkAlarm({ name: 'Manual sin dispositivo' });
  const e4 = activateAlarm(manual.id, { source: 'manual', by: 'admin', userId: adminId }).event;
  const c4 = (await call('GET', `/api/alarm-events/${e4.id}/context`)).data;
  assert.deepEqual([c4.cameras, c4.map, c4.event.device], [[], null, null]);

  // Mapa: primero el que contiene al dispositivo; si no, el que contiene alguna cámara
  const insMap = db.prepare(`INSERT INTO maps(name, image_file, image_mime, width, height, created_at, updated_at) VALUES (?, 'x.png', 'image/png', 10, 10, ?, ?)`);
  const m1 = Number(insMap.run('Piso 1', iso(), iso()).lastInsertRowid);
  const m2 = Number(insMap.run('Piso 2', iso(), iso()).lastInsertRowid);
  const insItem = db.prepare('INSERT INTO map_items(map_id, kind, ref_id, x, y) VALUES (?,?,?,?,?)');
  insItem.run(m1, 'camera', camB, 0.1, 0.2);
  insItem.run(m2, 'device', devWith, 0.7, 0.4);
  ctx = (await call('GET', `/api/alarm-events/${e2.id}/context`)).data;
  assert.deepEqual(ctx.map, { id: m2, focus: { x: 0.7, y: 0.4 } }, 'el dispositivo manda sobre las cámaras');
  const e5 = activateAlarm((await mkAlarm({ name: 'Solo cámara', cameraIds: [camB] })).id, { source: 'manual', by: 'a', userId: adminId }).event;
  assert.deepEqual((await call('GET', `/api/alarm-events/${e5.id}/context`)).data.map, { id: m1, focus: { x: 0.1, y: 0.2 } });

  // Permisos: sin video no hay cámaras; sin mapas no hay mapa; sin alarmas 403
  const noVideo = (await call('GET', `/api/alarm-events/${e2.id}/context`, undefined, { permissions: { alarms: 'read', maps: 'read' }, operator: true })).data;
  assert.deepEqual(noVideo.cameras, []);
  assert.equal(noVideo.map.id, m2);
  const noMaps = (await call('GET', `/api/alarm-events/${e2.id}/context`, undefined, { permissions: { alarms: 'read', video: 'read' }, operator: true })).data;
  assert.equal(noMaps.map, null);
  assert.equal(noMaps.cameras.length, 2);
  assert.equal((await call('GET', `/api/alarm-events/${e2.id}/context`, undefined, { permissions: { video: 'read' }, operator: true })).status, 403);
  assert.equal((await call('GET', '/api/alarm-events/9999/context')).status, 404);
});

test('contexto con protocolo: incluye el estado de ejecución', async () => {
  const proto = await mkProtocol('Contexto');
  const alarm = await mkAlarm({ name: 'Con protocolo', priority: 4, protocolId: proto.id });
  const ev = activateAlarm(alarm.id, { source: 'manual', by: 'admin', userId: adminId }).event;
  const ctx = (await call('GET', `/api/alarm-events/${ev.id}/context`)).data;
  assert.equal(ctx.event.protocolName, 'Contexto');
  assert.equal(ctx.event.priority, 4);
  assert.equal(ctx.event.alarmName, 'Con protocolo');
  assert.equal(ctx.run.currentKey, 'a1');
  assert.equal(ctx.run.flow, true);
  assert.ok(ctx.run.steps.some((s) => s.type === 'question') && ctx.run.edges.length === 5);
  // Un operador con solo permiso de alarmas puede avanzar el protocolo desde la pestaña de alarma
  const only = { permissions: { alarms: 'write' }, operator: true };
  assert.equal((await call('POST', `/api/incidents/${ctx.run.id}/advance`, { key: 'a1', result: 'done' }, only)).status, 200);
  assert.equal((await call('POST', `/api/incidents/${ctx.run.id}/advance`, { key: 'd', result: 'yes' }, { permissions: { alarms: 'read' }, operator: false })).status, 403);
});
