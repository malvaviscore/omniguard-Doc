import express, { Router } from 'express';
import { db, audit, now } from '../db.js';
import { requirePerm, requireAnyPerm, requireOperate } from '../middleware.js';
import { emitConfig } from '../realtime.js';
import { canOperate } from '../perms.js';
import { createIncident, getIncident, listIncidents, setStep, closeIncident, advanceIncident, backIncident, commentIncident, skipIncident } from '../services/incidents.js';
import { validateGraph, linearToGraph, linearizeActions, EVENT_TYPES } from '../services/protocolGraph.js';
import { TEMPLATE_VARS } from '../services/protocolTemplate.js';
import { protocolToCsv, csvToProtocol } from '../services/protocolCsv.js';
import { protocolActionList } from '../services/actionDefs.js';

export const protocolsRouter = Router();
export const incidentsRouter = Router();

// Protocolos: los leen los módulos incidents, alarms y automations.
const notify = (req, id, action) =>
  emitConfig({ module: 'incidents', entity: 'protocol', id, action, by: req.user.username, rooms: ['incidents', 'alarms', 'automations'] });

const parseJson = (s) => {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};

const getProtocol = (id) => {
  const p = db.prepare('SELECT id, name, description, created_at AS createdAt FROM protocols WHERE id = ?').get(id);
  if (!p) return null;
  const nodes = db
    .prepare('SELECT key, type, text, required, priority, x, y, config FROM protocol_steps WHERE protocol_id = ? ORDER BY ord, id')
    .all(id)
    .map((n) => ({ ...n, required: !!n.required, config: parseJson(n.config) ?? {} }));
  const edges = db.prepare('SELECT from_key AS "from", to_key AS "to", branch FROM protocol_edges WHERE protocol_id = ? ORDER BY id').all(id);
  // `steps`: acciones linealizadas, compatibilidad con clientes anteriores al diagrama.
  const steps = linearizeActions(nodes, edges).map((s, i) => ({ ord: i + 1, text: s.text, required: s.required }));
  return { ...p, nodes, edges, steps };
};
const listProtocols = () =>
  db
    .prepare('SELECT id FROM protocols ORDER BY name')
    .all()
    .map((r) => getProtocol(r.id));

/** Verificaciones de existencia que usa la validación del diagrama (dispositivos, cámaras, alarmas, protocolos y subprotocolos). */
const lookup = {
  device: (id) => db.prepare('SELECT id FROM devices WHERE id = ?').get(id),
  camera: (id) => db.prepare('SELECT id FROM cameras WHERE id = ?').get(id),
  alarm: (id) => db.prepare('SELECT id FROM alarms WHERE id = ?').get(id),
  state: (key) => db.prepare('SELECT id FROM incident_states WHERE key = ?').get(key),
  protocol: (id) => db.prepare('SELECT id FROM protocols WHERE id = ?').get(id),
  subprotocolIds: (pid) =>
    db
      .prepare(`SELECT config FROM protocol_steps WHERE protocol_id = ? AND type = 'subprotocol'`)
      .all(pid)
      .map((r) => Number(parseJson(r.config)?.protocolId))
      .filter(Number.isInteger),
};

/** Valida el cuerpo. Acepta {nodes, edges} o el formato lineal anterior {steps}. `graph` undefined = no se envió. */
function validate(body, isCreate = true, ownId = null) {
  const name = String(body?.name ?? '').trim();
  if (!name) return { error: 'El nombre es requerido.' };
  if (name.length > 120) return { error: 'Nombre demasiado largo.' };
  const description = String(body?.description ?? '').slice(0, 1000);
  let graph;
  if (body?.nodes !== undefined) {
    const g = validateGraph(body.nodes, body.edges ?? [], { lookup, ownId });
    if (g.error) return { error: g.error };
    graph = g.value;
  } else if (body?.steps !== undefined || isCreate) {
    const steps = body?.steps ?? [];
    if (!Array.isArray(steps) || steps.length > 100) return { error: 'Pasos inválidos (máximo 100).' };
    const out = [];
    for (const s of steps) {
      const text = String(s?.text ?? '').trim();
      if (!text) return { error: 'Todos los pasos deben tener texto.' };
      if (text.length > 500) return { error: 'Texto de paso demasiado largo.' };
      out.push({ text, required: !!s.required });
    }
    graph = linearToGraph(out);
  }
  return { value: { name, description, graph } };
}

/**
 * Guardar un protocolo con acciones automáticas exige poder operar lo que controlan:
 * puerta -> Control de acceso, salida -> Dispositivos, preset PTZ -> Video, alarma -> Alarmas.
 */
