// Cámara Yoosee simulada (independiente del simulador principal): SOAP con los mismos fallos que la real + MediaMTX
// propio con usuario/clave (Digest) + patrón de prueba de ffmpeg (H.264 baseline y G.711 A-law). No usa data/.
//
//   set YOOSEE_SIM_CLAVE=... && node scripts/yoosee.mjs [--host 127.0.0.1] [--puerto-onvif 5000] [--puerto-rtsp 554]
//                                                      [--usuario admin] [--transporte udp|tcp|ambos]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { MEDIAMTX_EXE, log } from '../src/paths.js';
import { herramientas } from '../src/media.js';

// Dirección de documentación (RFC 5737): simula el XAddr con otra IP sin apuntar a ningún equipo real.
const IP_AJENA = '192.0.2.33';
const TRANSPORTES = { udp: ['udp'], tcp: ['tcp'], ambos: ['udp', 'tcp'] };

function salirConError(texto) {
  console.error(texto);
  process.exit(1);
}

let opciones;
try {
  ({ values: opciones } = parseArgs({
    options: {
      host: { type: 'string', default: '127.0.0.1' },
      'puerto-onvif': { type: 'string', default: '5000' },
      'puerto-rtsp': { type: 'string', default: '554' },
      usuario: { type: 'string', default: 'admin' },
      transporte: { type: 'string', default: 'ambos' },
    },
  }));
} catch (e) {
  salirConError(e.message);
}
const { host, usuario, transporte } = opciones;
const puertoOnvif = Number(opciones['puerto-onvif']);
const puertoRtsp = Number(opciones['puerto-rtsp']);
const clave = process.env.YOOSEE_SIM_CLAVE;
if (!clave) salirConError('Defina la contraseña en la variable de entorno YOOSEE_SIM_CLAVE.');
if (!TRANSPORTES[transporte]) salirConError('--transporte debe ser udp, tcp o ambos.');
for (const p of [puertoOnvif, puertoRtsp]) {
  if (!Number.isInteger(p) || p < 1 || p > 65500) salirConError('Puerto no válido.');
}
if (!fs.existsSync(MEDIAMTX_EXE)) salirConError('Falta bin\\mediamtx\\mediamtx.exe. Ejecute scripts\\descargar-mediamtx.ps1');

// ---------- Procesos hijos ----------
const hijos = new Set();
const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'yoosee-sim-'));
let saliendo = false;

function matarHijos() {
  for (const p of hijos) {
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      else p.kill('SIGKILL');
    } catch {
      /* ya no existe */
    }
  }
  hijos.clear();
}

function salir(codigo = 0) {
  if (saliendo) return;
  saliendo = true;
  matarHijos();
  try {
    fs.rmSync(carpeta, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* queda en la carpeta temporal */
  }
  log('Cámara Yoosee simulada detenida');
  process.exit(codigo);
}
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => salir());
process.on('exit', matarHijos);
process.on('message', (m) => m === 'salir' && salir()); // cierre ordenado desde pruebas (canal IPC)

