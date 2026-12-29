import net from 'node:net';
import { db, audit, now } from '../db.js';
import { setDeviceStatus } from '../mqtt.js';
import { emitConfig } from '../realtime.js';
import { agentRequest } from './nvrClient.js';
import { syncNode, syncCamera, removeFromNode, nodeSupportsUdp } from './mediamtx.js';
import { noteRemovedRecordings, forgetRemovedRecordings } from './recordingsSweep.js';
import { raiseSystemAlarm, resolveSystemAlarm } from './alarms.js';

// Nodos NVR: estado (consulta firmada al agente cada 15 s), asignación de cámaras e historial de asignaciones.
// Cada nodo tiene una fila espejo en `devices` (category 'nvr', nvr_nodes.device_id): de ahí salen lista, grupo, ícono, mapa y
// el evento 'device:status' (alarmas técnicas y automatizaciones sin cambios). El estado del espejo lo fija este módulo.

const log = (...a) => console.log('[nvr]', ...a);

export const POLL_MS = Number(process.env.NVR_POLL_MS) || 15_000; // cada 15 s (NVR_POLL_MS solo para pruebas)
export const FAILS_TO_OFFLINE = 3;
export const DISK_FAULT_PERCENT = 90;

export const getNode = (id) => db.prepare('SELECT * FROM nvr_nodes WHERE id = ?').get(id);

/** Representación pública de un nodo: nunca incluye la clave. */
export function publicNode(n) {
  if (!n) return n;
  const dev = n.device_id ? db.prepare('SELECT location, group_id, icon, (SELECT g.name FROM device_groups g WHERE g.id = devices.group_id) AS groupName FROM devices WHERE id = ?').get(n.device_id) : null;
  const used = n.disk_total ? Math.round(((n.disk_total - (n.disk_free ?? 0)) / n.disk_total) * 1000) / 10 : null;
  return {
    id: n.id,
    deviceId: n.device_id,
    name: n.name,
    host: n.host,
    agentPort: n.agent_port,
    webrtcPort: n.webrtc_port,
    maxCameras: n.max_cameras,
    defaultRetentionDays: n.default_retention_days,
    location: dev?.location ?? '',
    groupId: dev?.group_id ?? null,
    groupName: dev?.groupName ?? null,
    status: n.status,
    version: n.version,
    cpuPercent: n.cpu_percent,
    memPercent: n.mem_percent,
    diskTotal: n.disk_total,
    diskFree: n.disk_free,
    diskUsedPercent: used,
    recordingCameras: n.recording_cameras,
    lastSeen: n.last_seen,
    lastError: n.last_error,
    createdAt: n.created_at,
    cameraCount: db.prepare('SELECT COUNT(*) AS c FROM cameras WHERE nvr_id = ?').get(n.id).c,
    autoAssign: !!n.auto_assign, // pendiente: tomará las cámaras del servidor cuando responda
    hasKey: true,
  };
}

/** isDefault: el NVR al que van las cámaras nuevas si no se elige otro grabador. */
export function listNodes() {
  const def = defaultNodeId();
  return db.prepare('SELECT * FROM nvr_nodes ORDER BY name COLLATE NOCASE').all().map((n) => ({ ...publicNode(n), isDefault: n.id === def }));
}

// ---------- Estado ----------

const fails = new Map(); // id -> fallos consecutivos
const inFlight = new Set();

function applyStatus(node, status, payload, extra = {}) {
  db.prepare(
    `UPDATE nvr_nodes SET status = ?, last_error = ?, version = COALESCE(?, version), cpu_percent = COALESCE(?, cpu_percent),
       mem_percent = COALESCE(?, mem_percent), disk_total = COALESCE(?, disk_total), disk_free = COALESCE(?, disk_free),
       recording_cameras = COALESCE(?, recording_cameras), last_seen = CASE WHEN ? THEN ? ELSE last_seen END WHERE id = ?`
  ).run(status, extra.error ?? null, extra.version ?? null, extra.cpu ?? null, extra.mem ?? null, extra.diskTotal ?? null, extra.diskFree ?? null, extra.recording ?? null, extra.seen ? 1 : 0, now(), node.id);
  if (node.device_id) setDeviceStatus(node.device_id, status, payload);
  emitConfig({ module: 'devices', entity: 'nvr', id: node.id, action: 'status', by: null });
  nodeAlarm(node, status);
}

