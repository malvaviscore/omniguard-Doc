// Telefonía (Fase 3B):
//  /api/telephony/settings   GET · PUT (manage_telephony)         configuración (la contraseña de ARI nunca se devuelve)
//  /api/telephony/test       POST (manage_telephony)              prueba la conexión con Asterisk (GET /ari/asterisk/info)
//  /api/telephony/sounds     GET · POST · DELETE /:id             biblioteca de audios (WAV PCM -> 8 kHz mono 16 bits)
//  /api/telephony/status     GET (autenticado)                    estado de Asterisk, intercomunicadores y teléfono propio
//  /api/telephony/page       POST (make_calls)                    megafonía manual
//  /api/me/sip               GET (autenticado, solo uno mismo)    datos de registro del softphone WebRTC
import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import { db, audit, now } from '../db.js';
import { requirePrivilege } from '../middleware.js';
import { hasPerm, hasPrivilege } from '../perms.js';
import { emitAdmin } from '../realtime.js';
import { AriClient } from '../services/telephony/ariClient.js';
import { getSettings, publicSettings, saveSettings } from '../services/telephony/settings.js';
import { restartTelephony, statusFor, mySip, ensureSoundsDir } from '../services/telephony/index.js';
import { closeAllSip } from '../services/telephony/sipProxy.js';
import { convertWav, WavError, MAX_WAV_BYTES } from '../services/telephony/wav.js';
import { PASSWORD_REQUIRED, httpOrigin } from '../services/credentialTarget.js';
import { pageDevices, MAX_REPEAT } from '../services/telephony/paging.js';

export const telephonyRouter = Router();
export const meSipRouter = Router();

const bad = (res, message, status = 400, error = 'VALIDATION') => res.status(status).json({ error, message });
const MAX_SOUNDS = 200;
const MAX_NAME = 80;

// ---------------------------------------------------------------------------------------------------------------------
// Configuración
// ---------------------------------------------------------------------------------------------------------------------
telephonyRouter.get('/settings', requirePrivilege('manage_telephony'), (req, res) => res.json(publicSettings()));

/** ¿`url` cambia el origen de ARI efectivo habiendo una contraseña? (una URL inválida la rechaza la validación). */
function movesAriPassword(url) {
  const cur = getSettings();
  const next = httpOrigin(url);
  return !!cur.ariPassword && next !== null && next !== httpOrigin(cur.ariUrl);
}

telephonyRouter.put('/settings', requirePrivilege('manage_telephony'), (req, res) => {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (b.ariUrl !== undefined && movesAriPassword(String(b.ariUrl).trim().replace(/\/+$/, ''))) {
    // Con la variable de entorno, una contraseña escrita no reemplaza a la que se usa: se enviaría la del servidor.
    if (process.env.OMNICONTROL_ARI_PASSWORD)
      return bad(res, 'La contraseña de ARI la fija el servidor (variable OMNICONTROL_ARI_PASSWORD): la dirección se cambia allí.', 409, 'PASSWORD_REQUIRED');
    if (typeof b.ariPassword !== 'string' || !b.ariPassword) return res.status(409).json(PASSWORD_REQUIRED);
  }
  const r = saveSettings(req.body);
  if (r.error) return bad(res, r.error);
  audit(req.user.id, 'telephony_settings', { changed: r.changed, enabled: r.settings.enabled });
  restartTelephony();
  // Deshabilitada o con otro puerto/huella: las conexiones del intermediario se cortan.
  if (!r.settings.enabled || r.changed.some((k) => ['wssPort', 'publicHost', 'certFingerprint'].includes(k))) closeAllSip();
  res.json(r.settings);
});

