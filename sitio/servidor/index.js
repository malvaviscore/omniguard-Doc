// Arranca el sitio público y la bandeja privada.
import { configurar } from './config.js';
import { crearPublico } from './publico.js';
import { crearBandeja } from './bandeja.js';
import { crearAvisos } from './avisos.js';

const cfg = configurar();
if (cfg.puerto === cfg.puertoBandeja) throw new Error('SITIO_PORT y BANDEJA_PORT deben ser distintos.');

const avisos = crearAvisos(cfg); // una sola cola de envíos para los dos servidores

crearPublico({}, { avisos }).listen(cfg.puerto, cfg.host, () => console.log(`Sitio público: http://localhost:${cfg.puerto}`));
crearBandeja({}, { avisos }).listen(cfg.puertoBandeja, cfg.hostBandeja, () => console.log(`Bandeja privada (solo red local): http://localhost:${cfg.puertoBandeja}`));
