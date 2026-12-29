// Ayuda de las pruebas de seguridad: servidor real en puertos libres, base temporal y pedidos HTTP.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const freePort = () => new Promise((res) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => res(p));
  });
});
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function waitFor(fn, ms = 20000) {
  const t0 = Date.now();
  for (;;) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await sleep(50);
  }
}
export const newPassword = () => `Aa1-${crypto.randomBytes(9).toString('base64url')}`;

export async function createServer(prefix) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const ports = { http: await freePort(), mqtt: await freePort(), ws: await freePort() };
  const base = `http://127.0.0.1:${ports.http}`;
  const dbFile = path.join(work, 'test.db');
  const env = {
    ...process.env, PORT: String(ports.http), MQTT_PORT: String(ports.mqtt), MQTT_WS_PORT: String(ports.ws), DB_FILE: dbFile,
    HTTP_PORT: '0', HTTPS_PORT: '0', SESSION_SECRET: crypto.randomBytes(24).toString('hex'), TRUST_PROXY: 'loopback',
    LOGIN_RATE_MAX: '1000', MEDIAMTX_API: 'http://127.0.0.1:1',
  };
  let proc;
  const srv = { ports, base, dbFile, log: '' };

  srv.start = async () => {
    proc = spawn(process.execPath, ['test/_servidor-con-licencia.mjs'], { cwd: SERVER, env, stdio: ['ignore', 'pipe', 'pipe'] });
    proc.stdout.on('data', (d) => (srv.log += d));
    proc.stderr.on('data', (d) => (srv.log += d));
    await waitFor(async () => (await fetch(`${base}/api/auth/me`)).status === 401).catch((e) => {
      throw new Error(`${e.message}\n${srv.log}`);
    });
  };
  srv.stop = async () => {
    if (!proc || proc.exitCode !== null) return;
    const done = new Promise((r) => proc.once('exit', r));
    proc.kill();
    await done;
  };
  srv.alive = () => proc.exitCode === null;
  srv.remove = async () => {
    await srv.stop();
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };

  srv.http = async (method, url, { body, token } = {}) => {
    const r = await fetch(base + url, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => null);
    return { status: r.status, data };
  };
  srv.login = (username, password) => srv.http('POST', '/api/auth/desktop/login', { body: { username, password } });
  /** Primer ingreso de admin en una instalación nueva; devuelve su token. */
  srv.admin = async (password = newPassword()) => {
    const l = await srv.login('admin', '');
    assert.equal(l.status, 200);
    const c = await srv.http('POST', '/api/auth/change-password', { token: l.data.token, body: { currentPassword: '', newPassword: password } });
    assert.equal(c.status, 200);
    return l.data.token;
  };
  return srv;
}
