// Aprovisionamiento PJSIP: un intercomunicador UDP no debe heredar atributos WebRTC de un usuario que usó la misma extensión.
// ARI falso en memoria (solo registra las peticiones); la BD es temporal. No toca Asterisk real ni server/data.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-prov-'));
process.env.DB_FILE = path.join(WORK, 'prov-test.db');
process.env.SESSION_SECRET = crypto.randomBytes(24).toString('hex');

const { migrate } = await import('../src/db.js');
migrate();
const { intercomObjects, userObjects, pushOne } = await import('../src/services/telephony/provisioning.js');

test('intercomObjects: transport UDP y neutraliza atributos WebRTC', () => {
  const ep = intercomObjects('2003', 'secreto').endpoint;
  assert.equal(ep.transport, 'transport-udp');
  for (const k of ['webrtc', 'use_avpf', 'media_encryption', 'ice_support', 'rtcp_mux', 'bundle', 'media_use_received_transport', 'dtls_auto_generate_cert']) {
    assert.equal(ep[k], 'no', k);
  }
});

test('userObjects: conserva WebRTC/DTLS sobre WSS', () => {
  const ep = userObjects('2001', 'secreto').endpoint;
  assert.equal(ep.transport, 'transport-wss');
  assert.equal(ep.webrtc, 'yes');
  assert.equal(ep.media_encryption, 'dtls');
  assert.equal(ep.use_avpf, 'yes');
  assert.equal(ep.ice_support, 'yes');
});

test('pushOne de un intercomunicador envía media_encryption "no" al endpoint', async () => {
  const calls = [];
  const ari = { request: async (method, p, opts) => { calls.push({ method, p, opts }); return {}; } };
  await pushOne(ari, { id: '2003', objects: intercomObjects('2003', 'secreto') });
  const ep = calls.find((c) => c.p.includes('/endpoint/2003'));
  assert.ok(ep, 'PUT del endpoint');
  const f = Object.fromEntries(ep.opts.body.fields.map((x) => [x.attribute, x.value]));
  assert.equal(f.media_encryption, 'no');
  assert.equal(f.webrtc, 'no');
  assert.equal(f.transport, 'transport-udp');
});
