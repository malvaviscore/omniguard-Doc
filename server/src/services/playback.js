import { db } from '../db.js';
import { config } from '../config.js';
import { pathFor, makeTicket } from './mediamtx.js';
import { agentRequest, NvrError } from './nvrClient.js';
import { assignmentsFor } from './nvr.js';

// Reproducción de grabaciones: lista de tramos (une el historial de asignaciones a NVR) y streaming del MP4 desde el
// MediaMTX local (playback 127.0.0.1:9996) o desde el agente del nodo. El puesto solo habla con el servidor central.

export const MAX_CLIP_SEC = 30 * 60;
export const MAX_VIEW_SEC = 30 * 60;
export const MAX_LIST_SPAN_MS = 7 * 24 * 3600 * 1000;

const enc = encodeURIComponent;
const getNode = (id) => db.prepare('SELECT * FROM nvr_nodes WHERE id = ?').get(id);

/** Interpreta un instante (ISO o milisegundos epoch). Devuelve Date válida o null. */
export function parseInstant(v) {
  if (v == null || v === '') return null;
  const d = new Date(/^\d+$/.test(String(v)) ? Number(v) : String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

async function localJson(path, query, userId) {
  const url = `${config.mediamtxPlayback}${path}?${query}&token=${enc(makeTicket(userId, query.match(/path=([^&]+)/)?.[1] ?? '', 60))}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  // MediaMTX: 404 = sin grabaciones; 400 = la cámara no está configurada aquí o su carpeta de grabación aún no existe (sin grabaciones)
  if (res.status === 404 || res.status === 400) return [];
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * Tramos grabados de una cámara entre from y to (Date). Cada tramo: { start (ISO), duration (s), nodeId|null }.
 * Si un nodo no responde, sus tramos faltan y se informa en `warnings` (no se falla toda la lista).
 */
export async function listRecordings(cameraId, from, to, userId) {
  const path = pathFor(cameraId);
  const fromIso = from.toISOString();
  const toIso = to.toISOString();
  const spans = assignmentsFor(cameraId, fromIso, toIso).map((a) => ({
    nodeId: a.nvrId,
    start: a.from && a.from > fromIso ? a.from : fromIso,
    end: a.to && a.to < toIso ? a.to : toIso,
  }));
  const segments = [];
  const warnings = [];
  await Promise.all(
    spans.map(async (sp) => {
      try {
        const query = `path=${enc(path)}&start=${enc(sp.start)}&end=${enc(sp.end)}`;
        let items;
        if (sp.nodeId == null) items = await localJson('/list', query, userId);
        else {
          const node = getNode(sp.nodeId);
          if (!node) return;
          const r = await agentRequest(node, 'GET', `/playback/list?${query}`);
          items = r?.segments ?? r;
        }
        for (const it of Array.isArray(items) ? items : []) {
          if (!it?.start || !Number.isFinite(Number(it.duration))) continue;
          segments.push({ start: new Date(it.start).toISOString(), duration: Number(it.duration), nodeId: sp.nodeId });
        }
      } catch (e) {
        const node = sp.nodeId != null ? getNode(sp.nodeId) : null;
        warnings.push({ nodeId: sp.nodeId, name: node?.name ?? 'Servidor local', message: e instanceof NvrError ? e.message : 'No se pudo consultar las grabaciones.' });
      }
    })
  );
  segments.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  // Elimina duplicados exactos (mismo inicio y nodo)
  const out = segments.filter((s, i) => i === 0 || s.start !== segments[i - 1].start || s.nodeId !== segments[i - 1].nodeId);
  return { segments: out, warnings };
}

/**
 * Abre el MP4 de [start, start+duration) en el origen indicado. Devuelve la Response del origen (el llamador la retransmite).
 * `range` = cabecera Range del cliente (se reenvía tal cual). `signal` cancela al cerrar el cliente.
 * `format` solo vale para el origen local ('fmp4' para convertir): el agente de un nodo entrega siempre mp4.
 */
export async function openPlayback({ cameraId, nodeId, start, duration, range, signal, userId, format = 'mp4' }) {
  const path = pathFor(cameraId);
  const query = `path=${enc(path)}&start=${enc(start)}&duration=${enc(String(duration))}&format=${nodeId == null ? format : 'mp4'}`;
  const headers = range ? { Range: range } : {};
  if (nodeId == null) {
    const url = `${config.mediamtxPlayback}/get?${query}&token=${enc(makeTicket(userId, path, 120))}`;
    return fetch(url, { headers, signal });
  }
  const node = getNode(nodeId);
  if (!node) throw new NvrError('UNREACHABLE', 'El NVR de esta grabación ya no existe.');
  return agentRequest(node, 'GET', `/playback/get?${query}`, { raw: true, headers, signal, timeoutMs: 15_000 });
}
