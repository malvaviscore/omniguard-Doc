import { Server } from 'socket.io';
import { loadUser } from './middleware.js';

let io = null;

export function initSocket(httpServer, sessionMiddleware) {
  io = new Server(httpServer);
  io.engine.use(sessionMiddleware);
  io.use((socket, next) => {
    const uid = socket.request.session?.userId;
    const u = uid && loadUser(uid);
    if (!u || !u.active || u.must_change_password) return next(new Error('UNAUTHORIZED'));
    next();
  });
  return io;
}

export function emitDeviceUpdate(device, event = 'device:update') {
  if (io) io.emit(event, device);
}