telephonyRouter.post('/test', requirePrivilege('manage_telephony'), async (req, res) => {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const s = { ...getSettings() };
  if (typeof b.ariUrl === 'string' && b.ariUrl.trim()) s.ariUrl = b.ariUrl.trim().replace(/\/+$/, '');
  if (typeof b.ariUser === 'string' && b.ariUser.trim()) s.ariUser = b.ariUser.trim();
  if (typeof b.ariPassword === 'string' && b.ariPassword) s.ariPassword = b.ariPassword;
  let ok = false;
  try {
    ok = ['http:', 'https:'].includes(new URL(s.ariUrl).protocol);
  } catch {
    /* inválida */
  }
  if (!ok) return res.json({ ok: false, error: 'La URL de ARI no es válida.' });
  if (!(typeof b.ariPassword === 'string' && b.ariPassword) && movesAriPassword(s.ariUrl)) return res.status(409).json(PASSWORD_REQUIRED);
  try {
    const info = await new AriClient(() => s).request('GET', '/asterisk/info', { timeoutMs: 5000 });
    res.json({ ok: true, version: info?.system?.version ?? null });
  } catch (e) {
    res.json({ ok: false, error: e.message });
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------------------------------------------------
telephonyRouter.get('/status', (req, res) => res.json(statusFor(req.user.id)));

meSipRouter.get('/sip', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    res.json(await mySip(req.user.id, req.hostname));
  } catch (e) {
    console.error('[telefonía] /api/me/sip:', e.message);
    res.status(500).json({ error: 'INTERNAL' });
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// Biblioteca de audios
// ---------------------------------------------------------------------------------------------------------------------
const shapeSound = (r) => ({ id: r.id, name: r.name, durationMs: r.duration_ms, createdAt: r.created_at, createdBy: r.created_by ?? null });

// Quien configura la telefonía, quien llama y quien edita automatizaciones/procedimientos puede ver la lista (para elegir un audio).
const canListSounds = (u) => hasPrivilege(u, 'manage_telephony') || hasPrivilege(u, 'make_calls') || ['automations', 'incidents', 'alarms'].some((m) => hasPerm(u, m, 'read'));

telephonyRouter.get('/sounds', (req, res) => {
  if (!canListSounds(req.user)) return res.status(403).json({ error: 'FORBIDDEN', message: 'No tiene permiso para esta acción.' });
  res.json(db.prepare('SELECT id, name, duration_ms, created_at, created_by FROM sip_sounds ORDER BY name COLLATE NOCASE, id').all().map(shapeSound));
});

// Descarga el WAV convertido (para escucharlo en la configuración).
telephonyRouter.get('/sounds/:id/file', (req, res) => {
  if (!canListSounds(req.user)) return res.status(403).json({ error: 'FORBIDDEN', message: 'No tiene permiso para esta acción.' });
  const id = Number(req.params.id);
  const row = Number.isInteger(id) ? db.prepare('SELECT id, file FROM sip_sounds WHERE id = ?').get(id) : null;
  const file = row?.file ? path.join(getSettings().soundsDirLocal, path.basename(row.file)) : null;
  if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'NOT_FOUND' });
  res.set({ 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' });
  res.send(fs.readFileSync(file));
});

/** Extrae el primer archivo (y el campo "name") de un cuerpo multipart/form-data. */
function parseMultipart(buf, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  if (!m) return null;
  const delim = Buffer.from(`--${m[1] ?? m[2]}`);
  const out = { file: null, fields: {} };
  let pos = buf.indexOf(delim);
  while (pos !== -1) {
    const start = pos + delim.length;
    if (buf.subarray(start, start + 2).toString() === '--') break;
    const next = buf.indexOf(delim, start);
    if (next === -1) break;
    const part = buf.subarray(start + 2, next - 2); // quita CRLF inicial y final
    const sep = part.indexOf('\r\n\r\n');
    if (sep !== -1) {
      const head = part.subarray(0, sep).toString('utf8');
      const body = part.subarray(sep + 4);
      const nm = /name="([^"]*)"/i.exec(head)?.[1];
      const fn = /filename="([^"]*)"/i.exec(head)?.[1];
      if (fn !== undefined && !out.file) out.file = { filename: fn, data: body };
      else if (nm) out.fields[nm] = body.toString('utf8');
    }
    pos = next;
  }
  return out;
}

const uploadBody = (req, res, next) => {
  const ct = String(req.headers['content-type'] ?? '');
  if (/^application\/json/i.test(ct)) return express.json({ limit: '15mb' })(req, res, next);
  return express.raw({ type: () => true, limit: `${Math.ceil(MAX_WAV_BYTES / 1048576) + 1}mb` })(req, res, next);
};

