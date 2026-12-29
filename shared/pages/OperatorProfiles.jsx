import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import ManageLayout, { Tabs } from '../ManageLayout.jsx';
import { PRIORITY_LABEL, useLive } from '../components/useLive.jsx';
import { useEntityLists } from '../components/ActionParams.jsx';

// Perfiles de operador: filtro (qué alarmas ve quien lo activa) y quiénes pueden usarlo.
const TABS = ['Filtro', 'Quién puede usarlo'];
const EMPTY = {
  id: null, name: '', description: '',
  filter: { categoryIds: [], alarmIds: [], minPriority: null, mapIds: [] },
  allowed: { mode: 'everyone', userIds: [], roleIds: [] },
};
const toggle = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

function Checks({ items, value, onChange, ro, empty }) {
  if (!items.length) return <div className="muted small">{empty}</div>;
  return (
    <div className="cam-pick-list">
      {items.map((i) => (
        <label key={i.id} className="check">
          <input type="checkbox" disabled={ro} checked={value.includes(i.id)} onChange={() => onChange(toggle(value, i.id))} />
          {i.name}
        </label>
      ))}
    </div>
  );
}

/** Resumen corto del filtro para la lista. */
export function filterSummary(f) {
  const parts = [];
  if (f?.categoryIds?.length) parts.push(`${f.categoryIds.length} categoría(s)`);
  if (f?.alarmIds?.length) parts.push(`${f.alarmIds.length} alarma(s)`);
  if (f?.minPriority) parts.push(`prioridad ≥ ${f.minPriority}`);
  if (f?.mapIds?.length) parts.push(`${f.mapIds.length} mapa(s)`);
  return parts.length ? parts.join(' · ') : 'Sin filtros (todo)';
}

