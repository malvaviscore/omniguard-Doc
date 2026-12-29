import { Router } from 'express';
import { db, audit, now, logCameraStatus } from '../db.js';
import { requirePerm, requireOperate } from '../middleware.js';
import { encryptSecret } from '../secrets.js';
import { discoverCameras, passwordOf } from '../services/video.js';
import { detect, DetectError, keepDetection, takeDetection, dropDetection, rateLimited, withDetectSlot, withBrandHints } from '../services/cameraDetect.js';
import { applyDetection, probeOnvifAndStore, markCameraError, autoAssignOne, autoTransport, cancelAutoTransport } from '../services/cameraApply.js';
import * as ptz from '../services/ptz.js';
import { parseRtspUrl, testRtspCamera } from '../services/rtsp.js';
import { getVideoSettings, saveVideoSettings } from '../services/videoSettings.js';
import { altStreams } from '../services/altStream.js';
import { transcoder, TranscodeError } from '../services/transcode.js';
import { syncAll, syncCamera, removeCamera, makeTicket, pathFor, subPathFor, streamsOf, TICKET_TTL_SEC, nodeSupportsUdp, NVR_UDP_MESSAGE } from '../services/mediamtx.js';
import { makeNodeTicket, nodeKey, hostPart } from '../services/nvrClient.js';
import { moveCamera, defaultNodeId } from '../services/nvr.js';
import { noteRemovedRecordings } from '../services/recordingsSweep.js';
import { learnMac } from '../services/cameraMac.js';
import { retentionStatus } from '../services/retentionAuto.js';
import { config } from '../config.js';
import { emitConfig } from '../realtime.js';
import { normToken, normProfiles } from '../tokenNorm.js';
import { purgeMapRefs } from '../services/mapRefs.js';
import { parseCameraIconType } from '../deviceIcons.js';
import { PASSWORD_REQUIRED, newRtspDestination } from '../services/credentialTarget.js';

const router = Router();

const SELECT = `SELECT id, name, protocol, host, port, username, (password IS NOT NULL AND password != '') AS hasPassword,
  manufacturer, model, firmware, serial, mac, profiles, live_profile_token AS liveProfileToken,
  record_profile_token AS recordProfileToken, live_uri AS liveUri, record_uri AS recordUri,
  status, last_error AS lastError, last_check AS lastCheck, created_at AS createdAt, group_id AS groupId,
  ptz_supported AS ptzSupported, ptz_presets AS ptzPresets, rtsp_transport AS rtspTransport, icon_type AS iconType, onvif_port AS onvifPort, detected_at AS detectedAt,
  (SELECT g.name FROM device_groups g WHERE g.id = cameras.group_id) AS groupName,
  nvr_id AS nvrId, record_mode AS recordMode, retention_days AS retentionDays,
  (SELECT n.name FROM nvr_nodes n WHERE n.id = cameras.nvr_id) AS nvrName,
  (SELECT n.status FROM nvr_nodes n WHERE n.id = cameras.nvr_id) AS nvrStatus FROM cameras`;

const shape = (c) => {
  if (!c) return c;
  let profiles = [];
  try {
    profiles = c.profiles ? JSON.parse(c.profiles) : [];
  } catch {
    /* vacío */
  }
  // Los tokens ONVIF pueden haberse guardado como número (0, 1, 2): se normalizan siempre a texto.
  profiles = normProfiles(profiles);
  const str = normToken;
  const out = { ...c, hasPassword: !!c.hasPassword, ptzSupported: !!c.ptzSupported, ptzPresets: c.ptzPresets == null ? null : !!c.ptzPresets, profiles, liveProfileToken: str(c.liveProfileToken), recordProfileToken: str(c.recordProfileToken) };
  if (c.protocol === 'rtsp') {
    // URLs sin credenciales (la contraseña nunca sale del servidor).
    out.mainUrl = profiles.find((p) => p.role === 'main')?.uri ?? '';
    out.subUrl = profiles.find((p) => p.role === 'sub')?.uri ?? '';
  }
  return out;
};
/** Otra dirección = otro equipo: la MAC guardada deja de valer y se busca la nueva. */
const refreshMac = (id, before, host) => {
  if (before === host) return;
  db.prepare('UPDATE cameras SET mac = NULL WHERE id = ?').run(id);
  learnMac(id, { onvif: false });
};

const getCamera = (id) => shape(db.prepare(`${SELECT} WHERE id = ?`).get(id));

function validate(body, cur = null) {
  const name = String(body?.name ?? cur?.name ?? '').trim();
  if (!name) return { error: 'El nombre es requerido.' };
  if (name.length > 120) return { error: 'Nombre demasiado largo.' };
  const host = String(body?.host ?? cur?.host ?? '').trim();
  if (!host || host.length > 253 || !/^[A-Za-z0-9.\-:[\]_]+$/.test(host)) return { error: 'Host inválido.' };
  const port = body?.port === undefined || body?.port === '' ? (cur?.port ?? 80) : Number(body.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: 'Puerto inválido (1-65535).' };
  const username = String(body?.username ?? cur?.username ?? '').trim();
  if (username.length > 64) return { error: 'Usuario demasiado largo.' };
  const password = body?.password == null ? '' : String(body.password);
  if (password.length > 128) return { error: 'Contraseña demasiado larga.' };
  const ic = parseCameraIconType(body?.iconType);
  if (ic.error) return { error: ic.error };
  const iconType = ic.skip ? (cur?.iconType ?? null) : ic.value;
  return { value: { name, host, port, username, password, iconType } };
}

