// Simulador de la API de BioStar X (Suprema). Sin dependencias. Uso en proceso: createSim({...}).start()
import https from 'node:https';
import crypto from 'node:crypto';
import path from 'node:path';
import { ensureCert } from './cert.js';
import { loadState, checkPassword, EVENT_TYPES, isAlarmCode } from './store.js';
import { simPageHtml } from './page.js';

class ApiError extends Error {
  constructor(code, message, status = 200) { super(message); this.code = String(code); this.status = status; }
}
const OK = () => ({ code: '0', message: 'Succeed' });
const ids = (v) => String(v ?? '').split(/[\s,+]+/).filter(Boolean);
const idObj = (o) => (o && typeof o === 'object' ? String(o.id ?? o.user_id ?? '') : String(o ?? ''));
const rnd = (n = 16) => crypto.randomBytes(n).toString('base64');

// Operadores de busqueda (el mapeo numerico exacto de BioStar no esta confirmado; tambien se aceptan nombres).
const OPS = { 0: 'EQUAL', 1: 'NOT_EQUAL', 2: 'CONTAINS', 3: 'BETWEEN', 4: 'LESS_THAN', 5: 'GREATER_THAN', 6: 'LESS_EQUAL', 7: 'GREATER_EQUAL', 8: 'IN' };

function getPath(o, p) { return p.split('.').reduce((a, k) => (a == null ? a : a[k]), o); }
function norm(col, v) {
  if (v && typeof v === 'object') v = v.id ?? v.user_id ?? v.code ?? '';
  const s = String(v ?? '');
  if (/^-?\d+(\.\d+)?$/.test(s) && !/datetime/.test(col)) return Number(s);
  if (/datetime|date/.test(col) || /^\d{4}-\d\d-\d\dT/.test(s)) { const t = Date.parse(s); if (!Number.isNaN(t)) return t; }
  return s.toLowerCase();
}
function colValue(row, col) {
  let v = getPath(row, col);
  if (v && typeof v === 'object') v = v.id ?? v.user_id ?? v.code ?? '';
  if (v === undefined) { const base = col.split('.')[0]; const b = row[base]; v = b && typeof b === 'object' ? (b.id ?? b.user_id ?? b.code) : b; }
  return v;
}
export function applyQuery(rows, q = {}) {
  let out = rows;
  for (const c of q.conditions || []) {
    const op = typeof c.operator === 'number' || /^\d+$/.test(String(c.operator)) ? OPS[c.operator] : String(c.operator).toUpperCase();
    const vals = (c.values || []).map((x) => norm(c.column, x));
    out = out.filter((r) => {
      const v = norm(c.column, colValue(r, c.column));
      switch (op) {
        case 'EQUAL': return v === vals[0];
        case 'NOT_EQUAL': return v !== vals[0];
        case 'CONTAINS': return String(v).includes(String(vals[0]));
        case 'BETWEEN': return v >= vals[0] && v <= vals[1];
        case 'LESS_THAN': return v < vals[0];
        case 'GREATER_THAN': return v > vals[0];
        case 'LESS_EQUAL': return v <= vals[0];
        case 'GREATER_EQUAL': return v >= vals[0];
        case 'IN': return vals.includes(v);
        default: return true;
      }
    });
  }
  if (q.search_text) { const t = String(q.search_text).toLowerCase(); out = out.filter((r) => JSON.stringify(r).toLowerCase().includes(t)); }
  for (const o of [...(q.orders || [])].reverse()) {
    out = [...out].sort((a, b) => {
      const x = norm(o.column, colValue(a, o.column)); const y = norm(o.column, colValue(b, o.column));
      return (x < y ? -1 : x > y ? 1 : 0) * (o.descending ? -1 : 1);
    });
  }
  const total = out.length;
  const offset = Number(q.offset) || 0;
  const limit = q.limit == null || q.limit === '' ? 1000 : Number(q.limit);
  return { rows: out.slice(offset, offset + limit), total };
}

