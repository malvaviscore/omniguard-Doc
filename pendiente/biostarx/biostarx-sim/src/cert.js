// Certificado autofirmado del simulador. Node no trae una forma integrada de generar X.509, asi que
// la primera vez se usa openssl (el del PATH o el que incluye Git for Windows).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';

const CANDIDATES = [
  process.env.BSX_SIM_OPENSSL,
  'openssl',
  'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
  'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
  'C:\\Program Files (x86)\\Git\\usr\\bin\\openssl.exe',
].filter(Boolean);

function runOpenssl(args) {
  let lastErr;
  for (const bin of CANDIDATES) {
    try {
      return execFileSync(bin, args, {
        stdio: 'pipe',
        env: { ...process.env, MSYS2_ARG_CONV_EXCL: '*', MSYS_NO_PATHCONV: '1' },
      });
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(
    'No se pudo ejecutar openssl para generar el certificado autofirmado. Instale OpenSSL o Git for Windows, '
      + 'o defina BSX_SIM_OPENSSL con la ruta de openssl.exe. Detalle: ' + (lastErr?.message || lastErr),
  );
}

export function ensureCert(dataDir) {
  const keyFile = path.join(dataDir, 'key.pem');
  const certFile = path.join(dataDir, 'cert.pem');
  if (!fs.existsSync(keyFile) || !fs.existsSync(certFile)) {
    runOpenssl([
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '825',
      '-keyout', keyFile, '-out', certFile,
      '-subj', '/CN=biostarx-sim/O=OmniGuard Simulador',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ]);
  }
  const cert = fs.readFileSync(certFile);
  const fingerprint256 = new crypto.X509Certificate(cert).fingerprint256;
  return { key: fs.readFileSync(keyFile), cert, fingerprint256 };
}
