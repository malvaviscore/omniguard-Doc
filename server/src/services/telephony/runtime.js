// Estado compartido de la telefonía (cliente ARI único, registro SIP de los endpoints y estado de la conexión).
import { AriClient } from './ariClient.js';
import { getSettings } from './settings.js';

export const ari = new AriClient(getSettings);

/** extensión -> true (registrada) / false. Se vacía cuando se pierde la conexión con Asterisk. */
export const registered = new Map();
export const isRegistered = (ext) => ext != null && registered.get(String(ext)) === true;

export const info = { connected: false, version: null, lastError: null, since: null };
