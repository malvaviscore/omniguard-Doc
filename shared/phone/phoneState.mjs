// Estado del teléfono: lógica pura (sin React), probada desde server/test/ui-phone.test.js.

/** Causa de JsSIP cuando el navegador o el sistema niega el micrófono. */
export const MIC_DENIED = 'User Denied Media Access';
export const MIC_DENIED_TEXT = 'No se permitió usar el micrófono. Actívelo en los permisos de este sitio y vuelva a intentarlo.';
export const INSECURE_TEXT = 'Las llamadas en la web necesitan la dirección segura';
export const OTHER_TAB_TEXT = 'El teléfono está activo en otra pestaña';

/** WebSocket SIP de la web: mismo host y puerto que la página, por la ruta que informa el servidor. */
export const sipSocketUrl = (location, proxyPath = '/sip') => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${proxyPath}`;

/**
 * Qué hace una web con telefonía habilitada: 'insecure' (sin contexto seguro no se registra), 'waiting' (aún no se sabe
 * si esta pestaña es la que registra), 'othertab' o 'register'.
 */
export function webPhoneGate({ secure, leader }) {
  if (!secure) return 'insecure';
  if (leader == null) return 'waiting';
  return leader ? 'register' : 'othertab';
}

/** En la web, con estos estados las llamadas entrantes no son de esta pestaña. */
export const ignoresIncoming = (state) => state === 'insecure' || state === 'othertab' || state === 'off';

/** Espera antes del reintento de registro número `intento` (desde 0): 3, 6, 12, 24, 48 y luego 60 s. */
export const retryDelayMs = (intento) => Math.min(60_000, 3000 * 2 ** Math.min(Math.max(0, intento), 10));

/** Solo se reintenta un registro fallido (no sin micrófono, sin contexto seguro, en otra pestaña ni sin telefonía). */
export const shouldRetry = (state) => state === 'failed';

/** Reintentar recrea la UA y corta sus sesiones: con alguna llamada a la vista solo se vuelve a registrar. */
export const retryMode = (calls) => (calls > 0 ? 'register' : 'restart');

/**
 * Qué hacer al llegar `telephony:status`: 'retry' (conectado y sin registro), 'register' (Asterisk volvió tras caerse y la
 * UA todavía cree estar registrada) o null.
 */
export function phoneStatusAction({ state, connected, wasConnected }) {
  if (!connected) return null;
  if (shouldRetry(state)) return 'retry';
  return state === 'registered' && wasConnected === false ? 'register' : null;
}

/** Paso de la instalación de Asterisk en el servidor (telephony:status.install.step). */
export const INSTALL_LABEL = {
  packages: 'Asterisk: instalando requisitos…',
  downloading: 'Asterisk: descargando…',
  compiling: 'Asterisk: compilando…',
  installing: 'Asterisk: instalando…',
  configuring: 'Asterisk: configurando…',
  starting: 'Asterisk: iniciando…',
  failed: 'Asterisk: la instalación falló',
};

/** Texto de la barra superior durante la instalación, con los minutos que lleva el paso; null si no hay nada que mostrar. */
export function installText(install, now = Date.now()) {
  const label = INSTALL_LABEL[install?.step];
  if (!label) return null;
  const min = install.step === 'failed' ? 0 : Math.floor((now - Date.parse(install.since)) / 60_000);
  return min >= 1 ? `${label} ${min} min` : label;
}

export const PHONE_LABEL = {
  registered: 'Teléfono registrado',
  connecting: 'Teléfono conectando…',
  failed: 'Teléfono sin registrar',
  noaudio: 'Teléfono sin micrófono',
  insecure: 'Teléfono no disponible',
  othertab: 'Teléfono en otra pestaña',
  off: 'Sin telefonía',
};
