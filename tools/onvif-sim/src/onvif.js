// Servidor ONVIF (SOAP 1.2) por cámara. Sin dependencias: parseo por regex.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { RTSP_PORT, SNAPSHOTS, log } from './paths.js';
import { subPathDe } from './media.js';

const NS = {
  s: 'http://www.w3.org/2003/05/soap-envelope',
  tds: 'http://www.onvif.org/ver10/device/wsdl',
  trt: 'http://www.onvif.org/ver10/media/wsdl',
  tptz: 'http://www.onvif.org/ver20/ptz/wsdl',
  tt: 'http://www.onvif.org/ver10/schema',
  ter: 'http://www.onvif.org/ver10/error',
};
const PRE_AUTH = new Set([
  'GetSystemDateAndTime', 'GetServices', 'GetCapabilities', 'GetServiceCapabilities',
  'GetWsdlUrl', 'GetHostname', 'GetEndpointReference',
]);
const MAX_BODY = 256 * 1024;

export const esc = (v) =>
  String(v ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const unesc = (v) =>
  v.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

export function scopesDe(cam) {
  return [
    'onvif://www.onvif.org/type/video_encoder',
    'onvif://www.onvif.org/Profile/Streaming',
    'onvif://www.onvif.org/Profile/S',
    ...(cam.ptz ? ['onvif://www.onvif.org/type/ptz'] : []),
    `onvif://www.onvif.org/name/${encodeURIComponent(cam.name)}`,
    `onvif://www.onvif.org/hardware/${encodeURIComponent(cam.model)}`,
    'onvif://www.onvif.org/location/omniguard-sim',
  ];
}

const envelope = (body) =>
  `<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="${NS.s}" xmlns:tds="${NS.tds}" xmlns:trt="${NS.trt}" xmlns:tptz="${NS.tptz}" xmlns:tt="${NS.tt}" xmlns:ter="${NS.ter}"><s:Body>${body}</s:Body></s:Envelope>`;

function fault(res, codigo, subcodigo, texto) {
  const xml = envelope(
    `<s:Fault><s:Code><s:Value>s:${codigo}</s:Value><s:Subcode><s:Value>${subcodigo}</s:Value></s:Subcode></s:Code>` +
      `<s:Reason><s:Text xml:lang="en">${esc(texto)}</s:Text></s:Reason></s:Fault>`,
  );
  res.writeHead(400, { 'Content-Type': 'application/soap+xml; charset=utf-8', 'Content-Length': Buffer.byteLength(xml) });
  res.end(xml);
}

function ok(res, body) {
  const xml = envelope(body);
  res.writeHead(200, { 'Content-Type': 'application/soap+xml; charset=utf-8', 'Content-Length': Buffer.byteLength(xml) });
  res.end(xml);
}

const tag = (xml, nombre) => {
  const m = xml.match(new RegExp(`<(?:[\\w.-]+:)?${nombre}(?:\\s[^>]*)?>([^<]*)<`, 'i'));
  return m ? unesc(m[1].trim()) : null;
};

function parseSoap(xml) {
  const m = xml.match(/<(?:[\w.-]+:)?Body(?:\s[^>]*)?>\s*<(?:[\w.-]+:)?([\w.-]+)/i);
  const pw = xml.match(/<(?:[\w.-]+:)?Password(\s[^>]*)?>([^<]*)</i);
  return {
    op: m ? m[1] : null,
    profileToken: tag(xml, 'ProfileToken'),
    configToken: tag(xml, 'ConfigurationToken'),
    username: tag(xml, 'Username'),
    password: pw ? unesc(pw[2]) : null,
    passwordDigest: pw ? /PasswordDigest/i.test(pw[1] || '') : false,
    nonce: tag(xml, 'Nonce'),
    created: tag(xml, 'Created'),
    presetToken: tag(xml, 'PresetToken'),
    presetName: tag(xml, 'PresetName'),
    timeout: tag(xml, 'Timeout'),
    velocity: velocidad(xml),
    stopPanTilt: tag(xml, 'PanTilt') !== 'false',
    stopZoom: tag(xml, 'Zoom') !== 'false',
  };
}

// Atributos de un elemento (<tt:PanTilt x="0.5" y="0" space="..."/>)
function atributos(xml, nombre) {
  const m = xml.match(new RegExp(`<(?:[\\w.-]+:)?${nombre}(\\s[^>]*?)?/?>`, 'i'));
  if (!m || !m[1]) return null;
  const out = {};
  for (const a of m[1].matchAll(/([\w:.-]+)\s*=\s*["']([^"']*)["']/g)) out[a[1]] = a[2];
  return out;
}

// Velocity de ContinuousMove: { x, y, zoom } (ausente = 0)
function velocidad(xml) {
  const v = xml.match(/<(?:[\w.-]+:)?Velocity(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?Velocity>/i);
  if (!v) return null;
  const pt = atributos(v[1], 'PanTilt');
  const z = atributos(v[1], 'Zoom');
  return { x: Number(pt?.x) || 0, y: Number(pt?.y) || 0, zoom: Number(z?.x) || 0 };
}

const iguales = (a, b) => {
  const h = (x) => crypto.createHash('sha256').update(String(x)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};

function autenticado(cam, p) {
  if (!cam.username) return true;
  if (p.username == null || p.password == null) return false;
  const userOk = iguales(p.username, cam.username);
  let passOk;
  if (p.passwordDigest) {
    if (!p.nonce || !p.created) return false;
    const dif = Math.abs(Date.parse(p.created) - Date.now());
    if (Number.isFinite(dif) && dif > 24 * 3600 * 1000) return false;
    if (Number.isFinite(dif) && dif > 5 * 60 * 1000) log(`[onvif ${cam.name}] reloj del cliente difiere ${Math.round(dif / 60000)} min`);
    const esperado = crypto
      .createHash('sha1')
      .update(Buffer.concat([Buffer.from(p.nonce, 'base64'), Buffer.from(p.created), Buffer.from(cam.password)]))
      .digest('base64');
    passOk = iguales(p.password, esperado);
  } else {
    passOk = iguales(p.password, cam.password);
  }
  return userOk && passOk;
}

function hostLocal(req) {
  let h = (req.socket.localAddress || '127.0.0.1').replace(/^::ffff:/, '');
  if (h.includes(':')) h = `[${h}]`;
  return h;
}

// Dos perfiles: MainStream (resolución real) y SubStream (liviano). Comparten la fuente de video vsc_1.
const PERFILES = [
  { token: 'profile_1', nombre: 'MainStream', vec: 'vec_1', sub: false },
  { token: 'profile_2', nombre: 'SubStream', vec: 'vec_2', sub: true },
];
const perfilPorToken = (t) => (t ? PERFILES.find((p) => p.token === t) : PERFILES[0]) || null;
const vecPorToken = (t) => PERFILES.find((p) => p.vec === t) || null;
// Datos de video de cada perfil (el SubStream cae a 640x360 si no se conocen)
const videoDe = (v, p) => (p.sub ? v.sub || { width: 640, height: 360, fps: 25, h264Profile: 'Main', gop: 50, bitrate: 900 } : v);

const ESPACIO_PT = 'http://www.onvif.org/ver10/tptz/PanTiltSpaces';
const ESPACIO_Z = 'http://www.onvif.org/ver10/tptz/ZoomSpaces';

// Configuración PTZ (compartida por los dos perfiles)
function ptzCfgXml(nombre) {
  return (
    `<${nombre} token="ptz_cfg_1"><tt:Name>PTZConfig</tt:Name><tt:UseCount>${PERFILES.length}</tt:UseCount><tt:NodeToken>ptz_node_1</tt:NodeToken>` +
    `<tt:DefaultContinuousPanTiltVelocitySpace>${ESPACIO_PT}/VelocityGenericSpace</tt:DefaultContinuousPanTiltVelocitySpace>` +
    `<tt:DefaultContinuousZoomVelocitySpace>${ESPACIO_Z}/VelocityGenericSpace</tt:DefaultContinuousZoomVelocitySpace>` +
    `<tt:DefaultPTZTimeout>PT10S</tt:DefaultPTZTimeout></${nombre}>`
  );
}

function ptzNodoXml(nombre) {
  return (
    `<${nombre} token="ptz_node_1" FixedHomePosition="false"><tt:Name>PTZNode</tt:Name>` +
    `<tt:SupportedPTZSpaces>` +
    `<tt:ContinuousPanTiltVelocitySpace><tt:URI>${ESPACIO_PT}/VelocityGenericSpace</tt:URI><tt:XRange><tt:Min>-1</tt:Min><tt:Max>1</tt:Max></tt:XRange><tt:YRange><tt:Min>-1</tt:Min><tt:Max>1</tt:Max></tt:YRange></tt:ContinuousPanTiltVelocitySpace>` +
    `<tt:ContinuousZoomVelocitySpace><tt:URI>${ESPACIO_Z}/VelocityGenericSpace</tt:URI><tt:XRange><tt:Min>-1</tt:Min><tt:Max>1</tt:Max></tt:XRange></tt:ContinuousZoomVelocitySpace>` +
    `</tt:SupportedPTZSpaces><tt:MaximumNumberOfPresets>64</tt:MaximumNumberOfPresets><tt:HomeSupported>false</tt:HomeSupported></${nombre}>`
  );
}

function perfilXml(v, p, nombreTag, ptz = false) {
  const w = v.width;
  const h = v.height;
  const fuente = `<tt:VideoSourceConfiguration token="vsc_1"><tt:Name>VideoSourceConfig</tt:Name><tt:UseCount>${PERFILES.length}</tt:UseCount><tt:SourceToken>vs_1</tt:SourceToken><tt:Bounds x="0" y="0" width="${w}" height="${h}"/></tt:VideoSourceConfiguration>`;
  const enc = encoderXml(videoDe(v, p), 'tt:VideoEncoderConfiguration', p);
  return `<${nombreTag} token="${p.token}" fixed="true"><tt:Name>${p.nombre}</tt:Name>${fuente}${enc}${ptz ? ptzCfgXml('tt:PTZConfiguration') : ''}</${nombreTag}>`;
}

function encoderXml(v, nombre, p) {
  return (
    `<${nombre} token="${p.vec}"><tt:Name>${p.sub ? 'VideoEncoderSub' : 'VideoEncoder'}</tt:Name><tt:UseCount>1</tt:UseCount><tt:Encoding>H264</tt:Encoding>` +
    `<tt:Resolution><tt:Width>${v.width}</tt:Width><tt:Height>${v.height}</tt:Height></tt:Resolution><tt:Quality>5</tt:Quality>` +
    `<tt:RateControl><tt:FrameRateLimit>${v.fps}</tt:FrameRateLimit><tt:EncodingInterval>1</tt:EncodingInterval><tt:BitrateLimit>${v.bitrate ?? 2500}</tt:BitrateLimit></tt:RateControl>` +
    `<tt:H264><tt:GovLength>${v.gop}</tt:GovLength><tt:H264Profile>${v.h264Profile}</tt:H264Profile></tt:H264>` +
    `<tt:Multicast><tt:Address><tt:Type>IPv4</tt:Type><tt:IPv4Address>0.0.0.0</tt:IPv4Address></tt:Address><tt:Port>0</tt:Port><tt:TTL>1</tt:TTL><tt:AutoStart>false</tt:AutoStart></tt:Multicast>` +
    `<tt:SessionTimeout>PT60S</tt:SessionTimeout></${nombre}>`
  );
}
function fuenteCfgXml(v, nombre) {
  return `<${nombre} token="vsc_1"><tt:Name>VideoSourceConfig</tt:Name><tt:UseCount>${PERFILES.length}</tt:UseCount><tt:SourceToken>vs_1</tt:SourceToken><tt:Bounds x="0" y="0" width="${v.width}" height="${v.height}"/></${nombre}>`;
}

function operacion(cam, v, op, p, req, res, ptz) {
  const host = hostLocal(req);
  const base = `http://${host}:${cam.onvifPort}`;
  const devX = `${base}/onvif/device_service`;
  const medX = `${base}/onvif/media_service`;
  const ptzX = `${base}/onvif/ptz_service`;
  const conPtz = !!(cam.ptz && ptz);
  const ver = '<tt:Major>2</tt:Major><tt:Minor>60</tt:Minor>';
  // Perfil pedido (sin token = MainStream). Si no existe responde Fault y devuelve null.
  const perfilPedido = () => {
    const pr = perfilPorToken(p.profileToken);
    if (!pr) fault(res, 'Sender', 'ter:InvalidArgVal', 'No existe el perfil');
    return pr;
  };
  switch (op) {
    case 'GetSystemDateAndTime': {
      const d = new Date();
      const f = `<tt:Time><tt:Hour>${d.getUTCHours()}</tt:Hour><tt:Minute>${d.getUTCMinutes()}</tt:Minute><tt:Second>${d.getUTCSeconds()}</tt:Second></tt:Time><tt:Date><tt:Year>${d.getUTCFullYear()}</tt:Year><tt:Month>${d.getUTCMonth() + 1}</tt:Month><tt:Day>${d.getUTCDate()}</tt:Day></tt:Date>`;
      return ok(res, `<tds:GetSystemDateAndTimeResponse><tds:SystemDateAndTime><tt:DateTimeType>NTP</tt:DateTimeType><tt:DaylightSavings>false</tt:DaylightSavings><tt:TimeZone><tt:TZ>UTC0</tt:TZ></tt:TimeZone><tt:UTCDateTime>${f}</tt:UTCDateTime><tt:LocalDateTime>${f}</tt:LocalDateTime></tds:SystemDateAndTime></tds:GetSystemDateAndTimeResponse>`);
    }
    case 'GetDeviceInformation':
      return ok(res, `<tds:GetDeviceInformationResponse><tds:Manufacturer>${esc(cam.manufacturer)}</tds:Manufacturer><tds:Model>${esc(cam.model)}</tds:Model><tds:FirmwareVersion>${esc(cam.firmware)}</tds:FirmwareVersion><tds:SerialNumber>${esc(cam.serial)}</tds:SerialNumber><tds:HardwareId>${esc(cam.model)}-${esc(cam.serial)}</tds:HardwareId></tds:GetDeviceInformationResponse>`);
    case 'GetServices':
      return ok(res, `<tds:GetServicesResponse><tds:Service><tds:Namespace>${NS.tds}</tds:Namespace><tds:XAddr>${esc(devX)}</tds:XAddr><tds:Version>${ver}</tds:Version></tds:Service><tds:Service><tds:Namespace>${NS.trt}</tds:Namespace><tds:XAddr>${esc(medX)}</tds:XAddr><tds:Version>${ver}</tds:Version></tds:Service>${conPtz ? `<tds:Service><tds:Namespace>${NS.tptz}</tds:Namespace><tds:XAddr>${esc(ptzX)}</tds:XAddr><tds:Version>${ver}</tds:Version></tds:Service>` : ''}</tds:GetServicesResponse>`);
    case 'GetCapabilities':
      return ok(res, `<tds:GetCapabilitiesResponse><tds:Capabilities><tt:Device><tt:XAddr>${esc(devX)}</tt:XAddr></tt:Device><tt:Media><tt:XAddr>${esc(medX)}</tt:XAddr><tt:StreamingCapabilities><tt:RTPMulticast>false</tt:RTPMulticast><tt:RTP_TCP>true</tt:RTP_TCP><tt:RTP_RTSP_TCP>true</tt:RTP_RTSP_TCP></tt:StreamingCapabilities></tt:Media>${conPtz ? `<tt:PTZ><tt:XAddr>${esc(ptzX)}</tt:XAddr></tt:PTZ>` : ''}</tds:Capabilities></tds:GetCapabilitiesResponse>`);
    case 'GetScopes':
      return ok(res, `<tds:GetScopesResponse>${scopesDe(cam).map((s) => `<tds:Scopes><tt:ScopeDef>Fixed</tt:ScopeDef><tt:ScopeItem>${esc(s)}</tt:ScopeItem></tds:Scopes>`).join('')}</tds:GetScopesResponse>`);
    case 'GetHostname':
      return ok(res, `<tds:GetHostnameResponse><tds:HostnameInformation><tt:FromDHCP>false</tt:FromDHCP><tt:Name>${esc(cam.name)}</tt:Name></tds:HostnameInformation></tds:GetHostnameResponse>`);
    case 'GetNetworkInterfaces':
      return ok(res, `<tds:GetNetworkInterfacesResponse><tds:NetworkInterfaces token="eth0"><tt:Enabled>true</tt:Enabled><tt:Info><tt:Name>eth0</tt:Name><tt:HwAddress>02:00:00:00:00:01</tt:HwAddress></tt:Info></tds:NetworkInterfaces></tds:GetNetworkInterfacesResponse>`);
    case 'GetEndpointReference':
      return ok(res, `<tds:GetEndpointReferenceResponse><tds:GUID>${esc(cam.uuid)}</tds:GUID></tds:GetEndpointReferenceResponse>`);
    case 'GetWsdlUrl':
      return ok(res, '<tds:GetWsdlUrlResponse><tds:WsdlUrl>http://www.onvif.org/</tds:WsdlUrl></tds:GetWsdlUrlResponse>');
    case 'GetServiceCapabilities':
      if (req.url.includes('ptz')) {
        if (!conPtz) return fault(res, 'Receiver', 'ter:ActionNotSupported', 'PTZ no disponible');
        return ok(res, '<tptz:GetServiceCapabilitiesResponse><tptz:Capabilities EFlip="false" Reverse="false" GetCompatibleConfigurations="false" MoveStatus="true" StatusPosition="true"/></tptz:GetServiceCapabilitiesResponse>');
      }
      if (req.url.includes('media')) {
        return ok(res, '<trt:GetServiceCapabilitiesResponse><trt:Capabilities SnapshotUri="true" Rotation="false" VideoSourceMode="false" OSD="false"><trt:ProfileCapabilities MaximumNumberOfProfiles="2"/><trt:StreamingCapabilities RTPMulticast="false" RTP_TCP="true" RTP_RTSP_TCP="true"/></trt:Capabilities></trt:GetServiceCapabilitiesResponse>');
      }
      return ok(res, '<tds:GetServiceCapabilitiesResponse><tds:Capabilities><tds:System DiscoveryResolve="false" DiscoveryBye="false" RemoteDiscovery="false"/></tds:Capabilities></tds:GetServiceCapabilitiesResponse>');
    case 'GetProfiles':
      return ok(res, `<trt:GetProfilesResponse>${PERFILES.map((pr) => perfilXml(v, pr, 'trt:Profiles', conPtz)).join('')}</trt:GetProfilesResponse>`);
    case 'GetProfile':
    {
      const pr = perfilPedido();
      if (!pr) return;
      return ok(res, `<trt:GetProfileResponse>${perfilXml(v, pr, 'trt:Profile', conPtz)}</trt:GetProfileResponse>`);
    }
    case 'GetVideoSources':
      return ok(res, `<trt:GetVideoSourcesResponse><trt:VideoSources token="vs_1"><tt:Framerate>${v.fps}</tt:Framerate><tt:Resolution><tt:Width>${v.width}</tt:Width><tt:Height>${v.height}</tt:Height></tt:Resolution></trt:VideoSources></trt:GetVideoSourcesResponse>`);
    case 'GetVideoSourceConfigurations':
      return ok(res, `<trt:GetVideoSourceConfigurationsResponse>${fuenteCfgXml(v, 'trt:Configurations')}</trt:GetVideoSourceConfigurationsResponse>`);
    case 'GetVideoEncoderConfigurations':
      return ok(res, `<trt:GetVideoEncoderConfigurationsResponse>${PERFILES.map((pr) => encoderXml(videoDe(v, pr), 'trt:Configurations', pr)).join('')}</trt:GetVideoEncoderConfigurationsResponse>`);
    case 'GetVideoEncoderConfiguration': {
      const pr = p.configToken ? vecPorToken(p.configToken) : PERFILES[0];
      if (!pr) return fault(res, 'Sender', 'ter:InvalidArgVal', 'No existe la configuración');
      return ok(res, `<trt:GetVideoEncoderConfigurationResponse>${encoderXml(videoDe(v, pr), 'trt:Configuration', pr)}</trt:GetVideoEncoderConfigurationResponse>`);
    }
    case 'GetStreamUri': {
      const pr = perfilPedido();
      if (!pr) return;
      const ruta = pr.sub ? subPathDe(cam.rtspPath) : cam.rtspPath;
      return ok(res, `<trt:GetStreamUriResponse><trt:MediaUri><tt:Uri>${esc(`rtsp://${host}:${RTSP_PORT}/${ruta}`)}</tt:Uri><tt:InvalidAfterConnect>false</tt:InvalidAfterConnect><tt:InvalidAfterReboot>false</tt:InvalidAfterReboot><tt:Timeout>PT60S</tt:Timeout></trt:MediaUri></trt:GetStreamUriResponse>`);
    }
    case 'GetSnapshotUri':
      if (!perfilPedido()) return;
      return ok(res, `<trt:GetSnapshotUriResponse><trt:MediaUri><tt:Uri>${esc(`${base}/onvif/snapshot.jpg`)}</tt:Uri><tt:InvalidAfterConnect>false</tt:InvalidAfterConnect><tt:InvalidAfterReboot>false</tt:InvalidAfterReboot><tt:Timeout>PT60S</tt:Timeout></trt:MediaUri></trt:GetSnapshotUriResponse>`);
    // ---- PTZ (servicio /onvif/ptz_service) ----
    case 'GetNodes':
    case 'GetNode':
      if (!conPtz) break;
      return ok(res, op === 'GetNodes' ? `<tptz:GetNodesResponse>${ptzNodoXml('tptz:PTZNode')}</tptz:GetNodesResponse>` : `<tptz:GetNodeResponse>${ptzNodoXml('tptz:PTZNode')}</tptz:GetNodeResponse>`);
    case 'GetConfigurations':
      if (!conPtz) break;
      return ok(res, `<tptz:GetConfigurationsResponse>${ptzCfgXml('tptz:PTZConfiguration')}</tptz:GetConfigurationsResponse>`);
    case 'GetConfiguration':
      if (!conPtz) break;
      return ok(res, `<tptz:GetConfigurationResponse>${ptzCfgXml('tptz:PTZConfiguration')}</tptz:GetConfigurationResponse>`);
    case 'ContinuousMove': {
      if (!conPtz) break;
      if (!perfilPedido()) return;
      if (!p.velocity) return fault(res, 'Sender', 'ter:InvalidArgVal', 'Falta Velocity');
      const seg = /^PT([\d.]+)S$/i.exec(p.timeout || '');
      ptz.continuousMove(p.velocity, seg ? Number(seg[1]) * 1000 : 0);
      return ok(res, '<tptz:ContinuousMoveResponse/>');
    }
    case 'Stop':
      if (!conPtz) break;
      if (!perfilPedido()) return;
      ptz.stop({ panTilt: p.stopPanTilt, zoom: p.stopZoom });
      return ok(res, '<tptz:StopResponse/>');
    case 'GetPresets':
      if (!conPtz) break;
      if (!perfilPedido()) return;
      return ok(res, `<tptz:GetPresetsResponse>${[...ptz.presets].map(([t, pr]) => `<tptz:Preset token="${esc(t)}"><tt:Name>${esc(pr.name)}</tt:Name><tt:PTZPosition><tt:PanTilt x="${pr.pos.x}" y="${pr.pos.y}"/><tt:Zoom x="${pr.pos.zoom}"/></tt:PTZPosition></tptz:Preset>`).join('')}</tptz:GetPresetsResponse>`);
    case 'SetPreset': {
      if (!conPtz) break;
      if (!perfilPedido()) return;
      if (!p.presetToken && ptz.presets.size >= 64) return fault(res, 'Receiver', 'ter:TooManyPresets', 'Demasiados presets');
      const t = ptz.setPreset(p.presetName, p.presetToken);
      return ok(res, `<tptz:SetPresetResponse><tptz:PresetToken>${esc(t)}</tptz:PresetToken></tptz:SetPresetResponse>`);
    }
    case 'RemovePreset':
      if (!conPtz) break;
      if (!perfilPedido()) return;
      if (!ptz.removePreset(p.presetToken)) return fault(res, 'Sender', 'ter:NoToken', 'No existe el preset');
      return ok(res, '<tptz:RemovePresetResponse/>');
    case 'GotoPreset':
      if (!conPtz) break;
      if (!perfilPedido()) return;
      if (!ptz.gotoPreset(p.presetToken)) return fault(res, 'Sender', 'ter:NoToken', 'No existe el preset');
      return ok(res, '<tptz:GotoPresetResponse/>');
    case 'GetStatus':
      if (!conPtz) break;
      if (!perfilPedido()) return;
      return ok(res, `<tptz:GetStatusResponse><tptz:PTZStatus><tt:Position><tt:PanTilt x="${ptz.pos.x}" y="${ptz.pos.y}"/><tt:Zoom x="${ptz.pos.zoom}"/></tt:Position><tt:MoveStatus><tt:PanTilt>${ptz.moveStatus.panTilt}</tt:PanTilt><tt:Zoom>${ptz.moveStatus.zoom}</tt:Zoom></tt:MoveStatus><tt:UtcTime>${new Date().toISOString()}</tt:UtcTime></tptz:PTZStatus></tptz:GetStatusResponse>`);
    default:
      break;
  }
  return fault(res, 'Receiver', 'ter:ActionNotSupported', `Operación no soportada: ${op}`);
}

function basicOk(cam, req) {
  if (!cam.username) return true;
  const h = req.headers.authorization || '';
  if (!/^Basic /i.test(h)) return false;
  const [u, ...r] = Buffer.from(h.slice(6), 'base64').toString('utf8').split(':');
  return iguales(u, cam.username) && iguales(r.join(':'), cam.password);
}

// getCam(): configuración actual; getVideo(): {width,height,fps,h264Profile,gop}
// getPtz(): PtzState de la cámara (o null si no tiene PTZ)
export function crearServidorOnvif(getCam, getVideo, getPtz = () => null) {
  const server = http.createServer((req, res) => {
    const cam = getCam();
    const url = req.url.split('?')[0];
    if (req.method === 'GET' && url === '/onvif/snapshot.jpg') {
      if (!basicOk(cam, req)) {
        res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="OmniGuard Sim"' });
        return res.end();
      }
      const f = path.join(SNAPSHOTS, `${cam.id}.jpg`);
      return fs.readFile(f, (err, data) => {
        if (err) {
          res.writeHead(404);
          return res.end();
        }
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': data.length });
        res.end(data);
      });
    }
    if (req.method !== 'POST' || !url.startsWith('/onvif/')) {
      res.writeHead(404);
      return res.end();
    }
    const chunks = [];
    let total = 0;
    let abortado = false;
    req.on('data', (c) => {
      total += c.length;
      if (total > MAX_BODY) {
        abortado = true;
        res.writeHead(413, { Connection: 'close' });
        res.end();
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      if (abortado) return;
      try {
        const p = parseSoap(Buffer.concat(chunks).toString('utf8'));
        if (!p.op) return fault(res, 'Sender', 'ter:InvalidArgVal', 'Mensaje SOAP inválido');
        if (!PRE_AUTH.has(p.op) && !autenticado(cam, p)) {
          return fault(res, 'Sender', 'ter:NotAuthorized', 'Sender not Authorized');
        }
        operacion(cam, getVideo(), p.op, p, req, res, getPtz());
      } catch (e) {
        log(`[onvif ${cam.name}] error:`, e.message);
        if (!res.headersSent) fault(res, 'Receiver', 'ter:Action', 'Error interno');
      }
    });
    req.on('error', () => {});
  });
  server.keepAliveTimeout = 5000;
  return {
    iniciar: (puerto) =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(puerto, '0.0.0.0', () => {
          server.off('error', reject);
          resolve();
        });
      }),
    detener: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}
