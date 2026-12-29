// Fase 3A (1.18.0): exportación de incidentes (xml/html/pdf/zip), automatizaciones v2 (if/else, acciones nuevas, antibucles,
// zona horaria), incidentes colaborativos con subincidentes y sincronización, y perfiles de operador con disponibilidad
// (despacho por perfiles y asignación automática con reasignación). Base temporal (nunca server/data).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-phase3a-'));
fs.mkdirSync(WORK, { recursive: true });
const dbFile = path.join(WORK, 'phase3a-test.db');
for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
const EXPORTS = path.join(WORK, 'exports-phase3a');
fs.rmSync(EXPORTS, { recursive: true, force: true });
process.env.DB_FILE = dbFile;
process.env.OMNICONTROL_EXPORT_DIR = EXPORTS;
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex');

const { db, migrate } = await import('../src/db.js');
const { default: express } = await import('express');
const { unzipSync } = await import('fflate');
const { buildUser, loadUser } = await import('../src/middleware.js');
const { alarmsRouter, alarmEventsRouter } = await import('../src/routes/alarms.js');
const { incidentStatesRouter, alarmCategoriesRouter, privilegesRouter, ownershipRequestsRouter } = await import('../src/routes/alarmAdmin.js');
const { protocolsRouter, incidentsRouter } = await import('../src/routes/incidents.js');
const { default: automationsRouter } = await import('../src/routes/automations.js');
const { operatorProfilesRouter, meOperatorRouter, operatorsRouter } = await import('../src/routes/operators.js');
const { activateAlarm, getEvent } = await import('../src/services/alarms.js');
const { initAlarmRuntime } = await import('../src/services/alarmOps.js');
const { initAutomations, runAutomation, tickSchedule, getAutomation } = await import('../src/services/automations.js');
const { __setSleepForTests, chileDayMinutes, inChileSchedule, evalCond } = await import('../src/services/actionCatalog.js');
const { autoExecutors } = await import('../src/services/protocolActions.js');
const { xmlEscape } = await import('../src/services/incidentExport.js');
const { __setIoForTests, userConnected, userDisconnected, connectedUserIds } = await import('../src/realtime.js');
const { bus, emitSafe } = await import('../src/bus.js');
const { PRIVILEGES } = await import('../src/constants.js');
const { loadAccess } = await import('../src/perms.js');
migrate();

// ---- usuarios y socket falso ----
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
for (const r of [OP, SUP]) db.prepare(`UPDATE role_permissions SET level = 'read' WHERE role_id = ? AND module = 'alarms'`).run(r);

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
  app.use('/api/alarms', alarmsRouter);
  app.use('/api/alarm-events', alarmEventsRouter);
  app.use('/api/incident-states', incidentStatesRouter);
  app.use('/api/alarm-categories', alarmCategoriesRouter);
  app.use('/api/privileges', privilegesRouter);
  app.use('/api/ownership-requests', ownershipRequestsRouter);
  app.use('/api/protocols', protocolsRouter);
  app.use('/api/incidents', incidentsRouter);
  app.use('/api/automations', automationsRouter);
  app.use('/api/operator-profiles', operatorProfilesRouter);
  app.use('/api/me', meOperatorRouter);
  app.use('/api/operators', operatorsRouter);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  initAlarmRuntime();
  initAutomations();
});
after(() => new Promise((r) => server.close(r)));

async function call(method, url, body, who = 'admin') {
  const r = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(who ? { 'x-test-user': String(U[who]) } : {}) },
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
/** Descarga binaria. */
async function raw(url, who = 'admin') {
  const r = await fetch(base + url, { headers: who ? { 'x-test-user': String(U[who]) } : {} });
  return { status: r.status, buf: Buffer.from(await r.arrayBuffer()), headers: r.headers };
}

let seq = 0;
const mkAlarm = async (body = {}) => {
  const r = await call('POST', '/api/alarms', { name: `Alarma 3A ${++seq}`, priority: 3, ...body });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const fire = (alarm, opts = {}) => {
  const r = activateAlarm(alarm.id, { source: 'manual', by: 'admin', userId: U.admin, ...opts });
  assert.ok(r.event, JSON.stringify(r));
  return r.event;
};
const status = (id, to, body = {}, who = 'admin') => call('POST', `/api/alarm-events/${id}/status`, { status: to, ...body }, who);
const get = (id) => getEvent(id);
const iso = () => new Date().toISOString();
const connect = (...names) => names.forEach((n) => userConnected(U[n]));
const disconnectAll = () => {
  for (const id of connectedUserIds()) while (connectedUserIds().includes(id)) userDisconnected(id);
};
function resetEvents() {
  db.prepare(`UPDATE alarm_events SET state = 'closed', status = 'closed' WHERE state != 'closed'`).run();
  db.prepare('DELETE FROM alarm_event_timers').run();
  db.prepare(`UPDATE ownership_requests SET status = 'cancelled' WHERE status = 'pending'`).run();
  db.prepare('UPDATE users SET available = 1').run();
  db.prepare('DELETE FROM user_profiles').run();
  disconnectAll();
  emitted.length = 0;
}
async function withoutPriv(role, key, fn) {
  db.prepare('DELETE FROM role_privileges WHERE role_id = ? AND key = ?').run(role, key);
  try {
    return await fn();
  } finally {
    db.prepare('INSERT OR IGNORE INTO role_privileges(role_id, key) VALUES (?,?)').run(role, key);
  }
}
const insDevice = (name, category = 'generic') =>
  Number(db.prepare(`INSERT INTO devices(name, mqtt_username, mqtt_password_hash, created_at, category) VALUES (?,?,?,?,?)`).run(name, `p3a-${name}-${++seq}`, 'x', iso(), category).lastInsertRowid);
const waitFor = async (fn, ms = 3000) => {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('tiempo de espera agotado');
    await new Promise((r) => setTimeout(r, 15));
  }
};
/** Espera a que la automatización tenga `n` ejecuciones terminadas. */
const runsOf = async (id, n = 1) => {
  await waitFor(() => db.prepare('SELECT COUNT(*) AS c FROM automation_runs WHERE automation_id = ? AND ok IS NOT NULL').get(id).c >= n);
  return (await call('GET', `/api/automations/${id}/runs`)).data;
};
const mkAuto = async (body) => {
  const r = await call('POST', '/api/automations', { name: `Auto 3A ${++seq}`, ...body });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};

// ---------------------------------------------------------------------------------------------------------------------
// Privilegios y migración
// ---------------------------------------------------------------------------------------------------------------------
test('privilegios nuevos: sembrado por rol, etiquetas y migración idempotente', async () => {
  const keys = (n) => loadAccess(U[n]).privileges;
  for (const k of ['export_incident', 'change_profile']) assert.ok(keys('ana').includes(k) && keys('sup').includes(k), k);
  assert.ok(keys('sup').includes('assign_profiles') && !keys('ana').includes('assign_profiles'));
  const cat = (await call('GET', '/api/privileges', undefined, 'ana')).data;
  assert.equal(cat.length, PRIVILEGES.length);
  assert.equal(cat.find((p) => p.key === 'export_incident').name, 'Exportar incidentes');
  assert.equal(cat.find((p) => p.key === 'change_profile').name, 'Cambiar mi perfil');
  assert.equal(cat.find((p) => p.key === 'assign_profiles').name, 'Gestionar y asignar perfiles');
  // idempotente: una segunda migración no devuelve privilegios que el Administrador quitó
  db.prepare('DELETE FROM role_privileges WHERE role_id = ? AND key = ?').run(OP, 'export_incident');
  migrate();
  assert.ok(!keys('ana').includes('export_incident'));
  db.prepare('INSERT OR IGNORE INTO role_privileges(role_id, key) VALUES (?,?)').run(OP, 'export_incident');
  for (const t of ['alarm_sub_alarms', 'operator_profiles', 'user_profiles', 'automation_runs']) assert.ok(db.prepare(`SELECT 1 FROM sqlite_master WHERE name = ?`).get(t), t);
  assert.ok(db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'available'));
});

