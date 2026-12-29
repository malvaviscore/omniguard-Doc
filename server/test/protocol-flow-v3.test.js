// Protocolos v3 (paridad con Mission Control): opciones por paso, variables en textos, validación automática, esperas por
// tiempo/evento/estado/prioridad/procedimiento, unión 'any', acciones automáticas nuevas, cámara en reproducción y CSV.
// Base temporal (nunca server/data).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-flow3-'));
fs.mkdirSync(WORK, { recursive: true });
const dbFile = path.join(WORK, 'flow3-test.db');
for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
process.env.DB_FILE = dbFile;
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex');

const { db, migrate } = await import('../src/db.js');
const { default: express } = await import('express');
const { protocolsRouter, incidentsRouter } = await import('../src/routes/incidents.js');
const { alarmsRouter, alarmEventsRouter } = await import('../src/routes/alarms.js');
const { activateAlarm, ackEvent, setEventPriority, getEvent } = await import('../src/services/alarms.js');
const { validateGraph } = await import('../src/services/protocolGraph.js');
const { emitSafe } = await import('../src/bus.js');
const { renderTemplate, TEMPLATE_VARS } = await import('../src/services/protocolTemplate.js');
const { parseCsv } = await import('../src/services/protocolCsv.js');
const inc = await import('../src/services/incidents.js');
migrate();

const adminId = db.prepare(`SELECT id FROM users WHERE username = 'admin'`).get().id;
const ALL = { permissions: { alarms: 'write', incidents: 'write', video: 'write', maps: 'write', devices: 'write', access: 'write' }, operator: true };
const NO_ALARMS = { permissions: { incidents: 'write', video: 'write' }, operator: true };
const NO_VIDEO = { permissions: { incidents: 'write', alarms: 'write' }, operator: true };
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

