import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useConfigSync } from '../components/useConfigSync.jsx';
import { Modal } from '../components/credentials/common.jsx';
import { IconLock } from '../icons.jsx';

// Estados de incidente (predefinidos y personalizados) y categorías jerárquicas de alarmas.

const NEW_STATE = { key: '', name: '', color: '#607d8b', allowedRoles: null, acceptedFrom: [], builtin: false };

function StateDialog({ cur, states, roles, rolesNote, onClose, onSaved }) {
  const isNew = !cur;
  const [d, setD] = useState(() => (cur ? { ...cur, acceptedFrom: [...cur.acceptedFrom] } : { ...NEW_STATE }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const builtin = !!d.builtin;
  const tog = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const sources = states.filter((s) => s.key !== 'closed' && s.key !== d.key);

  async function save() {
    setBusy(true);
    setError('');
    try {
      const body = { name: d.name, color: d.color, allowedRoles: d.allowedRoles };
      if (!builtin) body.acceptedFrom = d.acceptedFrom;
      if (isNew) await api.post('/api/incident-states', { ...body, key: d.key });
      else await api.put(`/api/incident-states/${cur.key}`, body);
      onSaved();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={isNew ? 'Nuevo estado' : `Estado «${cur.name}»`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancelar</button>
          <button type="button" className="btn primary" disabled={busy || !d.name.trim() || (isNew && !d.key)} onClick={save}>Guardar</button>
        </>
      }
    >
      {builtin && <div className="msg"><IconLock width={14} height={14} /> Estado predefinido: solo se puede cambiar el nombre, el color y los roles permitidos.</div>}
      {isNew && (
        <label>
          Clave (minúsculas, números y guion bajo; no se puede cambiar después)
          <input value={d.key} maxLength={32} placeholder="por_ejemplo: escalado" onChange={(e) => setD({ ...d, key: e.target.value.toLowerCase() })} />
        </label>
      )}
      <label>Nombre<input value={d.name} maxLength={40} autoFocus onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
      <label>Color<span className="color-row"><input type="color" value={d.color} onChange={(e) => setD({ ...d, color: e.target.value })} aria-label="Color del estado" /><code>{d.color}</code></span></label>
      <div>
        <div className="cam-pick-title">Roles que pueden pasar incidentes a este estado</div>
        <label className="check">
          <input type="checkbox" checked={d.allowedRoles === null} onChange={(e) => setD({ ...d, allowedRoles: e.target.checked ? null : roles.map((r) => r.id) })} />
          Todos los roles
        </label>
        {d.allowedRoles !== null && (roles.length ? (
          <div className="cam-pick-list">
            {roles.map((r) => (
              <label key={r.id} className="check">
                <input type="checkbox" checked={d.allowedRoles.includes(r.id)} onChange={() => setD({ ...d, allowedRoles: tog(d.allowedRoles, r.id) })} />
                {r.name}
              </label>
            ))}
          </div>
        ) : <div className="muted small">{rolesNote}</div>)}
        <div className="muted small">El Administrador siempre puede.</div>
      </div>
      {!builtin && (
        <div>
          <div className="cam-pick-title">Se puede llegar desde</div>
          <div className="cam-pick-list">
            {sources.map((s) => (
              <label key={s.key} className="check">
                <input type="checkbox" checked={d.acceptedFrom.includes(s.key)} onChange={() => setD({ ...d, acceptedFrom: tog(d.acceptedFrom, s.key) })} />
                {s.name}
              </label>
            ))}
          </div>
          <div className="muted small">Si no marca ninguno, se puede llegar desde cualquier estado.</div>
        </div>
      )}
      {error && <div className="msg error" role="alert">{error}</div>}
    </Modal>
  );
}

function StatesPanel({ canWrite, roles, rolesNote, flash }) {
  const [states, setStates] = useState([]);
  const [dlg, setDlg] = useState(null); // { cur } | { cur: null }
  const load = useCallback(() => api.get('/api/incident-states').then(setStates).catch((e) => flash('error', e.message)), [flash]);
  useEffect(() => {
    load();
  }, [load]);
  useConfigSync(['alarms'], load, { entity: 'incident_state' });
  const roleName = (id) => roles.find((r) => r.id === id)?.name ?? `#${id}`;

  async function remove(s) {
    if (!window.confirm(`¿Eliminar el estado «${s.name}»?`)) return;
    try {
      await api.del(`/api/incident-states/${s.key}`);
      flash('ok', 'Estado eliminado.');
      load();
    } catch (e) {
      flash('error', e.message);
    }
  }
  return (
    <section className="states-panel">
      <div className="panel-head">
        <h3 className="props-title">Estados de incidente</h3>
        <button type="button" className="btn" disabled={!canWrite} onClick={() => setDlg({ cur: null })}>Agregar estado</button>
      </div>
      <div className="table-wrap">
        <table className="grid">
          <thead><tr><th>Estado</th><th>Clave</th><th>Roles permitidos</th><th>Se llega desde</th><th /></tr></thead>
          <tbody>
            {states.map((s) => (
              <tr key={s.key}>
                <td className="nowrap">
                  <span className="st-chip" style={{ borderColor: s.color, color: s.color, background: `${s.color}22` }}><span className="st-chip-dot" style={{ background: s.color }} />{s.name}</span>{' '}
                  {s.builtin && <span title="Estado predefinido" className="muted"><IconLock width={13} height={13} /></span>}
                </td>
                <td><code>{s.key}</code></td>
                <td>{s.allowedRoles ? s.allowedRoles.map(roleName).join(', ') || '—' : <span className="muted">Todos</span>}</td>
                <td>{s.builtin && s.key === 'new' ? <span className="muted">Estado inicial</span> : s.acceptedFrom.length ? s.acceptedFrom.map((k) => states.find((x) => x.key === k)?.name ?? k).join(', ') : <span className="muted">Cualquiera</span>}</td>
                <td>
                  <div className="row-actions">
                    <button type="button" className="btn small" disabled={!canWrite} onClick={() => setDlg({ cur: s })}>Editar</button>
                    {!s.builtin && <button type="button" className="btn small" disabled={!canWrite} onClick={() => remove(s)}>Eliminar</button>}
                  </div>
                </td>
              </tr>
            ))}
            {states.length === 0 && <tr><td colSpan="5" className="muted">Sin estados.</td></tr>}
          </tbody>
        </table>
      </div>
      {dlg && (
        <StateDialog
          cur={dlg.cur}
          states={states}
          roles={roles}
          rolesNote={rolesNote}
          onClose={() => setDlg(null)}
          onSaved={() => {
            setDlg(null);
            flash('ok', 'Estado guardado.');
            load();
          }}
        />
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Categorías
// ---------------------------------------------------------------------------------------------------------------------
function descendants(cats, id) {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of cats) if (c.parentId != null && out.has(c.parentId) && !out.has(c.id)) (out.add(c.id), (grew = true));
  }
  return out;
}

function CategoryDialog({ cur, parentId, cats, onClose, onSaved }) {
  const [name, setName] = useState(cur?.name ?? '');
  const [parent, setParent] = useState(cur ? (cur.parentId ?? '') : (parentId ?? ''));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const blocked = cur ? descendants(cats, cur.id) : new Set();
  const options = [...cats].filter((c) => !blocked.has(c.id)).sort((a, b) => a.path.localeCompare(b.path, 'es'));
  async function save() {
    setBusy(true);
    setError('');
    try {
      const body = { name: name.trim(), parentId: parent === '' ? null : Number(parent) };
      if (cur) await api.put(`/api/alarm-categories/${cur.id}`, body);
      else await api.post('/api/alarm-categories', body);
      onSaved();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={cur ? `Categoría «${cur.name}»` : 'Nueva categoría'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancelar</button>
          <button type="button" className="btn primary" disabled={busy || !name.trim()} onClick={save}>Guardar</button>
        </>
      }
    >
      <label>Nombre<input value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} /></label>
      <label>
        Categoría padre
        <select value={parent} onChange={(e) => setParent(e.target.value)}>
          <option value="">(raíz)</option>
          {options.map((c) => <option key={c.id} value={c.id}>{c.path}</option>)}
        </select>
      </label>
      {error && <div className="msg error" role="alert">{error}</div>}
    </Modal>
  );
}

function CategoriesPanel({ canWrite, flash }) {
  const [cats, setCats] = useState([]);
  const [dlg, setDlg] = useState(null); // { cur?, parentId? }
  const load = useCallback(() => api.get('/api/alarm-categories').then(setCats).catch((e) => flash('error', e.message)), [flash]);
  useEffect(() => {
    load();
  }, [load]);
  useConfigSync(['alarms'], load, { entity: 'alarm_category' });

  const children = useMemo(() => {
    const m = new Map();
    for (const c of cats) {
      const k = c.parentId ?? null;
      (m.get(k) ?? m.set(k, []).get(k)).push(c);
    }
    for (const l of m.values()) l.sort((a, b) => a.ord - b.ord || a.name.localeCompare(b.name, 'es') || a.id - b.id);
    return m;
  }, [cats]);

  async function move(c, dir) {
    const sib = children.get(c.parentId ?? null) ?? [];
    const i = sib.findIndex((x) => x.id === c.id);
    const j = i + dir;
    if (j < 0 || j >= sib.length) return;
    const order = [...sib];
    [order[i], order[j]] = [order[j], order[i]];
    try {
      for (const [idx, x] of order.entries()) if (x.ord !== idx) await api.put(`/api/alarm-categories/${x.id}`, { ord: idx });
      load();
    } catch (e) {
      flash('error', e.message);
    }
  }
  async function remove(c) {
    const extra = c.alarms ? ` Las ${c.alarms} alarma(s) de esta categoría quedarán sin categoría.` : '';
    if (!window.confirm(`¿Eliminar la categoría «${c.name}»? Sus subcategorías suben un nivel.${extra}`)) return;
    try {
      await api.del(`/api/alarm-categories/${c.id}`);
      flash('ok', 'Categoría eliminada.');
      load();
    } catch (e) {
      flash('error', e.message);
    }
  }

  const node = (c, depth, idx, count) => (
    <li key={c.id}>
      <div className="cat-row" style={{ paddingLeft: depth * 22 }}>
        <span className="cat-name">{c.name}</span>
        <span className="muted small">{c.alarms ? `${c.alarms} alarma${c.alarms === 1 ? '' : 's'}` : ''}</span>
        <span className="cat-actions">
          <button type="button" className="btn small flat" disabled={!canWrite || idx === 0} title="Subir" onClick={() => move(c, -1)}>▲</button>
          <button type="button" className="btn small flat" disabled={!canWrite || idx === count - 1} title="Bajar" onClick={() => move(c, 1)}>▼</button>
          <button type="button" className="btn small" disabled={!canWrite} onClick={() => setDlg({ parentId: c.id })}>Subcategoría</button>
          <button type="button" className="btn small" disabled={!canWrite} onClick={() => setDlg({ cur: c })}>Renombrar / mover</button>
          <button type="button" className="btn small" disabled={!canWrite} onClick={() => remove(c)}>Eliminar</button>
        </span>
      </div>
      {(children.get(c.id) ?? []).length > 0 && <ul className="cat-tree">{(children.get(c.id) ?? []).map((k, i, a) => node(k, depth + 1, i, a.length))}</ul>}
    </li>
  );
  const roots = children.get(null) ?? [];
  return (
    <section className="states-panel">
      <div className="panel-head">
        <h3 className="props-title">Categorías de alarmas</h3>
        <button type="button" className="btn" disabled={!canWrite} onClick={() => setDlg({})}>Agregar categoría</button>
      </div>
      {roots.length === 0 ? <div className="muted pad">Todavía no hay categorías.</div> : <ul className="cat-tree root">{roots.map((c, i) => node(c, 0, i, roots.length))}</ul>}
      {dlg && (
        <CategoryDialog
          cur={dlg.cur}
          parentId={dlg.parentId}
          cats={cats}
          onClose={() => setDlg(null)}
          onSaved={() => {
            setDlg(null);
            flash('ok', 'Categoría guardada.');
            load();
          }}
        />
      )}
    </section>
  );
}

export default function AlarmStatesTask({ toggle }) {
  const { can } = useAuth();
  const canWrite = can('alarms', 'write');
  const [roles, setRoles] = useState([]);
  const [msg, setMsg] = useState(null);
  const flash = useCallback((kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 5000);
  }, []);
  useEffect(() => {
    api.get('/api/roles', { silent: true }).then((l) => setRoles(l.map((r) => ({ id: r.id, name: r.name })))).catch(() => setRoles([]));
  }, []);
  return (
    <div className="manage">
      <div className="actionbar">
        {toggle}
        <span className="muted small">Estados por los que pasa un incidente y categorías para clasificar las alarmas.</span>
        {msg && <span className={`msg-inline ${msg.kind}`}>{msg.text}</span>}
      </div>
      <div className="task-pane states-wrap">
        {!canWrite && <div className="muted small">Solo lectura: se requiere permiso de escritura en Alarmas.</div>}
        <StatesPanel canWrite={canWrite} roles={roles} rolesNote="No se pudo cargar la lista de roles: hace falta permiso de escritura en Usuarios." flash={flash} />
        <CategoriesPanel canWrite={canWrite} flash={flash} />
      </div>
    </div>
  );
}
