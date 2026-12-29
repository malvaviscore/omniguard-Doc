import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import session from 'express-session';
import { config } from './config.js';
import { migrate } from './db.js';
import { sessionAuth, passwordGate } from './middleware.js';
import authRouter from './routes/auth.js';
import usersRouter from './routes/users.js';
import devicesRouter from './routes/devices.js';
import { rolesRouter, auditRouter } from './routes/misc.js';
import { initSocket } from './realtime.js';
import { startMqtt } from './mqtt.js';

migrate();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', false);
app.use(express.json({ limit: '100kb' }));

const sessionMiddleware = session({
  name: 'omnicontrol.sid',
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: false, maxAge: 8 * 60 * 60 * 1000 },
});
app.use(sessionMiddleware);

// Rutas de auth (login es público; me/change-password validan sesión por su cuenta)
app.use('/api/auth', authRouter);

// Resto de la API: requiere sesión y contraseña ya cambiada
app.use('/api', sessionAuth, passwordGate);
app.use('/api/users', usersRouter);
app.use('/api/roles', rolesRouter);
app.use('/api/devices', devicesRouter);
app.use('/api/audit', auditRouter);
app.use('/api', (req, res) => res.status(404).json({ error: 'NOT_FOUND' }));

// Si existe client/dist (npm run build) se sirve con fallback a index.html
if (fs.existsSync(path.join(config.clientDist, 'index.html'))) {
  app.use(express.static(config.clientDist));
  app.use((req, res) => res.sendFile(path.join(config.clientDist, 'index.html')));
  console.log(`[http] sirviendo ${config.clientDist}`);
}

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'INTERNAL' });
});

const server = http.createServer(app);
initSocket(server, sessionMiddleware);

await startMqtt();
server.listen(config.httpPort, () => console.log(`[http] OmniControl en http://localhost:${config.httpPort}`));