async function call(method, url, body, user = ALL, raw = false) {
  const r = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': raw ? 'text/csv' : 'application/json' } : {}), ...(user ? { 'x-test-user': JSON.stringify(user) } : {}) },
    body: body !== undefined ? (raw ? body : JSON.stringify(body)) : undefined,
  });
  const text = await r.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* sin cuerpo JSON */
  }
  return { status: r.status, data, text, headers: r.headers };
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
const skip = (id, key, reason, user = ALL) => call('POST', `/api/incidents/${id}/skip`, { key, reason }, user);
const stepOf = (i, key) => i.steps.find((s) => s.key === key);
const g = (nodes, edges, opts) => validateGraph(nodes, edges, opts);
const errOf = (nodes, edges, opts) => g(nodes, edges, opts).error;
let seq = 0;
const mkAlarm = async (body) => {
  const r = await call('POST', '/api/alarms', { name: `Alarma v3 ${++seq}`, priority: 2, ...body });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const fire = (alarm, opts = {}) => activateAlarm(alarm.id, { source: 'manual', by: 'admin', userId: adminId, ...opts }).event;
const pastDue = (incId, key) => db.prepare('UPDATE incident_steps SET due_at = ? WHERE incident_id = ? AND key = ?').run(new Date(Date.now() - 1000).toISOString(), incId, key);
const pastOverdue = (incId, key) => db.prepare('UPDATE incident_steps SET overdue_at = ? WHERE incident_id = ? AND key = ?').run(new Date(Date.now() - 1000).toISOString(), incId, key);
const YN = [{ id: 'yes', label: 'Sí' }, { id: 'no', label: 'No' }];

let devAccess;
let devGeneric;
let camA;
let groupName;
test('preparación de dispositivos, grupo y cámaras', () => {
  const insDev = db.prepare(`INSERT INTO devices(name, mqtt_username, mqtt_password_hash, created_at, category) VALUES (?,?,?,?,?)`);
  devAccess = Number(insDev.run('Puerta principal', 'v3a', 'x', iso(), 'access').lastInsertRowid);
  devGeneric = Number(insDev.run('Sirena', 'v3g', 'x', iso(), 'generic').lastInsertRowid);
  camA = Number(db.prepare(`INSERT INTO cameras(name, host, port, created_at) VALUES ('Cam v3', '10.0.0.8', 554, ?)`).run(iso()).lastInsertRowid);
  groupName = 'Edificio Norte';
  const gid = Number(db.prepare(`INSERT INTO device_groups(name, created_at) VALUES (?, ?)`).run(groupName, iso()).lastInsertRowid);
  db.prepare('UPDATE devices SET group_id = ? WHERE id = ?').run(gid, devAccess);
  assert.ok(devAccess && devGeneric && camA);
});

// ---------------------------------------------------------------------------------------------------------------------
test('validación: opciones por paso (forceComment, skippable, links, min/max)', () => {
  const one = (node) => g([S, node, END], [E('start', node.key), E(node.key, 'end')]);
  const A = (config, extra = {}) => N('a', 'action', 'Revisar', { config, ...extra });
  assert.deepEqual(one(A({ forceComment: true, skippable: true, minSeconds: 5, maxSeconds: 60, links: [{ label: 'Manual', url: 'https://x.test/a' }] })).value.nodes[1].config, {
    forceComment: true, skippable: true, links: [{ label: 'Manual', url: 'https://x.test/a' }], minSeconds: 5, maxSeconds: 60,
  });
  assert.deepEqual(one(A({ forceComment: false, skippable: false })).value.nodes[1].config, {}, 'claves falsas no se guardan');
  assert.match(one(A({ skippable: true }, { required: true })).error, /obligatorio .* no puede ser omitible/);
  assert.match(one(A({ links: [{ label: 'x', url: 'javascript:alert(1)' }] })).error, /http o https/);
  assert.match(one(A({ links: [{ label: 'x', url: 'data:text/html,hola' }] })).error, /http o https/);
  assert.match(one(A({ links: [{ label: 'x', url: 'ftp://a.test' }] })).error, /http o https/);
  assert.match(one(A({ links: [{ label: '', url: 'https://a.test' }] })).error, /1 a 60/);
  assert.match(one(A({ links: [{ label: 'x', url: `https://a.test/${'a'.repeat(500)}` }] })).error, /500/);
  assert.match(one(A({ links: Array.from({ length: 11 }, (_, i) => ({ label: `l${i}`, url: 'http://a.test' })) })).error, /hasta 10 enlaces/);
  assert.equal(one(A({ links: Array.from({ length: 10 }, (_, i) => ({ label: `l${i}`, url: 'http://a.test' })) })).error, undefined);
  assert.match(one(A({ minSeconds: -1 })).error, /entre 0 y 604800/);
  assert.match(one(A({ maxSeconds: 604801 })).error, /entre 0 y 604800/);
  assert.match(one(A({ minSeconds: 30, maxSeconds: 10 })).error, /mínimo .* no puede superar/);
  assert.equal(one(A({ minSeconds: 10, maxSeconds: 10 })).error, undefined);
  // pregunta omitible: exige skipAnswer válido; 10 respuestas
  const Q = (config) => N('q', 'question', '¿Ok?', { config });
  const two = (config) => g([S, Q(config), END], [E('start', 'q'), E('q', 'end', 'yes'), E('q', 'end', 'no')]);
  assert.match(two({ answers: YN, skippable: true }).error, /skipAnswer/);
  assert.match(two({ answers: YN, skippable: true, skipAnswer: 'zz' }).error, /skipAnswer/);
  assert.equal(two({ answers: YN, skippable: true, skipAnswer: 'no' }).value.nodes[1].config.skipAnswer, 'no');
  assert.equal(two({ answers: YN, skipAnswer: 'no' }).value.nodes[1].config.skipAnswer, undefined, 'sin skippable se descarta');
  const ten = Array.from({ length: 10 }, (_, i) => ({ id: `r${i}`, label: `R${i}` }));
  assert.equal(g([S, Q({ answers: ten }), END], [E('start', 'q'), ...ten.map((a) => E('q', 'end', a.id))]).error, undefined);
  assert.match(errOf([S, Q({ answers: [...ten, { id: 'r10', label: 'R10' }] }), END], [E('start', 'q')]), /entre 2 y 10 respuestas/);
  // input y question admiten las mismas opciones
  assert.equal(g([S, N('i', 'input', 'Dato', { config: { kind: 'text', forceComment: true, maxSeconds: 5 } }), END], [E('start', 'i'), E('i', 'end')]).error, undefined);
});

test('validación: validación automática de respuestas y condición por dato ingresado', () => {
  const I = N('n', 'input', 'Temperatura', { config: { kind: 'number' } });
  const Q = (auto) => N('q', 'question', '¿Alta?', { config: { answers: [{ id: 'yes', label: 'Sí', ...(auto ? { auto } : {}) }, { id: 'no', label: 'No' }] } });
  const edges = [E('start', 'n'), E('n', 'q'), E('q', 'end', 'yes'), E('q', 'end', 'no')];
  const ok = g([S, I, Q({ by: 'input', key: 'n', op: 'gt', value: 30 }), END], edges);
  assert.equal(ok.error, undefined);
  assert.deepEqual(ok.value.nodes[2].config.answers[0].auto, { by: 'input', key: 'n', op: 'gt', value: '30' });
  assert.match(errOf([S, I, Q({ by: 'input', key: 'zz', op: 'gt', value: 1 }), END], edges), /entrada de datos inexistente/);
  assert.match(errOf([S, I, Q({ by: 'input', key: 'n', op: 'xx', value: 1 }), END], edges), /comparación inválida/);
  assert.match(errOf([S, I, Q({ by: 'input', key: 'n', op: 'gt', value: 'abc' }), END], edges), /número/);
  assert.match(errOf([S, I, Q({ by: 'zzz' }), END], edges), /validación automática inválida/);
  assert.match(errOf([S, I, Q({ by: 'priority', min: 4, max: 2 }), END], edges), /rango de prioridad/);
  assert.equal(g([S, I, Q({ by: 'priority', min: 3, max: 5 }), END], edges).error, undefined);
  assert.equal(g([S, I, Q({ by: 'schedule', days: [1], from: '08:00', to: '10:00' }), END], edges).error, undefined);
  // condition by input
  const C = (rules) => N('c', 'condition', 'Cond', { config: { by: 'input', rules } });
  const cedges = [E('start', 'n'), E('n', 'c'), E('c', 'end', 'r'), E('c', 'end', 'else')];
  assert.equal(g([S, I, C([{ id: 'r', label: 'Mucho', key: 'n', op: 'gte', value: '10' }]), END], cedges).error, undefined);
  assert.match(errOf([S, I, C([{ id: 'r', label: 'Mucho', key: 'otro', op: 'gte', value: '10' }]), END], cedges), /entrada de datos inexistente/);
});

test('validación: esperas por modo, puertos y referencias', () => {
  const W = (config) => N('w', 'wait', 'Esperar', { config });
  const one = (config, extraNodes = [], extraEdges = []) => g([S, W(config), ...extraNodes, END], [E('start', 'w'), E('w', 'end'), ...extraEdges]);
  // duration compatible
  assert.deepEqual(one({ seconds: 30 }).value.nodes[1].config, { seconds: 30 });
  assert.deepEqual(one({ mode: 'duration', seconds: 30 }).value.nodes[1].config, { seconds: 30 }, 'duration es el modo por defecto y no se guarda');
  assert.match(one({ mode: 'raro' }).error, /modo/);
  // until_time
  assert.deepEqual(one({ mode: 'until_time', time: '23:30' }).value.nodes[1].config, { mode: 'until_time', time: '23:30' });
  assert.match(one({ mode: 'until_time', time: '25:00' }).error, /HH:MM/);
  // event
  assert.match(one({ mode: 'event', source: 'nada' }).error, /acceso, dispositivo, alarma o MQTT/);
  assert.match(one({ mode: 'event', source: 'access', eventTypes: ['abierta'] }).error, /tipo de evento inválido/);
  const ev = one({ mode: 'event', source: 'access', eventTypes: ['granted', 'denied'], deviceIds: [1] });
  assert.deepEqual(ev.value.nodes[1].config, { mode: 'event', source: 'access', deviceIds: [1], eventTypes: ['granted', 'denied'] });
  assert.equal(one({ mode: 'event', source: 'mqtt', eventTypes: ['open'], inputs: [1, 2] }).error, undefined);
  // timeout agrega el puerto 'timeout' (obligatorio conectarlo)
  assert.match(one({ mode: 'event', source: 'device', timeoutSeconds: 60 }).error, /salida «Tiempo agotado»/);
  assert.equal(one({ mode: 'event', source: 'device', timeoutSeconds: 60 }, [N('t', 'action', 'Plan B')], [E('w', 't', 'timeout'), E('t', 'end')]).error, undefined);
  assert.match(one({ mode: 'event', source: 'device', timeoutSeconds: 0 }).error, /entre 1 y 604800/);
  assert.match(errOf([S, W({ seconds: 5 }), END], [E('start', 'w'), E('w', 'end', 'timeout')]), /salida inválida/);
  // state / priority
  assert.match(one({ mode: 'state', state: 'otra' }).error, /reconocida o cerrada/);
  assert.equal(one({ mode: 'state', state: 'acknowledged' }).error, undefined);
  assert.match(one({ mode: 'priority', op: 'gte', priority: 9 }).error, /prioridad de 1 a 5/);
  assert.equal(one({ mode: 'priority', op: 'eq', priority: 3 }).error, undefined);
  // procedure
  const Q = N('q', 'question', '¿Listo?', { config: { answers: YN } });
  const qEdges = [E('start', 'q'), E('q', 'end', 'yes'), E('q', 'end', 'no')];
  const proc = (config) => g([S, W(config), Q, END], [E('start', 'w'), E('w', 'end'), ...qEdges]);
  assert.equal(proc({ mode: 'procedure', key: 'q', answers: ['yes'] }).error, undefined);
  assert.match(proc({ mode: 'procedure', key: 'zz', answers: ['yes'] }).error, /pregunta existente/);
  assert.match(proc({ mode: 'procedure', key: 'q', answers: ['maybe'] }).error, /no tiene/);
  assert.match(proc({ mode: 'procedure', key: 'q', answers: [] }).error, /pregunta y las respuestas/);
  // join any
  const J = (config) => g([S, N('a', 'action'), N('b', 'action'), N('j', 'join', 'Unir', { config }), END], [E('start', 'a'), E('start', 'b'), E('a', 'j'), E('b', 'j'), E('j', 'end')]);
  assert.deepEqual(J({ mode: 'any' }).value.nodes[3].config, { mode: 'any' });
  assert.deepEqual(J({ mode: 'all' }).value.nodes[3].config, {});
  assert.match(J({ mode: 'xx' }).error, /«all» o «any»/);
});

test('validación: acciones automáticas nuevas, cierre sin salidas y cámara en reproducción', () => {
  const X = (config) => N('x', 'auto_action', 'Auto', { config });
  const std = (config) => g([S, X(config), N('o', 'action'), N('e', 'action'), END], [E('start', 'x'), E('x', 'o', 'ok'), E('x', 'e', 'error'), E('o', 'end'), E('e', 'end')]);
  assert.equal(std({ action: 'ack_alarm' }).error, undefined);
  assert.equal(std({ action: 'set_description', text: 'Hola {alarma}' }).error, undefined);
  assert.match(std({ action: 'set_description', text: '' }).error, /descripción de 1 a 500/);
  assert.match(std({ action: 'set_description', text: 'x'.repeat(501) }).error, /descripción de 1 a 500/);
  assert.match(std({ action: 'ptz_home', cameraId: 'x' }).error, /cámara inexistente/);
  assert.match(std({ action: 'nada' }).error, /PTZ inicio o cierre/);
  // close: sin puertos de salida
  const closeOnly = (config) => g([S, X(config), N('a', 'action'), END], [E('start', 'a'), E('a', 'x'), E('a', 'end')]);
  assert.equal(closeOnly({ action: 'close', delaySeconds: 30, outcome: 'Resuelto' }).error, undefined);
  assert.deepEqual(closeOnly({ action: 'close' }).value.nodes[1].config, { action: 'close', delaySeconds: 0 });
  assert.match(closeOnly({ action: 'close', delaySeconds: 86401 }).error, /entre 0 y 86400/);
  assert.match(closeOnly({ action: 'close', outcome: 'x'.repeat(81) }).error, /demasiado largo/);
  assert.match(errOf([S, X({ action: 'close' }), END], [E('start', 'x'), E('x', 'end')]), /no puede tener conexiones de salida/);
  assert.match(errOf([S, X({ action: 'close' }), END], [E('start', 'x'), E('x', 'end', 'ok')]), /no puede tener conexiones de salida/);
  assert.equal(g([S, X({ action: 'close' })], [E('start', 'x')]).error, undefined, 'el cierre automático hace de fin');
  // show_camera
  const cam = (config) => g([S, N('c', 'show_camera', 'Ver', { config }), END], [E('start', 'c'), E('c', 'end')]);
  assert.deepEqual(cam({ cameraId: 1 }).value.nodes[1].config, { cameraId: 1 });
  assert.deepEqual(cam({ cameraId: 1, mode: 'playback', offsetSeconds: -120 }).value.nodes[1].config, { cameraId: 1, mode: 'playback', offsetSeconds: -120 });
  assert.deepEqual(cam({ cameraId: 1, mode: 'playback' }).value.nodes[1].config, { cameraId: 1, mode: 'playback', offsetSeconds: 0 });
  assert.match(cam({ cameraId: 1, mode: 'playback', offsetSeconds: -3601 }).error, /entre -3600 y 0/);
  assert.match(cam({ cameraId: 1, mode: 'playback', offsetSeconds: 5 }).error, /entre -3600 y 0/);
  assert.match(cam({ cameraId: 1, mode: 'x' }).error, /en vivo o reproducción/);
});

// ---------------------------------------------------------------------------------------------------------------------
test('ejecución: forceComment exige comentario; minSeconds da TOO_EARLY', async () => {
  const p = await mkOk(
    'Comentario y mínimo',
    [S, N('a', 'action', 'Hablar', { config: { forceComment: true } }), N('b', 'action', 'Esperar un poco', { config: { minSeconds: 60 } }), END],
    [E('start', 'a'), E('a', 'b'), E('b', 'end')]
  );
  const i = await run(p.id);
  const r = await adv(i.id, 'a');
  assert.equal(r.status, 400);
  assert.equal(r.data.error, 'VALIDATION');
  assert.equal(r.data.message, 'Este paso requiere un comentario');
  assert.equal((await adv(i.id, 'a', 'done', { note: '   ' })).status, 400, 'solo espacios no cuenta');
  assert.equal((await adv(i.id, 'a', 'done', { note: 'Hablé con el guardia' })).status, 200);
  const early = await adv(i.id, 'b');
  assert.equal(early.status, 409);
  assert.equal(early.data.error, 'TOO_EARLY');
  assert.ok(early.data.remainingSeconds >= 55 && early.data.remainingSeconds <= 60, String(early.data.remainingSeconds));
  assert.ok((await get(i.id)).steps.find((s) => s.key === 'b').activeSince, 'activeSince para la cuenta regresiva');
  db.prepare(`UPDATE incident_path SET at = ? WHERE incident_id = ? AND key = 'b'`).run(new Date(Date.now() - 61000).toISOString(), i.id);
  assert.equal((await adv(i.id, 'b')).status, 200);
});

test('ejecución: omitir un paso (skip) con motivo, log, auditoría y respuesta por defecto en preguntas', async () => {
  const p = await mkOk(
    'Omitible',
    [
      S,
      N('a', 'action', 'Opcional', { config: { skippable: true } }),
      N('q', 'question', '¿Avisar?', { config: { answers: YN, skippable: true, skipAnswer: 'no' } }),
      N('s', 'action', 'Avisar'),
      N('m', 'action', 'Obligatorio', { required: true }),
      END,
    ],
    [E('start', 'a'), E('a', 'q'), E('q', 's', 'yes'), E('q', 'm', 'no'), E('s', 'end'), E('m', 'end')]
  );
  const i = await run(p.id);
  assert.equal((await skip(i.id, 'a', '')).status, 400);
  assert.equal((await skip(i.id, 'a', 'x'.repeat(501))).status, 400);
  assert.equal((await call('POST', `/api/incidents/${i.id}/skip`, { reason: 'x' })).status, 400, 'falta key');
  assert.equal((await skip(i.id, 'q', 'no está activo')).data.error, 'STALE_STEP');
  const r = await skip(i.id, 'a', 'No aplica hoy');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.activeKeys, ['q']);
  const l = r.data.log.find((x) => x.type === 'skip');
  assert.deepEqual([l.key, l.result, l.note, l.by], ['a', 'skip', 'No aplica hoy', 'admin']);
  const aud = db.prepare(`SELECT detail FROM audit_log WHERE action = 'incident_skip' ORDER BY id DESC LIMIT 1`).get();
  assert.equal(JSON.parse(aud.detail).reason, 'No aplica hoy');
  // pregunta: sigue por skipAnswer ('no' -> m)
  const r2 = await skip(i.id, 'q', 'Sin personal');
  assert.deepEqual(r2.data.activeKeys, ['m']);
  assert.equal(stepOf(r2.data, 'q').answer, 'no');
  // un paso no omitible
  assert.equal((await skip(i.id, 'm', 'quiero')).data.error, 'NOT_SKIPPABLE');
  assert.equal((await skip(i.id, 'm', 'quiero')).status, 409);
});

