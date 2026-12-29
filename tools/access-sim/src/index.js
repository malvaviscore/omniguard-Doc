// Simulador de dispositivos de control de acceso para OmniGuard (UI web local + API + SSE).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { SimDevice } from './device.js';
import { VirtualDesfireCard } from './desfire-card.js';
import { cargar, guardar, validarDispositivo, nuevoDispositivoBase, tipoDefaults, PUBLIC, UI_PORT, DATA, log } from './config.js';

const devices = new Map();
const clientesSSE = new Set();

// ---------- tarjetas virtuales DESFire (persistentes en <datos>/cards/<id>.json) ----------
const CARDS_DIR = path.join(DATA, 'cards');
const cards = new Map(); // id -> VirtualDesfireCard
const placed = new Map(); // id de tarjeta -> id de dispositivo del simulador
const guardando = new Map();

function guardarTarjeta(card) {
  clearTimeout(guardando.get(card.id));
  guardando.set(card.id, setTimeout(() => {
    guardando.delete(card.id);
    try {
      fs.mkdirSync(CARDS_DIR, { recursive: true });
      const f = path.join(CARDS_DIR, `${card.id}.json`);
      fs.writeFileSync(`${f}.tmp`, JSON.stringify({ ...card.s, placedOn: placed.get(card.id) ?? null }), 'utf8');
      fs.renameSync(`${f}.tmp`, f);
    } catch (e) {
      log('No se pudo guardar la tarjeta:', e.message);
    }
    enviarSSE('cards', vistaTarjetas());
  }, 100));
}
function registrarTarjeta(card) {
  card.onChange = guardarTarjeta;
  cards.set(card.id, card);
}
function vistaTarjetas() {
  return [...cards.values()].map((c) => {
    const devId = placed.get(c.id);
    return { ...c.summary(), placedOn: devId ?? null, placedOnName: devId ? (devices.get(devId)?.cfg.name ?? null) : null };
  });
}
try {
  for (const f of fs.existsSync(CARDS_DIR) ? fs.readdirSync(CARDS_DIR) : []) {
    if (!f.endsWith('.json')) continue;
    try {
      const { placedOn, ...state } = JSON.parse(fs.readFileSync(path.join(CARDS_DIR, f), 'utf8'));
      const card = new VirtualDesfireCard(state);
      registrarTarjeta(card);
      if (placedOn) placed.set(card.id, placedOn);
    } catch (e) {
      log(`Tarjeta ${f} descartada:`, e.message);
    }
  }
} catch (e) {
  log('No se pudieron leer las tarjetas:', e.message);
}

function persistir() {
  guardar([...devices.values()].map((d) => ({ id: d.cfg.id, ...d.cfg })));
}

// Difusión a la UI, agrupada para no saturar con ráfagas de cambios.
const pendientes = new Set();
let difusionTimer = null;
function difundir(dev) {
  pendientes.add(dev.cfg.id);
  if (difusionTimer) return;
  difusionTimer = setTimeout(() => {
    difusionTimer = null;
    for (const id of pendientes) {
      const d = devices.get(id);
      if (d) enviarSSE('device', d.vista());
    }
    pendientes.clear();
  }, 50);
}
function enviarSSE(evento, datos) {
  const msg = `event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`;
  for (const res of clientesSSE) res.write(msg);
}

function agregar(cfg) {
  const dev = new SimDevice(cfg);
  dev.on('change', difundir);
  devices.set(cfg.id, dev);
  return dev;
}

