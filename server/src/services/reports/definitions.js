// Definición de los informes: columnas, filtros, consultas y filas ya formateadas (texto listo para pantalla, CSV y PDF).
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../../db.js';
import { config, SERVER_ROOT } from '../../config.js';
import { getLicenseStatus } from '../../license.js';
import { getUserRoles } from '../../perms.js';
import { formatRun } from '../run.js';
import { MANUAL_DOOR_TEXT } from '../door.js';
import { describeRow } from '../auditDescribe.js';
import { addAuditText } from '../auditQuery.js';
import { dateRange, REPORT_TITLES } from '../../auditText.js';
import { fmtChile, fmtDateOnly, fmtDuration, fmtBytes, parseBound, chileToday } from './format.js';

export const MAX_PREVIEW = 500;
export const MAX_EXPORT = 50000;

/** Filtro inválido -> 400. */
export class BadFilter extends Error {}

/** Motivos de la decisión de acceso. Copia de shared/eventDetail.js CARD_REASON_TEXT (un test verifica que coinciden). */
export const CARD_REASON_TEXT = {
  acceso_autorizado: 'Acceso autorizado',
  tarjeta_desconocida: 'Tarjeta desconocida',
  tarjeta_no_grabada: 'Tarjeta no grabada',
  clave_invalida: 'Clave inválida (tarjeta de otro sistema)',
  datos_invalidos: 'Datos de la tarjeta inválidos',
  revocada: 'Credencial revocada',
  vencida: 'Credencial vencida',
  aun_no_vigente: 'Credencial aún no vigente',
  fuera_de_zona: 'Fuera de zona',
  requiere_regrabar: 'Requiere regrabar la tarjeta',
  tarjeta_desactualizada: 'Tarjeta desactualizada',
  run_no_coincide: 'El RUN de la tarjeta no coincide',
  empresa_no_coincide: 'La empresa de la tarjeta no coincide',
  lector_ocupado: 'Lector ocupado',
  error_lectura: 'Error de lectura',
  puerta_bloqueada: 'Puerta bloqueada',
};

const STATUS_TEXT = { online: 'En línea', offline: 'Sin conexión', alarm: 'Alarma', fault: 'Falla', unknown: 'Desconocido' };
const CATEGORY_TEXT = { cctv: 'CCTV', access: 'Control de acceso', generic: 'Genérico', intercom: 'Intercomunicador', nvr: 'NVR' };
// Estado de las cámaras (cameras.status) expresado con el vocabulario de los dispositivos: error = sin conexión.
const CAMERA_STATUS = { online: 'online', error: 'offline', unknown: 'unknown' };
const NO_GROUP = 'Sin grupo';
const DOOR_TEXT = { normal: 'Normal', released: 'Liberada', locked: 'Bloqueada' };
const CRED_STATUS = { pending: 'Pendiente', active: 'Activa', needs_reburn: 'Requiere regrabar', revoked: 'Revocada' };
const ALARM_STATE = { active: 'Activa', acknowledged: 'Reconocida', closed: 'Cerrada' };
const SOURCE_TEXT = { manual: 'Manual', device_status: 'Dispositivo', mqtt_input: 'Entrada MQTT', automation: 'Automatización', intercom: 'Intercomunicador', camera: 'Vigilancia de cámaras', nvr: 'Vigilancia de NVR' };
const LICENSE_STATE = { active: 'Vigente', expiring: 'Por vencer', expired: 'Vencida' };

const pad6 = (n) => String(n).padStart(6, '0');
const str = (v) => (v == null ? '' : String(v));

// ---------------- Utilidades de filtros ----------------
function intFilter(f, key, label) {
  const v = f[key];
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new BadFilter(`${label} inválido.`);
  return n;
}
function oneOf(f, key, allowed, label) {
  const v = f[key];
  if (v === undefined || v === null || v === '') return null;
  if (!allowed.includes(String(v))) throw new BadFilter(`${label} inválido.`);
  return String(v);
}
/** Rango from/to sobre una columna ISO. Devuelve { from, to } ISO (o null). */
function range(f) {
  const from = parseBound(f.from);
  const to = parseBound(f.to, true);
  if (f.from && !from) throw new BadFilter('La fecha «desde» no es válida (use aaaa-mm-dd).');
  if (f.to && !to) throw new BadFilter('La fecha «hasta» no es válida (use aaaa-mm-dd).');
  if (from && to && from > to) throw new BadFilter('La fecha «desde» es posterior a «hasta».');
  return { from, to };
}
const addRange = (f, col, where, args) => {
  const r = range(f);
  if (r.from) (where.push(`${col} >= ?`), args.push(r.from));
  if (r.to) (where.push(`${col} <= ?`), args.push(r.to));
};
/** Item de filtro "Período" (aaaa-mm-dd -> dd-mm-aaaa). */
const periodItem = (f) => {
  const t = dateRange({ from: f.from, to: f.to });
  return t ? [{ label: 'Período', value: t }] : [];
};
const nameOf = (table, id, col = 'name') => db.prepare(`SELECT ${col} AS n FROM ${table} WHERE id = ?`).get(id)?.n ?? `#${id}`;

