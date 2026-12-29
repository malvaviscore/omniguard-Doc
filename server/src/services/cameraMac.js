// Dirección MAC de las cámaras (1.25.4). Se busca en la tabla ARP del servidor (misma red, sin tocar la cámara) y, si no
// está, por ONVIF (GetNetworkInterfaces). Es un dato informativo: cualquier fallo deja la MAC como estaba.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import dns from 'node:dns/promises';
import { db } from '../db.js';
import { emitConfig } from '../realtime.js';
import { newOnvif, passwordOf, withTimeout } from './video.js';

const RETRY_MS = 6 * 60 * 60_000; // cámara sin MAC conocida (p. ej. detrás de un router): no insistir antes de esto
const PER_CYCLE = 5;

/** 'AA:BB:CC:DD:EE:FF' o null (vacía, incompleta, ceros, difusión o multidifusión). */
export function normMac(v) {
  const h = String(v ?? '').replace(/[:\-.\s]/g, '').toUpperCase();
  if (!/^[0-9A-F]{12}$/.test(h) || /^0+$/.test(h) || parseInt(h.slice(0, 2), 16) & 1) return null;
  return h.match(/../g).join(':');
}

/** MAC de `ip` en la salida de `arp -a` (Windows) o en /proc/net/arp (Linux). */
export function macFromArp(text, ip) {
  for (const line of String(text).split(/\r?\n/)) {
    const w = line.trim().split(/\s+/);
    if (w[0] !== ip) continue;
    const mac = w.slice(1).map((x) => (/[:-]/.test(x) ? normMac(x) : null)).find(Boolean);
    if (mac) return mac;
  }
  return null;
}

/** MAC de la interfaz ONVIF que tiene esa IP; si ninguna la informa, la única que haya. */
export function macFromInterfaces(list, ip) {
  const found = (list ?? [])
    .map((i) => ({ mac: normMac(i?.info?.hwAddress), ips: JSON.stringify(i?.IPv4 ?? i?.iPv4 ?? i?.ipv4 ?? '') }))
    .filter((i) => i.mac);
  return (found.find((i) => i.ips.includes(`"${ip}"`)) ?? (found.length === 1 ? found[0] : null))?.mac ?? null;
}

async function ipv4Of(host) {
  if (net.isIPv4(host)) return host;
  return (await dns.lookup(host, { family: 4 })).address;
}

async function arpMac(ip) {
  if (process.platform !== 'win32') return macFromArp(await fs.readFile('/proc/net/arp', 'utf8'), ip);
  const exe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'arp.exe');
  return new Promise((resolve) => {
    execFile(exe, ['-a', ip], { timeout: 5000, windowsHide: true, encoding: 'latin1' }, (e, out) => resolve(macFromArp(out ?? '', ip)));
  });
}

async function onvifMac(row, ip) {
  const cam = newOnvif({ host: row.host, port: row.onvif_port || row.port, username: row.username, password: passwordOf(row) });
  try {
    await withTimeout(cam.connect(), 15000, 'conexión ONVIF');
    return macFromInterfaces(await withTimeout(cam.device.getNetworkInterfaces(), 10000, 'interfaces de red'), ip);
  } finally {
    try {
      await cam.close?.();
    } catch {
      /* ignorar */
    }
  }
}

/** Busca y guarda la MAC de una cámara. `onvif` false: solo la tabla ARP. Devuelve la MAC o null. Nunca lanza. */
export async function learnMac(id, { onvif = true, arp = arpMac, viaOnvif = onvifMac } = {}) {
  try {
    const row = db.prepare('SELECT * FROM cameras WHERE id = ?').get(id);
    if (!row) return null;
    const ip = await ipv4Of(row.host);
    if (ip.startsWith('127.')) return null;
    let mac = await arp(ip).catch(() => null);
    if (!mac && onvif && row.protocol === 'onvif') mac = await viaOnvif(row, ip);
    // Si mientras tanto le cambiaron la dirección, el dato es de otro equipo.
    if (mac && db.prepare('UPDATE cameras SET mac = ? WHERE id = ? AND host = ? AND mac IS NOT ?').run(mac, id, row.host, mac).changes)
      emitConfig({ module: 'video', entity: 'camera', id, action: 'updated', by: null });
    return mac;
  } catch {
    return null;
  }
}

/** Completa de a pocas las cámaras en línea que no tienen MAC (incluye las cargadas con versiones anteriores). */
export function createMacFiller({ learn = learnMac, clock = Date.now } = {}) {
  const tried = new Map(); // `${id}|${host}` -> cuándo
  let running = false;
  return async function fill() {
    if (running) return;
    running = true;
    try {
      const pending = db
        .prepare(`SELECT id, host FROM cameras WHERE mac IS NULL AND status = 'online' ORDER BY id`)
        .all()
        .filter((c) => !(clock() - tried.get(`${c.id}|${c.host}`) < RETRY_MS))
        .slice(0, PER_CYCLE);
      for (const c of pending) {
        tried.set(`${c.id}|${c.host}`, clock());
        await learn(c.id);
      }
    } finally {
      running = false;
    }
  };
}
