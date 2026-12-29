import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKey, normalizeKey } from './sign.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function readVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8')).version;
  } catch {
    return 'desconocida';
  }
}

const strip = (u) => String(u).replace(/\/+$/, '');

/**
 * Configuración del agente (variables de entorno):
 *   NVR_PORT (9810)            puerto del agente            NVR_BIND (0.0.0.0)   dirección de escucha
 *   NVR_DATA_DIR               clave, estado y logs         NVR_RECORDINGS_DIR   carpeta de grabación
 *   NVR_MEDIAMTX_API (http://127.0.0.1:9997)   API de control de MediaMTX (solo loopback)
 *   NVR_MEDIAMTX_WEBRTC (http://127.0.0.1:8889)  WebRTC (WHEP) de MediaMTX
 *   NVR_MEDIAMTX_PLAYBACK (http://127.0.0.1:9996)  reproducción de MediaMTX
 *   NVR_KEY                    (solo pruebas) clave fija; normalmente se genera y guarda en <datos>/agent.json
 */
export function loadConfig(env = process.env) {
  const win = process.platform === 'win32';
  const dataDir = path.resolve(env.NVR_DATA_DIR || (win ? path.join(env.ProgramData || 'C:\\ProgramData', 'OmniGuardNVR') : '/var/lib/omniguard-nvr'));
  return {
    port: Number(env.NVR_PORT || 9810),
    bind: env.NVR_BIND || '0.0.0.0',
    dataDir,
    recordingsDir: path.resolve(env.NVR_RECORDINGS_DIR || path.join(dataDir, 'recordings')),
    mediamtxApi: strip(env.NVR_MEDIAMTX_API || 'http://127.0.0.1:9997'),
    mediamtxWebrtc: strip(env.NVR_MEDIAMTX_WEBRTC || 'http://127.0.0.1:8889'),
    mediamtxPlayback: strip(env.NVR_MEDIAMTX_PLAYBACK || 'http://127.0.0.1:9996'),
    keyOverride: env.NVR_KEY ? normalizeKey(env.NVR_KEY) : null,
    reconcileMs: Number(env.NVR_RECONCILE_MS || 30_000),
    janitorMs: Number(env.NVR_JANITOR_MS || 3_600_000),
    hostname: os.hostname(),
  };
}

const keyFile = (dataDir) => path.join(dataDir, 'agent.json');

/** Lee la clave de emparejamiento; si no existe la genera (primer arranque) y la guarda con permisos restringidos. */
export function loadOrCreateKey(cfg) {
  if (cfg.keyOverride) return { key: cfg.keyOverride, created: false };
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const f = keyFile(cfg.dataDir);
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const k = normalizeKey(j.key);
    if (k.length >= 16) return { key: k, created: false };
  } catch {
    /* no existe o está dañado: se genera una nueva */
  }
  const key = generateKey();
  fs.writeFileSync(f, JSON.stringify({ key, createdAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
  return { key, created: true };
}

/** Solo lectura: la clave guardada (para --show-key) o null. */
export function readKey(cfg) {
  if (cfg.keyOverride) return cfg.keyOverride;
  try {
    const k = normalizeKey(JSON.parse(fs.readFileSync(keyFile(cfg.dataDir), 'utf8')).key);
    return k.length >= 16 ? k : null;
  } catch {
    return null;
  }
}
