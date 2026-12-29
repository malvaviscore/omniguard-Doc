// Cliente de la API de BioStar X (Suprema). Solo HTTPS, con huella de certificado fijada.
// Nunca escribe la contrasena ni el bs-session-id en logs ni en mensajes de error.
import https from 'node:https';
import { createAgent, normalizeBaseUrl, probeCertificate } from './tls.js';

export const SESSION_CODES = new Set(['10', '11']); // 10 = falta login, 11 = sesion vencida

export class BiostarError extends Error {
  /** kind: 'auth' | 'api' | 'network' | 'timeout' | 'tls' | 'protocol' */
  constructor(message, { kind = 'api', code = null, status = null } = {}) {
    super(message);
    this.name = 'BiostarError';
    this.kind = kind; this.code = code == null ? null : String(code); this.status = status;
  }
}

const unwrapRows = (b) => {
  const key = Object.keys(b || {}).find((k) => k.endsWith('Collection'));
  const c = (key && b[key]) || {};
  const rows = c.rows || [];
  return { rows, total: Number(c.total ?? rows.length) };
};
const unwrapOne = (b, key) => {
  if (key && b?.[key] !== undefined) return b[key];
  const k = Object.keys(b || {}).find((x) => x !== 'Response');
  return k ? b[k] : null;
};
const createdId = (b) => unwrapRows(b).rows[0]?.id ?? unwrapRows(b).rows[0]?.user_id ?? null;
const idList = (v) => (Array.isArray(v) ? v : [v]).map(String).join('+');

class Semaphore {
  constructor(n) { this.n = n; this.q = []; }
  async run(fn) {
    if (this.n <= 0) await new Promise((r) => this.q.push(r)); else this.n--;
    try { return await fn(); } finally { const next = this.q.shift(); if (next) next(); else this.n++; }
  }
}

export class BiostarXClient {
  /**
   * @param {object} o { baseUrl, username, password, pinnedFingerprint?, timeoutMs?, concurrency? }
   * Sin pinnedFingerprint se usa la verificacion normal de certificados de Node.
   */
  constructor({ baseUrl, username, password, pinnedFingerprint = null, timeoutMs = 10000, concurrency = 4 }) {
    const n = normalizeBaseUrl(baseUrl);
    this.origin = n.origin; this.host = n.host; this.port = n.port;
    this.timeoutMs = timeoutMs;
    this.agent = createAgent({ pinnedFingerprint, maxSockets: concurrency });
    this.sem = new Semaphore(concurrency);
    // Los secretos viven en propiedades no enumerables: no salen en JSON.stringify ni console.log del objeto.
    Object.defineProperty(this, '_secret', { value: { username, password, sid: null }, enumerable: false });
    this._loginP = null;
    this._bind();
  }

  _redact(s) {
    let out = String(s ?? '');
    for (const v of [this._secret.password, this._secret.sid]) if (v && String(v).length >= 3) out = out.split(String(v)).join('***');
    return out;
  }