/** Filtro de grupo: 'none' = sin grupo, número = ese grupo, null = sin filtro. */
function groupFilter(f) {
  const v = f.groupId;
  if (v === undefined || v === null || v === '') return null;
  if (String(v) === 'none') return 'none';
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new BadFilter('Grupo inválido.');
  return n;
}
/** Agrega la condición de grupo sobre la columna indicada. */
function addGroup(f, col, where, args) {
  const g = groupFilter(f);
  if (g === 'none') where.push(`${col} IS NULL`);
  else if (g != null) (where.push(`${col} = ?`), args.push(g));
}
const groupItem = (f) => (f.groupId ? [{ label: 'Grupo', value: String(f.groupId) === 'none' ? NO_GROUP : nameOf('device_groups', f.groupId) }] : []);
/** Orden por grupo (los sin grupo al final) y luego por nombre. */
const byGroupName = (a, b) => {
  if (!a.grp !== !b.grp) return a.grp ? -1 : 1;
  return (a.grp ?? '').localeCompare(b.grp ?? '', 'es') || a.name.localeCompare(b.name, 'es');
};

/** Consulta paginada: total + filas (limit) con el formateador. */
function paged({ from, where, args, select, order, limit, map }) {
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db.prepare(`SELECT COUNT(*) AS n ${from} ${w}`).get(...args).n;
  const rows = db.prepare(`SELECT ${select} ${from} ${w} ORDER BY ${order} LIMIT ?`).all(...args, limit);
  return { rows: rows.map(map), total, truncated: total > rows.length };
}

// ---------------- access ----------------
const access = {
  title: REPORT_TITLES.access,
  filterKeys: ['from', 'to', 'deviceId', 'groupId', 'kind', 'result', 'companyId', 'credentialNumber'],
  columns: [
    { key: 'ts', label: 'Fecha y hora' },
    { key: 'device', label: 'Dispositivo' },
    { key: 'card', label: 'N° tarjeta' },
    { key: 'person', label: 'Persona' },
    { key: 'run', label: 'RUN' },
    { key: 'company', label: 'Empresa' },
    { key: 'result', label: 'Resultado' },
    { key: 'reason', label: 'Motivo' },
  ],
  async run(f, { limit }) {
    const where = [];
    const args = [];
    addRange(f, 'e.ts', where, args);
    const deviceId = intFilter(f, 'deviceId', 'Dispositivo');
    if (deviceId != null) (where.push('e.device_id = ?'), args.push(deviceId));
    addGroup(f, 'd.group_id', where, args);
    const kind = oneOf(f, 'kind', ['card', 'manual'], 'Tipo');
    if (kind) (where.push('e.kind = ?'), args.push(kind));
    const result = oneOf(f, 'result', ['granted', 'denied'], 'Resultado');
    if (result) where.push(`e.kind = 'card' AND e.granted = ${result === 'granted' ? 1 : 0}`); // Autorizado/Denegado: solo tarjeta
    const companyId = intFilter(f, 'companyId', 'Empresa');
    if (companyId != null) (where.push('c.company_id = ?'), args.push(companyId));
    const cn = intFilter(f, 'credentialNumber', 'N° de tarjeta');
    if (cn != null) (where.push('e.credential_number = ?'), args.push(cn));
    return paged({
      from: `FROM access_card_events e JOIN devices d ON d.id = e.device_id LEFT JOIN credentials c ON c.id = e.credential_id LEFT JOIN companies co ON co.id = c.company_id`,
      where, args, limit, order: 'e.ts DESC, e.id DESC',
      select: `e.ts, d.name AS device, e.credential_number AS cn, e.granted, e.reason, e.person, c.first_name AS fn, c.last_names AS ln, c.run AS run, co.name AS company,
               e.kind, e.action, e.operator, e.door_name AS doorName`,
      map: (r) => r.kind === 'manual'
        ? {
            ts: fmtChile(r.ts), device: r.doorName ?? r.device, card: '', person: `Operador: ${str(r.operator)}`, run: '', company: '',
            result: 'Manual', reason: MANUAL_DOOR_TEXT[r.action] ?? str(r.action),
          }
        : {
            ts: fmtChile(r.ts),
            device: r.device,
            card: r.cn == null ? '' : pad6(r.cn),
            person: r.fn != null ? `${r.fn} ${r.ln}`.trim() : str(r.person),
            run: r.run ? formatRun(r.run) : '',
            company: str(r.company),
            result: r.granted ? 'Autorizado' : 'Denegado',
            reason: CARD_REASON_TEXT[r.reason] ?? str(r.reason),
          },
    });
  },
  describe(f) {
    const out = periodItem(f);
    if (f.deviceId) out.push({ label: 'Dispositivo', value: nameOf('devices', f.deviceId) });
    out.push(...groupItem(f));
    if (f.kind) out.push({ label: 'Tipo', value: f.kind === 'manual' ? 'Apertura manual' : 'Tarjeta' });
    if (f.result) out.push({ label: 'Resultado', value: f.result === 'granted' ? 'Autorizado' : 'Denegado' });
    if (f.companyId) out.push({ label: 'Empresa', value: nameOf('companies', f.companyId) });
    if (f.credentialNumber) out.push({ label: 'N° de tarjeta', value: pad6(f.credentialNumber) });
    return out;
  },
};

