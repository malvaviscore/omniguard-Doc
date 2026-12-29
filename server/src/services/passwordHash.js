// bcrypt fuera del hilo principal (auditoría A2): un pico de ingresos no congela puertas, alarmas ni la consola.
import { Worker } from 'node:worker_threads';

const MAX_WAITING = 50; // por fila
// Filas separadas: un ataque por MQTT no llena la de la web, que además se atiende primero.
const queues = { web: [], mqtt: [] };
let current = null; // pedido en el hilo
let worker = null;
let nextId = 0;

const busyError = () => Object.assign(new Error('El servidor está ocupado. Intente de nuevo en unos segundos.'), { code: 'BUSY' });

/** ¿La cola está llena? Permite rechazar antes de contar un intento de ingreso. */
export const isBusy = (lane = 'web') => queues[lane].length >= MAX_WAITING;

/** El hilo murió: se rechaza todo lo pendiente (nunca se resuelve como correcto) y el próximo pedido crea otro. */
function fail(w) {
  if (w !== worker) return;
  worker = null;
  const pending = [...(current ? [current] : []), ...queues.web.splice(0), ...queues.mqtt.splice(0)];
  current = null;
  for (const job of pending) job.reject(new Error('No se pudo verificar la contraseña.'));
}

function start() {
  const w = new Worker(new URL('./passwordHashWorker.js', import.meta.url));
  w.on('message', ({ id, result, failed }) => {
    if (w !== worker || !current || current.id !== id) return;
    const job = current;
    current = null;
    if (failed) job.reject(new Error('No se pudo verificar la contraseña.'));
    else job.resolve(result);
    pump();
  });
  w.on('error', () => fail(w));
  w.on('exit', () => fail(w));
  return w;
}

function pump() {
  if (current) return;
  const next = queues.web.length ? queues.web : queues.mqtt;
  if (next.length === 0) return void worker?.unref(); // sin trabajo no impide cerrar el proceso
  try {
    worker ??= start();
    current = next.shift();
    worker.ref();
    const { id, op, password, arg } = current;
    worker.postMessage({ id, op, password, arg });
  } catch {
    fail(worker);
  }
}

function run(op, password, arg, lane = 'web') {
  if (isBusy(lane)) return Promise.reject(busyError());
  return new Promise((resolve, reject) => {
    queues[lane].push({ id: ++nextId, op, password, arg, resolve, reject });
    pump();
  });
}

export const compare = async (password, hashed, lane) => (await run('compare', password, hashed, lane)) === true;
export const hash = (password, cost) => run('hash', password, cost);

/** Solo pruebas: termina el hilo como si hubiera muerto. */
export const terminateWorkerForTests = () => worker?.terminate();
