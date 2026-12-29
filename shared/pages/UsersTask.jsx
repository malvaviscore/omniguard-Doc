import { useCallback, useEffect, useState } from 'react';
import { useNav } from '../nav.jsx';
import { api, fmtDate, MODULES, ROLE } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import ManageLayout, { Tabs } from '../ManageLayout.jsx';
import { useConfigSync, ConfigConflict } from '../components/useConfigSync.jsx';
import OperatorProfiles from './OperatorProfiles.jsx';
import TotpReset from '../components/totp/TotpReset.jsx';

const TABS = ['Identidad', 'Seguridad'];
const EMPTY = { id: null, username: '', roleIds: [], active: true, password: '' };
const userDraft = (u) => ({ ...u, password: '' });
const userFp = (x) => JSON.stringify([x.username, [...(x.roleIds ?? [])].sort(), !!x.active, x.password]);
const PASSWORD_RULE = 'Mínimo 12 caracteres para Administradores y 8 para los demás; sin el nombre de usuario, contraseñas comunes ni secuencias.';
const LEVEL_LABEL = { none: 'Sin acceso', read: 'Lectura', write: 'Escritura' };

function ViewToggle({ view, setView }) {
  const { hasPrivilege } = useAuth();
  return (
    <>
      <button className={`btn ${view === 'users' ? 'primary' : ''}`} onClick={() => setView('users')}>Usuarios</button>
      <button className={`btn ${view === 'roles' ? 'primary' : ''}`} onClick={() => setView('roles')}>Roles y permisos</button>
      {hasPrivilege('assign_profiles') && (
        <button className={`btn ${view === 'profiles' ? 'primary' : ''}`} onClick={() => setView('profiles')}>Perfiles de operador</button>
      )}
      <span className="sep" />
    </>
  );
}