// ---------------- credentials ----------------
const VALIDITY = ['vigentes', 'vencidas', 'todas'];
const credentials = {
  title: REPORT_TITLES.credentials,
  filterKeys: ['companyId', 'status', 'validity'],
  columns: [
    { key: 'card', label: 'N° tarjeta' },
    { key: 'firstName', label: 'Nombre' },
    { key: 'lastNames', label: 'Apellidos' },
    { key: 'run', label: 'RUN' },
    { key: 'company', label: 'Empresa' },
    { key: 'department', label: 'Departamento' },
    { key: 'zones', label: 'Zonas' },
    { key: 'validFrom', label: 'Vigencia desde' },
    { key: 'validTo', label: 'Vigencia hasta' },
    { key: 'status', label: 'Estado' },
    { key: 'burn', label: 'Grabación' },
    { key: 'burnedAt', label: 'Fecha de grabación' },
    { key: 'printCount', label: 'Impresiones' },
    { key: 'lastPrintedAt', label: 'Última impresión' },
  ],
  async run(f, { limit }) {
    const where = [];
    const args = [];
    const companyId = intFilter(f, 'companyId', 'Empresa');
    if (companyId != null) (where.push('c.company_id = ?'), args.push(companyId));
    const status = oneOf(f, 'status', Object.keys(CRED_STATUS), 'Estado');
    if (status) (where.push('c.status = ?'), args.push(status));
    const validity = oneOf(f, 'validity', VALIDITY, 'Vigencia') ?? 'todas';
    const today = chileToday();
    if (validity === 'vigentes') {
      where.push('(c.valid_to IS NULL OR c.valid_to >= ?) AND (c.valid_from IS NULL OR c.valid_from <= ?)');
      args.push(today, today);
    } else if (validity === 'vencidas') {
      where.push('c.valid_to IS NOT NULL AND c.valid_to < ?');
      args.push(today);
    }
    const r = paged({
      from: `FROM credentials c LEFT JOIN companies co ON co.id = c.company_id LEFT JOIN departments dep ON dep.id = c.department_id`,
      where, args, limit, order: 'c.credential_number',
      select: `c.id, c.credential_number AS cn, c.first_name AS fn, c.last_names AS ln, c.run, co.name AS company, dep.name AS dep,
               c.valid_from AS vf, c.valid_to AS vt, c.status, c.burned_at AS burnedAt,
               (SELECT COUNT(*) FROM credential_prints p WHERE p.credential_id = c.id) AS printCount,
               (SELECT MAX(p.printed_at) FROM credential_prints p WHERE p.credential_id = c.id) AS lastPrintedAt`,
      map: (x) => x,
    });
    const zones = new Map();
    if (r.rows.length) {
      const ids = r.rows.map((x) => x.id);
      for (let i = 0; i < ids.length; i += 500) {
        const part = ids.slice(i, i + 500);
        const zr = db.prepare(`SELECT cz.credential_id AS cid, z.number, z.name FROM credential_zones cz JOIN zones z ON z.id = cz.zone_id
          WHERE cz.credential_id IN (${part.map(() => '?').join(',')}) ORDER BY z.number`).all(...part);
        for (const z of zr) (zones.get(z.cid) ?? zones.set(z.cid, []).get(z.cid)).push(`${z.number} ${z.name}`);
      }
    }
    r.rows = r.rows.map((x) => ({
      card: pad6(x.cn),
      firstName: x.fn,
      lastNames: x.ln,
      run: x.run ? formatRun(x.run) : '',
      company: str(x.company),
      department: str(x.dep),
      zones: (zones.get(x.id) ?? []).join(', '),
      validFrom: x.vf ? fmtDateOnly(x.vf) : '',
      validTo: x.vt ? fmtDateOnly(x.vt) : '',
      status: CRED_STATUS[x.status] ?? x.status,
      burn: x.burnedAt ? 'Grabada' : 'Sin grabar',
      burnedAt: fmtChile(x.burnedAt),
      printCount: x.printCount ?? 0,
      lastPrintedAt: x.lastPrintedAt ? fmtChile(x.lastPrintedAt) : '',
    }));
    return r;
  },
  describe(f) {
    const out = [];
    if (f.companyId) out.push({ label: 'Empresa', value: nameOf('companies', f.companyId) });
    if (f.status) out.push({ label: 'Estado', value: CRED_STATUS[f.status] ?? f.status });
    if (f.validity && f.validity !== 'todas') out.push({ label: 'Vigencia', value: f.validity === 'vigentes' ? 'Vigentes' : 'Vencidas' });
    return out;
  },
};

// ---------------- system-users ----------------
const truthy = (v) => ['1', 'true', 'si', 'sí', 'yes'].includes(String(v).toLowerCase());
const falsy = (v) => ['0', 'false', 'no'].includes(String(v).toLowerCase());
const systemUsers = {
  title: REPORT_TITLES['system-users'],
  filterKeys: ['role', 'active'],
  columns: [
    { key: 'username', label: 'Usuario' },
    { key: 'roles', label: 'Roles' },
    { key: 'active', label: 'Activo' },
    { key: 'lastLogin', label: 'Último ingreso' },
    { key: 'createdAt', label: 'Creado' },
  ],
  async run(f, { limit }) {
    const role = f.role ? String(f.role) : null;
    if (role && !db.prepare('SELECT 1 FROM roles WHERE name = ?').get(role)) throw new BadFilter('Rol inválido.');
    let active = null;
    if (f.active !== undefined && f.active !== '') {
      if (truthy(f.active)) active = 1;
      else if (falsy(f.active)) active = 0;
      else throw new BadFilter('Valor de «activo» inválido.');
    }
    const lastLoginAudit = db.prepare(`SELECT MAX(ts) AS ts FROM audit_log WHERE user_id = ? AND action = 'login_ok'`);
    let list = db.prepare('SELECT id, username, active, last_login, created_at FROM users ORDER BY username COLLATE NOCASE').all().map((u) => ({
      ...u, roles: getUserRoles(u.id).map((r) => r.name),
    }));
    if (role) list = list.filter((u) => u.roles.includes(role));
    if (active !== null) list = list.filter((u) => u.active === active);
    const total = list.length;
    const rows = list.slice(0, limit).map((u) => ({
      username: u.username,
      roles: u.roles.join(', '),
      active: u.active ? 'Sí' : 'No',
      lastLogin: fmtChile(u.last_login ?? lastLoginAudit.get(u.id)?.ts),
      createdAt: fmtChile(u.created_at),
    }));
    return { rows, total, truncated: total > rows.length };
  },
  describe(f) {
    const out = [];
    if (f.role) out.push({ label: 'Rol', value: String(f.role) });
    if (f.active !== undefined && f.active !== '') out.push({ label: 'Activo', value: truthy(f.active) ? 'Sí' : 'No' });
    return out;
  },
};