/** Alarma «Nodo NVR sin conexión»: una por nodo (sujeto = su dispositivo espejo); se cierra al volver. Nunca lanza. */
function nodeAlarm(node, status) {
  if (!node.device_id) return;
  const subject = { source: 'nvr', deviceId: node.device_id };
  try {
    // Solo se llega con 'offline' en la transición (ver pollNode), así que no se repite en cada consulta.
    if (status === 'offline') raiseSystemAlarm('node_offline', { ...subject, detail: `Nodo NVR «${node.name}» sin respuesta` });
    else resolveSystemAlarm('node_offline', { ...subject, text: `El nodo NVR «${node.name}» volvió a responder` });
  } catch (e) {
    console.error('[nvr] alarma de nodo:', e.message);
  }
}

/** Una consulta de estado a un nodo. Nunca lanza. */
export async function pollNode(nodeOrId) {
  const node = typeof nodeOrId === 'object' ? nodeOrId : getNode(nodeOrId);
  if (!node || inFlight.has(node.id)) return;
  inFlight.add(node.id);
  try {
    const s = await agentRequest(node, 'GET', '/status');
    fails.set(node.id, 0);
    const total = Number(s?.disk?.total) || null;
    const free = Number(s?.disk?.free);
    const usedPct = total && Number.isFinite(free) ? ((total - free) / total) * 100 : null;
    const fault = usedPct != null && usedPct >= DISK_FAULT_PERCENT;
    const status = fault ? 'fault' : 'online';
    const extra = {
      seen: true,
      version: s?.version ?? null,
      cpu: Number.isFinite(s?.cpuPercent) ? s.cpuPercent : null,
      mem: Number.isFinite(s?.memPercent) ? s.memPercent : null,
      diskTotal: total,
      diskFree: Number.isFinite(free) ? free : null,
      recording: Number.isInteger(s?.cameras) ? s.cameras : null,
      error: fault ? `Disco al ${usedPct.toFixed(0)} %` : s?.mediamtx === false ? 'MediaMTX del NVR no responde' : null,
    };
    const prev = node.status;
    db.prepare('UPDATE nvr_nodes SET features = ? WHERE id = ?').run(JSON.stringify(Array.isArray(s?.features) ? s.features.slice(0, 20).map(String) : []), node.id);
    applyStatus(node, status, { nvr: true, diskUsedPercent: usedPct != null ? Math.round(usedPct * 10) / 10 : null, mediamtx: s?.mediamtx !== false, ...(fault ? { reason: 'disco lleno' } : {}) }, extra);
    // Vuelve a estar disponible: se reconcilian sus cámaras sin esperar el ciclo de 60 s.
    if (prev !== 'online' && prev !== 'fault') syncNode(getNode(node.id)).catch(() => {});
    if (status === 'online' && s?.mediamtx !== false) takeServerCameras(node.id);
  } catch (e) {
    const n = (fails.get(node.id) ?? 0) + 1;
    fails.set(node.id, n);
    const cur = getNode(node.id);
    if (cur) {
      db.prepare('UPDATE nvr_nodes SET last_error = ? WHERE id = ?').run(String(e?.message ?? e).slice(0, 300), node.id);
      if (n >= FAILS_TO_OFFLINE && cur.status !== 'offline') {
        log(`NVR "${cur.name}" -> offline (${n} consultas sin respuesta)`);
        applyStatus(cur, 'offline', { nvr: true, reason: 'sin respuesta del agente' }, { error: String(e?.message ?? e).slice(0, 300) });
      }
    }
  } finally {
    inFlight.delete(node.id);
  }
}

export async function pollAll() {
  await Promise.all(db.prepare('SELECT * FROM nvr_nodes').all().map((n) => pollNode(n)));
}

let timer = null;
export function startNvrMonitor() {
  pollAll();
  timer = setInterval(pollAll, POLL_MS);
  timer.unref?.();
}
export function stopNvrMonitor() {
  clearInterval(timer);
  timer = null;
}
/** Para pruebas: olvida los contadores de fallos. */
export const _resetFails = () => fails.clear();

