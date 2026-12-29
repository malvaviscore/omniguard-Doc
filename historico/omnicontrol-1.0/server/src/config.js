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

export const config = {
  httpPort: Number(process.env.PORT || 3000),
  mqttPort: Number(process.env.MQTT_PORT || 1883),
  mqttWsPort: Number(process.env.MQTT_WS_PORT || 8883),
  healthTimeoutSec: Number(process.env.HEALTH_TIMEOUT_SEC || 30),
  loginRateMax: Number(process.env.LOGIN_RATE_MAX || 10),
  sessionSecret: loadSecret(),
  dbFile: process.env.DB_FILE || path.join(DATA_DIR, 'omnicontrol.db'),
  clientDist: path.resolve(SERVER_ROOT, '..', 'client', 'dist'),
  bcryptCost: 12,
};
