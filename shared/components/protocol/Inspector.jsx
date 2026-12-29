import { useEffect, useMemo, useState } from 'react';
import { api } from '@app/api.js';
import {
  TYPES, DOOR_ACTIONS, OUTPUT_ACTIONS, AUTO_KINDS, AUTO_LEGACY_DUPLICATES, INPUT_KINDS, COND_KINDS, TEXT_REQUIRED, MAX_ANSWERS, PRIORITY_NAMES, slugId, portLabel, isCloser,
} from './model.js';
import { useLookups, usePresets } from './lookups.jsx';
import { Icon } from './nodes.jsx';
import { VarField, DurationField, CondBody, defaultCondBody, OperableFields, WaitFields, numOrEmpty } from './InspectorParts.jsx';
import ActionParams, { useEntityLists, defaultsFor, cleanParams, missingParam } from '../ActionParams.jsx';

// Acciones nuevas del catálogo compartido (server: actionCatalog.js) que el nodo «Acción automática» ofrece además de las clásicas.
let autoCatalogPromise = null;
function loadAutoCatalog() {
  if (!autoCatalogPromise) {
    const list = (r) => (Array.isArray(r) ? r : Array.isArray(r?.actions) ? r.actions : []);
    autoCatalogPromise = api
      .get('/api/protocols/auto-actions', { silent: true })
      .then(list)
      .catch(() => api.get('/api/automations/catalog', { silent: true }).then(list))
      .catch(() => [])
      .then((l) => {
        if (!l.length) autoCatalogPromise = null; // no se memoriza un fallo
        return l;
      });
  }
  return autoCatalogPromise;
}
function useAutoCatalog() {
  const [list, setList] = useState([]);
  useEffect(() => {
    let off = false;
    loadAutoCatalog().then((l) => !off && setList(l.filter((a) => a?.type && !AUTO_LEGACY_DUPLICATES.has(a.type) && !(a.type in AUTO_KINDS))));
    return () => {
      off = true;
    };
  }, []);
  return list;
}

/** Parámetros de una acción nueva del catálogo (mismo render que Automatizaciones). Los valores viven en la config del nodo. */
function CatalogActionFields({ def, cfg, disabled, set }) {
  const lists = useEntityLists();
  const miss = missingParam(def.params, cfg);
  return (
    <>
      {def.needsEvent && <div className="muted small">Actúa sobre el incidente de este procedimiento.</div>}
      <ActionParams params={def.params} value={cfg} lists={lists} disabled={disabled} onChange={(patch) => set(cleanParams(def.params.filter((p) => p.key in patch), patch))} />
      {miss && <div className="msg warn" role="note">Falta completar «{miss.label}».</div>}
    </>
  );
}
/** Lista editable de elementos con id (respuestas de una pregunta o reglas de una condición). */
function IdList({ items, min, max, reserved = [], disabled, edgeCount, onChange, addLabel, newItem, renderExtra, noun }) {
  const setItem = (i, patch) => {
    const it = items[i];
    const next = { ...it, ...patch };
    // El id se genera a partir del texto mientras la opción no tenga conexiones (si las tiene, se conserva para no perderlas).
    if (patch.label !== undefined && edgeCount(it.id) === 0) next.id = slugId(patch.label, [...reserved, ...items.filter((_, k) => k !== i).map((x) => x.id)]);
    onChange(items.map((x, k) => (k === i ? next : x)));
  };
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const c = items.slice();
    [c[i], c[j]] = [c[j], c[i]];
    onChange(c);
  };
  const remove = (i) => {
    const n = edgeCount(items[i].id);
    if (n > 0 && !window.confirm(`Se eliminarán ${n} conexión(es) de «${items[i].label}». ¿Continuar?`)) return;
    onChange(items.filter((_, k) => k !== i));
  };
  return (
    <div className="pf-idlist">
      {items.map((it, i) => (
        <div key={i} className="pf-idrow">
          <div className="pf-idline">
            <input
              aria-label={`Texto de ${noun} ${i + 1}`}
              disabled={disabled}
              maxLength={40}
              value={it.label}
              onChange={(e) => setItem(i, { label: e.target.value })}
              placeholder={noun === 'respuesta' ? 'Texto de la respuesta' : 'Nombre de la regla'}
            />
            <button type="button" className="btn small" disabled={disabled || i === 0} onClick={() => move(i, -1)} title="Subir" aria-label="Subir">↑</button>
            <button type="button" className="btn small" disabled={disabled || i === items.length - 1} onClick={() => move(i, 1)} title="Bajar" aria-label="Bajar">↓</button>
            <button type="button" className="btn small" disabled={disabled || items.length <= min} onClick={() => remove(i)} title="Quitar" aria-label="Quitar">✕</button>
          </div>
          {renderExtra?.(it, (patch) => setItem(i, patch))}
        </div>
      ))}
      <button type="button" className="btn small" disabled={disabled || items.length >= max} onClick={() => onChange([...items, newItem(items)])}>+ {addLabel}</button>
    </div>
  );
}