function lanzar(exe, args, nombre, env) {
  const p = spawn(exe, args, { cwd: carpeta, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  hijos.add(p);
  const mostrar = (d) => {
    for (const linea of d.toString().split(/\r?\n/)) if (/ERR|error|fail/i.test(linea)) log(`[${nombre}] ${linea.split(clave).join('***')}`);
  };
  p.stdout.on('data', mostrar);
  p.stderr.on('data', mostrar);
  p.on('error', (e) => {
    log(`No se pudo lanzar ${nombre}: ${e.message}`);
    salir(1);
  });
  p.on('exit', (code) => {
    hijos.delete(p);
    if (!saliendo) {
      log(`${nombre} terminó (código ${code})`);
      salir(1);
    }
  });
  return p;
}

// ---------- RTSP (MediaMTX propio) ----------
const ipLocal = host === '0.0.0.0' ? '127.0.0.1' : host;
const puertoRtp = puertoRtsp + 10 + ((puertoRtsp + 10) % 2); // par, y RTCP el siguiente

function iniciarRtsp() {
  const yml = path.join(carpeta, 'mediamtx.yml');
  const q = (s) => JSON.stringify(String(s));
  fs.writeFileSync(
    yml,
    [
      'logLevel: warn',
      'logDestinations: [stdout]',
      'api: no',
      'metrics: no',
      'pprof: no',
      'playback: no',
      'rtsp: yes',
      `rtspTransports: [${TRANSPORTES[transporte].join(', ')}]`,
      `rtspAddress: ${q(`${host}:${puertoRtsp}`)}`,
      `rtpAddress: ${q(`${host}:${puertoRtp}`)}`,
      `rtcpAddress: ${q(`${host}:${puertoRtp + 1}`)}`,
      'rtspAuthMethods: [digest]',
      'rtmp: no',
      'hls: no',
      'webrtc: no',
      'srt: no',
      'moq: no',
      'authMethod: internal',
      'authInternalUsers:',
      '  - user: any',
      "    pass: ''",
      `    ips: ${JSON.stringify([...new Set(['127.0.0.1', '::1', ipLocal])])}`,
      '    permissions:',
      '      - action: publish',
      // El usuario y la clave reales llegan por variables de entorno: no se escriben en disco.
      '  - user: pendiente',
      '    pass: pendiente',
      '    ips: []',
      '    permissions:',
      '      - action: read',
      '        path: onvif1',
      '      - action: read',
      '        path: onvif2',
      'paths:',
      '  onvif1:',
      '  onvif2:',
      '',
    ].join('\n'),
  );
  lanzar(MEDIAMTX_EXE, [yml], 'mediamtx', { MTX_AUTHINTERNALUSERS_1_USER: usuario, MTX_AUTHINTERNALUSERS_1_PASS: clave });
}

function publicar() {
  const { ffmpeg } = herramientas();
  if (!ffmpeg) return log('ffmpeg NO encontrado: responde ONVIF pero no transmite video (ver README)');
  const via = transporte === 'udp' ? 'udp' : 'tcp';
  const entrada = (tam) => ['-re', '-f', 'lavfi', '-i', `testsrc2=size=${tam}:rate=15`];
  const salida = (video, ruta, kbps) => [
    '-map', `${video}:v`, '-map', '2:a',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-profile:v', 'baseline', '-pix_fmt', 'yuv420p',
    '-g', '15', '-b:v', `${kbps}k`, '-maxrate', `${kbps}k`, '-bufsize', `${kbps}k`,
    '-c:a', 'pcm_alaw', '-ar', '8000', '-ac', '1',
    '-f', 'rtsp', '-rtsp_transport', via, '-pkt_size', '1200', `rtsp://${ipLocal}:${puertoRtsp}/${ruta}`,
  ];
  lanzar(
    ffmpeg,
    [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      ...entrada('2304x1296'), ...entrada('640x360'),
      '-re', '-f', 'lavfi', '-i', 'sine=frequency=600:sample_rate=8000',
      ...salida(0, 'onvif1', 1500), ...salida(1, 'onvif2', 400),
    ],
    'ffmpeg',
  );
}

// ---------- SOAP ----------
const PERFILES = [
  { token: 'IPCProfilesToken0', ancho: 2304, alto: 1296, ruta: 'onvif1' },
  { token: 'IPCProfilesToken1', ancho: 640, alto: 360, ruta: 'onvif2' },
];
const CORTAR = new Set(['GetSystemDateAndTime', 'GetNodes', 'GetPresets']);
const esc = (v) => String(v).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const envelope = (body) =>
  '<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:tds="http://www.onvif.org/ver10/device/wsdl" ' +
  'xmlns:trt="http://www.onvif.org/ver10/media/wsdl" xmlns:tptz="http://www.onvif.org/ver20/ptz/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema">' +
  `<s:Body>${body}</s:Body></s:Envelope>`;

const perfilXml = (p, i) =>
  `<trt:Profiles token="${p.token}" fixed="true"><tt:Name>${p.token}</tt:Name>` +
  `<tt:VideoSourceConfiguration token="IPCVideoSource0"><tt:Name>VideoSource</tt:Name><tt:UseCount>2</tt:UseCount><tt:SourceToken>IPCVideoSourceToken</tt:SourceToken><tt:Bounds x="0" y="0" width="2304" height="1296"/></tt:VideoSourceConfiguration>` +
  `<tt:VideoEncoderConfiguration token="IPCVideoEncoder${i}"><tt:Name>VideoEncoder${i}</tt:Name><tt:UseCount>1</tt:UseCount><tt:Encoding>H264</tt:Encoding>` +
  `<tt:Resolution><tt:Width>${p.ancho}</tt:Width><tt:Height>${p.alto}</tt:Height></tt:Resolution><tt:Quality>5</tt:Quality>` +
  `<tt:RateControl><tt:FrameRateLimit>15</tt:FrameRateLimit><tt:EncodingInterval>1</tt:EncodingInterval><tt:BitrateLimit>${i ? 400 : 1500}</tt:BitrateLimit></tt:RateControl>` +
  `<tt:H264><tt:GovLength>15</tt:GovLength><tt:H264Profile>Baseline</tt:H264Profile></tt:H264></tt:VideoEncoderConfiguration>` +
  `<tt:AudioEncoderConfiguration token="IPCAudioEncoder"><tt:Name>AudioEncoder</tt:Name><tt:UseCount>2</tt:UseCount><tt:Encoding>G711</tt:Encoding><tt:Bitrate>64</tt:Bitrate><tt:SampleRate>8</tt:SampleRate></tt:AudioEncoderConfiguration>` +
  `<tt:PTZConfiguration token="IPCPTZToken"><tt:Name>PTZ</tt:Name><tt:UseCount>2</tt:UseCount><tt:NodeToken>IPCPTZNode</tt:NodeToken></tt:PTZConfiguration></trt:Profiles>`;

function respuesta(op, xml, direccion) {
  const base = `http://${direccion}:${puertoOnvif}/onvif`;
  const ajena = `http://${IP_AJENA}:${puertoOnvif}/onvif/device_service`;
  // Cruzadas a propósito: la de medios apunta a PTZ y viceversa.
  const media = `${base}/ptz_service`;
  const ptz = `${base}/media_service`;
  switch (op) {
    case 'GetDeviceInformation':
      return '<tds:GetDeviceInformationResponse><tds:Manufacturer>Technology</tds:Manufacturer><tds:Model>IPC</tds:Model><tds:FirmwareVersion>1.0</tds:FirmwareVersion><tds:SerialNumber>YOOSEE-SIM</tds:SerialNumber><tds:HardwareId>IPC</tds:HardwareId></tds:GetDeviceInformationResponse>';
    case 'GetCapabilities':
      return `<tds:GetCapabilitiesResponse><tds:Capabilities><tt:Device><tt:XAddr>${esc(ajena)}</tt:XAddr></tt:Device><tt:Media><tt:XAddr>${esc(media)}</tt:XAddr></tt:Media><tt:PTZ><tt:XAddr>${esc(ptz)}</tt:XAddr></tt:PTZ></tds:Capabilities></tds:GetCapabilitiesResponse>`;
    case 'GetServices':
      return `<tds:GetServicesResponse>${[['ver10/device', ajena], ['ver10/media', media], ['ver20/ptz', ptz]]
        .map(([ns, url]) => `<tds:Service><tds:Namespace>http://www.onvif.org/${ns}/wsdl</tds:Namespace><tds:XAddr>${esc(url)}</tds:XAddr><tds:Version><tt:Major>2</tt:Major><tt:Minor>0</tt:Minor></tds:Version></tds:Service>`)
        .join('')}</tds:GetServicesResponse>`;
    case 'GetProfiles':
      return `<trt:GetProfilesResponse>${PERFILES.map(perfilXml).join('')}</trt:GetProfilesResponse>`;
    case 'GetStreamUri': {
      const token = /<(?:[\w.-]+:)?ProfileToken(?:\s[^>]*)?>([^<]*)</i.exec(xml)?.[1]?.trim();
      const p = PERFILES.find((x) => x.token === token) ?? PERFILES[0];
      return `<trt:GetStreamUriResponse><trt:MediaUri><tt:Uri>${esc(`rtsp://${direccion}:${puertoRtsp}/${p.ruta}`)}</tt:Uri><tt:InvalidAfterConnect>false</tt:InvalidAfterConnect><tt:InvalidAfterReboot>false</tt:InvalidAfterReboot><tt:Timeout>PT60S</tt:Timeout></trt:MediaUri></trt:GetStreamUriResponse>`;
    }
    case 'ContinuousMove': {
      const eje = (nombre, a) => Number(new RegExp(`<(?:[\\w.-]+:)?${nombre}\\b[^>]*?\\b${a}\\s*=\\s*["']([^"']*)["']`, 'i').exec(xml)?.[1]) || 0;
      log(`PTZ ContinuousMove x=${eje('PanTilt', 'x')} y=${eje('PanTilt', 'y')} zoom=${eje('Zoom', 'x')}`);
      return '<tptz:ContinuousMoveResponse/>';
    }
    case 'Stop':
      log('PTZ Stop');
      return '<tptz:StopResponse/>';
    default:
      return null;
  }
}

const servidor = http.createServer((req, res) => {
  if (req.method !== 'POST' || !req.url.startsWith('/onvif/')) {
    res.writeHead(404);
    return res.end();
  }
  let xml = '';
  req.on('data', (d) => {
    xml += d;
    if (xml.length > 256 * 1024) req.destroy();
  });
  req.on('end', () => {
    const op = /<(?:[\w.-]+:)?Body(?:\s[^>]*)?>\s*<(?:[\w.-]+:)?([\w.-]+)/i.exec(xml)?.[1];
    if (CORTAR.has(op)) return req.socket.destroy();
    const direccion = (req.socket.localAddress || '127.0.0.1').replace(/^::ffff:/, '');
    const body = respuesta(op, xml, direccion);
    const texto = envelope(body ?? '<s:Fault><s:Code><s:Value>s:Receiver</s:Value></s:Code><s:Reason><s:Text xml:lang="en">Action not supported</s:Text></s:Reason></s:Fault>');
    res.writeHead(body ? 200 : 400, { 'Content-Type': 'application/soap+xml; charset=utf-8', 'Content-Length': Buffer.byteLength(texto), Connection: 'close' });
    res.end(texto);
  });
  req.on('error', () => {});
});

servidor.on('error', (e) => {
  log(`No se pudo abrir el puerto ONVIF ${puertoOnvif}: ${e.message}`);
  salir(1);
});
servidor.listen(puertoOnvif, host, () => {
  iniciarRtsp();
  setTimeout(publicar, 1000);
  log(`Cámara Yoosee simulada: ONVIF ${host}:${puertoOnvif}, RTSP ${host}:${puertoRtsp} (${TRANSPORTES[transporte].join(' y ')}), usuario ${usuario}`);
});
