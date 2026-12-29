// Hilo auxiliar de services/passwordHash.js: ejecuta bcrypt de a un pedido.
import { parentPort } from 'node:worker_threads';
import bcrypt from 'bcryptjs';

parentPort.on('message', ({ id, op, password, arg }) => {
  try {
    const result = op === 'compare' ? bcrypt.compareSync(password, arg) : bcrypt.hashSync(password, arg);
    parentPort.postMessage({ id, result });
  } catch {
    parentPort.postMessage({ id, failed: true }); // sin detalle: no debe arrastrar la contraseña
  }
});