/**
 * Alta/edición de cámara RTSP directo: valida las URL, extrae credenciales embebidas (decodificadas) y arma los perfiles
 * sintéticos. `cur` = cámara actual (edición). Devuelve { value } o { error }.
 */
function validateRtsp(body, cur = null) {
  const name = String(body?.name ?? cur?.name ?? '').trim();
  if (!name) return { error: 'El nombre es requerido.' };
  if (name.length > 120) return { error: 'Nombre demasiado largo.' };
  const main = parseRtspUrl(body?.mainUrl ?? cur?.mainUrl, 'La URL principal');
  if (main.error) return { error: main.error };
  const subRaw = body?.subUrl === undefined ? cur?.subUrl : body.subUrl;
  const hasSub = subRaw != null && String(subRaw).trim() !== '';
  const sub = hasSub ? parseRtspUrl(subRaw, 'La URL secundaria') : null;
  if (sub?.error) return { error: sub.error };
  let username = String(body?.username ?? cur?.username ?? '').trim();
  let password = body?.password == null ? '' : String(body.password);
  // Credenciales embebidas en la URL: tienen prioridad sobre los campos sueltos.
  const embedded = [main.value, sub?.value].find((v) => v?.username);
  if (embedded) {
    username = embedded.username;
    password = embedded.password;
  }
  if (username.length > 64) return { error: 'Usuario demasiado largo.' };
  if (password.length > 128) return { error: 'Contraseña demasiado larga.' };
  const prev = (role) => cur?.profiles?.find((p) => p.role === role);
  const mk = (token, label, role, v) => {
    const old = prev(role);
    const keep = old?.uri === v.url ? { encoding: old.encoding ?? null, width: old.width ?? null, height: old.height ?? null, audio: old.audio ?? null } : {};
    return { token, name: label, role, encoding: null, width: null, height: null, fps: null, ...keep, uri: v.url };
  };
  const ic = parseCameraIconType(body?.iconType);
  if (ic.error) return { error: ic.error };
  const profiles = [mk('rtsp_main', 'Principal', 'main', main.value)];
  if (sub) profiles.push(mk('rtsp_sub', 'Secundario', 'sub', sub.value));
  return {
    value: {
      name,
      host: main.value.host,
      port: main.value.port,
      username,
      password,
      profiles,
      liveToken: sub ? 'rtsp_sub' : 'rtsp_main',
      recordToken: 'rtsp_main',
      liveUri: (sub ?? main).value.url,
      recordUri: main.value.url,
      iconType: ic.skip ? (cur?.iconType ?? null) : ic.value,
    },
  };
}

/** `rtspTransport` del cuerpo: 'tcp' | 'udp' | 'auto' (undefined = no cambia). */
function transportField(body) {
  const t = body?.rtspTransport ?? undefined;
  if (t !== undefined && t !== 'tcp' && t !== 'udp' && t !== 'auto') return { error: 'Transporte inválido (tcp, udp o auto).' };
  return { value: t };
}

/** true (y responde 409) si se quiere dejar una cámara UDP en un NVR que no lo admite. */
function udpRefused(res, nvrId, transport) {
  if (transport !== 'udp' || !nvrId || nodeSupportsUdp(nvrId)) return false;
  res.status(409).json({ error: 'NVR_UPDATE_REQUIRED', message: NVR_UDP_MESSAGE });
  return true;
}

const setTransport = (id, t) => db.prepare('UPDATE cameras SET rtsp_transport = ? WHERE id = ?').run(t, id);

/**
 * Campos de grabación del cuerpo: nvrId (null = servidor local), recordMode ('auto' | 'off' | 'continuous') y retentionDays (null = la del
 * NVR o, en el servidor local, automática según el almacenamiento). Solo valida las claves presentes. Devuelve { value } o { error }.
 */
function recordingFields(body) {
  const out = {};
  if (body?.recordMode !== undefined) {
    if (!['auto', 'off', 'continuous'].includes(body.recordMode)) return { error: 'Grabación inválida (auto, off o continuous).' };
    out.recordMode = body.recordMode;
  }
  if (body?.retentionDays !== undefined) {
    if (body.retentionDays === null || body.retentionDays === '') out.retentionDays = null;
    else {
      const d = Number(body.retentionDays);
      if (!Number.isInteger(d) || d < 1 || d > 3650) return { error: 'Retención inválida (1 a 3650 días).' };
      out.retentionDays = d;
    }
  }
  if (body?.nvrId !== undefined) {
    if (body.nvrId === null || body.nvrId === '') out.nvrId = null;
    else {
      const n = Number(body.nvrId);
      if (!Number.isInteger(n) || !db.prepare('SELECT 1 FROM nvr_nodes WHERE id = ?').get(n)) return { error: 'El NVR indicado no existe.' };
      out.nvrId = n;
    }
  }
  return { value: out };
}

/** Cámara nueva sin grabador elegido: va al NVR dedicado disponible y, si no hay, al servidor local. */
const withDefaultNvr = (f, transport) => (f.nvrId === undefined ? { ...f, nvrId: defaultNodeId(transport) } : f);

/** Aplica los campos de grabación ya validados. La sincronización con MediaMTX/NVR la hace quien llama (syncCamera). */
function applyRecording(id, f) {
  if (f.recordMode !== undefined) db.prepare('UPDATE cameras SET record_mode = ? WHERE id = ?').run(f.recordMode, id);
  if (f.retentionDays !== undefined) db.prepare('UPDATE cameras SET retention_days = ? WHERE id = ?').run(f.retentionDays, id);
  if (f.nvrId !== undefined) moveCamera(id, f.nvrId, { sync: false });
  return Object.keys(f).length > 0;
}

