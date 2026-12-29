import http from 'node:http';
import crypto from 'node:crypto';

// Cliente ONVIF mínimo para cámaras que cortan la conexión ante consultas que la librería "onvif" exige (p. ej. Yoosee:
// GetSystemDateAndTime, GetNodes y GetPresets). Usa SIEMPRE el host y puerto indicados por el usuario (ignora los XAddr
// que anuncie la cámara), no sigue redirecciones, envía una petición a la vez por cámara y nunca registra credenciales.

export const LITE_TIMEOUT_MS = 5000;
export const LITE_MAX_BYTES = 256 * 1024;

export class OnvifLiteError extends Error {
  /** code: CUT (cortó la conexión) | NET | AUTH | FAULT | PROTOCOL */
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    Object.assign(this, extra);
  }
}

/** ¿El error es un corte de la conexión por parte de la cámara? (no un puerto cerrado, un tiempo agotado ni credenciales). */
export function isSocketCut(e) {
  const codes = ['CUT', 'ECONNRESET', 'EPIPE', 'ECONNABORTED'];
  return codes.includes(e?.code) || codes.includes(e?.cause?.code) || /socket hang up|ECONNRESET/i.test(String(e?.message ?? ''));
}

const bare = (h) => String(h).replace(/^\[|\]$/g, '');