test('ejecución: maxSeconds marca el paso como vencido una vez por visita', async () => {
  const p = await mkOk('Máximo', [S, N('a', 'action', 'Rápido', { config: { maxSeconds: 30, escalate: { minutes: 5, do: 'notify' } } }), END], [E('start', 'a'), E('a', 'end')]);
  let i = await run(p.id);
  const s = stepOf(i, 'a');
  assert.ok(s.overdueAt && Date.parse(s.overdueAt) > Date.now() + 25000, 'overdueAt ~ ahora + 30 s');
  assert.equal(s.overdue, false);
  assert.equal(inc.processDueSteps(), 0);
  pastOverdue(i.id, 'a');
  assert.equal(inc.processDueSteps(), 1);
  i = await get(i.id);
  assert.equal(stepOf(i, 'a').overdue, true);
  assert.equal(stepOf(i, 'a').overdueAt, null);
  const l = i.log.find((x) => x.type === 'overdue');
  assert.deepEqual([l.key, l.result, l.by], ['a', 'overdue', 'protocolo']);
  assert.equal(inc.processDueSteps(), 0, 'una sola vez');
  // convive con el escalamiento
  pastDue(i.id, 'a');
  assert.equal(inc.processDueSteps(), 1);
  assert.ok((await get(i.id)).log.some((x) => x.type === 'escalation'));
  // avanzar limpia todo
  const j = await adv(i.id, 'a');
  assert.equal(stepOf(j.data, 'a').overdueAt, null);
});

