// Ayuda de las pruebas 1.23.0: servidor real con base temporal y puertos altos libres, y peticiones HTTP/HTTPS con
// control total de las cabeceras (Origin, Host, Cookie).
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADMIN_INITIAL_PASSWORD } from './initial-code.mjs';

export const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const freePort = () => new Promise((res) => {
  const s = net.createServer().listen(0, () => {
    const p = s.address().port;
    s.close(() => res(p));
  });
});
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function waitFor(fn, ms = 30000) {
  const t0 = Date.now();
  for (;;) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timeout esperando condición');
    await sleep(100);
  }
}

export function request(port, method, url, { body, token, cookie, headers = {}, ca, secure = false, host = '127.0.0.1' } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = (secure ? https : http).request(
      {
        host, port, method, path: url, agent: false, ...(secure ? { ca, servername: 'localhost' } : {}),
        headers: {
          ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (d) => chunks.push(d));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            /* binario o vacío */
          }
          const set = res.headers['set-cookie']?.[0] ?? '';
          resolve({ status: res.statusCode, data: json, text, headers: res.headers, cookie: set.split(';')[0] || null, setCookie: set });
        });
      }
    );
    req.on('error', reject);
    req.end(data);
  });
}

export async function startServer({ env = {}, dir = null, args = [] } = {}) {
  const work = dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'omni-123-'));
  const db = path.join(work, 'omnicontrol.db');
  const fresh = !fs.existsSync(db);
  const port = await freePort();
  const full = {
    ...process.env, PORT: String(port), MQTT_PORT: String(await freePort()), MQTT_WS_PORT: String(await freePort()), DB_FILE: db,
    SESSION_SECRET: env.SESSION_SECRET ?? crypto.randomBytes(24).toString('hex'), TRUST_PROXY: 'loopback', MEDIAMTX_API: 'http://127.0.0.1:1',
    HEALTH_TIMEOUT_SEC: '120', LOGIN_RATE_MAX: '1000', HTTP_PORT: '', HTTPS_PORT: '', ...env,
  };
  const proc = spawn(process.execPath, ['test/_servidor-con-licencia.mjs', ...args], { cwd: SERVER, env: full, stdio: ['ignore', 'pipe', 'pipe'] });
  const srv = { proc, port, work, db, env: full, log: '', fresh };
  proc.stdout.on('data', (d) => (srv.log += d));
  proc.stderr.on('data', (d) => (srv.log += d));
  await waitFor(async () => (await request(port, 'GET', '/api/auth/me')).status === 401).catch((e) => {
    throw new Error(`${e.message}\n${srv.log}`);
  });
  // Los puertos adicionales se abren después del principal: puertos.json marca que terminaron.
  await waitFor(() => fs.existsSync(path.join(work, 'puertos.json')));
  await sleep(100);
  srv.ports = JSON.parse(fs.readFileSync(path.join(work, 'puertos.json'), 'utf8'));
  srv.stop = async () => {
    if (proc.exitCode === null) {
      const closed = new Promise((r) => proc.once('close', r));
      proc.kill();
      await closed;
    }
  };
  return srv;
}

export const newPassword = () => `Aa1-${crypto.randomBytes(9).toString('base64url')}`;

/** Primer ingreso de admin: cambia la contraseña inicial y devuelve la nueva. */
export async function setupAdmin(srv) {
  const code = ADMIN_INITIAL_PASSWORD;
  const pw = newPassword();
  const l = await request(srv.port, 'POST', '/api/auth/desktop/login', { body: { username: 'admin', password: code, totp: true } });
  const r = await request(srv.port, 'POST', '/api/auth/change-password', { token: l.data.token, body: { currentPassword: code, newPassword: pw } });
  if (r.status !== 200) throw new Error(`cambio de contraseña inicial: ${r.status} ${r.text}`);
  return pw;
}
