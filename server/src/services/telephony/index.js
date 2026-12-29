// Módulo de telefonía (Fase 3B): conecta con Asterisk por ARI, aprovisiona endpoints, sigue el registro SIP de los
// intercomunicadores y de los softphones de los operadores y enruta los eventos a las llamadas y la megafonía.
// Deshabilitado por defecto; si Asterisk no está, solo reintenta la conexión (nunca tumba el servidor).
import tls from 'node:tls';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { db, now } from '../../db.js';
import { emitAll, isUserConnected } from '../../realtime.js';
import { ari, registered, isRegistered, info } from './runtime.js';
import { MSG_BAD_PASSWORD } from './ariClient.js';
import { getSettings, invalidateSettings, publicSettings } from './settings.js';
import { installStatus } from './installStatus.js';
import { listIntercoms, secretOf } from './intercomConfig.js';
import { pushAll, pushOne, removeOne, desiredEndpoints, ensureUserSip, userExtension, intercomObjects, userObjects, userByExtension } from './provisioning.js';
import { onStasisStart, onChannelGone, onRecordingFinished, failAll } from './calls.js';
import { onPageStart, onPlaybackFinished, onPageChannelGone } from './paging.js';
import { hangupCall } from './calls.js';
import { active } from './core.js';
import { bus } from '../../bus.js';

export { isRegistered };

const log = (m) => console.log(`[telefonía] ${m}`);

// ---------------------------------------------------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------------------------------------------------
const intercomRows = () => db.prepare(`SELECT id, name, config FROM devices WHERE category = 'intercom'`).all();

/** Estado público (sin datos personales): se difunde por el socket 'telephony:status'. */
export function publicStatus() {
  const s = getSettings();
  return {
    enabled: !!s.enabled,
    connected: !!info.connected && !cargando, // recién con las extensiones cargadas
    asteriskVersion: info.version,
    lastError: info.lastError,
    authError: info.lastError === MSG_BAD_PASSWORD, // la interfaz ofrece el asistente de contraseña
    since: info.since,
    install: info.connected ? null : installStatus(), // avance del instalador de Asterisk (Linux)
    intercoms: listIntercoms().map((d) => ({ deviceId: d.id, name: d.name, extension: d.config.extension, registered: isRegistered(d.config.extension) })),
  };
}

/** Estado para un usuario: igual que el público más su propio teléfono. */
export function statusFor(userId) {
  const ext = userId != null ? userExtension(userId) : null;
  return { ...publicStatus(), myPhone: ext ? { extension: ext, registered: isRegistered(ext) } : null };
}

let lastBroadcast = '';
export function emitStatus(force = false) {
  const st = publicStatus();
  const key = JSON.stringify(st);
  if (!force && key === lastBroadcast) return;
  lastBroadcast = key;
  emitAll('telephony:status', st);
}

async function setIntercomStatus(deviceId, isOn) {
  try {
    const { setDeviceStatus } = await import('../../mqtt.js');
    if (isOn) setDeviceStatus(deviceId, 'online', { source: 'sip', event: 'registered' });
    else setDeviceStatus(deviceId, 'offline', { reason: 'SIP sin registro' });
  } catch (e) {
    console.error('[telefonía] no se pudo actualizar el estado del intercomunicador:', e.message);
  }
}

/** Actualiza el registro de una extensión; si es un intercomunicador cambia su estado de dispositivo. */
function setRegistered(ext, isOn) {
  ext = String(ext);
  const was = registered.get(ext) === true;
  registered.set(ext, isOn);
  if (was === isOn) return;
  for (const r of intercomRows()) {
    let cfg = null;
    try {
      cfg = JSON.parse(r.config ?? 'null');
    } catch {
      /* sin config */
    }
    if (cfg?.extension === ext) setIntercomStatus(r.id, isOn);
  }
  emitStatus();
}