router.post('/discover', requirePerm('video', 'write'), async (req, res) => {
  const found = await withBrandHints(await discoverCameras(5000));
  const known = new Set(db.prepare('SELECT host, port FROM cameras').all().map((c) => `${c.host}:${c.port}`));
  res.json({ devices: found.map((d) => ({ ...d, known: known.has(`${d.host}:${d.port}`) })) });
});

// Retención automática del servidor local: días calculados según el almacenamiento (null = todavía sin cálculo).
router.get('/retention', requirePerm('video', 'read'), (req, res) => res.json(retentionStatus()));

// Ajustes globales de video. Cambiar "Inicio rápido" o la grabación en el servidor re-sincroniza las paths (MediaMTX local y NVR) en segundo plano.
// `convertAvailable`: hay FFmpeg en el servidor (no se guarda; solo se informa).
const withAvailability = (settings) => ({ ...settings, convertAvailable: transcoder.available() });
router.get('/settings', requirePerm('video', 'read'), (req, res) => res.json(withAvailability(getVideoSettings())));
router.put('/settings', requirePerm('video', 'write'), (req, res) => {
  for (const k of ['quickStart', 'centralNvr', 'convertVideo']) {
    if (req.body?.[k] !== undefined && typeof req.body[k] !== 'boolean')
      return res.status(400).json({ error: 'VALIDATION', message: `${k} debe ser verdadero o falso.` });
  }
  const before = getVideoSettings();
  const next = saveVideoSettings(req.body);
  const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => before[k] !== v));
  if (Object.keys(changed).length) {
    audit(req.user.id, 'video_settings_updated', changed);
    emitConfig({ module: 'video', entity: 'settings', action: 'updated', by: req.user.username });
    syncAll();
    if (changed.convertVideo === false) transcoder.stopLive();
  }
  res.json(withAvailability(next));
});

router.get('/cameras', requirePerm('video', 'read'), (req, res) => {
  res.json(db.prepare(`${SELECT} ORDER BY name`).all().map(shape));
});

router.get('/cameras/:id', requirePerm('video', 'read'), (req, res) => {
  const c = getCamera(req.params.id);
  if (!c) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(c);
});

/**
 * Alta con una detección previa (POST /detect): el servidor usa el resultado guardado (no confía en URLs del cliente).
 * Cuerpo: { name, host, username, password, detectionId, liveProfileToken?, recordProfileToken? }.
 */
function createFromDetection(req, res) {
  const rec = recordingFields(req.body);
  if (rec.error) return res.status(400).json({ error: 'VALIDATION', message: rec.error });
  const kept = takeDetection(req.body.detectionId, req.user.id);
  if (!kept) return res.status(410).json({ error: 'DETECTION_EXPIRED', message: 'La detección venció. Vuelva a detectar.' });
  const name = String(req.body?.name ?? '').trim();
  if (!name) return res.status(400).json({ error: 'VALIDATION', message: 'El nombre es requerido.' });
  if (name.length > 120) return res.status(400).json({ error: 'VALIDATION', message: 'Nombre demasiado largo.' });
  const username = String(req.body?.username ?? '').trim() || (kept.result.username ?? '');
  const password = req.body?.password == null ? '' : String(req.body.password);
  if (username.length > 64) return res.status(400).json({ error: 'VALIDATION', message: 'Usuario demasiado largo.' });
  if (password.length > 128) return res.status(400).json({ error: 'VALIDATION', message: 'Contraseña demasiado larga.' });
  const icd = parseCameraIconType(req.body?.iconType);
  if (icd.error) return res.status(400).json({ error: 'VALIDATION', message: icd.error });
  const host = String(req.body?.host ?? kept.host).trim();
  if (host !== kept.host) return res.status(400).json({ error: 'VALIDATION', message: 'El host no coincide con la detección. Vuelva a detectar.' });
  const tr = transportField(req.body);
  if (tr.error) return res.status(400).json({ error: 'VALIDATION', message: tr.error });
  const chosen = tr.value === 'tcp' || tr.value === 'udp' ? tr.value : kept.result.rtspTransport;
  if (udpRefused(res, rec.value.nvrId, chosen)) return;
  const r = { ...kept.result, rtspTransport: chosen, ...(kept.result.username ? { username } : {}) };
  const info = db
    .prepare(`INSERT INTO cameras(name, protocol, host, port, username, password, status, created_at) VALUES (?,?,?,?,?,?,'unknown',?)`)
    .run(name, r.method, host, r.method === 'onvif' ? r.onvifPort : r.rtspPort, username, password ? encryptSecret(password) : null, now());
  const id = Number(info.lastInsertRowid);
  applyDetection(id, r, {
    preserve: false,
    log: false,
    liveToken: req.body?.liveProfileToken === '' ? undefined : req.body?.liveProfileToken ?? undefined,
    recordToken: req.body?.recordProfileToken === '' ? undefined : req.body?.recordProfileToken ?? undefined,
  });
  dropDetection(req.body.detectionId);
  if (!icd.skip && icd.value) db.prepare('UPDATE cameras SET icon_type=? WHERE id=?').run(icd.value, id);
  if (applyRecording(id, withDefaultNvr(rec.value, chosen))) syncCamera(id);
  audit(req.user.id, 'camera_created', { id, name, host, port: r.method === 'onvif' ? r.onvifPort : r.rtspPort, protocol: r.method, detected: true });
  emitConfig({ module: 'video', entity: 'camera', id, action: 'created', by: req.user.username });
  return res.status(201).json(getCamera(id));
}

