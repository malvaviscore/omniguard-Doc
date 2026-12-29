// MediaMTX propio del simulador (RTSP en 8654, autenticación interna).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  DATA, LOGS, MEDIAMTX_EXE, MEDIAMTX_YML, RTSP_PORT, MEDIAMTX_API_PORT, log,
} from './paths.js';
import { registrarHijo, olvidarHijo } from './children.js';
import { subPathDe } from './media.js';

const q = (s) => JSON.stringify(String(s));

export function generarYml(camaras) {
  const L = [
    'logLevel: info',
    'logDestinations: [stdout]',
    'api: yes',
    `apiAddress: 127.0.0.1:${MEDIAMTX_API_PORT}`,
    'metrics: no',
    'pprof: no',
    'playback: no',
    'rtsp: yes',
    `rtspAddress: :${RTSP_PORT}`,
    'rtspTransports: [tcp]',
    'rtmp: no',
    'hls: no',
    'webrtc: no',
    'srt: no',
    'moq: no',
    'authMethod: internal',
    'authInternalUsers:',
    '  - user: any',
    "    pass: ''",
    "    ips: ['127.0.0.1', '::1']",
    '    permissions:',
    '      - action: publish',
    '      - action: api',
  ];
  for (const c of camaras) {
    L.push(
      `  - user: ${q(c.username)}`,
      `    pass: ${q(c.password)}`,
      '    ips: []',
      '    permissions:',
      '      - action: read',
      `        path: ${q(c.rtspPath)}`,
      '      - action: read',
      `        path: ${q(subPathDe(c.rtspPath))}`,
    );
  }
  L.push('paths:', '  all_others:', '');
  return L.join('\n');
}

let proc = null;
let estado = { running: false, error: null, tail: [] };

export function estadoMediamtx() {
  return { exists: fs.existsSync(MEDIAMTX_EXE), running: estado.running, error: estado.error };
}

export function escribirConfig(camaras) {
  fs.writeFileSync(MEDIAMTX_YML, generarYml(camaras));
}

export function iniciarMediamtx(camaras) {
  if (!fs.existsSync(MEDIAMTX_EXE)) {
    estado.error = 'Falta bin\\mediamtx\\mediamtx.exe. Ejecute scripts\\descargar-mediamtx.ps1';
    return;
  }
  escribirConfig(camaras);
  const logStream = fs.createWriteStream(path.join(LOGS, 'mediamtx.log'), { flags: 'a' });
  estado = { running: true, error: null, tail: [] };
  proc = spawn(MEDIAMTX_EXE, [MEDIAMTX_YML], { cwd: DATA, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  registrarHijo(proc.pid, 'mediamtx.exe');
  const captar = (d) => {
    logStream.write(d);
    estado.tail.push(...d.toString().split(/\r?\n/).filter(Boolean));
    estado.tail = estado.tail.slice(-8);
  };
  proc.stdout.on('data', captar);
  proc.stderr.on('data', captar);
  const mio = proc;
  proc.on('exit', (code) => {
    olvidarHijo(mio.pid);
    logStream.end();
    if (proc === mio) {
      proc = null;
      estado.running = false;
      estado.error = `MediaMTX terminó (código ${code}). ${estado.tail.slice(-2).join(' | ')}`;
      log(estado.error);
    }
  });
  proc.on('error', (e) => {
    estado.running = false;
    estado.error = 'No se pudo lanzar MediaMTX: ' + e.message;
  });
}

export function detenerMediamtx() {
  const p = proc;
  proc = null;
  estado.running = false;
  if (p) {
    try {
      p.kill();
    } catch {
      /* nada */
    }
  }
}
