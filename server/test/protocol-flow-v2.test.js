// Protocolos v2: bloques con config, varias conexiones por puerto, ramas paralelas con unión, esperas, acciones automáticas,
// condiciones, subprotocolos expandidos, volver atrás, comentarios y escalamiento. Base temporal (nunca server/data).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-flow2-'));
fs.mkdirSync(WORK, { recursive: true });
const dbFile = path.join(WORK, 'flow2-test.db');
for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
process.env.DB_FILE = dbFile;
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex');

const { db, migrate } = await import('../src/db.js');
const { default: express } = await import('express');
const { protocolsRouter, incidentsRouter } = await import('../src/routes/incidents.js');
const { alarmsRouter, alarmEventsRouter } = await import('../src/routes/alarms.js');
const { activateAlarm } = await import('../src/services/alarms.js');
const { validateGraph } = await import('../src/services/protocolGraph.js');
const inc = await import('../src/services/incidents.js');
migrate();

const adminId = db.prepare(`SELECT id FROM users WHERE username = 'admin'`).get().id;
const ALL = { permissions: { alarms: 'write', incidents: 'write', video: 'write', maps: 'write', devices: 'write', access: 'write' }, operator: true };
const NO_DEV = { permissions: { alarms: 'write', incidents: 'write', video: 'write' }, operator: true };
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

