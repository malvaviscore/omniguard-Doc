// Estado PTZ simulado por cámara: pan/tilt (-1..1) y zoom (0..1) con movimiento continuo, presets y un archivo de
// texto con la posición actual que ffmpeg dibuja sobre el video (drawtext textfile=... reload=1).
import fs from 'node:fs';
import path from 'node:path';
import { PTZ_DIR } from './paths.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const TICK_MS = 100;
const PAN_TILT_RATE = 0.5; // unidades por segundo con velocidad 1
const ZOOM_RATE = 0.3;

export const ptzArchivo = (camId) => path.join(PTZ_DIR, `${camId}.txt`);

export class PtzState {
  constructor(camId, { archivo = ptzArchivo(camId), escribir = true } = {}) {
    this.camId = camId;
    this.archivo = archivo;
    this.escribir = escribir;
    this.pos = { x: 0, y: 0, zoom: 0 };
    this.vel = { x: 0, y: 0, zoom: 0 };
    this.moveStatus = { panTilt: 'IDLE', zoom: 'IDLE' };
    this.presets = new Map(); // token -> { name, pos }
    this.nextPreset = 1;
    this.timer = null;
    this.stopAt = 0;
    this.log = []; // últimas operaciones (para pruebas): { op, ... }
    this.volcar();
  }

  texto() {
    const f = (n) => (n >= 0 ? '+' : '') + n.toFixed(2);
    return `PTZ ${f(this.pos.x)} ${f(this.pos.y)} Z${this.pos.zoom.toFixed(2)}`;
  }

  volcar() {
    if (!this.escribir) return;
    try {
      fs.mkdirSync(path.dirname(this.archivo), { recursive: true });
      const tmp = `${this.archivo}.tmp`;
      fs.writeFileSync(tmp, this.texto());
      fs.renameSync(tmp, this.archivo);
    } catch {
      /* el overlay es opcional */
    }
  }

  tick() {
    const dt = TICK_MS / 1000;
    const antes = `${this.pos.x}|${this.pos.y}|${this.pos.zoom}`;
    this.pos.x = clamp(this.pos.x + this.vel.x * PAN_TILT_RATE * dt, -1, 1);
    this.pos.y = clamp(this.pos.y + this.vel.y * PAN_TILT_RATE * dt, -1, 1);
    this.pos.zoom = clamp(this.pos.zoom + this.vel.zoom * ZOOM_RATE * dt, 0, 1);
    if (`${this.pos.x}|${this.pos.y}|${this.pos.zoom}` !== antes) this.volcar();
    if (this.stopAt && Date.now() >= this.stopAt) this.stop({ panTilt: true, zoom: true });
  }

  arrancar() {
    if (!this.timer) {
      this.timer = setInterval(() => this.tick(), TICK_MS);
      this.timer.unref?.();
    }
  }

  detenerTimer() {
    if (this.timer && !this.vel.x && !this.vel.y && !this.vel.zoom) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  continuousMove({ x = 0, y = 0, zoom = 0 }, timeoutMs = 0) {
    this.vel = { x: clamp(x, -1, 1), y: clamp(y, -1, 1), zoom: clamp(zoom, -1, 1) };
    this.moveStatus = {
      panTilt: this.vel.x || this.vel.y ? 'MOVING' : 'IDLE',
      zoom: this.vel.zoom ? 'MOVING' : 'IDLE',
    };
    this.stopAt = timeoutMs > 0 ? Date.now() + timeoutMs : 0;
    this.log.push({ op: 'ContinuousMove', ...this.vel, t: Date.now() });
    this.log = this.log.slice(-200);
    if (this.vel.x || this.vel.y || this.vel.zoom) this.arrancar();
    else this.detenerTimer();
  }

  stop({ panTilt = true, zoom = true } = {}) {
    if (panTilt) {
      this.vel.x = 0;
      this.vel.y = 0;
      this.moveStatus.panTilt = 'IDLE';
    }
    if (zoom) {
      this.vel.zoom = 0;
      this.moveStatus.zoom = 'IDLE';
    }
    this.stopAt = 0;
    this.log.push({ op: 'Stop', panTilt, zoom, t: Date.now() });
    this.log = this.log.slice(-200);
    this.detenerTimer();
    this.volcar();
  }

  setPreset(name, token) {
    const t = token && this.presets.has(token) ? token : `preset_${this.nextPreset++}`;
    this.presets.set(t, { name: name || t, pos: { ...this.pos } });
    return t;
  }

  removePreset(token) {
    return this.presets.delete(token);
  }

  gotoPreset(token) {
    const p = this.presets.get(token);
    if (!p) return false;
    this.stop({ panTilt: true, zoom: true });
    this.pos = { ...p.pos };
    this.log.push({ op: 'GotoPreset', token, t: Date.now() });
    this.volcar();
    return true;
  }

  cerrar() {
    clearInterval(this.timer);
    this.timer = null;
    if (this.escribir) fs.rm(this.archivo, () => {});
  }
}
