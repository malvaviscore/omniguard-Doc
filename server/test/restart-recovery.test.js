// Recuperación tras un reinicio (1.25.2): estado «iniciando» de HTTPS, errores de red en español y módulos de Asterisk.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { register } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-restart-'));
// Un puerto ocupado por esta prueba: HTTPS no puede abrir y no queda ningún servidor escuchando.
const ocupado = net.createServer();
await new Promise((r) => ocupado.listen(0, r));
const puerto = ocupado.address().port;
process.env.DB_FILE = path.join(WORK, 'restart.db');
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex');
process.env.HTTP_PORT = '';
process.env.HTTPS_PORT = String(puerto);
process.env.HTTPS_FALLBACK_PORT = String(puerto);
const { db, migrate } = await import('../src/db.js');
const { startListeners, portsStatus } = await import('../src/services/listeners.js');
// shared/apiClient.js importa socket.io-client, que no está instalado junto a shared: aquí no se usa.
const sinSocket = "export async function resolve(s, c, n) { return s === 'socket.io-client' ? { url: 'data:text/javascript,export const io = null', shortCircuit: true } : n(s, c); }";
register(`data:text/javascript,${encodeURIComponent(sinSocket)}`);
const { createApi } = await import('../../shared/apiClient.js');
const { portNotices } = await import('../../shared/tls.mjs');
migrate();

after(async () => {
  await new Promise((r) => ocupado.close(r));
  db.close();
  fs.rmSync(WORK, { recursive: true, force: true });
});

test('HTTPS «iniciando» hasta que termina, también si falla', async () => {
  const antes = portsStatus();
  assert.deepEqual([antes.https.starting, antes.https.listening, antes.https.error], [true, false, null]);
  assert.deepEqual(portNotices(antes), []);
  await startListeners(null);
  const despues = portsStatus();
  assert.deepEqual([despues.https.starting, despues.https.listening, despues.http.starting], [false, false, false]);
  assert.deepEqual(portNotices(despues).map((n) => n.key), ['https-down']);
});

test('sin conexión: mensaje en español con estado 0; una cancelación no se convierte', async () => {
  const original = globalThis.fetch;
  let fallo = new TypeError('Failed to fetch');
  globalThis.fetch = async () => {
    throw fallo;
  };
  try {
    let vencida = false;
    const { api, setApiHandlers } = createApi();
    setApiHandlers({ onUnauthorized: () => (vencida = true) });
    for (const pedido of [() => api.get('/x'), () => api.post('/x', {}), () => api.dataUrl('/x'), () => api.file('/x')]) {
      await assert.rejects(pedido(), { status: 0, code: 'NETWORK', message: 'Sin conexión con el servidor.' });
    }
    assert.equal(vencida, false);
    fallo = Object.assign(new Error('cancelado'), { name: 'AbortError' });
    await assert.rejects(api.get('/x'), { name: 'AbortError' });
  } finally {
    globalThis.fetch = original;
  }
});

// En Windows solo el bash de Git: el «bash.exe» de System32 es WSL.
const bash = process.platform === 'win32' ? path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe') : '/bin/bash';

test('modules.conf: agrega solo los noload que faltan y no repite', { skip: !fs.existsSync(bash) && 'sin bash' }, () => {
  const config = fileURLToPath(new URL('../../tools/asterisk/config/', import.meta.url)).replace(/\\/g, '/');
  const destino = path.join(WORK, 'modules.conf').replace(/\\/g, '/');
  fs.writeFileSync(destino, '[modules]\nautoload=yes\nnoload => chan_sip.so\n\n[global]\nx=1\n');
  // pidof y asterisk simulados: nunca se toca un Asterisk real.
  const correr = () =>
    spawnSync(bash, ['-c', 'pidof(){ return 1; }; asterisk(){ return 1; }; export -f pidof asterisk; bash "$0" "$1" "$2"', `${config}omniguard-modulos.sh`, `${config}modules.conf`, destino], { encoding: 'utf8' });
  let r = correr();
  assert.equal(r.status, 0, r.stderr);
  const nuevo = fs.readFileSync(destino, 'utf8');
  assert.equal(nuevo.match(/chan_sip\.so/g).length, 1);
  assert.match(nuevo, /noload=res_config_pgsql\.so/);
  assert.ok(nuevo.indexOf('pbx_dundi.so') < nuevo.indexOf('[global]'));
  assert.equal(fs.existsSync(`${destino}.omniguard-bak`), true);
  r = correr();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(destino, 'utf8'), nuevo);
});
