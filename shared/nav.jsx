import { createContext, useContext } from 'react';

/**
 * Navegación abstracta para las páginas compartidas (web y escritorio).
 * Cada app provee `navigate(path, { replace })` con rutas tipo '/', '/users', '/change-password'.
 */
export const NavCtx = createContext(() => {});
export const useNav = () => useContext(NavCtx);

/**
 * Indica si la pestaña del módulo actual está visible (app de escritorio con pestañas). Por defecto true.
 * Los módulos con trabajo costoso en segundo plano (video, animaciones) lo usan para pausarse al quedar ocultos.
 */
export const TabActiveCtx = createContext(true);
export const useTabActive = () => useContext(TabActiveCtx);

// Pedido de "mostrar esta incidencia" (aviso de cierre -> Incidencias). La pantalla lo toma al montarse.
let pendingIncident = null;
export function requestIncident(id) {
  pendingIncident = id;
}
export function takePendingIncident() {
  const v = pendingIncident;
  pendingIncident = null;
  return v;
}

// Pedido de "abrir esta cámara" desde otra pantalla (Dispositivos -> Video). Si VideoTask ya está montada lo recibe por evento;
// si no, lo toma al montarse.
let pendingVideoSelect = null;
export function requestVideoSelect(id) {
  pendingVideoSelect = id;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('omni:video-select'));
}
export function takePendingVideoSelect() {
  const v = pendingVideoSelect;
  pendingVideoSelect = null;
  return v;
}

// Pedido de "ver la grabación de esta cámara a esta hora" desde otra pantalla (mosaico, mapa, alarma -> Reproducción).
// Si la pantalla Reproducción ya está montada lo recibe por evento; si no, lo toma al montarse.
let pendingPlayback = null;
export function requestPlayback(cameraId, at = null) {
  pendingPlayback = { cameraId, at: at instanceof Date ? at.getTime() : at };
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('omni:playback'));
}
export function takePendingPlayback() {
  const v = pendingPlayback;
  pendingPlayback = null;
  return v;
}
