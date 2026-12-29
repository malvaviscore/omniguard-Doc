import { Server } from 'socket.io';
import { loadUser } from './middleware.js';
import { loadAccess, hasPerm, isAdminUser } from './perms.js';
import { MODULES } from './constants.js';
import { config } from './config.js';
import { verifyToken } from './tokens.js';
import { totpInfo } from './services/totp.js';
import { stopControlledBy } from './services/ptz.js';
import { emitSafe, bus } from './bus.js';
import { socketAllowRequest } from './services/originGuard.js';

let io = null;
const ADMIN_ROOM = 'role:admin';

// Sin licencia válida (lo avisa license.js): ninguna sala read:* y solo estos avisos generales.
let locked = false;
const OPEN_WHEN_LOCKED = new Set(['license:status', 'modules:changed']);
bus.on('license:lock', (e) => {
  locked = e.locked;
  refreshSocketRooms();
});

const roomsFor = (permissions) =>
  MODULES.filter((m) => hasPerm({ permissions }, m, 'read')).map((m) => `read:${m}`);

// Presencia: usuarios con al menos un socket conectado, en orden de conexión (se usa para "solo disponibles" y la asignación automática).
const presence = new Map(); // userId -> nº de sockets
export function userConnected(userId) {
  const id = Number(userId);
  const first = !presence.has(id);
  presence.set(id, (presence.get(id) ?? 0) + 1);
  if (first) emitSafe('user:connected', { userId: id });
}
export function userDisconnected(userId) {
  const id = Number(userId);
  const n = (presence.get(id) ?? 0) - 1;
  if (n > 0) presence.set(id, n);
  else if (presence.delete(id)) emitSafe('user:disconnected', { userId: id });
}
/** Ids de usuarios conectados, en orden de conexión. */
export const connectedUserIds = () => [...presence.keys()];
export const isUserConnected = (userId) => presence.has(Number(userId));

function joinRooms(socket, userId) {
  const u = loadUser(userId);
  for (const r of socket.rooms) if (r.startsWith('read:') || r.startsWith('role:') || r.startsWith('user:')) socket.leave(r);
  if (!u || !u.active) return;
  socket.join(`user:${u.id}`); // sala personal: avisos dirigidos (propiedad, recordatorios, incidentes restringidos)
  const access = loadAccess(userId);
  if (!locked) for (const r of roomsFor(access.permissions)) socket.join(r);
  if (isAdminUser(access)) socket.join(ADMIN_ROOM); // sala solo para Administradores (licencia)
}

export function initSocket(httpServer, sessionMiddleware, { trustProxy } = {}) {
  // CORS solo para el origen de la app de escritorio (sin credenciales; el token viaja en handshake.auth).
  // destroyUpgrade: false -> los demás `upgrade` los atiende (o cierra) services/telephony/sipProxy.js.
  // allowRequest: el ingreso solo desde el propio servidor, el escritorio o sin Origin (misma regla que la API).
  io = new Server(httpServer, {
    cors: { origin: config.desktopOrigins, methods: ['GET', 'POST'] },
    destroyUpgrade: false,
    allowRequest: socketAllowRequest(config.desktopOrigins, trustProxy),
  });
  io.engine.use(sessionMiddleware);
  io.use((socket, next) => {
    const tok = socket.handshake.auth?.token;
    let uid;
    let tokenId = null;
    let legacy = false;
    if (tok !== undefined) {
      const t = verifyToken(typeof tok === 'string' ? tok : ''); // con token no se cae a la cookie
      uid = t?.userId;
      tokenId = t?.id ?? null;
      legacy = !!t?.legacy;
    } else {
      uid = socket.request.session?.userId;
    }
    const u = uid && loadUser(uid);
    if (!u || !u.active || u.must_change_password) return next(new Error('UNAUTHORIZED'));
    if (tok === undefined && (socket.request.session.sessionVersion ?? 0) !== u.session_version) return next(new Error('UNAUTHORIZED'));
    if (!legacy && totpInfo(u.id).mustSetup) return next(new Error('UNAUTHORIZED'));
    socket.data.userId = uid;
    // Con qué se autenticó: permite conservar solo la conexión que hizo un cambio de contraseña.
    socket.data.tokenId = tokenId;
    socket.data.sid = tok === undefined ? socket.request.sessionID : null;
    next();
  });
  // Cada socket solo se une a las salas de los módulos que puede leer.
  io.on('connection', (socket) => {
    joinRooms(socket, socket.data.userId);
    userConnected(socket.data.userId);
    // Si el usuario se queda sin conexiones, se detienen las cámaras PTZ que estaba moviendo.
    socket.on('disconnect', () => {
      const uid = socket.data.userId;
      userDisconnected(uid);
      for (const s of io.sockets.sockets.values()) if (s !== socket && s.data.userId === uid) return;
      stopControlledBy(uid);
    });
  });
  return io;
}