function CameraSelect({ value, disabled, onChange, cameras }) {
  return (
    <select disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}>
      <option value="">(elegir cámara)</option>
      {value != null && !cameras.some((c) => c.id === Number(value)) && <option value={value}>Cámara {value} (no disponible)</option>}
      {cameras.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  );
}

function AutoActionFields({ cfg, disabled, set, inputNodes }) {
  const lk = useLookups();
  const presets = usePresets(cfg.action === 'ptz_preset' ? cfg.cameraId : null);
  const access = lk.devices.filter((d) => d.category === 'access');
  const dev = lk.devices.find((d) => d.id === Number(cfg.deviceId));
  const extras = useAutoCatalog();
  const extraDef = extras.find((a) => a.type === cfg.action) ?? null;
  const switchKind = (action) => {
    const base = { action };
    const extra = extras.find((a) => a.type === action);
    // Al cambiar de acción se borran los parámetros de todas las acciones del catálogo y se siembran los de la nueva.
    const clearExtra = {};
    for (const a of extras) for (const p of a.params ?? []) clearExtra[p.key] = undefined;
    if (extra) Object.assign(base, defaultsFor(extra.params));
    if (action === 'door') Object.assign(base, { deviceId: null, doorAction: 'open' });
    if (action === 'output') Object.assign(base, { deviceId: null, output: 1, outputAction: 'pulse' });
    if (action === 'ptz_preset') Object.assign(base, { cameraId: null, presetToken: '' });
    if (action === 'ptz_home') Object.assign(base, { cameraId: null });
    if (action === 'alarm') Object.assign(base, { alarmId: null });
    if (action === 'set_description') Object.assign(base, { text: 'Alarma {alarma} en {dispositivo}' });
    if (action === 'close') Object.assign(base, { delaySeconds: 0 });
    set({
      ...clearExtra, action: undefined, deviceId: undefined, doorAction: undefined, output: undefined, outputAction: undefined, cameraId: undefined, presetToken: undefined,
      alarmId: undefined, text: undefined, delaySeconds: undefined, outcome: undefined, ...base,
    });
  };
  const devSelect = (list) => (
    <select disabled={disabled} value={cfg.deviceId ?? ''} onChange={(e) => set({ deviceId: e.target.value === '' ? null : Number(e.target.value) })}>
      <option value="">(elegir dispositivo)</option>
      {cfg.deviceId != null && !list.some((d) => d.id === Number(cfg.deviceId)) && <option value={cfg.deviceId}>Dispositivo {cfg.deviceId} (no disponible)</option>}
      {list.map((d) => <option key={d.id} value={d.id}>{d.name}{d.location ? ` · ${d.location}` : ''}</option>)}
    </select>
  );
  return (
    <>
      <label>
        Qué hace
        <select disabled={disabled} value={cfg.action} onChange={(e) => switchKind(e.target.value)}>
          {Object.entries(AUTO_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          {extras.length > 0 && (
            <optgroup label="Más acciones">
              {extras.map((a) => <option key={a.type} value={a.type}>{a.label}</option>)}
            </optgroup>
          )}
          {!extraDef && !(cfg.action in AUTO_KINDS) && <option value={cfg.action}>{cfg.action}</option>}
        </select>
      </label>
      {extraDef && <CatalogActionFields def={extraDef} cfg={cfg} disabled={disabled} set={set} />}
      {cfg.action === 'door' && (
        <>
          <label>Puerta (control de acceso){devSelect(access)}</label>
          <label>
            Acción
            <select disabled={disabled} value={cfg.doorAction} onChange={(e) => set({ doorAction: e.target.value })}>
              {Object.entries(DOOR_ACTIONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
        </>
      )}
      {cfg.action === 'output' && (
        <>
          <label>Dispositivo{devSelect(lk.devices)}</label>
          <label>
            Salida
            {dev?.outputs > 0 ? (
              <select disabled={disabled} value={cfg.output ?? 1} onChange={(e) => set({ output: Number(e.target.value) })}>
                {Array.from({ length: Math.min(dev.outputs, 1024) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>Salida {n}</option>)}
              </select>
            ) : (
              <input type="number" min={1} max={1024} disabled={disabled} value={cfg.output ?? ''} onChange={(e) => set({ output: numOrEmpty(e.target.value) })} />
            )}
          </label>
          <label>
            Acción
            <select disabled={disabled} value={cfg.outputAction} onChange={(e) => set({ outputAction: e.target.value })}>
              {Object.entries(OUTPUT_ACTIONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
        </>
      )}
      {cfg.action === 'ptz_preset' && (
        <>
          <label>Cámara<CameraSelect value={cfg.cameraId} disabled={disabled} cameras={lk.cameras} onChange={(v) => set({ cameraId: v, presetToken: '' })} /></label>
          <label>
            Preset
            <select disabled={disabled || !cfg.cameraId} value={cfg.presetToken ?? ''} onChange={(e) => set({ presetToken: e.target.value })}>
              <option value="">{presets.loading ? 'Cargando…' : '(elegir preset)'}</option>
              {cfg.presetToken && !presets.presets.some((p) => p.token === cfg.presetToken) && <option value={cfg.presetToken}>Preset {cfg.presetToken}</option>}
              {presets.presets.map((p) => <option key={p.token} value={p.token}>{p.name}</option>)}
            </select>
          </label>
          {presets.error && <div className="muted small">{presets.error}</div>}
        </>
      )}
      {cfg.action === 'ptz_home' && <label>Cámara PTZ<CameraSelect value={cfg.cameraId} disabled={disabled} cameras={lk.cameras} onChange={(v) => set({ cameraId: v })} /></label>}
      {cfg.action === 'alarm' && (
        <label>
          Alarma
          <select disabled={disabled} value={cfg.alarmId ?? ''} onChange={(e) => set({ alarmId: e.target.value === '' ? null : Number(e.target.value) })}>
            <option value="">(elegir alarma)</option>
            {cfg.alarmId != null && !lk.alarms.some((a) => a.id === Number(cfg.alarmId)) && <option value={cfg.alarmId}>Alarma {cfg.alarmId} (no disponible)</option>}
            {lk.alarms.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      )}
      {cfg.action === 'ack_alarm' && <div className="muted small">Reconoce la alarma asociada a la incidencia (si ya estaba reconocida, no hace nada).</div>}
      {cfg.action === 'set_description' && (
        <label>
          Descripción de la incidencia (1 a 500)
          <VarField multiline rows={3} maxLength={500} disabled={disabled} value={cfg.text ?? ''} inputNodes={inputNodes} onChange={(text) => set({ text })} placeholder="Ej.: {alarma} en {dispositivo}" />
        </label>
      )}
      {cfg.action === 'close' && (
        <>
          <DurationField label="Cerrar después de (0 a 24 horas)" value={cfg.delaySeconds ?? 0} max={86400} disabled={disabled} onChange={(v) => set({ delaySeconds: v ?? 0 })} />
          <label>
            Resultado (opcional, máx. 80)
            <VarField maxLength={80} disabled={disabled} value={cfg.outcome ?? ''} inputNodes={inputNodes} onChange={(outcome) => set({ outcome: outcome || undefined })} placeholder="Ej.: Falsa alarma" />
          </label>
          <div className="muted small">Este bloque cierra la incidencia y la alarma. No tiene salidas y cuenta como fin del diagrama.</div>
        </>
      )}
      {cfg.action !== 'close' && <div className="muted small">Si la acción falla, el protocolo sigue por la salida «Error». Guardar este bloque requiere poder operar ese módulo.</div>}
    </>
  );
}

function ConditionFields({ cfg, disabled, set, edgeCount, inputNodes }) {
  const switchBy = (by) => {
    const used = cfg.rules.reduce((a, r) => a + edgeCount(r.id), 0);
    if (used > 0 && !window.confirm('Cambiar el criterio reemplaza las reglas y elimina sus conexiones. ¿Continuar?')) return;
    const rule =
      by === 'priority' ? { id: 'alta', label: 'Prioridad alta', min: 4, max: 5 }
      : by === 'schedule' ? { id: 'horario', label: 'En horario', days: [1, 2, 3, 4, 5], from: '08:00', to: '18:00' }
      : by === 'input' ? { id: 'dato', label: 'Dato', ...defaultCondBody('input', inputNodes) }
      : { id: 'dispositivo', label: 'Dispositivo', deviceIds: [] };
    set({ by, rules: [rule] });
  };
  const newRule = (items) => {
    const label = `Regla ${items.length + 1}`;
    const id = slugId(label, ['else', ...items.map((r) => r.id)]);
    return { id, label, ...defaultCondBody(cfg.by, inputNodes) };
  };
  return (
    <>
      <label>
        Evaluar según
        <select disabled={disabled} value={cfg.by} onChange={(e) => switchBy(e.target.value)}>
          {Object.entries(COND_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      <div className="muted small">Se toma la primera regla que se cumple; si ninguna, sale por «Otro caso».</div>
      <IdList
        items={cfg.rules}
        min={1}
        max={8}
        reserved={['else']}
        disabled={disabled}
        noun="regla"
        addLabel="Agregar regla"
        edgeCount={edgeCount}
        newItem={newRule}
        onChange={(rules) => set({ rules })}
        renderExtra={(r, patch) => <CondBody by={cfg.by} r={r} patch={patch} disabled={disabled} inputNodes={inputNodes} />}
      />
      <div className="pf-sub muted small">Salida por defecto: «Otro caso» (siempre presente).</div>
    </>
  );
}

/** Validación automática de una respuesta: si la condición se cumple al llegar al paso, se responde sola. */
function AutoAnswer({ item, patch, disabled, inputNodes }) {
  const auto = item.auto;
  return (
    <div className="pf-autoans">
      <label className="check">
        <input
          type="checkbox"
          disabled={disabled}
          checked={!!auto}
          onChange={(e) => patch({ auto: e.target.checked ? { by: 'priority', ...defaultCondBody('priority', inputNodes) } : undefined })}
        />
        Responder sola si se cumple una condición
      </label>
      {auto && (
        <>
          <select
            disabled={disabled}
            value={auto.by}
            onChange={(e) => patch({ auto: { by: e.target.value, ...defaultCondBody(e.target.value, inputNodes) } })}
            aria-label="Criterio de la respuesta automática"
          >
            {Object.entries(COND_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <CondBody by={auto.by} r={auto} patch={(p) => patch({ auto: { ...auto, ...p } })} disabled={disabled} inputNodes={inputNodes} />
        </>
      )}
    </div>
  );
}
/** Panel de propiedades del nodo seleccionado. */
export default function Inspector({ node, flow, readOnly, ownId, onPatch, onConfig, onDelete, onDuplicate }) {
  const lk = useLookups();
  const cfg = node.config ?? {};
  const meta = TYPES[node.type];
  const closer = isCloser(node);
  const edgeCount = (port) => flow.edges.filter((e) => e.from === node.key && (e.branch ?? null) === port).length;
  const inCount = useMemo(() => flow.edges.filter((e) => e.to === node.key).length, [flow.edges, node.key]);
  const outCount = useMemo(() => flow.edges.filter((e) => e.from === node.key).length, [flow.edges, node.key]);
  const inputNodes = useMemo(() => flow.nodes.filter((n) => n.type === 'input'), [flow.nodes]);
  const ro = readOnly;
  const set = (patch, tag) => onConfig(node.key, patch, tag);
  const textLabel = { question: 'Pregunta', action: 'Instrucción', input: 'Qué se pide', call: 'Texto de la llamada', note: 'Nota' }[node.type] ?? 'Texto';
  const setText = (text) => onPatch(node.key, { text }, `t:${node.key}`);

  // Al cambiar las respuestas se conserva la respuesta de omisión (por posición, si cambió su identificador).
  const setAnswers = (answers) => {
    const patch = { answers };
    if (cfg.skippable) {
      const oldIdx = cfg.answers.findIndex((a) => a.id === cfg.skipAnswer);
      const keep = answers.some((a) => a.id === cfg.skipAnswer);
      if (!keep) patch.skipAnswer = (oldIdx >= 0 ? answers[Math.min(oldIdx, answers.length - 1)] : answers[answers.length - 1])?.id;
    }
    set(patch);
  };

  return (
    <div className="pf-insp">
      <h4 className="pf-panel-title"><Icon name={closer ? 'stop' : meta.icon} size={16} /> {closer ? 'Cierre automático' : meta.label}</h4>
      <div className="muted small">{meta.desc}</div>
      <div className="form">
        {node.type !== 'priority' && node.type !== 'join' && (
          <label>
            {textLabel}{TEXT_REQUIRED.has(node.type) ? '' : ' (opcional)'}
            {node.type === 'note' ? (
              <textarea rows={5} maxLength={500} disabled={ro} value={node.text} onChange={(e) => setText(e.target.value)} placeholder="Comentario" />
            ) : (
              <VarField
                multiline
                rows={3}
                maxLength={500}
                disabled={ro}
                value={node.text}
                inputNodes={inputNodes}
                onChange={setText}
                placeholder={{ question: '¿Hay personas dentro del área?', action: 'Qué debe hacer el operador', input: 'Ej.: Nombre del testigo', call: 'Llamar a …' }[node.type] ?? 'Texto que se muestra en el diagrama'}
              />
            )}
          </label>
        )}
        {node.type === 'join' && (
          <label>
            Texto (opcional)
            <input disabled={ro} maxLength={500} value={node.text} onChange={(e) => setText(e.target.value)} />
          </label>
        )}

        {node.type === 'priority' && (
          <>
            <label>
              Nueva prioridad de la alarma
              <select disabled={ro} value={node.priority ?? 5} onChange={(e) => onPatch(node.key, { priority: Number(e.target.value) })}>
                {[5, 4, 3, 2, 1].map((p) => <option key={p} value={p}>{p} · {PRIORITY_NAMES[p]}</option>)}
              </select>
            </label>
            <label>
              Texto (opcional)
              <input disabled={ro} maxLength={500} value={node.text} onChange={(e) => setText(e.target.value)} />
            </label>
          </>
        )}

        {(node.type === 'action' || node.type === 'input') && (
          <label className="check">
            <input
              type="checkbox"
              disabled={ro}
              checked={node.required}
              onChange={(e) => {
                onPatch(node.key, { required: e.target.checked });
                if (e.target.checked && cfg.skippable) set({ skippable: undefined, skipAnswer: undefined });
              }}
            />
            Obligatorio
          </label>
        )}

        {node.type === 'question' && (
          <>
            <div className="pf-sub">Respuestas ({cfg.answers.length}/{MAX_ANSWERS})</div>
            <IdList
              items={cfg.answers}
              min={2}
              max={MAX_ANSWERS}
              disabled={ro}
              noun="respuesta"
              addLabel="Agregar respuesta"
              edgeCount={edgeCount}
              newItem={(items) => {
                const label = `Respuesta ${items.length + 1}`;
                return { id: slugId(label, items.map((a) => a.id)), label };
              }}
              onChange={setAnswers}
              renderExtra={(a, patch) => <AutoAnswer item={a} patch={patch} disabled={ro} inputNodes={inputNodes} />}
            />
            <div className="muted small">Las respuestas con validación automática se eligen solas al llegar al paso, en el orden de la lista.</div>
          </>
        )}

        {node.type === 'call' && (() => {
          const t = cfg.target ?? { type: 'device', id: null };
          const setTarget = (patch) => set({ target: { ...t, ...patch } });
          return (
            <>
              <label>
                Llamar a
                <select
                  disabled={ro}
                  value={t.type ?? 'device'}
                  onChange={(e) => set({ target: e.target.value === 'extension' ? { type: 'extension', number: '' } : { type: e.target.value, id: null } })}
                >
                  <option value="device">Intercomunicador</option>
                  <option value="user">Operador</option>
                  <option value="extension">Extensión o número</option>
                </select>
              </label>
              {t.type === 'extension' ? (
                <label>
                  Extensión (2 a 8 dígitos)
                  <input disabled={ro} inputMode="numeric" maxLength={8} value={t.number ?? ''} onChange={(e) => setTarget({ number: e.target.value.replace(/\D/g, '') })} />
                </label>
              ) : t.type === 'user' ? (
                <label>
                  Operador
                  <select disabled={ro} value={t.id ?? ''} onChange={(e) => setTarget({ id: e.target.value === '' ? null : Number(e.target.value) })}>
                    <option value="">(elegir operador)</option>
                    {(lk.users ?? []).map((u) => <option key={u.id} value={u.id}>{u.username ?? u.name}</option>)}
                  </select>
                </label>
              ) : (
                <label>
                  Intercomunicador
                  <select disabled={ro} value={t.id ?? ''} onChange={(e) => setTarget({ id: e.target.value === '' ? null : Number(e.target.value) })}>
                    <option value="">(elegir intercomunicador)</option>
                    {(lk.devices ?? []).filter((d) => d.category === 'intercom').map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </label>
              )}
              <DurationField label="Tiempo de espera de la llamada (5 a 120 s)" value={Number(cfg.timeoutSec ?? 30)} max={120} disabled={ro} onChange={(v) => set({ timeoutSec: v })} />
              <div className="pf-sub">Salidas</div>
              <div className="muted small">«Contestada» y «No contestada». Se marcan solas al terminar la llamada; el operador también puede elegirlas a mano.</div>
            </>
          );
        })()}

        {node.type === 'input' && (
          <>
            <label>
              Tipo de dato
              <select disabled={ro} value={cfg.kind} onChange={(e) => set({ kind: e.target.value, options: e.target.value === 'list' ? (cfg.options?.length ? cfg.options : ['Opción 1', 'Opción 2']) : undefined })}>
                {Object.entries(INPUT_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            {cfg.kind === 'list' && (
              <div className="pf-idlist">
                <div className="pf-sub">Opciones ({(cfg.options ?? []).length}/20)</div>
                {(cfg.options ?? []).map((o, i) => (
                  <div key={i} className="pf-idline">
                    <input aria-label={`Opción ${i + 1}`} disabled={ro} maxLength={60} value={o} onChange={(e) => set({ options: cfg.options.map((x, k) => (k === i ? e.target.value : x)) })} />
                    <button type="button" className="btn small" disabled={ro || cfg.options.length <= 2} onClick={() => set({ options: cfg.options.filter((_, k) => k !== i) })} aria-label="Quitar opción">✕</button>
                  </div>
                ))}
                <button type="button" className="btn small" disabled={ro || (cfg.options ?? []).length >= 20} onClick={() => set({ options: [...(cfg.options ?? []), `Opción ${(cfg.options ?? []).length + 1}`] })}>+ Agregar opción</button>
              </div>
            )}
          </>
        )}

        {node.type === 'wait' && <WaitFields cfg={cfg} disabled={ro} set={set} flow={flow} />}

        {node.type === 'join' && (
          <label>
            Continuar cuando lleguen
            <select disabled={ro} value={cfg.mode === 'any' ? 'any' : 'all'} onChange={(e) => set({ mode: e.target.value === 'any' ? 'any' : undefined })}>
              <option value="all">Todas las ramas</option>
              <option value="any">Cualquiera (la primera; las demás se descartan)</option>
            </select>
          </label>
        )}

        {node.type === 'auto_action' && <AutoActionFields cfg={cfg} disabled={ro} set={set} inputNodes={inputNodes} />}

        {node.type === 'show_camera' && (
          <>
            <label>
              Cámara
              <CameraSelect value={cfg.cameraId} disabled={ro} cameras={lk.cameras} onChange={(v) => set({ cameraId: v })} />
            </label>
            <label>
              Modo
              <select disabled={ro} value={cfg.mode === 'playback' ? 'playback' : 'live'} onChange={(e) => set(e.target.value === 'playback' ? { mode: 'playback', offsetSeconds: -30 } : { mode: undefined, offsetSeconds: undefined })}>
                <option value="live">En vivo</option>
                <option value="playback">Reproducción (desde antes del evento)</option>
              </select>
            </label>
            {cfg.mode === 'playback' && (
              <>
                <DurationField label="Comenzar antes del evento (hasta 1 hora)" value={Math.abs(Number(cfg.offsetSeconds) || 0)} max={3600} disabled={ro} onChange={(v) => set({ offsetSeconds: v ? -v : 0 })} />
                <div className="msg warn" role="note">Requiere grabación; si no hay, se mostrará en vivo.</div>
              </>
            )}
          </>
        )}

        {node.type === 'subprotocol' && (
          <label>
            Protocolo a ejecutar
            <select disabled={ro} value={cfg.protocolId ?? ''} onChange={(e) => set({ protocolId: e.target.value === '' ? null : Number(e.target.value) })}>
              <option value="">(elegir protocolo)</option>
              {cfg.protocolId != null && !lk.protocols.some((p) => p.id === Number(cfg.protocolId)) && <option value={cfg.protocolId}>Protocolo {cfg.protocolId}</option>}
              {lk.protocols.filter((p) => p.id !== ownId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}

        {node.type === 'condition' && <ConditionFields cfg={cfg} disabled={ro} set={set} edgeCount={edgeCount} inputNodes={inputNodes} />}

        {node.type === 'end' && (
          <>
            <label>
              Resultado (opcional, máx. 80)
              <VarField maxLength={80} disabled={ro} value={cfg.outcome ?? ''} inputNodes={inputNodes} onChange={(outcome) => set({ outcome }, `c:${node.key}:o`)} placeholder="Ej.: Falsa alarma" />
            </label>
            <label className="check">
              <input type="checkbox" disabled={ro} checked={!!cfg.closeAlarm} onChange={(e) => set({ closeAlarm: e.target.checked })} />
              Cerrar la alarma al llegar aquí
            </label>
          </>
        )}

        {(node.type === 'action' || node.type === 'question' || node.type === 'input') && <OperableFields node={node} cfg={cfg} disabled={ro} set={set} inputNodes={inputNodes} />}

        <div className="pf-conn muted small">
          {node.type !== 'start' && node.type !== 'note' && <>Entradas: {inCount}. </>}
          {node.type !== 'end' && node.type !== 'note' && !closer && <>Salidas: {outCount}. Cada salida admite varias conexiones (ramas paralelas).</>}
        </div>
        {node.type !== 'start' && node.type !== 'note' && node.type !== 'end' && flow.edges.some((e) => e.from === node.key) && (
          <ul className="pf-conn-list">
            {flow.edges.filter((e) => e.from === node.key).map((e) => {
              const t = flow.nodes.find((n) => n.key === e.to);
              return (
                <li key={`${e.branch}|${e.to}`}>
                  <span className="muted">{portLabel(node, e.branch ?? null) || 'Salida'}</span> → {t?.text || TYPES[t?.type]?.label || e.to}
                </li>
              );
            })}
          </ul>
        )}
        <div className="row-actions">
          {node.type !== 'start' && <button type="button" className="btn small" disabled={ro} onClick={onDuplicate}>Duplicar</button>}
          {node.type !== 'start' && <button type="button" className="btn small" disabled={ro} onClick={onDelete}>Eliminar bloque</button>}
        </div>
      </div>
    </div>
  );
}