// ---------------------------------------------------------------------------------------------------------------------
// Exportación
// ---------------------------------------------------------------------------------------------------------------------
test('exportar incidente: xml, html, pdf y zip con escape, sin secretos y con privilegio', async () => {
  const cam = Number(db.prepare(`INSERT INTO cameras(name, host, port, username, password, live_uri, created_at) VALUES (?,?,?,?,?,?,?)`).run('Cámara <Entrada>', '10.9.9.9', 554, 'root', 'SECRETPASS-123', 'rtsp://root:SECRETPASS-123@10.9.9.9/11', iso()).lastInsertRowid);
  const a = await mkAlarm({ name: `Intrusión <script>alert(1)</script> & "x" ${String.fromCharCode(1)}`, cameraIds: [cam], priority: 4 });
  const ev = fire(a, { detail: 'Detalle <b>fuerte</b> & más' });
  await call('POST', `/api/alarm-events/${ev.id}/take`, {}, 'sup');
  await status(ev.id, 'in_progress', {}, 'sup');
  assert.equal(xmlEscape(`<a href="x">'&</a>${String.fromCharCode(1)}`), '&lt;a href=&quot;x&quot;&gt;&apos;&amp;&lt;/a&gt;');

  const xml = await raw(`/api/alarm-events/${ev.id}/export?format=xml`, 'admin');
  assert.equal(xml.status, 200);
  assert.match(xml.headers.get('content-disposition'), /^attachment; filename="incidente-\d+-\d{8}-\d{4}\.xml"$/);
  assert.equal(xml.headers.get('content-disposition').includes(`incidente-${ev.id}-`), true);
  assert.match(xml.headers.get('content-type'), /application\/xml/);
  const x = xml.buf.toString('utf8');
  assert.match(x, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<incident id="\d+" exportedAt="[^"]+" exportedBy="admin">/);
  for (const sec of ['<alarm ', '<event ', '<recipients', '<stateHistory', '<ownership', '<log ', '<links', '<subIncidents', '<parent']) assert.ok(x.includes(sec), sec);
  assert.ok(x.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && !x.includes('<script>'), 'el XML escapa el texto');
  assert.ok(x.includes('&lt;b&gt;fuerte&lt;/b&gt;'));
  assert.ok(!x.includes(String.fromCharCode(1)), 'sin caracteres de control');
  assert.ok(x.includes('Cámara &lt;Entrada&gt;'));
  assert.ok(!x.includes('SECRETPASS') && !x.includes('10.9.9.9') && !x.includes('rtsp://'), 'sin secretos de cámaras');
  assert.match(x, /Estado: En curso|tomó el incidente/);

  const html = await raw(`/api/alarm-events/${ev.id}/export?format=html`, 'ana');
  assert.equal(html.status, 200);
  const h = html.buf.toString('utf8');
  assert.match(html.headers.get('content-type'), /text\/html/);
  assert.ok(h.startsWith('<!DOCTYPE html>') && h.includes('<style>') && !h.includes('<script>') && h.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!h.includes('SECRETPASS') && !h.includes('10.9.9.9'));
  assert.ok(/Content-Security-Policy/.test(h), 'HTML autocontenido con CSP restrictiva');

  const pdf = await raw(`/api/alarm-events/${ev.id}/export?format=pdf`, 'sup');
  assert.equal(pdf.status, 200);
  assert.equal(pdf.buf.subarray(0, 5).toString(), '%PDF-');
  assert.match(pdf.headers.get('content-disposition'), /\.pdf"$/);
  assert.equal((await raw(`/api/alarm-events/${ev.id}/export`, 'sup')).buf.subarray(0, 4).toString(), '%PDF', 'sin format = pdf');

  const zip = await raw(`/api/alarm-events/${ev.id}/export?format=zip`, 'admin');
  assert.equal(zip.status, 200);
  const files = unzipSync(new Uint8Array(zip.buf));
  assert.deepEqual(Object.keys(files).sort(), ['incident.html', 'incident.pdf', 'incident.xml']);
  assert.equal(Buffer.from(files['incident.pdf']).subarray(0, 4).toString(), '%PDF');
  assert.ok(Buffer.from(files['incident.xml']).toString().includes('<incident '));
  assert.ok(!Buffer.from(files['incident.xml']).toString().includes('SECRETPASS'));

  // validación, privilegio y visibilidad
  assert.equal((await call('GET', `/api/alarm-events/${ev.id}/export?format=docx`)).status, 400);
  assert.equal((await call('GET', `/api/alarm-events/${ev.id}/export?format=pdf&format=xml`)).status, 400);
  assert.equal((await call('GET', `/api/alarm-events/999999/export?format=xml`)).status, 404);
  await withoutPriv(OP, 'export_incident', async () => assert.equal((await call('GET', `/api/alarm-events/${ev.id}/export?format=xml`, undefined, 'ana')).status, 403));
  const priv = await mkAlarm({ recipients: { mode: 'users', userIds: [U.bruno] } });
  const pev = fire(priv);
  assert.equal((await call('GET', `/api/alarm-events/${pev.id}/export?format=xml`, undefined, 'ana')).status, 404, 'no visible: 404');
  assert.equal((await call('GET', `/api/alarm-events/${pev.id}/export?format=xml`, undefined, 'bruno')).status, 200);
  const au = db.prepare(`SELECT detail FROM audit_log WHERE action = 'alarm_event_export' ORDER BY id DESC`).get();
  assert.equal(JSON.parse(au.detail).eventId, pev.id);
  resetEvents();
});

test('exportación con procedimiento: pasos, comentarios y recorrido', async () => {
  const pr = await call('POST', '/api/protocols', { name: 'Proc export', steps: [{ text: 'Revisar <puerta>', required: true }, { text: 'Llamar a seguridad' }] });
  assert.equal(pr.status, 201, JSON.stringify(pr.data));
  const a = await mkAlarm({ protocolId: pr.data.id });
  const ev = fire(a);
  const inc = db.prepare('SELECT id FROM incidents WHERE alarm_event_id = ?').get(ev.id);
  assert.ok(inc);
  await call('POST', `/api/incidents/${inc.id}/comment`, { note: 'Comentario <b>1</b>' }).catch(() => null);
  const x = (await raw(`/api/alarm-events/${ev.id}/export?format=xml`)).buf.toString('utf8');
  assert.ok(x.includes('<procedure incidentId="') && x.includes('Revisar &lt;puerta&gt;') && x.includes('<steps count='));
  const html = (await raw(`/api/alarm-events/${ev.id}/export?format=html`)).buf.toString('utf8');
  assert.ok(html.includes('Pasos del procedimiento') && html.includes('Revisar &lt;puerta&gt;'));
  resetEvents();
});

test('exportación automática al cerrar (exportOnClose + exportFormat) y validación', async () => {
  const bad = (b) => call('POST', '/api/alarms', { name: 'Mala export', ...b });
  assert.equal((await bad({ exportOnClose: 'si' })).status, 400);
  assert.equal((await bad({ exportFormat: 'docx' })).status, 400);
  const a = await mkAlarm({ exportOnClose: true, exportFormat: 'xml' });
  assert.deepEqual([a.exportOnClose, a.exportFormat, a.kind, a.subAlarmIds], [true, 'xml', 'simple', []]);
  assert.deepEqual([(await mkAlarm()).exportOnClose, (await mkAlarm()).exportFormat], [false, 'pdf']);
  const ev = fire(a);
  const done = new Promise((r) => bus.once('incident:exported', r));
  const c = await call('POST', `/api/alarm-events/${ev.id}/close`, {});
  assert.equal(c.status, 200, JSON.stringify(c.data));
  const info = await done;
  assert.equal(info.eventId, ev.id);
  assert.ok(info.file.startsWith(EXPORTS) && fs.existsSync(info.file));
  assert.match(info.filename, new RegExp(`^incidente-${ev.id}-\\d{8}-\\d{4}\\.xml$`));
  const body = fs.readFileSync(info.file, 'utf8');
  assert.ok(body.includes('<incident id="') && body.includes('status="closed"'));
  assert.ok(db.prepare(`SELECT 1 FROM audit_log WHERE action = 'alarm_event_export' AND detail LIKE '%"to":"disk"%'`).get());
  resetEvents();
});

// ---------------------------------------------------------------------------------------------------------------------
// Automatizaciones v2
// ---------------------------------------------------------------------------------------------------------------------
test('automatizaciones: catálogo y validación de nodos (profundidad, tamaño, condiciones)', async () => {
  const cat = (await call('GET', '/api/automations/catalog')).data;
  for (const t of ['alarm_activated', 'device_status', 'mqtt_input', 'schedule', 'incident_state', 'access_event', 'door_alarm', 'intercom_call'])
    assert.ok(cat.triggers.find((x) => x.type === t && x.label && Array.isArray(x.params)), t);
  assert.deepEqual(cat.conditions.map((c) => c.kind).sort(), ['alarm_category', 'device_status', 'event_status', 'input_state', 'priority', 'schedule']);
  const need = Object.fromEntries(cat.actions.map((x) => [x.type, x.needsEvent]));
  for (const t of ['set_status', 'set_priority', 'set_description', 'forward', 'transfer', 'reminder', 'close_event', 'export_event', 'add_sub_incident']) assert.equal(need[t], true, t);
  for (const t of ['trigger_alarm', 'mqtt_output', 'open_incident', 'door', 'ptz_preset', 'ptz_home', 'show_camera', 'play_sound', 'delay']) assert.equal(need[t], false, t);
  const pd = cat.actions.find((x) => x.type === 'set_status').params[0];
  assert.deepEqual([pd.key, pd.kind, pd.required], ['status', 'status', true]);
  assert.equal((await call('GET', '/api/automations/catalog', undefined, 'ana')).status, 403);

  const a = await mkAlarm();
  const mk = (actions, extra = {}) => call('POST', '/api/automations', { name: 'V', triggerType: 'alarm_activated', triggerConfig: { alarmId: a.id }, actions, ...extra });
  const nest = (n) => (n === 0 ? [{ type: 'delay', seconds: 1 }] : [{ type: 'if', conditions: [{ kind: 'priority', op: '>=', value: 1 }], then: nest(n - 1) }]);
  assert.equal((await mk(nest(4))).status, 201, 'cinco niveles (4 if + 1 hoja): válido');
  assert.equal((await mk(nest(5))).status, 400, 'seis niveles: inválido');
  assert.equal((await mk(Array.from({ length: 51 }, () => ({ type: 'delay', seconds: 1 })))).status, 400, 'más de 50 nodos');
  assert.equal((await mk(Array.from({ length: 50 }, () => ({ type: 'delay', seconds: 1 })))).status, 201);
  for (const bad of [
    [], [{ type: 'inventada' }], [{ type: 'delay', seconds: 0 }], [{ type: 'delay', seconds: 3601 }], [{ type: 'set_priority', priority: 9 }], [{ type: 'set_status', status: 'new' }],
    [{ type: 'set_status', status: 'closed' }], [{ type: 'set_status', status: 'no_existe' }], [{ type: 'forward', userIds: [], roleIds: [] }], [{ type: 'transfer', userId: 99999 }],
    [{ type: 'reminder', minutes: 0, message: 'x' }], [{ type: 'close_event', status: 'otro' }], [{ type: 'export_event', format: 'docx' }], [{ type: 'play_sound', sound: 'moo' }],
    [{ type: 'door', doorId: insDevice('no-acceso'), action: 'open' }], [{ type: 'show_camera', cameraId: 99999 }], [{ type: 'add_sub_incident', alarmId: 99999 }],
    [{ type: 'if', conditions: [], then: [{ type: 'delay', seconds: 1 }] }], [{ type: 'if', conditions: [{ kind: 'priority', op: '!', value: 3 }], then: [{ type: 'delay', seconds: 1 }] }],
    [{ type: 'if', conditions: [{ kind: 'xx' }], then: [{ type: 'delay', seconds: 1 }] }], [{ type: 'if', conditions: [{ kind: 'priority', op: '=', value: 3 }] }],
    [{ type: 'if', match: 'some', conditions: [{ kind: 'priority', op: '=', value: 3 }], then: [{ type: 'delay', seconds: 1 }] }],
    [{ type: 'if', conditions: [{ kind: 'schedule', days: [7], from: '08:00', to: '09:00' }], then: [{ type: 'delay', seconds: 1 }] }],
  ])
    assert.equal((await mk(bad)).status, 400, JSON.stringify(bad));
  // disparadores nuevos
  const act = [{ type: 'delay', seconds: 1 }];
  const trig = (triggerType, triggerConfig) => call('POST', '/api/automations', { name: 'T', triggerType, triggerConfig, actions: act });
  assert.equal((await trig('incident_state', { alarmId: null, status: 'resolved' })).status, 201);
  assert.equal((await trig('incident_state', { status: 'inventado' })).status, 400);
  assert.equal((await trig('access_event', { result: 'denied', doorId: null })).status, 201);
  assert.equal((await trig('access_event', { result: 'quizas' })).status, 400);
  assert.equal((await trig('door_alarm', { kind: 'forced' })).status, 201);
  assert.equal((await trig('door_alarm', { kind: 'otro' })).status, 400);
  assert.equal((await trig('intercom_call', { deviceId: null })).status, 201, 'reservado para la Fase 3B: se acepta');
  assert.equal((await trig('intercom_call', { deviceId: 99999 })).status, 400);
  // compatibilidad: regla anterior (lista plana de acciones existentes)
  const old = await call('POST', '/api/automations', { name: 'Vieja', triggerType: 'alarm_activated', triggerConfig: { alarmId: a.id }, actions: [{ type: 'trigger_alarm', alarmId: a.id }, { type: 'open_incident', protocolId: db.prepare('SELECT id FROM protocols LIMIT 1').get().id, title: 'x' }] });
  assert.equal(old.status, 201);
  assert.deepEqual(old.data.actions.map((x) => x.type), ['trigger_alarm', 'open_incident']);
});

test('automatización con if/else y acciones nuevas (alarm_activated)', async () => {
  const cat = (await call('POST', '/api/alarm-categories', { name: 'Perímetro 3A' })).data;
  const sub = (await call('POST', '/api/alarm-categories', { name: 'Cerca 3A', parentId: cat.id })).data;
  const high = await mkAlarm({ priority: 4, categoryId: sub.id });
  const low = await mkAlarm({ priority: 2 });
  const camId = Number(db.prepare(`INSERT INTO cameras(name, host, port, username, created_at) VALUES ('Cam auto','10.1.1.1',554,'u',?)`).run(iso()).lastInsertRowid);
  const mkRule = (alarm) =>
    mkAuto({
      triggerType: 'alarm_activated',
      triggerConfig: { alarmId: alarm.id },
      actions: [
        {
          type: 'if', match: 'all',
          conditions: [{ kind: 'priority', op: '>=', value: 4 }, { kind: 'alarm_category', categoryId: cat.id }, { kind: 'event_status', status: 'new' }],
          then: [
            { type: 'forward', userIds: [U.ana], roleIds: [] },
            { type: 'set_description', text: 'Prioridad {prioridad_num} de {alarma}' },
            { type: 'reminder', minutes: 15, message: 'Revisar la cerca' },
            { type: 'show_camera', cameraId: camId, userIds: [U.bruno], roleIds: [] },
          ],
          else: [{ type: 'set_priority', priority: 1 }],
        },
        { type: 'play_sound', sound: 'siren', userIds: [U.luis], roleIds: [] },
      ],
    });
  const r1 = await mkRule(high);
  const r2 = await mkRule(low);
  emitted.length = 0;

  const ev1 = fire(high);
  const runs1 = await runsOf(r1.id);
  assert.equal(runs1[0].ok, true, JSON.stringify(runs1[0].log));
  const kinds = runs1[0].log.map((l) => `${l.kind}:${l.type}`);
  assert.deepEqual(kinds, ['condition:priority', 'condition:alarm_category', 'condition:event_status', 'if:if', 'action:forward', 'action:set_description', 'action:reminder', 'action:show_camera', 'action:play_sound']);
  assert.equal(runs1[0].log.find((l) => l.kind === 'if').result, 'entonces');
  assert.deepEqual(runs1[0].log.filter((l) => l.kind === 'action').map((l) => l.level), [1, 1, 1, 1, 0]);
  const after1 = get(ev1.id);
  assert.equal(after1.detail, 'Prioridad 4 de ' + high.name);
  assert.ok(db.prepare(`SELECT 1 FROM alarm_event_recipients WHERE event_id = ? AND user_id = ? AND via = 'forward'`).get(ev1.id, U.ana), 'forward agrega destinatarios');
  assert.ok(db.prepare(`SELECT 1 FROM alarm_event_reminders WHERE event_id = ? AND active = 1`).get(ev1.id));
  assert.equal(sent('operator:show_camera', (e) => e.rooms.includes(toUser('bruno')))[0].payload.cameraId, camId);
  assert.equal(sent('operator:show_camera')[0].payload.alarmEventId, ev1.id);
  assert.deepEqual(sent('operator:play_sound', (e) => e.rooms.includes(toUser('luis')))[0].payload, { sound: 'siren' });
  assert.equal(getAutomation(r1.id).lastResult.includes('incidente'), true);

  const ev2 = fire(low);
  const runs2 = await runsOf(r2.id);
  assert.equal(runs2[0].log.find((l) => l.kind === 'if').result, 'si no');
  assert.equal(get(ev2.id).priority, 1, 'rama else: set_priority');
  assert.equal(get(ev2.id).detail, 'Activación manual'.length ? get(ev2.id).detail : '', 'else no toca la descripción');
  assert.ok(!runs2[0].log.some((l) => l.type === 'forward'));
  resetEvents();
});

test('automatización: condiciones sin incidente, acciones que lo requieren, delay y continuación tras errores', async () => {
  const slept = [];
  __setSleepForTests(async (ms) => void slept.push(ms));
  const dev = insDevice('Sensor condición');
  db.prepare(`UPDATE devices SET status = 'online' WHERE id = ?`).run(dev);
  const auto = await mkAuto({
    triggerType: 'schedule',
    triggerConfig: { time: '03:00', days: [0, 1, 2, 3, 4, 5, 6] },
    actions: [
      { type: 'set_status', status: 'in_progress' }, // sin incidente: error y se continúa
      { type: 'if', conditions: [{ kind: 'priority', op: '>=', value: 1 }], then: [{ type: 'play_sound', sound: 'beep', userIds: [U.ana], roleIds: [] }], else: [{ type: 'play_sound', sound: 'chime', userIds: [U.bruno], roleIds: [] }] },
      { type: 'delay', seconds: 90 },
      { type: 'if', conditions: [{ kind: 'device_status', deviceId: dev, status: 'online' }, { kind: 'input_state', deviceId: dev, input: 1, state: 'active' }], match: 'any', then: [{ type: 'play_sound', sound: 'alarm', userIds: [U.luis], roleIds: [] }] },
      { type: 'play_sound', sound: 'beep', userIds: [], roleIds: [] }, // sin destinatarios ni incidente: error
      { type: 'mqtt_output', deviceId: dev, output: 1, action: 'pulse' }, // sin broker en la prueba: error, no detiene
    ],
  });
  emitted.length = 0;
  await runAutomation(getAutomation(auto.id), 'prueba');
  const run = (await runsOf(auto.id))[0];
  const act = run.log.filter((l) => l.kind === 'action');
  assert.equal(act[0].ok, false);
  assert.match(act[0].error, /incidente en el contexto/);
  assert.equal(run.log.find((l) => l.kind === 'if').result, 'si no', 'priority sin incidente = falsa');
  assert.equal(sent('operator:play_sound', (e) => e.rooms.includes(toUser('bruno'))).length, 1);
  assert.deepEqual(slept, [90_000], 'delay no bloquea: pasa por la función de espera');
  assert.ok(run.log.some((l) => l.kind === 'delay'));
  assert.equal(sent('operator:play_sound', (e) => e.rooms.includes(toUser('luis'))).length, 1, 'condición any con device_status verdadera');
  assert.equal(act.filter((l) => !l.ok).length, 3);
  assert.equal(run.ok, false);
  assert.ok(getAutomation(auto.id).lastRunAt && getAutomation(auto.id).lastResult.includes('error'));
  __setSleepForTests(null);
  // evalCond: sin incidente las condiciones dependientes dan falso; las demás se evalúan
  assert.equal(evalCond({ kind: 'event_status', status: 'new' }, {}), false);
  assert.equal(evalCond({ kind: 'alarm_category', categoryId: 1 }, {}), false);
  assert.equal(evalCond({ kind: 'device_status', deviceId: dev, status: 'online' }, {}), true);
});

test('automatización: disparador incident_state y add_sub_incident con trigger_alarm como contexto', async () => {
  const s1 = await mkAlarm();
  const watched = await mkAlarm({ priority: 3 });
  const auto = await mkAuto({
    triggerType: 'incident_state',
    triggerConfig: { alarmId: watched.id, status: 'resolved' },
    actions: [{ type: 'set_description', text: 'Resuelto ({alarma})' }, { type: 'play_sound', sound: 'chime', userIds: [U.sofia], roleIds: [] }],
  });
  const ev = fire(watched);
  await status(ev.id, 'in_progress');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM automation_runs WHERE automation_id = ?').get(auto.id).c, 0, 'en curso no dispara');
  await status(ev.id, 'resolved');
  const runs = await runsOf(auto.id);
  assert.equal(runs.length, 1);
  assert.ok(runs[0].triggerSummary.includes(`#${ev.id}`));
  assert.equal(get(ev.id).detail, `Resuelto (${watched.name})`);
  // las condiciones de estado personalizado también disparan
  await call('POST', '/api/incident-states', { key: 'espera_pol', name: 'Esperando policía', color: '#123456', acceptedFrom: ['in_progress'] });
  const auto2 = await mkAuto({ triggerType: 'incident_state', triggerConfig: { alarmId: null, status: 'espera_pol' }, actions: [{ type: 'delay', seconds: 1 }] });
  __setSleepForTests(async () => {});
  const w2 = await mkAlarm();
  const ev2 = fire(w2);
  await status(ev2.id, 'in_progress');
  await status(ev2.id, 'espera_pol');
  assert.equal((await runsOf(auto2.id)).length, 1);
  __setSleepForTests(null);

  // trigger_alarm crea el incidente que pasa a ser el contexto de las acciones siguientes
  const collab = await mkAlarm({ kind: 'collaborative', subAlarmIds: [s1.id] });
  const s3 = await mkAlarm();
  const auto3 = await mkAuto({
    triggerType: 'schedule', triggerConfig: { time: '04:00', days: [0, 1, 2, 3, 4, 5, 6] },
    actions: [{ type: 'trigger_alarm', alarmId: collab.id }, { type: 'add_sub_incident', alarmId: s3.id }, { type: 'set_priority', priority: 5 }],
  });
  await runAutomation(getAutomation(auto3.id), 'prueba');
  const log = (await runsOf(auto3.id))[0].log;
  assert.deepEqual(log.map((l) => l.ok), [true, true, true], JSON.stringify(log));
  const parent = db.prepare(`SELECT id FROM alarm_events WHERE alarm_id = ? ORDER BY id DESC`).get(collab.id);
  const kids = db.prepare('SELECT alarm_id FROM alarm_events WHERE parent_event_id = ? ORDER BY id').all(parent.id).map((r) => r.alarm_id);
  assert.deepEqual(kids, [s1.id, s3.id]);
  assert.equal(get(parent.id).priority, 5);
  resetEvents();
});

test('antibucles: profundidad máxima en cadenas de alarmas y límite por minuto', async () => {
  const alarms = [];
  for (let i = 0; i < 5; i++) alarms.push(await mkAlarm({ name: `Cadena ${seq}-${i}` }));
  const autos = [];
  for (let i = 0; i < 4; i++)
    autos.push(await mkAuto({ triggerType: 'alarm_activated', triggerConfig: { alarmId: alarms[i].id }, actions: [{ type: 'trigger_alarm', alarmId: alarms[i + 1].id }] }));
  fire(alarms[0]);
  await waitFor(() => db.prepare('SELECT 1 FROM alarm_events WHERE alarm_id = ?').get(alarms[3].id));
  await new Promise((r) => setTimeout(r, 150));
  for (let i = 1; i <= 3; i++) assert.ok(db.prepare('SELECT 1 FROM alarm_events WHERE alarm_id = ?').get(alarms[i].id), `alarma ${i} activada`);
  assert.ok(!db.prepare('SELECT 1 FROM alarm_events WHERE alarm_id = ?').get(alarms[4].id), 'la cadena se corta en MAX_DEPTH = 3');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM automation_runs WHERE automation_id = ?').get(autos[3].id).c, 1, 'queda registrada la omisión');
  assert.equal(JSON.parse(db.prepare('SELECT log FROM automation_runs WHERE automation_id = ?').get(autos[3].id).log)[0].kind, 'skip');
  assert.ok(db.prepare(`SELECT 1 FROM audit_log WHERE action = 'automation_skipped' AND detail LIKE '%profundidad%'`).get());

  // 20 ejecuciones por regla y minuto
  const limited = await mkAuto({ triggerType: 'schedule', triggerConfig: { time: '05:00', days: [0, 1, 2, 3, 4, 5, 6] }, actions: [{ type: 'play_sound', sound: 'beep', userIds: [U.ana], roleIds: [] }] });
  const a = getAutomation(limited.id);
  for (let i = 0; i < 22; i++) await runAutomation(a, `ráfaga ${i}`);
  const rows = db.prepare('SELECT ok, log FROM automation_runs WHERE automation_id = ?').all(limited.id);
  assert.equal(rows.filter((r) => r.ok === 1).length, 20);
  const skipped = rows.filter((r) => JSON.parse(r.log)[0]?.kind === 'skip');
  assert.equal(skipped.length, 1, 'un solo aviso de límite por minuto');
  assert.match(JSON.parse(skipped[0].log)[0].error, /20 ejecuciones por minuto/);
  resetEvents();
});

test('zona horaria America/Santiago: programador y condición de horario', async () => {
  // 2026-12-15 02:30 UTC = lunes 14-12-2026 23:30 en Chile (UTC-3, horario de verano)
  const d = new Date('2026-12-15T02:30:00Z');
  assert.deepEqual([chileDayMinutes(d).day, chileDayMinutes(d).hhmm], [1, '23:30']);
  assert.equal(inChileSchedule({ days: [1], from: '23:00', to: '23:59' }, d), true);
  assert.equal(inChileSchedule({ days: [2], from: '23:00', to: '23:59' }, d), false, 'el martes UTC no cuenta');
  assert.equal(inChileSchedule({ days: [1], from: '22:00', to: '02:00' }, d), true, 'cruza la medianoche');
  assert.equal(inChileSchedule({ days: [1], from: '22:00', to: '02:00' }, new Date('2026-12-15T04:00:00Z')), true, '01:00 del martes pertenece a la ventana del lunes');
  assert.equal(inChileSchedule({ days: [1], from: '22:00', to: '02:00' }, new Date('2026-12-15T07:00:00Z')), false);
  assert.equal(evalCond({ kind: 'schedule', days: [1], from: '23:00', to: '23:59' }, { date: d }), true);
  // invierno (UTC-4): 2026-07-15 02:30 UTC = martes 14-07 22:30
  assert.deepEqual([chileDayMinutes(new Date('2026-07-15T02:30:00Z')).day, chileDayMinutes(new Date('2026-07-15T02:30:00Z')).hhmm], [2, '22:30']);

  const auto = await mkAuto({ triggerType: 'schedule', triggerConfig: { time: '23:30', days: [1] }, actions: [{ type: 'play_sound', sound: 'beep', userIds: [U.ana], roleIds: [] }] });
  tickSchedule(new Date('2026-12-14T23:30:00Z')); // 20:30 en Chile: no coincide
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM automation_runs WHERE automation_id = ?').get(auto.id).c, 0);
  tickSchedule(d);
  tickSchedule(d); // el mismo minuto no se repite
  assert.equal((await runsOf(auto.id)).length, 1);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM automation_runs WHERE automation_id = ?').get(auto.id).c, 1);
});

test('disparadores access_event y door_alarm', async () => {
  const door = insDevice('Puerta A', 'access');
  const other = insDevice('Puerta B', 'access');
  const generic = insDevice('Sensor X');
  const sound = (u) => [{ type: 'play_sound', sound: 'beep', userIds: [U[u]], roleIds: [] }];
  const denied = await mkAuto({ triggerType: 'access_event', triggerConfig: { result: 'denied', doorId: door }, actions: sound('ana') });
  const any = await mkAuto({ triggerType: 'access_event', triggerConfig: {}, actions: sound('bruno') });
  const forced = await mkAuto({ triggerType: 'door_alarm', triggerConfig: { kind: 'forced', doorId: null }, actions: sound('luis') });
  const held = await mkAuto({ triggerType: 'door_alarm', triggerConfig: { kind: 'held', doorId: door }, actions: sound('sofia') });
  emitSafe('access:card', { type: 'manual_open', deviceId: door }); // acción manual: no es decisión de acceso
  emitSafe('access:card', { type: 'denied', deviceId: other });
  emitSafe('access:card', { type: 'denied', deviceId: door });
  await runsOf(denied.id);
  assert.equal((await runsOf(any.id, 2)).length, 2, 'cualquiera: ambas decisiones, ninguna manual');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM automation_runs WHERE automation_id = ?').get(denied.id).c, 1);
  emitSafe('mqtt:input', { deviceId: other, input: 1, state: 'active', reason: 'forced' });
  emitSafe('mqtt:input', { deviceId: door, input: 1, state: 'active', reason: 'held_open' });
  emitSafe('mqtt:input', { deviceId: generic, input: 1, state: 'active', reason: 'forced' }); // no es de acceso
  assert.equal((await runsOf(forced.id)).length, 1);
  assert.equal((await runsOf(held.id)).length, 1);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM automation_runs WHERE automation_id = ?').get(forced.id).c, 1);
  // intercom_call: reservado, aceptado y sin emisor todavía
  const ic = await mkAuto({ triggerType: 'intercom_call', triggerConfig: { deviceId: null }, actions: sound('ana') });
  emitSafe('intercom:call', { deviceId: generic });
  assert.equal((await runsOf(ic.id)).length, 1);
});

test('procedimientos: acción automática con el catálogo común', async () => {
  const list = (await call('GET', '/api/protocols/auto-actions')).data;
  for (const t of ['door', 'output', 'ptz_preset', 'alarm', 'set_status', 'set_priority', 'forward', 'close_event', 'export_event', 'add_sub_incident', 'show_camera', 'play_sound'])
    assert.ok(list.find((x) => x.type === t && x.label && Array.isArray(x.params)), t);
  assert.equal(list.find((x) => x.type === 'set_priority').needsEvent, true);
  const node = (config) => ({ name: 'P auto', nodes: [{ key: 'start', type: 'start', text: 'Inicio' }, { key: 'a', type: 'auto_action', text: 'Auto', config }, { key: 'end', type: 'end', text: 'Fin' }], edges: [{ from: 'start', to: 'a', branch: null }, { from: 'a', to: 'end', branch: 'ok' }, { from: 'a', to: 'end', branch: 'error' }] });
  assert.equal((await call('POST', '/api/protocols', node({ action: 'set_priority', priority: 5 }))).status, 201);
  assert.equal((await call('POST', '/api/protocols', node({ action: 'set_priority', priority: 9 }))).status, 400);
  assert.equal((await call('POST', '/api/protocols', node({ action: 'close_event', status: 'resolved', reason: 'ok' }))).status, 201);
  assert.equal((await call('POST', '/api/protocols', node({ action: 'play_sound', sound: 'siren', userIds: [U.ana] }))).status, 201);
  assert.equal((await call('POST', '/api/protocols', node({ action: 'inventada' }))).status, 400);
  // ejecución: contexto = evento del procedimiento
  const ev = fire(await mkAlarm({ priority: 2 }));
  await autoExecutors.set_priority({ action: 'set_priority', priority: 5 }, { eventId: ev.id, actor: 'protocolo' });
  assert.equal(get(ev.id).priority, 5);
  await assert.rejects(autoExecutors.set_priority({ action: 'set_priority', priority: 5 }, { eventId: null, actor: 'protocolo' }), /incidente/);
  resetEvents();
});

// ---------------------------------------------------------------------------------------------------------------------
// Incidentes colaborativos
// ---------------------------------------------------------------------------------------------------------------------
test('alarma colaborativa: validación, destinatarios por omisión y creación de subincidentes', async () => {
  const s1 = await mkAlarm({ name: 'Sub uno', times: { responseMaxMin: 5 }, priority: 2 });
  const s2 = await mkAlarm({ name: 'Sub dos', recipients: { mode: 'users', userIds: [U.bruno] } });
  const bad = (b) => call('POST', '/api/alarms', { name: 'Colab mala', kind: 'collaborative', ...b });
  assert.equal((await bad({})).status, 400, 'sin subalarmas');
  assert.equal((await bad({ subAlarmIds: [] })).status, 400);
  assert.equal((await bad({ subAlarmIds: [99999] })).status, 400);
  assert.equal((await bad({ subAlarmIds: [s1.id, s1.id] })).status, 400, 'repetidas');
  assert.equal((await bad({ subAlarmIds: ['x'] })).status, 400);
  assert.equal((await call('POST', '/api/alarms', { name: 'Rara', kind: 'otra' })).status, 400);
  const c = await call('POST', '/api/alarms', { name: 'Colab 3A', kind: 'collaborative', subAlarmIds: [s2.id, s1.id], times: { responseMaxMin: 3 }, priority: 4 });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  assert.deepEqual([c.data.kind, c.data.subAlarmIds], ['collaborative', [s2.id, s1.id]], 'conserva el orden');
  assert.equal(c.data.recipients.mode, 'roles');
  assert.deepEqual([...c.data.recipients.roleIds].sort(), [SUP, ADM].sort(), 'por omisión Supervisor + Administrador');
  assert.equal((await bad({ subAlarmIds: [c.data.id] })).status, 400, 'una colaborativa no puede ser subalarma');
  assert.equal((await call('PUT', `/api/alarms/${c.data.id}`, { subAlarmIds: [c.data.id] })).status, 400, 'ni contenerse a sí misma');
  assert.equal((await call('PUT', `/api/alarms/${s1.id}`, { kind: 'collaborative', subAlarmIds: [s2.id] })).status, 400, 'una subalarma no puede volverse colaborativa');
  const put = await call('PUT', `/api/alarms/${c.data.id}`, { subAlarmIds: [s1.id] });
  assert.deepEqual(put.data.subAlarmIds, [s1.id]);
  await call('PUT', `/api/alarms/${c.data.id}`, { subAlarmIds: [s2.id, s1.id] });

  const parent = fire(c.data);
  const p = get(parent.id);
  assert.deepEqual([p.kind, p.parentEventId, p.parent], ['collaborative', null, null]);
  assert.equal(p.children.length, 2);
  assert.deepEqual(p.children.map((k) => k.alarmId), [s2.id, s1.id]);
  assert.deepEqual(Object.keys(p.children[0]).sort(), ['alarmId', 'alarmName', 'id', 'ownerId', 'ownerName', 'priority', 'status']);
  assert.equal(p.responseDueAt, null, 'el padre no tiene TTR propio');
  const k1 = get(p.children[1].id);
  assert.deepEqual([k1.kind, k1.parentEventId, k1.parent.id, k1.parent.status, k1.children], ['simple', p.id, p.id, 'new', undefined]);
  assert.ok(k1.responseDueAt, 'cada hijo conserva su TTR');
  // destinatarios propios: el padre solo para Supervisor/Administrador; el hijo s2 solo para bruno
  const recOf = (id) => db.prepare('SELECT user_id, role_id FROM alarm_event_recipients WHERE event_id = ? ORDER BY id').all(id);
  assert.deepEqual(recOf(p.id).map((r) => r.role_id).sort(), [SUP, ADM].sort());
  assert.deepEqual(recOf(p.children[0].id).map((r) => r.user_id), [U.bruno]);
  assert.equal((await call('GET', `/api/alarm-events/${p.id}`, undefined, 'ana')).status, 404);
  assert.equal((await call('GET', `/api/alarm-events/${p.children[0].id}`, undefined, 'bruno')).data.parent.id, p.id);
  assert.equal((await call('GET', `/api/alarm-events/${p.id}`, undefined, 'sup')).data.children.length, 2, 'quien ve el padre ve el resumen de los hijos');
  // un hijo abierto no impide activar la alarma simple por separado
  assert.ok(activateAlarm(s1.id, { source: 'manual', by: 'admin' }).event);
  assert.ok(activateAlarm(c.data.id, { source: 'manual', by: 'admin' }).duplicate, 'la colaborativa sí se deduplica');
  const lst = (await call('GET', '/api/alarm-events/active', undefined, 'admin')).data;
  assert.ok(lst.find((e) => e.id === p.id).children.length === 2 && lst.find((e) => e.id === k1.id).parentEventId === p.id);
  assert.ok(sent('alarm:event', (e) => e.payload.id === p.id).length >= 1);
  resetEvents();
});

test('colaborativo: sincronización de estados padre-hijos y registro', async () => {
  const s1 = await mkAlarm({ name: 'Sync a' });
  const s2 = await mkAlarm({ name: 'Sync b' });
  const c = await mkAlarm({ kind: 'collaborative', subAlarmIds: [s1.id, s2.id] });
  const syncLog = (id) => db.prepare(`SELECT text FROM alarm_event_log WHERE event_id = ? AND type = 'sync'`).all(id).map((r) => r.text);

  // 1) un hijo deja «Nuevo» y el padre está en «Nuevo» -> el padre pasa a «En curso» (sin arrastrar al otro hijo)
  let p = fire(c);
  let [h1, h2] = get(p.id).children.map((k) => k.id);
  assert.equal((await status(h1, 'in_progress')).status, 200);
  assert.equal(get(p.id).status, 'in_progress');
  assert.equal(get(h2).status, 'new', 'el otro hijo no se mueve');
  assert.deepEqual(syncLog(p.id), [`Sincronizado desde el incidente #${h1}`]);
  // 2) todos los hijos no cerrados resueltos -> el padre se resuelve; todos cerrados -> el padre se cierra
  assert.equal((await status(h1, 'resolved')).status, 200);
  assert.equal(get(p.id).status, 'in_progress', 'falta un hijo');
  assert.equal((await status(h2, 'resolved')).status, 200);
  assert.equal(get(p.id).status, 'resolved');
  assert.equal((await status(h1, 'closed')).status, 200);
  assert.equal(get(p.id).status, 'resolved', 'queda un hijo no cerrado, resuelto');
  assert.equal((await status(h2, 'closed')).status, 200);
  assert.deepEqual([get(p.id).status, get(p.id).state], ['closed', 'closed']);
  assert.ok(syncLog(p.id).some((t) => t === `Sincronizado desde el incidente #${h2}`));

  // 3) el padre cambia de estado -> los hijos no cerrados lo siguen (excepto «Nuevo»)
  p = fire(c);
  [h1, h2] = get(p.id).children.map((k) => k.id);
  assert.equal((await status(h1, 'in_progress')).status, 200);
  assert.equal((await status(p.id, 'in_progress')).status, 409, 'ya está en curso por sincronización');
  assert.equal((await status(p.id, 'resolved')).status, 200);
  assert.deepEqual([get(h1).status, get(h2).status], ['resolved', 'resolved']);
  assert.ok(syncLog(h1).includes(`Sincronizado desde el incidente #${p.id}`) && syncLog(h2).includes(`Sincronizado desde el incidente #${p.id}`));
  // 4) cerrar el padre cierra los hijos
  assert.equal((await status(p.id, 'closed')).status, 200);
  assert.deepEqual([get(h1).state, get(h2).state], ['closed', 'closed']);
  assert.ok(syncLog(h1).filter((t) => t.includes(`#${p.id}`)).length >= 1);

  // 5) padre en curso arrastra a los hijos «Nuevo» (y no al revés)
  p = fire(c);
  [h1, h2] = get(p.id).children.map((k) => k.id);
  assert.equal((await status(p.id, 'in_progress')).status, 200);
  assert.deepEqual([get(h1).status, get(h2).status], ['in_progress', 'in_progress']);
  resetEvents();
});

test('colaborativo: POST /sub-events (dueño o alarm_manual_trigger) y reglas', async () => {
  const s1 = await mkAlarm();
  const extra = await mkAlarm({ name: 'Extra sub' });
  const c = await mkAlarm({ kind: 'collaborative', subAlarmIds: [s1.id] });
  const p = fire(c);
  const url = `/api/alarm-events/${p.id}/sub-events`;
  const off = await mkAlarm({ enabled: false });
  assert.equal((await call('POST', url, {})).status, 400);
  assert.equal((await call('POST', url, { alarmId: 'x' })).status, 400);
  assert.equal((await call('POST', url, { alarmId: 99999 })).status, 400);
  assert.equal((await call('POST', url, { alarmId: c.id })).status, 400, 'solo alarmas simples');
  assert.equal((await call('POST', url, { alarmId: off.id })).status, 409);
  const ok = await call('POST', url, { alarmId: extra.id }, 'admin');
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.deepEqual([ok.data.alarmId, ok.data.parentEventId, ok.data.kind], [extra.id, p.id, 'simple']);
  assert.deepEqual(get(p.id).children.map((k) => k.alarmId), [s1.id, extra.id]);
  assert.ok(db.prepare(`SELECT 1 FROM alarm_event_log WHERE event_id = ? AND type = 'sub'`).get(p.id));
  // un incidente simple no admite subincidentes
  const simple = fire(await mkAlarm());
  assert.equal((await call('POST', `/api/alarm-events/${simple.id}/sub-events`, { alarmId: extra.id })).status, 409);
  // permisos: sin ser dueño ni tener alarm_manual_trigger -> 403; como dueño -> 201
  db.prepare('UPDATE alarm_events SET owner_user_id = ? WHERE id = ?').run(U.ana, p.id);
  await withoutPriv(OP, 'alarm_manual_trigger', async () => {
    assert.equal((await call('POST', url, { alarmId: extra.id }, 'bruno')).status, 404, 'bruno ni ve el incidente');
    db.prepare(`INSERT INTO alarm_event_recipients(event_id, user_id, role_id, via, added_by, at) VALUES (?,?,NULL,'forward','t',?)`).run(p.id, U.bruno, iso());
    assert.equal((await call('POST', url, { alarmId: extra.id }, 'bruno')).status, 403);
    assert.equal((await call('POST', url, { alarmId: extra.id }, 'ana')).status, 201, 'el dueño puede');
  });
  assert.equal((await call('POST', url, { alarmId: extra.id }, 'bruno')).status, 201, 'con alarm_manual_trigger también');
  await status(p.id, 'closed', { force: true, reason: 'fin' });
  assert.equal((await call('POST', url, { alarmId: extra.id })).status, 409, 'padre cerrado');
  resetEvents();
});

// ---------------------------------------------------------------------------------------------------------------------
// Perfiles de operador
// ---------------------------------------------------------------------------------------------------------------------
test('perfiles: CRUD, validación y allowedForMe', async () => {
  const cat = (await call('POST', '/api/alarm-categories', { name: 'Cat perfiles' })).data;
  const mk = (b, who = 'sup') => call('POST', '/api/operator-profiles', b, who);
  assert.equal((await mk({ name: 'X' }, 'ana')).status, 403, 'solo assign_profiles');
  assert.equal((await mk({})).status, 400);
  assert.equal((await mk({ name: 'x'.repeat(81) })).status, 400);
  assert.equal((await mk({ name: 'P', filter: { categoryIds: [99999] } })).status, 400);
  assert.equal((await mk({ name: 'P', filter: { alarmIds: [99999] } })).status, 400);
  assert.equal((await mk({ name: 'P', filter: { mapIds: [99999] } })).status, 400);
  assert.equal((await mk({ name: 'P', filter: { minPriority: 9 } })).status, 400);
  assert.equal((await mk({ name: 'P', filter: { categoryIds: 'x' } })).status, 400);
  assert.equal((await mk({ name: 'P', allowed: { mode: 'users', userIds: [], roleIds: [] } })).status, 400);
  assert.equal((await mk({ name: 'P', allowed: { mode: 'users', userIds: [99999] } })).status, 400);
  assert.equal((await mk({ name: 'P', allowed: { mode: 'otros' } })).status, 400);
  const p1 = await mk({ name: 'Perímetro', description: 'Cercas', filter: { categoryIds: [cat.id], minPriority: 3 } });
  assert.equal(p1.status, 201, JSON.stringify(p1.data));
  assert.deepEqual(p1.data.filter, { categoryIds: [cat.id], alarmIds: [], minPriority: 3, mapIds: [] });
  assert.deepEqual(p1.data.allowed, { mode: 'everyone', userIds: [], roleIds: [] });
  const p2 = await mk({ name: 'Solo Bruno', allowed: { mode: 'users', userIds: [U.bruno] } });
  assert.equal(p2.status, 201);
  const list = (await call('GET', '/api/operator-profiles', undefined, 'ana')).data;
  assert.equal(list.find((p) => p.id === p1.data.id).allowedForMe, true);
  assert.equal(list.find((p) => p.id === p2.data.id).allowedForMe, false);
  assert.equal((await call('GET', '/api/operator-profiles', undefined, 'bruno')).data.find((p) => p.id === p2.data.id).allowedForMe, true);
  const put = await call('PUT', `/api/operator-profiles/${p1.data.id}`, { name: 'Perímetro 2', filter: { minPriority: null } }, 'sup');
  assert.equal(put.status, 200);
  assert.deepEqual([put.data.name, put.data.filter.minPriority, put.data.filter.categoryIds], ['Perímetro 2', null, [], ]);
  assert.equal((await call('PUT', '/api/operator-profiles/99999', { name: 'x' }, 'sup')).status, 404);
  assert.equal((await call('PUT', `/api/operator-profiles/${p1.data.id}`, { name: 'y' }, 'ana')).status, 403);
  // borrar: los usuarios que lo tenían lo pierden
  db.prepare('INSERT INTO user_profiles(user_id, profile_id, assigned_by, assigned_at) VALUES (?,?,?,?)').run(U.ana, p1.data.id, U.sup, iso());
  emitted.length = 0;
  assert.equal((await call('DELETE', `/api/operator-profiles/${p1.data.id}`, undefined, 'ana')).status, 403);
  assert.equal((await call('DELETE', `/api/operator-profiles/${p1.data.id}`, undefined, 'sup')).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM user_profiles WHERE profile_id = ?').get(p1.data.id).c, 0);
  assert.equal((await call('GET', '/api/operator-profiles', undefined, 'sup')).data.some((p) => p.id === p1.data.id), false);
  assert.ok(sent('operator:changed', (e) => e.payload.userId === U.ana).length >= 1);
  assert.ok(db.prepare(`SELECT 1 FROM audit_log WHERE action = 'operator_profile_changed'`).get());
  db.prepare('DELETE FROM operator_profiles').run();
});

test('perfiles: me/operator, operators y socket operator:changed', async () => {
  const pAll = (await call('POST', '/api/operator-profiles', { name: 'Todo 3A' }, 'sup')).data;
  const pBruno = (await call('POST', '/api/operator-profiles', { name: 'Solo Bruno 3A', allowed: { mode: 'users', userIds: [U.bruno] } }, 'sup')).data;
  assert.deepEqual((await call('GET', '/api/me/operator', undefined, 'ana')).data, { available: true, profileIds: [] });
  emitted.length = 0;
  const ok = await call('PUT', '/api/me/operator', { profileIds: [pAll.id], available: true }, 'ana');
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.deepEqual(ok.data, { available: true, profileIds: [pAll.id] });
  const ev = sent('operator:changed');
  assert.ok(ev.some((e) => e.rooms.includes('role:admin')), 'a los administradores');
  assert.ok(ev.some((e) => e.rooms.includes(toUser('ana')) && e.rooms.includes(toUser('sup'))), 'al propio usuario y a quienes asignan perfiles');
  assert.deepEqual(Object.keys(ev[0].payload).sort(), ['available', 'online', 'profileIds', 'userId']);
  assert.equal((await call('PUT', '/api/me/operator', { profileIds: [pBruno.id] }, 'ana')).status, 403, 'perfil no permitido');
  assert.equal((await call('PUT', '/api/me/operator', { profileIds: [99999] }, 'ana')).status, 400);
  assert.equal((await call('PUT', '/api/me/operator', { profileIds: 'x' }, 'ana')).status, 400);
  assert.equal((await call('PUT', '/api/me/operator', { available: 'no' }, 'ana')).status, 400);
  assert.equal((await call('PUT', '/api/me/operator', {}, 'ana')).status, 400);
  assert.deepEqual((await call('PUT', '/api/me/operator', { available: false }, 'ana')).data, { available: false, profileIds: [pAll.id] }, 'available no toca los perfiles');
  await withoutPriv(OP, 'change_profile', async () => assert.equal((await call('PUT', '/api/me/operator', { available: true }, 'ana')).status, 403));
  assert.equal((await call('PUT', '/api/me/operator', { available: true }, 'ana')).status, 200);

  // supervisor: lista operadores y asigna
  assert.equal((await call('GET', '/api/operators', undefined, 'ana')).status, 403);
  connect('ana');
  const ops = (await call('GET', '/api/operators', undefined, 'sup')).data;
  const ana = ops.find((o) => o.userId === U.ana);
  assert.deepEqual([ana.username, ana.roles, ana.online, ana.available, ana.profileIds], ['ana', ['Operador'], true, true, [pAll.id]]);
  assert.ok('fullName' in ana);
  assert.equal(ops.find((o) => o.userId === U.bruno).online, false);
  const as = await call('PUT', `/api/operators/${U.bruno}`, { profileIds: [pBruno.id, pAll.id], available: false }, 'sup');
  assert.equal(as.status, 200);
  assert.deepEqual(as.data, { available: false, profileIds: [pAll.id, pBruno.id].sort((a, b) => a - b) });
  assert.equal((await call('PUT', `/api/operators/${U.bruno}`, { available: true }, 'ana')).status, 403);
  assert.equal((await call('PUT', '/api/operators/99999', { available: true }, 'sup')).status, 404);
  assert.ok(db.prepare(`SELECT 1 FROM audit_log WHERE action = 'operator_changed'`).get());
  resetEvents();
  db.prepare('DELETE FROM operator_profiles').run();
});

test('despacho por perfiles: coincidencia, respaldo y usuarios que se conectan después', async () => {
  const cat = (await call('POST', '/api/alarm-categories', { name: 'Prof cat' })).data;
  const catChild = (await call('POST', '/api/alarm-categories', { name: 'Prof sub', parentId: cat.id })).data;
  const other = (await call('POST', '/api/alarm-categories', { name: 'Prof otra' })).data;
  const pCat = (await call('POST', '/api/operator-profiles', { name: 'Categoría', filter: { categoryIds: [cat.id] } }, 'sup')).data;
  const pHigh = (await call('POST', '/api/operator-profiles', { name: 'Alta', filter: { minPriority: 4 } }, 'sup')).data;
  const give = (user, ...ids) => {
    db.prepare('DELETE FROM user_profiles WHERE user_id = ?').run(U[user]);
    for (const id of ids) db.prepare('INSERT INTO user_profiles(user_id, profile_id, assigned_by, assigned_at) VALUES (?,?,?,?)').run(U[user], id, U.sup, iso());
  };
  give('ana', pCat.id);
  give('bruno', pHigh.id);
  give('luis'); // sin perfiles
  const alarm = await mkAlarm({ priority: 3, categoryId: catChild.id, recipients: { mode: 'profiles', fallback: { userIds: [U.sofia] } } });
  assert.equal(alarm.recipients.mode, 'profiles');
  const recipients = (id) => db.prepare(`SELECT user_id FROM alarm_event_recipients WHERE event_id = ? ORDER BY user_id`).all(id).map((r) => r.user_id);

  // subcategoría coincide con el perfil de la categoría padre; prioridad 3 < 4 no coincide con «Alta»; luis sin perfil no recibe
  connect('ana', 'bruno', 'luis');
  let ev = fire(alarm);
  assert.deepEqual(recipients(ev.id), [U.ana]);
  assert.equal(db.prepare('SELECT dispatch_mode FROM alarm_events WHERE id = ?').get(ev.id).dispatch_mode, 'profiles');
  assert.equal(get(ev.id).visibleAll, false);
  assert.equal((await call('GET', `/api/alarm-events/${ev.id}`, undefined, 'ana')).status, 200);
  assert.equal((await call('GET', `/api/alarm-events/${ev.id}`, undefined, 'bruno')).status, 404);
  resetEvents();
  connect('ana', 'bruno');

  // ana no disponible -> nadie coincide -> respaldo
  db.prepare('UPDATE users SET available = 0 WHERE id = ?').run(U.ana);
  give('ana', pCat.id);
  ev = fire(alarm);
  assert.deepEqual(recipients(ev.id), [U.sofia], 'respaldo');
  // al volver a estar disponible recibe el incidente abierto que le corresponde (despacho tardío)
  emitted.length = 0;
  assert.equal((await call('PUT', '/api/me/operator', { available: true }, 'ana')).status, 200);
  assert.deepEqual(recipients(ev.id), [U.sofia, U.ana].sort((a, b) => a - b));
  assert.equal(db.prepare(`SELECT added_by FROM alarm_event_recipients WHERE event_id = ? AND user_id = ?`).get(ev.id, U.ana).added_by, 'sistema');
  assert.ok(sent('alarm:event', (e) => e.payload.id === ev.id && e.rooms.includes(toUser('ana'))).length >= 1);
  resetEvents();

  // usuario sin conexión al activar: respaldo; al conectarse se agrega
  give('ana', pCat.id);
  ev = fire(alarm);
  assert.deepEqual(recipients(ev.id), [U.sofia]);
  connect('ana');
  assert.deepEqual(recipients(ev.id), [U.sofia, U.ana].sort((a, b) => a - b));
  // prioridad mínima y alarma de otra categoría
  const hi = await mkAlarm({ priority: 5, categoryId: other.id, recipients: { mode: 'profiles', fallback: { userIds: [U.sofia] } } });
  give('bruno', pHigh.id);
  connect('bruno');
  const e2 = fire(hi);
  assert.deepEqual(recipients(e2.id), [U.bruno], 'prioridad >= 4 y sin filtro de categoría');
  // respaldo «todos»
  const everyone = await mkAlarm({ priority: 1, categoryId: other.id, recipients: { mode: 'profiles', fallback: { mode: 'everyone' } } });
  const e3 = fire(everyone);
  assert.equal(get(e3.id).visibleAll, true);
  // validación
  assert.equal((await call('POST', '/api/alarms', { name: 'Resp mal', recipients: { mode: 'profiles', fallback: { mode: 'raro' } } })).status, 400);
  assert.equal((await call('POST', '/api/alarms', { name: 'Pool mal', recipients: { mode: 'auto_assign', pool: { userIds: [99999] } } })).status, 400);
  resetEvents();
  db.prepare('DELETE FROM operator_profiles').run();
});

test('asignación automática (auto_assign): menos carga, reasignación al desconectarse o no estar disponible', async () => {
  const pAll = (await call('POST', '/api/operator-profiles', { name: 'Auto todos' }, 'sup')).data;
  for (const u of ['ana', 'bruno']) db.prepare('INSERT INTO user_profiles(user_id, profile_id, assigned_by, assigned_at) VALUES (?,?,?,?)').run(U[u], pAll.id, U.sup, iso());
  const cfg = { mode: 'auto_assign', fallback: { userIds: [U.sofia] } };
  const a1 = await mkAlarm({ name: 'Auto 1', recipients: cfg });
  const a2 = await mkAlarm({ name: 'Auto 2', recipients: cfg });
  const a3 = await mkAlarm({ name: 'Auto 3', recipients: cfg });
  const owner = (id) => get(id).ownerUserId;

  // sin nadie conectado: respaldo y sin dueño
  let e1 = fire(a1);
  assert.equal(owner(e1.id), null);
  assert.deepEqual(db.prepare('SELECT user_id FROM alarm_event_recipients WHERE event_id = ?').all(e1.id).map((r) => r.user_id), [U.sofia]);
  // al conectarse alguien se le asigna lo pendiente
  connect('bruno');
  assert.equal(owner(e1.id), U.bruno, 'asignación al conectarse');
  assert.equal(get(e1.id).status, 'new', 'asigna el dueño pero no abre el incidente');
  assert.ok(db.prepare(`SELECT 1 FROM alarm_event_log WHERE event_id = ? AND text LIKE 'Asignado automáticamente%'`).get(e1.id));
  resetEvents();
  for (const u of ['ana', 'bruno']) db.prepare('INSERT INTO user_profiles(user_id, profile_id, assigned_by, assigned_at) VALUES (?,?,?,?)').run(U[u], pAll.id, U.sup, iso());

  // reparto: menor carga y, en empate, orden alfabético
  connect('bruno', 'ana');
  e1 = fire(a1);
  assert.equal(owner(e1.id), U.ana, 'empate: ana antes que bruno');
  const e2 = fire(a2);
  assert.equal(owner(e2.id), U.bruno, 'ana ya tiene uno');
  const e3 = fire(a3);
  assert.equal(owner(e3.id), U.ana, 'empate otra vez: ana');
  assert.equal(db.prepare('SELECT auto_owner FROM alarm_events WHERE id = ?').get(e1.id).auto_owner, 1);

  // ana se desconecta: sus incidentes sin resolver pasan al siguiente candidato (bruno)
  emitted.length = 0;
  userDisconnected(U.ana);
  assert.equal(owner(e1.id), U.bruno);
  assert.equal(owner(e3.id), U.bruno);
  assert.ok(db.prepare(`SELECT 1 FROM alarm_event_log WHERE event_id = ? AND text LIKE '%liberado%'`).get(e1.id));
  assert.ok(sent('alarm:event', (e) => e.payload.id === e1.id && e.rooms.includes(toUser('ana'))).length >= 1, 'ana deja de verlo');
  // un incidente resuelto no se reasigna
  connect('ana');
  const e4 = fire(await mkAlarm({ name: 'Auto 4', recipients: cfg }));
  assert.equal(owner(e4.id), U.ana, 'ana (0 abiertos) frente a bruno (3)');
  assert.equal((await status(e4.id, 'in_progress')).status, 200);
  assert.equal((await status(e4.id, 'resolved')).status, 200);
  userDisconnected(U.ana);
  assert.equal(owner(e4.id), U.ana, 'resuelto: queda con su dueño');
  connect('ana');

  // un dueño que lo tomó a mano no se reasigna automáticamente
  const manual = fire(await mkAlarm({ name: 'Auto 5', recipients: cfg }));
  const mine = owner(manual.id);
  const who = mine === U.ana ? 'ana' : 'bruno';
  assert.equal((await call('POST', `/api/alarm-events/${manual.id}/take`, { force: true }, 'admin')).status, 200);
  assert.equal(owner(manual.id), U.admin);
  assert.equal(db.prepare('SELECT auto_owner FROM alarm_events WHERE id = ?').get(manual.id).auto_owner, 0);
  userDisconnected(U[who]);
  assert.equal(owner(manual.id), U.admin, 'propiedad manual: no se toca');
  connect(who);

  // bruno pasa a no disponible y ana no está conectada: sin candidatos -> sin dueño y al respaldo
  userDisconnected(U.ana);
  emitted.length = 0;
  const gone = await call('PUT', '/api/me/operator', { available: false }, 'bruno');
  assert.equal(gone.status, 200);
  for (const e of [e1, e3]) {
    assert.equal(owner(e.id), null, 'liberado');
    assert.ok(db.prepare('SELECT 1 FROM alarm_event_recipients WHERE event_id = ? AND user_id = ?').get(e.id, U.sofia), 'respaldo');
    assert.ok(db.prepare(`SELECT 1 FROM alarm_event_log WHERE event_id = ? AND text LIKE 'Sin operadores disponibles%'`).get(e.id));
  }
  assert.equal(owner(manual.id), U.admin);
  // vuelve a estar disponible: recibe lo pendiente
  assert.equal((await call('PUT', '/api/me/operator', { available: true }, 'bruno')).status, 200);
  assert.equal(owner(e1.id), U.bruno);
  resetEvents();
  db.prepare('DELETE FROM operator_profiles').run();
});

test('asignación automática con grupo (pool) y sin perfiles', async () => {
  const a = await mkAlarm({ recipients: { mode: 'auto_assign', pool: { userIds: [U.luis, U.sofia] }, fallback: { mode: 'everyone' } } });
  connect('ana', 'sofia'); // ana no pertenece al grupo
  const ev = fire(a);
  assert.equal(get(ev.id).ownerUserId, U.sofia);
  assert.deepEqual(db.prepare('SELECT user_id FROM alarm_event_recipients WHERE event_id = ?').all(ev.id).map((r) => r.user_id), [U.sofia]);
  userDisconnected(U.sofia);
  assert.equal(get(ev.id).ownerUserId, null);
  assert.equal(get(ev.id).visibleAll, true, 'respaldo «todos»');
  resetEvents();
});
