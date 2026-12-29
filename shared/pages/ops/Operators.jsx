import { useCallback, useEffect, useState } from 'react';
import { api } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useLive } from '@shared/components/hooks.jsx';
import { Modal } from '@shared/components/credentials/common.jsx';

function ProfilesDialog({ op, profiles, onClose, onSave }) {
  const [ids, setIds] = useState(op.profileIds ?? []);
  const [busy, setBusy] = useState(false);
  const tog = (id) => setIds((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  return (
    <Modal
      title={`Perfiles de ${op.username}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancelar</button>
          <button type="button" className="btn primary" disabled={busy} onClick={async () => { setBusy(true); await onSave(ids); setBusy(false); }}>Guardar</button>
        </>
      }
    >
      <div className="muted small">Perfiles activos del operador: deciden qué incidentes recibe cuando está disponible.</div>
      <div className="pick-list short">
        {profiles.map((p) => (
          <label key={p.id} className="check" title={p.description || undefined}>
            <input type="checkbox" checked={ids.includes(p.id)} onChange={() => tog(p.id)} /> {p.name}
          </label>
        ))}
        {profiles.length === 0 && <div className="muted">No hay perfiles definidos (se crean en Configuración › Usuarios › Perfiles de operador).</div>}
      </div>
    </Modal>
  );
}

/** Operadores: quién está en línea y disponible y con qué perfiles; el supervisor edita ambos (privilegio assign_profiles). */
export default function Operators() {
  const { hasPrivilege } = useAuth();
  const canAssign = hasPrivilege('assign_profiles');
  const [ops, setOps] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [msg, setMsg] = useState(null);
  const [edit, setEdit] = useState(null);
  const [q, setQ] = useState('');

  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 5000);
  };
  const load = useCallback(() => {
    api.get('/api/operators').then(setOps).catch((e) => flash('error', e.message));
    api.get('/api/operator-profiles', { silent: true }).then((l) => setProfiles(Array.isArray(l) ? l : [])).catch(() => setProfiles([]));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(() => api.get('/api/operators', { silent: true }).then(setOps).catch(() => {}), 30000); // en línea/fuera de línea
    return () => clearInterval(t);
  }, [load]);
  useLive(['operator:changed'], (m) => {
    if (!m) return void load(); // reconexión
    setOps((l) => l.map((o) => (o.userId === m.userId ? { ...o, available: m.available, profileIds: m.profileIds } : o)));
  });

  async function update(op, patch) {
    try {
      await api.put(`/api/operators/${op.userId}`, patch);
      setOps((l) => l.map((o) => (o.userId === op.userId ? { ...o, ...patch } : o)));
      return true;
    } catch (e) {
      flash('error', e.message);
      load();
      return false;
    }
  }
  const name = (id) => profiles.find((p) => p.id === id)?.name ?? `#${id}`;
  const shown = ops.filter((o) => !q.trim() || `${o.username} ${o.fullName ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  const online = ops.filter((o) => o.online).length;

  return (
    <div className="task-pane">
      <div className="toolbar">
        <strong>Operadores</strong>
        <span className="legend"><span className="dot st-online" /> {online} en línea · {ops.filter((o) => o.online && o.available).length} disponibles</span>
        {msg && <span className={`msg-inline ${msg.kind}`}>{msg.text}</span>}
        <span className="spacer" />
        <input className="search" placeholder="Buscar operador…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="button" className="btn" onClick={load}>Actualizar</button>
      </div>
      <div className="table-wrap">
        <table className="grid">
          <thead><tr><th>Operador</th><th>Roles</th><th>Conexión</th><th>Disponible</th><th>Perfiles activos</th><th /></tr></thead>
          <tbody>
            {shown.map((o) => (
              <tr key={o.userId}>
                <td><strong>{o.username}</strong>{o.fullName ? <span className="muted small"> · {o.fullName}</span> : null}</td>
                <td className="muted small">{(o.roles ?? []).join(', ')}</td>
                <td className="nowrap"><span className={`dot ${o.online ? 'st-online' : 'st-offline'}`} /> {o.online ? 'En línea' : 'Sin conexión'}</td>
                <td>
                  <label className="check">
                    <input type="checkbox" disabled={!canAssign} checked={!!o.available} onChange={(e) => update(o, { available: e.target.checked })} />
                    {o.available ? 'Disponible' : 'No disponible'}
                  </label>
                </td>
                <td>
                  {(o.profileIds ?? []).length === 0 ? <span className="muted">Ninguno</span> : (o.profileIds ?? []).map((id) => <span key={id} className="role-badge">{name(id)}</span>)}
                </td>
                <td><button type="button" className="btn small" disabled={!canAssign} onClick={() => setEdit(o)}>Editar perfiles…</button></td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan="6" className="muted">No hay operadores.</td></tr>}
          </tbody>
        </table>
      </div>
      {edit && (
        <ProfilesDialog
          op={edit}
          profiles={profiles}
          onClose={() => setEdit(null)}
          onSave={async (ids) => {
            if (await update(edit, { profileIds: ids })) setEdit(null);
          }}
        />
      )}
    </div>
  );
}
