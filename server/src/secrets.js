import crypto from 'node:crypto';
import { config } from './config.js';

// Cifrado reversible (AES-256-GCM) para credenciales que hay que reutilizar (ONVIF/RTSP).
// La clave se deriva del secreto de sesión/config; si cambia, las credenciales guardadas dejan de poder descifrarse.
const KEY = crypto.scryptSync(config.sessionSecret, 'omnicontrol-secrets-v1', 32);

export function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}

export function decryptSecret(stored) {
  const [v, iv, tag, data] = String(stored).split(':');
  if (v !== 'v1' || !iv || !tag || !data) throw new Error('Formato de secreto inválido');
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}
