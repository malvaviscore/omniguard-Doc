import { useCallback, useEffect, useState } from 'react';
import { api, fmtDate } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import ManageLayout, { Tabs } from '../ManageLayout.jsx';
import { useLive } from '../components/useLive.jsx';
import { useConfigSync, ConfigConflict } from '../components/useConfigSync.jsx';
import ActionParams, { useEntityLists, defaultsFor, cleanParams, missingParam } from '../components/ActionParams.jsx';

const TABS = ['General', 'Disparador', 'Acciones', 'Historial'];
// Etiquetas de respaldo para reglas guardadas con acciones que el catálogo ya no conoce.
const LEGACY_ACTIONS = { trigger_alarm: 'Activar alarma', mqtt_output: 'Salida MQTT', open_incident: 'Abrir incidencia' };
const EVENT_TRIGGERS = new Set(['alarm_activated', 'incident_state']); // disparadores que aportan un incidente al contexto
const EVENT_CONDITIONS = new Set(['priority', 'alarm_category', 'event_status']);
const MAX_DEPTH = 5;
const MAX_NODES = 50;
const EMPTY = { id: null, name: '', enabled: true, triggerType: 'alarm_activated', triggerConfig: {}, actions: [] };

const clone = (v) => JSON.parse(JSON.stringify(v));
const countNodes = (list) => (list ?? []).reduce((n, x) => n + 1 + (x.type === 'if' ? countNodes(x.then) + countNodes(x.else) : 0), 0);

/** Convierte el árbol del formulario a lo que espera el servidor. */
function cleanNodes(list, catalog) {
  return list.map((n) => {
    if (n.type === 'if') {
      return {
        type: 'if',
        match: n.match === 'any' ? 'any' : 'all',
        conditions: (n.conditions ?? []).map((c) => {
          const def = catalog.conditions.find((x) => x.kind === c.kind);
          return def ? { kind: c.kind, ...cleanParams(def.params, c) } : c;
        }),
        then: cleanNodes(n.then ?? [], catalog),
        else: cleanNodes(n.else ?? [], catalog),
      };
    }
    if (n.type === 'delay') return { type: 'delay', seconds: Number(n.seconds) };
    const def = catalog.actions.find((x) => x.type === n.type);
    return def ? { type: n.type, ...cleanParams(def.params, n) } : n;
  });
}

/** Primer problema del árbol (texto) o null. */
function validateNodes(list, catalog, prefix = '') {
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    const at = `${prefix}${i + 1}`;
    if (n.type === 'if') {
      if (!(n.conditions ?? []).length) return `El condicional ${at} necesita al menos una condición.`;
      for (const c of n.conditions) {
        const def = catalog.conditions.find((x) => x.kind === c.kind);
        const miss = def && missingParam(def.params, c);
        if (miss) return `En el condicional ${at} falta «${miss.label}».`;
      }
      const e = validateNodes(n.then ?? [], catalog, `${at}.SI.`) ?? validateNodes(n.else ?? [], catalog, `${at}.SINO.`);
      if (e) return e;
    } else if (n.type === 'delay') {
      const s = Number(n.seconds);
      if (!Number.isFinite(s) || s < 1 || s > 3600) return `La espera ${at} debe estar entre 1 y 3600 segundos.`;
    } else {
      const def = catalog.actions.find((x) => x.type === n.type);
      const miss = def && missingParam(def.params, n);
      if (miss) return `En la acción ${at} falta «${miss.label}».`;
    }
  }
  return null;
}

function Condition({ cond, catalog, lists, ro, warn, onChange, onRemove }) {
  const def = catalog.conditions.find((c) => c.kind === cond.kind);
  return (
    <div className="auto-cond">
      <label>
        Condición
        <select disabled={ro} value={cond.kind} onChange={(e) => onChange({ kind: e.target.value, ...defaultsFor(catalog.conditions.find((c) => c.kind === e.target.value)?.params) })}>
          {!def && <option value={cond.kind}>{cond.kind} (desconocida)</option>}
          {catalog.conditions.map((c) => <option key={c.kind} value={c.kind}>{c.label}</option>)}
        </select>
      </label>
      {def && <ActionParams params={def.params} value={cond} lists={lists} disabled={ro} onChange={(p) => onChange({ ...cond, ...p })} />}
      <button type="button" className="btn small" disabled={ro} onClick={onRemove} aria-label="Quitar condición" title="Quitar condición">✕</button>
      {warn && EVENT_CONDITIONS.has(cond.kind) && <div className="auto-warn">Depende de un incidente y el disparador no lo aporta: se evaluará como falsa.</div>}
    </div>
  );
}

