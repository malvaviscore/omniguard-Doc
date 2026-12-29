// Arranque del simulador BioStar X.
import { createSim } from './sim.js';

const sim = createSim({ log: (...a) => console.error('[sim]', ...a) });
await sim.start();
const base = `https://${process.env.BSX_SIM_HOST || '127.0.0.1'}:${sim.port}`;
console.log('Simulador BioStar X escuchando en ' + base);
console.log('Panel de control:   ' + base + '/sim');
console.log('Huella SHA-256 del certificado: ' + sim.fingerprint256);
if (sim.newPassword) {
  console.log('');
  console.log('Primer arranque: usuario "admin", contrasena generada (se muestra solo esta vez):');
  console.log('  ' + sim.newPassword);
  console.log('Tambien quedo en ' + sim.dataDir + '\\credenciales.txt');
}
const stop = async () => { await sim.stop(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
