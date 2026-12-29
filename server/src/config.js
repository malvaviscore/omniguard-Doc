import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(SERVER_ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

function loadSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = path.join(DATA_DIR, '.secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const s = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, s, { mode: 0o600 });
  return s;
}

/** Busca un programa en el PATH; '' si no está. */
const findInPath = (name) =>
  (process.env.PATH || '')
    .split(path.delimiter)
    .filter(Boolean)
    .map((dir) => path.join(dir, name))
    .find((file) => fs.existsSync(file)) ?? '';

/** FFmpeg para convertir video: FFMPEG_PATH, el incluido en el instalador de Windows o, en Linux, el del sistema. */
function findFfmpeg() {
  const env = process.env.FFMPEG_PATH;
  if (env) return /[\\/]/.test(env) ? env : findInPath(env) || env;
  const bundled = path.resolve(SERVER_ROOT, '..', '..', 'ffmpeg', 'ffmpeg.exe');
  if (fs.existsSync(bundled)) return bundled;
  return process.platform === 'win32' ? '' : findInPath('ffmpeg');
}

export const config = {
  httpPort: Number(process.env.PORT || 3000), // puerto de compatibilidad (escritorios, NVR, MediaMTX, scripts)
  // Puertos estándar: solo se abren si se definen (los fijan el instalador de Windows y el servicio de Linux).
  standardHttpPort: Number(process.env.HTTP_PORT || 0),
  httpsPort: Number(process.env.HTTPS_PORT || 0),
  httpsFallbackPort: Number(process.env.HTTPS_FALLBACK_PORT ?? 3443),
  mqttPort: Number(process.env.MQTT_PORT || 1883),
  mqttWsPort: Number(process.env.MQTT_WS_PORT || 8883),
  healthTimeoutSec: Number(process.env.HEALTH_TIMEOUT_SEC || 30),
  loginRateMax: Number(process.env.LOGIN_RATE_MAX || 10),
  // 'loopback' por defecto (cloudflared local). Acepta 'false', un número o lista/subredes de Express.
  trustProxy: process.env.TRUST_PROXY ?? 'loopback',
  sessionSecret: loadSecret(),
  dbFile: process.env.DB_FILE || path.join(DATA_DIR, 'omnicontrol.db'),
  // Orígenes (separados por coma) de la app de escritorio autorizados por CORS. Sin credenciales.
  desktopOrigins: (process.env.DESKTOP_ORIGINS || 'app://omnicontrol')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  mediamtxApi: (process.env.MEDIAMTX_API || 'http://127.0.0.1:9997').replace(/\/+$/, ''),
  // Base pública de WebRTC (WHEP). Si no se define se usa http://<host de la petición>:8889
  mediamtxPublicUrl: (process.env.MEDIAMTX_PUBLIC_URL || '').replace(/\/+$/, ''),
  // WebRTC (WHEP) de MediaMTX visto desde el servidor: el intermediario /api/video/whep reenvía aquí las ofertas SDP.
  mediamtxWebrtcInternal: (process.env.MEDIAMTX_WEBRTC_INTERNAL || 'http://127.0.0.1:8889').replace(/\/+$/, ''),
  // Reproducción de grabaciones del MediaMTX local (playbackAddress 127.0.0.1:9996); el servidor la expone por /api/video/playback.
  mediamtxPlayback: (process.env.MEDIAMTX_PLAYBACK || 'http://127.0.0.1:9996').replace(/\/+$/, ''),
  // Conversión de H.265 para los equipos que no lo admiten (services/transcode.js).
  ffmpegPath: findFfmpeg(),
  mediamtxRtsp: (process.env.MEDIAMTX_RTSP || 'rtsp://127.0.0.1:8554').replace(/\/+$/, ''),
  clientDist:path.resolve(SERVER_ROOT, '..', 'client', 'dist'),
  bcryptCost: 12,
};
