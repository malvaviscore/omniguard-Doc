import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { config } from './config.js';
import { db, audit, migrate } from './db.js';
import { readAppVersion } from './services/appVersion.js';
import { preUpdateSnapshot, saveAppVersion } from './services/preUpdate.js';
import { clearInitialCode } from './services/initialCode.js';
import backupRouter from './routes/backup.js';
import systemRouter from './routes/system.js';
import securityRouter from './routes/security.js';
import { startBackupScheduler } from './services/backup/backup.js';
import { startDiskMonitor, getRecordingsRoot } from './services/diskMonitor.js';
import { sessionAuth, passwordGate, totpGate } from './middleware.js';
import { sessionMiddleware } from './services/webSession.js';
import { startListeners, redirectToHttps } from './services/listeners.js';
import { securityHeaders } from './services/securityHeaders.js';
import { originGuard } from './services/originGuard.js';
import { attachSipProxy } from './services/telephony/sipProxy.js';
import publicTlsRouter from './routes/publicTls.js';
import authRouter from './routes/auth.js';
import whepRouter from './routes/whep.js';
import usersRouter from './routes/users.js';
import devicesRouter from './routes/devices.js';
import deviceGroupsRouter from './routes/deviceGroups.js';
import { rolesRouter, auditRouter } from './routes/misc.js';
import videoRouter from './routes/video.js';
import nvrRouter from './routes/nvr.js';
import { playbackRouter, playbackStreamRouter } from './routes/playback.js';
import accessRouter from './routes/access.js';
import internalRouter from './routes/internal.js';
import { startMediamtxSync, runtimePaths, syncAll } from './services/mediamtx.js';
import { transcoder } from './services/transcode.js';
import { startRetentionAuto } from './services/retentionAuto.js';
import { startNvrMonitor } from './services/nvr.js';
import { startCameraHealth } from './services/cameraHealth.js';
import { startRecordingsSweep } from './services/recordingsSweep.js';
import { startAutoAssign } from './services/cameraApply.js';
import { alarmsRouter, alarmEventsRouter } from './routes/alarms.js';
import { incidentStatesRouter, alarmCategoriesRouter, privilegesRouter, ownershipRequestsRouter } from './routes/alarmAdmin.js';
import { protocolsRouter, incidentsRouter } from './routes/incidents.js';
import automationsRouter from './routes/automations.js';
import licenseRouter from './routes/license.js';
import mapsRouter from './routes/maps.js';
import credentialsRouter from './routes/credentials.js';
import cardReaderRouter from './routes/cardReader.js';
import reportsRouter from './routes/reports.js';
import { operatorProfilesRouter, meOperatorRouter, operatorsRouter } from './routes/operators.js';
import { telephonyRouter, meSipRouter } from './routes/telephony.js';
import callsRouter from './routes/calls.js';
import modulesRouter, { moduleGuard } from './routes/modules.js';
import { initModules } from './services/modules.js';
import { prepareTelephonySettings } from './services/telephony/settings.js';
import { startTelephony } from './services/telephony/index.js';
import { migrateProfilesFull } from './services/profiles.js';
import { ensureLicense, initLicense, startLicenseMonitor, licenseRequired, licenseGuard } from './license.js';
import { initAlarmEngine } from './services/alarms.js';
import { initAutomations } from './services/automations.js';
import { initProtocolRuntime } from './services/incidents.js';
import { initAlarmRuntime } from './services/alarmOps.js';
import { initSocket } from './realtime.js';
import { startMqtt } from './mqtt.js';

// Copia de la base antes de migrar cuando cambia la versión instalada.
const appVersion = readAppVersion();
const snapshot = preUpdateSnapshot({ db, dbFile: config.dbFile, version: appVersion });
if (snapshot?.error) console.warn(`[actualización] AVISO: no se pudo copiar la base antes de actualizar: ${snapshot.error}`);
else if (snapshot) console.log(`[actualización] copia previa de la base: ${snapshot.file}`);
migrate();
saveAppVersion(db, appVersion);
if (snapshot?.error) audit(null, 'pre_update_backup_failed', { error: snapshot.error });
clearInitialCode(); // restos del código de primer ingreso de versiones anteriores
migrateProfilesFull();
ensureLicense();
initLicense(); // módulos licenciados, antes de iniciar los motores
initModules(); // elección del instalador (modulos.json), antes de iniciar los motores
prepareTelephonySettings(); // carpeta de audios y telefonia-instalador.json

