// Simulador de cámaras ONVIF para OmniGuard: arranque.
import fs from 'node:fs';
import {
  asegurarCarpetas, SIM_PID_FILE, UI_PORT, log,
} from './paths.js';
import { cargarConfig } from './config.js';
import { limpiarHuerfanos, matarTodosLosHijos } from './children.js';
import { refrescarRutaPorDefecto, ipDeAnuncio } from './net.js';
import { iniciarMediamtx, detenerMediamtx, estadoMediamtx } from './mediamtx.js';
import { iniciarDiscovery, detenerDiscovery } from './discovery.js';
import { Manager } from './manager.js';
import { iniciarWeb } from './web.js';
import { herramientas } from './media.js';

asegurarCarpetas();
const huerfanos = limpiarHuerfanos();
if (huerfanos) log(`Se cerraron ${huerfanos} proceso(s) huérfano(s) de una corrida anterior`);
fs.writeFileSync(SIM_PID_FILE, String(process.pid));

const cfg = cargarConfig();
const mgr = new Manager(cfg);
mgr.limpiarCache();

await refrescarRutaPorDefecto();
setInterval(refrescarRutaPorDefecto, 60000).unref();

const h = herramientas();
log(h.ffmpeg ? `ffmpeg: ${h.ffmpeg}` : 'ffmpeg NO encontrado (ver README)');

iniciarMediamtx(mgr.camaras);
if (!process.env.SIM_NO_DISCOVERY) iniciarDiscovery(() => mgr.camarasActivas(), () => ipDeAnuncio(cfg.settings));
iniciarWeb(mgr, cfg, estadoMediamtx);
await mgr.arrancarAutostart();

let saliendo = false;
async function salir() {
  if (saliendo) return;
  saliendo = true;
  log('Deteniendo simulador...');
  try {
    await mgr.detenerTodo();
  } catch {
    /* nada */
  }
  detenerDiscovery();
  detenerMediamtx();
  matarTodosLosHijos();
  try {
    fs.unlinkSync(SIM_PID_FILE);
  } catch {
    /* nada */
  }
  process.exit(0);
}
process.on('SIGINT', salir);
process.on('SIGTERM', salir);
process.on('SIGHUP', salir);
process.on('exit', () => {
  matarTodosLosHijos();
});
process.on('uncaughtException', (e) => log('Error no controlado:', e.stack || e.message));
process.on('unhandledRejection', (e) => log('Promesa rechazada:', e?.message || e));
log(`Simulador listo (UI en el puerto ${UI_PORT})`);