export function createSim(opts = {}) {
  const port = opts.port ?? Number(process.env.BSX_SIM_PORT || 8443);
  const host = opts.host ?? process.env.BSX_SIM_HOST ?? '127.0.0.1';
  const dataDir = path.resolve(opts.dataDir ?? process.env.BSX_SIM_DATA_DIR ?? path.join(import.meta.dirname, '..', 'data'));
  const sessionTtl = (opts.sessionTtlSec ?? Number(process.env.BSX_SIM_SESSION_TTL_SEC || 3600)) * 1000;
  const eventIntervalMs = opts.eventIntervalMs ?? Number(process.env.BSX_SIM_EVENT_INTERVAL_MS ?? 8000);
  const log = opts.log ?? (() => {});

  const store = loadState(dataDir);
  const S = store.state;
  const tls = ensureCert(dataDir);
  const sessions = new Map(); // id -> { expires, expired }
  let server = null; let evTimer = null; let tickTimer = null;

  const nid = (k) => String(S.nextId[k]++);
  const evType = (code) => EVENT_TYPES.find((e) => e.code === String(code));
  const findDevice = (id) => S.devices.find((d) => d.id === String(id));
  const findDoor = (id) => S.doors.find((d) => d.id === String(id));

  // ---- eventos y alertas ----
  function emit(code, { device, door, user, card } = {}) {
    const t = evType(code);
    const now = new Date().toISOString();
    const ev = {
      id: nid('event'), datetime: now, server_datetime: now, index: S.nextId.event,
      event_type_id: { code: t.code, name: t.name },
      device_id: device ? { id: device.id, name: device.name } : null,
      door_id: door ? { id: door.id, name: door.name } : null,
      user_id: user ? { user_id: user.user_id, name: user.name } : null,
      card_id: card || null,
    };
    S.events.push(ev);
    if (S.events.length > 5000) S.events.splice(0, S.events.length - 5000);
    if (isAlarmCode(code)) {
      S.alerts.push({ id: nid('alert'), name: t.name, event_type_id: ev.event_type_id, device_id: ev.device_id, door_id: ev.door_id,
        datetime: now, ack: false, ack_user: null, ack_datetime: null });
    }
    store.touch();
    return ev;
  }

  function setOnline(dev, on) {
    const was = dev.status === '1';
    dev.status = on ? '1' : '0';
    if (was !== on) emit(on ? '20992' : '20993', { device: dev });
    store.touch();
  }

  function doorTick(d, now = Date.now()) {
    const r = d.runtime;
    if (r.mode === 'unlocked' && r.unlockUntil && now > r.unlockUntil) {
      r.mode = 'normal'; r.unlockUntil = 0;
      emit('20737', { device: findDevice(d.entry_device_id.id), door: d });
    }
  }
  function doorStatus(d) {
    doorTick(d);
    const dev = findDevice(d.entry_device_id.id);
    const online = !!dev && dev.status === '1';
    const r = d.runtime; const now = Date.now();
    const relay = now < r.openUntil || r.mode === 'unlocked';
    const status = !online ? 'offline' : r.alarm ? 'alarm' : r.mode === 'locked' ? 'locked' : r.mode === 'unlocked' ? 'unlocked' : relay ? 'open' : 'closed';
    return { id: d.id, name: d.name, online, status, mode: r.mode, locked: r.mode === 'locked', unlocked: r.mode === 'unlocked',
      relay_on: relay, opened: !!r.sensor, alarm: r.alarm, alarms: r.alarm ? [r.alarm] : [] };
  }
  function doorCommand(d, cmd, { timeout } = {}) {
    const dev = findDevice(d.entry_device_id.id);
    if (!dev || dev.status !== '1') throw new ApiError('300', 'Device is not connected');
    const r = d.runtime;
    switch (cmd) {
      case 'open': r.openUntil = Date.now() + (d.open_duration || 3) * 1000; emit('20482', { device: dev, door: d }); break;
      case 'lock': r.mode = 'locked'; r.unlockUntil = 0; emit('20737', { device: dev, door: d }); break;
      case 'unlock': r.mode = 'unlocked'; r.unlockUntil = timeout ? Date.now() + Number(timeout) * 1000 : 0; emit('20736', { device: dev, door: d }); break;
      case 'release': r.mode = 'normal'; r.unlockUntil = 0; emit('20738', { device: dev, door: d }); break;
      case 'clear_alarm': r.alarm = null; r.sensor = false; break;
      default: throw new ApiError('1', 'Unknown command');
    }
    store.touch();
  }

  // Eventos de demostracion (tambien disparables desde /sim).
  function trigger(kind, o = {}) {
    const dev = o.device_id ? findDevice(o.device_id) : null;
    const door = o.door_id ? findDoor(o.door_id) : null;
    const pickDoor = () => door || S.doors[Math.floor(Math.random() * S.doors.length)];
    const d = pickDoor();
    const dv = dev || findDevice(d?.entry_device_id.id) || S.devices[0];
    const user = S.users[Math.floor(Math.random() * S.users.length)];
    switch (kind) {
      case 'granted': return emit(['4102', '4097', '4099'][Math.floor(Math.random() * 3)], { device: dv, door: d, user, card: user.cards[0]?.card_id });
      case 'denied': return emit(Math.random() < 0.5 ? '4352' : '4358', { device: dv, door: d, user: Math.random() < 0.5 ? user : null });
      case 'forced': d.runtime.alarm = 'forced'; d.runtime.sensor = true; return emit('20480', { device: dv, door: d });
      case 'held': d.runtime.alarm = 'held'; d.runtime.sensor = true; return emit('20481', { device: dv, door: d });
      case 'tamper': return emit('20224', { device: dv });
      case 'disconnected': setOnline(dv, false); return S.events.at(-1);
      case 'reconnected': setOnline(dv, true); return S.events.at(-1);
      default: throw new ApiError('1', 'Tipo de evento desconocido: ' + kind);
    }
  }
  function randomEvent() {
    const r = Math.random();
    if (r < 0.55) return trigger('granted');
    if (r < 0.75) return trigger('denied');
    if (r < 0.82) return trigger('forced');
    if (r < 0.88) return trigger('held');
    const dv = S.devices[Math.floor(Math.random() * S.devices.length)];
    return trigger(dv.status === '1' ? 'disconnected' : 'reconnected', { device_id: dv.id });
  }

  // ---- rutas ----
  const routes = [];
  const route = (method, pattern, fn) => {
    const re = new RegExp('^' + pattern.replace(/:id/g, '(\\d+)').replace(/:[a-z_]+/g, '([^/]+)') + '/?$');
    routes.push({ method, re, fn });
  };
  const coll = (key, rows, q) => { const r = applyQuery(rows, q); return { [key]: { total: String(r.total), rows: r.rows } }; };
  const qOf = (req) => ({ ...(req.body?.Query || {}), ...(req.body && !req.body.Query ? { limit: req.body.limit, offset: req.body.offset, search_text: req.body.search_text } : {}),
    ...(req.query.limit ? { limit: req.query.limit } : {}), ...(req.query.offset ? { offset: req.query.offset } : {}),
    ...(req.query.search_text ? { search_text: req.query.search_text } : {}) });
  const strip = (r) => { const { runtime, ...rest } = r; return rest; };

  // CRUD generico. opts: bases[], store, one, many, idField, defaults, prep(item), searchPaths[]
  function crud({ bases, store: key, one, many, idField = 'id', idKind = 'group', prep = (x) => x, view = strip, onDelete }) {
    const list = () => S[key];
    for (const base of bases) {
      route('GET', base, (req) => coll(many, list().map(view), qOf(req)));
      route('POST', base + '/search', (req) => coll(many, list().map(view), qOf(req)));
      route('GET', base + '/:id', (req) => {
        const it = list().find((x) => String(x[idField]) === req.params[0]);
        if (!it) throw new ApiError('404', `${one} not found`, 404);
        return { [one]: view(it) };
      });
      route('POST', base, (req) => {
        const src = req.body?.[one];
        if (!src || typeof src !== 'object') throw new ApiError('1', `Falta ${one} en el cuerpo`);
        const item = prep({ ...src });
        if (!item[idField]) item[idField] = nid(idKind);
        if (list().some((x) => String(x[idField]) === String(item[idField]))) throw new ApiError('3', 'Duplicate id');
        list().push(item); store.touch();
        return { [many]: { rows: [{ [idField]: String(item[idField]) }] } };
      });
      route('PUT', base + '/:id', (req) => {
        const it = list().find((x) => String(x[idField]) === req.params[0]);
        if (!it) throw new ApiError('404', `${one} not found`, 404);
        const { runtime, [idField]: _ignored, ...patch } = req.body?.[one] || {};
        Object.assign(it, patch); store.touch();
        return {};
      });
      route('DELETE', base, (req) => {
        const del = ids(req.query.id ?? req.query.ids);
        if (!del.length) throw new ApiError('1', 'Falta id');
        for (const id of del) { const i = list().findIndex((x) => String(x[idField]) === id); if (i >= 0) { const [gone] = list().splice(i, 1); onDelete?.(gone); } }
        store.touch(); return {};
      });
      route('DELETE', base + '/:id', (req) => {
        const i = list().findIndex((x) => String(x[idField]) === req.params[0]);
        if (i >= 0) { const [gone] = list().splice(i, 1); onDelete?.(gone); store.touch(); }
        return {};
      });
    }
  }

  // sesion
  route('POST', '/api/login', (req) => {
    const u = req.body?.User || {};
    if (u.login_id !== S.admin.login_id || !checkPassword(S.admin, u.password)) throw new ApiError('3', 'Invalid user ID or password', 401);
    const id = crypto.randomBytes(16).toString('hex');
    sessions.set(id, { expires: Date.now() + sessionTtl, expired: false });
    return { __header: { 'bs-session-id': id }, User: { user_id: '1', login_id: S.admin.login_id, name: 'Administrator' } };
  });
  route('POST', '/api/logout', (req) => { sessions.delete(req.sid); return {}; });
  route('GET', '/js/info.json', () => ({ __raw: true, name: 'BioStar X (simulador)', version: '1.0.0-sim', api_version: '1', build: 'sim' }));

  // dispositivos
  const devView = (d) => ({ ...d, connected: d.status === '1' });
  const publicAvail = (d) => ({ ...d, is_registered: false });
  route('GET', '/api/devices', (req) => coll('DeviceCollection', S.devices.map(devView), qOf(req)));
  route('POST', '/api/v2/devices/search', (req) => coll('DeviceCollection', S.devices.map(devView), qOf(req)));
  route('GET', '/api/device_types', () => coll('DeviceTypeCollection', S.deviceTypes.map(({ capability, ...t }) => t), {}));
  route('POST', '/api/devices/udp_search', () => coll('DeviceCollection', S.discoverable.map(publicAvail), {}));
  const ipOf = (b) => { let ip = null; (function walk(o) { if (!o || typeof o !== 'object') return; for (const [k, v] of Object.entries(o)) { if (k === 'ip' && typeof v === 'string') ip = v; else walk(v); } })(b); return ip; };
  route('POST', '/api/devices/tcp_search', (req) => {
    const ip = ipOf(req.body); const found = S.discoverable.filter((d) => d.lan.ip === ip);
    if (!found.length) throw new ApiError('404', 'No device found at ' + ip, 404);
    return coll('DeviceCollection', found.map(publicAvail), {});
  });
  route('POST', '/api/devices/udp_get', (req) => {
    const id = idObj(req.body?.Device) || ids(req.query.id)[0]; const d = S.discoverable.find((x) => x.id === id) || findDevice(id);
    if (!d) throw new ApiError('404', 'Device not found', 404);
    return { Device: { id: d.id, lan: d.lan } };
  });
  route('POST', '/api/devices/udp_put', (req) => {
    const b = req.body?.Device || {}; const d = S.discoverable.find((x) => x.id === idObj(b));
    if (!d) throw new ApiError('404', 'Device not found', 404);
    if (b.lan) Object.assign(d.lan, b.lan); store.touch(); return {};
  });
  route('GET', '/api/devices/:id', (req) => {
    const d = findDevice(req.params[0]); if (!d) throw new ApiError('404', 'Device not found', 404); return { Device: devView(d) };
  });
  route('POST', '/api/devices', (req) => {
    const src = req.body?.Device; if (!src) throw new ApiError('1', 'Falta Device');
    const i = S.discoverable.findIndex((d) => d.id === String(src.id) || (src.lan?.ip && d.lan.ip === src.lan.ip));
    if (i < 0) throw new ApiError('404', 'Device not found on the network (use udp_search/tcp_search first)', 404);
    if (findDevice(S.discoverable[i].id)) throw new ApiError('3', 'Duplicate id');
    const [found] = S.discoverable.splice(i, 1);
    const dev = { ...found, ...src, id: found.id, lan: { ...found.lan, ...(src.lan || {}) }, device_type_id: found.device_type_id,
      device_group_id: src.device_group_id || { id: '1', name: 'All Devices' }, status: '1', last_sync: null, slaves: [], alarm: false,
      authentication_mode: src.authentication_mode || 'card_or_fingerprint' };
    S.devices.push(dev); emit('20992', { device: dev }); store.touch();
    return { DeviceCollection: { rows: [{ id: dev.id }] } };
  });
  route('PUT', '/api/devices/:id', (req) => {
    const d = findDevice(req.params[0]); if (!d) throw new ApiError('404', 'Device not found', 404);
    const { id, status, runtime, ...patch } = req.body?.Device || {}; Object.assign(d, patch); store.touch(); return {};
  });
  const removeDevice = (id) => {
    const i = S.devices.findIndex((d) => d.id === id); if (i < 0) return;
    const [gone] = S.devices.splice(i, 1);
    const { status, slaves, last_sync, alarm, device_group_id, ...avail } = gone; S.discoverable.push(avail);
    S.doors = S.doors.filter((d) => d.entry_device_id.id !== id);
  };
  route('DELETE', '/api/devices', (req) => { const l = ids(req.query.id ?? req.query.ids); if (!l.length) throw new ApiError('1', 'Falta id'); l.forEach(removeDevice); store.touch(); return {}; });
  route('DELETE', '/api/devices/:id', (req) => { removeDevice(req.params[0]); store.touch(); return {}; });

  const devIds = (req) => {
    const l = new Set([...ids(req.query.id), ...ids(req.query.ids)]);
    for (const r of req.body?.DeviceCollection?.rows || []) l.add(idObj(r));
    if (req.body?.Device?.id) l.add(String(req.body.Device.id));
    for (const x of req.body?.ids || []) l.add(String(x));
    return [...l].filter(Boolean);
  };
  const needDev = (id) => { const d = findDevice(id); if (!d) throw new ApiError('404', 'Device not found', 404); return d; };
  const needOnline = (id) => { const d = needDev(id); if (d.status !== '1') throw new ApiError('300', 'Device is not connected'); return d; };
  const devAction = (name, fn) => {
    route('POST', `/api/devices/${name}`, (req) => { for (const id of devIds(req)) fn(needDev(id), req); store.touch(); return {}; });
    route('POST', `/api/devices/:id/${name}`, (req) => { fn(needDev(req.params[0]), req); store.touch(); return {}; });
  };
  devAction('connect', (d) => setOnline(d, true));
  devAction('disconnect', (d) => setOnline(d, false));
  devAction('sync', (d) => { if (d.status !== '1') throw new ApiError('300', 'Device is not connected'); d.last_sync = new Date().toISOString(); });
  devAction('unlock', (d) => { needOnline(d.id); });
  devAction('clear_alarm', (d) => { needOnline(d.id); d.alarm = false; });
  route('GET', '/api/devices/:id/capability', (req) => {
    const d = needDev(req.params[0]); const t = S.deviceTypes.find((x) => x.id === d.device_type_id.id);
    return { DeviceCapability: { device_id: d.id, ...t.capability } };
  });
  const discover = (req) => {
    const d = needOnline(req.params[0]); const t = S.deviceTypes.find((x) => x.id === d.device_type_id.id);
    const found = t.code === 'OM120' || d.device_type_id.id === '3' ? [] : [{ id: `${d.id}0${d.slaves.length + 1}`, name: 'OM-120', device_type_id: { id: '4', name: 'OM-120' }, rs485: { channel: 0, address: d.slaves.length + 1 } }];
    for (const s of found) if (!d.slaves.some((x) => x.id === s.id)) d.slaves.push(s);
    store.touch(); return coll('DeviceCollection', found, {});
  };
  route('GET', '/api/devices/:id/discover', discover);
  route('POST', '/api/devices/:id/discover', discover);
  const fake = (b = 48) => crypto.randomBytes(b).toString('base64');
  route('POST', '/api/devices/:id/scan_fingerprint', (req) => { needOnline(req.params[0]); return { Fingerprint: { template0: fake(), template1: fake(), quality: 80, is_fake: true } }; });
  route('POST', '/api/devices/:id/scan_face', (req) => { needOnline(req.params[0]); return { Face: { raw_image: fake(64), template_ex_normalized_image: fake(32), quality: 85, is_fake: true } }; });
  route('POST', '/api/devices/:id/scan_card', (req) => {
    needOnline(req.params[0]); const c = S.cards.find((x) => !x.user_id) || S.cards[0];
    return { Card: { card_id: c.card_id, card_type: c.card_type, display_card_id: c.display_card_id } };
  });
  route('POST', '/api/devices/:id/write_card', (req) => { needOnline(req.params[0]); return { Card: { card_id: req.body?.Card?.card_id || `CARD${nid('card')}`, written: true } }; });
  route('POST', '/api/devices/:id/erase_card', (req) => { needOnline(req.params[0]); return { Card: { erased: true } }; });
  crud({ bases: ['/api/device_groups', '/api/v2/device_groups'], store: 'deviceGroups', one: 'DeviceGroup', many: 'DeviceGroupCollection' });
  route('GET', '/api/firmwares', () => coll('FirmwareCollection', S.firmwares, {}));
  route('POST', '/api/firmwares/update', (req) => {
    const b = req.body || {}; const fw = S.firmwares.find((f) => f.id === String(b.firmware_id ?? b.Firmware?.id ?? ''));
    if (!fw) throw new ApiError('404', 'Firmware not found', 404);
    const targets = devIds(req); if (!targets.length) throw new ApiError('1', 'Falta device');
    for (const id of targets) { const d = needOnline(id); d.firmware_version = fw.version; }
    store.touch(); return {};
  });

  // puertas
  const doorView = (d) => ({ ...strip(d), status: doorStatus(d).status });
  crud({ bases: ['/api/doors'], store: 'doors', one: 'Door', many: 'DoorCollection', idKind: 'door', view: doorView,
    prep: (d) => ({ open_duration: 3, held_open_duration: 10, relay_output_index: 0, door_group_id: { id: '1', name: 'All Doors' }, ...d,
      runtime: { mode: 'normal', unlockUntil: 0, openUntil: 0, alarm: null, sensor: false } }) });
  const doorIds = (req) => {
    const l = new Set([...ids(req.query.id), ...ids(req.query.ids)]);
    for (const r of req.body?.DoorCollection?.rows || []) l.add(idObj(r));
    if (req.body?.Door?.id) l.add(String(req.body.Door.id));
    for (const x of req.body?.ids || []) l.add(String(x));
    return [...l].filter(Boolean);
  };
  for (const cmd of ['open', 'lock', 'unlock', 'release', 'clear_alarm']) {
    const run = (req, targets) => {
      if (!targets.length) throw new ApiError('1', 'Falta id de puerta');
      const timeout = req.body?.Door?.timeout ?? req.body?.timeout ?? req.query.timeout;
      const doors = targets.map((id) => { const d = findDoor(id); if (!d) throw new ApiError('404', 'Door not found', 404); return d; });
      for (const d of doors) doorCommand(d, cmd, { timeout });
      return {};
    };
    route('POST', `/api/doors/${cmd}`, (req) => run(req, doorIds(req)));
    route('POST', `/api/doors/:id/${cmd}`, (req) => run(req, [req.params[0]]));
  }
  const statusAll = (req) => { const f = doorIds(req); return coll('DoorStatusCollection', S.doors.filter((d) => !f.length || f.includes(d.id)).map(doorStatus), {}); };
  route('GET', '/api/doors/status', statusAll);
  route('GET', '/api/doors/status_ex', statusAll);
  route('POST', '/api/doors/status_ex', statusAll);
  route('GET', '/api/doors/:id/status', (req) => { const d = findDoor(req.params[0]); if (!d) throw new ApiError('404', 'Door not found', 404); return { DoorStatus: doorStatus(d) }; });
  crud({ bases: ['/api/door_groups'], store: 'doorGroups', one: 'DoorGroup', many: 'DoorGroupCollection' });

  // usuarios y credenciales
  route('GET', '/api/users/next_user_id', () => ({ User: { user_id: String(Math.max(1000, ...S.users.map((u) => Number(u.user_id) || 0)) + 1) } }));
  route('POST', '/api/v2/users/advance_search', (req) => coll('UserCollection', S.users.map(({ photo, ...u }) => u), qOf(req)));
  const userExport = (req, id) => {
    const targets = [...new Set([...devIds(req), ...(req.body?.device_ids || []).map(String)])];
    const u = S.users.find((x) => x.user_id === id); if (!u) throw new ApiError('404', 'User not found', 404);
    for (const t of targets) { needOnline(t); if (!u.exported_to.includes(t)) u.exported_to.push(t); }
    store.touch(); return {};
  };
  route('POST', '/api/users/:id/export', (req) => userExport(req, req.params[0]));
  route('POST', '/api/users/export', (req) => { for (const id of ids(req.query.user_id).concat((req.body?.user_ids || []).map(String))) userExport(req, id); return {}; });
  route('GET', '/api/users/:id/photo', (req) => { const u = S.users.find((x) => x.user_id === req.params[0]); if (!u) throw new ApiError('404', 'User not found', 404); return { User: { user_id: u.user_id, photo: u.photo || '' } }; });
  route('PUT', '/api/users/:id/photo', (req) => { const u = S.users.find((x) => x.user_id === req.params[0]); if (!u) throw new ApiError('404', 'User not found', 404); u.photo = String(req.body?.User?.photo ?? req.body?.photo ?? ''); store.touch(); return {}; });
  crud({ bases: ['/api/users'], store: 'users', one: 'User', many: 'UserCollection', idField: 'user_id', idKind: 'user',
    prep: (u) => ({ status: 'AC', cards: [], access_groups: [], fingerprint_templates: [], face_templates: [], exported_to: [], photo: '', user_group_id: { id: '1', name: 'All Users' }, ...u }),
    view: ({ photo, ...u }) => u });
  crud({ bases: ['/api/user_groups', '/api/v2/user_groups'], store: 'userGroups', one: 'UserGroup', many: 'UserGroupCollection' });
  route('GET', '/api/cards/assigned', (req) => coll('CardCollection', S.cards.filter((c) => c.user_id), qOf(req)));
  route('GET', '/api/cards/unassigned', (req) => coll('CardCollection', S.cards.filter((c) => !c.user_id), qOf(req)));
  route('GET', '/api/cards/types', () => coll('CardTypeCollection', S.cardTypes, {}));
  route('GET', '/api/card_types', () => coll('CardTypeCollection', S.cardTypes, {}));
  route('GET', '/api/cards/blacklist', (req) => coll('BlacklistCollection', S.blacklist, qOf(req)));
  route('POST', '/api/cards/blacklist', (req) => {
    const c = req.body?.Blacklist || req.body?.Card; if (!c?.card_id) throw new ApiError('1', 'Falta card_id');
    if (!S.blacklist.some((x) => x.card_id === c.card_id)) S.blacklist.push({ id: nid('card'), card_id: c.card_id, issue_count: c.issue_count ?? 1 });
    store.touch(); return {};
  });
  route('DELETE', '/api/cards/blacklist', (req) => { const l = ids(req.query.id ?? req.query.card_id); S.blacklist = S.blacklist.filter((x) => !l.includes(x.id) && !l.includes(x.card_id)); store.touch(); return {}; });
  route('GET', '/api/cards/wiegand_formats', () => coll('WiegandFormatCollection', S.wiegandFormats, {}));
  route('GET', '/api/wiegand_formats', () => coll('WiegandFormatCollection', S.wiegandFormats, {}));
  crud({ bases: ['/api/cards'], store: 'cards', one: 'Card', many: 'CardCollection', idKind: 'card', prep: (c) => ({ user_id: null, is_blocked: false, card_type: { id: '1', name: 'CSN' }, ...c }) });

  // accesos
  crud({ bases: ['/api/access_groups', '/api/v2/access_groups'], store: 'accessGroups', one: 'AccessGroup', many: 'AccessGroupCollection' });
  crud({ bases: ['/api/access_levels', '/api/v2/access_levels'], store: 'accessLevels', one: 'AccessLevel', many: 'AccessLevelCollection' });
  crud({ bases: ['/api/schedules'], store: 'schedules', one: 'Schedule', many: 'ScheduleCollection' });
  crud({ bases: ['/api/holiday_groups'], store: 'holidayGroups', one: 'HolidayGroup', many: 'HolidayGroupCollection' });
  crud({ bases: ['/api/zones'], store: 'zones', one: 'Zone', many: 'ZoneCollection', prep: (z) => ({ status: 'enabled', door_ids: [], ...z }) });

  // ascensores
  const elev = (id) => { const e = S.elevators.find((x) => x.id === id); if (!e) throw new ApiError('404', 'Elevator not found', 404); return e; };
  const elevStatus = (e) => ({ id: e.id, name: e.name, mode: e.runtime.mode, alarm: e.runtime.alarm });
  for (const [cmd, mode] of [['open', 'normal'], ['lock', 'locked'], ['unlock', 'unlocked'], ['release', 'normal']]) {
    route('POST', `/api/elevators/:id/${cmd}`, (req) => { const e = elev(req.params[0]); e.runtime.mode = mode; store.touch(); return {}; });
  }
  route('GET', '/api/elevators/status', () => coll('ElevatorStatusCollection', S.elevators.map(elevStatus), {}));
  route('GET', '/api/elevators/:id/status', (req) => ({ ElevatorStatus: elevStatus(elev(req.params[0])) }));
  crud({ bases: ['/api/elevators'], store: 'elevators', one: 'Elevator', many: 'ElevatorCollection', prep: (e) => ({ floors: 8, ...e, runtime: { mode: 'normal', alarm: null } }) });

  // alertas, tipos de evento, eventos
  route('GET', '/api/alerts', (req) => coll('AlertCollection', S.alerts, qOf(req)));
  route('POST', '/api/alerts/search', (req) => coll('AlertCollection', S.alerts, qOf(req)));
  route('POST', '/api/v2/alerts/search', (req) => coll('AlertCollection', S.alerts, qOf(req)));
  const ack = (list) => { for (const id of list) { const a = S.alerts.find((x) => x.id === id); if (a) { a.ack = true; a.ack_user = 'admin'; a.ack_datetime = new Date().toISOString(); } } store.touch(); return {}; };
  route('POST', '/api/alerts/:id/ack', (req) => ack([req.params[0]]));
  route('POST', '/api/alerts/ack', (req) => ack(ids(req.query.id).concat((req.body?.AlertCollection?.rows || []).map(idObj))));
  route('GET', '/api/event_types', () => coll('EventTypeCollection', EVENT_TYPES, {}));
  route('POST', '/api/events/search', (req) => {
    const q = req.body?.Query || {};
    const r = applyQuery(S.events, { limit: 100, ...q, orders: q.orders?.length ? q.orders : [{ column: 'datetime', descending: true }] });
    return { EventCollection: { total: String(r.total), rows: r.rows } };
  });

  // ---- interfaz /sim y control ----
  const simApi = (req) => {
    const { method, pathname } = req;
    if (method === 'GET' && pathname === '/sim/api/state') {
      return { devices: S.devices.map((d) => ({ id: d.id, name: d.name, ip: d.lan.ip, online: d.status === '1' })),
        doors: S.doors.map(doorStatus), discoverable: S.discoverable.length, events: S.events.slice(-15).reverse(), eventCount: S.events.length };
    }
    let m;
    if (method === 'POST' && (m = pathname.match(/^\/sim\/api\/device\/(\d+)\/online$/))) { setOnline(needDev(m[1]), !!req.body?.online); return { ok: true }; }
    if (method === 'POST' && pathname === '/sim/api/event') { const e = trigger(String(req.body?.type || ''), req.body || {}); return { ok: true, event: e }; }
    if (method === 'POST' && pathname === '/sim/api/expire-sessions') { for (const s of sessions.values()) { s.expires = 0; s.expired = true; } return { ok: true }; }
    if (method === 'POST' && pathname === '/sim/api/stop') { setTimeout(() => api.stop().then(() => process.exit(0)), 100); return { ok: true }; }
    throw new ApiError('404', 'not found', 404);
  };

  // ---- HTTP ----
  async function readBody(req) {
    const chunks = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > 12e6) throw new ApiError('1', 'Cuerpo demasiado grande', 413); chunks.push(c); }
    if (!n) return {};
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new ApiError('1', 'JSON invalido', 400); }
  }
  function send(res, status, obj, headers = {}) {
    const b = Buffer.from(JSON.stringify(obj));
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': b.length, ...headers });
    res.end(b);
  }
  async function handle(req, res) {
    const url = new URL(req.url, 'https://sim');
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const query = Object.fromEntries(url.searchParams);
    try {
      if (pathname === '/sim' && req.method === 'GET') {
        const b = Buffer.from(simPageHtml()); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': b.length }); return res.end(b);
      }
      if (pathname.startsWith('/sim/api/')) {
        const r = simApi({ method: req.method, pathname, body: req.method === 'POST' ? await readBody(req) : {} });
        return send(res, 200, r);
      }
      const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : {};
      const pub = pathname === '/api/login' || pathname === '/js/info.json';
      const sid = req.headers['bs-session-id'];
      if (!pub) {
        if (!sid) throw new ApiError('10', 'Login required', 401);
        const s = sessions.get(sid);
        if (!s || s.expired || s.expires < Date.now()) { sessions.delete(sid); throw new ApiError('11', 'Session expired', 401); }
        s.expires = Date.now() + sessionTtl;
      }
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = r.re.exec(pathname); if (!m) continue;
        const out = r.fn({ params: m.slice(1), query, body, sid, pathname });
        const { __header, __raw, ...rest } = out || {};
        if (__raw) return send(res, 200, rest);
        return send(res, 200, { ...rest, Response: OK() }, __header);
      }
      throw new ApiError('404', 'Not found: ' + req.method + ' ' + pathname, 404);
    } catch (e) {
      if (e instanceof ApiError) return send(res, e.status, { Response: { code: e.code, message: e.message } });
      log('error interno', e);
      return send(res, 500, { Response: { code: '500', message: 'Internal error' } });
    }
  }

  const api = {
    S, dataDir, fingerprint256: tls.fingerprint256, newPassword: store.newPassword,
    emit, trigger, setOnline, doorStatus, expireSessions() { for (const s of sessions.values()) { s.expires = 0; s.expired = true; } },
    get port() { return server?.address()?.port ?? port; },
    start() {
      return new Promise((resolve, reject) => {
        server = https.createServer({ key: tls.key, cert: tls.cert }, handle);
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          if (eventIntervalMs > 0) evTimer = setInterval(() => { try { randomEvent(); } catch (e) { log('evento', e); } }, eventIntervalMs);
          tickTimer = setInterval(() => S.doors.forEach((d) => doorTick(d)), 1000);
          resolve(api);
        });
      });
    },
    stop() {
      clearInterval(evTimer); clearInterval(tickTimer); store.flush();
      return new Promise((resolve) => { if (!server) return resolve(); server.close(() => resolve()); server.closeAllConnections(); });
    },
  };
  return api;
}