const app = express();
app.disable('x-powered-by');
{
  // Env TRUST_PROXY: 'false'/'true'/número se convierten; otro texto (p.ej. 'loopback') se pasa tal cual.
  const tp = config.trustProxy;
  app.set('trust proxy', tp === 'false' ? false : tp === 'true' ? true : /^\d+$/.test(tp) ? Number(tp) : tp);
}
// Cabeceras de seguridad en todas las respuestas, incluida la redirección.
app.use(securityHeaders);
// Redirección opcional a HTTPS (solo páginas; nunca la API). Nunca se envía HSTS.
app.use(redirectToHttps);
// La carga de licencia lleva un .lic (<= 64 KB) en base64: parser propio con límite mayor, antes del global.
app.use('/api/license', express.json({ limit: '128kb' }));
// Importación de respaldos de claves DESFire (puede incluir varios perfiles y sus revisiones).
app.use('/api/credentials/desfire-profiles/import', express.json({ limit: '2mb' }));
// Mapas (planos en base64, hasta ~21 MB): su parser propio vive en routes/maps.js y corre después de autenticar.
const jsonDefault = express.json({ limit: '100kb' });
// Fotos de acreditaciones (base64, hasta ~8 MB): parser propio en routes/credentials.js, también después de autenticar.
const PHOTO_PATH = /^\/api\/credentials\/\d+\/photo\/?$/;
// Protocolos (diagramas de hasta 300 nodos y 800 conexiones): hasta 1 MB solo al crear o modificar.
const jsonProtocols = express.json({ limit: '1mb' });
const PROTOCOL_PATH = /^\/api\/protocols\/?(\d+\/?)?$/;
app.use((req, res, next) => {
  // Audios de megafonía (WAV hasta 10 MB): su parser propio vive en routes/telephony.js y corre después de autenticar.
  if (req.path.startsWith('/api/system/tls/custom') || req.path.startsWith('/api/maps') || (req.method === 'PUT' && PHOTO_PATH.test(req.path)) || (req.method === 'POST' && req.path.startsWith('/api/telephony/sounds'))) return next();
  if ((req.method === 'POST' || req.method === 'PUT') && PROTOCOL_PATH.test(req.path)) return jsonProtocols(req, res, next);
  return jsonDefault(req, res, next);
});

app.use(sessionMiddleware);

// CORS solo para el origen de la app de escritorio (config.desktopOrigins). Sin credenciales (cookies):
// la app usa Authorization: Bearer. Otros orígenes no reciben cabeceras CORS.
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (origin && config.desktopOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Expose-Headers', 'Location'); // WHEP: recurso de la sesión de video
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
      return res.status(204).end();
    }
  }
  next();
});

// Pedidos que modifican algo con cookie (incluido todo /api/auth): solo desde el propio servidor.
app.use('/api', originGuard(config.desktopOrigins));

// Interno (solo loopback): autenticación HTTP de MediaMTX. Sin sesión.
app.use('/api/internal', internalRouter);

// Reproducción de grabaciones: el ticket corto (5 min) firmado por el servidor autoriza el streaming (un <video> no puede enviar Bearer).
app.use('/api/video/playback', playbackStreamRouter);

// Certificado de la CA y puerto HTTPS: públicos.
app.use('/api/tls', publicTlsRouter);

// Rutas de auth (login es público; me/change-password validan sesión por su cuenta)
app.use('/api/auth', authRouter);