// ---------------- devices ----------------
const devicesReport = {
  title: REPORT_TITLES.devices,
  filterKeys: ['category', 'status', 'groupId'],
  columns: [
    { key: 'group', label: 'Grupo' },
    { key: 'name', label: 'Nombre' },
    { key: 'category', label: 'Categoría' },
    { key: 'brandModel', label: 'Marca y modelo' },
    { key: 'address', label: 'Dirección' },
    { key: 'location', label: 'Ubicación' },
    { key: 'status', label: 'Estado actual' },
    { key: 'lastSeen', label: 'Última señal' },
    { key: 'door', label: 'Modo de puerta' },
  ],
  // Une los equipos MQTT (devices) con las cámaras (cameras). Nunca se exponen credenciales ni URL de las cámaras.
  async run(f, { limit }) {
    const category = oneOf(f, 'category', Object.keys(CATEGORY_TEXT), 'Categoría');
    const status = oneOf(f, 'status', Object.keys(STATUS_TEXT), 'Estado');
    const list = [];
    if (category !== 'cctv') {
      const where = [];
      const args = [];
      if (category) (where.push('d.category = ?'), args.push(category));
      if (status) (where.push('d.status = ?'), args.push(status));
      addGroup(f, 'd.group_id', where, args);
      const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
      for (const r of db.prepare(`SELECT d.name, d.category, d.location, d.status, d.last_seen AS lastSeen, d.door_mode AS doorMode, g.name AS grp
          FROM devices d LEFT JOIN device_groups g ON g.id = d.group_id ${w}`).all(...args)) {
        list.push({
          grp: r.grp, name: r.name,
          row: {
            group: r.grp ?? NO_GROUP, name: r.name, category: CATEGORY_TEXT[r.category] ?? r.category, brandModel: '', address: '',
            location: str(r.location), status: STATUS_TEXT[r.status] ?? r.status, lastSeen: fmtChile(r.lastSeen),
            door: r.category === 'access' ? DOOR_TEXT[r.doorMode] ?? r.doorMode : '',
          },
        });
      }
    }
    if (!category || category === 'cctv') {
      const where = [];
      const args = [];
      addGroup(f, 'c.group_id', where, args);
      const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
      for (const r of db.prepare(`SELECT c.name, c.host, c.port, c.manufacturer, c.model, c.status, c.last_check AS lastCheck, g.name AS grp
          FROM cameras c LEFT JOIN device_groups g ON g.id = c.group_id ${w}`).all(...args)) {
        const st = CAMERA_STATUS[r.status] ?? 'unknown';
        if (status && st !== status) continue;
        list.push({
          grp: r.grp, name: r.name,
          row: {
            group: r.grp ?? NO_GROUP, name: r.name, category: CATEGORY_TEXT.cctv, brandModel: [r.manufacturer, r.model].filter(Boolean).join(' '),
            address: `${r.host}:${r.port}`, location: '', status: STATUS_TEXT[st], lastSeen: fmtChile(r.lastCheck), door: '',
          },
        });
      }
    }
    list.sort(byGroupName);
    const rows = list.slice(0, limit).map((x) => x.row);
    return { rows, total: list.length, truncated: list.length > rows.length };
  },
  describe(f) {
    const out = [];
    if (f.category) out.push({ label: 'Categoría', value: CATEGORY_TEXT[f.category] ?? f.category });
    if (f.status) out.push({ label: 'Estado', value: STATUS_TEXT[f.status] ?? f.status });
    out.push(...groupItem(f));
    return out;
  },
};

// ---------------- health ----------------
const ONLINE_STATES = new Set(['online', 'alarm', 'fault']); // alcanzable: incluye períodos con alarma o falla activas
const pct = (n) => `${n.toFixed(1).replace('.', ',')} %`;

/** Rango efectivo del informe de salud: por defecto, últimos 7 días hasta ahora. */
function healthRange(f) {
  const r = range(f);
  const nowMs = Date.now();
  const toMs = Math.min(r.to ? Date.parse(r.to) : nowMs, nowMs);
  const fromMs = r.from ? Date.parse(r.from) : toMs - 7 * 24 * 3600 * 1000;
  if (fromMs >= toMs) throw new BadFilter('El rango de fechas no es válido.');
  return { fromMs, toMs };
}

async function mediamtxStatus() {
  try {
    const res = await fetch(`${config.mediamtxApi}/v3/config/global/get`, { signal: AbortSignal.timeout(2000) });
    return res.ok ? 'Operativo' : `Responde con error (HTTP ${res.status})`;
  } catch {
    return 'Sin respuesta';
  }
}

