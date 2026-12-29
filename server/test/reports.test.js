// Informes: cada tipo en json, csv (BOM, separador, escape, anti-fórmulas), pdf, permisos y límites.
// Usa una base temporal (nunca server/data) y monta solo el router de informes con un usuario simulado.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WORK = process.env.OMNI_TEST_DIR ? path.resolve(process.env.OMNI_TEST_DIR) : fs.mkdtempSync(path.join(os.tmpdir(), 'omni-rep-'));
fs.mkdirSync(WORK, { recursive: true });
const dbFile = path.join(WORK, 'reports-test.db');
for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
process.env.DB_FILE = dbFile;
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex');
process.env.MEDIAMTX_API = 'http://127.0.0.1:1';

const { db, migrate, audit, logCameraStatus } = await import('../src/db.js');
const { ensureLicense } = await import('../src/license.js');
const { default: express } = await import('express');
const { default: reportsRouter } = await import('../src/routes/reports.js');
const { CARD_REASON_TEXT } = await import('../src/services/reports/definitions.js');
const fmt = await import('../src/services/reports/format.js');
migrate();
ensureLicense();

const ALL_PERMS = { reports: 'write' };
let server;
let base;
const adminId = db.prepare(`SELECT id FROM users WHERE username = 'admin'`).get().id;