// ---------------------------------------------------------------------------------------------------------------------
test('plantillas: renderTemplate, variables en getIncident y GET /api/protocols/variables', async () => {
  assert.equal(renderTemplate('Hola {x} {alarma}', { vars: { alarma: 'Fuego' } }), 'Hola {x} Fuego', 'las desconocidas quedan literales');
  assert.equal(renderTemplate('{input:k} y {input:}', { input: (k) => (k === 'k' ? 7 : null), vars: {} }), '7 y {input:}');
  assert.equal(renderTemplate('{dispositivo}!', { vars: { dispositivo: null } }), '!', 'conocida sin valor = vacío');
  assert.equal(renderTemplate('<b>{alarma}</b>', { vars: { alarma: '<i>x</i>' } }), '<b><i>x</i></b>', 'no escapa nada');

  const v = await call('GET', '/api/protocols/variables');
  assert.equal(v.status, 200);
  const names = v.data.variables.map((x) => x.name);
  for (const n of ['alarma', 'prioridad', 'prioridad_num', 'evento', 'detalle', 'dispositivo', 'grupo', 'mapa', 'fecha', 'hora', 'operador', 'incidencia', 'input:KEY']) assert.ok(names.includes(n), n);
  assert.equal(v.data.variables.length, TEMPLATE_VARS.length);
  assert.ok(v.data.variables.every((x) => x.description && x.token));
  assert.deepEqual(v.data.eventTypes.access, ['granted', 'denied', 'manual_open', 'manual_release', 'manual_lock', 'manual_normal']);
  assert.deepEqual(v.data.eventTypes.device, ['online', 'offline', 'fault', 'alarm']);

  const text = 'Revisar {dispositivo} ({grupo}) por {alarma}: {prioridad}/{prioridad_num} ev {evento} inc {incidencia} «{detalle}» {nada} dato={input:dato} op={operador}';
  const p = await mkOk(
    'Plantillas',
    [
      S,
      N('dato', 'input', 'Temperatura de {dispositivo}', { config: { kind: 'text' } }),
      N('a', 'action', text, { config: { links: [{ label: 'Plano de {grupo}', url: 'https://x.test/p' }] } }),
      N('q', 'question', '¿Ir a {dispositivo}?', { config: { answers: [{ id: 'yes', label: 'Ir a {dispositivo}' }, { id: 'no', label: 'No' }] } }),
      N('e', 'end', 'Fin', { config: { outcome: 'Resuelta {alarma}', closeAlarm: true } }),
    ],
    [E('start', 'dato'), E('dato', 'a'), E('a', 'q'), E('q', 'e', 'yes'), E('q', 'e', 'no')]
  );
  const alarm = await mkAlarm({ priority: 4, protocolId: p.id });
  const ev = fire(alarm, { deviceId: devAccess, detail: 'Puerta forzada' });
  let i = await get(ev.incidentId);
  const a = stepOf(i, 'a');
  assert.equal(a.text, text, 'el texto original no se altera');
  assert.equal(a.textRendered, `Revisar Puerta principal (${groupName}) por ${alarm.name}: Alta/4 ev ${ev.id} inc ${i.id} «Puerta forzada» {nada} dato= op=admin`.replace('op=admin', `op=${i.openedBy}`));
  assert.equal(stepOf(i, 'dato').textRendered, 'Temperatura de Puerta principal');
  assert.deepEqual(a.linksRendered, [{ label: `Plano de ${groupName}`, url: 'https://x.test/p' }]);
  assert.deepEqual(stepOf(i, 'q').answersRendered, [{ id: 'yes', label: 'Ir a Puerta principal' }, { id: 'no', label: 'No' }]);
  assert.equal(stepOf(i, 'q').config.answers[0].label, 'Ir a {dispositivo}');
  assert.equal(stepOf(i, 'e').outcomeRendered, `Resuelta ${alarm.name}`);
  // {input:dato} y {operador} tras avanzar; el cambio de prioridad se refleja
  assert.equal((await adv(i.id, 'dato', 'done', { value: '38 grados' })).status, 200);
  setEventPriority(ev.id, 5, { by: 'admin', userId: adminId });
  i = await get(i.id);
  assert.match(stepOf(i, 'a').textRendered, /Crítica\/5 .* dato=38 grados op=admin$/);
  // el resultado se fija renderizado al cerrar
  await adv(i.id, 'a');
  const done = await adv(i.id, 'q', 'yes');
  assert.equal(done.data.state, 'closed');
  assert.equal(done.data.outcome, `Resuelta ${alarm.name}`);
});

test('plantillas: set_description guarda la descripción de la incidencia con variables', async () => {
  const p = await mkOk(
    'Descripción',
    [S, N('x', 'auto_action', 'Describir', { config: { action: 'set_description', text: 'Incidente en {dispositivo} ({alarma})' } }), N('o', 'action', 'Seguir'), N('bad', 'action', 'Error'), END],
    [E('start', 'x'), E('x', 'o', 'ok'), E('x', 'bad', 'error'), E('o', 'end'), E('bad', 'end')]
  );
  const alarm = await mkAlarm({ protocolId: p.id });
  const ev = fire(alarm, { deviceId: devGeneric });
  await inc.whenIdle();
  const i = await get(ev.incidentId);
  assert.equal(i.description, `Incidente en Sirena (${alarm.name})`);
  assert.deepEqual(i.activeKeys, ['o']);
});

