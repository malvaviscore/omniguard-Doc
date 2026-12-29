// Sin sesión: certificado público de la CA (para instalarlo en los puestos) y puerto HTTPS (enlace a la dirección segura).
import { Router } from 'express';
import { tlsManager } from '../services/tls/index.js';
import { httpsPort } from '../services/listeners.js';

const router = Router();

router.get('/info', (req, res) => res.json({ httpsPort: httpsPort() }));

router.get('/ca.crt', (req, res) => {
  const pem = tlsManager.caPem();
  if (!pem) return res.status(404).json({ error: 'NOT_FOUND' });
  res.set({ 'Content-Type': 'application/x-x509-ca-cert', 'Content-Disposition': 'attachment; filename="OmniGuard-CA.crt"', 'Cache-Control': 'no-store' });
  res.send(Buffer.from(pem));
});

export default router;
