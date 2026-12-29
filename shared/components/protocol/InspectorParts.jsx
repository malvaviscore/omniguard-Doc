import { useEffect, useRef, useState } from 'react';
import {
  PRIORITY_NAMES, DAY_NAMES, INPUT_OPS, NUMERIC_OPS, WAIT_MODES, WAIT_SOURCES, EVENT_TYPE_NAMES, MAX_LINKS, MAX_SECONDS, LIVE_WAIT_MODES,
} from './model.js';
import { useLookups } from './lookups.jsx';

export const numOrEmpty = (v) => (v === '' ? '' : Number(v));

// ---------------------------------------------------------------------------------------------------------------------
// Campo de texto con «Insertar variable»
// ---------------------------------------------------------------------------------------------------------------------

/** Texto (una línea o varias) con un botón que inserta variables ({alarma}, {input:KEY}…) en la posición del cursor. */
export function VarField({ value, onChange, multiline = false, inputNodes = [], maxLength, rows = 3, placeholder, disabled, ariaLabel }) {
  const lk = useLookups();
  const ref = useRef(null);
  const box = useRef(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (!box.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const items = [
    ...(lk.variables ?? []).map((v) => ({ token: v.token ?? `{${v.name}}`, desc: v.description })),
    ...inputNodes.map((n) => ({ token: `{input:${n.key}}`, desc: `Dato ingresado en «${n.text || n.key}»` })),
  ];
  const v = value ?? '';
  const insert = (tok) => {
    const el = ref.current;
    const s = el?.selectionStart ?? v.length;
    const e = el?.selectionEnd ?? s;
    const next = v.slice(0, s) + tok + v.slice(e);
    setOpen(false);
    if (maxLength && next.length > maxLength) return;
    onChange(next);
    requestAnimationFrame(() => {
      el?.focus();
      const p = s + tok.length;
      el?.setSelectionRange?.(p, p);
    });
  };
  const common = { ref, disabled, maxLength, value: v, placeholder, 'aria-label': ariaLabel, onChange: (e) => onChange(e.target.value) };
  return (
    <div className="pf-varfield" ref={box}>
      {multiline ? <textarea rows={rows} {...common} /> : <input {...common} />}
      <div className="pf-var">
        <button type="button" className="btn small" disabled={disabled} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          Insertar variable
        </button>
        {open && (
          <div className="pf-var-menu" role="menu" aria-label="Variables disponibles">
            {items.map((it) => (
              <button key={it.token} type="button" role="menuitem" className="pf-var-item" onClick={() => insert(it.token)} title={it.desc}>
                <code>{it.token}</code>
                <span className="muted small">{it.desc}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Duración con unidades
// ---------------------------------------------------------------------------------------------------------------------

/** Número + unidad (segundos, minutos u horas); el valor siempre es en segundos (null = vacío). */
export function DurationField({ label, hint, value, onChange, disabled, max = MAX_SECONDS }) {
  const pick = (v) => (v && v % 3600 === 0 ? 3600 : v && v % 60 === 0 ? 60 : 1);
  const [unit, setUnit] = useState(() => pick(Number(value)));
  const empty = value === '' || value === null || value === undefined;
  const shown = empty ? '' : Number(value) / unit;
  return (
    <div className="pf-dur">
      <span className="pf-dur-label">{label}</span>
      <div className="pf-idline">
        <input
          type="number"
          min={0}
          step="any"
          disabled={disabled}
          aria-label={label}
          value={shown}
          onChange={(e) => (e.target.value === '' ? onChange(null) : onChange(Math.min(max, Math.round(Number(e.target.value) * unit))))}
        />
        <select disabled={disabled} value={unit} onChange={(e) => setUnit(Number(e.target.value))} aria-label={`Unidad de ${label}`}>
          <option value={1}>segundos</option>
          <option value={60}>minutos</option>
          <option value={3600}>horas</option>
        </select>
      </div>
      {hint && <span className="muted small">{hint}</span>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Listas editables
// ---------------------------------------------------------------------------------------------------------------------

/** Texto con lista separada por comas (se aplica al salir del campo). */
export function ListInput({ value, onChange, parse = (s) => s, placeholder, disabled, ariaLabel }) {
  const [text, setText] = useState((value ?? []).join(', '));
  useEffect(() => setText((value ?? []).join(', ')), [JSON.stringify(value ?? [])]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = () => onChange(text.split(',').map((x) => x.trim()).filter(Boolean).map(parse));
  return (
    <input
      disabled={disabled}
      aria-label={ariaLabel}
      value={text}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}

function CheckList({ items, value, onChange, disabled, empty, label }) {
  return (
    <div className="pf-devpick" role="group" aria-label={label}>
      {items.length === 0 && <span className="muted small">{empty}</span>}
      {items.map((it) => (
        <label key={it.id} className="check">
          <input
            type="checkbox"
            disabled={disabled}
            checked={value.includes(it.id)}
            onChange={(e) => onChange(e.target.checked ? [...value, it.id] : value.filter((x) => x !== it.id))}
          />
          {it.name}
        </label>
      ))}
    </div>
  );
}

export const DeviceChecks = ({ value = [], onChange, disabled, label = 'Dispositivos' }) => {
  const lk = useLookups();
  return <CheckList label={label} items={lk.devices.map((d) => ({ id: d.id, name: d.name }))} value={value} onChange={onChange} disabled={disabled} empty="No hay dispositivos disponibles." />;
};

// ---------------------------------------------------------------------------------------------------------------------
// Enlaces
// ---------------------------------------------------------------------------------------------------------------------

export function LinksEditor({ links = [], onChange, disabled, inputNodes }) {
  const setLink = (i, patch) => onChange(links.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  return (
    <div className="pf-idlist">
      <div className="pf-sub">Enlaces para el operador ({links.length}/{MAX_LINKS})</div>
      {links.map((l, i) => (
        <div key={i} className="pf-idrow">
          <VarField disabled={disabled} maxLength={60} value={l.label} inputNodes={inputNodes} onChange={(v) => setLink(i, { label: v })} placeholder="Texto del enlace" ariaLabel={`Texto del enlace ${i + 1}`} />
          <div className="pf-idline">
            <input type="url" disabled={disabled} maxLength={500} value={l.url} onChange={(e) => setLink(i, { url: e.target.value })} placeholder="https://…" aria-label={`Dirección del enlace ${i + 1}`} />
            <button type="button" className="btn small" disabled={disabled} onClick={() => onChange(links.filter((_, k) => k !== i))} aria-label="Quitar enlace" title="Quitar">✕</button>
          </div>
        </div>
      ))}
      <button type="button" className="btn small" disabled={disabled || links.length >= MAX_LINKS} onClick={() => onChange([...links, { label: '', url: 'https://' }])}>+ Agregar enlace</button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Condición (reglas de «condition» y validación automática de respuestas)
// ---------------------------------------------------------------------------------------------------------------------

export function DaysEditor({ days, disabled, onChange }) {
  return (
    <div className="pf-days" role="group" aria-label="Días de la semana">
      {DAY_NAMES.map((d, i) => (
        <button key={d} type="button" className={`pf-day ${days.includes(i) ? 'on' : ''}`} disabled={disabled} aria-pressed={days.includes(i)} onClick={() => onChange(days.includes(i) ? days.filter((x) => x !== i) : [...days, i].sort((a, b) => a - b))}>
          {d}
        </button>
      ))}
    </div>
  );
}

export const defaultCondBody = (by, inputNodes = []) =>
  by === 'priority' ? { min: 1, max: 5 }
  : by === 'schedule' ? { days: [1, 2, 3, 4, 5], from: '08:00', to: '18:00' }
  : by === 'input' ? { key: inputNodes[0]?.key ?? '', op: 'eq', value: '' }
  : { deviceIds: [] };

/** Formulario del cuerpo de una condición según `by`. `r` = regla/validación; `patch(parcial)` la modifica. */
export function CondBody({ by, r, patch, disabled, inputNodes }) {
  if (by === 'priority')
    return (
      <div className="pf-idline">
        <span className="muted small">Entre</span>
        <select disabled={disabled} value={r.min ?? 1} onChange={(e) => patch({ min: Number(e.target.value) })} aria-label="Prioridad mínima">
          {[1, 2, 3, 4, 5].map((p) => <option key={p} value={p}>{p} · {PRIORITY_NAMES[p]}</option>)}
        </select>
        <span className="muted small">y</span>
        <select disabled={disabled} value={r.max ?? 5} onChange={(e) => patch({ max: Number(e.target.value) })} aria-label="Prioridad máxima">
          {[1, 2, 3, 4, 5].map((p) => <option key={p} value={p}>{p} · {PRIORITY_NAMES[p]}</option>)}
        </select>
      </div>
    );
  if (by === 'schedule')
    return (
      <div className="pf-sched">
        <DaysEditor days={r.days ?? []} disabled={disabled} onChange={(days) => patch({ days })} />
        <div className="pf-idline">
          <span className="muted small">De</span>
          <input type="time" disabled={disabled} value={r.from ?? ''} onChange={(e) => patch({ from: e.target.value })} aria-label="Hora de inicio" />
          <span className="muted small">a</span>
          <input type="time" disabled={disabled} value={r.to ?? ''} onChange={(e) => patch({ to: e.target.value })} aria-label="Hora de término" />
        </div>
      </div>
    );
  if (by === 'input')
    return (
      <div className="pf-sched">
        <select disabled={disabled} value={r.key ?? ''} onChange={(e) => patch({ key: e.target.value })} aria-label="Entrada de datos a evaluar">
          <option value="">(elegir entrada de datos)</option>
          {r.key && !inputNodes.some((n) => n.key === r.key) && <option value={r.key}>{r.key} (no existe)</option>}
          {inputNodes.map((n) => <option key={n.key} value={n.key}>{n.text || n.key}</option>)}
        </select>
        {inputNodes.length === 0 && <span className="muted small">Agregue primero un bloque «Entrada de datos» al diagrama.</span>}
        <div className="pf-idline">
          <select disabled={disabled} value={r.op ?? 'eq'} onChange={(e) => patch({ op: e.target.value })} aria-label="Comparación">
            {Object.entries(INPUT_OPS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <input
            disabled={disabled}
            maxLength={200}
            type={NUMERIC_OPS.includes(r.op) ? 'number' : 'text'}
            value={r.value ?? ''}
            onChange={(e) => patch({ value: e.target.value })}
            placeholder={NUMERIC_OPS.includes(r.op) ? 'Número' : 'Valor'}
            aria-label="Valor a comparar"
          />
        </div>
      </div>
    );
  return <DeviceChecks value={r.deviceIds ?? []} disabled={disabled} onChange={(deviceIds) => patch({ deviceIds })} label="Dispositivos de la regla" />;
}

// ---------------------------------------------------------------------------------------------------------------------
// Escalamiento y opciones de pasos operables
// ---------------------------------------------------------------------------------------------------------------------

export function Escalate({ cfg, disabled, set }) {
  const e = cfg.escalate;
  return (
    <fieldset className="pf-fs">
      <legend>Escalamiento</legend>
      <label className="check">
        <input type="checkbox" disabled={disabled} checked={!!e} onChange={(ev) => set({ escalate: ev.target.checked ? { minutes: 5, do: 'notify' } : undefined })} />
        Si nadie responde a tiempo
      </label>
      {e && (
        <>
          <label>
            Tras (minutos)
            <input type="number" min={1} max={1440} disabled={disabled} value={e.minutes ?? ''} onChange={(ev) => set({ escalate: { ...e, minutes: numOrEmpty(ev.target.value) } })} />
          </label>
          <label>
            Entonces
            <select disabled={disabled} value={e.do} onChange={(ev) => set({ escalate: { ...e, do: ev.target.value, ...(ev.target.value === 'priority' ? { priority: e.priority ?? 5 } : {}) } })}>
              <option value="notify">Avisar a los operadores</option>
              <option value="priority">Subir la prioridad de la alarma</option>
            </select>
          </label>
          {e.do === 'priority' && (
            <label>
              Nueva prioridad
              <select disabled={disabled} value={e.priority ?? 5} onChange={(ev) => set({ escalate: { ...e, priority: Number(ev.target.value) } })}>
                {[5, 4, 3, 2, 1].map((p) => <option key={p} value={p}>{p} · {PRIORITY_NAMES[p]}</option>)}
              </select>
            </label>
          )}
        </>
      )}
    </fieldset>
  );
}

/** Opciones de action / question / input: comentario obligatorio, omitible, enlaces, tiempos y escalamiento. */
export function OperableFields({ node, cfg, disabled, set, inputNodes }) {
  const locked = (node.type === 'action' || node.type === 'input') && node.required;
  const answers = cfg.answers ?? [];
  return (
    <>
      <fieldset className="pf-fs">
        <legend>Comportamiento del paso</legend>
        <label className="check">
          <input type="checkbox" disabled={disabled} checked={!!cfg.forceComment} onChange={(e) => set({ forceComment: e.target.checked || undefined })} />
          El operador debe escribir un comentario
        </label>
        <label className="check" title={locked ? 'Un paso obligatorio no puede omitirse' : undefined}>
          <input
            type="checkbox"
            disabled={disabled || locked}
            checked={!!cfg.skippable && !locked}
            onChange={(e) => set(e.target.checked ? { skippable: true, ...(node.type === 'question' ? { skipAnswer: cfg.skipAnswer ?? answers[answers.length - 1]?.id } : {}) } : { skippable: undefined, skipAnswer: undefined })}
          />
          Se puede omitir (el operador indica el motivo)
        </label>
        {cfg.skippable && !locked && node.type === 'question' && (
          <label>
            Al omitir, seguir por la respuesta
            <select disabled={disabled} value={cfg.skipAnswer ?? ''} onChange={(e) => set({ skipAnswer: e.target.value })}>
              <option value="">(elegir respuesta)</option>
              {answers.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </label>
        )}
        <DurationField label="Tiempo mínimo antes de poder avanzar" value={cfg.minSeconds ?? null} disabled={disabled} onChange={(v) => set({ minSeconds: v || undefined })} />
        <DurationField label="Tiempo máximo (luego se marca «Vencido»)" value={cfg.maxSeconds ?? null} disabled={disabled} onChange={(v) => set({ maxSeconds: v || undefined })} />
      </fieldset>
      <LinksEditor links={cfg.links ?? []} disabled={disabled} inputNodes={inputNodes} onChange={(links) => set({ links: links.length ? links : undefined })} />
      <Escalate cfg={cfg} disabled={disabled} set={set} />
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Espera
// ---------------------------------------------------------------------------------------------------------------------

const WAIT_KEYS = ['seconds', 'time', 'source', 'deviceIds', 'eventTypes', 'alarmIds', 'inputs', 'state', 'op', 'priority', 'key', 'answers', 'timeoutSeconds'];

export function WaitFields({ cfg, disabled, set, flow }) {
  const lk = useLookups();
  const mode = cfg.mode ?? 'duration';
  const questions = flow.nodes.filter((n) => n.type === 'question');
  const clear = Object.fromEntries(WAIT_KEYS.map((k) => [k, undefined]));
  const switchMode = (m) => {
    const base =
      m === 'duration' ? { seconds: 60 }
      : m === 'until_time' ? { time: '18:00' }
      : m === 'event' ? { source: 'access', deviceIds: [], eventTypes: ['granted'] }
      : m === 'state' ? { state: 'acknowledged' }
      : m === 'priority' ? { op: 'gte', priority: 4 }
      : { key: questions[0]?.key ?? '', answers: [] };
    set({ ...clear, mode: m, ...base });
  };
  const types = lk.eventTypes?.[cfg.source] ?? [];
  const target = questions.find((q) => q.key === cfg.key);
  const live = LIVE_WAIT_MODES.includes(mode);
  return (
    <>
      <label>
        Esperar hasta
        <select disabled={disabled} value={mode} onChange={(e) => switchMode(e.target.value)}>
          {Object.entries(WAIT_MODES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>

      {mode === 'duration' && (
        <DurationField label="Duración (1 segundo a 24 horas)" value={cfg.seconds ?? null} max={86400} disabled={disabled} onChange={(v) => set({ seconds: v ?? '' })} />
      )}
      {mode === 'until_time' && (
        <label>
          Hora del día
          <input type="time" disabled={disabled} value={cfg.time ?? ''} onChange={(e) => set({ time: e.target.value })} />
          <span className="muted small">Si la hora ya pasó hoy, se espera hasta mañana.</span>
        </label>
      )}
      {mode === 'event' && (
        <>
          <label>
            Origen del evento
            <select disabled={disabled} value={cfg.source ?? 'access'} onChange={(e) => set({ source: e.target.value, eventTypes: [], alarmIds: undefined, inputs: undefined })}>
              {Object.entries(WAIT_SOURCES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <div className="pf-sub">Dispositivos (vacío = cualquiera)</div>
          <DeviceChecks value={cfg.deviceIds ?? []} disabled={disabled} onChange={(deviceIds) => set({ deviceIds })} />
          {cfg.source === 'alarm' && (
            <>
              <div className="pf-sub">Alarmas (vacío = cualquiera)</div>
              <div className="pf-devpick" role="group" aria-label="Alarmas">
                {lk.alarms.length === 0 && <span className="muted small">No hay alarmas disponibles.</span>}
                {lk.alarms.map((a) => (
                  <label key={a.id} className="check">
                    <input type="checkbox" disabled={disabled} checked={(cfg.alarmIds ?? []).includes(a.id)} onChange={(e) => set({ alarmIds: e.target.checked ? [...(cfg.alarmIds ?? []), a.id] : (cfg.alarmIds ?? []).filter((x) => x !== a.id) })} />
                    {a.name}
                  </label>
                ))}
              </div>
            </>
          )}
          {types.length > 0 ? (
            <>
              <div className="pf-sub">Tipos de evento (vacío = cualquiera)</div>
              <div className="pf-devpick" role="group" aria-label="Tipos de evento">
                {types.map((t) => (
                  <label key={t} className="check">
                    <input type="checkbox" disabled={disabled} checked={(cfg.eventTypes ?? []).includes(t)} onChange={(e) => set({ eventTypes: e.target.checked ? [...(cfg.eventTypes ?? []), t] : (cfg.eventTypes ?? []).filter((x) => x !== t) })} />
                    {EVENT_TYPE_NAMES[t] ?? t}
                  </label>
                ))}
              </div>
            </>
          ) : (
            <label>
              Estados (separados por coma; vacío = cualquiera)
              <ListInput disabled={disabled} value={cfg.eventTypes ?? []} onChange={(eventTypes) => set({ eventTypes })} placeholder="active, inactive, open, closed" ariaLabel="Estados de la entrada" />
            </label>
          )}
          {cfg.source === 'mqtt' && (
            <label>
              Números de entrada (separados por coma; vacío = cualquiera)
              <ListInput disabled={disabled} value={cfg.inputs ?? []} parse={Number} onChange={(inputs) => set({ inputs })} placeholder="1, 2" ariaLabel="Números de entrada" />
            </label>
          )}
        </>
      )}
      {mode === 'state' && (
        <label>
          La alarma debe estar
          <select disabled={disabled} value={cfg.state ?? 'acknowledged'} onChange={(e) => set({ state: e.target.value })}>
            <option value="acknowledged">Reconocida</option>
            <option value="closed">Cerrada</option>
          </select>
        </label>
      )}
      {mode === 'priority' && (
        <div className="pf-idline">
          <select disabled={disabled} value={cfg.op ?? 'gte'} onChange={(e) => set({ op: e.target.value })} aria-label="Comparación">
            <option value="gte">Mayor o igual a</option>
            <option value="lte">Menor o igual a</option>
            <option value="eq">Igual a</option>
          </select>
          <select disabled={disabled} value={cfg.priority ?? 4} onChange={(e) => set({ priority: Number(e.target.value) })} aria-label="Prioridad">
            {[5, 4, 3, 2, 1].map((p) => <option key={p} value={p}>{p} · {PRIORITY_NAMES[p]}</option>)}
          </select>
        </div>
      )}
      {mode === 'procedure' && (
        <>
          <label>
            Pregunta de otra rama
            <select disabled={disabled} value={cfg.key ?? ''} onChange={(e) => set({ key: e.target.value, answers: [] })}>
              <option value="">(elegir pregunta)</option>
              {cfg.key && !target && <option value={cfg.key}>{cfg.key} (no existe)</option>}
              {questions.map((q) => <option key={q.key} value={q.key}>{q.text || q.key}</option>)}
            </select>
          </label>
          {target && (
            <>
              <div className="pf-sub">Continúa cuando responda…</div>
              <div className="pf-devpick" role="group" aria-label="Respuestas esperadas">
                {(target.config?.answers ?? []).map((a) => (
                  <label key={a.id} className="check">
                    <input type="checkbox" disabled={disabled} checked={(cfg.answers ?? []).includes(a.id)} onChange={(e) => set({ answers: e.target.checked ? [...(cfg.answers ?? []), a.id] : (cfg.answers ?? []).filter((x) => x !== a.id) })} />
                    {a.label}
                  </label>
                ))}
              </div>
            </>
          )}
        </>
      )}
      {live && (
        <fieldset className="pf-fs">
          <legend>Tiempo máximo de espera</legend>
          <label className="check">
            <input type="checkbox" disabled={disabled} checked={Number(cfg.timeoutSeconds) > 0} onChange={(e) => set({ timeoutSeconds: e.target.checked ? 300 : undefined })} />
            Salir por «Tiempo agotado» si no ocurre a tiempo
          </label>
          {Number(cfg.timeoutSeconds) > 0 && (
            <DurationField label="Esperar como máximo" value={cfg.timeoutSeconds} disabled={disabled} onChange={(v) => set({ timeoutSeconds: v || undefined })} />
          )}
        </fieldset>
      )}
      <label className="check">
        <input type="checkbox" disabled={disabled} checked={!!cfg.skippable} onChange={(e) => set({ skippable: e.target.checked })} />
        El operador puede omitir la espera
      </label>
    </>
  );
}