/** Bloque "Resumen del sistema" del informe de salud: [{label,value}]. */
export async function systemSummary() {
  let version = '—';
  try {
    version = JSON.parse(fs.readFileSync(path.join(SERVER_ROOT, 'package.json'), 'utf8')).version ?? '—';
  } catch {
    /* sin package.json */
  }
  let dbSize = 0;
  for (const f of [config.dbFile, `${config.dbFile}-wal`]) {
    try {
      dbSize += fs.statSync(f).size;
    } catch {
      /* no existe */
    }
  }
  const lic = getLicenseStatus();
  const licText = lic.type !== 'full' ? 'Sin licencia' : [
    'Licencia completa',
    LICENSE_STATE[lic.state] ?? lic.state,
    lic.expiresAt ? `vence el ${fmtChile(lic.expiresAt).slice(0, 10)}` : 'sin vencimiento',
    lic.number ? `N° ${lic.number}` : null,
    lic.mismatch ? (lic.graceDaysLeft > 0 ? `equipo distinto (quedan ${lic.graceDaysLeft} días de gracia)` : 'equipo distinto, solo lectura') : null,
  ].filter(Boolean).join(' · ');
  const byStatus = db.prepare('SELECT status, COUNT(*) AS n FROM devices GROUP BY status').all();
  const order = ['online', 'offline', 'alarm', 'fault', 'unknown'];
  byStatus.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  const camCount = new Map();
  for (const c of db.prepare('SELECT status FROM cameras').all()) {
    const s = CAMERA_STATUS[c.status] ?? 'unknown';
    camCount.set(s, (camCount.get(s) ?? 0) + 1);
  }
  const camStatus = [...camCount].map(([status, n]) => ({ status, n })).sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  let asterisk = 'Deshabilitado';
  try {
    const st = (await import('../telephony/index.js')).publicStatus();
    if (st.enabled) {
      const reg = st.intercoms.filter((i) => i.registered).length;
      asterisk = `${st.connected ? `Conectado${st.asteriskVersion ? ` (Asterisk ${st.asteriskVersion})` : ''}` : 'Sin conexión'} · Intercomunicadores registrados: ${reg} de ${st.intercoms.length}`;
    }
  } catch {
    asterisk = 'No disponible';
  }
  return [
    { label: 'Versión del servidor', value: version },
    { label: 'Tiempo en servicio', value: fmtDuration(process.uptime() * 1000) },
    { label: 'Tamaño de la base de datos', value: fmtBytes(dbSize) },
    { label: 'Servidor de video (MediaMTX)', value: await mediamtxStatus() },
    { label: 'Licencia', value: licText },
    { label: 'Telefonía (Asterisk)', value: asterisk },
    { label: 'Dispositivos por estado', value: byStatus.length ? byStatus.map((s) => `${STATUS_TEXT[s.status] ?? s.status}: ${s.n}`).join(' · ') : 'Sin dispositivos' },
    { label: 'Cámaras por estado', value: camStatus.length ? camStatus.map((s) => `${STATUS_TEXT[s.status] ?? s.status}: ${s.n}`).join(' · ') : 'Sin cámaras' },
  ];
}