for (const cfg of cargar()) agregar(cfg);
if (devices.size) persistir(); // guarda la configuración migrada
for (const [cardId, devId] of placed) {
  const dev = devices.get(devId);
  if (dev) dev.colocarTarjeta(cards.get(cardId));
  else placed.delete(cardId);
}
for (const dev of devices.values()) if (dev.cfg.autoConnect) dev.conectar();

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function leerCuerpo(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const partes = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 64 * 1024) {
        reject(Object.assign(new Error('Cuerpo demasiado grande'), { status: 413 }));
        req.destroy();
        return;
      }
      partes.push(c);
    });
    req.on('end', () => {
      if (!partes.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(partes).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('JSON inválido'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

// Protección contra DNS rebinding / CSRF: solo hosts locales y, si hay Origin, que sea local.
const HOST_OK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
function origenValido(req) {
  if (!HOST_OK.test(req.headers.host || '')) return false;
  const o = req.headers.origin;
  if (o) {
    try {
      const u = new URL(o);
      if (!HOST_OK.test(u.host)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

const err = (status, message) => Object.assign(new Error(message), { status });
const validar = (body, previo) => {
  try {
    return validarDispositivo(body, previo);
  } catch (e) {
    throw err(400, e.message);
  }
};

async function api(req, res, partes) {
  // partes: ['devices', id?, accion?]
  if (partes[0] === 'events' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`event: init\ndata: ${JSON.stringify([...devices.values()].map((d) => d.vista()))}\n\n`);
    res.write(`event: cards\ndata: ${JSON.stringify(vistaTarjetas())}\n\n`);
    clientesSSE.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => {
      clearInterval(ping);
      clientesSSE.delete(res);
    });
    return;
  }
  if (partes[0] === 'defaults' && req.method === 'GET') {
    return json(res, 200, { base: { ...nuevoDispositivoBase(), password: undefined }, porTipo: { reader: tipoDefaults('reader'), controller: tipoDefaults('controller'), io: tipoDefaults('io') } });
  }
  // Control del propio simulador: detener o reiniciar (el .cmd vuelve a lanzarlo al salir con código 75).
  if (partes[0] === 'system' && req.method === 'POST' && (partes[1] === 'stop' || partes[1] === 'restart')) {
    const reiniciar = partes[1] === 'restart';
    json(res, 200, { ok: true, action: partes[1] });
    log(reiniciar ? 'Reinicio pedido desde la interfaz.' : 'Detención pedida desde la interfaz.');
    enviarSSE('system', { action: partes[1] });
    setTimeout(() => salir(reiniciar ? EXIT_RESTART : 0), 300);
    return;
  }
  // Tarjetas virtuales DESFire: GET /api/cards, POST /api/cards {name,randomUid}, DELETE /api/cards/:id,
  // POST /api/cards/:id/place {deviceId} | remove | reset
  if (partes[0] === 'cards') {
    const [, cid, cacc] = partes;
    if (!cid) {
      if (req.method === 'GET') return json(res, 200, vistaTarjetas());
      if (req.method === 'POST') {
        const b = await leerCuerpo(req);
        const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 60) : `Tarjeta ${cards.size + 1}`;
        const card = new VirtualDesfireCard(VirtualDesfireCard.blank(name));
        registrarTarjeta(card);
        guardarTarjeta(card);
        return json(res, 201, card.summary());
      }
      throw err(405, 'Método no permitido');
    }
    const card = cards.get(cid);
    if (!card) throw err(404, 'Tarjeta inexistente');
    if (!cacc && req.method === 'DELETE') {
      for (const d of devices.values()) if (d.card === card) d.colocarTarjeta(null);
      placed.delete(cid);
      cards.delete(cid);
      clearTimeout(guardando.get(cid));
      fs.rmSync(path.join(CARDS_DIR, `${cid}.json`), { force: true });
      enviarSSE('cards', vistaTarjetas());
      return json(res, 200, { ok: true });
    }
    if (req.method !== 'POST') throw err(405, 'Método no permitido');
    const b = await leerCuerpo(req);
    const retirar = () => {
      for (const d of devices.values()) if (d.card === card) d.colocarTarjeta(null);
      placed.delete(cid);
    };
    if (cacc === 'place') {
      const dev = devices.get(b.deviceId);
      if (!dev) throw err(404, 'Dispositivo inexistente');
      if (dev.card && dev.card !== card) dev.colocarTarjeta(null);
      retirar();
      placed.set(cid, dev.cfg.id);
      dev.colocarTarjeta(card);
    } else if (cacc === 'remove') retirar();
    else if (cacc === 'reset') {
      // Vuelve a "en blanco" (claves de fábrica, sin aplicaciones) conservando id, nombre y UID.
      const fresh = VirtualDesfireCard.blank(card.s.name);
      Object.assign(card.s, { picc: fresh.picc, apps: fresh.apps, randomUid: false });
      card.resetSession();
    } else throw err(404, 'Acción desconocida');
    guardarTarjeta(card);
    enviarSSE('cards', vistaTarjetas());
    return json(res, 200, card.summary());
  }
  if (partes[0] !== 'devices') throw err(404, 'No encontrado');
  const [, id, accion] = partes;

  if (!id) {
    if (req.method === 'GET') return json(res, 200, [...devices.values()].map((d) => d.vista()));
    if (req.method === 'POST') {
      const cfg = { id: crypto.randomUUID(), ...validar(await leerCuerpo(req)) };
      const dev = agregar(cfg);
      persistir();
      difundir(dev);
      return json(res, 201, dev.vista());
    }
    throw err(405, 'Método no permitido');
  }

  const dev = devices.get(id);
  if (!dev) throw err(404, 'Dispositivo inexistente');

  if (!accion) {
    if (req.method === 'GET') return json(res, 200, dev.vista());
    if (req.method === 'PUT') {
      const cfg = { id, ...validar(await leerCuerpo(req), dev.cfg) };
      dev.actualizarConfig(cfg);
      persistir();
      return json(res, 200, dev.vista());
    }
    if (req.method === 'DELETE') {
      dev.desconectar();
      dev.removeAllListeners();
      devices.delete(id);
      for (const [cid, did] of placed) if (did === id) placed.delete(cid);
      enviarSSE('cards', vistaTarjetas());
      persistir();
      enviarSSE('removed', { id });
      return json(res, 200, { ok: true });
    }
    throw err(405, 'Método no permitido');
  }

  if (req.method !== 'POST') throw err(405, 'Método no permitido');
  const body = await leerCuerpo(req);
  switch (accion) {
    case 'connect':
      dev.conectar();
      break;
    case 'disconnect':
      dev.desconectar();
      break;
    case 'alarm':
      if (typeof body.on !== 'boolean') throw err(400, 'Falta "on" (booleano)');
      dev.setAlarma(body.on);
      break;
    case 'input':
      if (typeof body.state !== 'boolean') throw err(400, 'Falta "state" (booleano)');
      try { dev.setEntrada(body.input, body.state); } catch (e) { throw err(400, e.message); }
      break;
    case 'press':
      try { dev.pulsarEntrada(body.input); } catch (e) { throw err(400, e.message); }
      break;
    case 'present': {
      // Body opcional {cardId}: coloca esa tarjeta en el lector de este dispositivo (si no está ya) y la presenta.
      try {
        if (body.cardId !== undefined && body.cardId !== null) {
          const card = cards.get(body.cardId);
          if (!card) throw new Error('Tarjeta inexistente');
          if (dev.state !== 'connected') throw new Error('Conectá el dispositivo para presentar la tarjeta');
          if (dev.card !== card || placed.get(card.id) !== dev.cfg.id) {
            if (dev.card && dev.card !== card) dev.colocarTarjeta(null);
            for (const d of devices.values()) if (d.card === card) d.colocarTarjeta(null);
            placed.set(card.id, dev.cfg.id);
            dev.colocarTarjeta(card);
            guardarTarjeta(card);
            enviarSSE('cards', vistaTarjetas());
          }
        }
        dev.presentarTarjeta();
      } catch (e) { throw err(400, e.message); }
      break;
    }
    case 'present-unknown':
      try { dev.presentarDesconocida(); } catch (e) { throw err(400, e.message); }
      break;
    case 'scenario':
      try { dev.escenario(body.name, body.input); } catch (e) { throw err(400, e.message); }
      break;
    case 'duplicate': {
      const { id: _id, ...copia } = dev.cfg;
      const cfg = { id: crypto.randomUUID(), ...copia, name: `${copia.name} (copia)`.slice(0, 60), autoConnect: false };
      const nuevo = agregar(cfg);
      persistir();
      difundir(nuevo);
      return json(res, 201, nuevo.vista());
    }
    default:
      throw err(404, 'Acción desconocida');
  }
  return json(res, 200, dev.vista());
}

function estatico(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  rel = path.normalize(decodeURIComponent(rel)).replace(/^([/\\])+/, '');
  const file = path.join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('No encontrado');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    if (!origenValido(req)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Acceso denegado');
    }
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      return await api(req, res, url.pathname.slice(5).split('/').filter(Boolean));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      return res.end();
    }
    estatico(req, res, url.pathname);
  } catch (e) {
    if (!res.headersSent) json(res, e.status || 500, { error: e.message || 'Error interno' });
    else res.end();
    if (!e.status) log('Error:', e.message);
  }
});

server.listen(UI_PORT, '127.0.0.1', () => {
  log(`Simulador de control de acceso en http://127.0.0.1:${UI_PORT}  (datos en ${DATA})`);
});
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `El puerto ${UI_PORT} ya está en uso (ACCESS_SIM_PORT).` : e.message);
  process.exit(1);
});

// Código de salida que el .cmd interpreta como "volver a iniciar".
const EXIT_RESTART = 75;

function salir(code = 0) {
  for (const d of devices.values()) d.desconectar();
  for (const r of clientesSSE) r.end();
  server.close();
  // Pequeña espera para que los DISCONNECT de MQTT salgan antes de terminar.
  setTimeout(() => process.exit(code), 200);
}
process.on('SIGINT', () => salir(0));
process.on('SIGTERM', () => salir(0));