// ---------------------------------------------------------------------------------------------------------------------
test('ejecución: validación automática (auto) de respuestas y condición por dato ingresado', async () => {
  const p = await mkOk(
    'Auto respuesta',
    [
      S,
      N('n', 'input', 'Temperatura', { config: { kind: 'number' } }),
      N('q', 'question', '¿Alta?', {
        config: { answers: [{ id: 'hi', label: 'Alta', auto: { by: 'input', key: 'n', op: 'gt', value: 30 } }, { id: 'lo', label: 'Baja' }] },
      }),
      N('A', 'action', 'Enfriar'),
      N('B', 'action', 'Nada'),
      END,
    ],
    [E('start', 'n'), E('n', 'q'), E('q', 'A', 'hi'), E('q', 'B', 'lo'), E('A', 'end'), E('B', 'end')]
  );
  const i = await run(p.id);
  const r = await adv(i.id, 'n', 'done', { value: '35' });
  assert.deepEqual(r.data.activeKeys, ['A'], 'respondió sola');
  const l = r.data.log.find((x) => x.type === 'auto_answer');
  assert.deepEqual([l.key, l.result, l.by], ['q', 'hi', 'protocolo']);
  assert.equal(stepOf(r.data, 'q').answer, 'hi');
  const j = await run(p.id);
  const r2 = await adv(j.id, 'n', 'done', { value: '12' });
  assert.deepEqual(r2.data.activeKeys, ['q'], 'no coincide: la responde el operador');
  assert.equal(r2.data.log.some((x) => x.type === 'auto_answer'), false);

  // por prioridad (la primera respuesta que coincide, en orden)
  const pp = await mkOk(
    'Auto prioridad',
    [S, N('q', 'question', '¿Crítica?', { config: { answers: [{ id: 'a', label: 'Alta', auto: { by: 'priority', min: 4, max: 5 } }, { id: 'b', label: 'Otra', auto: { by: 'priority', min: 1, max: 5 } }] } }), N('A', 'action', 'A'), N('B', 'action', 'B'), END],
    [E('start', 'q'), E('q', 'A', 'a'), E('q', 'B', 'b'), E('A', 'end'), E('B', 'end')]
  );
  assert.deepEqual((await get(fire(await mkAlarm({ priority: 5, protocolId: pp.id })).incidentId)).activeKeys, ['A']);
  assert.deepEqual((await get(fire(await mkAlarm({ priority: 2, protocolId: pp.id })).incidentId)).activeKeys, ['B']);

  // condition by input: operadores y texto
  const cond = await mkOk(
    'Cond input',
    [
      S,
      N('t', 'input', 'Texto', { config: { kind: 'text' } }),
      N('c', 'condition', 'Según texto', { config: { by: 'input', rules: [{ id: 'r1', label: 'Contiene', key: 't', op: 'contains', value: 'fuego' }, { id: 'r2', label: 'Igual', key: 't', op: 'eq', value: 'HUMO' }, { id: 'r3', label: 'Distinto', key: 't', op: 'ne', value: 'nada' }] } }),
      N('a1', 'action', 'a1'), N('a2', 'action', 'a2'), N('a3', 'action', 'a3'), N('ae', 'action', 'ae'), END,
    ],
    [E('start', 't'), E('t', 'c'), E('c', 'a1', 'r1'), E('c', 'a2', 'r2'), E('c', 'a3', 'r3'), E('c', 'ae', 'else'), E('a1', 'end'), E('a2', 'end'), E('a3', 'end'), E('ae', 'end')]
  );
  const go = async (v) => (await adv((await run(cond.id)).id, 't', 'done', { value: v })).data.activeKeys[0];
  assert.equal(await go('hay FUEGO aquí'), 'a1');
  assert.equal(await go('humo'), 'a2', 'eq sin distinguir mayúsculas');
  assert.equal(await go('otra cosa'), 'a3');
  assert.equal(await go('nada'), 'ae');
  assert.equal(inc.compareInput('10', 'eq', '10.0'), true, 'eq numérico');
  assert.equal(inc.compareInput('abc', 'gt', '1'), false);
  assert.equal(inc.compareInput('5', 'lte', '5'), true);
});

// ---------------------------------------------------------------------------------------------------------------------
test('esperas: hasta una hora (HH:MM local) y puerto por defecto', async () => {
  const d = new Date(Date.now() - 60000);
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const p = await mkOk('Hasta hora', [S, N('w', 'wait', 'Hasta la hora', { config: { mode: 'until_time', time: hhmm } }), N('a', 'action', 'Luego'), END], [E('start', 'w'), E('w', 'a'), E('a', 'end')]);
  let i = await run(p.id);
  const due = Date.parse(stepOf(i, 'w').dueAt);
  assert.ok(due > Date.now() + 22 * 3600 * 1000 && due < Date.now() + 24 * 3600 * 1000 + 1000, 'si ya pasó hoy, mañana');
  const dd = new Date(due);
  assert.equal(`${String(dd.getHours()).padStart(2, '0')}:${String(dd.getMinutes()).padStart(2, '0')}`, hhmm);
  pastDue(i.id, 'w');
  assert.equal(inc.processDueSteps(), 1);
  i = await get(i.id);
  assert.deepEqual(i.activeKeys, ['a']);
  const later = new Date(Date.now() + 2 * 3600 * 1000);
  const hh2 = `${String(later.getHours()).padStart(2, '0')}:${String(later.getMinutes()).padStart(2, '0')}`;
  const p2 = await mkOk('Hasta hora hoy', [S, N('w', 'wait', 'Hasta', { config: { mode: 'until_time', time: hh2, skippable: true } }), END], [E('start', 'w'), E('w', 'end')]);
  const j = await run(p2.id);
  const due2 = Date.parse(stepOf(j, 'w').dueAt);
  assert.ok(due2 > Date.now() + 1.5 * 3600 * 1000 && due2 < Date.now() + 2.1 * 3600 * 1000 || due2 > Date.now() + 22 * 3600 * 1000, 'hoy si aún no pasó (o mañana si cruza la medianoche)');
  assert.equal((await adv(j.id, 'w')).status, 200, 'omitible');
});

test('esperas: por evento (acceso, dispositivo, alarma, mqtt) con filtros y puerto timeout', async () => {
  const mkEv = (cfg) =>
    mkOk(
      'Evento ' + JSON.stringify(cfg).slice(0, 30),
      [S, N('w', 'wait', 'Esperar evento', { config: { mode: 'event', ...cfg } }), N('ok', 'action', 'Llegó'), ...(cfg.timeoutSeconds ? [N('to', 'action', 'Plan B')] : []), END],
      [E('start', 'w'), E('w', 'ok'), ...(cfg.timeoutSeconds ? [E('w', 'to', 'timeout'), E('to', 'end')] : []), E('ok', 'end')]
    );
  // acceso concedido en la puerta indicada
  const pa = await mkEv({ source: 'access', deviceIds: [devAccess], eventTypes: ['granted'], timeoutSeconds: 600 });
  let i = await run(pa.id);
  assert.equal(stepOf(i, 'w').config.mode, 'event');
  assert.ok(stepOf(i, 'w').dueAt, 'timeoutSeconds fija el vencimiento');
  emitSafe('access:card', { type: 'denied', deviceId: devAccess });
  emitSafe('access:card', { type: 'granted', deviceId: devGeneric });
  assert.deepEqual((await get(i.id)).activeKeys, ['w'], 'no coincide el tipo ni el dispositivo');
  emitSafe('access:card', { type: 'granted', deviceId: devAccess });
  i = await get(i.id);
  assert.deepEqual(i.activeKeys, ['ok']);
  assert.equal(i.log.find((l) => l.type === 'wait').result, 'done');
  // timeout -> puerto 'timeout'
  const j = await run(pa.id);
  pastDue(j.id, 'w');
  inc.processDueSteps();
  const j2 = await get(j.id);
  assert.deepEqual(j2.activeKeys, ['to']);
  assert.equal(j2.log.find((l) => l.type === 'wait').result, 'timeout');
  // dispositivo offline (sin filtro de dispositivo)
  const pd = await mkEv({ source: 'device', eventTypes: ['offline'] });
  const k = await run(pd.id);
  emitSafe('device:status', { deviceId: devGeneric, status: 'online', prev: 'offline' });
  assert.deepEqual((await get(k.id)).activeKeys, ['w']);
  emitSafe('device:status', { deviceId: devGeneric, status: 'offline', prev: 'online' });
  assert.deepEqual((await get(k.id)).activeKeys, ['ok']);
  // mqtt: estado de una entrada concreta
  const pm = await mkEv({ source: 'mqtt', eventTypes: ['open'], inputs: [3] });
  const m = await run(pm.id);
  emitSafe('mqtt:input', { deviceId: devGeneric, input: 2, state: 'open' });
  emitSafe('mqtt:input', { deviceId: devGeneric, input: 3, state: 'closed' });
  assert.deepEqual((await get(m.id)).activeKeys, ['w']);
  emitSafe('mqtt:input', { deviceId: devGeneric, input: 3, state: 'open' });
  assert.deepEqual((await get(m.id)).activeKeys, ['ok']);
  // alarma activada (cualquiera de las indicadas)
  const other = await mkAlarm({});
  const pal = await mkEv({ source: 'alarm', eventTypes: ['activated'], alarmIds: [other.id] });
  const n = await run(pal.id);
  fire(await mkAlarm({}));
  assert.deepEqual((await get(n.id)).activeKeys, ['w'], 'otra alarma no cuenta');
  fire(other);
  assert.deepEqual((await get(n.id)).activeKeys, ['ok']);
  // un incidente cerrado ya no reacciona
  const closed = await run(pd.id);
  await call('POST', `/api/incidents/${closed.id}/close`, { force: true, reason: 'prueba' });
  emitSafe('device:status', { deviceId: devGeneric, status: 'offline', prev: 'online' });
  assert.equal((await get(closed.id)).state, 'closed');
});