function AddNode({ catalog, ro, depth, total, onAdd }) {
  const full = total >= MAX_NODES;
  return (
    <select
      className="auto-add"
      disabled={ro || full}
      value=""
      aria-label="Agregar acción"
      title={full ? `Máximo ${MAX_NODES} nodos por regla` : undefined}
      onChange={(e) => e.target.value && onAdd(e.target.value)}
    >
      <option value="">+ Agregar…</option>
      <optgroup label="Flujo">
        <option value="@if" disabled={depth >= MAX_DEPTH}>Condicional SI / SINO</option>
        <option value="@delay">Espera</option>
      </optgroup>
      <optgroup label="Acciones">
        {catalog.actions.filter((a) => a.type !== 'delay').map((a) => <option key={a.type} value={a.type}>{a.label}</option>)}
      </optgroup>
    </select>
  );
}

function NodeList({ nodes, onChange, catalog, lists, ro, depth, avail, total }) {
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= nodes.length) return;
    const c = nodes.slice();
    [c[i], c[j]] = [c[j], c[i]];
    onChange(c);
  };
  const setAt = (i, n) => onChange(nodes.map((x, k) => (k === i ? n : x)));
  const add = (v) => {
    let node;
    if (v === '@if') node = { type: 'if', match: 'all', conditions: [], then: [], else: [] };
    else if (v === '@delay') node = { type: 'delay', seconds: 10 };
    else node = { type: v, ...defaultsFor(catalog.actions.find((a) => a.type === v)?.params) };
    onChange([...nodes, node]);
  };
  // El contexto de incidente existe si el disparador lo aporta o si una acción anterior (trigger_alarm) lo crea.
  let hasEvent = avail;
  return (
    <div className="auto-list">
      {nodes.map((n, i) => {
        const warnNow = !hasEvent;
        if (n.type === 'trigger_alarm') hasEvent = true;
        const def = n.type === 'if' || n.type === 'delay' ? null : catalog.actions.find((a) => a.type === n.type);
        const label = n.type === 'if' ? 'Condicional SI / SINO' : n.type === 'delay' ? 'Espera' : def?.label ?? LEGACY_ACTIONS[n.type] ?? `${n.type} (desconocida)`;
        return (
          <div key={i} className={`auto-node${n.type === 'if' ? ' is-if' : ''}`}>
            <div className="auto-node-head">
              <span className="auto-node-num">{i + 1}</span>
              <strong>{label}</strong>
              <span className="spacer" />
              <button type="button" className="btn small" disabled={ro || i === 0} onClick={() => move(i, -1)} title="Subir" aria-label="Subir">↑</button>
              <button type="button" className="btn small" disabled={ro || i === nodes.length - 1} onClick={() => move(i, 1)} title="Bajar" aria-label="Bajar">↓</button>
              <button type="button" className="btn small" disabled={ro} onClick={() => onChange(nodes.filter((_, k) => k !== i))} title="Eliminar" aria-label="Eliminar">✕</button>
            </div>
            <div className="auto-node-body">
              {def?.needsEvent && warnNow && (
                <div className="auto-warn">Esta acción necesita un incidente en contexto y el disparador no lo aporta: al ejecutarse se registrará un error y la regla continuará. Ponga antes una acción «Activar alarma» o use un disparador de alarma/incidente.</div>
              )}
              {n.type === 'delay' && (
                <label>
                  Segundos (1 a 3600)
                  <input type="number" min="1" max="3600" disabled={ro} value={n.seconds ?? ''} onChange={(e) => setAt(i, { ...n, seconds: e.target.value === '' ? '' : Number(e.target.value) })} />
                </label>
              )}
              {n.type === 'if' && (
                <>
                  <label>
                    Se cumple cuando
                    <select disabled={ro} value={n.match === 'any' ? 'any' : 'all'} onChange={(e) => setAt(i, { ...n, match: e.target.value })}>
                      <option value="all">Todas las condiciones</option>
                      <option value="any">Cualquiera de las condiciones</option>
                    </select>
                  </label>
                  {(n.conditions ?? []).map((c, k) => (
                    <Condition
                      key={k} cond={c} catalog={catalog} lists={lists} ro={ro} warn={warnNow}
                      onChange={(nc) => setAt(i, { ...n, conditions: n.conditions.map((x, m) => (m === k ? nc : x)) })}
                      onRemove={() => setAt(i, { ...n, conditions: n.conditions.filter((_, m) => m !== k) })}
                    />
                  ))}
                  <div>
                    <button
                      type="button" className="btn small" disabled={ro || !catalog.conditions.length}
                      onClick={() => { const d = catalog.conditions[0]; setAt(i, { ...n, conditions: [...(n.conditions ?? []), { kind: d.kind, ...defaultsFor(d.params) }] }); }}
                    >
                      + Condición
                    </button>
                  </div>
                  <div className="auto-branch">
                    <div className="auto-branch-title">SI se cumple</div>
                    <NodeList nodes={n.then ?? []} onChange={(l) => setAt(i, { ...n, then: l })} catalog={catalog} lists={lists} ro={ro} depth={depth + 1} avail={hasEvent} total={total} />
                  </div>
                  <div className="auto-branch">
                    <div className="auto-branch-title">SINO</div>
                    <NodeList nodes={n.else ?? []} onChange={(l) => setAt(i, { ...n, else: l })} catalog={catalog} lists={lists} ro={ro} depth={depth + 1} avail={hasEvent} total={total} />
                  </div>
                </>
              )}
              {def && <ActionParams params={def.params} value={n} lists={lists} disabled={ro} onChange={(p) => setAt(i, { ...n, ...p })} />}
            </div>
          </div>
        );
      })}
      {nodes.length === 0 && <div className="muted small">Vacío.</div>}
      <AddNode catalog={catalog} ro={ro} depth={depth} total={total} onAdd={add} />
    </div>
  );
}