before(async () => {
  const app = express();
  app.use((req, res, next) => {
    const h = req.headers['x-test-user'];
    if (h) req.user = { id: adminId, username: 'admin', permissions: JSON.parse(h) };
    next();
  });
  app.use('/api/reports', reportsRouter);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

async function get(url, perms = ALL_PERMS) {
  const r = await fetch(base + url, { headers: perms ? { 'x-test-user': JSON.stringify(perms) } : {} });
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, headers: r.headers, buf, text: buf.toString('utf8'), json: () => JSON.parse(buf.toString('utf8')) };
}

// ---------------- datos de prueba ----------------
const iso = (s) => new Date(s).toISOString();
const insDev = db.prepare(`INSERT INTO devices(name, type, location, mqtt_username, mqtt_password_hash, status, last_seen, created_at, category, door_mode) VALUES (?,?,?,?,?,?,?,?,?,?)`);
const devA = Number(insDev.run('Lector Norte', 'Lector', 'Entrada', 'ln', 'x', 'online', iso('2026-12-15T15:00:00Z'), iso('2026-01-01T00:00:00Z'), 'access', 'released').lastInsertRowid);
const devB = Number(insDev.run('Sensor "temp"; bodega', 'Sensor', 'Bodega', 'st', 'x', 'offline', null, iso('2026-01-01T00:00:00Z'), 'generic', 'normal').lastInsertRowid);
const grp = Number(db.prepare(`INSERT INTO device_groups(name, sort_order, created_at) VALUES ('Planta baja', 1, ?)`).run(iso('2026-01-01')).lastInsertRowid);
db.prepare('UPDATE devices SET group_id = ? WHERE id = ?').run(grp, devA);
const insCam = db.prepare(`INSERT INTO cameras(name, host, port, username, password, manufacturer, model, status, last_error, last_check, created_at, group_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
const camA = Number(insCam.run('Cámara Hall', '10.0.0.5', 554, 'admin', 'enc:SECRETO', 'Hikvision', 'DS-2CD', 'error', 'timeout', iso('2026-12-15T18:00:00Z'), iso('2026-01-01T00:00:00Z'), grp).lastInsertRowid);
const camB = Number(insCam.run('Cámara Patio', '10.0.0.6', 80, '', null, null, null, 'online', null, null, iso('2026-01-01T00:00:00Z'), null).lastInsertRowid);
const insCamLog = db.prepare('INSERT INTO camera_status_log(camera_id, status, ts) VALUES (?,?,?)');
insCamLog.run(camA, 'online', iso('2026-12-09T00:00:00Z'));
insCamLog.run(camA, 'error', iso('2026-12-10T15:00:00Z')); // en línea 12 h
insCamLog.run(camA, 'online', iso('2026-12-10T21:00:00Z')); // 6 h más
const co = Number(db.prepare(`INSERT INTO companies(name, number, created_at) VALUES ('ACME', 1, ?)`).run(iso('2026-01-01')).lastInsertRowid);
const dep = Number(db.prepare(`INSERT INTO departments(company_id, name, created_at) VALUES (?, 'TI', ?)`).run(co, iso('2026-01-01')).lastInsertRowid);
const zone = Number(db.prepare(`INSERT INTO zones(number, name, created_at) VALUES (3, 'Bodega', ?)`).run(iso('2026-01-01')).lastInsertRowid);
const insCred = db.prepare(`INSERT INTO credentials(credential_number, first_name, last_names, run, company_id, department_id, valid_from, valid_to, status, burned_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
const c1 = Number(insCred.run(1, 'Ana', 'Pérez Soto', '12345678-5', co, dep, '2026-01-01', '2099-12-31', 'active', iso('2026-06-01T12:00:00Z'), iso('2026-01-01'), iso('2026-01-01')).lastInsertRowid);
const c2 = Number(insCred.run(2, '=HYPERLINK("http://x")', 'Vencido', null, null, null, '2019-01-01', '2020-01-01', 'pending', null, iso('2026-01-01'), iso('2026-01-01')).lastInsertRowid);
db.prepare('INSERT INTO credential_zones(credential_id, zone_id) VALUES (?,?)').run(c1, zone);
const insEv = db.prepare(`INSERT INTO access_card_events(ts, device_id, credential_id, card_uid, credential_number, granted, reason, person) VALUES (?,?,?,?,?,?,?,?)`);
insEv.run(iso('2026-12-15T15:30:05Z'), devA, c1, '04AA', 1, 1, 'acceso_autorizado', 'Ana Pérez Soto');
insEv.run(iso('2026-12-15T16:00:00Z'), devA, c1, '04AA', 1, 0, 'fuera_de_zona', 'Ana Pérez Soto');
insEv.run(iso('2026-12-10T16:00:00Z'), devA, null, '04BB', 99, 0, 'tarjeta_desconocida', null);
const insHealth = db.prepare('INSERT INTO device_health_log(device_id, status, payload, ts) VALUES (?,?,?,?)');
// Rango del informe de salud: 10-12-2026 00:00 a 10-12-2026 23:59:59 hora de Chile (UTC-3) = 03:00Z a 02:59:59Z.
insHealth.run(devA, 'online', null, iso('2026-12-09T00:00:00Z')); // estado inicial = último registro anterior al rango
insHealth.run(devA, 'offline', '{"reason":"x"}', iso('2026-12-10T15:00:00Z')); // en línea 12 h
insHealth.run(devA, 'offline', '{"reason":"y"}', iso('2026-12-10T16:00:00Z')); // repetido: no cuenta otra desconexión
insHealth.run(devA, 'online', null, iso('2026-12-10T21:00:00Z')); // vuelve: 6 h más en línea
insHealth.run(devA, 'alarm', '{"event":"ack","by":"x"}', iso('2026-12-10T22:00:00Z')); // ack: se ignora
insHealth.run(devA, 'fault', '{"message":"f"}', iso('2026-12-10T23:00:00Z')); // falla (cuenta como en línea)
const al = Number(db.prepare(`INSERT INTO alarms(name, priority, created_at) VALUES ('Intrusión', 4, ?)`).run(iso('2026-01-01')).lastInsertRowid);
db.prepare(`INSERT INTO alarm_events(alarm_id, state, source, detail, activated_at, activated_by, ack_at, ack_by) VALUES (?,?,?,?,?,?,?,?)`)
  .run(al, 'acknowledged', 'device_status', 'Puerta forzada', iso('2026-12-15T15:00:00Z'), 'device_status', iso('2026-12-15T15:02:10Z'), 'admin');
db.prepare(`INSERT INTO alarm_events(alarm_id, state, source, activated_at, activated_by) VALUES (?,?,?,?,?)`).run(al, 'active', 'manual', iso('2026-12-16T10:00:00Z'), 'admin');
audit(adminId, 'door_release', { deviceId: devA, name: 'Lector Norte', output: 1 });
audit(null, 'automation_run', { id: 1, name: 'Auto', trigger: 'alarma', result: 'ok' });
db.prepare(`UPDATE users SET last_login = ? WHERE id = ?`).run(iso('2026-12-14T12:00:00Z'), adminId);

// ---------------- formato ----------------
test('fechas en hora de Chile, límites de día, duraciones y bytes', () => {
  assert.equal(fmt.fmtChile('2026-12-16T15:30:05.000Z'), '16-12-2026 12:30:05'); // verano: UTC-3
  assert.equal(fmt.fmtChile('2026-07-01T12:00:00.000Z'), '01-07-2026 08:00:00'); // invierno: UTC-4
  assert.equal(fmt.fmtChile(null), '');
  assert.equal(fmt.parseBound('2026-12-10'), '2026-12-10T03:00:00.000Z');
  assert.equal(fmt.parseBound('2026-12-10', true), '2026-12-11T02:59:59.999Z');
  assert.equal(fmt.parseBound('2026-02-31'), null);
  assert.equal(fmt.fmtDuration(130000), '2 min 10 s');
  assert.equal(fmt.fmtDuration(45000), '45 s');
  assert.equal(fmt.fmtDuration(3900000), '1 h 5 min');
  assert.match(fmt.fileStamp(new Date('2026-12-16T15:30:00Z')), /^20261216-1230$/);
});

test('motivos de acceso: copia del servidor coincide con shared/eventDetail.js', () => {
  const src = fs.readFileSync(path.resolve(here, '../../shared/eventDetail.js'), 'utf8');
  const block = /export const CARD_REASON_TEXT = \{([\s\S]*?)\n\};/.exec(src)[1];
  const shared = {};
  for (const m of block.matchAll(/^\s*(\w+):\s*'([^']*)',?$/gm)) shared[m[1]] = m[2];
  assert.deepEqual(CARD_REASON_TEXT, shared);
});

// ---------------- json por tipo ----------------
test('access: filas, motivos legibles y filtros', async () => {
  const r = await get('/api/reports/access?format=json');
  assert.equal(r.status, 200);
  const j = r.json();
  assert.equal(j.total, 3);
  assert.equal(j.truncated, false);
  assert.deepEqual(j.columns.map((c) => c.key), ['ts', 'device', 'card', 'person', 'run', 'company', 'result', 'reason']);
  const first = j.rows[0]; // la más reciente
  assert.equal(first.ts, '15-12-2026 13:00:00');
  assert.equal(first.card, '000001');
  assert.equal(first.person, 'Ana Pérez Soto');
  assert.equal(first.run, '12.345.678-5');
  assert.equal(first.company, 'ACME');
  assert.equal(first.result, 'Denegado');
  assert.equal(first.reason, 'Fuera de zona');
  assert.equal(j.rows[2].person, '');
  const f = (await get(`/api/reports/access?format=json&result=granted&deviceId=${devA}&companyId=${co}&credentialNumber=1&from=2026-12-15&to=2026-12-15`)).json();
  assert.equal(f.total, 1);
  assert.equal(f.rows[0].result, 'Autorizado');
  assert.equal((await get('/api/reports/access?format=json&to=2026-12-12')).json().total, 1);
  assert.equal((await get('/api/reports/access?from=ayer')).status, 400);
  assert.equal((await get('/api/reports/access?result=quizas')).status, 400);
});

test('credentials: zonas, grabación y filtros de vigencia', async () => {
  const j = (await get('/api/reports/credentials')).json();
  assert.equal(j.total, 2);
  const a = j.rows[0];
  assert.deepEqual([a.card, a.firstName, a.lastNames, a.run, a.company, a.department, a.zones], ['000001', 'Ana', 'Pérez Soto', '12.345.678-5', 'ACME', 'TI', '3 Bodega']);
  assert.deepEqual([a.validFrom, a.validTo, a.status, a.burn, a.burnedAt], ['01-01-2026', '31-12-2099', 'Activa', 'Grabada', '01-06-2026 08:00:00']);
  assert.equal(j.rows[1].burn, 'Sin grabar');
  assert.equal((await get('/api/reports/credentials?validity=vigentes')).json().total, 1);
  assert.equal((await get('/api/reports/credentials?validity=vencidas')).json().total, 1);
  assert.equal((await get('/api/reports/credentials?status=pending')).json().rows[0].card, '000002');
  assert.equal((await get(`/api/reports/credentials?companyId=${co}`)).json().total, 1);
});

test('system-users: roles, activo y último ingreso', async () => {
  const j = (await get('/api/reports/system-users')).json();
  assert.equal(j.total, 1);
  assert.deepEqual([j.rows[0].username, j.rows[0].roles, j.rows[0].active, j.rows[0].lastLogin], ['admin', 'Administrador', 'Sí', '14-12-2026 09:00:00']);
  assert.equal((await get('/api/reports/system-users?role=Operador')).json().total, 0);
  assert.equal((await get('/api/reports/system-users?active=0')).json().total, 0);
  assert.equal((await get('/api/reports/system-users?role=Inexistente')).status, 400);
});

test('devices: une equipos MQTT y cámaras, con grupo, categoría, estado y modo de puerta', async () => {
  const j = (await get('/api/reports/devices')).json();
  assert.equal(j.total, 4);
  assert.deepEqual(j.columns.map((c) => c.key), ['group', 'name', 'category', 'brandModel', 'address', 'location', 'status', 'lastSeen', 'door']);
  // Primero los grupos (por nombre), al final "Sin grupo".
  assert.deepEqual(j.rows.map((r) => r.group), ['Planta baja', 'Planta baja', 'Sin grupo', 'Sin grupo']);
  const n = j.rows.find((r) => r.name === 'Lector Norte');
  assert.deepEqual([n.group, n.category, n.status, n.door, n.lastSeen, n.address], ['Planta baja', 'Control de acceso', 'En línea', 'Liberada', '15-12-2026 12:00:00', '']);
  const cam = j.rows.find((r) => r.name === 'Cámara Hall');
  assert.deepEqual([cam.category, cam.brandModel, cam.address, cam.status, cam.lastSeen, cam.door], ['CCTV', 'Hikvision DS-2CD', '10.0.0.5:554', 'Sin conexión', '15-12-2026 15:00:00', '']);
  assert.equal(j.rows.find((r) => r.name === 'Cámara Patio').status, 'En línea');
  // Nunca se exponen credenciales de las cámaras.
  for (const fmtName of ['json', 'csv']) {
    const t = (await get(`/api/reports/devices?format=${fmtName}`)).text;
    assert.ok(!/SECRETO|enc:|admin@|rtsp:\/\//.test(t), fmtName);
  }
  assert.equal((await get('/api/reports/devices?status=offline')).json().total, 2); // Sensor + cámara con error
  assert.equal((await get('/api/reports/devices?status=online')).json().total, 2);
  assert.equal((await get('/api/reports/devices?category=access')).json().rows[0].name, 'Lector Norte');
  const cctv = (await get('/api/reports/devices?category=cctv')).json();
  assert.deepEqual(cctv.rows.map((r) => r.name), ['Cámara Hall', 'Cámara Patio']);
  assert.equal((await get('/api/reports/devices?category=generic')).json().total, 1);
  assert.equal((await get(`/api/reports/devices?groupId=${grp}`)).json().total, 2);
  const none = (await get('/api/reports/devices?groupId=none')).json();
  assert.deepEqual(none.rows.map((r) => r.name).sort(), ['Cámara Patio', 'Sensor "temp"; bodega']);
  assert.deepEqual(none.filters, [{ label: 'Grupo', value: 'Sin grupo' }]);
  assert.equal((await get(`/api/reports/devices?groupId=${grp}&category=cctv`)).json().total, 1);
  assert.equal((await get('/api/reports/devices?groupId=abc')).status, 400);
});

test('access: filtro por grupo del dispositivo', async () => {
  assert.equal((await get(`/api/reports/access?groupId=${grp}`)).json().total, 3);
  assert.equal((await get('/api/reports/access?groupId=none')).json().total, 0);
  assert.deepEqual((await get(`/api/reports/access?groupId=${grp}`)).json().filters, [{ label: 'Grupo', value: 'Planta baja' }]);
});

test('health: % en línea, desconexiones, fallas y resumen del sistema', async () => {
  const j = (await get('/api/reports/health?from=2026-12-10&to=2026-12-10')).json();
  const a = j.rows.find((r) => r.device === 'Lector Norte');
  // 03:00Z a 15:00Z en línea (12 h) + 21:00Z a 02:59:59Z (6 h) de 24 h => 75 %
  assert.equal(a.online, '75,0 %');
  assert.equal(a.disconnects, 1);
  assert.equal(a.faults, 1);
  assert.equal(a.alarms, 0, 'el reconocimiento no es una alarma nueva');
  assert.equal(a.offlineTime, '6 h');
  const b = j.rows.find((r) => r.device.startsWith('Sensor'));
  assert.equal(b.online, '0,0 %');
  const labels = j.summary.map((s) => s.label);
  for (const l of ['Versión del servidor', 'Tiempo en servicio', 'Tamaño de la base de datos', 'Servidor de video (MediaMTX)', 'Licencia', 'Dispositivos por estado']) assert.ok(labels.includes(l), l);
  assert.equal(j.summary.find((s) => s.label.startsWith('Servidor de video')).value, 'Sin respuesta');
  assert.match(j.summary.find((s) => s.label === 'Licencia').value, /Sin licencia/);
  assert.equal((await get('/api/reports/health?from=2026-12-11&to=2026-12-10')).status, 400);
  // Cámaras: con historial (camera_status_log) y sin historial (estado actual + nota).
  assert.equal(a.group, 'Planta baja');
  const ch = j.rows.find((r) => r.device === 'Cámara Hall');
  assert.deepEqual([ch.group, ch.category, ch.online, ch.disconnects, ch.offlineTime, ch.status], ['Planta baja', 'CCTV', '75,0 %', 1, '6 h', 'Sin conexión']);
  const cp = j.rows.find((r) => r.device === 'Cámara Patio');
  assert.deepEqual([cp.group, cp.online, cp.status], ['Sin grupo', '100,0 %', 'En línea']);
  assert.match(j.note, /Para 1 cámara sin historial/);
  assert.equal(j.summary.find((s) => s.label === 'Cámaras por estado').value, 'En línea: 1 · Sin conexión: 1');
  const g = (await get(`/api/reports/health?from=2026-12-10&to=2026-12-10&groupId=${grp}`)).json();
  assert.deepEqual(g.rows.map((r) => r.device).sort(), ['Cámara Hall', 'Lector Norte']);
  assert.ok(!/Para \d+ cámara/.test(g.note));
  assert.deepEqual(g.filters.at(-1), { label: 'Grupo', value: 'Planta baja' });
});

test('camera_status_log: solo registra cambios de estado', () => {
  const n = () => db.prepare('SELECT COUNT(*) AS n FROM camera_status_log WHERE camera_id = ?').get(camB).n;
  logCameraStatus(camB, 'error');
  logCameraStatus(camB, 'error');
  assert.equal(n(), 1);
  logCameraStatus(camB, 'online');
  assert.equal(n(), 2);
  db.prepare('DELETE FROM camera_status_log WHERE camera_id = ?').run(camB);
});

test('alarms: tiempo de respuesta legible y filtros', async () => {
  const j = (await get('/api/reports/alarms')).json();
  assert.equal(j.total, 2);
  const ack = j.rows.find((r) => r.state === 'Reconocida');
  assert.deepEqual([ack.alarm, ack.priority, ack.source, ack.detail, ack.ackBy, ack.response], ['Intrusión', 4, 'Dispositivo', 'Puerta forzada', 'admin', '2 min 10 s']);
  assert.equal(j.rows.find((r) => r.state === 'Activa').response, '');
  assert.equal((await get('/api/reports/alarms?state=closed')).json().total, 0);
  assert.equal((await get(`/api/reports/alarms?alarmId=${al}&from=2026-12-16`)).json().total, 1);
});

test('audit: acción y detalle legibles (sin JSON) y registro de cada informe', async () => {
  const j = (await get('/api/reports/audit')).json();
  const door = j.rows.find((r) => r.action === 'Puerta liberada');
  assert.equal(door.detail, 'Liberó la puerta de «Lector Norte» (salida 1)');
  assert.equal(door.user, 'admin');
  const sys = j.rows.find((r) => r.action === 'Automatización ejecutada');
  assert.equal(sys.user, 'Sistema');
  for (const r of j.rows) assert.ok(!/[{}]/.test(r.detail), r.detail);
  assert.equal((await get('/api/reports/audit?action=door_release')).json().total, 1);
  assert.equal((await get(`/api/reports/audit?userId=${adminId}`)).json().rows.every((r) => r.user === 'admin'), true);
  // Cada generación de informe queda en la auditoría con su tipo, formato y filtros.
  const log = db.prepare(`SELECT detail FROM audit_log WHERE action = 'report_export' ORDER BY id`).all().map((x) => JSON.parse(x.detail));
  assert.ok(log.length >= 8);
  assert.ok(log.some((d) => d.type === 'access' && d.format === 'json' && d.filters.result === 'granted'));
  const again = (await get('/api/reports/audit?action=report_export')).json();
  assert.ok(again.rows.length > 0);
  assert.match(again.rows[0].detail, /^(Consultó|Exportó) el informe de /);
});

// ---------------- CSV ----------------
test('csv: BOM, separador ;, CRLF, escape de comillas, anti-fórmulas y nombre de archivo', async () => {
  const r = await get('/api/reports/credentials?format=csv');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/csv; charset=utf-8/);
  assert.match(r.headers.get('content-disposition'), /^attachment; filename="informe-credentials-\d{8}-\d{4}\.csv"$/);
  assert.deepEqual([...r.buf.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const t = r.text.replace(/^﻿/, '');
  const lines = t.split('\r\n');
  assert.equal(lines[0], 'N° tarjeta;Nombre;Apellidos;RUN;Empresa;Departamento;Zonas;Vigencia desde;Vigencia hasta;Estado;Grabación;Fecha de grabación;Impresiones;Última impresión');
  assert.ok(lines[1].startsWith('000001;Ana;Pérez Soto;12.345.678-5;ACME;TI;3 Bodega;01-01-2026;31-12-2099;Activa;Grabada;01-06-2026 08:00:00'));
  // =HYPERLINK("http://x") -> prefijo ' y comillas duplicadas dentro de comillas
  assert.ok(lines[2].startsWith(`000002;"'=HYPERLINK(""http://x"")";Vencido;`), lines[2]);
  assert.equal(lines.at(-1), '');
  // Escape de ; y comillas en el nombre del dispositivo
  const d = (await get('/api/reports/devices?format=csv')).text;
  assert.ok(d.includes('Sin grupo;"Sensor ""temp""; bodega";Genérico;;;Bodega;Sin conexión;;'), d);
});

test('csv: funciones de formato (anti-fórmulas)', () => {
  for (const s of ['=1+1', '+56912345678', '-5', '@SUM(A1)']) assert.equal(fmt.csvSafe(s), `'${s}`);
  assert.equal(fmt.csvSafe('normal'), 'normal');
  assert.equal(fmt.csvSafe(12), '12');
  assert.equal(fmt.csvCell('a;b'), '"a;b"');
  assert.equal(fmt.csvCell('di "x"'), '"di ""x"""');
  assert.equal(fmt.csvCell('línea\n2'), '"línea\n2"');
});

test('csv de salud: filas del resumen del sistema antes de la tabla', async () => {
  const t = (await get('/api/reports/health?format=csv&from=2026-12-10&to=2026-12-10')).text.replace(/^﻿/, '');
  const lines = t.split('\r\n');
  assert.ok(lines[0].startsWith('Versión del servidor;'));
  assert.ok(lines.includes(''));
  assert.ok(lines.some((l) => l.startsWith('Grupo;Dispositivo;Categoría;% en línea;')));
});

// ---------------- PDF ----------------
test('pdf: cabecera %PDF, tipo de contenido y varias páginas con numeración', async () => {
  const r = await get('/api/reports/access?format=pdf');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.match(r.headers.get('content-disposition'), /^attachment; filename="informe-access-\d{8}-\d{4}\.pdf"$/);
  assert.equal(r.buf.subarray(0, 4).toString(), '%PDF');
  assert.ok(r.buf.subarray(-16).toString().includes('%%EOF'));
  // Muchas filas -> más de una página
  const ins = db.prepare(`INSERT INTO access_card_events(ts, device_id, credential_id, card_uid, credential_number, granted, reason, person) VALUES (?,?,?,?,?,?,?,?)`);
  db.transaction(() => {
    for (let i = 0; i < 600; i++) ins.run(iso(new Date(Date.UTC(2026, 10, 1) + i * 60000)), devA, c1, '04AA', 1, i % 2, i % 2 ? 'acceso_autorizado' : 'vencida', 'Ana Pérez Soto');
  })();
  const big = await get('/api/reports/access?format=pdf');
  assert.equal(big.buf.subarray(0, 4).toString(), '%PDF');
  const pages = (big.buf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length;
  assert.ok(pages >= 10, `páginas: ${pages}`);
  for (const t of ['health', 'audit', 'alarms', 'devices', 'credentials', 'system-users']) {
    const x = await get(`/api/reports/${t}?format=pdf`);
    assert.equal(x.status, 200, t);
    assert.equal(x.buf.subarray(0, 4).toString(), '%PDF', t);
  }
  // Un informe corto ocupa una sola página (el pie "Página X de Y" no debe generar páginas en blanco).
  const one = await get('/api/reports/system-users?format=pdf');
  assert.equal((one.buf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length, 1);
});

// ---------------- límites y permisos ----------------
test('límites: vista previa de 500 filas con aviso de truncado; exportación completa', async () => {
  const p = (await get('/api/reports/access?format=json&preview=1')).json();
  assert.equal(p.rows.length, 500);
  assert.equal(p.truncated, true);
  assert.equal(p.total, 603);
  const full = (await get('/api/reports/access?format=json')).json();
  assert.equal(full.rows.length, 603);
  assert.equal(full.truncated, false);
  const csvRows = (await get('/api/reports/access?format=csv')).text.split('\r\n').filter(Boolean);
  assert.equal(csvRows.length, 604); // encabezado + 603
  const pdf = await get('/api/reports/access?format=pdf&preview=1');
  assert.equal(pdf.status, 200);
});

test('permisos y validaciones', async () => {
  assert.equal((await get('/api/reports/access', { reports: 'none', audit: 'write', credentials: 'write' })).status, 403);
  assert.equal((await get('/api/reports/options', { reports: 'none' })).status, 403);
  assert.equal((await get('/api/reports/access', null)).status, 403);
  assert.equal((await get('/api/reports/access', { reports: 'read' })).status, 200);
  assert.equal((await get('/api/reports/inexistente')).status, 404);
  assert.equal((await get('/api/reports/__proto__')).status, 404);
  assert.equal((await get('/api/reports/access?format=xml')).status, 400);
  const o = (await get('/api/reports/options', { reports: 'read' })).json();
  assert.equal(o.types.length, 9); // + «Tiempos de respuesta y resolución» (fase 2 de alarmas)
  assert.deepEqual(o.groups, [{ id: grp, name: 'Planta baja' }]);
  assert.ok(o.devices.length >= 2 && o.companies.length === 1 && o.roles.includes('Administrador') && o.actions.some((a) => a.value === 'door_release'));
});

test('el permiso reports se siembra: Administrador write, Supervisor y Operador none', () => {
  const rows = db.prepare(`SELECT r.name, p.level FROM role_permissions p JOIN roles r ON r.id = p.role_id WHERE p.module = 'reports' ORDER BY r.name`).all();
  assert.deepEqual(rows, [{ name: 'Administrador', level: 'write' }, { name: 'Operador', level: 'none' }, { name: 'Supervisor', level: 'none' }]);
  migrate(); // idempotente
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM role_permissions WHERE module = 'reports'`).get().n, 3);
});


test('access: filas de apertura manual y filtro Tipo', async () => {
  const ins = db.prepare(`INSERT INTO access_card_events(ts, device_id, granted, reason, kind, action, operator, door_name) VALUES (?,?,1,?, 'manual', ?,?,?)`);
  const nCard = (await get('/api/reports/access?format=json')).json().total;
  const granted0 = (await get('/api/reports/access?result=granted')).json().total;
  ins.run(iso('2026-12-15T17:00:00Z'), devA, 'manual_open', 'open', 'operador1', 'Puerta Norte');
  try {
    const all = (await get('/api/reports/access?format=json&preview=0')).json();
    assert.equal(all.total, nCard + 1);
    const m = all.rows.find((r) => r.result === 'Manual');
    assert.deepEqual([m.device, m.person, m.reason, m.card, m.ts], ['Puerta Norte', 'Operador: operador1', 'Apertura manual', '', '15-12-2026 14:00:00']);
    const man = (await get('/api/reports/access?kind=manual')).json();
    assert.equal(man.total, 1);
    assert.deepEqual(man.filters, [{ label: 'Tipo', value: 'Apertura manual' }]);
    assert.equal((await get('/api/reports/access?kind=card')).json().total, nCard);
    assert.equal((await get('/api/reports/access?result=granted')).json().total, granted0, 'Autorizado no incluye las manuales');
    assert.equal((await get('/api/reports/access?kind=otro')).status, 400);
    const pdf = await get('/api/reports/access?format=pdf&kind=manual');
    assert.equal(pdf.buf.subarray(0, 4).toString(), '%PDF');
  } finally {
    db.prepare(`DELETE FROM access_card_events WHERE kind = 'manual'`).run();
  }
});

test('pdf con cámaras y grupos: %PDF y una página; con muchas filas, varias páginas numeradas', async () => {
  const one = await get('/api/reports/devices?format=pdf');
  assert.equal(one.buf.subarray(0, 4).toString(), '%PDF');
  assert.equal((one.buf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length, 1);
  const h = await get('/api/reports/health?format=pdf&from=2026-12-10&to=2026-12-10');
  assert.equal(h.buf.subarray(0, 4).toString(), '%PDF');
  const { buildPdf } = await import('../src/services/reports/pdf.js');
  const rows = Array.from({ length: 120 }, (_, i) => ({ group: 'G', name: `Cámara ${i}`, status: 'En línea' }));
  const big = await buildPdf({ type: 'devices', title: 'Dispositivos', issuedAt: '16-12-2026 10:00:00', issuedBy: 'admin', columns: [{ key: 'group', label: 'Grupo' }, { key: 'name', label: 'Nombre' }, { key: 'status', label: 'Estado actual' }], rows, total: 120 });
  assert.equal(big.subarray(0, 4).toString(), '%PDF');
  assert.ok((big.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length >= 2);
});