async function call(method, url, body, user = ALL) {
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
const S = N('start', 'start');
const END = N('end', 'end');
const mk = (name, nodes, edges, user = ALL) => call('POST', '/api/protocols', { name, nodes, edges }, user);
const mkOk = async (name, nodes, edges) => {
  const r = await mk(name, nodes, edges);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const run = async (protocolId) => {
  const r = await call('POST', '/api/incidents', { protocolId });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const get = async (id) => (await call('GET', `/api/incidents/${id}`)).data;
const adv = (id, key, result = 'done', extra = {}, user = ALL) => call('POST', `/api/incidents/${id}/advance`, { key, result, ...extra }, user);
const stepOf = (i, key) => i.steps.find((s) => s.key === key);
const g = (nodes, edges, opts) => validateGraph(nodes, edges, opts);
const errOf = (nodes, edges, opts) => g(nodes, edges, opts).error;
let seq = 0;
const mkAlarm = async (body) => {
  const r = await call('POST', '/api/alarms', { name: `Alarma v2 ${++seq}`, priority: 2, ...body });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const fire = (alarm, opts = {}) => activateAlarm(alarm.id, { source: 'manual', by: 'admin', userId: adminId, ...opts }).event;
const pastDue = (incId, key) => db.prepare('UPDATE incident_steps SET due_at = ? WHERE incident_id = ? AND key = ?').run(new Date(Date.now() - 1000).toISOString(), incId, key);

// Recursos de la base
let devAccess;
let devGeneric;
let camA;
test('preparación de dispositivos y cámaras', () => {
  const insDev = db.prepare(`INSERT INTO devices(name, mqtt_username, mqtt_password_hash, created_at, category) VALUES (?,?,?,?,?)`);
  devAccess = Number(insDev.run('Puerta principal', 'v2a', 'x', iso(), 'access').lastInsertRowid);
  devGeneric = Number(insDev.run('Sirena', 'v2g', 'x', iso(), 'generic').lastInsertRowid);
  camA = Number(db.prepare(`INSERT INTO cameras(name, host, port, created_at) VALUES ('Cam v2', '10.0.0.7', 554, ?)`).run(iso()).lastInsertRowid);
  assert.ok(devAccess && devGeneric && camA);
});

// ---------------------------------------------------------------------------------------------------------------------
test('validación por tipo: errores en español con el texto del nodo', () => {
  const one = (node, extraEdges = []) => g([S, node, END], [E('start', node.key), E(node.key, 'end'), ...extraEdges]);
  const Q = (answers, extra = {}) => N('q', 'question', '¿Listo?', { config: { answers, ...extra } });
  const ans = (...ids) => ids.map((id) => ({ id, label: id.toUpperCase() }));

  // question
  assert.match(errOf([S, Q(ans('a')), END], [E('start', 'q'), E('q', 'end', 'a')]), /entre 2 y 10 respuestas/);
  assert.match(errOf([S, Q(ans('a', 'a')), END], [E('start', 'q'), E('q', 'end', 'a')]), /repetido/);
  assert.match(errOf([S, Q([{ id: 'a b', label: 'x' }, { id: 'b', label: 'y' }]), END], [E('start', 'q')]), /identificador inválido/);
  assert.match(errOf([S, Q([{ id: 'a', label: 'x'.repeat(41) }, { id: 'b', label: 'y' }]), END], [E('start', 'q')]), /1 a 40/);
  assert.match(errOf([S, Q(ans('a', 'b')), END], [E('start', 'q'), E('q', 'end', 'a')]), /«¿Listo\?» no tiene ninguna conexión en la salida «B»/);
  assert.match(errOf([S, Q(ans('a', 'b')), END], [E('start', 'q'), E('q', 'end', 'a'), E('q', 'end', 'zzz')]), /salida inexistente/);
  assert.equal(g([S, Q(ans('a', 'b', 'c')), N('x', 'action'), END], [E('start', 'q'), E('q', 'end', 'a'), E('q', 'x', 'b'), E('q', 'end', 'c'), E('q', 'x', 'c'), E('x', 'end')]).error, undefined, 'varias aristas por puerto');
  // decision se normaliza
  const d = g([S, N('d', 'decision', '¿Sí?'), END], [E('start', 'd'), E('d', 'end', 'yes'), E('d', 'end', 'no')]);
  assert.equal(d.value.nodes[1].type, 'question');
  assert.deepEqual(d.value.nodes[1].config.answers, [{ id: 'yes', label: 'Sí' }, { id: 'no', label: 'No' }]);
  // input
  assert.match(one(N('i', 'input', 'Dato', { config: { kind: 'x' } })).error, /texto, número, fecha o lista/);
  assert.match(one(N('i', 'input', 'Dato', { config: { kind: 'list', options: ['uno'] } })).error, /entre 2 y 20 opciones/);
  assert.match(one(N('i', 'input', 'Dato', { config: { kind: 'list', options: ['a', ''] } })).error, /1 a 60/);
  assert.equal(one(N('i', 'input', 'Dato', { required: true, config: { kind: 'list', options: ['a', 'b'] } })).value.nodes[1].required, true);
  // wait
  assert.match(one(N('w', 'wait', 'Esperar', { config: { seconds: 0 } })).error, /entre 1 y 86400/);
  assert.match(one(N('w', 'wait', 'Esperar', { config: { seconds: 86401 } })).error, /entre 1 y 86400/);
  assert.match(one(N('w', 'wait', 'Esperar', { config: { seconds: 1.5 } })).error, /entre 1 y 86400/);
  assert.equal(one(N('w', 'wait', 'Esperar', { config: { seconds: 86400, skippable: true } })).error, undefined);
  // escalamiento
  assert.match(one(N('a', 'action', 'Revisar', { config: { escalate: { minutes: 0, do: 'notify' } } })).error, /entre 1 y 1440 minutos/);
  assert.match(one(N('a', 'action', 'Revisar', { config: { escalate: { minutes: 5, do: 'x' } } })).error, /subir la prioridad o notificar/);
  assert.match(one(N('a', 'action', 'Revisar', { config: { escalate: { minutes: 5, do: 'priority' } } })).error, /prioridad de 1 a 5/);
  assert.equal(one(N('a', 'action', 'Revisar', { config: { escalate: { minutes: 5, do: 'priority', priority: 4 } } })).error, undefined);
  // end
  assert.match(g([S, N('e2', 'end', 'Fin', { config: { outcome: 'x'.repeat(81) } })], [E('start', 'e2')]).error, /demasiado largo/);
  // auto_action (sin lookup: solo forma)
  assert.match(one(N('x', 'auto_action', 'Abrir', { config: { action: 'puerta' } }), []).error, /puerta, salida, preset PTZ, alarma/);
  assert.match(g([S, N('x', 'auto_action', 'Abrir', { config: { action: 'door', deviceId: 1, doorAction: 'x' } }), END], []).error, /acción de puerta inválida/);
  assert.match(g([S, N('x', 'auto_action', 'Salida', { config: { action: 'output', deviceId: 1, output: 1, outputAction: 'x' } }), END], []).error, /acción de salida inválida/);
  assert.match(g([S, N('x', 'auto_action', 'Preset', { config: { action: 'ptz_preset', cameraId: 1 } }), END], []).error, /debe indicar un preset/);
  // show_camera
  assert.match(g([S, N('c', 'show_camera', 'Ver', { config: {} }), END], []).error, /cámara inexistente/);
  // condition
  const C = (by, rules) => N('c', 'condition', 'Cond', { config: { by, rules } });
  assert.match(g([S, C('x', []), END], []).error, /prioridad, horario, dispositivo o dato ingresado/);
  assert.match(g([S, C('priority', []), END], []).error, /entre 1 y 8 reglas/);
  assert.match(g([S, C('priority', [{ id: 'else', label: 'x', min: 1, max: 2 }]), END], []).error, /identificador inválido/);
  assert.match(g([S, C('priority', [{ id: 'r', label: 'x', min: 4, max: 2 }]), END], []).error, /rango de prioridad/);
  assert.match(g([S, C('schedule', [{ id: 'r', label: 'x', days: [7], from: '08:00', to: '10:00' }]), END], []).error, /días de la semana/);
  assert.match(g([S, C('schedule', [{ id: 'r', label: 'x', days: [1], from: '8:00', to: '10:00' }]), END], []).error, /HH:MM/);
  assert.match(g([S, C('device', [{ id: 'r', label: 'x', deviceIds: [] }]), END], []).error, /al menos un dispositivo/);
  const okC = g([S, C('priority', [{ id: 'r', label: 'Alta', min: 4, max: 5 }]), N('a', 'action'), N('b', 'action'), END], [E('start', 'c'), E('c', 'a', 'r'), E('c', 'b', 'else'), E('a', 'end'), E('b', 'end')]);
  assert.equal(okC.error, undefined);
  assert.match(errOf([S, C('priority', [{ id: 'r', label: 'Alta', min: 4, max: 5 }]), N('a', 'action'), END], [E('start', 'c'), E('c', 'a', 'r'), E('a', 'end')]), /salida «Otro caso»/);
  // join
  assert.match(g([S, N('j', 'join', 'Unir'), END], [E('start', 'j'), E('j', 'end')]).error, /al menos 2 conexiones de entrada/);
  // note
  assert.match(g([S, N('n', 'note', 'Aviso'), END], [E('start', 'n'), E('start', 'end')]).error, /nota .* no puede tener conexiones/);
  assert.match(g([S, N('n', 'note', 'Aviso', { }), END], [E('start', 'end'), E('n', 'end')]).error, /no puede tener conexiones/);
  assert.equal(g([S, N('n', 'note', 'Aviso'), END], [E('start', 'end')]).error, undefined, 'la nota no cuenta para alcanzabilidad');
  assert.match(g([S, N('n', 'note', ''), END], [E('start', 'end')]).error, /deben tener texto/);
  // reglas generales
  assert.match(errOf([S, N('a', 'action'), END], [E('start', 'a'), E('a', 'end'), E('a', 'end')]), /repetidas/);
  assert.match(errOf([S, N('a', 'action'), END], [E('start', 'a'), E('a', 'end'), E('a', 'start')]), /inicio no puede tener conexiones de entrada/);
  assert.match(errOf([S, N('a', 'action'), END], [E('start', 'a', 'x'), E('a', 'end')]), /salida inválida/);
  assert.match(errOf([S, { ...N('t', 'tipo_raro') }, END], []), /tipo inválido/);
});

test('API: ramas paralelas válidas, límites 300/800, config persistida', async () => {
  const p = await mkOk('Paralelo', [S, N('a', 'action'), N('b', 'action'), N('j', 'join', 'Unir'), END], [E('start', 'a'), E('start', 'b'), E('a', 'j'), E('b', 'j'), E('j', 'end')]);
  assert.equal(p.edges.length, 5);
  assert.deepEqual(p.nodes.find((n) => n.key === 'a').config, {});
  const w = await mkOk('Con espera', [S, N('w', 'wait', 'Esperar', { config: { seconds: 30, skippable: true } }), END], [E('start', 'w'), E('w', 'end')]);
  assert.deepEqual(w.nodes[1].config, { seconds: 30, skippable: true });
  const many = [S, ...Array.from({ length: 300 }, (_, i) => N(`n${i}`, 'action')), END];
  assert.match((await mk('Muchos', many, [])).data.message, /demasiados nodos/);
  assert.match((await mk('Muchas', [S, END], Array.from({ length: 801 }, () => E('start', 'end')))).data.message, /demasiadas conexiones/);
});

test('API: existencia de dispositivos/cámaras/alarmas y permisos de acciones automáticas', async () => {
  const mkAuto = (config) => mk('Auto', [S, N('x', 'auto_action', 'Acción', { config }), N('o', 'action'), N('e', 'action'), END], [E('start', 'x'), E('x', 'o', 'ok'), E('x', 'e', 'error'), E('o', 'end'), E('e', 'end')]);
  assert.match((await mkAuto({ action: 'door', deviceId: 99999, doorAction: 'open' })).data.message, /dispositivo inexistente/);
  assert.match((await mkAuto({ action: 'ptz_preset', cameraId: 99999, presetToken: '1' })).data.message, /cámara inexistente/);
  assert.match((await mkAuto({ action: 'alarm', alarmId: 99999 })).data.message, /alarma inexistente/);
  const door = { action: 'door', deviceId: devAccess, doorAction: 'open' };
  const denied = await mkAuto(door).then(() => mk('Auto', [S, N('x', 'auto_action', 'Abrir', { config: door }), N('o', 'action'), N('e', 'action'), END], [E('start', 'x'), E('x', 'o', 'ok'), E('x', 'e', 'error'), E('o', 'end'), E('e', 'end')], NO_DEV));
  assert.equal(denied.status, 403);
  assert.match(denied.data.message, /Control de acceso/);
  assert.equal((await mkAuto(door)).status, 201);
  assert.equal((await mkAuto({ action: 'output', deviceId: devGeneric, output: 1, outputAction: 'pulse' })).status, 201);
  assert.equal((await mkAuto({ action: 'ptz_preset', cameraId: camA, presetToken: '3' })).status, 201);
});

test('duplicar protocolo', async () => {
  const p = await mkOk('Original', [S, N('a', 'action', 'Hacer', { config: { escalate: { minutes: 3, do: 'notify' } } }), END], [E('start', 'a'), E('a', 'end')]);
  const d = await call('POST', `/api/protocols/${p.id}/duplicate`, {});
  assert.equal(d.status, 201);
  assert.equal(d.data.name, 'Original (copia)');
  assert.notEqual(d.data.id, p.id);
  assert.deepEqual(d.data.nodes, p.nodes);
  assert.deepEqual(d.data.edges, p.edges);
  assert.equal((await call('POST', '/api/protocols/99999/duplicate', {})).status, 404);
  assert.equal((await call('POST', `/api/protocols/${p.id}/duplicate`, {}, { permissions: { incidents: 'read' }, operator: true })).status, 403);
});

test('migración decision -> question: protocolos e incidencias abiertas, idempotente', async () => {
  const pid = Number(db.prepare(`INSERT INTO protocols(name, description, created_at) VALUES ('Legado', '', ?)`).run(iso()).lastInsertRowid);
  const insN = db.prepare('INSERT INTO protocol_steps(protocol_id, ord, text, required, type, key) VALUES (?,?,?,0,?,?)');
  insN.run(pid, 1, 'Inicio', 'start', 'start');
  insN.run(pid, 2, '¿Listo?', 'decision', 'd');
  insN.run(pid, 3, 'Fin', 'end', 'end');
  const insE = db.prepare('INSERT INTO protocol_edges(protocol_id, from_key, to_key, branch) VALUES (?,?,?,?)');
  insE.run(pid, 'start', 'd', null);
  insE.run(pid, 'd', 'end', 'yes');
  insE.run(pid, 'd', 'end', 'no');
  // incidencia abierta con una decisión pendiente (sin active_keys: formato anterior)
  const iid = Number(db.prepare(`INSERT INTO incidents(title, state, opened_at, flow, current_key) VALUES ('Vieja', 'open', ?, 1, 'd')`).run(iso()).lastInsertRowid);
  const insS = db.prepare('INSERT INTO incident_steps(incident_id, ord, text, required, type, key) VALUES (?,?,?,0,?,?)');
  insS.run(iid, 1, 'Inicio', 'start', 'start');
  insS.run(iid, 2, '¿Listo?', 'decision', 'd');
  insS.run(iid, 3, 'Fin', 'end', 'end');
  const insIE = db.prepare('INSERT INTO incident_edges(incident_id, from_key, to_key, branch) VALUES (?,?,?,?)');
  insIE.run(iid, 'start', 'd', null);
  insIE.run(iid, 'd', 'end', 'yes');
  insIE.run(iid, 'd', 'end', 'no');
  const closedIid = Number(db.prepare(`INSERT INTO incidents(title, state, opened_at, flow, current_key) VALUES ('Cerrada', 'closed', ?, 1, 'end')`).run(iso()).lastInsertRowid);
  db.prepare('INSERT INTO incident_steps(incident_id, ord, text, required, type, key) VALUES (?,1,?,0,?,?)').run(closedIid, 'Vieja decisión', 'decision', 'd');
  migrate();
  const snap = () => JSON.stringify([db.prepare('SELECT type, config FROM protocol_steps WHERE protocol_id = ?').all(pid), db.prepare('SELECT type, config FROM incident_steps WHERE incident_id = ?').all(iid), db.prepare('SELECT active_keys FROM incidents WHERE id = ?').get(iid)]);
  const s1 = snap();
  migrate();
  assert.equal(snap(), s1, 'idempotente');
  assert.equal(db.prepare(`SELECT type FROM protocol_steps WHERE protocol_id = ? AND key = 'd'`).get(pid).type, 'question');
  assert.equal(db.prepare(`SELECT type FROM incident_steps WHERE incident_id = ? AND key = 'd'`).get(iid).type, 'question');
  assert.equal(db.prepare(`SELECT type FROM incident_steps WHERE incident_id = ?`).get(closedIid).type, 'decision', 'las cerradas no se tocan');
  assert.equal(db.prepare('SELECT active_keys FROM incidents WHERE id = ?').get(iid).active_keys, '["d"]');
  const prot = (await call('GET', `/api/protocols/${pid}`)).data;
  assert.deepEqual(prot.nodes[1].config.answers.map((a) => a.id), ['yes', 'no']);
  // La vista de una incidencia cerrada con decision la muestra como pregunta
  assert.equal((await get(closedIid)).steps[0].type, 'question');
  // Compatibilidad: la incidencia antigua se responde con yes/no y queda completa
  const out = await adv(iid, 'd', 'yes');
  assert.equal(out.status, 200, JSON.stringify(out.data));
  assert.equal(out.data.currentKey, 'end');
  assert.deepEqual(out.data.activeKeys, []);
  assert.equal((await call('POST', `/api/incidents/${iid}/close`, {})).status, 200);
});

// ---------------------------------------------------------------------------------------------------------------------
test('ejecución: pregunta con 3 respuestas y múltiples destinos por respuesta', async () => {
  const p = await mkOk(
    'Tres respuestas',
    [S, N('q', 'question', '¿Qué pasó?', { config: { answers: [{ id: 'fire', label: 'Fuego' }, { id: 'flood', label: 'Agua' }, { id: 'none', label: 'Nada' }] } }),
      N('f1', 'action', 'Llamar bomberos'), N('f2', 'action', 'Evacuar'), N('w', 'action', 'Cerrar llave'), END],
    [E('start', 'q'), E('q', 'f1', 'fire'), E('q', 'f2', 'fire'), E('q', 'w', 'flood'), E('q', 'end', 'none'), E('f1', 'end'), E('f2', 'end'), E('w', 'end')]
  );
  let i = await run(p.id);
  assert.deepEqual(i.activeKeys, ['q']);
  assert.equal((await adv(i.id, 'q', 'yes')).status, 400, 'respuesta inexistente');
  assert.equal((await adv(i.id, 'q', 'done')).status, 400);
  let r = await adv(i.id, 'q', 'fire', { note: 'Humo en bodega' });
  assert.deepEqual(r.data.activeKeys, ['f1', 'f2'], 'fuego abre dos ramas paralelas');
  assert.equal(r.data.currentKey, 'f1');
  assert.equal(stepOf(r.data, 'q').answer, 'fire');
  r = await adv(i.id, 'f1');
  assert.deepEqual(r.data.activeKeys, ['f2']);
  assert.equal((await call('POST', `/api/incidents/${i.id}/close`, {})).data.error, 'FLOW_INCOMPLETE');
  r = await adv(i.id, 'f2');
  assert.deepEqual(r.data.activeKeys, []);
  assert.equal(r.data.currentKey, 'end');
  assert.equal((await adv(i.id, 'end')).data.error, 'FLOW_COMPLETE');
  assert.equal((await call('POST', `/api/incidents/${i.id}/close`, {})).status, 200);
  // Otra respuesta, otro camino
  i = await run(p.id);
  r = await adv(i.id, 'q', 'none');
  assert.equal(r.data.currentKey, 'end');
});

test('ejecución: entrada de datos (texto, número, fecha, lista) con validación', async () => {
  const mkInput = (cfg, required) =>
    mkOk('Entrada', [S, N('i', 'input', 'Dato', { required, config: cfg }), END], [E('start', 'i'), E('i', 'end')]);
  let i = await run((await mkInput({ kind: 'number' }, true)).id);
  const bad = async (value) => (await adv(i.id, 'i', 'done', { value })).status;
  assert.equal(await bad(undefined), 400, 'obligatorio');
  assert.equal(await bad(''), 400);
  assert.equal(await bad('abc'), 400);
  const ok = await adv(i.id, 'i', 'done', { value: '12.5' });
  assert.equal(ok.status, 200);
  assert.equal(stepOf(ok.data, 'i').value, '12.5');
  assert.equal(ok.data.log[0].value, '12.5');
  // fecha
  i = await run((await mkInput({ kind: 'date' }, true)).id);
  assert.equal(await bad('2026-13-45'), 400);
  assert.equal(await bad('mañana'), 400);
  assert.equal((await adv(i.id, 'i', 'done', { value: '2026-06-30' })).status, 200);
  // lista
  i = await run((await mkInput({ kind: 'list', options: ['Baja', 'Alta'] }, true)).id);
  assert.equal(await bad('Media'), 400);
  assert.equal((await adv(i.id, 'i', 'done', { value: 'Alta' })).data.steps.find((s) => s.key === 'i').value, 'Alta');
  // texto opcional: puede ir vacío
  i = await run((await mkInput({ kind: 'text' }, false)).id);
  assert.equal((await adv(i.id, 'i', 'done')).status, 200);
  // el resultado de una entrada solo puede ser done
  i = await run((await mkInput({ kind: 'text' }, false)).id);
  assert.equal((await adv(i.id, 'i', 'yes')).status, 400);
});

test('ejecución: espera con temporizador, omitible y vencimiento automático', async () => {
  const p = await mkOk('Esperas', [S, N('w', 'wait', 'Esperar 1 h', { config: { seconds: 3600 } }), N('a', 'action', 'Después'), END], [E('start', 'w'), E('w', 'a'), E('a', 'end')]);
  let i = await run(p.id);
  const w = stepOf(i, 'w');
  assert.ok(w.dueAt && Date.parse(w.dueAt) > Date.now() + 3500 * 1000, 'due_at ~ ahora + 1 h');
  assert.equal((await adv(i.id, 'w')).data.error, 'INVALID_STATE', 'no omitible');
  assert.equal(inc.processDueSteps(), 0, 'aún no vence');
  pastDue(i.id, 'w');
  assert.ok(inc.processDueSteps() >= 1);
  i = await get(i.id);
  assert.deepEqual(i.activeKeys, ['a']);
  assert.equal(stepOf(i, 'w').dueAt, null);
  assert.equal(i.log[0].type, 'wait');
  assert.equal(i.log[0].by, 'protocolo');
  // omitible
  const p2 = await mkOk('Espera omitible', [S, N('w', 'wait', 'Esperar', { config: { seconds: 60, skippable: true } }), END], [E('start', 'w'), E('w', 'end')]);
  const i2 = await run(p2.id);
  const r = await adv(i2.id, 'w');
  assert.equal(r.status, 200);
  assert.equal(r.data.currentKey, 'end');
  assert.equal(r.data.log[0].by, 'admin');
});

test('con Alarmas desactivado, un protocolo ya abierto no acciona equipos (sigue por «error»)', async () => {
  const { setModules, OPTIONAL_KEYS } = await import('../src/services/modules.js');
  const orig = inc.autoExecutors.output;
  let calls = 0;
  inc.autoExecutors.output = async () => calls++;
  try {
    const nodes = [S, N('a', 'action'), N('x', 'auto_action', 'Sirena', { config: { action: 'output', deviceId: devGeneric, output: 2, outputAction: 'on' } }), N('ok', 'action'), N('bad', 'action'), END];
    const p = await mkOk('Módulo apagado', nodes, [E('start', 'a'), E('a', 'x'), E('x', 'ok', 'ok'), E('x', 'bad', 'error'), E('ok', 'end'), E('bad', 'end')]);
    const i = await run(p.id);
    setModules(OPTIONAL_KEYS.filter((k) => k !== 'alarms' && k !== 'automations'));
    assert.equal(inc.advanceIncident(i.id, { key: 'a', result: 'done' }, 'prueba', null)?.error, undefined);
    await inc.whenIdle();
    assert.equal(calls, 0);
    setModules(OPTIONAL_KEYS);
    assert.deepEqual((await get(i.id)).activeKeys, ['bad']);
  } finally {
    setModules(OPTIONAL_KEYS);
    inc.autoExecutors.output = orig;
  }
});

test('ejecución: acción automática ok y error (ejecutores simulados) con log y auditoría', async () => {
  const calls = [];
  const orig = { ...inc.autoExecutors };
  let release;
  const gate = new Promise((r) => (release = r));
  inc.autoExecutors.output = async (cfg) => {
    await gate;
    calls.push(cfg);
  };
  inc.autoExecutors.door = async () => {
    throw new Error('Sin conexión con el lector');
  };
  try {
    const nodes = (cfg) => [S, N('x', 'auto_action', 'Activar sirena', { config: cfg }), N('ok', 'action', 'Todo bien'), N('bad', 'action', 'Falló'), END];
    const edges = [E('start', 'x'), E('x', 'ok', 'ok'), E('x', 'bad', 'error'), E('ok', 'end'), E('bad', 'end')];
    const p = await mkOk('Auto ok', nodes({ action: 'output', deviceId: devGeneric, output: 2, outputAction: 'on' }), edges);
    let i = await run(p.id);
    assert.deepEqual(i.activeKeys, ['x'], 'el token espera al ejecutor');
    assert.equal(stepOf(i, 'x').running, true);
    assert.equal((await adv(i.id, 'x')).data.error, 'INVALID_STATE');
    release();
    await inc.whenIdle();
    i = await get(i.id);
    assert.deepEqual(i.activeKeys, ['ok']);
    assert.equal(stepOf(i, 'x').running, false);
    assert.equal(stepOf(i, 'x').result, 'ok');
    assert.deepEqual(calls.map((c) => [c.deviceId, c.output, c.outputAction]), [[devGeneric, 2, 'on']]);
    assert.deepEqual([i.log[0].type, i.log[0].result, i.log[0].by], ['auto_action', 'ok', 'protocolo']);
    const aud = db.prepare(`SELECT detail FROM audit_log WHERE action = 'incident_auto_action' ORDER BY id DESC LIMIT 1`).get();
    assert.equal(JSON.parse(aud.detail).result, 'ok');

    const p2 = await mkOk('Auto error', nodes({ action: 'door', deviceId: devAccess, doorAction: 'open' }), edges);
    let j = await run(p2.id);
    await inc.whenIdle();
    j = await get(j.id);
    assert.deepEqual(j.activeKeys, ['bad']);
    assert.equal(stepOf(j, 'x').result, 'error');
    assert.equal(j.log[0].result, 'error');
    assert.match(j.log[0].note, /Sin conexión con el lector/);

    // Disparada por un operador: el actor es el usuario que avanzó
    const p3 = await mkOk(
      'Auto tras acción',
      [S, N('a', 'action', 'Confirmar'), N('x', 'auto_action', 'Sirena', { config: { action: 'output', deviceId: devGeneric, output: 1, outputAction: 'pulse' } }), N('ok', 'action'), N('bad', 'action'), END],
      [E('start', 'a'), E('a', 'x'), E('x', 'ok', 'ok'), E('x', 'bad', 'error'), E('ok', 'end'), E('bad', 'end')]
    );
    let k = await run(p3.id);
    await adv(k.id, 'a');
    await inc.whenIdle();
    k = await get(k.id);
    assert.equal(k.log.find((l) => l.type === 'auto_action').by, 'admin');
    assert.deepEqual(k.activeKeys, ['ok']);
  } finally {
    Object.assign(inc.autoExecutors, orig);
  }
});

test('ejecución: condición por prioridad, horario y dispositivo', async () => {
  const branches = (cfg) => ({
    nodes: [S, N('c', 'condition', 'Según prioridad', { config: cfg }), N('r1', 'action', 'Rama r1'), N('r2', 'action', 'Rama r2'), N('el', 'action', 'Otro'), END],
    edges: [E('start', 'c'), E('c', 'r1', 'r1'), E('c', 'r2', 'r2'), E('c', 'el', 'else'), E('r1', 'end'), E('r2', 'end'), E('el', 'end')],
  });
  const byPrio = branches({ by: 'priority', rules: [{ id: 'r1', label: 'Baja', min: 1, max: 2 }, { id: 'r2', label: 'Alta', min: 3, max: 5 }] });
  const pp = await mkOk('Cond prioridad', byPrio.nodes, byPrio.edges);
  const hi = fire(await mkAlarm({ priority: 4, protocolId: pp.id }));
  let i = await get(hi.incidentId);
  assert.deepEqual(i.activeKeys, ['r2']);
  assert.equal(i.log.find((l) => l.type === 'condition').result, 'r2');
  const lo = fire(await mkAlarm({ priority: 1, protocolId: pp.id }));
  assert.deepEqual((await get(lo.incidentId)).activeKeys, ['r1']);
  // Sin alarma (incidencia manual) no hay prioridad: 'else'
  assert.deepEqual((await run(pp.id)).activeKeys, ['el']);

  // Horario: todos los días 00:00-23:59 coincide; solo otro día, no
  const today = new Date().getDay();
  const all = branches({ by: 'schedule', rules: [{ id: 'r1', label: 'Siempre', days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '23:59' }, { id: 'r2', label: 'Nunca', days: [(today + 3) % 7], from: '00:00', to: '23:59' }] });
  assert.deepEqual((await run((await mkOk('Cond horario 1', all.nodes, all.edges)).id)).activeKeys, ['r1']);
  const none = branches({ by: 'schedule', rules: [{ id: 'r1', label: 'Otro día', days: [(today + 3) % 7], from: '00:00', to: '23:59' }, { id: 'r2', label: 'Otro día 2', days: [(today + 4) % 7], from: '00:00', to: '23:59' }] });
  assert.deepEqual((await run((await mkOk('Cond horario 2', none.nodes, none.edges)).id)).activeKeys, ['el']);
  // Evaluación pura, incluido el cruce de medianoche (lunes 5/1/2026)
  const night = { by: 'schedule', rules: [{ id: 'n', label: 'Noche', days: [1], from: '22:00', to: '02:00' }] };
  assert.equal(inc.evalCondition(night, { date: new Date(2026, 0, 5, 23, 30) }), 'n');
  assert.equal(inc.evalCondition(night, { date: new Date(2026, 0, 6, 1, 0) }), 'n', 'la madrugada del martes pertenece a la ventana del lunes');
  assert.equal(inc.evalCondition(night, { date: new Date(2026, 0, 6, 23, 30) }), 'else');
  assert.equal(inc.evalCondition(night, { date: new Date(2026, 0, 5, 1, 0) }), 'else');
  assert.equal(inc.evalCondition(night, { date: new Date(2026, 0, 5, 12, 0) }), 'else');

  // Dispositivo de origen
  const byDev = branches({ by: 'device', rules: [{ id: 'r1', label: 'Puerta', deviceIds: [devAccess] }, { id: 'r2', label: 'Sirena', deviceIds: [devGeneric] }] });
  const pd = await mkOk('Cond dispositivo', byDev.nodes, byDev.edges);
  const al = await mkAlarm({ protocolId: pd.id });
  const evd = fire(al, { source: 'device', deviceId: devGeneric });
  assert.deepEqual((await get(evd.incidentId)).activeKeys, ['r2']);
});

test('ejecución: mostrar cámara registra el log y expone focusCameraId', async () => {
  const p = await mkOk('Cámara', [S, N('s', 'show_camera', 'Ver entrada', { config: { cameraId: camA } }), N('a', 'action', 'Mirar'), END], [E('start', 's'), E('s', 'a'), E('a', 'end')]);
  const i = await run(p.id);
  assert.equal(i.focusCameraId, camA);
  assert.equal(i.focusSeq, 1);
  assert.deepEqual(i.activeKeys, ['a']);
  assert.deepEqual([i.log[0].type, i.log[0].result], ['show_camera', `camera:${camA}`]);
  assert.deepEqual(i.path, ['start', 's', 'a']);
  assert.deepEqual(i.pathEdges.map((e) => `${e.from}>${e.to}`), ['start>s', 's>a']);
  assert.equal(stepOf(i, 'a').config.escalate, undefined);
});

test('ejecución: ramas paralelas, unión y fin; anti-bloqueo de la unión', async () => {
  const p = await mkOk(
    'Paralelo',
    [S, N('a', 'action', 'Rama A'), N('b', 'action', 'Rama B'), N('j', 'join', 'Esperar ambas'), N('c', 'action', 'Final'), END],
    [E('start', 'a'), E('start', 'b'), E('a', 'j'), E('b', 'j'), E('j', 'c'), E('c', 'end')]
  );
  let i = await run(p.id);
  assert.deepEqual(i.activeKeys, ['a', 'b']);
  assert.equal(i.currentKey, 'a');
  let r = await adv(i.id, 'a');
  assert.deepEqual(r.data.activeKeys, ['b'], 'la unión espera a la otra rama');
  assert.equal(stepOf(r.data, 'j').done, false);
  assert.equal((await adv(i.id, 'a')).data.error, 'STALE_STEP');
  r = await adv(i.id, 'b');
  assert.deepEqual(r.data.activeKeys, ['c']);
  assert.equal(stepOf(r.data, 'j').done, true);
  assert.deepEqual(r.data.path, ['start', 'a', 'b', 'j', 'j', 'c']);
  r = await adv(i.id, 'c');
  assert.equal(r.data.currentKey, 'end');
  assert.deepEqual(r.data.activeKeys, []);
  assert.equal((await call('POST', `/api/incidents/${i.id}/close`, {})).status, 200);

  // Anti-bloqueo: solo llega una de las dos entradas y no quedan más tokens
  const p2 = await mkOk(
    'Unión huérfana',
    [S, N('q', 'question', '¿Cuál?', { config: { answers: [{ id: 'yes', label: 'Sí' }, { id: 'no', label: 'No' }] } }), N('j', 'join', 'Unir'), END],
    [E('start', 'q'), E('q', 'j', 'yes'), E('q', 'j', 'no'), E('j', 'end')]
  );
  const k = await run(p2.id);
  const r2 = await adv(k.id, 'q', 'yes');
  assert.equal(r2.data.currentKey, 'end', 'la unión se dispara sola cuando no queda otro token');
  assert.deepEqual(r2.data.activeKeys, []);

  // Con un fin en una rama y otra pendiente, la incidencia no está completa
  const p3 = await mkOk('Fin parcial', [S, N('a', 'action', 'A'), N('b', 'action', 'B'), N('e2', 'end', 'Fin B'), END], [E('start', 'a'), E('start', 'b'), E('a', 'end'), E('b', 'e2')]);
  const m = await run(p3.id);
  const r3 = await adv(m.id, 'a');
  assert.deepEqual(r3.data.activeKeys, ['b']);
  assert.equal((await call('POST', `/api/incidents/${m.id}/close`, {})).data.error, 'FLOW_INCOMPLETE');
  assert.equal((await adv(m.id, 'b')).data.currentKey.startsWith('e'), true);
});

test('volver atrás y comentarios', async () => {
  const p = await mkOk(
    'Atrás',
    [S, N('a1', 'action', 'Paso 1'), N('pr', 'priority', 'Subir', { priority: 4 }), N('a2', 'action', 'Paso 2'), N('a3', 'action', 'Paso 3'), END],
    [E('start', 'a1'), E('a1', 'pr'), E('pr', 'a2'), E('a2', 'a3'), E('a3', 'end')]
  );
  const ev = fire(await mkAlarm({ priority: 1, protocolId: p.id }));
  const id = ev.incidentId;
  assert.equal((await call('POST', `/api/incidents/${id}/back`, { key: 'a1' })).data.error, 'NO_PREVIOUS_STEP');
  assert.equal((await call('POST', `/api/incidents/${id}/back`, { key: 'a2' })).data.error, 'STALE_STEP');
  await adv(id, 'a1', 'done', { note: 'ok' });
  assert.deepEqual((await get(id)).activeKeys, ['a2']);
  let r = await call('POST', `/api/incidents/${id}/back`, { key: 'a2' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.activeKeys, ['a1'], 'salta el nodo de prioridad automático');
  assert.equal(r.data.currentKey, 'a1');
  assert.equal(stepOf(r.data, 'a1').done, false);
  assert.equal(stepOf(r.data, 'a2').done, false);
  assert.deepEqual(r.data.path, ['start', 'a1']);
  assert.deepEqual([r.data.log.at(-1).type, r.data.log.at(-1).key], ['back', 'a1']);
  assert.equal(r.data.steps.find((s) => s.key === 'a1').visits, 2);
  // La acción automática ya ejecutada no se revierte (la prioridad sigue en 4)
  assert.equal((await call('GET', `/api/alarm-events/${ev.id}`)).data.priority, 4);
  // De nuevo hacia adelante y dos pasos
  await adv(id, 'a1');
  await adv(id, 'a2');
  r = await call('POST', `/api/incidents/${id}/back`, { key: 'a3' });
  assert.deepEqual(r.data.activeKeys, ['a2']);
  r = await call('POST', `/api/incidents/${id}/back`, { key: 'a2' });
  assert.deepEqual(r.data.activeKeys, ['a1']);
  assert.equal((await call('POST', `/api/incidents/${id}/back`, {})).status, 400);

  // Comentarios
  const c = await call('POST', `/api/incidents/${id}/comment`, { note: '  Llegó el supervisor  ' });
  assert.equal(c.status, 200);
  assert.deepEqual([c.data.log.at(-1).type, c.data.log.at(-1).note, c.data.log.at(-1).by], ['comment', 'Llegó el supervisor', 'admin']);
  assert.deepEqual(c.data.activeKeys, ['a1'], 'no avanza');
  assert.equal((await call('POST', `/api/incidents/${id}/comment`, { note: '   ' })).status, 400);
  assert.equal((await call('POST', `/api/incidents/${id}/comment`, { note: 'x'.repeat(1001) })).status, 400);
  assert.equal((await call('POST', `/api/incidents/${id}/comment`, { note: 'hola' }, { permissions: { alarms: 'read' }, operator: false })).status, 403);
  await call('POST', `/api/incidents/${id}/close`, { force: true, reason: 'Prueba' });
  assert.equal((await call('POST', `/api/incidents/${id}/comment`, { note: 'tarde' })).data.error, 'INCIDENT_CLOSED');
  assert.equal((await call('POST', `/api/incidents/${id}/back`, { key: 'a1' })).data.error, 'INCIDENT_CLOSED');
});

test('volver atrás con ramas paralelas deshace todo lo nacido del mismo avance', async () => {
  const p = await mkOk(
    'Atrás paralelo',
    [S, N('a', 'action', 'A'), N('b', 'action', 'B'), N('c', 'action', 'C'), N('j', 'join', 'Unir'), N('d', 'action', 'D'), END],
    [E('start', 'a'), E('a', 'b'), E('a', 'c'), E('b', 'j'), E('c', 'j'), E('j', 'd'), E('d', 'end')]
  );
  const i = await run(p.id);
  await adv(i.id, 'a');
  assert.deepEqual((await get(i.id)).activeKeys, ['b', 'c']);
  await adv(i.id, 'b');
  const r = await call('POST', `/api/incidents/${i.id}/back`, { key: 'c' });
  assert.deepEqual(r.data.activeKeys, ['a']);
  assert.equal(stepOf(r.data, 'b').done, false);
  assert.deepEqual(r.data.path, ['start', 'a']);
  // Rehacer y completar: la unión vuelve a funcionar
  await adv(i.id, 'a');
  await adv(i.id, 'b');
  const r2 = await adv(i.id, 'c');
  assert.deepEqual(r2.data.activeKeys, ['d']);
});

test('escalamiento: prioridad y notificación, una sola vez por visita', async () => {
  const p = await mkOk(
    'Escalamiento',
    [S, N('a', 'action', 'Atender', { config: { escalate: { minutes: 1, do: 'priority', priority: 5 } } }), N('q', 'question', '¿Avisar?', { config: { answers: [{ id: 'yes', label: 'Sí' }, { id: 'no', label: 'No' }], escalate: { minutes: 2, do: 'notify' } } }), END],
    [E('start', 'a'), E('a', 'q'), E('q', 'end', 'yes'), E('q', 'a', 'no')]
  );
  const ev = fire(await mkAlarm({ priority: 2, protocolId: p.id }));
  const id = ev.incidentId;
  let i = await get(id);
  const due = Date.parse(stepOf(i, 'a').dueAt) - Date.now();
  assert.ok(due > 55 * 1000 && due <= 61 * 1000, 'vence en ~1 min');
  assert.equal(inc.processDueSteps(), 0);
  pastDue(id, 'a');
  assert.equal(inc.processDueSteps(), 1);
  assert.equal((await call('GET', `/api/alarm-events/${ev.id}`)).data.priority, 5);
  i = await get(id);
  assert.equal(stepOf(i, 'a').dueAt, null);
  assert.deepEqual([i.log.at(-1).type, i.log.at(-1).result, i.log.at(-1).by], ['escalation', 'priority:5', 'protocolo']);
  assert.equal(inc.processDueSteps(), 0, 'una sola vez por visita');
  const aud = db.prepare(`SELECT detail FROM audit_log WHERE action = 'incident_escalation' ORDER BY id DESC LIMIT 1`).get();
  assert.equal(JSON.parse(aud.detail).do, 'priority');
  // Notificar: queda en el log
  await adv(id, 'a');
  pastDue(id, 'q');
  assert.equal(inc.processDueSteps(), 1);
  i = await get(id);
  assert.equal(i.log.at(-1).result, 'notify');
  assert.deepEqual(i.activeKeys, ['q'], 'el paso sigue pendiente');
  // Nueva visita: se vuelve a programar
  await adv(id, 'q', 'no');
  assert.ok(stepOf(await get(id), 'a').dueAt, 'otra visita, otro vencimiento');
  // Si el paso ya no está pendiente no escala
  await adv(id, 'a');
  await adv(id, 'q', 'yes');
  pastDue(id, 'a');
  assert.equal(inc.processDueSteps(), 0);
});

test('subprotocolo expandido en línea; ciclos, autorreferencia y profundidad rechazados', async () => {
  const sub = await mkOk('Sub A', [S, N('s1', 'action', 'Paso del sub'), END], [E('start', 's1'), E('s1', 'end')]);
  const main = await mkOk(
    'Principal',
    [S, N('m1', 'action', 'Antes'), N('sp', 'subprotocol', 'Llamar sub', { config: { protocolId: sub.id } }), N('m2', 'action', 'Después'), END],
    [E('start', 'm1'), E('m1', 'sp'), E('sp', 'm2'), E('m2', 'end')]
  );
  let i = await run(main.id);
  assert.ok(i.steps.some((s) => s.key === 's1_s1' && s.text === 'Paso del sub'));
  assert.ok(!i.steps.some((s) => s.key === 's1_end'), 'el fin del sub no se copia');
  assert.equal(i.steps.filter((s) => s.type === 'end').length, 1);
  assert.deepEqual(i.activeKeys, ['m1']);
  let r = await adv(i.id, 'm1');
  assert.deepEqual(r.data.activeKeys, ['s1_s1']);
  r = await adv(i.id, 's1_s1');
  assert.deepEqual(r.data.activeKeys, ['m2']);
  r = await adv(i.id, 'm2');
  assert.equal(r.data.currentKey, 'end');

  // Anidado: P3 -> P2 -> P1
  const p2 = await mkOk('Nivel 2', [S, N('x', 'subprotocol', 'Sub', { config: { protocolId: sub.id } }), END], [E('start', 'x'), E('x', 'end')]);
  const p3 = await mkOk('Nivel 3', [S, N('y', 'subprotocol', 'Sub', { config: { protocolId: p2.id } }), END], [E('start', 'y'), E('y', 'end')]);
  const n = await run(p3.id);
  assert.ok(n.steps.some((s) => s.text === 'Paso del sub'));
  assert.deepEqual(n.activeKeys.length, 1);
  assert.match(n.activeKeys[0], /^s\d+_s\d+_s1$/);

  // Rechazos
  const upd = (id, nodes, edges) => call('PUT', `/api/protocols/${id}`, { name: 'X', nodes, edges });
  assert.match((await upd(sub.id, [S, N('z', 'subprotocol', 'Yo', { config: { protocolId: sub.id } }), END], [E('start', 'z'), E('z', 'end')])).data.message, /propio protocolo/);
  assert.match((await upd(sub.id, [S, N('z', 'subprotocol', 'Ciclo', { config: { protocolId: main.id } }), END], [E('start', 'z'), E('z', 'end')])).data.message, /ciclo entre protocolos/);
  assert.match((await upd(sub.id, [S, N('z', 'subprotocol', 'Ciclo largo', { config: { protocolId: p3.id } }), END], [E('start', 'z'), E('z', 'end')])).data.message, /ciclo entre protocolos/);
  assert.match((await mk('Fantasma', [S, N('z', 'subprotocol', 'Nada', { config: { protocolId: 99999 } }), END], [E('start', 'z'), E('z', 'end')])).data.message, /protocolo inexistente/);
  // Profundidad: p3 ya tiene 3 niveles (p3 -> p2 -> sub); un 4.º nivel se rechaza
  const p4 = await mk('Nivel 4', [S, N('w', 'subprotocol', 'Sub', { config: { protocolId: p3.id } }), END], [E('start', 'w'), E('w', 'end')]);
  assert.equal(p4.status, 201, 'tres niveles de anidamiento son válidos');
  const p5 = await mk('Nivel 5', [S, N('w', 'subprotocol', 'Sub', { config: { protocolId: p4.data.id } }), END], [E('start', 'w'), E('w', 'end')]);
  assert.equal(p5.status, 400);
  assert.match(p5.data.message, /profundidad máxima/);
});

test('fin con closeAlarm y resultado: cierra incidencia y alarma', async () => {
  const p = await mkOk(
    'Cierra sola',
    [S, N('a', 'action', 'Confirmar'), N('e2', 'end', 'Resuelta', { config: { outcome: 'Falsa alarma', closeAlarm: true } }), END],
    [E('start', 'a'), E('a', 'e2'), E('a', 'end')]
  );
  const ev = fire(await mkAlarm({ protocolId: p.id }));
  const r = await adv(ev.incidentId, 'a');
  assert.equal(r.status, 200);
  assert.equal(r.data.state, 'closed');
  assert.equal(r.data.outcome, 'Falsa alarma');
  assert.equal(r.data.closeReason, null, 'cierre normal, no "sin completar"');
  assert.equal(r.data.currentKey, 'e2');
  assert.equal(r.data.log.find((l) => l.key === 'e2').note, 'Falsa alarma');
  const event = (await call('GET', `/api/alarm-events/${ev.id}`)).data;
  assert.equal(event.state, 'closed');
  const aud = db.prepare(`SELECT detail FROM audit_log WHERE action = 'alarm_event_closed' ORDER BY id DESC LIMIT 1`).get();
  assert.equal(JSON.parse(aud.detail).outcome, 'Falsa alarma');
  assert.equal((await adv(ev.incidentId, 'a')).data.error, 'INCIDENT_CLOSED');
});

test('protección contra bucles automáticos', async () => {
  const cfg = { by: 'priority', rules: [{ id: 'r', label: 'Alta', min: 5, max: 5 }] };
  const p = await mkOk(
    'Bucle',
    [S, N('c1', 'condition', 'C1', { config: cfg }), N('c2', 'condition', 'C2', { config: cfg }), END],
    [E('start', 'c1'), E('c1', 'end', 'r'), E('c1', 'c2', 'else'), E('c2', 'end', 'r'), E('c2', 'c1', 'else')]
  );
  const before = db.prepare('SELECT COUNT(*) AS c FROM incidents').get().c;
  const r = await call('POST', '/api/incidents', { protocolId: p.id });
  assert.equal(r.status, 409);
  assert.equal(r.data.error, 'FLOW_LOOP');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM incidents').get().c, before, 'no queda una incidencia a medias');
});

test('recuperación al arrancar: acciones interrumpidas pasan por error y los vencidos se procesan', async () => {
  const p = await mkOk(
    'Reinicio',
    [S, N('w', 'wait', 'Esperar', { config: { seconds: 3600 } }), N('x', 'auto_action', 'Auto', { config: { action: 'alarm', alarmId: (await mkAlarm({})).id } }), N('ok', 'action'), N('bad', 'action', 'Error'), END],
    [E('start', 'w'), E('w', 'x'), E('x', 'ok', 'ok'), E('x', 'bad', 'error'), E('ok', 'end'), E('bad', 'end')]
  );
  const orig = inc.autoExecutors.alarm;
  inc.autoExecutors.alarm = () => new Promise(() => {}); // nunca termina (simula un cierre del servidor a mitad)
  try {
    const i = await run(p.id);
    pastDue(i.id, 'w');
    inc.processDueSteps();
    assert.equal(stepOf(await get(i.id), 'x').running, true);
    inc.initProtocolRuntime();
    const j = await get(i.id);
    assert.deepEqual(j.activeKeys, ['bad']);
    assert.match(j.log.find((l) => l.type === 'auto_action').note, /reinicio/);
  } finally {
    inc.autoExecutors.alarm = orig;
  }
});
