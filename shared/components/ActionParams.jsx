import { useEffect, useState } from 'react';
import { api } from '@app/api.js';

// Render genérico de parámetros (ParamDef del catálogo del servidor) compartido por Automatizaciones y el inspector de
// procedimientos. ParamDef = { key, label, kind, options?, min?, max?, required? }.

export const DAY_LABELS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const ENTITY_KINDS = new Set(['alarm', 'device', 'door', 'camera', 'protocol', 'category', 'user']);
const LIST_KINDS = new Set(['users', 'roles', 'days', 'intercoms']);

const arr = (v) => (Array.isArray(v) ? v : []);

/** Carga (una vez) las listas que necesitan los selectores de entidades. Cada una es opcional: sin permiso queda vacía. */
export function useEntityLists(enabled = true) {
  const [lists, setLists] = useState({ alarms: [], devices: [], cameras: [], protocols: [], categories: [], states: [], users: [], roles: [], sounds: [], rolesFailed: false });
  useEffect(() => {
    if (!enabled) return undefined;
    let off = false;
    const get = (u) => api.get(u, { silent: true }).then(arr).catch(() => null);
    Promise.all([
      get('/api/alarms'), get('/api/devices'), get('/api/video/cameras'), get('/api/protocols'),
      get('/api/alarm-categories'), get('/api/incident-states'), get('/api/alarm-events/assignees'), get('/api/roles'),
      get('/api/telephony/sounds'),
    ]).then(([alarms, devices, cameras, protocols, categories, states, users, roles, sounds]) => {
      if (off) return;
      setLists({
        alarms: alarms ?? [], devices: devices ?? [], cameras: cameras ?? [], protocols: protocols ?? [],
        categories: [...(categories ?? [])].sort((a, b) => String(a.path).localeCompare(String(b.path), 'es')),
        states: states ?? [], users: users ?? [], roles: roles ?? [], sounds: sounds ?? [], rolesFailed: roles === null,
      });
    });
    return () => {
      off = true;
    };
  }, [enabled]);
  return lists;
}

/** Valores iniciales de una lista de ParamDef. */
export function defaultsFor(params = []) {
  const out = {};
  for (const p of params) {
    if (p.kind === 'number') out[p.key] = p.min ?? '';
    else if (p.kind === 'select') out[p.key] = p.options?.[0]?.value ?? '';
    else if (p.kind === 'bool') out[p.key] = false;
    else if (p.kind === 'time') out[p.key] = '08:00';
    else if (p.kind === 'days') out[p.key] = [1, 2, 3, 4, 5];
    else if (LIST_KINDS.has(p.kind)) out[p.key] = [];
    else out[p.key] = '';
  }
  return out;
}

/** Convierte valores de formulario a lo que espera el servidor (números y null para vacíos). */
export function cleanParams(params = [], values = {}) {
  const out = {};
  for (const p of params) {
    const v = values[p.key];
    if (p.kind === 'number' || ENTITY_KINDS.has(p.kind)) out[p.key] = v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v);
    else if (p.kind === 'users' || p.kind === 'roles' || p.kind === 'intercoms') out[p.key] = arr(v).map(Number);
    else if (p.kind === 'days') out[p.key] = arr(v).map(Number).sort();
    else if (p.kind === 'bool') out[p.key] = !!v;
    else out[p.key] = v == null ? '' : v;
  }
  return out;
}

/** Primer parámetro obligatorio sin valor (o undefined si está todo completo). */
export function missingParam(params = [], values = {}) {
  return params.find((p) => {
    if (!p.required) return false;
    const v = values[p.key];
    if (p.kind === 'bool') return false;
    if (LIST_KINDS.has(p.kind)) return arr(v).length === 0;
    return v === '' || v == null;
  });
}

/** Normaliza lo recibido del servidor al estado del formulario (null -> ''). */
export function toFormValues(params = [], values = {}) {
  const out = { ...values };
  for (const p of params) {
    const v = values[p.key];
    if (LIST_KINDS.has(p.kind)) out[p.key] = arr(v);
    else if (v == null) out[p.key] = p.kind === 'bool' ? false : '';
  }
  return out;
}

const toggle = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

function Select({ value, onChange, disabled, placeholder, items }) {
  return (
    <select disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? '' : e.target.value)}>
      <option value="">{placeholder}</option>
      {value !== '' && value != null && !items.some((i) => String(i.value) === String(value)) && <option value={value}>{`#${value} (no disponible)`}</option>}
      {items.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
    </select>
  );
}

function Checks({ items, value, onChange, disabled, empty }) {
  if (!items.length) return <div className="muted small">{empty}</div>;
  return (
    <div className="cam-pick-list">
      {items.map((i) => (
        <label key={i.value} className="check">
          <input type="checkbox" disabled={disabled} checked={value.includes(i.value)} onChange={() => onChange(toggle(value, i.value))} />
          {i.label}
        </label>
      ))}
    </div>
  );
}