const health = {
  title: REPORT_TITLES.health,
  filterKeys: ['from', 'to', 'groupId'],
  note: 'El tiempo en línea incluye los períodos con alarma o falla activas. Sin conexión y desconocido no cuentan como en línea.',
  columns: [
    { key: 'group', label: 'Grupo' },
    { key: 'device', label: 'Dispositivo' },
    { key: 'category', label: 'Categoría' },
    { key: 'online', label: '% en línea' },
    { key: 'offlineTime', label: 'Tiempo sin conexión' },
    { key: 'disconnects', label: 'Desconexiones' },
    { key: 'faults', label: 'Fallas' },
    { key: 'alarms', label: 'Alarmas' },
    { key: 'status', label: 'Estado actual' },
  ],
  async run(f, { limit }) {
    const { fromMs, toMs } = healthRange(f);
    const fromIso = new Date(fromMs).toISOString();
    const toIso = new Date(toMs).toISOString();
    const prior = db.prepare('SELECT status FROM device_health_log WHERE device_id = ? AND ts < ? ORDER BY ts DESC, id DESC LIMIT 1');
    const events = db.prepare('SELECT status, payload, ts FROM device_health_log WHERE device_id = ? AND ts >= ? AND ts <= ? ORDER BY ts, id');
    const where = [];
    const gargs = [];
    addGroup(f, 'x.group_id', where, gargs);
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const devices = db.prepare(`SELECT x.id, x.name, x.category, x.status, x.created_at, g.name AS grp
      FROM devices x LEFT JOIN device_groups g ON g.id = x.group_id ${w}`).all(...gargs).map((d) => ({ ...d, kind: 'device' }));
    // Las cámaras usan camera_status_log (error = sin conexión). Sin historial: se usa su estado actual en todo el período.
    const camPrior = db.prepare('SELECT status FROM camera_status_log WHERE camera_id = ? AND ts < ? ORDER BY ts DESC, id DESC LIMIT 1');
    const camEvents = db.prepare('SELECT status, ts FROM camera_status_log WHERE camera_id = ? AND ts >= ? AND ts <= ? ORDER BY ts, id');
    const camAny = db.prepare('SELECT 1 FROM camera_status_log WHERE camera_id = ? AND ts <= ? LIMIT 1');
    const cameras = db.prepare(`SELECT x.id, x.name, x.status, x.created_at, g.name AS grp
      FROM cameras x LEFT JOIN device_groups g ON g.id = x.group_id ${w}`).all(...gargs).map((c) => ({ ...c, kind: 'camera', category: 'cctv' }));
    let currentOnly = 0;
    const all = [...devices, ...cameras].sort(byGroupName);
    const rows = all.map((d) => {
      const cam = d.kind === 'camera';
      const startMs = Math.max(fromMs, Date.parse(d.created_at) || fromMs);
      const hasHistory = !cam || !!camAny.get(d.id, toIso);
      if (!hasHistory) currentOnly++;
      const norm = (s) => (cam ? CAMERA_STATUS[s] ?? 'unknown' : s);
      let state = !hasHistory ? norm(d.status) : cam ? norm(camPrior.get(d.id, fromIso)?.status ?? 'unknown') : prior.get(d.id, fromIso)?.status ?? 'unknown';
      let cursor = startMs;
      let onlineMs = 0;
      let disconnects = 0;
      let faults = 0;
      let alarms = 0;
      const acc = (until) => {
        if (until > cursor && ONLINE_STATES.has(state)) onlineMs += until - cursor;
        cursor = Math.max(cursor, until);
      };
      for (const ev of hasHistory ? (cam ? camEvents : events).all(d.id, fromIso, toIso) : []) {
        if (ev.payload && /"event"\s*:\s*"ack"/.test(ev.payload)) continue; // reconocimientos: no cambian el estado
        acc(Math.max(Date.parse(ev.ts), startMs));
        const st = norm(ev.status);
        if (st !== state) {
          if (st === 'offline') disconnects++;
          else if (st === 'fault') faults++;
          else if (st === 'alarm') alarms++;
        }
        state = st;
      }
      acc(toMs);
      const span = toMs - startMs;
      return {
        group: d.grp ?? NO_GROUP,
        device: d.name,
        category: CATEGORY_TEXT[d.category] ?? d.category,
        online: span > 0 ? pct((onlineMs / span) * 100) : '',
        offlineTime: span > 0 ? fmtDuration(span - onlineMs) : '',
        disconnects,
        faults,
        alarms,
        status: STATUS_TEXT[norm(d.status)] ?? d.status,
      };
    });
    const extra = currentOnly
      ? ` Para ${currentOnly} ${currentOnly === 1 ? 'cámara sin historial' : 'cámaras sin historial'} de estado en este período se usó su estado actual durante todo el período (el registro de cambios de estado de las cámaras comienza cuando se instala esta función).`
      : '';
    return {
      rows: rows.slice(0, limit), total: rows.length, truncated: rows.length > limit, summary: await systemSummary(),
      note: `${health.note}${extra}`,
    };
  },
  describe(f) {
    const { fromMs, toMs } = healthRange(f);
    return [{ label: 'Período', value: `${fmtChile(fromMs)} a ${fmtChile(toMs)}` }, ...groupItem(f)];
  },
};

// ---------------- alarms ----------------
const alarmsReport = {
  title: REPORT_TITLES.alarms,
  filterKeys: ['from', 'to', 'alarmId', 'state'],
  columns: [
    { key: 'activatedAt', label: 'Activación' },
    { key: 'alarm', label: 'Alarma' },
    { key: 'priority', label: 'Prioridad' },
    { key: 'source', label: 'Origen' },
    { key: 'detail', label: 'Detalle' },
    { key: 'state', label: 'Estado' },
    { key: 'ackBy', label: 'Reconocida por' },
    { key: 'ackAt', label: 'Reconocida el' },
    { key: 'response', label: 'Tiempo de respuesta' },
    { key: 'protocol', label: 'Protocolo' },
  ],
  async run(f, { limit }) {
    const where = [];
    const args = [];
    addRange(f, 'e.activated_at', where, args);
    const alarmId = intFilter(f, 'alarmId', 'Alarma');
    if (alarmId != null) (where.push('e.alarm_id = ?'), args.push(alarmId));
    const state = oneOf(f, 'state', Object.keys(ALARM_STATE), 'Estado');
    if (state) (where.push('e.state = ?'), args.push(state));
    return paged({
      from: 'FROM alarm_events e JOIN alarms a ON a.id = e.alarm_id', where, args, limit, order: 'e.activated_at DESC, e.id DESC',
      select: `e.activated_at AS at, e.activated_by AS by, a.name AS alarm, COALESCE(e.priority, a.priority) AS priority, e.source, e.detail, e.state, e.ack_by AS ackBy, e.ack_at AS ackAt,
        (SELECT i.state FROM incidents i WHERE i.alarm_event_id = e.id ORDER BY i.id DESC LIMIT 1) AS incState,
        (SELECT i.flow FROM incidents i WHERE i.alarm_event_id = e.id ORDER BY i.id DESC LIMIT 1) AS incFlow,
        (SELECT i.close_reason FROM incidents i WHERE i.alarm_event_id = e.id ORDER BY i.id DESC LIMIT 1) AS incReason`,
      map: (r) => ({
        protocol: !r.incState ? '' : r.incState === 'open' ? 'En curso' : r.incReason ? `Cerrado sin completar: ${r.incReason}` : r.incFlow ? 'Completado' : 'Cerrado',
        activatedAt: fmtChile(r.at),
        alarm: r.alarm,
        priority: r.priority,
        source: `${SOURCE_TEXT[r.source] ?? r.source}${r.by && r.by !== r.source ? ` (${r.by})` : ''}`,
        detail: str(r.detail),
        state: ALARM_STATE[r.state] ?? r.state,
        ackBy: str(r.ackBy),
        ackAt: fmtChile(r.ackAt),
        response: r.ackAt ? fmtDuration(Date.parse(r.ackAt) - Date.parse(r.at)) : '',
      }),
    });
  },
  describe(f) {
    const out = periodItem(f);
    if (f.alarmId) out.push({ label: 'Alarma', value: nameOf('alarms', f.alarmId) });
    if (f.state) out.push({ label: 'Estado', value: ALARM_STATE[f.state] ?? f.state });
    return out;
  },
};