/** POST SOAP sobre una conexión nueva. Devuelve { status, text } o lanza OnvifLiteError (CUT | NET | PROTOCOL). */
export function soapPost({ host, port, path, body, timeoutMs = LITE_TIMEOUT_MS, maxBytes = LITE_MAX_BYTES }) {
  return new Promise((resolve, reject) => {
    let done = false;
    let timer = null;
    let req = null;
    const finish = (err, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      req?.destroy();
      if (err) reject(err);
      else resolve(value);
    };
    const netError = (e) =>
      finish(isSocketCut(e) ? new OnvifLiteError('CUT', 'La cámara cortó la conexión.') : new OnvifLiteError('NET', String(e?.message ?? e).slice(0, 160), { cause: { code: e?.code } }));
    try {
      req = http.request(
        {
          host: bare(host),
          port,
          path,
          method: 'POST',
          agent: false,
          headers: { 'Content-Type': 'application/soap+xml; charset=utf-8', 'Content-Length': Buffer.byteLength(body), Connection: 'close' },
        },
        (res) => {
          const chunks = [];
          let size = 0;
          res.on('data', (c) => {
            size += c.length;
            if (size > maxBytes) return finish(new OnvifLiteError('PROTOCOL', 'La respuesta de la cámara es demasiado grande.'));
            chunks.push(c);
          });
          res.on('end', () => finish(null, { status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
          res.on('aborted', () => finish(new OnvifLiteError('CUT', 'La cámara cortó la conexión.')));
          res.on('error', netError);
        }
      );
      timer = setTimeout(() => finish(new OnvifLiteError('NET', 'Tiempo de espera agotado (ONVIF).', { cause: { code: 'ETIMEDOUT' } })), timeoutMs);
      req.on('error', netError);
      req.end(body);
    } catch (e) {
      netError(e);
    }
  });
}

// ---------- XML ----------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()];
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });
const local = (n) => n.slice(n.indexOf(':') + 1);

/** Árbol { name, attrs, children, text } sin prefijos de namespace. No admite DOCTYPE ni expande entidades propias. */
export function parseXml(xml) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new OnvifLiteError('PROTOCOL', 'Respuesta XML no admitida.');
  const root = { name: '', attrs: {}, children: [], text: '' };
  const stack = [root];
  let count = 0;
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<\/([^>\s]+)\s*>|<([^\s/>!?<]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (const m of xml.matchAll(re)) {
    const [, cdata, close, open, attrs, selfClose, text] = m;
    const cur = stack[stack.length - 1];
    if (cdata !== undefined) cur.text += cdata;
    else if (text !== undefined) cur.text += decode(text);
    else if (close !== undefined) {
      if (stack.length > 1) stack.pop();
    } else if (open !== undefined) {
      if (++count > 20000 || stack.length > 64) throw new OnvifLiteError('PROTOCOL', 'Respuesta XML demasiado compleja.');
      const node = { name: local(open), attrs: {}, children: [], text: '' };
      for (const a of attrs.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) if (!a[1].startsWith('xmlns')) node.attrs[local(a[1])] = decode(a[2] ?? a[3]);
      cur.children.push(node);
      if (!selfClose) stack.push(node);
    }
  }
  return root;
}

const all = (node, name, out = []) => {
  for (const c of node?.children ?? []) {
    if (c.name === name) out.push(c);
    else all(c, name, out);
  }
  return out;
};
const first = (node, name) => all(node, name)[0];
const child = (node, name) => node?.children.find((c) => c.name === name);
const textOf = (node) => {
  const t = node?.text.trim();
  return t ? t : null;
};
const num = (node) => {
  const n = Number(textOf(node));
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Escapa texto que entra en el XML (y quita caracteres de control). */
export const escapeXml = (s) =>
  String(s ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

// ---------- Cliente ----------

const WSSE = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd';
const WSU = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd';
const PROFILE = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0';
const B64 = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary';
const NS = {
  tds: 'http://www.onvif.org/ver10/device/wsdl',
  trt: 'http://www.onvif.org/ver10/media/wsdl',
  tptz: 'http://www.onvif.org/ver20/ptz/wsdl',
  tt: 'http://www.onvif.org/ver10/schema',
};
const PATHS = { device: '/onvif/device_service', media: '/onvif/media_service', ptz: '/onvif/ptz_service' };

function securityHeader(username, password) {
  const nonce = crypto.randomBytes(16);
  const created = new Date().toISOString();
  const digest = crypto.createHash('sha1').update(Buffer.concat([nonce, Buffer.from(created + password)])).digest('base64');
  return (
    `<s:Header><wsse:Security xmlns:wsse="${WSSE}" xmlns:wsu="${WSU}"><wsse:UsernameToken>` +
    `<wsse:Username>${escapeXml(username)}</wsse:Username><wsse:Password Type="${PROFILE}#PasswordDigest">${digest}</wsse:Password>` +
    `<wsse:Nonce EncodingType="${B64}">${nonce.toString('base64')}</wsse:Nonce><wsu:Created>${created}</wsu:Created>` +
    `</wsse:UsernameToken></wsse:Security></s:Header>`
  );
}

const queues = new Map(); // host:port -> cola (una petición a la vez por cámara)
function serial(key, fn) {
  const run = (queues.get(key) ?? Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  queues.set(key, tail);
  tail.then(() => queues.get(key) === tail && queues.delete(key));
  return run;
}

export class OnvifLite {
  constructor({ host, port, username = '', password = '', timeoutMs = LITE_TIMEOUT_MS }) {
    this.host = host;
    this.port = Number(port);
    this.username = username;
    this.password = password;
    this.timeoutMs = timeoutMs;
    this.useAuth = false;
  }

  async send(service, body) {
    const envelope =
      `<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" ${Object.entries(NS).map(([k, v]) => `xmlns:${k}="${v}"`).join(' ')}>` +
      `${this.useAuth ? securityHeader(this.username, this.password) : ''}<s:Body>${body}</s:Body></s:Envelope>`;
    const r = await serial(`${this.host}:${this.port}`, () => soapPost({ host: this.host, port: this.port, path: PATHS[service], body: envelope, timeoutMs: this.timeoutMs }));
    if (r.status === 401) throw new OnvifLiteError('AUTH', 'ONVIF: Not Authorized (401).');
    if (!/Envelope/.test(r.text)) throw new OnvifLiteError('PROTOCOL', `Respuesta ONVIF no válida (HTTP ${r.status}).`);
    const xml = parseXml(r.text);
    const fault = first(xml, 'Fault');
    if (fault) {
      const detail = [...all(fault, 'Value'), ...all(fault, 'Text'), ...all(fault, 'faultcode'), ...all(fault, 'faultstring')].map(textOf).filter(Boolean).join(' ').slice(0, 200);
      if (/NotAuthorized|FailedAuthentication|not\s*authori[sz]ed|unauthori[sz]ed/i.test(detail)) throw new OnvifLiteError('AUTH', 'ONVIF: Not Authorized.');
      throw new OnvifLiteError('FAULT', `ONVIF rechazó el pedido: ${detail || 'sin detalle'}`);
    }
    return xml;
  }

  /** Sin autenticación primero; si la cámara la pide, WS-Security UsernameToken Digest. */
  async call(service, body) {
    try {
      return await this.send(service, body);
    } catch (e) {
      if (e.code !== 'AUTH' || this.useAuth || !this.username) throw e;
      this.useAuth = true;
      return this.send(service, body);
    }
  }

  async getDeviceInformation() {
    const x = await this.call('device', '<tds:GetDeviceInformation/>');
    const r = first(x, 'GetDeviceInformationResponse');
    if (!r) throw new OnvifLiteError('PROTOCOL', 'Respuesta ONVIF sin información del equipo.');
    return {
      manufacturer: textOf(child(r, 'Manufacturer')),
      model: textOf(child(r, 'Model')),
      firmwareVersion: textOf(child(r, 'FirmwareVersion')),
      serialNumber: textOf(child(r, 'SerialNumber')),
    };
  }

  async getProfiles() {
    const x = await this.call('media', '<trt:GetProfiles/>');
    return all(x, 'Profiles')
      .filter((p) => p.attrs.token !== undefined)
      .slice(0, 16)
      .map((p) => {
        const ve = child(p, 'VideoEncoderConfiguration');
        const res = child(ve, 'Resolution');
        return {
          token: p.attrs.token,
          name: textOf(child(p, 'Name')) ?? p.attrs.token,
          encoding: textOf(child(ve, 'Encoding')),
          width: num(child(res, 'Width')),
          height: num(child(res, 'Height')),
          fps: num(child(child(ve, 'RateControl'), 'FrameRateLimit')),
          ptz: !!child(p, 'PTZConfiguration'),
        };
      });
  }

  async getStreamUri(profileToken) {
    const x = await this.call(
      'media',
      `<trt:GetStreamUri><trt:StreamSetup><tt:Stream>RTP-Unicast</tt:Stream><tt:Transport><tt:Protocol>RTSP</tt:Protocol></tt:Transport></trt:StreamSetup><trt:ProfileToken>${escapeXml(profileToken)}</trt:ProfileToken></trt:GetStreamUri>`
    );
    return textOf(first(x, 'Uri'));
  }

  async continuousMove({ profileToken, velocity, timeout }) {
    const pt = velocity?.panTilt ? `<tt:PanTilt x="${Number(velocity.panTilt.x)}" y="${Number(velocity.panTilt.y)}"/>` : '';
    const z = velocity?.zoom ? `<tt:Zoom x="${Number(velocity.zoom.x)}"/>` : '';
    await this.call(
      'ptz',
      `<tptz:ContinuousMove><tptz:ProfileToken>${escapeXml(profileToken)}</tptz:ProfileToken><tptz:Velocity>${pt}${z}</tptz:Velocity>${timeout ? `<tptz:Timeout>${escapeXml(timeout)}</tptz:Timeout>` : ''}</tptz:ContinuousMove>`
    );
  }

  /** panTilt/zoom null: no se envían (detiene todo). */
  async stop({ profileToken, panTilt = true, zoom = true }) {
    const flag = (tag, v) => (v == null ? '' : `<tptz:${tag}>${v ? 'true' : 'false'}</tptz:${tag}>`);
    await this.call('ptz', `<tptz:Stop><tptz:ProfileToken>${escapeXml(profileToken)}</tptz:ProfileToken>${flag('PanTilt', panTilt)}${flag('Zoom', zoom)}</tptz:Stop>`);
  }

  // Posiciones guardadas e inicio: muchas de estas cámaras las rechazan cortando la conexión (ver ptz.js).
  async ptzCall(name, profileToken, extra = '') {
    return this.call('ptz', `<tptz:${name}><tptz:ProfileToken>${escapeXml(profileToken)}</tptz:ProfileToken>${extra}</tptz:${name}>`);
  }

  async getPresets(profileToken) {
    const x = await this.ptzCall('GetPresets', profileToken);
    if (!first(x, 'GetPresetsResponse')) throw new OnvifLiteError('PROTOCOL', 'Respuesta ONVIF sin posiciones.');
    return all(x, 'Preset').map((p) => ({ token: p.attrs.token ?? '', name: textOf(child(p, 'Name')) ?? p.attrs.token ?? '' }));
  }
}

/** Objeto con la misma forma que usa ptz.js del cliente de la librería "onvif". */
export function liteCamera(lite, profiles) {
  const move = (presetToken) => `<tptz:PresetToken>${escapeXml(presetToken)}</tptz:PresetToken>`;
  return {
    lite: true,
    profiles: profiles.map((p) => ({ token: p.token, ...(p.ptz ? { PTZConfiguration: {} } : {}) })),
    device: { getDeviceInformation: () => lite.getDeviceInformation() },
    ptz: {
      continuousMove: (o) => lite.continuousMove(o),
      stop: (o) => lite.stop(o),
      request: ({ Stop }) => lite.stop({ profileToken: Stop.ProfileToken, panTilt: null, zoom: null }),
      getNodes: async () => [],
      getPresets: ({ profileToken }) => lite.getPresets(profileToken),
      gotoPreset: ({ profileToken, presetToken }) => lite.ptzCall('GotoPreset', profileToken, move(presetToken)),
      gotoHomePosition: ({ profileToken }) => lite.ptzCall('GotoHomePosition', profileToken),
      setPreset: async ({ profileToken, presetName, presetToken }) => {
        const x = await lite.ptzCall('SetPreset', profileToken, `<tptz:PresetName>${escapeXml(presetName)}</tptz:PresetName>${presetToken ? move(presetToken) : ''}`);
        return textOf(first(x, 'PresetToken')) ?? presetToken ?? '';
      },
      removePreset: ({ profileToken, presetToken }) => lite.ptzCall('RemovePreset', profileToken, move(presetToken)),
    },
    close() {},
  };
}
