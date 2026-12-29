// Uso: node scripts/probar-onvif.mjs <host> <puerto> <usuario> <clave>
// Verifica el simulador con el mismo paquete `onvif` que usa el servidor de OmniGuard.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const aca = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { Onvif, Discovery } = require(path.join(aca, '..', '..', '..', 'server', 'node_modules', 'onvif'));

const [hostname, puerto, username, password] = process.argv.slice(2);
if (!hostname || !puerto) {
  console.log('Uso: node scripts/probar-onvif.mjs <host> <puerto> <usuario> <clave>');
  process.exit(2);
}

let codigo = 0;
try {
  const cam = new Onvif({ hostname, port: Number(puerto), username, password, timeout: 8000 });
  await cam.connect();
  console.log('Conectado.');
  console.log('Info:', await cam.device.getDeviceInformation());
  for (const p of cam.profiles || []) {
    console.log('Perfil:', {
      token: p.token, name: p.name,
      encoding: p.videoEncoderConfiguration?.encoding,
      resolucion: `${p.videoEncoderConfiguration?.resolution?.width}x${p.videoEncoderConfiguration?.resolution?.height}`,
      fps: p.videoEncoderConfiguration?.rateControl?.frameRateLimit,
    });
    const u = await cam.media.getStreamUri({ profileToken: p.token, protocol: 'RTSP' });
    console.log('  StreamUri:', u.uri);
  }
} catch (e) {
  console.log('FALLO la conexión:', e?.name, '-', e?.message);
  codigo = 1;
}

try {
  const lista = await Discovery.probe({ timeout: 3000 });
  console.log(`Discovery: ${lista.length} dispositivo(s)`);
  for (const d of lista) console.log('  ', d.hostname, d.port);
} catch (e) {
  console.log('Discovery falló:', e?.message);
}
process.exit(codigo);
