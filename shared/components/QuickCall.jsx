import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useLive } from '@shared/components/hooks.jsx';
import { usePhone } from '@shared/phoneCtx.js';
import { phoneNotice, prepareDirectory } from './quickCallData.mjs';
import { notifyState, setNotifyEnabled } from '../systemNotify.js';

/**
 * Barra superior: el bloque del usuario (nombre y roles) abre su menú: «Llamada rápida» (con el privilegio make_calls)
 * y los avisos del sistema. `onOpenCalls` (opcional) abre la vista «Llamadas».
 */
export default function QuickCall({ onOpenCalls }) {
  const { user, hasPrivilege } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const btnRef = useRef(null);
  const makeCalls = hasPrivilege('make_calls');

  const close = useCallback((refocus = false) => {
    setOpen(false);
    if (refocus) btnRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => !ref.current?.contains(e.target) && setOpen(false);
    const esc = (e) => e.key === 'Escape' && close(true);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc);
    };
  }, [open, close]);

  const who = (
    <>
      <span className="nowrap">{user.username}<span aria-hidden="true"> ▾</span></span>{' '}
      {(user.roles ?? [user.role]).map((r) => (
        <span key={r} className="role-badge">{r}</span>
      ))}
    </>
  );

  return (
    <span className="menu-wrap" ref={ref}>
      <button
        type="button"
        ref={btnRef}
        className="who who-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={makeCalls ? 'Llamada rápida' : 'Mi menú'}
        onClick={() => setOpen((v) => !v)}
      >
        {who}
      </button>
      {open && makeCalls && <QuickCallPanel selfId={user.id} onClose={close} onOpenCalls={onOpenCalls} />}
      {open && !makeCalls && (
        <div className="menu-pop quick-pop" role="dialog" aria-label="Mi menú">
          <NotifyToggle />
        </div>
      )}
    </span>
  );
}

/** Avisos del sistema de este equipo: el permiso del navegador se pide solo al hacer clic aquí. */
function NotifyToggle() {
  const [state, setState] = useState(notifyState);
  if (state === 'unsupported')
    return <div className="muted small">{window.isSecureContext ? 'Este navegador no admite avisos del sistema.' : 'Los avisos del sistema necesitan la dirección segura.'}</div>;
  if (state === 'denied') return <div className="muted small">Los avisos están bloqueados para este sitio en los permisos del navegador.</div>;
  return (
    <label className="check">
      <input type="checkbox" checked={state === 'on'} onChange={(e) => setNotifyEnabled(e.target.checked).then(setState)} />
      Avisos del sistema (alarmas y llamadas)
    </label>
  );
}

/** Contenido del panel; se monta solo abierto, así el directorio se pide y se refresca únicamente mientras se ve. */
function QuickCallPanel({ selfId, onClose, onOpenCalls }) {
  const phone = usePhone();
  const [dir, setDir] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [dialError, setDialError] = useState('');
  const [query, setQuery] = useState('');

  const load = useCallback(() => {
    api
      .get('/api/calls/directory', { silent: true })
      .then((d) => {
        setDir({ intercoms: d?.intercoms ?? [], users: d?.users ?? [] });
        setLoadError('');
      })
      .catch((e) => setLoadError(e.message || 'No se pudo cargar el directorio.'));
  }, []);
  useEffect(load, [load]);
  useLive(['telephony:status'], load);

  const notice = phoneNotice(phone) ?? (phone.busy ? 'Hay una llamada en curso.' : null);
  const canDial = !notice && !!phone?.canCall;
  const { users, intercoms } = prepareDirectory(dir, { query, selfId });
  const empty = dir && users.length === 0 && intercoms.length === 0;

  function call(c) {
    setDialError('');
    try {
      phone.dial(c.extension, c.meta);
      onClose(true); // la ventana de llamada la muestra CallPopups
    } catch (e) {
      setDialError(e.message);
    }
  }

  const group = (title, list, stateOf) =>
    list.length > 0 && (
      <>
        <h4>{title}</h4>
        <ul className="calls-list">
          {list.map((c) => {
            const [dot, label, why] = stateOf(c);
            return (
              <li key={c.key}>
                <span className={`dot ${dot}`} role="img" aria-label={label} title={label} />
                <span className="calls-name">
                  {c.name}
                  <span className="muted small">Ext. {c.extension}{c.location ? ` · ${c.location}` : ''}</span>
                </span>
                <button type="button" className="btn small" disabled={!canDial || !c.registered} title={c.registered ? undefined : why} aria-label={`Llamar a ${c.name}`} onClick={() => call(c)}>
                  Llamar
                </button>
              </li>
            );
          })}
        </ul>
      </>
    );

  return (
    <div className="menu-pop quick-pop" role="dialog" aria-label="Llamada rápida">
      <strong>Llamada rápida</strong>
      <input className="search" autoFocus value={query} placeholder="Buscar por nombre, extensión o ubicación…" aria-label="Buscar contacto" onChange={(e) => setQuery(e.target.value)} />
      {notice && <div className="msg warn">{notice}{phone?.reg.link && <> · <a href={phone.reg.link}>Abrir dirección segura</a></>}</div>}
      {dialError && <div className="msg error" role="alert">{dialError}</div>}
      {loadError && <div className="msg error" role="alert">{loadError}</div>}
      <div className="quick-list">
        {!dir && !loadError && <div className="muted small" role="status">Cargando directorio…</div>}
        {group('Operadores', users, (c) =>
          c.registered
            ? ['st-online', 'Disponible']
            : [c.online ? 'st-fault' : 'st-offline', c.online ? 'Conectado sin teléfono' : 'Desconectado', c.online ? 'No se puede llamar: está conectado pero sin teléfono registrado.' : 'No se puede llamar: está desconectado.']
        )}
        {group('Intercomunicadores', intercoms, (c) =>
          c.registered ? ['st-online', 'Registrado'] : ['st-offline', 'Sin registro', 'No se puede llamar: el intercomunicador no está registrado.']
        )}
        {empty && <div className="muted small">{query.trim() ? 'Ningún contacto coincide.' : 'No hay contactos para llamar.'}</div>}
      </div>
      {onOpenCalls && (
        <button type="button" className="btn" onClick={() => { onClose(); onOpenCalls(); }}>Abrir Llamadas</button>
      )}
      <NotifyToggle />
    </div>
  );
}