/** Solo para pruebas: reemplaza el servidor socket.io por uno falso ({ to(rooms) -> { emit(event, payload) }, emit }). */
export function __setIoForTests(fake) {
  io = fake;
}

/** Socket conectado por id (relevo de APDU PC/SC de Acreditaciones). */
export const getSocket = (id) => io?.sockets.sockets.get(id) ?? null;

/** Desconecta los sockets de un usuario, salvo los de la sesión o el token que se conservan. */
export function disconnectUserSockets(userId, { keepTokenId = null, keepSid = null } = {}) {
  if (!io?.sockets) return;
  const id = Number(userId);
  for (const s of [...io.sockets.sockets.values()]) {
    if (Number(s.data.userId) !== id) continue;
    if ((keepTokenId != null && s.data.tokenId === keepTokenId) || (keepSid && s.data.sid === keepSid)) continue;
    s.disconnect(true);
  }
}

/** Recalcula las salas de todos los sockets (tras cambios de roles/permisos). */
export function refreshSocketRooms() {
  if (!io?.sockets) return;
  for (const s of io.sockets.sockets.values()) joinRooms(s, s.data.userId);
}

/** Emite solo a los usuarios con permiso de lectura sobre alguno de los módulos indicados. */
export function emitTo(modules, event, payload) {
  if (!io) return;
  io.to(modules.map((m) => `read:${m}`)).emit(event, payload);
}

/** Emite solo a usuarios concretos (sala personal `user:<id>`, a todos sus sockets). */
export function emitToUsers(userIds, event, payload) {
  if (!io || locked || !userIds?.length) return;
  io.to(userIds.map((id) => `user:${id}`)).emit(event, payload);
}

/** Emite solo a los Administradores (sala role:admin). */
export function emitAdmin(event, payload) {
  if (!io) return;
  io.to(ADMIN_ROOM).emit(event, payload);
}

/** Emite a todos los sockets autenticados (solo para datos no sensibles). */
export function emitAll(event, payload) {
  if (!io || (locked && !OPEN_WHEN_LOCKED.has(event))) return;
  io.emit(event, payload);
}

/**
 * Aviso genérico de cambio de configuración: `config:changed` { module, entity, id, action, by, at }.
 * `rooms` = módulos cuyas salas `read:<m>` lo reciben (por defecto, el propio módulo).
 * No lleva datos del elemento: el cliente vuelve a pedir la lista con sus propios permisos.
 */
export function emitConfig({ module, entity, id, action, by, rooms = [module] }) {
  emitTo(rooms, 'config:changed', { module, entity, id, action, by: by ?? null, at: new Date().toISOString() });
}

/** Igual que emitConfig pero para la sala de Administradores (licencia). */
export function emitConfigAdmin({ module, entity, id, action, by }) {
  emitAdmin('config:changed', { module, entity, id, action, by: by ?? null, at: new Date().toISOString() });
}

// La sala read:access solo recibe dispositivos de Control de Acceso; las demás reciben todos.
const DEVICE_MODULES = ['monitor', 'devices', 'alarms', 'automations'];
export function emitDeviceUpdate(device, event = 'device:update') {
  emitTo(device?.category === 'access' ? [...DEVICE_MODULES, 'access'] : DEVICE_MODULES, event, device);
}

/** config:changed de un dispositivo: módulo 'access' o 'devices' según categoría; mismo filtro de salas que emitDeviceUpdate. */
export function emitDeviceConfig(device, action, by) {
  const isAccess = device?.category === 'access';
  emitConfig({
    module: isAccess ? 'access' : 'devices',
    entity: 'device',
    id: device?.id,
    action,
    by,
    rooms: isAccess ? [...DEVICE_MODULES, 'access'] : DEVICE_MODULES,
  });
}