router.post('/cameras', requirePerm('video', 'write'), (req, res) => {
  if (req.body?.detectionId) return createFromDetection(req, res);
  const protocol = req.body?.protocol ?? 'onvif';
  if (protocol !== 'onvif' && protocol !== 'rtsp')
    return res.status(400).json({ error: 'VALIDATION', message: 'Protocolo inválido (onvif o rtsp).' });
  const rec = recordingFields(req.body);
  if (rec.error) return res.status(400).json({ error: 'VALIDATION', message: rec.error });
  const tr = transportField(req.body);
  if (tr.error) return res.status(400).json({ error: 'VALIDATION', message: tr.error });
  if (udpRefused(res, rec.value.nvrId, tr.value)) return;
  if (protocol === 'rtsp') {
    const r = validateRtsp(req.body);
    if (r.error) return res.status(400).json({ error: 'VALIDATION', message: r.error });
    const c = r.value;
    const info = db
      .prepare(
        `INSERT INTO cameras(name, protocol, host, port, username, password, profiles, live_profile_token, record_profile_token,
           live_uri, record_uri, icon_type, status, created_at) VALUES (?,'rtsp',?,?,?,?,?,?,?,?,?,?,'unknown',?)`
      )
      .run(c.name, c.host, c.port, c.username, c.password ? encryptSecret(c.password) : null, JSON.stringify(c.profiles),
        c.liveToken, c.recordToken, c.liveUri, c.recordUri, c.iconType, now());
    const id = Number(info.lastInsertRowid);
    if (tr.value === 'udp') setTransport(id, 'udp');
    applyRecording(id, withDefaultNvr(rec.value, tr.value));
    audit(req.user.id, 'camera_created', { id, name: c.name, host: c.host, port: c.port, protocol: 'rtsp', iconType: c.iconType });
    syncCamera(id);
    if (tr.value === 'auto') autoTransport(id);
    emitConfig({ module: 'video', entity: 'camera', id, action: 'created', by: req.user.username });
    return res.status(201).json(getCamera(id));
  }
  const v = validate(req.body);
  if (v.error) return res.status(400).json({ error: 'VALIDATION', message: v.error });
  const { name, host, port, username, password, iconType } = v.value;
  const info = db
    .prepare(
      `INSERT INTO cameras(name, host, port, username, password, icon_type, status, created_at) VALUES (?,?,?,?,?,?,'unknown',?)`
    )
    .run(name, host, port, username, password ? encryptSecret(password) : null, iconType, now());
  if (tr.value === 'udp') setTransport(Number(info.lastInsertRowid), 'udp');
  applyRecording(Number(info.lastInsertRowid), withDefaultNvr(rec.value, tr.value));
  audit(req.user.id, 'camera_created', { id: info.lastInsertRowid, name, host, port, iconType });
  emitConfig({ module: 'video', entity: 'camera', id: Number(info.lastInsertRowid), action: 'created', by: req.user.username });
  res.status(201).json(getCamera(info.lastInsertRowid));
  // Sin clic extra: se leen los perfiles y se asignan visualización/grabación en segundo plano (el estado llega por config:changed).
  autoAssignOne(db.prepare('SELECT * FROM cameras WHERE id = ?').get(info.lastInsertRowid))
    .then((ok) => ok && tr.value === 'auto' && autoTransport(Number(info.lastInsertRowid)))
    .catch(() => {});
});

// ---------- Detección automática de streams ----------

const DETECT_STATUS = { INVALID: 400, BUSY: 429, AUTH: 422, NOT_FOUND: 422, UNREACHABLE: 422 };
const sendDetectError = (res, e) => {
  if (!(e instanceof DetectError)) throw e;
  res.status(DETECT_STATUS[e.code] ?? 422).json({ error: `DETECT_${e.code}`, message: e.message, warnings: e.warnings ?? [] });
};

const intOrNull = (v) => (v === undefined || v === null || v === '' ? null : Number(v));

/** Resultado de detección apto para el cliente (sin credenciales; la URL ya no las lleva). */
const publicDetection = (r, detectionId) => ({
  detectionId,
  method: r.method,
  onvifPort: r.onvifPort ?? null,
  rtspPort: r.rtspPort ?? null,
  family: r.family ?? null,
  device: r.device ?? null,
  streams: r.streams.map((s) => ({ token: String(s.token), name: s.name ?? null, url: s.url, width: s.width ?? null, height: s.height ?? null, codec: s.codec ?? null, fps: s.fps ?? null, role: s.role ?? null })),
  ptz: { supported: !!r.ptz?.supported },
  rtspTransport: r.rtspTransport ?? 'tcp',
  brand: r.brand ?? null,
  warnings: r.warnings ?? [],
});

