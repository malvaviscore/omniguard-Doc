// Rutas y constantes compartidas del simulador.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// SIM_DATA_DIR / SIM_RTSP_PORT / SIM_MEDIAMTX_API_PORT / SIM_ONVIF_PORT_START: solo para pruebas (segunda instancia aislada).
export const DATA = process.env.SIM_DATA_DIR ? path.resolve(process.env.SIM_DATA_DIR) : path.join(ROOT, 'data');
export const BIN = path.join(ROOT, 'bin');
export const VIDEOS = path.join(DATA, 'videos');
export const SNAPSHOTS = path.join(DATA, 'snapshots');
export const CACHE = path.join(DATA, 'cache');
export const LOGS = path.join(DATA, 'logs');
export const CONFIG_FILE = path.join(DATA, 'config.json');
export const PIDS_FILE = path.join(DATA, 'pids.json');
export const SIM_PID_FILE = path.join(DATA, 'sim.pid');
export const MEDIAMTX_EXE = path.join(BIN, 'mediamtx', 'mediamtx.exe');
export const MEDIAMTX_YML = path.join(DATA, 'mediamtx-sim.yml');
export const PUBLIC = path.join(ROOT, 'public');
export const PTZ_DIR = path.join(DATA, 'ptz');

export const UI_PORT = Number(process.env.SIM_UI_PORT) || 8099;
export const RTSP_PORT = Number(process.env.SIM_RTSP_PORT) || 8654;
export const MEDIAMTX_API_PORT = Number(process.env.SIM_MEDIAMTX_API_PORT) || 9897;
export const ONVIF_PORT_START = Number(process.env.SIM_ONVIF_PORT_START) || 8201;
export const WSD_PORT = 3702;
// Puertos que usa el servidor de OmniGuard: nunca se asignan a una cámara.
export const PUERTOS_RESERVADOS = new Set([
  3000, 3100, 1883, 8883, 8554, 8889, 8189, 9997, UI_PORT, RTSP_PORT, MEDIAMTX_API_PORT, WSD_PORT,
]);

export const EXT_VIDEO = new Set(['.mp4', '.mkv', '.avi', '.mov']);

export function asegurarCarpetas() {
  for (const d of [DATA, VIDEOS, SNAPSHOTS, LOGS, PTZ_DIR, CACHE]) fs.mkdirSync(d, { recursive: true });
}

export function log(...args) {
  const t = new Date().toTimeString().slice(0, 8);
  console.log(`[${t}]`, ...args);
}
