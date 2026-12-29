import { openExternal } from './openExternal.js';

/**
 * Adaptador de plataforma: qué ofrece el anfitrión donde corre la interfaz compartida.
 * kind 'desktop' = Electron (window.omni del preload); 'web' = navegador.
 */
const omni = typeof window !== 'undefined' ? window.omni : undefined;

export const platform = {
  kind: omni ? 'desktop' : 'web',
  /** Lector/encoder PC/SC de esta PC (solo escritorio). */
  nfcPcsc: !!omni?.nfc,
  /** Generar PDF directo desde la aplicación (en la web se usa imprimir del navegador). */
  printPdf: !!omni?.printPdf,
  /** Fijación de la huella del certificado de Asterisk (solo escritorio). */
  sipPinning: !!omni?.sip,
  /** Cambiar la contraseña ARI del Asterisk de este equipo (solo escritorio). */
  asteriskSetup: !!omni?.asterisk,
  openExternal,
};