router.post('/detect', requirePerm('video', 'write'), async (req, res, next) => {
  try {
    const b = req.body ?? {};
    const host = String(b.host ?? '').trim();
    const username = String(b.username ?? '').trim();
    const password = b.password == null ? '' : String(b.password);
    if (!host) return res.status(400).json({ error: 'VALIDATION', message: 'El host es requerido.' });
    if (username.length > 64) return res.status(400).json({ error: 'VALIDATION', message: 'Usuario demasiado largo.' });
    if (password.length > 128) return res.status(400).json({ error: 'VALIDATION', message: 'Contraseña demasiado larga.' });
    if (b.only !== undefined && b.only !== 'onvif' && b.only !== 'rtsp') return res.status(400).json({ error: 'VALIDATION', message: 'only debe ser onvif o rtsp.' });
    const brand = b.brand || null;
    if (brand !== null && brand !== 'yoosee') return res.status(400).json({ error: 'VALIDATION', message: 'brand debe ser yoosee.' });
    if (rateLimited(req.user.id)) return res.status(429).json({ error: 'RATE_LIMIT', message: 'Demasiadas detecciones seguidas. Espere un minuto.' });
    const result = await withDetectSlot(() =>
      detect({ host, username, password, onvifPort: intOrNull(b.onvifPort), rtspPort: intOrNull(b.rtspPort) ?? 554, only: b.only, brand })
    );
    res.json(publicDetection(result, keepDetection(req.user.id, host, result)));
  } catch (e) {
    try {
      sendDetectError(res, e);
    } catch (err) {
      next(err);
    }
  }
});

router.post('/cameras/:id/detect', requirePerm('video', 'write'), async (req, res, next) => {
  try {
    const row = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
    if (!row) return res.status(404).json({ error: 'NOT_FOUND' });
    if (rateLimited(req.user.id)) return res.status(429).json({ error: 'RATE_LIMIT', message: 'Demasiadas detecciones seguidas. Espere un minuto.' });
    let password;
    try {
      password = passwordOf(row);
    } catch (e) {
      return res.status(409).json({ error: 'PASSWORD_UNREADABLE', message: e.message });
    }
    try {
      const result = await withDetectSlot(() =>
        detect({
          host: row.host,
          username: row.username,
          password,
          onvifPort: row.protocol === 'onvif' ? row.onvif_port || row.port : row.onvif_port,
          rtspPort: row.protocol === 'rtsp' ? row.port : 554,
        })
      );
      applyDetection(row.id, result, { userId: req.user.id, preserve: true });
      res.json({ ...getCamera(row.id), detection: publicDetection(result, null) });
    } catch (e) {
      if (e instanceof DetectError && e.code !== 'BUSY' && e.code !== 'INVALID') {
        markCameraError(row.id, e.message);
        audit(req.user.id, 'camera_probe_failed', { id: row.id, name: row.name, error: e.message });
        emitConfig({ module: 'video', entity: 'camera', id: row.id, action: 'updated', by: req.user.username });
      }
      sendDetectError(res, e);
    }
  } catch (e) {
    next(e);
  }
});