/** Consulta los endpoints PJSIP y sincroniza el registro (al conectar). */
async function syncRegistrations() {
  const list = await ari.request('GET', '/endpoints/PJSIP');
  registered.clear();
  for (const e of Array.isArray(list) ? list : []) registered.set(String(e.resource), e.state === 'online');
  for (const r of intercomRows()) {
    let ext = null;
    try {
      ext = JSON.parse(r.config ?? 'null')?.extension;
    } catch {
      /* sin config */
    }
    if (ext) await setIntercomStatus(r.id, isRegistered(ext));
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Conexión con Asterisk
// ---------------------------------------------------------------------------------------------------------------------
/** Instalación de Asterisk en curso (Linux): difunde cada paso y, al terminar, toma la configuración sin reiniciar el servicio. */
let lastInstall = null;
export function checkInstall(status = installStatus()) {
  const before = lastInstall;
  lastInstall = status;
  if (JSON.stringify(before) === JSON.stringify(status)) return;
  if (before && !status && !info.connected) {
    invalidateSettings();
    restartTelephony();
  }
  emitStatus();
}

let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  setInterval(() => {
    try {
      checkInstall();
    } catch (e) {
      console.error('[telefonía] no se pudo leer el avance de la instalación:', e.message);
    }
  }, 5000).unref();
  ari.on('connected', () => {
    onConnected().catch((e) => {
      info.lastError = e.message;
      console.error('[telefonía] error al iniciar la sesión con Asterisk:', e.message);
    });
  });
  ari.on('disconnected', () => onDisconnected());
  ari.on('connect-failed', (e) => {
    const antes = info.lastError;
    info.lastError = e?.message ? String(e.message).slice(0, 300) : 'No se pudo conectar con Asterisk.';
    if (info.lastError === antes) return;
    try {
      emitStatus(); // la página abierta ofrece el asistente si la clave fue rechazada
    } catch {
      /* el servidor se está cerrando (base cerrada) */
    }
  });
  ari.on('event', (ev) => {
    routeEvent(ev).catch((e) => console.error(`[telefonía] error procesando ${ev?.type}:`, e.message));
  });
}

let cargando = false;
let sesion = 0;
async function onConnected() {
  const mia = ++sesion;
  cargando = true;
  info.connected = true;
  info.lastError = null;
  info.since = now();
  try {
    const i = await ari.request('GET', '/asterisk/info');
    info.version = i?.system?.version ?? null;
  } catch {
    info.version = null;
  }
  log(`conectado con Asterisk${info.version ? ` ${info.version}` : ''}`);
  try {
    const r = await pushAll(ari);
    if (r.errors.length) info.lastError = r.errors[0];
    await syncRegistrations();
  } finally {
    if (mia === sesion) {
      cargando = false;
      emitStatus(true);
    }
  }
}

function onDisconnected() {
  if (!info.connected) return;
  info.connected = false;
  info.version = null;
  registered.clear();
  failAll('ari_desconectado').catch(() => {});
  for (const r of intercomRows()) setIntercomStatus(r.id, false);
  log('se perdió la conexión con Asterisk (se reintentará)');
  emitStatus(true);
}

async function routeEvent(ev) {
  switch (ev.type) {
    case 'StasisStart': {
      const kind = ev.args?.[0];
      if (kind === 'page') return onPageStart(ev.channel);
      return onStasisStart(ev);
    }
    case 'StasisEnd':
    case 'ChannelDestroyed': {
      const id = ev.channel?.id;
      if (!id) return;
      if (await onPageChannelGone(id)) return;
      return onChannelGone(id, ev.cause ?? null);
    }
    case 'PlaybackFinished':
      return onPlaybackFinished(ev);
    case 'RecordingFinished':
      return onRecordingFinished(ev);
    case 'ContactStatusChange': {
      const ext = ev.endpoint?.resource ?? ev.contact_info?.endpoint_name ?? String(ev.contact_info?.aor ?? '');
      if (!ext) return;
      const st = ev.contact_info?.contact_status;
      const isOn = ev.endpoint?.state ? ev.endpoint.state === 'online' : ['Reachable', 'Created', 'NonQualified'].includes(st);
      return setRegistered(ext, isOn);
    }
    case 'EndpointStateChange': {
      const e = ev.endpoint;
      if (e?.technology === 'PJSIP' && e.resource) setRegistered(e.resource, e.state === 'online');
      return;
    }
    default:
  }
}

/** Inicia (o reinicia) la conexión según la configuración vigente. */
export function startTelephony() {
  wire();
  const s = getSettings();
  ari.stop();
  if (!s.enabled) {
    info.connected = false;
    return false;
  }
  if (!s.ariPassword) {
    info.lastError = 'Falta la contraseña de ARI.';
  }
  ari.start();
  return true;
}

/** Reconecta tras un cambio de configuración. Si queda deshabilitada, los intercomunicadores pasan a «sin conexión». */
export function restartTelephony() {
  const wasConnected = info.connected;
  const started = startTelephony();
  if (!started) {
    registered.clear();
    if (wasConnected) failAll('deshabilitado').catch(() => {});
    for (const r of intercomRows()) setIntercomStatus(r.id, false);
    info.version = null;
    info.since = null;
    emitStatus(true);
  }
  return started;
}

export function stopTelephony() {
  ari.stop();
}

// Activar o desactivar el módulo surte efecto sin reiniciar: se cuelgan las llamadas antes de soltar Asterisk.
bus.on('modules:changed', ({ enabled, disabled }) => {
  if (!enabled.includes('telephony') && !disabled.includes('telephony')) return;
  (async () => {
    if (disabled.includes('telephony')) for (const call of [...active.values()]) await hangupCall(call).catch(() => {});
    restartTelephony();
  })().catch((e) => console.error('[telefonía] no se pudo aplicar el cambio de módulo:', e.message));
});

// ---------------------------------------------------------------------------------------------------------------------
// Altas, cambios y bajas (se reflejan en Asterisk si hay conexión; si no, al reconectar)
// ---------------------------------------------------------------------------------------------------------------------
const live = () => getSettings().enabled && info.connected;

/** Un intercomunicador se creó o modificó: empuja su endpoint (y borra el anterior si cambió la extensión). */
export async function syncIntercom(deviceId, { previousExtension = null } = {}) {
  if (!live()) return;
  try {
    const d = listIntercoms().find((x) => x.id === deviceId);
    if (!d) return;
    const secret = secretOf(d.config);
    if (previousExtension && previousExtension !== d.config.extension) await removeOne(ari, previousExtension);
    if (d.config.extension && secret) await pushOne(ari, { id: d.config.extension, objects: intercomObjects(d.config.extension, secret) });
    emitStatus();
  } catch (e) {
    console.error(`[telefonía] no se pudo aprovisionar el intercomunicador #${deviceId}: ${e.message}`);
  }
}

/** Un intercomunicador se eliminó (o cambió de categoría). */
export async function removeIntercom(extension) {
  if (!extension) return;
  registered.delete(String(extension));
  if (live()) {
    try {
      await removeOne(ari, extension);
    } catch (e) {
      console.error(`[telefonía] no se pudo quitar el endpoint ${extension}: ${e.message}`);
    }
  }
  emitStatus();
}

/** Un usuario se creó, activó o desactivó: asegura o quita su endpoint. */
export async function syncUser(userId) {
  const u = db.prepare('SELECT id, active, sip_extension AS ext FROM users WHERE id = ?').get(userId);
  if (!u) return;
  if (!live()) return;
  try {
    if (u.active) {
      const sip = ensureUserSip(userId);
      if (sip) await pushOne(ari, { id: sip.extension, objects: userObjects(sip.extension, sip.secret) });
    } else if (u.ext) {
      registered.delete(u.ext);
      await removeOne(ari, u.ext);
    }
  } catch (e) {
    console.error(`[telefonía] no se pudo sincronizar el usuario #${userId}: ${e.message}`);
  }
}

/** Un usuario se eliminó (se pasa su extensión, leída antes del borrado). */
export async function removeUserEndpoint(extension) {
  if (!extension) return;
  registered.delete(String(extension));
  if (!live()) return;
  try {
    await removeOne(ari, extension);
  } catch (e) {
    console.error(`[telefonía] no se pudo quitar el endpoint ${extension}: ${e.message}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Datos para las aplicaciones
// ---------------------------------------------------------------------------------------------------------------------
/** Directorio de la app: intercomunicadores y operadores con su estado. */
export function directory() {
  return {
    intercoms: listIntercoms().map((d) => ({
      deviceId: d.id, name: d.name, extension: d.config.extension, location: d.location, registered: isRegistered(d.config.extension),
      cameraId: d.config.cameraId ?? null,
    })),
    users: db.prepare('SELECT id, username, sip_extension AS ext FROM users WHERE active = 1 AND sip_extension IS NOT NULL ORDER BY username COLLATE NOCASE').all()
      .map((u) => ({ userId: u.id, fullName: u.username, extension: u.ext, online: isUserConnected(u.id), registered: isRegistered(u.ext) })),
  };
}

let fpCache = { key: '', at: 0, value: '' };
/** Huella SHA-256 (hex en minúsculas) del certificado WSS: la configurada o, si está vacía, la detectada conectando por TLS. */
export async function certFingerprint() {
  const s = getSettings();
  if (s.certFingerprint) return s.certFingerprint;
  const host = s.publicHost || '127.0.0.1';
  const key = `${host}:${s.wssPort}`;
  if (fpCache.key === key && fpCache.value && Date.now() - fpCache.at < 5 * 60 * 1000) return fpCache.value;
  const tryHost = (h) =>
    new Promise((resolve) => {
      const sock = tls.connect({ host: h, port: s.wssPort, rejectUnauthorized: false, timeout: 3000 }, () => {
        const c = sock.getPeerCertificate();
        sock.end();
        resolve(c?.raw ? crypto.createHash('sha256').update(c.raw).digest('hex') : '');
      });
      sock.on('error', () => resolve(''));
      sock.on('timeout', () => {
        sock.destroy();
        resolve('');
      });
    });
  const value = (await tryHost('127.0.0.1')) || (host !== '127.0.0.1' ? await tryHost(host) : '');
  fpCache = { key, at: Date.now(), value };
  return value;
}

/** Datos de registro del softphone del usuario (GET /api/me/sip). Crea su extensión y contraseña la primera vez. */
export async function mySip(userId, hostFallback = '') {
  const s = getSettings();
  if (!s.enabled) return { enabled: false };
  const sip = ensureUserSip(userId);
  if (!sip) return { enabled: false };
  const host = s.publicHost || hostFallback || '127.0.0.1';
  const name = db.prepare('SELECT username FROM users WHERE id = ?').get(userId)?.username ?? sip.extension;
  const h = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  if (!registered.has(sip.extension)) syncUser(userId).catch(() => {}); // el endpoint aún no existe en Asterisk (usuario nuevo)
  return {
    enabled: true,
    wsUrl: `wss://${h}:${s.wssPort}/ws`,
    proxyPath: '/sip', // intermediario del propio servidor (consola web)
    sipUri: `sip:${sip.extension}@${host}`,
    authUser: sip.extension,
    password: sip.secret,
    displayName: name,
    certFingerprint: await certFingerprint(),
    iceServers: [],
  };
}

/** Carpeta local de audios (se crea si no existe). */
export function ensureSoundsDir() {
  const dir = getSettings().soundsDirLocal;
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export { publicSettings, desiredEndpoints, userByExtension };