  _raw(method, path, { query, body, headers = {} } = {}) {
    return this.sem.run(() => new Promise((resolve, reject) => {
      const qs = query ? '?' + Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${encodeURIComponent(k)}=${k === 'id' || k === 'ids' ? String(v).split('+').map(encodeURIComponent).join('+') : encodeURIComponent(v)}`).join('&') : '';
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
      const req = https.request({
        agent: this.agent, host: this.host, port: this.port, method, path: path + qs,
        servername: undefined,
        headers: { Accept: 'application/json', ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}), ...headers },
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          clearTimeout(timer);
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          if (text) { try { json = JSON.parse(text); } catch { /* no JSON */ } }
          resolve({ status: res.statusCode, headers: res.headers, json, text });
        });
        res.on('error', onErr);
      });
      const onErr = (e) => {
        clearTimeout(timer);
        if (e?.code === 'CERT_PINNING_MISMATCH') return reject(new BiostarError(e.message, { kind: 'tls', code: e.code }));
        reject(new BiostarError(`No se pudo conectar con BioStar X (${e?.code || e?.message || 'error de red'})`, { kind: 'network', code: e?.code }));
      };
      const timer = setTimeout(() => {
        req.destroy();
        reject(new BiostarError('BioStar X no respondio a tiempo', { kind: 'timeout', code: 'ETIMEDOUT' }));
      }, this.timeoutMs);
      req.on('error', onErr);
      if (payload) req.write(payload);
      req.end();
    }));
  }

  _check(res, { allowSession = false } = {}) {
    const r = res.json?.Response;
    if (!res.json || !r) {
      throw new BiostarError(`Respuesta inesperada de BioStar X (HTTP ${res.status})`, { kind: 'protocol', status: res.status });
    }
    if (String(r.code) !== '0') {
      const sess = SESSION_CODES.has(String(r.code));
      throw new BiostarError(this._redact(`BioStar X: ${r.message || 'error'} (codigo ${r.code})`),
        { kind: sess || String(r.code) === '3' ? 'auth' : 'api', code: r.code, status: res.status });
    }
    return res.json;
  }

  /** Inicia sesion (comparte una sola llamada si varias esperan a la vez). */
  login() {
    if (this._loginP) return this._loginP;
    const { username, password } = this._secret;
    this._loginP = (async () => {
      const res = await this._raw('POST', '/api/login', { body: { User: { login_id: username, password } } });
      const json = this._check(res);
      const sid = res.headers['bs-session-id'];
      if (!sid) throw new BiostarError('BioStar X no devolvio una sesion', { kind: 'protocol', status: res.status });
      this._secret.sid = sid;
      return json;
    })().finally(() => { this._loginP = null; });
    return this._loginP;
  }

  async logout() {
    if (!this._secret.sid) return;
    try { await this._raw('POST', '/api/logout', { headers: { 'bs-session-id': this._secret.sid } }); } catch { /* ignora */ }
    this._secret.sid = null;
    this.agent.destroy();
  }

  get hasSession() { return !!this._secret.sid; }

  /** Pedido autenticado: re-login transparente (una vez) ante codigos 10/11. Devuelve el cuerpo JSON. */
  async request(method, path, { query, body } = {}) {
    for (let attempt = 0; ; attempt++) {
      if (!this._secret.sid) await this.login();
      const res = await this._raw(method, path, { query, body, headers: { 'bs-session-id': this._secret.sid } });
      const code = String(res.json?.Response?.code ?? '');
      if (SESSION_CODES.has(code) && attempt === 0) { this._secret.sid = null; continue; }
      return this._check(res);
    }
  }

  get(path, query) { return this.request('GET', path, { query }); }
  post(path, body, query) { return this.request('POST', path, { body: body ?? {}, query }); }
  put(path, body) { return this.request('PUT', path, { body: body ?? {} }); }
  del(path, query) { return this.request('DELETE', path, { query }); }

  /** Version del servidor (no requiere sesion). */
  async info() {
    const res = await this._raw('GET', '/js/info.json');
    if (!res.json || res.status >= 400) throw new BiostarError(`BioStar X: no se pudo leer /js/info.json (HTTP ${res.status})`, { kind: 'protocol', status: res.status });
    return res.json;
  }

  static probeCertificate(url, opts) { return probeCertificate(url, opts); }

  _bind() {
    const c = this;
    const list = (path) => async (q) => unwrapRows(await c.get(path, q));
    const search = (path) => async (q) => unwrapRows(await c.post(path, q ?? {}));
    const crud = (base, one, many) => ({
      get: async (id) => unwrapOne(await c.get(`${base}/${id}`), one),
      create: async (item) => createdId(await c.post(base, { [one]: item })),
      update: (id, item) => c.put(`${base}/${id}`, { [one]: item }).then(() => true),
      remove: (idsArg) => c.del(base, { id: idList(idsArg) }).then(() => true),
      _many: many,
    });
    const cmd = (base) => (name) => (idArg, extra) => c.post(`${base}/${idArg}/${name}`, extra).then(() => true);

    const dev = cmd('/api/devices');
    this.devices = {
      list: list('/api/devices'),
      search: search('/api/v2/devices/search'),
      get: async (id) => unwrapOne(await c.get(`/api/devices/${id}`), 'Device'),
      create: async (device) => createdId(await c.post('/api/devices', { Device: device })),
      update: (id, device) => c.put(`/api/devices/${id}`, { Device: device }).then(() => true),
      remove: (idsArg) => c.del('/api/devices', { id: idList(idsArg) }).then(() => true),
      connect: dev('connect'), disconnect: dev('disconnect'), sync: dev('sync'), unlock: dev('unlock'), clearAlarm: dev('clear_alarm'),
      udpSearch: async () => unwrapRows(await c.post('/api/devices/udp_search', {})),
      tcpSearch: async (ip) => unwrapRows(await c.post('/api/devices/tcp_search', { Device: { lan: { ip } } })),
      udpGet: async (id) => unwrapOne(await c.post('/api/devices/udp_get', { Device: { id: String(id) } }), 'Device'),
      udpPut: (id, lan) => c.post('/api/devices/udp_put', { Device: { id: String(id), lan } }).then(() => true),
      discover: async (id) => unwrapRows(await c.post(`/api/devices/${id}/discover`, {})),
      capability: async (id) => unwrapOne(await c.get(`/api/devices/${id}/capability`), 'DeviceCapability'),
      types: list('/api/device_types'),
      scanCard: async (id) => unwrapOne(await c.post(`/api/devices/${id}/scan_card`, {}), 'Card'),
      scanFingerprint: async (id) => unwrapOne(await c.post(`/api/devices/${id}/scan_fingerprint`, {}), 'Fingerprint'),
      scanFace: async (id) => unwrapOne(await c.post(`/api/devices/${id}/scan_face`, {}), 'Face'),
      writeCard: async (id, card) => unwrapOne(await c.post(`/api/devices/${id}/write_card`, { Card: card }), 'Card'),
      eraseCard: (id) => c.post(`/api/devices/${id}/erase_card`, {}).then(() => true),
    };
    const dgroups = crud('/api/v2/device_groups', 'DeviceGroup');
    this.deviceGroups = { list: list('/api/v2/device_groups'), search: search('/api/v2/device_groups/search'), ...dgroups };

    const dr = cmd('/api/doors');
    this.doors = {
      list: list('/api/doors'), search: search('/api/v2/doors/search'),
      ...crud('/api/doors', 'Door'),
      open: dr('open'), lock: dr('lock'), release: dr('release'), clearAlarm: dr('clear_alarm'),
      unlock: (id, timeoutSec) => c.post(`/api/doors/${id}/unlock`, timeoutSec ? { Door: { timeout: Number(timeoutSec) } } : {}).then(() => true),
      status: async (id) => unwrapOne(await c.get(`/api/doors/${id}/status`), 'DoorStatus'),
      statusEx: async (idsArg) => unwrapRows(await c.get('/api/doors/status_ex', idsArg ? { id: idList(idsArg) } : undefined)),
    };
    this.doorGroups = { list: list('/api/door_groups'), ...crud('/api/door_groups', 'DoorGroup') };

    const usersCrud = crud('/api/users', 'User');
    this.users = {
      list: list('/api/users'), advancedSearch: search('/api/v2/users/advance_search'),
      ...usersCrud,
      nextId: async () => unwrapOne(await c.get('/api/users/next_user_id'), 'User')?.user_id ?? null,
      exportToDevices: (id, deviceIds) => c.post(`/api/users/${id}/export`, { device_ids: deviceIds.map(String) }).then(() => true),
      photo: async (id) => (unwrapOne(await c.get(`/api/users/${id}/photo`), 'User') || {}).photo || '',
      setPhoto: (id, base64) => c.put(`/api/users/${id}/photo`, { User: { photo: base64 } }).then(() => true),
    };
    this.userGroups = { list: list('/api/user_groups'), ...crud('/api/user_groups', 'UserGroup') };
    this.cards = {
      list: list('/api/cards'), assigned: list('/api/cards/assigned'), unassigned: list('/api/cards/unassigned'),
      types: list('/api/cards/types'), wiegandFormats: list('/api/cards/wiegand_formats'),
      blacklist: list('/api/cards/blacklist'),
      addToBlacklist: (cardId) => c.post('/api/cards/blacklist', { Blacklist: { card_id: cardId } }).then(() => true),
      removeFromBlacklist: (idArg) => c.del('/api/cards/blacklist', { id: idList(idArg) }).then(() => true),
      ...crud('/api/cards', 'Card'),
    };
    this.accessGroups = { list: list('/api/access_groups'), search: search('/api/v2/access_groups/search'), ...crud('/api/access_groups', 'AccessGroup') };
    this.accessLevels = { list: list('/api/access_levels'), search: search('/api/v2/access_levels/search'), ...crud('/api/access_levels', 'AccessLevel') };
    this.schedules = { list: list('/api/schedules'), ...crud('/api/schedules', 'Schedule') };
    this.holidays = { list: list('/api/holiday_groups'), ...crud('/api/holiday_groups', 'HolidayGroup') };
    this.zones = { list: list('/api/zones'), ...crud('/api/zones', 'Zone') };
    const el = cmd('/api/elevators');
    this.elevators = {
      list: list('/api/elevators'), ...crud('/api/elevators', 'Elevator'),
      open: el('open'), lock: el('lock'), unlock: el('unlock'), release: el('release'),
      status: async () => unwrapRows(await c.get('/api/elevators/status')),
    };
    this.alerts = {
      list: list('/api/alerts'), search: search('/api/alerts/search'),
      ack: (id) => c.post(`/api/alerts/${id}/ack`, {}).then(() => true),
    };
    this.events = {
      /** query = { limit, offset, conditions:[{column,operator,values}], orders:[{column,descending}] } */
      search: async (query) => unwrapRows(await c.post('/api/events/search', { Query: query ?? {} })),
    };
    this.eventTypes = { list: list('/api/event_types') };
    this.firmware = {
      list: list('/api/firmwares'),
      update: (deviceIds, firmwareId) => c.post('/api/firmwares/update', { firmware_id: String(firmwareId), DeviceCollection: { rows: [].concat(deviceIds).map((id) => ({ id: String(id) })) } }).then(() => true),
    };
  }
}
