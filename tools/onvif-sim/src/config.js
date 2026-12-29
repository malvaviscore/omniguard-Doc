// Carga y guardado de data\config.json
import fs from 'node:fs';
import { CONFIG_FILE } from './paths.js';

export function cargarConfig() {
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    cfg = {};
  }
  if (!cfg || typeof cfg !== 'object') cfg = {};
  cfg.settings = { advertiseIp: 'auto', ...(cfg.settings || {}) };
  cfg.cameras = Array.isArray(cfg.cameras) ? cfg.cameras : [];
  return cfg;
}

export function guardarConfig(cfg) {
  const tmp = CONFIG_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  fs.renameSync(tmp, CONFIG_FILE);
}
