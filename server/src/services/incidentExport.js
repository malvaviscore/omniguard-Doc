// Exportación de un incidente (alarm_event) a XML, HTML, PDF o ZIP (los tres anteriores). Sin dependencias nuevas salvo fflate (zip).
// Seguridad: nunca se incluyen contraseñas de cámaras ni direcciones de streams (solo nombres), ni secretos del sistema; todo texto
// se escapa (XML y HTML) y los nombres de archivo se arman solo con el número del incidente y la fecha.
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { zipSync, strToU8 } from 'fflate';
import { db, audit } from '../db.js';
import { config } from '../config.js';
import { emitSafe } from '../bus.js';
import { fmtChile, fmtDuration, fileStamp } from './reports/format.js';
import { PALETTES, drawLogo, normalizePalette, pdfSafe } from './reports/pdf.js';
import { getEvent, getAlarm, listEventLog, childrenOfEvent } from './alarms.js';
import { listRecipients } from './alarmOps.js';
import { getIncident } from './incidents.js';
import { resolveEventCameras } from './alarmContext.js';
import { PRIORITY_NAMES } from './protocolTemplate.js';

export const FORMATS = ['xml', 'pdf', 'html', 'zip'];
const MIME = { xml: 'application/xml; charset=utf-8', pdf: 'application/pdf', html: 'text/html; charset=utf-8', zip: 'application/zip' };
const MAX_ROWS = 1000; // filas por sección
const MAX_TEXT = 2000;
const MAX_BYTES = 25 * 1024 * 1024;

/** Carpeta de exportaciones: env OMNICONTROL_EXPORT_DIR o `exports/` junto a la base de datos. */
export const exportDir = () => (process.env.OMNICONTROL_EXPORT_DIR ? path.resolve(process.env.OMNICONTROL_EXPORT_DIR) : path.join(path.dirname(config.dbFile), 'exports'));

const clip = (v, n = MAX_TEXT) => {
  const s = v == null ? '' : String(v);
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};
const rows = (list) => list.slice(0, MAX_ROWS);

// ---------------------------------------------------------------------------------------------------------------------
// Datos del incidente (sin secretos)
// ---------------------------------------------------------------------------------------------------------------------
const statusLabel = (ev) => ev.statusName ?? ev.status;

