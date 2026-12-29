// WS-Discovery: responde Probe con un ProbeMatches unicast por cámara en ejecución.
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import { WSD_PORT, log } from './paths.js';
import { ipv4Locales, esIpLocal, ipLocalEnSubred } from './net.js';
import { scopesDe, esc } from './onvif.js';

const GRUPO = '239.255.255.250';
let sock = null;
const estado = { ok: false, error: null };

export const estadoDiscovery = () => ({ ...estado });

const tag = (xml, n) => {
  const m = xml.match(new RegExp(`<(?:[\\w.-]+:)?${n}(?:\\s[^>]*)?>([^<]*)<`, 'i'));
  return m ? m[1].trim() : null;
};

function construir(cam, relatesTo, ip) {
  const x = `http://${ip}:${cam.onvifPort}/onvif/device_service`;
  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:wsa="http://schemas.xmlsoap.org/ws/2004/08/addressing" xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery" xmlns:dn="http://www.onvif.org/ver10/network/wsdl" xmlns:tds="http://www.onvif.org/ver10/device/wsdl">` +
      `<s:Header><wsa:MessageID>urn:uuid:${crypto.randomUUID()}</wsa:MessageID>` +
      (relatesTo ? `<wsa:RelatesTo>${esc(relatesTo)}</wsa:RelatesTo>` : '') +
      `<wsa:To>http://schemas.xmlsoap.org/ws/2004/08/addressing/role/anonymous</wsa:To>` +
      `<wsa:Action>http://schemas.xmlsoap.org/ws/2005/04/discovery/ProbeMatches</wsa:Action></s:Header>` +
      `<s:Body><d:ProbeMatches><d:ProbeMatch><wsa:EndpointReference><wsa:Address>urn:uuid:${esc(cam.uuid)}</wsa:Address></wsa:EndpointReference>` +
      `<d:Types>dn:NetworkVideoTransmitter tds:Device</d:Types><d:Scopes>${esc(scopesDe(cam).join(' '))}</d:Scopes>` +
      `<d:XAddrs>${esc(x)}</d:XAddrs><d:MetadataVersion>1</d:MetadataVersion></d:ProbeMatch></d:ProbeMatches></s:Body></s:Envelope>`,
  );
}

export function iniciarDiscovery(getCamarasActivas, getIpAnuncio) {
  sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  sock.on('error', (e) => {
    estado.ok = false;
    estado.error = `Discovery no disponible: agregue la cámara manualmente (${e.code || e.message})`;
    log(estado.error);
    try {
      sock.close();
    } catch {
      /* nada */
    }
  });
  sock.on('message', (msg, rinfo) => {
    try {
      const xml = msg.toString('utf8');
      if (!/<(?:[\w.-]+:)?Probe[\s>/]/i.test(xml)) return;
      const tipos = (tag(xml, 'Types') || '').split(/\s+/).filter(Boolean).map((t) => t.replace(/^.*:/, ''));
      if (tipos.length && !tipos.includes('Device') && !tipos.includes('NetworkVideoTransmitter')) return;
      const id = tag(xml, 'MessageID');
      const ip = esIpLocal(rinfo.address) ? rinfo.address : ipLocalEnSubred(rinfo.address) || getIpAnuncio();
      for (const cam of getCamarasActivas()) {
        const buf = construir(cam, id, ip);
        sock.send(buf, rinfo.port, rinfo.address);
      }
    } catch (e) {
      log('[discovery] error:', e.message);
    }
  });
  sock.bind(WSD_PORT, '0.0.0.0', () => {
    for (const i of ipv4Locales()) {
      try {
        sock.addMembership(GRUPO, i.address);
      } catch {
        /* interfaz sin multicast */
      }
    }
    try {
      sock.setMulticastLoopback(true);
    } catch {
      /* nada */
    }
    estado.ok = true;
    estado.error = null;
    log(`WS-Discovery escuchando en UDP ${WSD_PORT}`);
  });
}

export function detenerDiscovery() {
  try {
    sock?.close();
  } catch {
    /* nada */
  }
  sock = null;
}