/** Un parámetro según su kind. */
export function ParamField({ def, value, onChange, disabled, lists }) {
  const L = lists ?? {};
  const ph = def.required ? '(elegir)' : '(ninguno)';
  const numOrEmpty = (v) => (v === '' ? '' : Number(v));
  let control = null;
  switch (def.kind) {
    case 'alarm':
      control = <Select value={value} disabled={disabled} placeholder={def.required ? '(elegir alarma)' : '(cualquier alarma)'} onChange={(v) => onChange(numOrEmpty(v))} items={arr(L.alarms).map((a) => ({ value: a.id, label: a.name }))} />;
      break;
    case 'device':
      control = <Select value={value} disabled={disabled} placeholder={def.required ? '(elegir dispositivo)' : '(cualquier dispositivo)'} onChange={(v) => onChange(numOrEmpty(v))} items={arr(L.devices).map((d) => ({ value: d.id, label: d.name }))} />;
      break;
    case 'door':
      control = <Select value={value} disabled={disabled} placeholder={def.required ? '(elegir puerta)' : '(cualquier puerta)'} onChange={(v) => onChange(numOrEmpty(v))} items={arr(L.devices).filter((d) => d.category === 'access').map((d) => ({ value: d.id, label: d.name }))} />;
      break;
    case 'camera':
      control = <Select value={value} disabled={disabled} placeholder="(elegir cámara)" onChange={(v) => onChange(numOrEmpty(v))} items={arr(L.cameras).map((c) => ({ value: c.id, label: c.name }))} />;
      break;
    case 'protocol':
      control = <Select value={value} disabled={disabled} placeholder="(elegir protocolo)" onChange={(v) => onChange(numOrEmpty(v))} items={arr(L.protocols).map((p) => ({ value: p.id, label: p.name }))} />;
      break;
    case 'category':
      control = <Select value={value} disabled={disabled} placeholder={ph} onChange={(v) => onChange(numOrEmpty(v))} items={arr(L.categories).map((c) => ({ value: c.id, label: c.path ?? c.name }))} />;
      break;
    case 'status':
      control = <Select value={value} disabled={disabled} placeholder={def.required ? '(elegir estado)' : '(cualquier estado)'} onChange={onChange} items={arr(L.states).map((s) => ({ value: s.key, label: s.name }))} />;
      break;
    case 'user':
      control = <Select value={value} disabled={disabled} placeholder="(elegir usuario)" onChange={(v) => onChange(numOrEmpty(v))} items={arr(L.users).map((u) => ({ value: u.id, label: u.username ?? u.name }))} />;
      break;
    case 'users':
      control = <Checks disabled={disabled} value={arr(value)} onChange={onChange} empty="No hay usuarios disponibles." items={arr(L.users).map((u) => ({ value: u.id, label: u.username ?? u.name }))} />;
      break;
    case 'roles':
      control = <Checks disabled={disabled} value={arr(value)} onChange={onChange} empty={L.rolesFailed ? 'No se pudo cargar la lista de roles (hace falta permiso de escritura en Usuarios).' : 'No hay roles.'} items={arr(L.roles).map((r) => ({ value: r.id, label: r.name }))} />;
      break;
    case 'intercoms':
      control = <Checks disabled={disabled} value={arr(value)} onChange={onChange} empty="No hay intercomunicadores con megafonía habilitada." items={arr(L.devices).filter((d) => d.category === 'intercom' && d.config?.paging).map((d) => ({ value: d.id, label: d.name }))} />;
      break;
    case 'sound':
      control = (
        <select
          disabled={disabled}
          value={value ?? ''}
          onChange={(e) => onChange(arr(L.sounds).find((s) => String(s.id) === e.target.value)?.id ?? '')}
        >
          <option value="">(elegir audio)</option>
          {arr(L.sounds).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      );
      break;
    case 'days':
      control = (
        <div className="inline-fields">
          {DAY_LABELS.map((d, i) => (
            <label key={d} className="check">
              <input type="checkbox" disabled={disabled} checked={arr(value).includes(i)} onChange={() => onChange(toggle(arr(value), i))} />
              {d}
            </label>
          ))}
        </div>
      );
      break;
    case 'select':
      control = (
        <select disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
          {!def.required && <option value="">(cualquiera)</option>}
          {arr(def.options).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
      break;
    case 'number':
      control = <input type="number" disabled={disabled} min={def.min} max={def.max} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} />;
      break;
    case 'time':
      control = <input type="time" disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
      break;
    case 'bool':
      return (
        <label className="check ap-field">
          <input type="checkbox" disabled={disabled} checked={!!value} onChange={(e) => onChange(e.target.checked)} />
          {def.label}
        </label>
      );
    default:
      control = <input disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
  }
  const multi = def.kind === 'users' || def.kind === 'roles' || def.kind === 'days' || def.kind === 'intercoms';
  return multi ? (
    <div className="ap-field ap-multi">
      <div className="cam-pick-title">{def.label}{def.required ? ' *' : ''}</div>
      {control}
    </div>
  ) : (
    <label className="ap-field">{def.label}{def.required ? ' *' : ''}{control}</label>
  );
}

/** Lista de parámetros. value = objeto con los valores; onChange(patch). */
export default function ActionParams({ params = [], value, onChange, disabled, lists }) {
  return (
    <div className="ap-params">
      {params.map((p) => (
        <ParamField key={p.key} def={p} value={value?.[p.key]} disabled={disabled} lists={lists} onChange={(v) => onChange({ [p.key]: v })} />
      ))}
    </div>
  );
}
