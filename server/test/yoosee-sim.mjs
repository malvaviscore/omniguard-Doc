// Cámara Yoosee simulada (solo 127.0.0.1, puertos efímeros) con las particularidades comprobadas en una cámara real:
// ONVIF corta GetSystemDateAndTime, GetNodes y GetPresets; anuncia direcciones con otra IP y servicios cruzados; RTSP con
// Digest "HIipCamera" atado a la conexión (400 si la clave no coincide).
// Modos de video: 'tcp' | 'udp461' (SETUP TCP -> 461) | 'nonmatching' (responde otro transporte) | 'silent' (TCP sin
// paquetes) | 'none' (no envía video por ningún transporte). Salvo 'none', por UDP siempre entrega.
import http from 'node:http';
import net from 'node:net';
import dgram from 'node:dgram';
import crypto from 'node:crypto';

const OTHER_IP = '10.255.255.1';
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const rtpPacket = () => {
  const b = Buffer.alloc(16);
  b[0] = 0x80;
  b[1] = 96;
  return b;
};

export async function yooseeSim({ password, username = 'admin', mode = 'tcp', onvifAuth = false, rejectMs = 0, cut = ['GetSystemDateAndTime', 'GetNodes', 'GetPresets', 'GotoHomePosition', 'GotoPreset', 'SetPreset'] } = {}) {
  const sim = { mode, ops: [], methods: [], transports: [] };
  const sockets = new Set();
  const udp = new Set();
  const timers = new Set();

  // ---------- RTSP ----------
  const rtsp = net.createServer((sock) => {
    sockets.add(sock);
    const nonce = crypto.randomBytes(8).toString('hex');
    let buf = '';
    let transport = null; // { tcp } | { port, out }
    let timer = null;
    const stopMedia = () => {
      clearInterval(timer);
      timers.delete(timer);
      if (transport?.out) {
        udp.delete(transport.out);
        transport.out.close();
        transport = null;
      }
    };
    sock.on('close', () => {
      sockets.delete(sock);
      stopMedia();
    });
    sock.on('error', () => {});
    sock.on('data', (d) => {
      buf += d.toString('latin1');
      let end;
      while ((end = buf.indexOf('\r\n\r\n')) !== -1) {
        const head = buf.slice(0, end);
        buf = buf.slice(end + 4);
        const [, method, uri] = /^(\w+)\s+(\S+)\s+RTSP/.exec(head);
        const header = (n) => new RegExp(`^${n}:\\s*(.*)$`, 'im').exec(head)?.[1] ?? null;
        const cseq = header('CSeq') ?? '0';
        sim.methods.push(method);
        const reply = (code, text, extra = '', body = '') =>
          sock.write(`RTSP/1.0 ${code} ${text}\r\nCSeq: ${cseq}\r\n${extra}${body ? `Content-Type: application/sdp\r\nContent-Length: ${Buffer.byteLength(body)}\r\n` : ''}\r\n${body}`);
        const auth = header('Authorization');
        if (!auth) {
          reply(401, 'Unauthorized', `WWW-Authenticate: Digest realm="HIipCamera", nonce="${nonce}"\r\n`);
          continue;
        }
        const field = (n) => new RegExp(`${n}="([^"]*)"`).exec(auth)?.[1];
        const expected = md5(`${md5(`${username}:HIipCamera:${password}`)}:${nonce}:${md5(`${method}:${field('uri')}`)}`);
        if (field('username') !== username || field('response') !== expected) {
          // rejectMs: demora del rechazo; null = corta sin contestar.
          if (rejectMs === null) sock.destroy();
          else setTimeout(() => !sock.destroyed && reply(400, 'Bad Request'), rejectMs);
          continue;
        }
        if (method === 'DESCRIBE') {
          const sdp = `v=0\r\no=- 0 0 IN IP4 ${OTHER_IP}\r\ns=cam\r\nt=0 0\r\na=control:*\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=control:track1\r\nm=audio 0 RTP/AVP 8\r\na=control:track2\r\n`;
          reply(200, 'OK', `Content-Base: ${uri}/\r\n`, sdp);
        } else if (method === 'SETUP') {
          const t = header('Transport') ?? '';
          sim.transports.push(t);
          const tcp = /RTP\/AVP\/TCP/i.test(t);
          if (!uri.endsWith('/track1')) reply(404, 'Not Found');
          else if (tcp && sim.mode === 'udp461') reply(461, 'Unsupported Transport');
          else if (tcp && sim.mode === 'nonmatching') reply(200, 'OK', 'Session: 1234;timeout=60\r\nTransport: RTP/AVP;unicast;client_port=0-1\r\n');
          else if (tcp) {
            transport = { tcp: true };
            reply(200, 'OK', 'Session: 1234;timeout=60\r\nTransport: RTP/AVP/TCP;unicast;interleaved=0-1\r\n');
          } else {
            const port = Number(/client_port=(\d+)/.exec(t)[1]);
            const out = dgram.createSocket('udp4');
            out.on('error', () => {});
            udp.add(out);
            transport = { port, out };
            out.bind(0, '127.0.0.1', () => reply(200, 'OK', `Session: 1234\r\nTransport: RTP/AVP;unicast;client_port=${port}-${port + 1};server_port=${out.address().port}-${out.address().port + 1}\r\n`));
          }
        } else if (method === 'PLAY') {
          reply(200, 'OK', 'Session: 1234\r\n');
          const t = transport;
          if (!t || sim.mode === 'none' || (t.tcp && sim.mode === 'silent')) continue;
          timer = setInterval(() => {
            const p = rtpPacket();
            if (t.tcp) {
              const h = Buffer.from([0x24, 0, 0, p.length]);
              if (!sock.destroyed) sock.write(Buffer.concat([h, p]));
            } else if (udp.has(t.out)) t.out.send(p, t.port, '127.0.0.1', () => {});
          }, 40);
          timers.add(timer);
        } else {
          stopMedia();
          reply(200, 'OK');
        }
      }
    });
  });

  // ---------- ONVIF ----------
  const envelope = (body) =>
    `<?xml version="1.0" encoding="UTF-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://www.w3.org/2003/05/soap-envelope" xmlns:tds="http://www.onvif.org/ver10/device/wsdl" xmlns:trt="http://www.onvif.org/ver10/media/wsdl" xmlns:tptz="http://www.onvif.org/ver20/ptz/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema"><SOAP-ENV:Body>${body}</SOAP-ENV:Body></SOAP-ENV:Envelope>`;
  const profile = (n, w, h) =>
    `<trt:Profiles token="IPCProfilesToken${n}" fixed="true"><tt:Name>IPCProfiles${n}</tt:Name><tt:VideoEncoderConfiguration token="v${n}"><tt:Encoding>H264</tt:Encoding><tt:Resolution><tt:Width>${w}</tt:Width><tt:Height>${h}</tt:Height></tt:Resolution><tt:RateControl><tt:FrameRateLimit>15</tt:FrameRateLimit></tt:RateControl></tt:VideoEncoderConfiguration><tt:PTZConfiguration token="ptz"><tt:Name>ptz</tt:Name></tt:PTZConfiguration></trt:Profiles>`;
  const authOk = (xml) => {
    const get = (n) => new RegExp(`<ws(?:se|u):${n}(?:\\s[^>]*)?>([^<]*)<`).exec(xml)?.[1];
    const nonce = get('Nonce');
    if (!nonce) return false;
    const digest = crypto.createHash('sha1').update(Buffer.concat([Buffer.from(nonce, 'base64'), Buffer.from(get('Created') + password)])).digest('base64');
    return get('Username') === username && get('Password') === digest;
  };
  const onvif = http.createServer((req, res) => {
    let xml = '';
    req.on('data', (c) => (xml += c));
    req.on('end', () => {
      const op = /<(?:\w+:)?Body[^>]*>\s*<(?:\w+:)?(\w+)/.exec(xml)?.[1] ?? '?';
      sim.ops.push({ op, t: Date.now(), path: req.url, xml });
      if (cut.includes(op)) return req.socket.destroy();
      const send = (code, body) => res.writeHead(code, { 'Content-Type': 'application/soap+xml' }).end(envelope(body));
      if (onvifAuth && !authOk(xml))
        return send(400, '<SOAP-ENV:Fault><SOAP-ENV:Code><SOAP-ENV:Value>SOAP-ENV:Sender</SOAP-ENV:Value><SOAP-ENV:Subcode><SOAP-ENV:Value>ter:NotAuthorized</SOAP-ENV:Value></SOAP-ENV:Subcode></SOAP-ENV:Code></SOAP-ENV:Fault>');
      const rtspUri = (p) => `rtsp://${OTHER_IP}:${sim.rtspPort}${p}`;
      if (op === 'GetDeviceInformation')
        return send(200, '<tds:GetDeviceInformationResponse><tds:Manufacturer>Technology</tds:Manufacturer><tds:Model>IPC</tds:Model><tds:FirmwareVersion>1.0</tds:FirmwareVersion><tds:SerialNumber>0001</tds:SerialNumber></tds:GetDeviceInformationResponse>');
      if (op === 'GetCapabilities')
        return send(200, `<tds:GetCapabilitiesResponse><tds:Capabilities><tt:Media><tt:XAddr>http://${OTHER_IP}:5000/onvif/ptz_service</tt:XAddr></tt:Media></tds:Capabilities></tds:GetCapabilitiesResponse>`);
      if (op === 'GetProfiles') return send(200, `<trt:GetProfilesResponse>${profile(0, 2304, 1296)}${profile(1, 640, 360)}</trt:GetProfilesResponse>`);
      if (op === 'GetStreamUri')
        return send(200, `<trt:GetStreamUriResponse><trt:MediaUri><tt:Uri>${rtspUri(xml.includes('IPCProfilesToken1') ? '/onvif2' : '/onvif1')}</tt:Uri></trt:MediaUri></trt:GetStreamUriResponse>`);
      return send(200, `<tptz:${op}Response/>`);
    });
  });

  const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
  sim.rtspPort = await listen(rtsp);
  sim.port = await listen(onvif);
  sim.close = () => {
    for (const t of timers) clearInterval(t);
    for (const s of sockets) s.destroy();
    rtsp.close();
    onvif.closeAllConnections();
    onvif.close();
  };
  return sim;
}
