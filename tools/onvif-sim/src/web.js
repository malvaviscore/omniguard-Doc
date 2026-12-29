// UI web (solo localhost) y API JSON del simulador.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { PUBLIC, VIDEOS, SNAPSHOTS, UI_PORT, EXT_VIDEO, RTSP_PORT, WSD_PORT, log } from './paths.js';
import { herramientas } from './media.js';
import { estadoDiscovery } from './discovery.js';
import { ipDeAnuncio, ipsLan } from './net.js';

const MAX_VIDEO = 8 * 1024 ** 3;
const ESTATICOS = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};

function json(res, codigo, obj) {
  const b = JSON.stringify(obj);
  res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(b) });
  res.end(b);
}

function leerJson(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const partes = [];
    req.on('data', (c) => {
      total += c.length;
      if (total > 65536) {
        reject(new Error('Cuerpo demasiado grande'));
        req.destroy();
      } else partes.push(c);
    });
    req.on('end', () => {
      try {
        resolve(partes.length ? JSON.parse(Buffer.concat(partes).toString('utf8')) : {});
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

function sanearNombre(n) {
  let b = path.basename(decodeURIComponent(n)).replace(/[^\w.\- ()áéíóúñÁÉÍÓÚÑ]/g, '_').replace(/^\.+/, '');
  return b.slice(-120);
}

function listarVideos(mgr) {
  try {
    return fs.readdirSync(VIDEOS)
      .filter((f) => EXT_VIDEO.has(path.extname(f).toLowerCase()))
      .map((f) => {
        const abs = path.join(VIDEOS, f);
        return { name: f, size: fs.statSync(abs).size, enUso: mgr.videoEnUso(abs) };
      });
  } catch {
    return [];
  }
}

export function iniciarWeb(mgr, cfg, getMediamtx) {
  const hostsOk = new Set([`localhost:${UI_PORT}`, `127.0.0.1:${UI_PORT}`, `[::1]:${UI_PORT}`]);

  const server = http.createServer(async (req, res) => {
    try {
      if (!hostsOk.has((req.headers.host || '').toLowerCase())) {
        res.writeHead(403);
        return res.end('Host no permitido');
      }
      const url = new URL(req.url, 'http://x');
      const ruta = url.pathname;
      const cambia = !['GET', 'HEAD'].includes(req.method);
      if (cambia && req.headers['x-sim'] !== '1') return json(res, 403, { error: 'Falta cabecera X-Sim' });

      if (req.method === 'GET' && ESTATICOS[ruta]) {
        const [f, tipo] = ESTATICOS[ruta];
        const data = fs.readFileSync(path.join(PUBLIC, f));
        res.writeHead(200, { 'Content-Type': tipo, 'Cache-Control': 'no-store' });
        return res.end(data);
      }

      if (ruta === '/api/state' && req.method === 'GET') {
        const h = herramientas();
        return json(res, 200, {
          uiPort: UI_PORT, rtspPort: RTSP_PORT,
          advertiseIp: ipDeAnuncio(cfg.settings), lanIps: ipsLan(),
          ffmpeg: { ok: !!(h.ffmpeg && h.ffprobe), path: h.ffmpeg },
          mediamtx: getMediamtx(),
          discovery: { ...estadoDiscovery(), port: WSD_PORT },
          cameras: mgr.estado(),
        });
      }

      if (ruta === '/api/videos' && req.method === 'GET') return json(res, 200, listarVideos(mgr));

      let m = ruta.match(/^\/api\/videos\/([^/]+)$/);
      if (m && req.method === 'PUT') {
        const ext = path.extname(sanearNombre(m[1])).toLowerCase();
        if (!EXT_VIDEO.has(ext)) return json(res, 400, { error: 'Extensión no permitida (mp4, mkv, avi, mov)' });
        const len = Number(req.headers['content-length'] || 0);
        if (len > MAX_VIDEO) return json(res, 413, { error: 'El archivo supera 8 GB' });
        let nombre = sanearNombre(m[1]);
        let destino = path.join(VIDEOS, nombre);
        for (let i = 1; fs.existsSync(destino); i++) {
          const e = path.extname(nombre);
          destino = path.join(VIDEOS, `${path.basename(nombre, e)}-${i}${e}`);
        }
        const tmp = destino + '.part';
        let bytes = 0;
        req.on('data', (c) => {
          bytes += c.length;
          if (bytes > MAX_VIDEO) req.destroy(new Error('límite'));
        });
        try {
          await pipeline(req, fs.createWriteStream(tmp));
          fs.renameSync(tmp, destino);
        } catch {
          fs.rm(tmp, () => {});
          if (!res.writableEnded) return json(res, 400, { error: 'Subida interrumpida o demasiado grande' });
          return;
        }
        return json(res, 200, { name: path.basename(destino) });
      }
      if (m && req.method === 'DELETE') {
        const abs = path.join(VIDEOS, sanearNombre(m[1]));
        if (!fs.existsSync(abs)) return json(res, 404, { error: 'No existe' });
        if (mgr.videoEnUso(abs)) return json(res, 409, { error: 'Una cámara usa este video' });
        fs.unlinkSync(abs);
        return json(res, 200, { ok: true });
      }

      if (ruta === '/api/cameras' && req.method === 'POST') {
        const cam = await mgr.crear(await leerJson(req));
        return json(res, 201, cam);
      }
      m = ruta.match(/^\/api\/cameras\/(\d+)(?:\/(start|stop|snapshot\.jpg))?$/);
      if (m) {
        const id = Number(m[1]);
        const acc = m[2];
        if (!mgr.buscar(id)) return json(res, 404, { error: 'No existe la cámara' });
        if (!acc && req.method === 'PUT') return json(res, 200, await mgr.actualizar(id, await leerJson(req)));
        if (!acc && req.method === 'DELETE') {
          await mgr.eliminar(id);
          return json(res, 200, { ok: true });
        }
        if (acc === 'start' && req.method === 'POST') {
          await mgr.iniciar(id);
          return json(res, 200, { ok: true });
        }
        if (acc === 'stop' && req.method === 'POST') {
          await mgr.detener(id);
          return json(res, 200, { ok: true });
        }
        if (acc === 'snapshot.jpg' && req.method === 'GET') {
          const f = path.join(SNAPSHOTS, `${id}.jpg`);
          if (!fs.existsSync(f)) {
            res.writeHead(404);
            return res.end();
          }
          const data = fs.readFileSync(f);
          res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
          return res.end(data);
        }
      }
      json(res, 404, { error: 'No encontrado' });
    } catch (e) {
      if (!res.headersSent) json(res, 400, { error: e.message });
    }
  });
  server.on('error', (e) => log(`UI web: ${e.message}`));
  server.listen(UI_PORT, '127.0.0.1', () => log(`UI: http://localhost:${UI_PORT}`));
  return server;
}