// ---------------- response-times ----------------
const GROUP_BY = ['alarm', 'operator'];
const GROUP_BY_TEXT = { alarm: 'Alarma', operator: 'Operador' };
const responseTimes = {
  title: REPORT_TITLES['response-times'],
  filterKeys: ['from', 'to', 'alarmId', 'groupBy'],
  note: 'Respuesta: desde la activación hasta que el incidente sale de «Nuevo». Resolución: desde la activación hasta que se resuelve (o se cierra). El operador es quien respondió primero. Vencidos: incidentes que superaron el tiempo máximo de respuesta o de resolución de su alarma.',
  columns: [
    { key: 'groupBy', label: 'Agrupado por' },
    { key: 'name', label: 'Nombre' },
    { key: 'count', label: 'Incidentes' },
    { key: 'avgResponse', label: 'Respuesta promedio' },
    { key: 'maxResponse', label: 'Respuesta máxima' },
    { key: 'avgResolution', label: 'Resolución promedio' },
    { key: 'maxResolution', label: 'Resolución máxima' },
    { key: 'overdue', label: 'Vencidos' },
  ],
  async run(f, { limit }) {
    const where = [];
    const args = [];
    addRange(f, 'e.activated_at', where, args);
    const alarmId = intFilter(f, 'alarmId', 'Alarma');
    if (alarmId != null) (where.push('e.alarm_id = ?'), args.push(alarmId));
    const groupBy = oneOf(f, 'groupBy', GROUP_BY, 'Agrupación');
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const events = db.prepare(
      `SELECT e.alarm_id AS alarmId, a.name AS alarm, e.activated_at AS at, COALESCE(e.response_at, e.ack_at) AS responseAt, e.ack_by AS responder,
         COALESCE(e.resolved_at, e.closed_at) AS resolvedAt, e.state, COALESCE(e.status, CASE e.state WHEN 'active' THEN 'new' WHEN 'acknowledged' THEN 'in_progress' ELSE 'closed' END) AS status,
         e.response_due_at AS responseDue, e.resolution_due_at AS resolutionDue, e.response_overdue AS ro, e.resolution_overdue AS so
       FROM alarm_events e JOIN alarms a ON a.id = e.alarm_id ${w}`
    ).all(...args);
    const nowIso = new Date().toISOString();
    const groups = { alarm: new Map(), operator: new Map() };
    for (const e of events) {
      const resp = e.responseAt ? Date.parse(e.responseAt) - Date.parse(e.at) : null;
      const reso = e.resolvedAt ? Date.parse(e.resolvedAt) - Date.parse(e.at) : null;
      const late =
        !!e.ro || !!e.so || (e.status === 'new' && e.responseDue && nowIso > e.responseDue) || (!['resolved', 'closed'].includes(e.status) && e.resolutionDue && nowIso > e.resolutionDue);
      for (const [kind, name] of [['alarm', e.alarm], ['operator', e.responder || '(sin atender)']]) {
        const g = groups[kind].get(name) ?? groups[kind].set(name, { count: 0, resp: [], reso: [], late: 0 }).get(name);
        g.count++;
        if (resp != null && resp >= 0) g.resp.push(resp);
        if (reso != null && reso >= 0) g.reso.push(reso);
        if (late) g.late++;
      }
    }
    const avg = (a) => (a.length ? fmtDuration(a.reduce((x, y) => x + y, 0) / a.length) : '');
    const max = (a) => (a.length ? fmtDuration(Math.max(...a)) : '');
    const rows = [];
    for (const kind of GROUP_BY) {
      if (groupBy && groupBy !== kind) continue;
      for (const [name, g] of [...groups[kind]].sort((a, b) => a[0].localeCompare(b[0], 'es'))) {
        rows.push({ groupBy: GROUP_BY_TEXT[kind], name, count: g.count, avgResponse: avg(g.resp), maxResponse: max(g.resp), avgResolution: avg(g.reso), maxResolution: max(g.reso), overdue: g.late });
      }
    }
    return { rows: rows.slice(0, limit), total: rows.length, truncated: rows.length > limit };
  },
  describe(f) {
    const out = periodItem(f);
    if (f.alarmId) out.push({ label: 'Alarma', value: nameOf('alarms', f.alarmId) });
    if (f.groupBy && GROUP_BY_TEXT[f.groupBy]) out.push({ label: 'Agrupación', value: GROUP_BY_TEXT[f.groupBy] });
    return out;
  },
};