test('esperas: por estado de la alarma, prioridad y reinicio del servidor', async () => {
  const proto = (wcfg) =>
    mkOk('Espera estado ' + JSON.stringify(wcfg).slice(0, 25), [S, N('w', 'wait', 'Esperar', { config: wcfg }), N('a', 'action', 'Después'), END], [E('start', 'w'), E('w', 'a'), E('a', 'end')]);
  // reconocida
  const ps = await proto({ mode: 'state', state: 'acknowledged' });
  const ev = fire(await mkAlarm({ protocolId: ps.id }));
  assert.deepEqual((await get(ev.incidentId)).activeKeys, ['w']);
  assert.equal(ackEvent(ev.id, 'admin', adminId).event.state, 'acknowledged');
  assert.deepEqual((await get(ev.incidentId)).activeKeys, ['a']);
  // ya cumplida al llegar: pasa de largo
  const pre = await mkOk('Estado ya cumplido', [S, N('x', 'action', 'Primero'), N('w', 'wait', 'Esperar', { config: { mode: 'state', state: 'acknowledged' } }), END], [E('start', 'x'), E('x', 'w'), E('w', 'end')]);
  const ev2 = fire(await mkAlarm({ protocolId: pre.id }));
  ackEvent(ev2.id, 'admin', adminId);
  const r = await adv(ev2.incidentId, 'x');
  assert.equal(r.data.currentKey, 'end');
  assert.deepEqual(r.data.activeKeys, []);
  // prioridad >= 5
  const pp = await proto({ mode: 'priority', op: 'gte', priority: 5 });
  const ev3 = fire(await mkAlarm({ priority: 2, protocolId: pp.id }));
  setEventPriority(ev3.id, 4, { by: 'admin', userId: adminId });
  assert.deepEqual((await get(ev3.incidentId)).activeKeys, ['w']);
  setEventPriority(ev3.id, 5, { by: 'admin', userId: adminId });
  assert.deepEqual((await get(ev3.incidentId)).activeKeys, ['a']);
  // prioridad eq 1 con tiempo máximo y puerto timeout
  const pt = await mkOk(
    'Prioridad con timeout',
    [S, N('w', 'wait', 'Esperar', { config: { mode: 'priority', op: 'lte', priority: 1, timeoutSeconds: 30 } }), N('a', 'action', 'Bajó'), N('t', 'action', 'No bajó'), END],
    [E('start', 'w'), E('w', 'a'), E('w', 't', 'timeout'), E('a', 'end'), E('t', 'end')]
  );
  const ev4 = fire(await mkAlarm({ priority: 3, protocolId: pt.id }));
  pastDue(ev4.incidentId, 'w');
  inc.processDueSteps();
  assert.deepEqual((await get(ev4.incidentId)).activeKeys, ['t']);
  // reinicio: se cumplió mientras el servidor estaba detenido (cambio directo en la base) y un evento posterior sigue funcionando
  const ev5 = fire(await mkAlarm({ protocolId: ps.id }));
  db.prepare(`UPDATE alarm_events SET state = 'acknowledged' WHERE id = ?`).run(ev5.id);
  const pe = await mkOk('Evento tras reinicio', [S, N('w', 'wait', 'Esperar', { config: { mode: 'event', source: 'device', eventTypes: ['fault'] } }), N('a', 'action', 'Falla'), END], [E('start', 'w'), E('w', 'a'), E('a', 'end')]);
  const k = await run(pe.id);
  inc.initProtocolRuntime();
  assert.deepEqual((await get(ev5.incidentId)).activeKeys, ['a'], 'initProtocolRuntime reevalúa las esperas por estado');
  assert.deepEqual((await get(k.id)).activeKeys, ['w']);
  emitSafe('device:status', { deviceId: devGeneric, status: 'fault', prev: 'online' });
  assert.deepEqual((await get(k.id)).activeKeys, ['a']);
});

test('esperas: por procedimiento (otra rama paralela responde una pregunta)', async () => {
  const p = await mkOk(
    'Procedimiento',
    [S, N('q', 'question', '¿Autorizar?', { config: { answers: YN } }), N('w', 'wait', 'Esperar autorización', { config: { mode: 'procedure', key: 'q', answers: ['yes'], timeoutSeconds: 3600 } }), N('a', 'action', 'Proceder'), N('t', 'action', 'Sin respuesta'), END],
    [E('start', 'q'), E('start', 'w'), E('q', 'end', 'yes'), E('q', 'end', 'no'), E('w', 'a'), E('w', 't', 'timeout'), E('a', 'end'), E('t', 'end')]
  );
  const i = await run(p.id);
  assert.deepEqual(new Set(i.activeKeys), new Set(['q', 'w']));
  const r = await adv(i.id, 'q', 'yes');
  assert.deepEqual(r.data.activeKeys, ['a'], 'la espera se cumplió con esa respuesta');
  assert.equal(r.data.log.find((l) => l.type === 'wait').result, 'done');
  const j = await run(p.id);
  const r2 = await adv(j.id, 'q', 'no');
  assert.deepEqual(r2.data.activeKeys, ['w'], 'otra respuesta: sigue esperando');
  pastDue(j.id, 'w');
  inc.processDueSteps();
  assert.deepEqual((await get(j.id)).activeKeys, ['t']);
  // la espera por procedimiento ya cumplida al llegar
  const late = await mkOk(
    'Procedimiento previo',
    [S, N('q', 'question', '¿Autorizar?', { config: { answers: YN } }), N('x', 'action', 'Demora'), N('w', 'wait', 'Esperar', { config: { mode: 'procedure', key: 'q', answers: ['yes'] } }), END],
    [E('start', 'q'), E('start', 'x'), E('q', 'end', 'yes'), E('q', 'end', 'no'), E('x', 'w'), E('w', 'end')]
  );
  const k = await run(late.id);
  await adv(k.id, 'q', 'yes');
  const r3 = await adv(k.id, 'x');
  assert.deepEqual(r3.data.activeKeys, [], 'pasó de largo');
  assert.equal(r3.data.currentKey, 'end');
});