const AUTO_MODULE = {
  door: ['access', 'Control de acceso'], output: ['devices', 'Dispositivos'], ptz_preset: ['video', 'Video'], ptz_home: ['video', 'Video'],
  alarm: ['alarms', 'Alarmas'], ack_alarm: ['alarms', 'Alarmas'], close: ['alarms', 'Alarmas'],
  set_status: ['alarms', 'Alarmas'], set_priority: ['alarms', 'Alarmas'], forward: ['alarms', 'Alarmas'], transfer: ['alarms', 'Alarmas'], reminder: ['alarms', 'Alarmas'],
  close_event: ['alarms', 'Alarmas'], export_event: ['alarms', 'Alarmas'], add_sub_incident: ['alarms', 'Alarmas'],
  play_audio: ['devices', 'Dispositivos'],
};
function autoActionDenied(user, graph) {
  for (const n of graph?.nodes ?? []) {
    if (n.type !== 'auto_action') continue;
    const [mod, label] = AUTO_MODULE[n.config?.action] ?? [];
    if (mod && !canOperate(user, mod))
      return `No tiene permiso para guardar el nodo «${n.text}»: las acciones automáticas de este tipo requieren poder operar ${label}.`;
  }
  return null;
}

function saveGraph(protocolId, { nodes, edges }) {
  db.prepare('DELETE FROM protocol_steps WHERE protocol_id = ?').run(protocolId);
  db.prepare('DELETE FROM protocol_edges WHERE protocol_id = ?').run(protocolId);
  const ins = db.prepare('INSERT INTO protocol_steps(protocol_id, ord, text, required, type, key, x, y, priority, config) VALUES (?,?,?,?,?,?,?,?,?,?)');
  nodes.forEach((n, i) => ins.run(protocolId, i + 1, n.text, n.required ? 1 : 0, n.type, n.key, n.x, n.y, n.priority, JSON.stringify(n.config ?? {})));
  const insE = db.prepare('INSERT INTO protocol_edges(protocol_id, from_key, to_key, branch) VALUES (?,?,?,?)');
  for (const e of edges) insE.run(protocolId, e.from, e.to, e.branch);
}
const STEP_TYPES = ['action', 'question', 'input', 'call'];
const stepCount = (graph) => graph.nodes.filter((n) => STEP_TYPES.includes(n.type)).length;

protocolsRouter.get('/', requireAnyPerm(['incidents', 'alarms', 'automations']), (req, res) => res.json(listProtocols()));

// Variables de plantilla ({alarma}, {input:KEY}...) y tipos de evento de las esperas, para el editor.
protocolsRouter.get('/variables', requireAnyPerm(['incidents', 'alarms', 'automations']), (req, res) =>
  res.json({ variables: TEMPLATE_VARS.map((v) => ({ ...v, token: `{${v.name}}` })), eventTypes: EVENT_TYPES })
);

// Acciones del nodo «Acción automática» (anteriores y del catálogo común) con sus parámetros, para el inspector del editor:
// [{ type, label, needsEvent, params: [ParamDef] }]. En el nodo se guarda { action: <type>, ...parámetros }.
protocolsRouter.get('/auto-actions', requireAnyPerm(['incidents', 'alarms', 'automations']), (req, res) => res.json(protocolActionList()));

// CSV: importar crea un protocolo nuevo (cuerpo = texto CSV, hasta 1 MB); exportar descarga el protocolo.
protocolsRouter.post('/import-csv', requirePerm('incidents', 'write'), express.text({ type: () => true, limit: '1mb' }), (req, res) => {
  if (typeof req.body !== 'string' || !req.body.trim()) return res.status(400).json({ error: 'VALIDATION', message: 'El cuerpo debe ser el texto CSV.' });
  const c = csvToProtocol(req.body);
  if (c.error) return res.status(400).json({ error: 'VALIDATION', message: c.error });
  const v = validate({ name: c.name || String(req.query.name ?? '').trim() || 'Protocolo importado', description: c.description, nodes: c.nodes, edges: c.edges });
  if (v.error) return res.status(400).json({ error: 'VALIDATION', message: v.error });
  const denied = autoActionDenied(req.user, v.value.graph);
  if (denied) return res.status(403).json({ error: 'FORBIDDEN', message: denied });
  const id = db.transaction(() => {
    const info = db.prepare('INSERT INTO protocols(name, description, created_at) VALUES (?,?,?)').run(v.value.name, v.value.description, now());
    saveGraph(info.lastInsertRowid, v.value.graph);
    return info.lastInsertRowid;
  })();
  audit(req.user.id, 'protocol_created', { id: Number(id), name: v.value.name, steps: stepCount(v.value.graph) });
  notify(req, Number(id), 'created');
  res.status(201).json(getProtocol(id));
});