function RunLog({ log }) {
  let entries = log;
  if (typeof entries === 'string') {
    try {
      entries = JSON.parse(entries);
    } catch {
      entries = [];
    }
  }
  if (!Array.isArray(entries) || !entries.length) return <div className="muted small">Sin detalle por nodo.</div>;
  return (
    <ul className="plain-list auto-runlog">
      {entries.map((n, i) => {
        const bad = n.ok === false || !!n.error;
        const name = n.label ?? n.name ?? n.type ?? n.kind ?? n.action ?? `Nodo ${i + 1}`;
        const res = typeof n.result === 'boolean' ? (n.result ? 'verdadero' : 'falso') : n.result;
        return (
          <li key={i} style={{ paddingLeft: Math.min(Number(n.depth) || 0, 5) * 14 }}>
            <span className={`dot ${bad ? 'st-alarm' : 'st-online'}`} /> <strong>{name}</strong>
            {res != null && res !== '' && <span className="muted small"> → {String(res)}</span>}
            {n.error && <span className="auto-err"> · {String(n.error)}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function History({ id, tick }) {
  const [runs, setRuns] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let off = false;
    setRuns(null);
    setErr('');
    api.get(`/api/automations/${id}/runs?limit=50`, { silent: true }).then((r) => !off && setRuns(Array.isArray(r) ? r : r?.runs ?? [])).catch((e) => !off && setErr(e.message));
    return () => {
      off = true;
    };
  }, [id, tick]);
  if (err) return <div className="msg error" role="alert">No se pudo cargar el historial: {err}</div>;
  if (!runs) return <div className="muted">Cargando…</div>;
  if (!runs.length) return <div className="muted">Esta regla todavía no se ejecutó.</div>;
  return (
    <div className="auto-runs">
      {runs.map((r) => (
        <details key={r.id} className="auto-run">
          <summary>
            <span className={`dot ${r.ok ? 'st-online' : 'st-alarm'}`} title={r.ok ? 'Correcta' : 'Con errores'} /> {fmtDate(r.at)}
            <span className="muted small"> · {r.triggerSummary ?? r.trigger_summary ?? 'Disparo'}</span>
          </summary>
          <RunLog log={r.log} />
        </details>
      ))}
    </div>
  );
}

export default function AutomationsTask() {
  const { can } = useAuth();
  const canWrite = can('automations', 'write');
  const lists = useEntityLists();
  const [list, setList] = useState([]);
  const [catalog, setCatalog] = useState(null);
  const [catErr, setCatErr] = useState('');
  const [selId, setSelId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [tab, setTab] = useState(TABS[0]);
  const [msg, setMsg] = useState(null);

  const reload = useCallback(() => api.get('/api/automations').then(setList), []);
  const loadCatalog = useCallback(
    () =>
      api
        .get('/api/automations/catalog', { silent: true })
        .then((c) => {
          if (!Array.isArray(c?.triggers) || !Array.isArray(c?.actions)) throw new Error('Respuesta inesperada');
          setCatalog({ triggers: c.triggers, actions: c.actions, conditions: Array.isArray(c.conditions) ? c.conditions : [] });
          setCatErr('');
        })
        .catch((e) => setCatErr(e.message || 'sin respuesta')),
    []
  );
  useEffect(() => {
    reload();
    loadCatalog();
  }, [reload, loadCatalog]);
  useLive(['automation:update'], reload);
  useLive([], () => !catalog && loadCatalog()); // al reconectar, si el catálogo no se pudo cargar

  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 5000);
  };
  const isNew = draft && draft.id === null;
  const selected = list.find((a) => a.id === selId) ?? null;
  const ro = !canWrite;
  // Compatibilidad: las reglas viejas son una lista plana de acciones, que es un caso particular del árbol.
  const toDraft = (a) => ({ ...EMPTY, ...a, triggerConfig: { ...(a.triggerConfig ?? {}) }, actions: clone(a.actions ?? []) });
  // Solo los campos editables: la última ejecución y su resultado cambian solos y no cuentan como cambios.
  const fingerprint = (x) => JSON.stringify([x.name, x.enabled, x.triggerType, x.triggerConfig, x.actions]);
  const sync = useConfigSync('automations', reload, { selId, selected, draft, isNew, toDraft, fingerprint, setDraft, setSelId });
  const trig = catalog?.triggers.find((t) => t.type === draft?.triggerType);
  const setCfg = (patch) => setDraft({ ...draft, triggerConfig: { ...draft.triggerConfig, ...patch } });

  function select(a) {
    setSelId(a.id);
    setDraft(a.id === null ? a : toDraft(a));
    setMsg(null);
  }
  function add() {
    setSelId(null);
    const d = toDraft({});
    d.triggerConfig = defaultsFor(catalog?.triggers.find((t) => t.type === d.triggerType)?.params);
    setDraft(d);
    setTab(TABS[0]);
  }
  function changeTrigger(type) {
    setDraft({ ...draft, triggerType: type, triggerConfig: defaultsFor(catalog?.triggers.find((t) => t.type === type)?.params) });
  }
  async function apply() {
    try {
      if (!catalog) throw new Error('El catálogo de automatizaciones no está disponible.');
      if (!trig) throw new Error('Elija un disparador válido.');
      const miss = missingParam(trig.params, draft.triggerConfig);
      if (miss) throw new Error(`En el disparador falta «${miss.label}».`);
      const bad = validateNodes(draft.actions, catalog);
      if (bad) throw new Error(bad);
      if (countNodes(draft.actions) > MAX_NODES) throw new Error(`La regla supera el máximo de ${MAX_NODES} nodos.`);
      const body = { name: draft.name, enabled: draft.enabled, triggerType: draft.triggerType, triggerConfig: cleanParams(trig.params, draft.triggerConfig), actions: cleanNodes(draft.actions, catalog) };
      const saved = isNew ? await api.post('/api/automations', body) : await api.put(`/api/automations/${draft.id}`, body);
      await reload();
      setSelId(saved.id);
      setDraft(toDraft(saved));
      flash('ok', 'Cambios aplicados.');
    } catch (e) {
      flash('error', e.message);
    }
  }
  function cancel() {
    if (isNew) setDraft(null);
    else if (selected) setDraft(toDraft(selected));
  }
  async function remove() {
    if (!selected || !window.confirm(`¿Eliminar la regla "${selected.name}"?`)) return;
    try {
      await api.del(`/api/automations/${selected.id}`);
      await reload();
      setSelId(null);
      setDraft(null);
      flash('ok', 'Regla eliminada.');
    } catch (e) {
      flash('error', e.message);
    }
  }

  const items = isNew ? [{ ...draft, name: draft.name || '(nueva regla)' }, ...list] : list;
  const catalogError = !catalog && catErr && (
    <div className="msg error" role="alert">
      No se pudo cargar el catálogo de automatizaciones ({catErr}). Es probable que el servidor esté desactualizado: actualícelo a la versión 1.18 o superior para editar disparadores y acciones.
      <div><button type="button" className="btn small" onClick={loadCatalog}>Reintentar</button></div>
    </div>
  );

  return (
    <ManageLayout
      title="Automatizaciones"
      items={items}
      selectedId={isNew ? null : selId}
      onSelect={select}
      searchText={(a) => a.name}
      renderItem={(a) => (
        <>
          <span className={`dot ${a.enabled ? 'st-online' : 'st-offline'}`} title={a.enabled ? 'Habilitada' : 'Deshabilitada'} /> {a.name}
        </>
      )}
      message={msg}
      actions={
        <>
          <button className="btn" disabled={!canWrite || !catalog} onClick={add}>Agregar</button>
          <button className="btn" disabled={!canWrite || !selected || isNew} onClick={remove}>Eliminar</button>
          <span className="sep" />
          <button className="btn primary" disabled={!canWrite || !draft || !catalog} onClick={apply}>Aplicar</button>
          <button className="btn" disabled={!draft} onClick={cancel}>Cancelar</button>
        </>
      }
    >
      {!draft ? (
        <div className="muted pad">
          {catalogError || <>Seleccione una regla{canWrite ? ' o agregue una nueva' : ''}.</>}
        </div>
      ) : (
        <>
          <ConfigConflict sync={sync} />
          <h3 className="props-title">{isNew ? 'Nueva regla' : draft.name}</h3>
          <Tabs tabs={TABS} value={tab} onChange={setTab} />
          <div className="tab-body">
            {tab === 'General' && (
              <div className="form">
                <label>Nombre<input disabled={ro} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
                <label className="check">
                  <input type="checkbox" disabled={ro} checked={!!draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />
                  Habilitada
                </label>
              </div>
            )}
            {tab === 'Disparador' && (catalog ? (
              <div className="form">
                <label>
                  Tipo
                  <select disabled={ro} value={draft.triggerType} onChange={(e) => changeTrigger(e.target.value)}>
                    {!trig && <option value={draft.triggerType}>{draft.triggerType} (desconocido)</option>}
                    {catalog.triggers.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
                  </select>
                </label>
                {trig && <ActionParams params={trig.params} value={draft.triggerConfig} lists={lists} disabled={ro} onChange={setCfg} />}
                {draft.triggerType === 'schedule' && <div className="muted small">La hora es la del servidor.</div>}
                <div className="muted small">
                  {EVENT_TRIGGERS.has(draft.triggerType) ? 'Este disparador aporta un incidente: las acciones que lo necesitan lo usan directamente.' : 'Este disparador no aporta un incidente: las acciones que lo necesitan requieren antes una acción «Activar alarma».'}
                </div>
              </div>
            ) : (catalogError || <div className="muted">Cargando catálogo…</div>))}
            {tab === 'Acciones' && (catalog ? (
              <div className="form wide">
                <div className="muted small">
                  Las acciones se ejecutan en orden. Use «Condicional SI / SINO» para bifurcar y «Espera» para pausar (la espera no bloquea al servidor; si se reinicia durante la espera, la regla en curso puede perderse).
                  {' '}Nodos: {countNodes(draft.actions)}/{MAX_NODES}.
                </div>
                <NodeList
                  nodes={draft.actions} onChange={(actions) => setDraft({ ...draft, actions })} catalog={catalog} lists={lists} ro={ro}
                  depth={1} avail={EVENT_TRIGGERS.has(draft.triggerType)} total={countNodes(draft.actions)}
                />
              </div>
            ) : (catalogError || <div className="muted">Cargando catálogo…</div>))}
            {tab === 'Historial' && (isNew ? (
              <div className="muted">Disponible después de crear la regla.</div>
            ) : (
              <div className="form wide">
                <div>Última ejecución: {fmtDate(selected?.lastRunAt)}</div>
                <div>Resultado: {selected?.lastResult ?? '—'}</div>
                <h4>Ejecuciones recientes</h4>
                <History id={draft.id} tick={selected?.lastRunAt} />
              </div>
            ))}
          </div>
          {ro && <div className="muted small pad">Solo lectura: se requiere permiso de escritura en Automatizaciones.</div>}
        </>
      )}
    </ManageLayout>
  );
}