// ---------------------------------------------------------------------------------------------------------------------
test('join any: continúa con la primera rama y descarta las demás; un ciclo abre otra visita', async () => {
  const p = await mkOk(
    'Unión any',
    [S, N('a', 'action', 'Rama A'), N('b', 'action', 'Rama B'), N('j', 'join', 'Primera', { config: { mode: 'any' } }), N('c', 'action', 'Después'), END],
    [E('start', 'a'), E('start', 'b'), E('a', 'j'), E('b', 'j'), E('j', 'c'), E('c', 'end')]
  );
  const i = await run(p.id);
  const r = await adv(i.id, 'a');
  assert.deepEqual(new Set(r.data.activeKeys), new Set(['b', 'c']));
  const r2 = await adv(i.id, 'b');
  assert.deepEqual(r2.data.activeKeys, ['c'], 'la rama B no genera un segundo token');
  const d = r2.data.log.find((l) => l.type === 'join' && l.result === 'discarded');
  assert.ok(d, 'el descarte queda en el log');
  assert.equal(r2.data.log.filter((l) => l.type === 'join' && l.result === 'done').length, 1);
  assert.equal((await adv(i.id, 'c')).data.currentKey, 'end');

  // ciclo: tras c vuelve a la unión (llegada desde aguas abajo) y abre una visita nueva
  const loop = await mkOk(
    'Unión any con ciclo',
    [S, N('a', 'action', 'A'), N('b', 'action', 'B'), N('j', 'join', 'Primera', { config: { mode: 'any' } }), N('q', 'question', '¿Repetir?', { config: { answers: YN } }), END],
    [E('start', 'a'), E('start', 'b'), E('a', 'j'), E('b', 'j'), E('j', 'q'), E('q', 'j', 'yes'), E('q', 'end', 'no')]
  );
  const l = await run(loop.id);
  await adv(l.id, 'a');
  const afterYes = await adv(l.id, 'q', 'yes');
  assert.ok(afterYes.data.activeKeys.includes('q'), 'volvió a pasar por la unión y llegó otra vez a q');
  assert.equal(afterYes.data.log.filter((x) => x.type === 'join' && x.result === 'done').length, 2);
});

test('acciones automáticas nuevas: ack_alarm, ptz_home, cierre inmediato y diferido', async () => {
  const calls = [];
  const orig = { ...inc.autoExecutors };
  inc.autoExecutors.ptz_home = async (cfg) => {
    calls.push(cfg);
  };
  try {
    const p = await mkOk(
      'Acks',
      [S, N('x', 'auto_action', 'Reconocer', { config: { action: 'ack_alarm' } }), N('h', 'auto_action', 'Inicio PTZ', { config: { action: 'ptz_home', cameraId: camA } }), N('o', 'action', 'Fin ok'), N('bad', 'action', 'Error'), END],
      [E('start', 'x'), E('x', 'h', 'ok'), E('x', 'bad', 'error'), E('h', 'o', 'ok'), E('h', 'bad', 'error'), E('o', 'end'), E('bad', 'end')]
    );
    const ev = fire(await mkAlarm({ protocolId: p.id }));
    await inc.whenIdle();
    assert.equal(getEvent(ev.id).state, 'acknowledged');
    assert.deepEqual((await get(ev.incidentId)).activeKeys, ['o']);
    assert.deepEqual(calls.map((c) => c.cameraId), [camA]);
    // sin alarma asociada: ack_alarm falla -> puerto error
    const i = await run(p.id);
    await inc.whenIdle();
    assert.deepEqual((await get(i.id)).activeKeys, ['bad']);

    // cierre inmediato: cierra incidencia y alarma con resultado renderizado
    const pc = await mkOk('Cierre 0', [S, N('a', 'action', 'Último paso'), N('x', 'auto_action', 'Cerrar', { config: { action: 'close', outcome: 'Cerrada {alarma}' } }), END], [E('start', 'a'), E('a', 'x'), E('a', 'end')]);
    const alarm = await mkAlarm({ protocolId: pc.id });
    const e2 = fire(alarm);
    const r = await adv(e2.incidentId, 'a');
    assert.equal(r.data.state, 'closed');
    assert.equal(r.data.outcome, `Cerrada ${alarm.name}`);
    assert.equal(getEvent(e2.id).state, 'closed');

    // cierre diferido: queda programado y se cierra al vencer
    const pd = await mkOk('Cierre diferido', [S, N('x', 'auto_action', 'Cerrar luego', { config: { action: 'close', delaySeconds: 120 } }), N('a', 'action', 'Mientras tanto'), END], [E('start', 'x'), E('start', 'a'), E('a', 'end')]);
    const e3 = fire(await mkAlarm({ protocolId: pd.id }));
    let j = await get(e3.incidentId);
    assert.equal(j.state, 'open');
    assert.ok(new Set(j.activeKeys).has('x'));
    assert.ok(Date.parse(stepOf(j, 'x').dueAt) > Date.now() + 100000);
    assert.equal(stepOf(j, 'x').result, 'scheduled');
    pastDue(j.id, 'x');
    assert.ok(inc.processDueSteps() >= 1);
    j = await get(j.id);
    assert.equal(j.state, 'closed');
    assert.equal(getEvent(e3.id).state, 'closed');
    assert.equal(j.closeReason, null);
  } finally {
    Object.assign(inc.autoExecutors, orig);
  }
});

test('permisos al guardar: ack/cierre requieren operar Alarmas; ptz_home, Video', async () => {
  const auto = (config, user) => mk('Perm', [S, N('x', 'auto_action', 'Acción', { config }), N('o', 'action'), N('e', 'action'), END], [E('start', 'x'), E('x', 'o', 'ok'), E('x', 'e', 'error'), E('o', 'end'), E('e', 'end')], user);
  const r1 = await auto({ action: 'ack_alarm' }, NO_ALARMS);
  assert.equal(r1.status, 403);
  assert.match(r1.data.message, /Alarmas/);
  assert.equal((await auto({ action: 'ack_alarm' }, ALL)).status, 201);
  assert.equal((await auto({ action: 'ptz_home', cameraId: camA }, NO_VIDEO)).status, 403);
  assert.equal((await auto({ action: 'ptz_home', cameraId: camA }, ALL)).status, 201);
  assert.equal((await auto({ action: 'set_description', text: 'ok' }, { permissions: { incidents: 'write' }, operator: true })).status, 201, 'set_description no requiere otro permiso');
  const closeNodes = [S, N('x', 'auto_action', 'Cerrar', { config: { action: 'close' } }), N('a', 'action'), END];
  const closeEdges = [E('start', 'a'), E('a', 'x'), E('a', 'end')];
  assert.equal((await mk('Cierre perm', closeNodes, closeEdges, NO_ALARMS)).status, 403);
  assert.equal((await mk('Cierre perm', closeNodes, closeEdges, ALL)).status, 201);
  assert.match((await auto({ action: 'ptz_home', cameraId: 999999 }, ALL)).data.message, /cámara inexistente/);
});