// Cuerpos aceptados: multipart/form-data (campos «file» y «name»), JSON { name, data: <base64> } o el WAV en crudo
// (nombre en ?name= o en la cabecera X-Sound-Name). Solo WAV PCM; el servidor lo convierte a 8 kHz mono 16 bits.
telephonyRouter.post('/sounds', requirePrivilege('manage_telephony'), uploadBody, (req, res) => {
  const ct = String(req.headers['content-type'] ?? '');
  let name = String(req.query.name ?? '');
  let data = null;
  if (/^application\/json/i.test(ct)) {
    name = String(req.body?.name ?? name);
    if (typeof req.body?.data !== 'string') return bad(res, 'Falta el audio (campo «data» en base64).');
    data = Buffer.from(req.body.data, 'base64');
  } else if (Buffer.isBuffer(req.body) && /^multipart\/form-data/i.test(ct)) {
    const mp = parseMultipart(req.body, ct);
    if (!mp?.file) return bad(res, 'Falta el archivo de audio.');
    data = mp.file.data;
    name = mp.fields.name ?? name ?? mp.file.filename.replace(/\.wav$/i, '');
    if (!name) name = mp.file.filename.replace(/\.wav$/i, '');
  } else if (Buffer.isBuffer(req.body)) {
    data = req.body;
    try {
      name = name || decodeURIComponent(String(req.headers['x-sound-name'] ?? ''));
    } catch {
      return bad(res, 'El nombre del audio tiene una codificación inválida.');
    }
  }
  if (!data || !data.length) return bad(res, 'Falta el archivo de audio.');
  name = name.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (!name || name.length > MAX_NAME) return bad(res, `El nombre del audio es obligatorio (hasta ${MAX_NAME} caracteres).`);
  if (data.length > MAX_WAV_BYTES) return bad(res, 'El archivo supera el máximo de 10 MB.', 413, 'TOO_LARGE');
  if (db.prepare('SELECT COUNT(*) AS n FROM sip_sounds').get().n >= MAX_SOUNDS) return bad(res, `Se alcanzó el máximo de ${MAX_SOUNDS} audios.`, 409, 'LIMIT');
  let conv;
  try {
    conv = convertWav(data);
  } catch (e) {
    if (e instanceof WavError) return bad(res, e.message);
    throw e;
  }
  const id = Number(db.prepare('INSERT INTO sip_sounds(name, file, duration_ms, created_at, created_by) VALUES (?,?,?,?,?)').run(name, '', conv.durationMs, now(), req.user.id).lastInsertRowid);
  try {
    fs.writeFileSync(path.join(ensureSoundsDir(), `${id}.wav`), conv.buffer);
  } catch (e) {
    db.prepare('DELETE FROM sip_sounds WHERE id = ?').run(id);
    console.error('[telefonía] no se pudo guardar el audio:', e.message);
    return bad(res, 'No se pudo guardar el audio en la carpeta de sonidos.', 500, 'INTERNAL');
  }
  db.prepare('UPDATE sip_sounds SET file = ? WHERE id = ?').run(`${id}.wav`, id);
  audit(req.user.id, 'sound_uploaded', { id, name, durationMs: conv.durationMs });
  emitAdmin('config:changed', { module: 'telephony', entity: 'sound', id, action: 'created', by: req.user.username, at: now() });
  res.status(201).json(shapeSound(db.prepare('SELECT id, name, duration_ms, created_at, created_by FROM sip_sounds WHERE id = ?').get(id)));
});

telephonyRouter.delete('/sounds/:id', requirePrivilege('manage_telephony'), (req, res) => {
  const id = Number(req.params.id);
  const row = Number.isInteger(id) ? db.prepare('SELECT id, name, file FROM sip_sounds WHERE id = ?').get(id) : null;
  if (!row) return res.status(404).json({ error: 'NOT_FOUND' });
  db.prepare('DELETE FROM sip_sounds WHERE id = ?').run(id);
  if (row.file) fs.rmSync(path.join(getSettings().soundsDirLocal, path.basename(row.file)), { force: true });
  audit(req.user.id, 'sound_deleted', { id, name: row.name });
  emitAdmin('config:changed', { module: 'telephony', entity: 'sound', id, action: 'deleted', by: req.user.username, at: now() });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------------------------------------------------
// Megafonía manual
// ---------------------------------------------------------------------------------------------------------------------
telephonyRouter.post('/page', requirePrivilege('make_calls'), async (req, res) => {
  const deviceIds = req.body?.deviceIds;
  if (!Array.isArray(deviceIds) || !deviceIds.length || deviceIds.length > 100) return bad(res, 'Indique al menos una zona de megafonía.');
  const repeat = req.body?.repeat === undefined ? 1 : Number(req.body.repeat);
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > MAX_REPEAT) return bad(res, `Las repeticiones deben estar entre 1 y ${MAX_REPEAT}.`);
  if (!Number.isInteger(Number(req.body?.soundId)) || !db.prepare('SELECT 1 FROM sip_sounds WHERE id = ?').get(Number(req.body.soundId))) return bad(res, 'El audio indicado no existe.');
  if (!getSettings().enabled) return bad(res, 'La telefonía está deshabilitada.', 409, 'DISABLED');
  try {
    const { results } = await pageDevices({ deviceIds, soundId: Number(req.body.soundId), repeat, userId: req.user.id, by: req.user.username });
    res.json({ ok: results.some((r) => r.ok), results });
  } catch (e) {
    bad(res, e.message);
  }
});
