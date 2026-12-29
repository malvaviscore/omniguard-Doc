import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useLive } from '@shared/components/hooks.jsx';

/**
 * Barra superior: disponibilidad del operador ("Disponible"/"No disponible") y selector de perfiles activos.
 * Requiere change_profile para modificar; sin él se muestra en solo lectura. Si el servidor no soporta perfiles, no se muestra.
 */
export default function OperatorControl() {
  const { user, hasPrivilege } = useAuth();
  const canChange = hasPrivilege('change_profile');
  const [me, setMe] = useState(null); // { available, profileIds }
  const [profiles, setProfiles] = useState([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef(null);

  const load = useCallback(() => {
    api.get('/api/me/operator', { silent: true }).then(setMe).catch(() => setMe(null));
    api.get('/api/operator-profiles', { silent: true }).then((l) => setProfiles(Array.isArray(l) ? l : [])).catch(() => setProfiles([]));
  }, []);
  useEffect(load, [load]);
  useLive(['operator:changed'], (m) => {
    if (!m) return void load(); // reconexión
    if (m.userId === user.id) setMe((c) => ({ ...(c ?? {}), available: m.available, profileIds: m.profileIds }));
    else if (m.userId == null) load();
  });
  useLive(['config:changed'], (m) => {
    if (m?.module === 'users' || m?.module === 'alarms') api.get('/api/operator-profiles', { silent: true }).then((l) => setProfiles(Array.isArray(l) ? l : [])).catch(() => {});
  });
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => !ref.current?.contains(e.target) && setOpen(false);
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [open]);

  if (!me) return null;
  const mine = profiles.filter((p) => p.allowedForMe !== false);
  const active = (me.profileIds ?? []).filter((id) => profiles.some((p) => p.id === id));

  async function save(patch) {
    setBusy(true);
    setError('');
    try {
      const r = await api.put('/api/me/operator', patch);
      setMe((c) => ({ ...c, ...(r && typeof r === 'object' && 'available' in r ? r : patch) }));
    } catch (e) {
      setError(e.message);
      load();
    } finally {
      setBusy(false);
    }
  }
  const toggleProfile = (id) => save({ profileIds: active.includes(id) ? active.filter((x) => x !== id) : [...active, id] });

  return (
    <span className="op-control" ref={ref}>
      <button
        type="button"
        className={`op-avail ${me.available ? 'on' : 'off'}`}
        disabled={!canChange || busy}
        aria-pressed={!!me.available}
        title={canChange ? 'Cambia su disponibilidad: solo los operadores disponibles reciben incidentes por perfil' : 'No tiene permiso para cambiar su disponibilidad'}
        onClick={() => save({ available: !me.available })}
      >
        <span className={`dot ${me.available ? 'st-online' : 'st-offline'}`} /> {me.available ? 'Disponible' : 'No disponible'}
      </button>
      <span className="menu-wrap">
        <button type="button" className="btn small" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} title="Perfiles de operador activos">
          Perfiles ({active.length}) ▾
        </button>
        {open && (
          <div className="menu-pop op-profiles" role="menu">
            {mine.length === 0 && <div className="muted small pad">No hay perfiles disponibles para su usuario.</div>}
            {mine.map((p) => (
              <label key={p.id} className="check" title={p.description || undefined}>
                <input type="checkbox" disabled={!canChange || busy} checked={active.includes(p.id)} onChange={() => toggleProfile(p.id)} />
                {p.name}
              </label>
            ))}
            {!canChange && <div className="muted small">Solo lectura.</div>}
            {error && <div className="msg error" role="alert">{error}</div>}
          </div>
        )}
      </span>
    </span>
  );
}
