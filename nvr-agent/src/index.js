import fs from 'node:fs';
import { loadConfig, loadOrCreateKey, readKey, readVersion } from './config.js';
import { formatKey } from './sign.js';
import { createAgent } from './app.js';

// Agente NVR de OmniGuard.
//   node src/index.js              arranca el agente (servicio OmniGuardNVRAgent / omniguard-nvr-agent)
//   node src/index.js --show-key   muestra la clave de emparejamiento (la que se escribe en «Agregar NVR»)
//   node src/index.js --init-key   crea la clave si no existe (la usan los instaladores antes de arrancar el servicio) y no imprime nada
//   node src/index.js --version

const cfg = loadConfig();
const args = process.argv.slice(2);

if (args.includes('--version')) {
  console.log(readVersion());
  process.exit(0);
}

if (args.includes('--init-key')) {
  loadOrCreateKey(cfg);
  process.exit(0);
}

if (args.includes('--show-key')) {
  const k = readKey(cfg);
  if (!k) {
    console.error(`Todavía no hay clave: inicie el servicio del NVR al menos una vez (datos en ${cfg.dataDir}).`);
    process.exit(1);
  }
  console.log(formatKey(k));
  process.exit(0);
}

fs.mkdirSync(cfg.recordingsDir, { recursive: true });
const { key, created } = loadOrCreateKey(cfg);
const log = (...a) => console.log(new Date().toISOString(), '[nvr-agent]', ...a);
const agent = createAgent(cfg, { key, log });

if (created) log('se generó la clave de emparejamiento del NVR (para verla: node src/index.js --show-key).');
await agent.start();
log(`agente ${readVersion()} escuchando en ${cfg.bind}:${cfg.port}; grabaciones en ${cfg.recordingsDir}`);

const bye = async () => {
  await agent.stop();
  process.exit(0);
};
process.on('SIGINT', bye);
process.on('SIGTERM', bye);