router.put('/cameras/:id', requirePerm('video', 'write'), (req, res) => {
  const cur = getCamera(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  const recf = recordingFields(req.body);
  if (recf.error) return res.status(400).json({ error: 'VALIDATION', message: recf.error });
  const tr = transportField(req.body);
  if (tr.error) return res.status(400).json({ error: 'VALIDATION', message: tr.error });
  const explicit = tr.value === 'tcp' || tr.value === 'udp' ? tr.value : null;
  const nextNvr = recf.value.nvrId !== undefined ? recf.value.nvrId : cur.nvrId;
  const nextTransport = explicit ?? cur.rtspTransport;
  // Solo cuando el cambio lo introduce: editar otra cosa de una cámara que ya estaba así no se bloquea.
  if ((cur.rtspTransport !== 'udp' || nextNvr !== cur.nvrId) && udpRefused(res, nextNvr, nextTransport)) return;
  const applyTransport = () => {
    if (!explicit) return;
    cancelAutoTransport(cur.id);
    setTransport(cur.id, explicit);
  };
  if (cur.protocol === 'rtsp') {
    const r = validateRtsp(req.body, cur);
    if (r.error) return res.status(400).json({ error: 'VALIDATION', message: r.error });
    const c = r.value;
    // c.password es la que quedará guardada (la embebida en la URL manda): vacía = se conservaría la actual.
    const had = [...cur.profiles.map((p) => p.uri), cur.liveUri, cur.recordUri];
    if (cur.hasPassword && !c.password && newRtspDestination(had, c.profiles.map((p) => p.uri))) return res.status(409).json(PASSWORD_REQUIRED);
    db.prepare(
      `UPDATE cameras SET name=?, host=?, port=?, username=?, profiles=?, live_profile_token=?, record_profile_token=?,
         live_uri=?, record_uri=?, icon_type=? WHERE id=?`
    ).run(c.name, c.host, c.port, c.username, JSON.stringify(c.profiles), c.liveToken, c.recordToken, c.liveUri, c.recordUri, c.iconType, cur.id);
    if (c.password) db.prepare('UPDATE cameras SET password=? WHERE id=?').run(encryptSecret(c.password), cur.id);
    refreshMac(cur.id, cur.host, c.host);
    applyTransport();
    applyRecording(cur.id, recf.value);
    audit(req.user.id, 'camera_updated', { id: cur.id, name: c.name, host: c.host, port: c.port, protocol: 'rtsp', iconType: c.iconType, passwordChanged: !!c.password, ...recf.value });
    ptz.dropCamera(cur.id);
    syncCamera(cur.id);
    if (tr.value === 'auto') autoTransport(cur.id);
    emitConfig({ module: 'video', entity: 'camera', id: cur.id, action: 'updated', by: req.user.username });
    return res.json(getCamera(cur.id));
  }
  const v = validate(req.body, cur);
  if (v.error) return res.status(400).json({ error: 'VALIDATION', message: v.error });
  const { name, host, port, username, password, iconType } = v.value;

  const tokens = new Set(cur.profiles.map((p) => String(p.token)));
  const pick = (key, curVal) => {
    const val = req.body?.[key];
    if (val === undefined) return curVal;
    if (val == null || val === '') return null;
    return tokens.has(normToken(val)) ? normToken(val) : undefined;
  };
  const live = pick('liveProfileToken', cur.liveProfileToken);
  const rec = pick('recordProfileToken', cur.recordProfileToken);
  if (live === undefined || rec === undefined)
    return res.status(400).json({ error: 'VALIDATION', message: 'Perfil inexistente (leer perfiles primero).' });
  const uriOf = (t) => cur.profiles.find((p) => String(p.token) === String(t))?.uri ?? null;
  if (cur.hasPassword && !password && (host.toLowerCase() !== String(cur.host).toLowerCase() || port !== (cur.onvifPort || cur.port)))
    return res.status(409).json(PASSWORD_REQUIRED);

  db.prepare(
    `UPDATE cameras SET name=?, host=?, port=?, onvif_port=?, username=?, live_profile_token=?, record_profile_token=?,
       live_uri=?, record_uri=?, icon_type=? WHERE id=?`
  ).run(name, host, port, port, username, live, rec, live != null ? uriOf(live) : null, rec != null ? uriOf(rec) : null, iconType, cur.id);
  if (password) db.prepare('UPDATE cameras SET password=? WHERE id=?').run(encryptSecret(password), cur.id);
  refreshMac(cur.id, cur.host, host);
  applyTransport();
  applyRecording(cur.id, recf.value);
  audit(req.user.id, 'camera_updated', { id: cur.id, name, host, port, iconType, passwordChanged: !!password, ...recf.value });
  ptz.dropCamera(cur.id);
  syncCamera(cur.id);
  if (tr.value === 'auto') autoTransport(cur.id);
  emitConfig({ module: 'video', entity: 'camera', id: cur.id, action: 'updated', by: req.user.username });
  res.json(getCamera(cur.id));
});

router.delete('/cameras/:id', requirePerm('video', 'write'), (req, res) => {
  const cur = getCamera(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  // Cámara local: anotar (antes de borrar la fila) para que sus grabaciones se limpien al vencer.
  if (!cur.nvrId) noteRemovedRecordings(cur.id, cur.retentionDays);
  db.prepare('DELETE FROM cameras WHERE id = ?').run(cur.id);
  db.prepare('DELETE FROM camera_nvr_history WHERE camera_id = ?').run(cur.id);
  purgeMapRefs('camera', cur.id, req.user.username);
  audit(req.user.id, 'camera_deleted', { id: cur.id, name: cur.name });
  removeCamera(cur.id, cur.nvrId);
  ptz.dropCamera(cur.id);
  emitConfig({ module: 'video', entity: 'camera', id: cur.id, action: 'deleted', by: req.user.username });
  res.json({ ok: true });
});

// Ticket para ver video en vivo por WebRTC (WHEP) contra MediaMTX. Las credenciales de la cámara nunca salen.
// Con ?compat=1 se entrega video en H.264 que cualquier equipo muestra (siempre desde el MediaMTX local): otro stream de la
// cámara que ya venga así (solo si el visor lo admite, alt=1) y, si no hay, la versión convertida.
router.get('/cameras/:id/live', requirePerm('video', 'read'), async (req, res) => {
  const c = getCamera(req.params.id);
  if (!c) return res.status(404).json({ error: 'NOT_FOUND' });
  const { main, sub } = streamsOf(c);
  if (!main)
    return res.status(409).json({ error: 'NO_LIVE_URI', message: 'La cámara no tiene perfil de visualización (leer perfiles primero).' });
  // quality=main|sub; sin parámetro: la liviana si existe (compatibilidad). Sin sub-stream siempre se usa la principal.
  const q = req.query.quality;
  if (q !== undefined && q !== 'main' && q !== 'sub')
    return res.status(400).json({ error: 'VALIDATION', message: 'quality debe ser main o sub.' });
  const quality = q === 'main' || !sub ? 'main' : 'sub';
  const chosen = quality === 'main' ? main : sub;
  const path = quality === 'main' ? pathFor(c.id) : subPathFor(c.id);
  const host = req.hostname.includes(':') ? `[${req.hostname}]` : req.hostname;
  let base = config.mediamtxPublicUrl || `http://${host}:8889`;
  let ticket;
  if (c.nvrId) {
    // Cámara de un NVR: el ticket se firma con la clave del nodo y el video sale directo de su MediaMTX.
    const node = db.prepare('SELECT * FROM nvr_nodes WHERE id = ?').get(c.nvrId);
    if (!node) return res.status(409).json({ error: 'NVR_MISSING', message: 'El NVR de esta cámara ya no existe.' });
    if (node.status === 'offline')
      return res.status(503).json({ error: 'NVR_OFFLINE', message: `No disponible (NVR «${node.name}» sin conexión).` });
    base = `http://${hostPart(node.host)}:${node.webrtc_port}`;
    ticket = makeNodeTicket(nodeKey(node), { userId: req.user.id, path, action: 'read' });
  } else ticket = makeTicket(req.user.id, path);
  const dim = (s) => (s ? { width: s.width, height: s.height } : null);
  if (req.query.compat === '1') {
    const row = db.prepare('SELECT * FROM cameras WHERE id = ?').get(c.id);
    const alt = req.query.alt === '1' ? await altStreams.acquire(row, quality) : null;
    const sendAlt = () =>
      res.json({
        proxyPath: `/api/video/whep/${alt.path}`,
        whepUrl: `${config.mediamtxPublicUrl || `http://${host}:8889`}/${alt.path}/whep`,
        ticket: makeTicket(req.user.id, alt.path),
        expiresIn: TICKET_TTL_SEC,
        codec: 'H264',
        quality,
        width: alt.width,
        height: alt.height,
        hasSub: !!sub,
        main: dim(main),
        sub: dim(sub),
        converted: false,
        alternative: alt.name,
        limited: false,
      });
    if (alt?.adequate) return sendAlt();
    let conv;
    try {
      conv = await transcoder.acquire(row, quality, req.user.id);
    } catch (e) {
      if (!(e instanceof TranscodeError)) throw e;
      if (alt) return sendAlt();
      return res.status(503).json({ error: e.code, message: e.message });
    }
    return res.json({
      proxyPath: `/api/video/whep/${conv.path}`,
      whepUrl: `${config.mediamtxPublicUrl || `http://${host}:8889`}/${conv.path}/whep`,
      ticket: makeTicket(req.user.id, conv.path),
      expiresIn: TICKET_TTL_SEC,
      codec: conv.codec,
      quality: conv.quality,
      width: conv.width,
      height: conv.height,
      hasSub: !!sub,
      main: dim(main),
      sub: dim(sub),
      converted: true,
      limited: conv.limited,
    });
  }
  res.json({
    proxyPath: `/api/video/whep/${path}`, // intermediario WHEP del servidor (relativo a la base de la API)
    whepUrl: `${base}/${path}/whep`,
    ticket,
    expiresIn: TICKET_TTL_SEC,
    codec: chosen.codec,
    quality,
    width: chosen.width,
    height: chosen.height,
    hasSub: !!sub,
    main: dim(main),
    sub: dim(sub),
    converted: false,
    limited: false,
  });
});

/** Prueba de conexión de una cámara RTSP directo: DESCRIBE de principal y secundario; actualiza estado y códecs. */
async function testRtsp(req, res, row) {
  const cur = getCamera(row.id);
  const t = await testRtspCamera(row, cur.profiles);
  const fail = (msg) => {
    db.prepare(`UPDATE cameras SET status='error', last_error=?, last_check=? WHERE id=?`).run(msg, now(), row.id);
    logCameraStatus(row.id, 'error');
    audit(req.user.id, 'camera_probe_failed', { id: row.id, name: row.name, error: msg });
    res.status(502).json({ error: 'PROBE_FAILED', message: msg, camera: getCamera(row.id) });
  };
  if (t.error) return fail(t.error);
  if (!t.main?.ok) return fail(`Principal: ${t.main?.message ?? 'sin URL'}`);
  const profiles = cur.profiles.map((p) => {
    const r = p.role === 'main' ? t.main : p.role === 'sub' ? t.sub : null;
    if (!r?.ok) return p;
    return {
      ...p,
      encoding: r.video?.codec ?? p.encoding ?? null,
      width: r.video?.width ?? p.width ?? null,
      height: r.video?.height ?? p.height ?? null,
      audio: r.audio?.codec ?? null,
    };
  });
  const subErr = t.sub && !t.sub.ok ? `Secundario: ${t.sub.message}` : null;
  db.prepare(`UPDATE cameras SET profiles=?, status='online', last_error=?, last_check=? WHERE id=?`).run(
    JSON.stringify(profiles), subErr, now(), row.id
  );
  logCameraStatus(row.id, 'online');
  learnMac(row.id, { onvif: false });
  audit(req.user.id, 'camera_probed', { id: row.id, name: row.name, protocol: 'rtsp', ok: true, subError: subErr });
  syncCamera(row.id);
  emitConfig({ module: 'video', entity: 'camera', id: row.id, action: 'updated', by: req.user.username });
  const warnings = [...t.warnings, ...(subErr ? [subErr] : [])];
  const summary = (label, r) =>
    r?.ok
      ? { label, ok: true, video: r.video, audio: r.audio }
      : r
        ? { label, ok: false, message: r.message }
        : null;
  res.json({ ...getCamera(row.id), test: { results: [summary('Principal', t.main), summary('Secundario', t.sub)].filter(Boolean), warnings } });
}

// /test y /probe hacen lo mismo: lectura de perfiles ONVIF o prueba de conexión RTSP según el protocolo de la cámara.
router.post('/cameras/:id/test', requirePerm('video', 'write'), (req, res, next) => probeOrTest(req, res).catch(next));
router.post('/cameras/:id/probe', requirePerm('video', 'write'), (req, res, next) => probeOrTest(req, res).catch(next));

async function probeOrTest(req, res) {
  const row = db.prepare('SELECT * FROM cameras WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'NOT_FOUND' });
  if (row.protocol === 'rtsp') return testRtsp(req, res, row);
  try {
    const { info } = await probeOnvifAndStore(row);
    audit(req.user.id, 'camera_probed', { id: row.id, name: row.name, profiles: info.profiles.length });
    emitConfig({ module: 'video', entity: 'camera', id: row.id, action: 'updated', by: req.user.username });
    res.json(getCamera(row.id));
  } catch (e) {
    const msg = String(e?.message ?? e).slice(0, 300);
    markCameraError(row.id, msg);
    audit(req.user.id, 'camera_probe_failed', { id: row.id, name: row.name, error: msg });
    // Error de la cámara (no del servidor): 502 con mensaje y la cámara actualizada.
    res.status(502).json({ error: 'PROBE_FAILED', message: msg, camera: getCamera(row.id) });
  }
}

// ---------- PTZ ----------

const ptzError = (res, e) => {
  if (e instanceof ptz.PtzError) {
    // Se acaba de saber que la cámara no admite posiciones: las interfaces deben ocultar los controles.
    if (e.presetsLearned) emitConfig({ module: 'video', entity: 'camera', id: e.presetsLearned, action: 'updated', by: null });
    if (e.code === 'PTZ_NO_SOPORTADO') return res.status(409).json({ error: 'PTZ_NO_SOPORTADO', message: e.message });
    return res.status(502).json({ error: 'PTZ_ERROR', message: e.message });
  }
  throw e;
};

/** Valida la cámara: existe y tiene PTZ (409 PTZ_NO_SOPORTADO si no). Devuelve la cámara o null (ya respondió). */
function ptzCamera(req, res) {
  const c = getCamera(req.params.id);
  if (!c) {
    res.status(404).json({ error: 'NOT_FOUND' });
    return null;
  }
  if (!c.ptzSupported) {
    res.status(409).json({ error: 'PTZ_NO_SOPORTADO', message: 'La cámara no tiene PTZ.' });
    return null;
  }
  return c;
}

const ptzHandler = (fn) => async (req, res, next) => {
  try {
    const c = ptzCamera(req, res);
    if (!c) return;
    await fn(req, res, c);
  } catch (e) {
    try {
      ptzError(res, e);
    } catch (err) {
      next(err);
    }
  }
};

// Una sola auditoría 'camera_ptz_session' por usuario y cámara cada 10 minutos (no por movimiento).
const ptzSessions = new Map();
const PTZ_SESSION_MS = 10 * 60 * 1000;
function auditPtzSession(user, c) {
  const key = `${user.id}:${c.id}`;
  const t = Date.now();
  if (t - (ptzSessions.get(key) ?? 0) < PTZ_SESSION_MS) return;
  ptzSessions.set(key, t);
  if (ptzSessions.size > 1000) for (const [k, v] of ptzSessions) if (t - v > PTZ_SESSION_MS) ptzSessions.delete(k);
  audit(user.id, 'camera_ptz_session', { id: c.id, name: c.name });
}

const unit = (v, def = 0) => {
  if (v === undefined || v === null || v === '') return def;
  const n = Number(v);
  return Number.isFinite(n) && n >= -1 && n <= 1 ? n : NaN;
};
const presetToken = (t) => typeof t === 'string' && t.length > 0 && t.length <= 128 && !/[\u0000-\u001f<>&"']/.test(t);

router.post('/cameras/:id/ptz/move', requireOperate('video'), ptzHandler(async (req, res, c) => {
  const x = unit(req.body?.x);
  const y = unit(req.body?.y);
  const zoom = unit(req.body?.zoom);
  const speed = unit(req.body?.speed, 1);
  if ([x, y, zoom, speed].some(Number.isNaN) || speed <= 0)
    return res.status(400).json({ error: 'VALIDATION', message: 'x, y y zoom deben estar entre -1 y 1; speed entre 0 y 1.' });
  auditPtzSession(req.user, c);
  const r = await ptz.continuousMove(c.id, { x, y, zoom, speed }, req.user.id);
  res.json({ ok: true, sent: r.sent !== false, leaseMs: ptz.LEASE_MS });
}));

router.post('/cameras/:id/ptz/stop', requireOperate('video'), ptzHandler(async (req, res, c) => {
  await ptz.stop(c.id, { panTilt: req.body?.panTilt !== false, zoom: req.body?.zoom !== false }, req.user.id);
  res.json({ ok: true });
}));

router.get('/cameras/:id/ptz/presets', requirePerm('video', 'read'), ptzHandler(async (req, res, c) => {
  res.json({ presets: await ptz.getPresets(c.id) });
}));

router.post('/cameras/:id/ptz/presets/:token/goto', requireOperate('video'), ptzHandler(async (req, res, c) => {
  if (!presetToken(req.params.token)) return res.status(400).json({ error: 'VALIDATION', message: 'Preset inválido.' });
  const speed = req.body?.speed === undefined ? null : unit(req.body.speed, 1);
  if (Number.isNaN(speed)) return res.status(400).json({ error: 'VALIDATION', message: 'speed debe estar entre 0 y 1.' });
  auditPtzSession(req.user, c);
  await ptz.gotoPreset(c.id, req.params.token, speed);
  res.json({ ok: true });
}));

router.post('/cameras/:id/ptz/presets', requirePerm('video', 'write'), ptzHandler(async (req, res, c) => {
  const name = String(req.body?.name ?? '').trim();
  if (!name || name.length > 64) return res.status(400).json({ error: 'VALIDATION', message: 'El nombre del preset es requerido (máx. 64 caracteres).' });
  const { token } = await ptz.setPreset(c.id, name);
  audit(req.user.id, 'camera_ptz_preset_set', { id: c.id, name: c.name, preset: name });
  res.status(201).json({ token, name });
}));

router.delete('/cameras/:id/ptz/presets/:token', requirePerm('video', 'write'), ptzHandler(async (req, res, c) => {
  if (!presetToken(req.params.token)) return res.status(400).json({ error: 'VALIDATION', message: 'Preset inválido.' });
  const known = (await ptz.getPresets(c.id)).find((p) => p.token === req.params.token);
  await ptz.removePreset(c.id, req.params.token);
  audit(req.user.id, 'camera_ptz_preset_removed', { id: c.id, name: c.name, preset: known?.name ?? req.params.token });
  res.json({ ok: true });
}));

export default router;
