'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// Superficie mínima expuesta al renderer (contextIsolation + sandbox).
contextBridge.exposeInMainWorld('omni', {
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (cfg) => ipcRenderer.invoke('config:set', cfg),
  probeServer: (url) => ipcRenderer.invoke('server:probe', url),
  getToken: () => ipcRenderer.invoke('token:get'),
  setToken: (token) => ipcRenderer.invoke('token:set', token),
  clearToken: () => ipcRenderer.invoke('token:clear'),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  // Al pulsar un aviso del sistema.
  focusWindow: () => ipcRenderer.invoke('window:focus'),
  // PDF de credenciales: { html, format: 'cr80' | 'a4', suggestedName } -> { ok, path } | { ok: false, canceled } | { ok: false, message }
  printPdf: (payload) => ipcRenderer.invoke('print:pdf', payload),
  // Telefonía: fija el host/puerto del WSS y la huella del certificado del Asterisk. -> { ok, reload }
  sip: {
    trust: (payload) => ipcRenderer.invoke('sip:trust', payload),
  },
  // Contraseña ARI del Asterisk de este equipo (solo si el servidor configurado es esta PC).
  asterisk: {
    estado: () => ipcRenderer.invoke('asterisk:estado'),
    cambiarClave: (datos) => ipcRenderer.invoke('asterisk:cambiarClave', datos),
    deshacer: () => ipcRenderer.invoke('asterisk:deshacer'),
    confirmar: () => ipcRenderer.invoke('asterisk:confirmar'),
    preparar: (datos) => ipcRenderer.invoke('asterisk:preparar', datos),
  },
  nfc: {
    listReaders: () => ipcRenderer.invoke('nfc:listReaders'),
    waitCard: (reader, timeoutMs) => ipcRenderer.invoke('nfc:waitCard', reader, timeoutMs),
    transmit: (reader, apduHex) => ipcRenderer.invoke('nfc:transmit', reader, apduHex),
    release: (reader) => ipcRenderer.invoke('nfc:release', reader),
  },
});