// ---------------- audit ----------------
const auditReport = {
  title: REPORT_TITLES.audit,
  filterKeys: ['from', 'to', 'userId', 'action', 'q'],
  columns: [
    { key: 'ts', label: 'Fecha y hora' },
    { key: 'user', label: 'Operador' },
    { key: 'action', label: 'Acción' },
    { key: 'detail', label: 'Detalle' },
  ],
  async run(f, { limit }) {
    const where = [];
    const args = [];
    addRange(f, 'a.ts', where, args);
    const userId = intFilter(f, 'userId', 'Operador');
    if (userId != null) (where.push('a.user_id = ?'), args.push(userId));
    if (f.action) (where.push('a.action = ?'), args.push(String(f.action).slice(0, 80)));
    addAuditText(f.q, where, args);
    return paged({
      from: 'FROM audit_log a LEFT JOIN users u ON u.id = a.user_id', where, args, limit, order: 'a.id DESC',
      select: 'a.ts, a.user_id AS userId, u.username, a.action, a.detail',
      map: (r) => {
        const t = describeRow(r);
        return { ts: fmtChile(r.ts), user: r.username ?? (r.userId ? `#${r.userId}` : 'Sistema'), action: t.actionText, detail: t.detailText };
      },
    });
  },
  describe(f) {
    const out = periodItem(f);
    if (f.userId) out.push({ label: 'Operador', value: nameOf('users', f.userId, 'username') });
    if (f.action) out.push({ label: 'Acción', value: describeRow({ action: String(f.action), detail: null }).actionText });
    if (f.q) out.push({ label: 'Texto', value: String(f.q) });
    return out;
  },
};

// ---------------- calls ----------------
const CALL_DIRECTION = { in: 'Entrante', out: 'Saliente', internal: 'Interna', page: 'Megafonía' };
const CALL_STATUS = { ringing: 'Timbrando', answered: 'Contestada', missed: 'Perdida', failed: 'Fallida', ended: 'Finalizada' };
const callsReport = {
  title: REPORT_TITLES.calls,
  filterKeys: ['from', 'to', 'deviceId', 'userId', 'status', 'direction'],
  columns: [
    { key: 'ts', label: 'Fecha y hora' },
    { key: 'direction', label: 'Dirección' },
    { key: 'origin', label: 'Origen' },
    { key: 'destination', label: 'Destino' },
    { key: 'answeredBy', label: 'Contestó' },
    { key: 'status', label: 'Estado' },
    { key: 'duration', label: 'Duración' },
    { key: 'incident', label: 'Incidente' },
    { key: 'recording', label: 'Grabación' },
  ],
  async run(f, { limit }) {
    const where = [];
    const args = [];
    addRange(f, 'c.started_at', where, args);
    const deviceId = intFilter(f, 'deviceId', 'Dispositivo');
    if (deviceId != null) (where.push('c.device_id = ?'), args.push(deviceId));
    const userId = intFilter(f, 'userId', 'Usuario');
    if (userId != null) (where.push('(c.from_user_id = ? OR c.to_user_id = ? OR c.answered_by = ?)'), args.push(userId, userId, userId));
    const status = oneOf(f, 'status', Object.keys(CALL_STATUS), 'Estado');
    if (status) (where.push('c.status = ?'), args.push(status));
    const direction = oneOf(f, 'direction', Object.keys(CALL_DIRECTION), 'Dirección');
    if (direction) (where.push('c.direction = ?'), args.push(direction));
    return paged({
      from: `FROM calls c LEFT JOIN devices d ON d.id = c.device_id LEFT JOIN users uf ON uf.id = c.from_user_id LEFT JOIN users ut ON ut.id = c.to_user_id LEFT JOIN users ua ON ua.id = c.answered_by`,
      where, args, limit, order: 'c.id DESC',
      select: `c.started_at, c.direction, c.status, c.duration_s, c.alarm_event_id, c.recording, c.answered_at, d.name AS device, uf.username AS fromUser, ut.username AS toUser, ua.username AS answeredBy`,
      map: (r) => {
        const user = (n) => n ?? 'Sistema';
        const inbound = r.direction === 'in';
        return {
          ts: fmtChile(r.started_at),
          direction: CALL_DIRECTION[r.direction] ?? r.direction,
          origin: inbound ? str(r.device) : user(r.fromUser),
          destination: inbound ? 'Operadores' : r.direction === 'internal' ? str(r.toUser) : str(r.device),
          answeredBy: r.answeredBy ?? (r.answered_at && r.direction !== 'in' && r.device ? r.device : ''),
          status: CALL_STATUS[r.status] ?? r.status,
          duration: r.duration_s != null ? fmtDuration(r.duration_s * 1000) : '',
          incident: r.alarm_event_id ? `#${r.alarm_event_id}` : '',
          recording: r.recording ? 'Sí' : 'No',
        };
      },
    });
  },
  describe(f) {
    const out = periodItem(f);
    if (f.deviceId) out.push({ label: 'Dispositivo', value: nameOf('devices', f.deviceId) });
    if (f.userId) out.push({ label: 'Usuario', value: nameOf('users', f.userId, 'username') });
    if (f.status) out.push({ label: 'Estado', value: CALL_STATUS[f.status] ?? f.status });
    if (f.direction) out.push({ label: 'Dirección', value: CALL_DIRECTION[f.direction] ?? f.direction });
    return out;
  },
};

export const REPORTS = {
  access,
  credentials,
  'system-users': systemUsers,
  devices: devicesReport,
  health,
  alarms: alarmsReport,
  'response-times': responseTimes,
  audit: auditReport,
  calls: callsReport,
};

/** Solo los filtros conocidos del informe (texto recortado). */
export function cleanFilters(def, query) {
  const out = {};
  for (const k of def.filterKeys) {
    const v = query?.[k];
    if (v !== undefined && v !== null && String(v) !== '') out[k] = String(v).slice(0, 80);
  }
  return out;
}