/** Reúne todo lo que se exporta de un incidente. Devuelve null si no existe. */
export function gatherIncident(eventId, exportedBy = 'sistema') {
  const ev = getEvent(eventId);
  if (!ev) return null;
  const alarm = getAlarm(ev.alarmId);
  const device = ev.deviceId != null ? db.prepare('SELECT name, location FROM devices WHERE id = ?').get(ev.deviceId) ?? null : null;
  const map = ev.mapId != null ? db.prepare('SELECT name FROM maps WHERE id = ?').get(ev.mapId)?.name ?? null : null;
  const category = alarm?.categoryName ?? null;
  const cameras = resolveEventCameras(ev).map((c) => ({ id: c.id, name: c.name })); // solo nombres: nunca direcciones ni contraseñas
  const t = (iso) => (iso ? Date.parse(iso) : null);
  const diff = (a, b) => (t(a) != null && t(b) != null ? Math.max(0, t(b) - t(a)) : null);
  const log = listEventLog(eventId);
  const incRow = ev.incidentId ? getIncident(ev.incidentId) : null;
  const requests = db
    .prepare(
      `SELECT r.id, r.kind, r.status, r.created_at AS createdAt, r.resolved_at AS resolvedAt, (SELECT username FROM users WHERE id = r.from_user_id) AS fromUser,
         (SELECT username FROM users WHERE id = r.to_user_id) AS toUser, (SELECT username FROM users WHERE id = r.requested_by) AS requestedBy
       FROM ownership_requests r WHERE r.event_id = ? ORDER BY r.id`
    )
    .all(eventId);
  const links = db
    .prepare('SELECT a_id, b_id, by, at FROM alarm_event_links WHERE a_id = ? OR b_id = ? ORDER BY at')
    .all(eventId, eventId)
    .map((l) => {
      const other = getEvent(l.a_id === eventId ? l.b_id : l.a_id);
      return other && { id: other.id, alarmName: other.alarmName, status: other.status, statusName: statusLabel(other), activatedAt: other.activatedAt, linkedBy: l.by, linkedAt: l.at };
    })
    .filter(Boolean);
  const steps = (incRow?.steps ?? [])
    .filter((s) => ['action', 'question', 'input', 'call', 'auto_action', 'wait', 'condition', 'priority', 'show_camera', 'subprotocol'].includes(s.type))
    .map((s) => ({
      key: s.key, type: s.type, text: clip(s.textRendered ?? s.text, 500), done: s.done, doneBy: s.doneBy, doneAt: s.doneAt, answer: s.answer ?? null,
      value: s.type === 'auto_action' ? s.result : (s.value ?? null), note: clip(s.note, 500),
    }));
  return {
    exportedAt: new Date().toISOString(),
    exportedBy: String(exportedBy ?? 'sistema'),
    id: ev.id,
    alarm: {
      id: ev.alarmId, name: ev.alarmName, description: clip(alarm?.description, 1000), category, kind: ev.kind, priorityDefault: ev.alarmPriority,
      protocol: alarm?.protocolName ?? null,
    },
    event: {
      status: ev.status, statusName: statusLabel(ev), state: ev.state, priority: ev.priority, priorityName: PRIORITY_NAMES[ev.priority] ?? String(ev.priority),
      source: ev.source, detail: clip(ev.detail, 1000), activatedAt: ev.activatedAt, activatedBy: ev.activatedBy,
      responseAt: ev.responseAt, resolvedAt: ev.resolvedAt, resolvedBy: ev.resolvedBy, resolveReason: ev.resolveReason, closedAt: ev.closedAt, closedBy: ev.closedBy, closeReason: ev.closeReason,
      owner: ev.ownerName ?? null, ownerSince: ev.ownerSince ?? null, device, map, cameras,
      ttr: {
        responseMs: diff(ev.activatedAt, ev.responseAt), resolutionMs: diff(ev.activatedAt, ev.resolvedAt), closeMs: diff(ev.activatedAt, ev.closedAt),
        responseDueAt: ev.responseDueAt, resolutionDueAt: ev.resolutionDueAt, responseOverdue: !!ev.responseOverdue, resolutionOverdue: !!ev.resolutionOverdue,
      },
    },
    recipients: rows(listRecipients(eventId)).map((r) => ({ type: r.userId != null ? 'user' : 'role', name: r.username ?? r.roleName ?? '', via: r.via, addedBy: r.addedBy, at: r.at })),
    stateHistory: rows(log.filter((l) => l.type === 'status' || l.type === 'sync')).map((l) => ({ at: l.at, by: l.by, text: l.text })),
    ownership: {
      events: rows(log.filter((l) => l.type === 'owner')).map((l) => ({ at: l.at, by: l.by, text: l.text })),
      requests: rows(requests),
    },
    log: rows(log).map((l) => ({ at: l.at, type: l.type, by: l.by, text: l.text })),
    procedure: incRow && {
      incidentId: incRow.id, title: incRow.title, protocol: incRow.protocolName, state: incRow.state, openedAt: incRow.openedAt, closedAt: incRow.closedAt, closeReason: incRow.closeReason ?? null,
      outcome: incRow.outcome ?? null, description: clip(incRow.description, 500),
      steps: rows(steps),
      path: incRow.path.slice(0, MAX_ROWS),
      comments: rows(incRow.log.filter((l) => l.type === 'comment')).map((l) => ({ at: l.at, by: l.by, text: clip(l.note || l.text, 1000) })),
      log: rows(incRow.log).map((l) => ({ at: l.at, type: l.type, by: l.by, text: clip(l.text, 500), result: l.result, note: clip(l.note, 500) })),
    },
    links: rows(links),
    subIncidents: rows(childrenOfEvent(eventId)).map((c) => ({ id: c.id, alarmId: c.alarmId, alarmName: c.alarmName, status: c.status, priority: c.priority, owner: c.ownerName })),
    parent: ev.parent ? { id: ev.parent.id, alarmName: ev.parent.alarmName, status: ev.parent.status } : null,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// XML
// ---------------------------------------------------------------------------------------------------------------------
// eslint-disable-next-line no-control-regex
const XML_BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
/** Escapa texto y atributos XML y descarta los caracteres no permitidos por XML 1.0. */
export const xmlEscape = (v) =>
  String(v ?? '').replace(XML_BAD, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const attrs = (o) =>
  Object.entries(o ?? {})
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => ` ${k}="${xmlEscape(v)}"`)
    .join('');
/** Nodo: [nombre, atributos, hijos | texto]. */
function render([name, a, body], ind = 0) {
  const pad = '  '.repeat(ind);
  if (body === undefined || body === null || body === '') return `${pad}<${name}${attrs(a)}/>\n`;
  if (Array.isArray(body)) {
    if (!body.length) return `${pad}<${name}${attrs(a)}/>\n`;
    return `${pad}<${name}${attrs(a)}>\n${body.map((c) => render(c, ind + 1)).join('')}${pad}</${name}>\n`;
  }
  return `${pad}<${name}${attrs(a)}>${xmlEscape(body)}</${name}>\n`;
}

export function toXml(d) {
  const t = (name, v) => [name, null, v ?? ''];
  const list = (name, item, arr, f) => [name, { count: arr.length }, arr.map((x) => [item, f(x), null])];
  const e = d.event;
  const doc = [
    'incident',
    { id: d.id, exportedAt: d.exportedAt, exportedBy: d.exportedBy },
    [
      ['alarm', { id: d.alarm.id, kind: d.alarm.kind }, [t('name', d.alarm.name), t('description', d.alarm.description), t('category', d.alarm.category), t('protocol', d.alarm.protocol), t('defaultPriority', d.alarm.priorityDefault)]],
      [
        'event',
        { status: e.status, priority: e.priority },
        [
          t('statusName', e.statusName), t('priorityName', e.priorityName), t('state', e.state), t('source', e.source), t('detail', e.detail),
          t('activatedAt', e.activatedAt), t('activatedBy', e.activatedBy), t('responseAt', e.responseAt), t('resolvedAt', e.resolvedAt), t('resolvedBy', e.resolvedBy),
          t('resolveReason', e.resolveReason), t('closedAt', e.closedAt), t('closedBy', e.closedBy), t('closeReason', e.closeReason), t('owner', e.owner), t('ownerSince', e.ownerSince),
          t('device', e.device?.name), t('deviceLocation', e.device?.location), t('map', e.map),
          ['cameras', { count: e.cameras.length }, e.cameras.map((c) => ['camera', { id: c.id }, c.name])],
          ['ttr', { responseOverdue: e.ttr.responseOverdue, resolutionOverdue: e.ttr.resolutionOverdue }, [
            t('responseMs', e.ttr.responseMs), t('resolutionMs', e.ttr.resolutionMs), t('closeMs', e.ttr.closeMs), t('responseDueAt', e.ttr.responseDueAt), t('resolutionDueAt', e.ttr.resolutionDueAt),
          ]],
        ],
      ],
      list('recipients', 'recipient', d.recipients, (r) => ({ type: r.type, name: r.name, via: r.via, addedBy: r.addedBy, at: r.at })),
      list('stateHistory', 'change', d.stateHistory, (l) => ({ at: l.at, by: l.by, text: l.text })),
      [
        'ownership',
        null,
        [
          list('events', 'entry', d.ownership.events, (l) => ({ at: l.at, by: l.by, text: l.text })),
          list('requests', 'request', d.ownership.requests, (r) => ({ id: r.id, kind: r.kind, status: r.status, from: r.fromUser, to: r.toUser, requestedBy: r.requestedBy, createdAt: r.createdAt, resolvedAt: r.resolvedAt })),
        ],
      ],
      list('log', 'entry', d.log, (l) => ({ at: l.at, type: l.type, by: l.by, text: l.text })),
      d.procedure
        ? [
            'procedure',
            { incidentId: d.procedure.incidentId, state: d.procedure.state },
            [
              t('title', d.procedure.title), t('protocol', d.procedure.protocol), t('openedAt', d.procedure.openedAt), t('closedAt', d.procedure.closedAt), t('closeReason', d.procedure.closeReason),
              t('outcome', d.procedure.outcome), t('description', d.procedure.description),
              list('steps', 'step', d.procedure.steps, (s) => ({ key: s.key, type: s.type, done: s.done, doneBy: s.doneBy, doneAt: s.doneAt, answer: s.answer, value: s.value, note: s.note, text: s.text })),
              ['path', { count: d.procedure.path.length }, d.procedure.path.map((k) => ['node', { key: k }, null])],
              list('comments', 'comment', d.procedure.comments, (c) => ({ at: c.at, by: c.by, text: c.text })),
              list('log', 'entry', d.procedure.log, (l) => ({ at: l.at, type: l.type, by: l.by, text: l.text, result: l.result, note: l.note })),
            ],
          ]
        : ['procedure', { none: 'true' }, null],
      list('links', 'link', d.links, (l) => ({ id: l.id, alarm: l.alarmName, status: l.status, activatedAt: l.activatedAt, linkedBy: l.linkedBy, linkedAt: l.linkedAt })),
      list('subIncidents', 'incident', d.subIncidents, (c) => ({ id: c.id, alarmId: c.alarmId, alarm: c.alarmName, status: c.status, priority: c.priority, owner: c.owner })),
      d.parent ? ['parent', { id: d.parent.id, alarm: d.parent.alarmName, status: d.parent.status }, null] : ['parent', { none: 'true' }, null],
    ],
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n${render(doc)}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Secciones legibles (HTML y PDF)
// ---------------------------------------------------------------------------------------------------------------------
const f = (iso) => (iso ? fmtChile(iso) : '');
const dur = (ms) => (ms == null ? '' : fmtDuration(ms));
const KIND = { simple: 'Simple', collaborative: 'Colaborativo' };
const STEP_TYPE = { action: 'Acción', question: 'Pregunta', input: 'Dato', auto_action: 'Acción automática', wait: 'Espera', condition: 'Condición', priority: 'Prioridad', show_camera: 'Cámara', subprotocol: 'Subprocedimiento' };

/** Secciones { title, kv?: [[etiqueta, valor]], cols?: [{key,label,w}], rows? } con fechas en hora de Chile. */
export function buildSections(d) {
  const e = d.event;
  const S = [];
  S.push({
    title: 'Resumen',
    kv: [
      ['Incidente', `#${d.id}`], ['Alarma', d.alarm.name], ['Tipo', KIND[d.alarm.kind] ?? d.alarm.kind], ['Categoría', d.alarm.category ?? ''], ['Prioridad', `${e.priorityName} (${e.priority})`],
      ['Estado', e.statusName], ['Origen', e.source], ['Detalle', e.detail ?? ''], ['Dispositivo', e.device ? `${e.device.name}${e.device.location ? ` (${e.device.location})` : ''}` : ''], ['Mapa', e.map ?? ''],
      ['Dueño', e.owner ?? ''], ['Cámaras', e.cameras.map((c) => c.name).join(', ')], ['Procedimiento', d.alarm.protocol ?? ''],
      ...(d.parent ? [['Incidente padre', `#${d.parent.id} · ${d.parent.alarmName} (${d.parent.status})`]] : []),
    ].filter(([, v]) => v !== ''),
  });
  S.push({
    title: 'Tiempos',
    kv: [
      ['Activado', `${f(e.activatedAt)}${e.activatedBy ? ` por ${e.activatedBy}` : ''}`], ['Primera respuesta', f(e.responseAt)], ['Tiempo de respuesta', dur(e.ttr.responseMs)],
      ['Resuelto', e.resolvedAt ? `${f(e.resolvedAt)}${e.resolvedBy ? ` por ${e.resolvedBy}` : ''}` : ''], ['Tiempo de resolución', dur(e.ttr.resolutionMs)], ['Motivo de resolución forzada', e.resolveReason ?? ''],
      ['Cerrado', e.closedAt ? `${f(e.closedAt)}${e.closedBy ? ` por ${e.closedBy}` : ''}` : ''], ['Motivo de cierre', e.closeReason ?? ''], ['Duración total', dur(e.ttr.closeMs)],
      ['Respuesta fuera de plazo', e.ttr.responseOverdue ? 'Sí' : ''], ['Resolución fuera de plazo', e.ttr.resolutionOverdue ? 'Sí' : ''],
    ].filter(([, v]) => v !== ''),
  });
  S.push({ title: 'Destinatarios', cols: [{ key: 'kind', label: 'Tipo', w: 0.12 }, { key: 'name', label: 'Nombre', w: 0.3 }, { key: 'via', label: 'Vía', w: 0.15 }, { key: 'addedBy', label: 'Agregado por', w: 0.2 }, { key: 'at', label: 'Fecha', w: 0.23 }], rows: d.recipients.map((r) => ({ kind: r.type === 'user' ? 'Usuario' : 'Rol', name: r.name, via: r.via, addedBy: r.addedBy ?? '', at: f(r.at) })) });
  S.push({ title: 'Historial de estados', cols: [{ key: 'at', label: 'Fecha', w: 0.22 }, { key: 'by', label: 'Usuario', w: 0.18 }, { key: 'text', label: 'Detalle', w: 0.6 }], rows: d.stateHistory.map((l) => ({ at: f(l.at), by: l.by ?? '', text: l.text })) });
  S.push({
    title: 'Propiedad',
    cols: [{ key: 'at', label: 'Fecha', w: 0.22 }, { key: 'by', label: 'Usuario', w: 0.18 }, { key: 'text', label: 'Detalle', w: 0.6 }],
    rows: d.ownership.events.map((l) => ({ at: f(l.at), by: l.by ?? '', text: l.text })),
  });
  if (d.procedure) {
    const p = d.procedure;
    S.push({ title: 'Procedimiento', kv: [['Incidencia', `#${p.incidentId} · ${p.title}`], ['Procedimiento', p.protocol ?? ''], ['Estado', p.state === 'open' ? 'Abierta' : 'Cerrada'], ['Resultado', p.outcome ?? ''], ['Descripción', p.description ?? ''], ['Motivo de cierre', p.closeReason ?? ''], ['Recorrido', p.path.join(' → ')]].filter(([, v]) => v !== '') });
    S.push({
      title: 'Pasos del procedimiento',
      cols: [{ key: 'type', label: 'Tipo', w: 0.13 }, { key: 'text', label: 'Paso', w: 0.3 }, { key: 'state', label: 'Estado', w: 0.1 }, { key: 'by', label: 'Por', w: 0.13 }, { key: 'answer', label: 'Respuesta / valor', w: 0.17 }, { key: 'note', label: 'Nota', w: 0.17 }],
      rows: p.steps.map((s) => ({ type: STEP_TYPE[s.type] ?? s.type, text: s.text, state: s.done ? 'Hecho' : 'Pendiente', by: s.doneBy ?? '', answer: [s.answer, s.value].filter((x) => x != null && x !== '').join(' · '), note: s.note })),
    });
    S.push({ title: 'Comentarios', cols: [{ key: 'at', label: 'Fecha', w: 0.22 }, { key: 'by', label: 'Usuario', w: 0.18 }, { key: 'text', label: 'Comentario', w: 0.6 }], rows: p.comments.map((c) => ({ at: f(c.at), by: c.by ?? '', text: c.text })) });
    S.push({ title: 'Bitácora del procedimiento', cols: [{ key: 'at', label: 'Fecha', w: 0.2 }, { key: 'type', label: 'Tipo', w: 0.12 }, { key: 'by', label: 'Usuario', w: 0.15 }, { key: 'text', label: 'Detalle', w: 0.53 }], rows: p.log.map((l) => ({ at: f(l.at), type: l.type, by: l.by ?? '', text: [l.text, l.result, l.note].filter(Boolean).join(' · ') })) });
  }
  S.push({ title: 'Bitácora del incidente', cols: [{ key: 'at', label: 'Fecha', w: 0.2 }, { key: 'type', label: 'Tipo', w: 0.12 }, { key: 'by', label: 'Usuario', w: 0.15 }, { key: 'text', label: 'Detalle', w: 0.53 }], rows: d.log.map((l) => ({ at: f(l.at), type: l.type, by: l.by ?? '', text: l.text })) });
  S.push({ title: 'Incidentes vinculados', cols: [{ key: 'id', label: 'N°', w: 0.1 }, { key: 'alarm', label: 'Alarma', w: 0.35 }, { key: 'status', label: 'Estado', w: 0.15 }, { key: 'by', label: 'Vinculado por', w: 0.2 }, { key: 'at', label: 'Fecha', w: 0.2 }], rows: d.links.map((l) => ({ id: `#${l.id}`, alarm: l.alarmName, status: l.statusName, by: l.linkedBy ?? '', at: f(l.linkedAt) })) });
  S.push({ title: 'Subincidentes', cols: [{ key: 'id', label: 'N°', w: 0.1 }, { key: 'alarm', label: 'Alarma', w: 0.4 }, { key: 'status', label: 'Estado', w: 0.2 }, { key: 'priority', label: 'Prioridad', w: 0.1 }, { key: 'owner', label: 'Dueño', w: 0.2 }], rows: d.subIncidents.map((c) => ({ id: `#${c.id}`, alarm: c.alarmName, status: c.status, priority: c.priority, owner: c.owner ?? '' })) });
  return S;
}

// ---------------------------------------------------------------------------------------------------------------------
// HTML (autocontenido, imprimible)
// ---------------------------------------------------------------------------------------------------------------------
export const htmlEscape = (v) =>
  String(v ?? '').replace(XML_BAD, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function toHtml(d, { palette } = {}) {
  const { band, accent } = PALETTES[normalizePalette(palette)];
  const body = buildSections(d)
    .map((s) => {
      if (s.kv) return `<h2>${htmlEscape(s.title)}</h2><table class="kv">${s.kv.map(([k, v]) => `<tr><th>${htmlEscape(k)}</th><td>${htmlEscape(v)}</td></tr>`).join('')}</table>`;
      if (!s.rows.length) return `<h2>${htmlEscape(s.title)}</h2><p class="empty">Sin registros.</p>`;
      return `<h2>${htmlEscape(s.title)}</h2><table class="grid"><thead><tr>${s.cols.map((c) => `<th style="width:${Math.round(c.w * 100)}%">${htmlEscape(c.label)}</th>`).join('')}</tr></thead><tbody>${s.rows
        .map((r) => `<tr>${s.cols.map((c) => `<td>${htmlEscape(r[c.key])}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`;
    })
    .join('\n');
  const css = `body{font-family:Segoe UI,Arial,sans-serif;color:#17171a;margin:0;background:#fff}header{background:${band};color:#fff;padding:14px 28px;border-bottom:3px solid ${accent}}
header b{font-size:20px;letter-spacing:1px}header span{color:${accent};font-weight:400}header small{float:right;color:#9a9aa2;letter-spacing:2px;margin-top:6px}
main{padding:18px 28px}h1{color:${accent};font-size:22px;margin:6px 0 2px}.meta{color:#55555c;font-size:12px;margin-bottom:10px}h2{font-size:15px;border-left:4px solid ${accent};padding-left:8px;margin:22px 0 8px}
table{border-collapse:collapse;width:100%;font-size:12.5px}.kv th{text-align:left;width:22%;color:#55555c;font-weight:600;padding:3px 8px;vertical-align:top}.kv td{padding:3px 8px}
.grid th{background:${band};color:#fff;text-align:left;padding:5px 7px}.grid td{padding:4px 7px;border-bottom:1px solid #e3e3e8;vertical-align:top}.grid tr:nth-child(even) td{background:#f5f5f7}
.empty{color:#77777f;font-style:italic;font-size:12px}footer{padding:12px 28px;color:#77777f;font-size:11px;border-top:1px solid #e3e3e8}@media print{h2{break-after:avoid}tr{break-inside:avoid}}`;
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>OmniGuard - Incidente #${d.id}</title><style>${css}</style></head>
<body><header><small>INCIDENTE</small><b>OMNI<span>GUARD</span></b></header><main>
<h1>Incidente #${d.id} · ${htmlEscape(d.alarm.name)}</h1>
<div class="meta">Exportado el ${htmlEscape(f(d.exportedAt))} por ${htmlEscape(d.exportedBy)}</div>
${body}
</main><footer>OmniGuard · Informe confidencial</footer></body></html>
`;
}

// ---------------------------------------------------------------------------------------------------------------------
// PDF (misma marca que los informes)
// ---------------------------------------------------------------------------------------------------------------------
export function toPdf(d, { palette } = {}) {
  const { band: BLACK, accent: RED } = PALETTES[normalizePalette(palette)];
  const INK = '#17171a';
  const GREY = '#55555c';
  const ALT = '#f5f5f7';
  const M = 36;
  const title = `Incidente #${d.id} - ${d.alarm.name}`;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'portrait', margin: M, bufferPages: true, info: { Title: `OmniGuard - ${pdfSafe(title)}`, Author: 'OmniGuard', Creator: 'OmniGuard' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const W = doc.page.width - M * 2;
    const bottom = () => doc.page.height - M - 30;
    const slim = () => {
      doc.rect(0, 0, doc.page.width, 30).fill(BLACK);
      doc.rect(0, 30, doc.page.width, 1.2).fill(RED);
      drawLogo(doc, M, 6, 18, RED);
      doc.font('Helvetica').fontSize(8).fillColor('#b9b9c0').text(pdfSafe(title), M, 12, { width: W, align: 'right', lineBreak: false });
      doc.y = 44;
    };
    // Franja inicial
    doc.rect(0, 0, doc.page.width, 58).fill(BLACK);
    doc.rect(0, 58, doc.page.width, 2).fill(RED);
    drawLogo(doc, M, 11, 36, RED);
    doc.font('Helvetica').fontSize(8).fillColor('#9a9aa2').text('INCIDENTE', M, 26, { width: W, align: 'right', characterSpacing: 2, lineBreak: false });
    doc.y = 76;
    doc.font('Helvetica-Bold').fontSize(17).fillColor(RED).text(pdfSafe(title), M, doc.y, { width: W });
    doc.font('Helvetica').fontSize(9).fillColor(GREY).text(pdfSafe(`Exportado el ${f(d.exportedAt)} por ${d.exportedBy}`), M, doc.y + 2, { width: W });
    doc.moveDown(0.8);
    const ensure = (h) => {
      if (doc.y + h > bottom()) {
        doc.addPage();
        slim();
      }
    };
    for (const s of buildSections(d)) {
      ensure(60);
      doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text(pdfSafe(s.title), M, doc.y, { width: W });
      doc.moveTo(M, doc.y + 1).lineTo(M + W, doc.y + 1).lineWidth(1.2).strokeColor(RED).stroke();
      doc.y += 6;
      if (s.kv) {
        for (const [k, v] of s.kv) {
          doc.font('Helvetica').fontSize(9);
          const h = Math.max(doc.heightOfString(pdfSafe(v), { width: W * 0.74 }), 11);
          ensure(h + 2);
          const y = doc.y;
          doc.font('Helvetica-Bold').fontSize(9).fillColor(GREY).text(pdfSafe(k), M, y, { width: W * 0.24 });
          doc.font('Helvetica').fontSize(9).fillColor(INK).text(pdfSafe(v), M + W * 0.26, y, { width: W * 0.74 });
          doc.y = y + h + 2;
        }
      } else if (!s.rows.length) {
        doc.font('Helvetica-Oblique').fontSize(9).fillColor(GREY).text('Sin registros.', M, doc.y, { width: W });
      } else {
        const xs = [];
        let acc = M;
        for (const c of s.cols) (xs.push(acc), (acc += c.w * W));
        const head = () => {
          ensure(24);
          const y = doc.y;
          doc.rect(M, y, W, 14).fill(BLACK);
          doc.font('Helvetica-Bold').fontSize(8).fillColor('#ffffff');
          s.cols.forEach((c, i) => doc.text(pdfSafe(c.label), xs[i] + 3, y + 3, { width: c.w * W - 6, lineBreak: false }));
          doc.y = y + 15;
        };
        head();
        s.rows.forEach((r, n) => {
          doc.font('Helvetica').fontSize(8);
          const h = Math.max(...s.cols.map((c) => doc.heightOfString(pdfSafe(r[c.key]), { width: c.w * W - 6 }))) + 6;
          if (doc.y + h > bottom()) {
            doc.addPage();
            slim();
            head();
          }
          const y = doc.y;
          if (n % 2) doc.rect(M, y, W, h).fill(ALT);
          doc.fillColor(INK);
          s.cols.forEach((c, i) => doc.text(pdfSafe(r[c.key]), xs[i] + 3, y + 3, { width: c.w * W - 6 }));
          doc.y = y + h;
        });
      }
      doc.moveDown(0.8);
    }
    const range = doc.bufferedPageRange();
    const fy = doc.page.height - M - 10;
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      const keep = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.rect(M, fy - 8, W, 0.8).fill(RED);
      doc.font('Helvetica').fontSize(8).fillColor(GREY);
      doc.text(pdfSafe('OmniGuard · Informe confidencial'), M, fy, { width: W / 2, align: 'left', lineBreak: false });
      doc.text(`Página ${i + 1} de ${range.count}`, M + W / 2, fy, { width: W / 2, align: 'right', lineBreak: false });
      doc.page.margins.bottom = keep;
    }
    doc.end();
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Armado del archivo
// ---------------------------------------------------------------------------------------------------------------------
const safeName = (s) => String(s).replace(/[^A-Za-z0-9._-]/g, '_');

/** Genera el archivo de un incidente. Devuelve { filename, mime, buffer }. Lanza error si el incidente no existe o el formato es inválido. */
export async function buildExport(eventId, format, { exportedBy = 'sistema', palette } = {}) {
  if (!FORMATS.includes(format)) throw Object.assign(new Error(`Formato inválido (${FORMATS.join(', ')}).`), { code: 'VALIDATION' });
  const d = gatherIncident(eventId, exportedBy);
  if (!d) throw Object.assign(new Error('Incidente inexistente.'), { code: 'NOT_FOUND' });
  let buffer;
  if (format === 'xml') buffer = Buffer.from(toXml(d), 'utf8');
  else if (format === 'html') buffer = Buffer.from(toHtml(d, { palette }), 'utf8');
  else if (format === 'pdf') buffer = await toPdf(d, { palette });
  else {
    const pdf = await toPdf(d, { palette });
    buffer = Buffer.from(zipSync({ 'incident.xml': strToU8(toXml(d)), 'incident.pdf': new Uint8Array(pdf), 'incident.html': strToU8(toHtml(d, { palette })) }));
  }
  if (buffer.length > MAX_BYTES) throw Object.assign(new Error('La exportación supera el tamaño máximo permitido.'), { code: 'TOO_LARGE' });
  return { filename: safeName(`incidente-${d.id}-${fileStamp()}.${format}`), mime: MIME[format], buffer };
}

/** Escribe la exportación en la carpeta de exportaciones (sin pisar archivos existentes) y la audita. */
export async function exportToDisk(eventId, format, by = 'sistema', userId = null) {
  await Promise.resolve(); // si se llama dentro de una operación síncrona (p. ej. el cierre), los datos se leen cuando ésta ya terminó
  const out = await buildExport(eventId, format, { exportedBy: by });
  const dir = exportDir();
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(out.filename);
  const stem = out.filename.slice(0, -ext.length);
  let file = path.join(dir, out.filename);
  for (let n = 2; ; n++) {
    try {
      fs.writeFileSync(file, out.buffer, { flag: 'wx' });
      break;
    } catch (e) {
      if (e.code !== 'EEXIST' || n > 50) throw e;
      file = path.join(dir, `${stem}-${n}${ext}`);
    }
  }
  audit(userId, 'alarm_event_export', { eventId, format, by, to: 'disk', file: path.basename(file) });
  emitSafe('incident:exported', { eventId, format, file, filename: path.basename(file) });
  return { filename: path.basename(file), path: file };
}
