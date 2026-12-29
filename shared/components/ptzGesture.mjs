// Lógica pura del control PTZ por gestos (arrastre = joystick virtual). Sin dependencias de React ni del DOM.

export const DEADZONE_PX = 10; // por debajo de esta distancia no se mueve la cámara (no rompe clic / doble clic)
export const QUANT_STEP = 0.1; // el vector se cuantiza a pasos de 0,1 para no saturar la red
export const SEND_THROTTLE_MS = 120;

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const quant = (n) => {
  const q = Math.round(n / QUANT_STEP) * QUANT_STEP;
  return Math.round(q * 100) / 100 + 0; // evita -0 y ruido de coma flotante
};

/** Radio de saturación: 25 % del lado menor de la celda, mínimo 60 px. */
export function dragRadius(width, height) {
  const side = Math.min(Number(width) || 0, Number(height) || 0);
  return Math.max(60, side * 0.25);
}

/**
 * Convierte el desplazamiento del arrastre (px, origen en dx=dy=0) en vector ONVIF cuantizado.
 * Arriba (dy<0) = y positivo. Devuelve null dentro de la zona muerta.
 */
export function vectorFromDrag(dx, dy, radius, deadzone = DEADZONE_PX) {
  if (!(radius > 0) || !Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  if (Math.hypot(dx, dy) < deadzone) return null;
  const x = quant(clamp(dx / radius, -1, 1));
  const y = quant(clamp(-dy / radius, -1, 1));
  if (x === 0 && y === 0) return null;
  return { x, y, zoom: 0 };
}

/** Firma comparable de un vector (para enviar solo si cambió). */
export const vectorSig = (v) => (v ? `${v.x ?? 0}|${v.y ?? 0}|${v.zoom ?? 0}` : '');