/** Matriz roles x módulos. Editable solo por Administrador; la fila Administrador es fija. */
function RolesMatrix({ view, setView, editable }) {
  const [roles, setRoles] = useState([]);
  const [draft, setDraft] = useState({});
  const [privs, setPrivs] = useState({});
  const [catalog, setCatalog] = useState([]);
  const [msg, setMsg] = useState(null);
  const [stale, setStale] = useState(false);
  // Los módulos desactivados no se muestran; su nivel guardado queda igual (el borrador conserva todo).
  const { moduleEnabled } = useAuth();
  const modules = MODULES.filter((m) => moduleEnabled(m.key));
  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 5000);
  };
  const load = useCallback(
    () =>
      api.get('/api/roles').then((r) => {
        setRoles(r);
        setDraft(Object.fromEntries(r.map((x) => [x.id, { ...x.permissions }])));
        setPrivs(Object.fromEntries(r.map((x) => [x.id, [...(x.privileges ?? [])]])));
        setStale(false);
      }),
    []
  );
  useEffect(() => {
    load().catch((e) => flash('error', e.message));
    api.get('/api/privileges', { silent: true }).then(setCatalog).catch(() => setCatalog([]));
  }, [load]);

  const dirty = (r) => JSON.stringify(draft[r.id]) !== JSON.stringify(r.permissions);
  const privDirty = (r) => JSON.stringify([...(privs[r.id] ?? [])].sort()) !== JSON.stringify([...(r.privileges ?? [])].sort());
  const anyDirty = roles.some((r) => !r.locked && ((draft[r.id] && dirty(r)) || (privs[r.id] && privDirty(r))));
  const togPriv = (rid, key) => setPrivs((p) => ({ ...p, [rid]: p[rid].includes(key) ? p[rid].filter((k) => k !== key) : [...p[rid], key] }));
  // Otro usuario cambió permisos: si hay cambios propios sin aplicar no se pisan; se avisa y se ofrece recargar.
  useConfigSync('users', () => (anyDirty ? setStale(true) : load()), { entity: 'role' });

  async function apply() {
    try {
      for (const r of roles) {
        if (r.locked) continue;
        if (dirty(r)) await api.put(`/api/roles/${r.id}/permissions`, { permissions: draft[r.id] });
        if (privDirty(r)) await api.put(`/api/roles/${r.id}/privileges`, { privileges: privs[r.id] });
      }
      await load();
      flash('ok', 'Permisos aplicados.');
    } catch (e) {
      flash('error', e.message);
    }
  }

  return (
    <div className="manage">
      <div className="actionbar">
        <ViewToggle view={view} setView={setView} />
        <button className="btn primary" disabled={!editable || !anyDirty} onClick={apply}>Aplicar</button>
        <button className="btn" disabled={!anyDirty} onClick={load}>Cancelar</button>
        {msg && <span className={`msg-inline ${msg.kind}`}>{msg.text}</span>}
      </div>
      <div className="task-pane">
        {stale && (
          <div className="msg warn conflict-note" role="status">
            <span>Otro usuario modificó los permisos. Sus cambios sin aplicar se conservan.</span>
            <span className="conflict-actions">
              <button type="button" className="btn small" onClick={load}>Recargar</button>
              <button type="button" className="btn small flat" onClick={() => setStale(false)}>Mantener mis cambios</button>
            </span>
          </div>
        )}
        <div className="muted small">
          El permiso efectivo de un usuario es el nivel máximo entre sus roles. El rol Administrador siempre tiene escritura total.
          {!editable && ' Solo un Administrador puede modificar la matriz.'}
        </div>
        <div className="table-wrap">
          <table className="grid perms">
            <thead>
              <tr>
                <th>Rol</th>
                {modules.map((m) => <th key={m.key}>{m.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {roles.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}{r.locked && <span className="muted small"> (fijo)</span>}</td>
                  {modules.map((m) => (
                    <td key={m.key}>
                      <select
                        disabled={!editable || r.locked}
                        value={draft[r.id]?.[m.key] ?? 'none'}
                        onChange={(e) => setDraft({ ...draft, [r.id]: { ...draft[r.id], [m.key]: e.target.value } })}
                      >
                        {Object.entries(LEVEL_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                      </select>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h4>{moduleEnabled('alarms') ? 'Privilegios de alarmas' : 'Privilegios'}</h4>
        <div className="muted small">{moduleEnabled('alarms') ? 'Acciones concretas sobre las alarmas e incidentes.' : 'Acciones concretas.'} El rol Administrador los tiene todos.</div>
        {moduleEnabled('alarms') && roles.filter((r) => ['Operador', 'Supervisor'].includes(r.name) && (draft[r.id]?.alarms ?? 'none') === 'none' && (privs[r.id] ?? []).includes('alarm_manual_trigger')).map((r) => (
          <div key={r.id} className="msg warn">Este rol ({r.name}) puede activar alarmas pero no verlas ni operarlas: dele lectura y operación en Alarmas.</div>
        ))}
        <div className="table-wrap">
          <table className="grid perms priv-table">
            <thead><tr><th>Privilegio</th>{roles.map((r) => <th key={r.id}>{r.name}</th>)}</tr></thead>
            <tbody>
              {catalog.filter((p) => moduleEnabled(p.key)).map((p) => (
                <tr key={p.key}>
                  <td><strong>{p.name}</strong><div className="muted priv-desc">{p.description}</div></td>
                  {roles.map((r) => (
                    <td key={r.id}>
                      <input type="checkbox" aria-label={`${p.name} - ${r.name}`} disabled={!editable || r.locked} checked={r.locked || (privs[r.id] ?? []).includes(p.key)} onChange={() => togPriv(r.id, p.key)} />
                    </td>
                  ))}
                </tr>
              ))}
              {catalog.length === 0 && <tr><td colSpan={roles.length + 1} className="muted">Sin catálogo de privilegios.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="muted small">
          Los permisos de operación (monitoreo, reconocer/cerrar alarmas, activar manualmente, incidencias y salidas de acceso) aplican en la aplicación de escritorio de OmniGuard; la consola web solo configura.
        </div>
      </div>
    </div>
  );
}

function UsersAdmin() {
  const { user: me, can, moduleEnabled } = useAuth();
  const nav = useNav();
  const canWrite = can('users', 'write');
  const isAdminRole = !!me?.roles?.includes(ROLE.ADMIN);
  const [view, setView] = useState('users');
  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [selId, setSelId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [tab, setTab] = useState(TABS[0]);
  const [msg, setMsg] = useState(null);
  const [newPw, setNewPw] = useState('');

  const reload = useCallback(() => api.get('/api/users').then(setUsers), []);
  useEffect(() => {
    reload();
    if (canWrite) api.get('/api/roles').then(setRoles).catch(() => {});
  }, [reload, view, canWrite]);

  const isNew = draft && draft.id === null;
  const selected = users.find((u) => u.id === selId) ?? null;
  // Se recarga usuarios y roles ante cualquier cambio del módulo; la última sesión y demás datos volátiles no cuentan como cambios.
  const reloadAll = useCallback(() => {
    if (canWrite) api.get('/api/roles').then(setRoles).catch(() => {});
    return reload();
  }, [reload, canWrite]);
  const sync = useConfigSync('users', reloadAll, {
    selId, selected, draft, isNew, toDraft: userDraft, fingerprint: userFp, setDraft, setSelId,
  });

  if (view === 'roles') return <RolesMatrix view={view} setView={setView} editable={isAdminRole} />;
  if (view === 'profiles') return <OperatorProfiles toggle={<ViewToggle view={view} setView={setView} />} />;
  const isSelf = !!selected && !!me && (selected.id === me.id || selected.username === me.username);
  // El servidor decide: aquí solo se deshabilita lo que rechazaría (sin el dato, servidor anterior, se permite).
  const canEdit = canWrite && (isNew || selected?.manageable !== false);
  const adminRoleId = roles.find((r) => r.name === ROLE.ADMIN)?.id;
  const newMin = draft?.roleIds?.includes(adminRoleId) ? 12 : 8;
  const resetMin = selected?.roles?.includes(ROLE.ADMIN) ? 12 : 8;
  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 5000);
  };

  function select(u) {
    setSelId(u.id);
    setDraft(u.id === null ? u : userDraft(u));
    setNewPw('');
    setMsg(null);
  }
  function add() {
    setSelId(null);
    const oper = roles.find((r) => r.name === ROLE.OPERATOR);
    setDraft({ ...EMPTY, roleIds: oper ? [oper.id] : [] });
    setTab(TABS[0]);
  }
  async function apply() {
    try {
      if (!draft.roleIds.length) throw new Error('Debe asignarse al menos un rol.');
      let saved;
      if (isNew) {
        saved = await api.post('/api/users', { username: draft.username, password: draft.password, roleIds: draft.roleIds });
      } else {
        saved = await api.put(`/api/users/${draft.id}`, { username: draft.username, roleIds: draft.roleIds, active: draft.active });
      }
      await reload();
      setSelId(saved.id);
      setDraft(userDraft(saved));
      flash('ok', 'Cambios aplicados.');
    } catch (e) {
      flash('error', e.message);
    }
  }
  function cancel() {
    if (isNew) setDraft(null);
    else if (selected) setDraft(userDraft(selected));
  }
  async function remove() {
    if (!selected || !window.confirm(`¿Eliminar el usuario "${selected.username}"?`)) return;
    try {
      await api.del(`/api/users/${selected.id}`);
      await reload();
      setSelId(null);
      setDraft(null);
      flash('ok', 'Usuario eliminado.');
    } catch (e) {
      flash('error', e.message);
    }
  }
  async function resetPw() {
    try {
      await api.post(`/api/users/${selected.id}/reset-password`, { password: newPw });
      setNewPw('');
      await reload();
      flash('ok', 'Contraseña restablecida. El usuario deberá cambiarla al ingresar.');
    } catch (e) {
      flash('error', e.message);
    }
  }
  function toggleRole(id, on) {
    const set = new Set(draft.roleIds);
    if (on) set.add(id);
    else set.delete(id);
    setDraft({ ...draft, roleIds: [...set] });
  }

  const set = (k) => (e) => setDraft({ ...draft, [k]: e.target.value });
  const items = isNew ? [{ ...draft, username: draft.username || '(nuevo usuario)', roles: [] }, ...users] : users;

  return (
    <ManageLayout
      title="Usuarios"
      items={items}
      selectedId={isNew ? null : selId}
      onSelect={select}
      searchText={(u) => `${u.username} ${(u.roles ?? []).join(' ')}`}
      renderItem={(u) => (
        <>
          <span className={`dot ${u.active === false ? 'st-offline' : 'st-online'}`} /> {u.username}
          <span className="muted small"> {(u.roles ?? []).join(', ')}</span>
          {u.totpEnabled && <span className="role-badge badge-2fa" title="Segundo factor activado">2FA</span>}
        </>
      )}
      message={msg}
      actions={
        <>
          <ViewToggle view={view} setView={setView} />
          <button className="btn" disabled={!canWrite} onClick={add}>Agregar</button>
          <button className="btn" disabled={!canEdit || !selected || isNew} onClick={remove}>Eliminar</button>
          <span className="sep" />
          <button className="btn primary" disabled={!canEdit || !draft} onClick={apply}>Aplicar</button>
          <button className="btn" disabled={!draft} onClick={cancel}>Cancelar</button>
        </>
      }
    >
      {!draft ? (
        <div className="muted pad">Seleccione un usuario o agregue uno nuevo.</div>
      ) : (
        <>
          <ConfigConflict sync={sync} />
          <h3 className="props-title">{isNew ? 'Nuevo usuario' : draft.username}</h3>
          <Tabs tabs={TABS} value={tab} onChange={setTab} />
          <div className="tab-body">
            {tab === TABS[0] && (
              <div className="form">
                <label>Usuario<input disabled={!canEdit} value={draft.username} onChange={set('username')} autoComplete="off" /></label>
                <div>
                  <div className="muted small">Roles (al menos uno; el permiso efectivo es el máximo entre ellos)</div>
                  {roles.map((r) => (
                    <label key={r.id} className="check">
                      <input
                        type="checkbox"
                        disabled={!canEdit || (!isAdminRole && (r.name === ROLE.ADMIN || r.assignable === false || (isSelf && !isNew)))}
                        checked={draft.roleIds.includes(r.id)}
                        onChange={(e) => toggleRole(r.id, e.target.checked)}
                      />
                      {r.name}
                    </label>
                  ))}
                </div>
                {!isNew && moduleEnabled('telephony') && (
                  <div className="muted small">Extensión telefónica: <strong>{selected?.sipExtension ?? selected?.extension ?? '—'}</strong> (se asigna automáticamente; solo lectura)</div>
                )}
                {!isNew && (
                  <label className="check">
                    <input type="checkbox" disabled={!canEdit} checked={!!draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />
                    Cuenta activa
                  </label>
                )}
                {isNew && (
                  <>
                    <label>
                      Contraseña inicial (mín. {newMin}; se pedirá cambiarla al primer ingreso)
                      <input type="password" value={draft.password} onChange={set('password')} autoComplete="new-password" />
                    </label>
                    <div className="muted small">{PASSWORD_RULE}</div>
                  </>
                )}
              </div>
            )}
            {tab === TABS[1] && (isNew ? (
              <div className="muted">Disponible después de crear el usuario.</div>
            ) : (
              <div className="form">
                <div className="muted small">Último ingreso: {fmtDate(selected?.lastLogin)}</div>
                <div className="muted small">
                  {selected?.hasPassword ? 'Tiene contraseña.' : 'Sin contraseña (primer ingreso).'}{' '}
                  {selected?.mustChangePassword ? 'Debe cambiarla al ingresar.' : ''}
                </div>
                {isSelf ? (
                  <div>
                    <button className="btn" onClick={() => nav('/change-password')}>Cambiar mi contraseña</button>
                  </div>
                ) : (
                  <>
                    <label>
                      Restablecer contraseña (mín. {resetMin})
                      <input type="password" disabled={!canEdit} value={newPw} onChange={(e) => setNewPw(e.target.value)} autoComplete="new-password" />
                    </label>
                    <div className="muted small">{PASSWORD_RULE}</div>
                    <div><button className="btn" disabled={!canEdit || newPw.length < resetMin} onClick={resetPw}>Restablecer</button></div>
                    {selected && <TotpReset user={selected} disabled={!canEdit} onDone={reload} flash={flash} />}
                  </>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </ManageLayout>
  );
}

/** Supervisor (sin users write): solo ve Operadores y puede restablecer su contraseña. */
function OperatorPasswords() {
  const [users, setUsers] = useState([]);
  const [selId, setSelId] = useState(null);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState(null);
  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 5000);
  };
  const reload = useCallback(() => api.get('/api/users').then(setUsers), []);
  useEffect(() => {
    reload().catch((e) => flash('error', e.message));
  }, [reload]);

  const selected = users.find((u) => u.id === selId);
  const valid = pw.length >= 8 && pw === pw2;

  async function resetPw() {
    try {
      await api.post(`/api/users/${selected.id}/reset-password`, { password: pw });
      setPw('');
      setPw2('');
      await reload();
      flash('ok', 'Contraseña restablecida. El operador deberá cambiarla al ingresar.');
    } catch (e) {
      flash('error', e.message);
    }
  }

  return (
    <ManageLayout
      title="Operadores"
      items={users}
      selectedId={selId}
      onSelect={(u) => {
        setSelId(u.id);
        setPw('');
        setPw2('');
        setMsg(null);
      }}
      searchText={(u) => u.username}
      renderItem={(u) => (
        <>
          <span className={`dot ${u.active === false ? 'st-offline' : 'st-online'}`} /> {u.username}
        </>
      )}
      message={msg}
      actions={<span className="muted small">Contraseñas de operadores</span>}
    >
      {!selected ? (
        <div className="muted pad">Seleccione un operador.</div>
      ) : (
        <>
          <h3 className="props-title">{selected.username}</h3>
          <div className="tab-body">
            <div className="form">
              <div className="muted small">Último ingreso: {fmtDate(selected.lastLogin)}</div>
              <div className="muted small">Estado: {selected.active ? 'Activo' : 'Inactivo'}</div>
              <h4>Restablecer contraseña</h4>
              <label>
                Nueva contraseña (mín. 8)
                <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
              </label>
              <div className="muted small">{PASSWORD_RULE}</div>
              <label>
                Confirmar contraseña
                <input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />
              </label>
              {pw2 !== '' && pw !== pw2 && <div className="msg-inline error">Las contraseñas no coinciden.</div>}
              <div><button className="btn primary" disabled={!valid} onClick={resetPw}>Restablecer</button></div>
              <div className="muted small">El operador deberá cambiarla al próximo ingreso.</div>
              <TotpReset user={selected} onDone={reload} flash={flash} />
            </div>
          </div>
        </>
      )}
    </ManageLayout>
  );
}

export default function UsersTask() {
  const { user: me, can } = useAuth();
  const restricted = !can('users', 'write') && !!me?.capabilities?.manageOperatorPasswords;
  return restricted ? <OperatorPasswords /> : <UsersAdmin />;
}