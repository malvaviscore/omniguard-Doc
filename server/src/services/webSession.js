// Sesiones web. Las cookies no distinguen el puerto y una cookie `Secure` de HTTPS taparía la de HTTP: con TLS directo se
// usa `omnicontrol.tls` y en lo demás `omnicontrol.sid`. Ambas comparten almacén y secreto.
import session from 'express-session';
import { config } from '../config.js';

export const sessionStore = new session.MemoryStore();
export const cookieNameFor = (req) => (req.socket?.encrypted ? 'omnicontrol.tls' : 'omnicontrol.sid');

const build = (name) =>
  session({
    name,
    store: sessionStore,
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    // secure 'auto': Secure solo si req.secure (TLS directo o túnel); hereda 'trust proxy' de app.
    cookie: { httpOnly: true, sameSite: 'lax', secure: 'auto', maxAge: 8 * 60 * 60 * 1000 },
  });
const plain = build('omnicontrol.sid');
const direct = build('omnicontrol.tls');

export const sessionMiddleware = (req, res, next) => (req.socket?.encrypted ? direct : plain)(req, res, next);