/** Verifica que un puerto TCP responda (puerto WebRTC del NVR). */
export function checkTcp(host, port, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (ok) => {
      s.destroy();
      resolve(ok);
    };
    s.setTimeout(timeoutMs, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

// ---------- Historial y asignación de cámaras ----------

/**
 * Registra un cambio de NVR de una cámara (null = servidor local). La primera vez que se mueve, el tramo anterior
 * se reconstruye desde el alta de la cámara.
 */
export function recordAssignment(cameraId, prevNvrId, newNvrId, at = now()) {
  const open = db.prepare('SELECT * FROM camera_nvr_history WHERE camera_id = ? AND to_at IS NULL ORDER BY id DESC LIMIT 1').get(cameraId);
  if (open && (open.nvr_id ?? null) === (newNvrId ?? null)) return;
  if (!open) {
    const any = db.prepare('SELECT 1 FROM camera_nvr_history WHERE camera_id = ? LIMIT 1').get(cameraId);
    if (!any) {
      const cam = db.prepare('SELECT created_at FROM cameras WHERE id = ?').get(cameraId);
      db.prepare('INSERT INTO camera_nvr_history(camera_id, nvr_id, from_at, to_at) VALUES (?,?,?,?)').run(cameraId, prevNvrId ?? null, cam?.created_at ?? at, at);
    }
  } else {
    db.prepare('UPDATE camera_nvr_history SET to_at = ? WHERE id = ?').run(at, open.id);
  }
  db.prepare('INSERT INTO camera_nvr_history(camera_id, nvr_id, from_at, to_at) VALUES (?,?,?,NULL)').run(cameraId, newNvrId ?? null, at);
}

/** Tramos de asignación de una cámara que tocan [fromIso, toIso]: [{ nvrId|null, from, to }] (from/to ISO o null = abierto). */
export function assignmentsFor(cameraId, fromIso, toIso) {
  const rows = db.prepare('SELECT nvr_id, from_at, to_at FROM camera_nvr_history WHERE camera_id = ? ORDER BY from_at, id').all(cameraId);
  if (!rows.length) {
    const cam = db.prepare('SELECT nvr_id FROM cameras WHERE id = ?').get(cameraId);
    return [{ nvrId: cam?.nvr_id ?? null, from: null, to: null }];
  }
  return rows
    .map((r) => ({ nvrId: r.nvr_id ?? null, from: r.from_at, to: r.to_at }))
    .filter((r) => (!r.to || r.to > fromIso) && (!r.from || r.from < toIso));
}

/** Nodo (id o null = local) que tenía la cámara en un instante. */
export function nodeAt(cameraId, iso) {
  const list = assignmentsFor(cameraId, iso, iso).filter((r) => (!r.from || r.from <= iso) && (!r.to || r.to > iso));
  if (list.length) return list[list.length - 1].nvrId;
  return db.prepare('SELECT nvr_id FROM cameras WHERE id = ?').get(cameraId)?.nvr_id ?? null;
}

/**
 * Cambia la cámara de NVR (null = servidor local): actualiza la columna, cierra/abre el tramo del historial y reconfigura
 * ambos extremos (en segundo plano). `recordOn`: al pasar a un NVR, si la cámara estaba en 'off' se activa la grabación
 * continua; 'local-auto' (devuelta al servidor local desde Dispositivos) pasa de 'continuous' a 'auto' ('off' se respeta).
 */
export function moveCamera(cameraId, newNvrId, { recordOn = false, sync = true } = {}) {
  const cam = db.prepare('SELECT id, nvr_id, record_mode, retention_days FROM cameras WHERE id = ?').get(cameraId);
  if (!cam) return false;
  const prev = cam.nvr_id ?? null;
  const next = newNvrId ?? null;
  if (prev === next) return false;
  db.transaction(() => {
    db.prepare('UPDATE cameras SET nvr_id = ? WHERE id = ?').run(next, cameraId);
    if (next && recordOn && cam.record_mode === 'off') db.prepare(`UPDATE cameras SET record_mode = 'continuous' WHERE id = ?`).run(cameraId);
    if (!next && recordOn === 'local-auto') db.prepare(`UPDATE cameras SET record_mode = 'auto' WHERE id = ? AND record_mode = 'continuous'`).run(cameraId);
    recordAssignment(cameraId, prev, next);
    // Grabaciones del central: al irse a un NVR se limpian al vencer; si vuelve, las administra otra vez MediaMTX.
    if (!prev && next) noteRemovedRecordings(cameraId, cam.retention_days);
    else if (!next) forgetRemovedRecordings(cameraId);
  })();
  if (prev) removeFromNode(prev, cameraId).catch(() => {});
  if (sync) syncCamera(cameraId);
  return true;
}

/**
 * Grabador de una cámara nueva sin elección explícita: el NVR en línea con más lugar o null (servidor local) si no hay ninguno.
 * El servidor es el NVR mientras no exista uno dedicado disponible.
 */
export function defaultNodeId(transport = 'tcp') {
  const rows = db
    .prepare(`SELECT id, max_cameras - (SELECT COUNT(*) FROM cameras WHERE nvr_id = nvr_nodes.id) AS room FROM nvr_nodes WHERE status = 'online' ORDER BY room DESC, id`)
    .all();
  return rows.find((r) => r.room > 0 && (transport !== 'udp' || nodeSupportsUdp(r.id)))?.id ?? null;
}

/**
 * Un NVR recién agregado (auto_assign) toma, la primera vez que responde, las cámaras que graba el servidor: hasta su capacidad,
 * sin las de grabación «Nunca» ni las que ya tienen otro NVR. Ocurre una sola vez: lo que se cambie después a mano se respeta.
 */
function takeServerCameras(nodeId) {
  const node = getNode(nodeId);
  if (!node?.auto_assign) return;
  db.prepare('UPDATE nvr_nodes SET auto_assign = 0 WHERE id = ?').run(nodeId);
  const udpOk = nodeSupportsUdp(nodeId);
  const all = db.prepare(`SELECT id, rtsp_transport FROM cameras WHERE nvr_id IS NULL AND record_mode != 'off' ORDER BY id`).all();
  const room = Math.max(0, node.max_cameras - db.prepare('SELECT COUNT(*) AS c FROM cameras WHERE nvr_id = ?').get(nodeId).c);
  const ids = all.filter((c) => udpOk || c.rtsp_transport !== 'udp').slice(0, room).map((c) => c.id);
  if (!all.length) return;
  for (const id of ids) moveCamera(id, nodeId);
  log(`NVR "${node.name}": ${ids.length} cámara(s) pasaron del servidor; ${all.length - ids.length} siguen en el servidor`);
  audit(null, 'nvr_cameras_taken', { id: nodeId, name: node.name, cameras: ids.length, left: all.length - ids.length });
  for (const id of ids) emitConfig({ module: 'video', entity: 'camera', id, action: 'updated', by: null });
  emitConfig({ module: 'devices', entity: 'nvr', id: nodeId, action: 'updated', by: null });
}

/**
 * Asignación masiva: deja exactamente `cameraIds` en el nodo (las demás de ese nodo vuelven al servidor local, en grabación automática salvo las que están en 'off').
 * Devuelve { added, removed, total, maxCameras, overCapacity }.
 */
export function assignCameras(node, cameraIds, { record = true, add = false } = {}) {
  // Lista completa elegida a mano: ya no las toma solo. Al sumar algunas (arrastradas), la toma pendiente sigue en pie.
  if (!add) db.prepare('UPDATE nvr_nodes SET auto_assign = 0 WHERE id = ?').run(node.id);
  const have = new Set(db.prepare('SELECT id FROM cameras WHERE nvr_id = ?').all(node.id).map((r) => r.id));
  const want = new Set(cameraIds);
  let added = 0;
  let removed = 0;
  for (const id of want) if (!have.has(id) && moveCamera(id, node.id, { recordOn: record })) added++;
  for (const id of have) if (!want.has(id) && moveCamera(id, null, { recordOn: 'local-auto' })) removed++;
  const total = db.prepare('SELECT COUNT(*) AS c FROM cameras WHERE nvr_id = ?').get(node.id).c;
  return { added, removed, total, maxCameras: node.max_cameras, overCapacity: total > node.max_cameras };
}