export default function OperatorProfiles({ toggle: viewToggle }) {
  const { hasPrivilege } = useAuth();
  const canWrite = hasPrivilege('assign_profiles');
  const lists = useEntityLists();
  const [maps, setMaps] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [selId, setSelId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [tab, setTab] = useState(TABS[0]);
  const [msg, setMsg] = useState(null);

  const reload = useCallback(() => api.get('/api/operator-profiles').then(setProfiles), []);
  const loadMaps = useCallback(() => api.get('/api/maps', { silent: true }).then((l) => setMaps(l.map((m) => ({ id: m.id, name: m.name })))).catch(() => setMaps([])), []);
  useEffect(() => {
    reload().catch((e) => setMsg({ kind: 'error', text: e.message }));
    loadMaps();
  }, [reload, loadMaps]);
  // Al reconectar con el servidor se recarga la lista (el borrador abierto no se toca).
  useLive([], () => {
    reload().then(() => setMsg((m) => (m?.kind === 'error' ? null : m))).catch(() => {});
    loadMaps();
  });

  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 5000);
  };
  const isNew = draft && draft.id === null;
  const selected = profiles.find((p) => p.id === selId) ?? null;
  const ro = !canWrite;
  const toDraft = (p) => ({
    ...EMPTY, ...p,
    description: p.description ?? '',
    filter: { ...EMPTY.filter, ...(p.filter ?? {}), minPriority: p.filter?.minPriority ?? null },
    allowed: { ...EMPTY.allowed, ...(p.allowed ?? {}) },
  });
  const setFilter = (patch) => setDraft({ ...draft, filter: { ...draft.filter, ...patch } });
  const setAllowed = (patch) => setDraft({ ...draft, allowed: { ...draft.allowed, ...patch } });

  function select(p) {
    setSelId(p.id);
    setDraft(p.id === null ? p : toDraft(p));
    setMsg(null);
  }
  function add() {
    setSelId(null);
    setDraft(toDraft({}));
    setTab(TABS[0]);
  }
  async function apply() {
    try {
      if (!draft.name.trim()) throw new Error('El perfil necesita un nombre.');
      const body = {
        name: draft.name.trim(), description: draft.description.trim(),
        filter: { ...draft.filter, minPriority: draft.filter.minPriority == null || draft.filter.minPriority === '' ? null : Number(draft.filter.minPriority) },
        allowed: draft.allowed.mode === 'everyone' ? { mode: 'everyone', userIds: [], roleIds: [] } : draft.allowed,
      };
      const saved = isNew ? await api.post('/api/operator-profiles', body) : await api.put(`/api/operator-profiles/${draft.id}`, body);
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
    if (!selected || !window.confirm(`¿Eliminar el perfil "${selected.name}"? Se quitará a los operadores que lo tengan activo.`)) return;
    try {
      await api.del(`/api/operator-profiles/${selected.id}`);
      await reload();
      setSelId(null);
      setDraft(null);
      flash('ok', 'Perfil eliminado.');
    } catch (e) {
      flash('error', e.message);
    }
  }

  const users = useMemo(() => lists.users.map((u) => ({ id: u.id, name: u.username })), [lists.users]);
  const cats = useMemo(() => lists.categories.map((c) => ({ id: c.id, name: c.path })), [lists.categories]);
  const items = isNew ? [{ ...draft, name: draft.name || '(nuevo perfil)' }, ...profiles] : profiles;

  return (
    <ManageLayout
      title="Perfiles de operador"
      items={items}
      selectedId={isNew ? null : selId}
      onSelect={select}
      searchText={(p) => `${p.name} ${p.description ?? ''}`}
      renderItem={(p) => (
        <>
          {p.name} <span className="muted small">{filterSummary(p.filter)}</span>
        </>
      )}
      message={msg}
      actions={
        <>
          {viewToggle}
          <button className="btn" disabled={!canWrite} onClick={add}>Agregar</button>
          <button className="btn" disabled={!canWrite || !selected || isNew} onClick={remove}>Eliminar</button>
          <span className="sep" />
          <button className="btn primary" disabled={!canWrite || !draft} onClick={apply}>Aplicar</button>
          <button className="btn" disabled={!draft} onClick={cancel}>Cancelar</button>
        </>
      }
    >
      {!draft ? (
        <div className="muted pad">Seleccione un perfil{canWrite ? ' o agregue uno nuevo' : ''}. Un perfil decide qué alarmas recibe un operador; cada operador activa los perfiles que necesite desde la aplicación de escritorio.</div>
      ) : (
        <>
          <h3 className="props-title">{isNew ? 'Nuevo perfil' : draft.name}</h3>
          <div className="form">
            <label>Nombre<input disabled={ro} maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
            <label>Descripción<input disabled={ro} maxLength={300} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>
          </div>
          <Tabs tabs={TABS} value={tab} onChange={setTab} />
          <div className="tab-body">
            {tab === 'Filtro' && (
              <div className="form wide">
                <div className="muted small">Un criterio vacío no filtra. Si todos están vacíos, el perfil recibe todas las alarmas.</div>
                <div className="cam-pick">
                  <div className="cam-pick-title">Categorías (incluye subcategorías)</div>
                  <Checks items={cats} value={draft.filter.categoryIds} onChange={(v) => setFilter({ categoryIds: v })} ro={ro} empty="No hay categorías." />
                </div>
                <div className="cam-pick">
                  <div className="cam-pick-title">Alarmas</div>
                  <Checks items={lists.alarms} value={draft.filter.alarmIds} onChange={(v) => setFilter({ alarmIds: v })} ro={ro} empty="No hay alarmas." />
                </div>
                <label>
                  Prioridad mínima
                  <select disabled={ro} value={draft.filter.minPriority ?? ''} onChange={(e) => setFilter({ minPriority: e.target.value === '' ? null : Number(e.target.value) })}>
                    <option value="">(cualquiera)</option>
                    {[1, 2, 3, 4, 5].map((p) => <option key={p} value={p}>{p} - {PRIORITY_LABEL[p]} o superior</option>)}
                  </select>
                </label>
                <div className="cam-pick">
                  <div className="cam-pick-title">Mapas</div>
                  <Checks items={maps} value={draft.filter.mapIds} onChange={(v) => setFilter({ mapIds: v })} ro={ro} empty="No hay mapas (o falta permiso para verlos)." />
                </div>
              </div>
            )}
            {tab === 'Quién puede usarlo' && (
              <div className="form wide">
                <label>
                  Pueden activarlo
                  <select disabled={ro} value={draft.allowed.mode} onChange={(e) => setAllowed({ mode: e.target.value })}>
                    <option value="everyone">Todos los usuarios</option>
                    <option value="users">Solo ciertos usuarios y roles</option>
                  </select>
                </label>
                {draft.allowed.mode === 'users' && (
                  <>
                    <div className="cam-pick">
                      <div className="cam-pick-title">Roles</div>
                      <Checks items={lists.roles} value={draft.allowed.roleIds} onChange={(v) => setAllowed({ roleIds: v })} ro={ro} empty="No se pudo cargar la lista de roles: hace falta permiso de escritura en Usuarios." />
                    </div>
                    <div className="cam-pick">
                      <div className="cam-pick-title">Usuarios</div>
                      <Checks items={users} value={draft.allowed.userIds} onChange={(v) => setAllowed({ userIds: v })} ro={ro} empty="No hay usuarios activos." />
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
          {ro && <div className="muted small pad">Solo lectura: se requiere el privilegio «Gestionar y asignar perfiles».</div>}
        </>
      )}
    </ManageLayout>
  );
}