protocolsRouter.get('/:id/export.csv', requireAnyPerm(['incidents', 'alarms', 'automations']), (req, res) => {
  const p = getProtocol(req.params.id);
  if (!p) return res.status(404).json({ error: 'NOT_FOUND' });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="protocolo-${p.id}.csv"`);
  res.send(protocolToCsv(p));
});

protocolsRouter.get('/:id', requireAnyPerm(['incidents', 'alarms', 'automations']), (req, res) => {
  const p = getProtocol(req.params.id);
  if (!p) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(p);
});

protocolsRouter.post('/', requirePerm('incidents', 'write'), (req, res) => {
  const v = validate(req.body);
  if (v.error) return res.status(400).json({ error: 'VALIDATION', message: v.error });
  const denied = autoActionDenied(req.user, v.value.graph);
  if (denied) return res.status(403).json({ error: 'FORBIDDEN', message: denied });
  const id = db.transaction(() => {
    const info = db.prepare('INSERT INTO protocols(name, description, created_at) VALUES (?,?,?)').run(v.value.name, v.value.description, now());
    saveGraph(info.lastInsertRowid, v.value.graph);
    return info.lastInsertRowid;
  })();
  audit(req.user.id, 'protocol_created', { id, name: v.value.name, steps: stepCount(v.value.graph) });
  notify(req, Number(id), 'created');
  res.status(201).json(getProtocol(id));
});

protocolsRouter.put('/:id', requirePerm('incidents', 'write'), (req, res) => {
  const cur = getProtocol(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  const v = validate(req.body, false, cur.id);
  if (v.error) return res.status(400).json({ error: 'VALIDATION', message: v.error });
  const denied = autoActionDenied(req.user, v.value.graph);
  if (denied) return res.status(403).json({ error: 'FORBIDDEN', message: denied });
  db.transaction(() => {
    db.prepare('UPDATE protocols SET name=?, description=? WHERE id=?').run(v.value.name, v.value.description, cur.id);
    if (v.value.graph) saveGraph(cur.id, v.value.graph);
  })();
  audit(req.user.id, 'protocol_updated', { id: cur.id, name: v.value.name, steps: v.value.graph ? stepCount(v.value.graph) : stepCount(cur) });
  notify(req, cur.id, 'updated');
  res.json(getProtocol(cur.id));
});

// Duplicar: copia el diagrama tal cual con el nombre "<nombre> (copia)".
protocolsRouter.post('/:id/duplicate', requirePerm('incidents', 'write'), (req, res) => {
  const cur = getProtocol(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  const denied = autoActionDenied(req.user, cur);
  if (denied) return res.status(403).json({ error: 'FORBIDDEN', message: denied });
  const name = `${cur.name.slice(0, 120 - ' (copia)'.length)} (copia)`;
  const id = db.transaction(() => {
    const info = db.prepare('INSERT INTO protocols(name, description, created_at) VALUES (?,?,?)').run(name, cur.description, now());
    saveGraph(info.lastInsertRowid, { nodes: cur.nodes, edges: cur.edges });
    return info.lastInsertRowid;
  })();
  audit(req.user.id, 'protocol_duplicated', { id: Number(id), name, sourceId: cur.id, sourceName: cur.name });
  notify(req, Number(id), 'created');
  res.status(201).json(getProtocol(id));
});

protocolsRouter.delete('/:id', requirePerm('incidents', 'write'), (req, res) => {
  const cur = getProtocol(req.params.id);
  if (!cur) return res.status(404).json({ error: 'NOT_FOUND' });
  db.prepare('DELETE FROM protocols WHERE id = ?').run(cur.id);
  audit(req.user.id, 'protocol_deleted', { id: cur.id, name: cur.name });
  notify(req, cur.id, 'deleted');
  res.json({ ok: true });
});

// ---- Incidencias ----
incidentsRouter.get('/', requirePerm('incidents', 'read'), (req, res) => {
  const state = req.query.state;
  if (state !== undefined && !['open', 'closed'].includes(state))
    return res.status(400).json({ error: 'VALIDATION', message: 'state: open o closed.' });
  res.json(listIncidents(state));
});

incidentsRouter.get('/:id', requirePerm('incidents', 'read'), (req, res) => {
  const i = getIncident(req.params.id);
  if (!i) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json(i);
});

// Crear manualmente una incidencia a partir de un protocolo.
incidentsRouter.post('/', requireOperate('incidents'), (req, res) => {
  const protocolId = Number(req.body?.protocolId);
  if (!db.prepare('SELECT 1 FROM protocols WHERE id = ?').get(protocolId))
    return res.status(400).json({ error: 'VALIDATION', message: 'Protocolo inexistente.' });
  try {
    const inc = createIncident({ protocolId, title: req.body?.title, by: req.user.username, userId: req.user.id });
    res.status(201).json(inc);
  } catch (e) {
    if (e.code !== 'FLOW_LOOP') throw e;
    res.status(409).json({ error: 'FLOW_LOOP', message: e.message });
  }
});

incidentsRouter.put('/:id/steps/:stepId', requireOperate('incidents'), (req, res) => {
  const { done, note } = req.body ?? {};
  if (done !== undefined && typeof done !== 'boolean')
    return res.status(400).json({ error: 'VALIDATION', message: 'done debe ser booleano.' });
  if (note !== undefined && typeof note !== 'string')
    return res.status(400).json({ error: 'VALIDATION', message: 'note debe ser texto.' });
  const r = setStep(Number(req.params.id), Number(req.params.stepId), { done, note }, req.user.username, req.user.id);
  if (r.error) return res.status(r.status).json({ error: r.error, message: r.message });
  res.json(r.incident);
});

// Quien opera Incidencias o Alarmas puede ejecutar el protocolo (la pestaña de alarma lo hace con permiso de alarmas).
const requireRunProtocol = (req, res, next) =>
  canOperate(req.user, 'incidents') || canOperate(req.user, 'alarms')
    ? next()
    : res.status(403).json({ error: 'FORBIDDEN', message: 'No tiene permiso para esta acción.' });

const RESULT_RE = /^[A-Za-z0-9_-]{1,20}$/;

incidentsRouter.post('/:id/advance', requireRunProtocol, (req, res) => {
  const { key, result, note, value } = req.body ?? {};
  if (typeof key !== 'string' || !key) return res.status(400).json({ error: 'VALIDATION', message: 'Falta el paso actual (key).' });
  if (typeof result !== 'string' || !RESULT_RE.test(result)) return res.status(400).json({ error: 'VALIDATION', message: 'Resultado inválido (done o el id de la respuesta).' });
  if (note !== undefined && typeof note !== 'string') return res.status(400).json({ error: 'VALIDATION', message: 'La nota debe ser texto.' });
  if (value !== undefined && value !== null && typeof value !== 'string' && typeof value !== 'number')
    return res.status(400).json({ error: 'VALIDATION', message: 'El valor debe ser texto o número.' });
  const r = advanceIncident(Number(req.params.id), { key, result, note, value }, req.user.username, req.user.id);
  if (r.error) return res.status(r.status).json({ error: r.error, message: r.message, incident: r.incident, remainingSeconds: r.remainingSeconds });
  res.json(r.incident);
});

incidentsRouter.post('/:id/skip', requireRunProtocol, (req, res) => {
  const { key, reason } = req.body ?? {};
  if (typeof key !== 'string' || !key) return res.status(400).json({ error: 'VALIDATION', message: 'Falta el paso actual (key).' });
  if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 500)
    return res.status(400).json({ error: 'VALIDATION', message: 'Indique el motivo para omitir el paso (1 a 500 caracteres).' });
  const r = skipIncident(Number(req.params.id), { key, reason }, req.user.username, req.user.id);
  if (r.error) return res.status(r.status).json({ error: r.error, message: r.message, incident: r.incident });
  res.json(r.incident);
});

incidentsRouter.post('/:id/back', requireRunProtocol, (req, res) => {
  const { key } = req.body ?? {};
  if (typeof key !== 'string' || !key) return res.status(400).json({ error: 'VALIDATION', message: 'Falta el paso actual (key).' });
  const r = backIncident(Number(req.params.id), { key }, req.user.username, req.user.id);
  if (r.error) return res.status(r.status).json({ error: r.error, message: r.message, incident: r.incident });
  res.json(r.incident);
});

incidentsRouter.post('/:id/comment', requireRunProtocol, (req, res) => {
  const { note } = req.body ?? {};
  if (typeof note !== 'string') return res.status(400).json({ error: 'VALIDATION', message: 'El comentario debe ser texto.' });
  const r = commentIncident(Number(req.params.id), note, req.user.username, req.user.id);
  if (r.error) return res.status(r.status).json({ error: r.error, message: r.message });
  res.json(r.incident);
});

incidentsRouter.post('/:id/close', requireOperate('incidents'), (req, res) => {
  const force = req.body?.force === true;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
  const r = closeIncident(Number(req.params.id), req.user.username, req.user.id, { force, reason });
  if (r.error) return res.status(r.status).json({ error: r.error, message: r.message, pending: r.pending });
  res.json(r.incident);
});