// Resto de la API: requiere sesión y contraseña ya cambiada
app.use('/api', sessionAuth, passwordGate, totpGate);
// Sin licencia válida: 403 LICENSE_REQUIRED a todo salvo /api/license* (ver license.js).
app.use('/api', licenseRequired);
// Licencia vencida: modo solo lectura para la configuración (ver license.js / README).
app.use('/api', licenseGuard);
// Módulos desactivados: 403 MODULE_DISABLED antes de llegar a sus routers.
app.use('/api', moduleGuard);
app.use('/api/modules', modulesRouter);
app.use('/api/license', licenseRouter);
app.use('/api/backup', backupRouter);
app.use('/api/system', systemRouter);
app.use('/api/security', securityRouter);
app.use('/api/users', usersRouter);
app.use('/api/roles', rolesRouter);
app.use('/api/devices', devicesRouter);
app.use('/api/device-groups', deviceGroupsRouter);
app.use('/api/audit', auditRouter);
app.use('/api/video/whep', whepRouter); // intermediario WHEP (antes de videoRouter)
app.use('/api/video', playbackRouter); // recordings / playback / clip (antes de videoRouter)
app.use('/api/video', videoRouter);
app.use('/api/nvr', nvrRouter);
app.use('/api/access', accessRouter);
app.use('/api/alarms', alarmsRouter);
app.use('/api/alarm-events', alarmEventsRouter);
app.use('/api/incident-states', incidentStatesRouter);
app.use('/api/alarm-categories', alarmCategoriesRouter);
app.use('/api/privileges', privilegesRouter);
app.use('/api/ownership-requests', ownershipRequestsRouter);
app.use('/api/protocols', protocolsRouter);
app.use('/api/incidents', incidentsRouter);
app.use('/api/automations', automationsRouter);
app.use('/api/maps', mapsRouter);
app.use('/api/credentials', credentialsRouter);
app.use('/api/card-reader', cardReaderRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/operator-profiles', operatorProfilesRouter);
app.use('/api/me', meOperatorRouter);
app.use('/api/me', meSipRouter);
app.use('/api/operators', operatorsRouter);
app.use('/api/telephony', telephonyRouter);
app.use('/api/calls', callsRouter);
app.use('/api', (req, res) => res.status(404).json({ error: 'NOT_FOUND' }));

// Si existe client/dist (npm run build) se sirve con fallback a index.html
if (fs.existsSync(path.join(config.clientDist, 'index.html'))) {
  app.use(express.static(config.clientDist));
  app.use((req, res) => res.sendFile(path.join(config.clientDist, 'index.html')));
  console.log(`[http] sirviendo ${config.clientDist}`);
}

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.code === 'BUSY') return res.status(503).json({ error: 'BUSY', message: err.message }); // cola de contraseñas llena
  if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'BAD_REQUEST', message: 'Solicitud inválida.' });
  console.error(err);
  res.status(500).json({ error: 'INTERNAL' });
});

// Al cerrar el servidor no quedan FFmpeg convirtiendo.
process.on('exit', () => transcoder.killAll());
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.once(signal, () => process.exit(0));

const server = http.createServer(app);
initSocket(server, sessionMiddleware, { trustProxy: app.get('trust proxy fn') });
attachSipProxy(server);

initAlarmEngine();
initAutomations();
initProtocolRuntime();
initAlarmRuntime();
await startMqtt();
// Telefonía (Asterisk): deshabilitada por defecto; si está habilitada y Asterisk no responde, solo reintenta (nunca tumba el servidor).
try {
  startTelephony();
} catch (e) {
  console.error('[telefonía] no se pudo iniciar:', e.message);
}
server.listen(config.httpPort, () => {
  console.log(`[http] OmniGuard en http://localhost:${config.httpPort}`);
  transcoder.cleanupStale(); // rutas de conversión de una ejecución anterior
  startMediamtxSync();
  startNvrMonitor();
  startCameraHealth();
  startAutoAssign();
  startRecordingsSweep();
  startDiskMonitor();
  startRetentionAuto({ runtime: runtimePaths, recordingsRoot: getRecordingsRoot, onChange: syncAll });
  startBackupScheduler();
  startLicenseMonitor(); // compara el equipo sin demorar el arranque y revisa cada hora
  // Puertos estándar 80/443 (si están definidos): nunca impiden arrancar.
  startListeners(server);
});