test('show_camera: modo en vivo (por defecto) y reproducción con focusMode/focusFrom', async () => {
  const p = await mkOk(
    'Cámara',
    [S, N('c', 'show_camera', 'Ver antes', { config: { cameraId: camA, mode: 'playback', offsetSeconds: -90 } }), N('a', 'action', 'Mirar'), N('c2', 'show_camera', 'Ver ahora', { config: { cameraId: camA } }), N('b', 'action', 'Después'), END],
    [E('start', 'c'), E('c', 'a'), E('a', 'c2'), E('c2', 'b'), E('b', 'end')]
  );
  const ev = fire(await mkAlarm({ protocolId: p.id }));
  let i = await get(ev.incidentId);
  assert.equal(i.focusCameraId, camA);
  assert.equal(i.focusMode, 'playback');
  assert.equal(Date.parse(i.focusFrom), Date.parse(ev.activatedAt) - 90000);
  const seq1 = i.focusSeq;
  i = (await adv(i.id, 'a')).data;
  assert.equal(i.focusMode, 'live');
  assert.equal(i.focusFrom, null);
  assert.equal(i.focusSeq, seq1 + 1);
  assert.equal((await run(p.id)).focusMode, 'playback', 'incidencia manual: desde ahora + desfase');
  const legacy = await mkOk('Cámara vieja', [S, N('c', 'show_camera', 'Ver', { config: { cameraId: camA } }), END], [E('start', 'c'), E('c', 'end')]);
  assert.equal((await run(legacy.id)).focusMode, 'live');
});

// ---------------------------------------------------------------------------------------------------------------------
test('CSV: exportar, importar (ida y vuelta), anti inyección y errores', async () => {
  const nodes = [
    S,
    N('a', 'action', '=HYPERLINK("http://malo.test","clic"), con coma', { x: -120, y: 80, config: { forceComment: true, links: [{ label: 'Doc', url: 'https://x.test/a?b=1,2' }] } }),
    N('q', 'question', '+Pregunta\ncon salto', { config: { answers: [{ id: 'yes', label: 'Sí' }, { id: 'no', label: '-No' }] } }),
    N('p', 'priority', '@Subir', { priority: 4 }),
    END,
  ];
  const edges = [E('start', 'a'), E('a', 'q'), E('q', 'p', 'yes'), E('q', 'end', 'no'), E('p', 'end')];
  const src = await mkOk('Exportable', nodes, edges);
  const exp = await call('GET', `/api/protocols/${src.id}/export.csv`);
  assert.equal(exp.status, 200);
  assert.match(exp.headers.get('content-type'), /text\/csv/);
  assert.match(exp.headers.get('content-disposition'), /attachment; filename="protocolo-\d+\.csv"/);
  const rows = parseCsv(exp.text);
  assert.deepEqual(rows[0], ['kind', 'key', 'type', 'text', 'required', 'priority', 'x', 'y', 'config_json', 'from', 'to', 'branch']);
  assert.equal(rows.filter((r) => r[0] === 'meta').length, 1);
  assert.equal(rows.filter((r) => r[0] === 'node').length, 5);
  assert.equal(rows.filter((r) => r[0] === 'edge').length, 5);
  for (const r of rows.slice(1)) for (const c of r.slice(0, 12)) assert.ok(!/^[=+\-@\t\r]/.test(c), `celda peligrosa sin prefijar: ${c}`);
  const nodeA = rows.find((r) => r[1] === 'a');
  assert.equal(nodeA[3], `'=HYPERLINK("http://malo.test","clic"), con coma`);
  assert.equal(nodeA[6], "'-120");
  // ida y vuelta
  const imp = await call('POST', '/api/protocols/import-csv', exp.text, ALL, true);
  assert.equal(imp.status, 201, JSON.stringify(imp.data));
  assert.equal(imp.data.name, 'Exportable');
  assert.notEqual(imp.data.id, src.id);
  const strip = (p) => ({ nodes: p.nodes, edges: p.edges });
  assert.deepEqual(strip(imp.data), strip(await call('GET', `/api/protocols/${src.id}`).then((r) => r.data)));
  assert.equal(imp.data.nodes.find((n) => n.key === 'a').text, '=HYPERLINK("http://malo.test","clic"), con coma');
  assert.equal(imp.data.nodes.find((n) => n.key === 'a').x, -120);
  assert.equal(imp.data.nodes.find((n) => n.key === 'q').text, '+Pregunta\ncon salto');
  // nombre alternativo y descripción
  const noMeta = exp.text.split('\r\n').filter((l) => !l.startsWith('meta,')).join('\r\n');
  const imp2 = await call('POST', '/api/protocols/import-csv?name=Otro%20nombre', noMeta, ALL, true);
  assert.equal(imp2.status, 201);
  assert.equal(imp2.data.name, 'Otro nombre');
  // errores
  const bad = async (csv, re, status = 400) => {
    const r = await call('POST', '/api/protocols/import-csv', csv, ALL, true);
    assert.equal(r.status, status, csv);
    assert.match(r.data.message, re);
  };
  const H = 'kind,key,type,text,required,priority,x,y,config_json,from,to,branch\r\n';
  await bad('hola,mundo\r\n1,2\r\n', /columna «kind»/);
  await bad(`${H}zzz,a,action,x,0,,0,0,{},,,\r\n`, /Fila 2: «kind» inválido/);
  await bad(`${H}node,a,action,x,0,,0,0,{no json},,,\r\n`, /Fila 2: config_json/);
  await bad(`${H}node,start,start,,0,,0,0,{},,,\r\nnode,end,end,,0,,0,0,{},,,\r\n`, /al menos una conexión de salida/);
  await bad(`${H}node,start,start,"sin cerrar`, /Comillas sin cerrar/);
  const denied = await call('POST', '/api/protocols/import-csv', exp.text, { permissions: { incidents: 'read' }, operator: false }, true);
  assert.equal(denied.status, 403);
  // protocolo con acciones automáticas: respeta los permisos al importar
  const autoSrc = await mkOk('Con cierre', [S, N('a', 'action'), N('x', 'auto_action', 'Cerrar', { config: { action: 'close' } }), END], [E('start', 'a'), E('a', 'x'), E('a', 'end')]);
  const autoCsv = (await call('GET', `/api/protocols/${autoSrc.id}/export.csv`)).text;
  assert.equal((await call('POST', '/api/protocols/import-csv', autoCsv, NO_ALARMS, true)).status, 403);
  assert.equal((await call('POST', '/api/protocols/import-csv', autoCsv, ALL, true)).status, 201);
  // más de 1 MB
  const big = await call('POST', '/api/protocols/import-csv', `${H}${'x'.repeat(1100000)}`, ALL, true);
  assert.equal(big.status, 413);
  assert.equal((await call('GET', '/api/protocols/999999/export.csv')).status, 404);
});

test('compatibilidad: protocolos y incidencias v2 siguen funcionando sin config nueva', async () => {
  const p = await mkOk(
    'Clásico',
    [S, N('a', 'action', 'Uno', { required: true }), N('q', 'question', '¿Ok?', { config: { answers: YN } }), N('w', 'wait', 'Esperar', { config: { seconds: 30, skippable: true } }), END],
    [E('start', 'a'), E('a', 'q'), E('q', 'w', 'yes'), E('q', 'end', 'no'), E('w', 'end')]
  );
  assert.deepEqual(p.nodes.find((n) => n.key === 'w').config, { seconds: 30, skippable: true });
  let i = await run(p.id);
  assert.equal(i.description, null);
  assert.equal(i.focusMode, 'live');
  i = (await adv(i.id, 'a')).data;
  assert.equal(stepOf(i, 'a').textRendered, 'Uno');
  assert.equal(stepOf(i, 'a').answersRendered, null);
  assert.deepEqual(stepOf(i, 'q').answersRendered, YN);
  i = (await adv(i.id, 'q', 'yes')).data;
  assert.equal((await adv(i.id, 'w')).data.currentKey, 'end');
});
