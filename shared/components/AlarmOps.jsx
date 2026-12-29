import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, fmtDate } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useLive } from '@shared/components/hooks.jsx';
import { useNav } from '@shared/nav.jsx';
import { Modal } from '@shared/components/credentials/common.jsx';
import { Tabs } from '@shared/ManageLayout.jsx';
import { EvIcon, Prio, StatusChip, Due, fmtClock, fmtElapsed, useNow } from '@shared/components/alarmUi.jsx';

const BUILTIN = ['new', 'in_progress', 'on_hold', 'resolved', 'closed'];
const DAILY = 'daily';

/** Réplica de las reglas de transición del servidor (el servidor es quien decide; esto solo arma el menú). */
function transitionOk(from, to) {
  if (from === to.key || from === 'closed' || to.key === 'new') return false;
  if (from === 'new') return true;
  if (to.builtin) return to.acceptedFrom.includes(from) || !BUILTIN.includes(from);
  return !to.acceptedFrom.length || to.acceptedFrom.includes(from);
}

// ---------------------------------------------------------------------------------------------------------------------
// Diálogos
// ---------------------------------------------------------------------------------------------------------------------
function Footer({ onClose, onOk, okText, busy, disabled, danger }) {
  return (
    <>
      <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancelar</button>
      <button type="button" className={`btn ${danger ? 'danger' : 'primary'}`} disabled={busy || disabled} onClick={onOk}>{busy ? 'Enviando…' : okText}</button>
    </>
  );
}

function ForwardDialog({ ev, users, roles, onClose, onSubmit }) {
  const [userIds, setU] = useState([]);
  const [roleIds, setR] = useState([]);
  const [busy, setBusy] = useState(false);
  const tog = (set, id) => set((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  return (
    <Modal
      title={`Reenviar «${ev.alarmName}»`}
      onClose={onClose}
      footer={<Footer onClose={onClose} busy={busy} disabled={!userIds.length && !roleIds.length} okText="Reenviar" onOk={async () => { setBusy(true); await onSubmit({ userIds, roleIds }); setBusy(false); }} />}
    >
      <div className="muted small">Los destinatarios ven la alarma y reciben sus avisos; el dueño no cambia.</div>
      <h4 className="live-title">Usuarios</h4>
      <div className="pick-list short">
        {users.map((u) => (
          <label key={u.id} className="check">
            <input type="checkbox" checked={userIds.includes(u.id)} onChange={() => tog(setU, u.id)} />
            <span className={`dot ${u.connected ? 'st-online' : 'st-offline'}`} title={u.connected ? 'Conectado' : 'Sin conexión'} /> {u.username}
          </label>
        ))}
        {users.length === 0 && <div className="muted">Sin usuarios disponibles.</div>}
      </div>
      {roles.length > 0 && (
        <>
          <h4 className="live-title">Roles</h4>
          <div className="pick-list short">
            {roles.map((r) => (
              <label key={r.id} className="check">
                <input type="checkbox" checked={roleIds.includes(r.id)} onChange={() => tog(setR, r.id)} /> {r.name}
              </label>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}

function TransferDialog({ ev, users, roles, me, onClose, onSubmit }) {
  const [kind, setKind] = useState('user');
  const [userId, setUserId] = useState('');
  const [roleId, setRoleId] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const targets = users.filter((u) => u.id !== me && u.id !== ev.ownerUserId);
  const ok = kind === 'user' ? userId !== '' : roleId !== '';
  return (
    <Modal
      title={`Transferir «${ev.alarmName}»`}
      onClose={onClose}
      footer={
        <Footer
          onClose={onClose}
          busy={busy}
          disabled={!ok}
          okText="Transferir"
          onOk={async () => {
            setBusy(true);
            await onSubmit(kind === 'user' ? { userId: Number(userId), consent, name: users.find((u) => u.id === Number(userId))?.username } : { roleId: Number(roleId) });
            setBusy(false);
          }}
        />
      }
    >
      <div className="seg-row" role="group" aria-label="Destino">
        <button type="button" className={`btn small${kind === 'user' ? ' primary' : ''}`} onClick={() => setKind('user')}>A un usuario</button>
        <button type="button" className={`btn small${kind === 'role' ? ' primary' : ''}`} disabled={roles.length === 0} title={roles.length === 0 ? 'No se pudo cargar la lista de roles' : undefined} onClick={() => { setKind('role'); setConsent(false); }}>A un rol</button>
      </div>
      {kind === 'user' ? (
        <>
          <label>
            Usuario
            <select value={userId} onChange={(e) => setUserId(e.target.value)} autoFocus>
              <option value="">(elegir)</option>
              {targets.map((u) => <option key={u.id} value={u.id}>{u.username}{u.connected ? '' : ' (sin conexión)'}</option>)}
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            Pedir consentimiento (el usuario tiene 15 s para aceptar)
          </label>
        </>
      ) : (
        <>
          <label>
            Rol
            <select value={roleId} onChange={(e) => setRoleId(e.target.value)} autoFocus>
              <option value="">(elegir)</option>
              {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <div className="muted small">La alarma queda sin dueño y visible para todos los usuarios del rol.</div>
        </>
      )}
    </Modal>
  );
}

function HoldDialog({ onClose, onSubmit }) {
  const [n, setN] = useState('15');
  const [unit, setUnit] = useState('min');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const minutes = Math.round(Number(n) * (unit === 'h' ? 60 : 1));
  const ok = Number.isFinite(minutes) && minutes >= 1 && minutes <= 480 * 60;
  return (
    <Modal
      title="Poner en espera"
      onClose={onClose}
      footer={<Footer onClose={onClose} busy={busy} disabled={!ok} okText="Poner en espera" onOk={async () => { setBusy(true); await onSubmit({ status: 'on_hold', holdMinutes: minutes, reason: reason.trim() || undefined }); setBusy(false); }} />}
    >
      <div className="inline-fields">
        <label>Duración<input type="number" min="1" value={n} onChange={(e) => setN(e.target.value)} autoFocus /></label>
        <label>
          Unidad
          <select value={unit} onChange={(e) => setUnit(e.target.value)}>
            <option value="min">Minutos</option>
            <option value="h">Horas</option>
          </select>
        </label>
      </div>
      <label>Motivo (opcional)<input maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <div className="muted small">Al terminar la espera la alarma vuelve al estado anterior.</div>
    </Modal>
  );
}

function ReasonDialog({ title, text, okText, onClose, onSubmit }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={<Footer onClose={onClose} busy={busy} danger disabled={!reason.trim()} okText={okText} onOk={async () => { setBusy(true); await onSubmit(reason.trim()); setBusy(false); }} />}
    >
      <div className="msg warn">{text}</div>
      <label>Motivo (obligatorio)<textarea rows={3} maxLength={500} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></label>
    </Modal>
  );
}

const toLocalInput = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

function ReminderDialog({ cur, onClose, onSave, onRemove }) {
  const [message, setMessage] = useState(cur?.message ?? '');
  const [mode, setMode] = useState(cur?.mode ?? 'once');
  const [at, setAt] = useState(() => toLocalInput(cur?.at && Date.parse(cur.at) > Date.now() ? new Date(cur.at) : new Date(Date.now() + 15 * 60000)));
  const [every, setEvery] = useState(String(cur?.everyMinutes ?? 30));
  const [time, setTime] = useState(cur?.time ?? '09:00');
  const [busy, setBusy] = useState(false);
  const body = () => ({ message: message.trim(), mode, ...(mode === 'once' ? { at: new Date(at).toISOString() } : mode === 'interval' ? { everyMinutes: Number(every) } : { time }) });
  const ok = message.trim() && (mode !== 'once' || Number.isFinite(Date.parse(at))) && (mode !== 'interval' || Number(every) >= 1) && (mode !== DAILY || /^\d\d:\d\d$/.test(time));
  return (
    <Modal
      title={cur ? 'Editar recordatorio' : 'Programar recordatorio'}
      onClose={onClose}
      footer={
        <>
          {cur && <button type="button" className="btn danger" disabled={busy} onClick={async () => { setBusy(true); await onRemove(); setBusy(false); }}>Quitar</button>}
          <span className="grow" />
          <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancelar</button>
          <button type="button" className="btn primary" disabled={busy || !ok} onClick={async () => { setBusy(true); await onSave(body()); setBusy(false); }}>Guardar</button>
        </>
      }
    >
      <label>Mensaje<input maxLength={300} autoFocus value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Qué hay que recordar" /></label>
      <label>
        Repetición
        <select value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="once">Una sola vez</option>
          <option value="interval">Cada cierto tiempo</option>
          <option value="daily">Todos los días a una hora</option>
        </select>
      </label>
      {mode === 'once' && <label>Fecha y hora<input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></label>}
      {mode === 'interval' && <label>Cada (minutos, 1 a 1440)<input type="number" min="1" max="1440" value={every} onChange={(e) => setEvery(e.target.value)} /></label>}
      {mode === 'daily' && <label>Hora<input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>}
    </Modal>
  );
}

function LinkDialog({ ev, linkedIds, onClose, onLink }) {
  const [tab, setTab] = useState('Buscar');
  const [q, setQ] = useState('');
  const [all, setAll] = useState([]);
  const [win, setWin] = useState('day');
  const [similar, setSimilar] = useState([]);
  const [busyId, setBusyId] = useState(null);
  useEffect(() => {
    Promise.all([
      api.get('/api/alarm-events/active', { silent: true }).catch(() => []),
      api.get('/api/alarm-events/history?limit=200', { silent: true }).catch(() => []),
    ]).then(([a, h]) => {
      const m = new Map();
      for (const e of [...a, ...h]) m.set(e.id, e);
      setAll([...m.values()].sort((x, y) => y.id - x.id));
    });
  }, []);
  useEffect(() => {
    if (tab !== 'Similares') return;
    api.get(`/api/alarm-events/${ev.id}/similar?window=${win}`, { silent: true }).then(setSimilar).catch(() => setSimilar([]));
  }, [tab, win, ev.id]);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return all.filter((e) => e.id !== ev.id && (!t || `#${e.id} ${e.alarmName}`.toLowerCase().includes(t))).slice(0, 80);
  }, [all, q, ev.id]);
  const row = (e) => (
    <div key={e.id} className="pick-item static">
      <EvIcon ev={e} size={18} />
      <span className="pick-name">#{e.id} · {e.alarmName}</span>
      <span className="muted small">{fmtDate(e.activatedAt)}</span>
      {linkedIds.includes(e.id) ? (
        <span className="muted small">Vinculada</span>
      ) : (
        <button type="button" className="btn small" disabled={busyId === e.id} onClick={async () => { setBusyId(e.id); await onLink(e.id); setBusyId(null); }}>Vincular</button>
      )}
    </div>
  );
  return (
    <Modal title="Vincular alarmas" wide onClose={onClose} footer={<button type="button" className="btn" onClick={onClose}>Cerrar</button>}>
      <Tabs tabs={['Buscar', 'Similares']} value={tab} onChange={setTab} />
      {tab === 'Buscar' ? (
        <>
          <input className="search" autoFocus placeholder="Buscar por número o nombre (activas e historial)…" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="pick-list">{list.map(row)}{list.length === 0 && <div className="muted pad">Sin resultados.</div>}</div>
        </>
      ) : (
        <>
          <label>
            Ventana de tiempo (alrededor de la activación)
            <select value={win} onChange={(e) => setWin(e.target.value)}>
              <option value="hour">1 hora</option>
              <option value="day">1 día</option>
              <option value="week">1 semana</option>
              <option value="month">1 mes</option>
            </select>
          </label>
          <div className="muted small">Alarmas del mismo tipo o del mismo dispositivo.</div>
          <div className="pick-list">{similar.map(row)}{similar.length === 0 && <div className="muted pad">No hay alarmas similares en esa ventana.</div>}</div>
        </>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Exportar incidente
// ---------------------------------------------------------------------------------------------------------------------
const EXPORT_FORMATS = [
  ['pdf', 'PDF', 'Documento listo para imprimir o archivar.'],
  ['html', 'HTML', 'Página autocontenida, se abre en cualquier navegador.'],
  ['xml', 'XML', 'Datos estructurados del incidente (para integraciones).'],
  ['zip', 'ZIP con todo', 'Paquete con incident.xml, incident.pdf e incident.html.'],
];

/** Descarga el incidente en el formato elegido (mismo patrón de descarga que los informes: api.file + <a download>). */
export function ExportDialog({ ev, onClose }) {
  const [format, setFormat] = useState('pdf');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  async function download() {
    setBusy(true);
    setError('');
    setDone('');
    try {
      const { blob, filename } = await api.file(`/api/alarm-events/${ev.id}/export?format=${format}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename && filename !== 'informe' ? filename : `incidente-${ev.id}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setDone(`Se descargó ${a.download}.`);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={`Exportar incidente #${ev.id}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>Cerrar</button>
          <button type="button" className="btn primary" disabled={busy} onClick={download}>{busy ? 'Generando…' : 'Exportar'}</button>
        </>
      }
    >
      <div className="muted small">«{ev.alarmName}». El archivo incluye datos, estados, dueños, bitácora, procedimiento, vínculos y subincidentes.</div>
      <div className="export-formats" role="radiogroup" aria-label="Formato">
        {EXPORT_FORMATS.map(([k, l, d]) => (
          <label key={k} className={`export-opt${format === k ? ' sel' : ''}`}>
            <input type="radio" name="export-format" checked={format === k} onChange={() => setFormat(k)} />
            <span><strong>{l}</strong><span className="muted small"> · {d}</span></span>
          </label>
        ))}
      </div>
      {error && <div className="msg error" role="alert">{error}</div>}
      {done && <div className="msg ok" role="status">{done}</div>}
    </Modal>
  );
}

/** Dialogo para agregar un subincidente (alarma simple) a un incidente colaborativo. */
function SubIncidentDialog({ ev, onClose, onSubmit }) {
  const [alarms, setAlarms] = useState(null);
  const [alarmId, setAlarmId] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .get('/api/alarms', { silent: true })
      .catch(() => api.get('/api/alarms/manual', { silent: true }))
      .then((l) => setAlarms((l ?? []).filter((a) => a.kind !== 'collaborative' && a.enabled !== false && a.id !== ev.alarmId)))
      .catch(() => setAlarms([]));
  }, [ev.alarmId]);
  return (
    <Modal
      title={`Agregar subincidente a «${ev.alarmName}»`}
      onClose={onClose}
      footer={<Footer onClose={onClose} busy={busy} disabled={alarmId === ''} okText="Agregar" onOk={async () => { setBusy(true); await onSubmit(Number(alarmId)); setBusy(false); }} />}
    >
      <label>
        Alarma (solo simples)
        <select value={alarmId} onChange={(e) => setAlarmId(e.target.value)} autoFocus disabled={!alarms}>
          <option value="">{alarms ? '(elegir)' : 'Cargando…'}</option>
          {(alarms ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>
      {alarms && alarms.length === 0 && <div className="muted small">No hay alarmas simples disponibles.</div>}
      <div className="muted small">El subincidente se crea con los destinatarios, el procedimiento y los tiempos de su propia alarma.</div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Barra de acciones
// ---------------------------------------------------------------------------------------------------------------------
function WaitBanner({ wait }) {
  const now = useNow(250);
  const secs = Math.max(0, Math.ceil((Date.parse(wait.expiresAt) - now) / 1000));
  return <div className="msg warn" role="status">Esperando respuesta de {wait.who}… {secs} s</div>;
}

/**
 * Acciones de operación del incidente según privilegios y estado: tomar, forzar toma, liberar, reenviar, transferir,
 * cambiar de estado, recordatorio y vincular. `reload()` vuelve a pedir el contexto; los errores van a `onError`.
 */
export function OpsBar({ ev, ctx, reload, onError }) {
  const { user, hasPrivilege, canOperate } = useAuth();
  const operate = canOperate('alarms');
  const [dlg, setDlg] = useState(null);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(null);
  const [states, setStates] = useState([]);
  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const menuRef = useRef(null);
  const closed = ev.state === 'closed';
  const mine = ev.ownerUserId === user.id;
  const owned = ev.ownerUserId != null;
  const myRoleIds = users.find((u) => u.id === user.id)?.roleIds ?? [];
  const isAdmin = !!user.roles?.includes('Administrador');

  useEffect(() => {
    api.get('/api/incident-states', { silent: true }).then(setStates).catch(() => setStates([]));
    api.get('/api/alarm-events/assignees', { silent: true }).then(setUsers).catch(() => setUsers([]));
    api.get('/api/roles', { silent: true }).then((r) => setRoles(r.map((x) => ({ id: x.id, name: x.name })))).catch(() => setRoles([]));
  }, []);
  useLive(['config:changed'], (m) => {
    if (m?.module === 'alarms' && m.entity === 'incident_state') api.get('/api/incident-states', { silent: true }).then(setStates).catch(() => {});
  });
  useLive(['ownership:result'], (m) => {
    if (m?.eventId === ev.id) {
      setWait(null);
      reload();
    }
  });
  useEffect(() => {
    if (!wait) return undefined;
    const t = setTimeout(() => setWait(null), Math.max(0, Date.parse(wait.expiresAt) - Date.now()) + 2500);
    return () => clearTimeout(t);
  }, [wait]);
  useEffect(() => {
    if (!menu) return undefined;
    const away = (e) => !menuRef.current?.contains(e.target) && setMenu(false);
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [menu]);

  // Ejecuta una acción mostrando el error en la tarjeta; devuelve el resultado (o undefined si falló).
  const run = useCallback(
    async (fn) => {
      setBusy(true);
      onError('');
      try {
        const r = await fn();
        await reload();
        return { ok: true, data: r };
      } catch (e) {
        onError(e.message);
        await reload();
        return { ok: false, error: e };
      } finally {
        setBusy(false);
      }
    },
    [onError, reload]
  );

  const post = (path, body = {}) => api.post(`/api/alarm-events/${ev.id}/${path}`, body);
  const afterOwnership = (r, who) => {
    if (r?.requestId) setWait({ expiresAt: r.expiresAt, who });
  };

  const take = async (force) => {
    const r = await run(() => post('take', force ? { force: true } : {}));
    if (r.ok) afterOwnership(r.data, ev.ownerName ?? 'el dueño');
  };
  const release = () => run(() => post('release'));

  async function changeStatus(body, { retryForce = null } = {}) {
    const r = await run(() => post('status', body));
    if (r.ok) return setDlg(null);
    const code = r.error?.code;
    if (retryForce && (code === 'PROCEDURE_INCOMPLETE' || code === 'TOO_EARLY') && hasPrivilege('force_resolve')) {
      onError('');
      return setDlg({ type: 'force-resolve', code });
    }
    setDlg(null);
  }
  const pickStatus = (s) => {
    setMenu(false);
    if (s.key === 'on_hold') return setDlg({ type: 'hold' });
    if (s.key === 'closed') return ev.status === 'resolved' ? changeStatus({ status: 'closed' }) : setDlg({ type: 'force-close' });
    if (s.key === 'resolved') return changeStatus({ status: 'resolved' }, { retryForce: true });
    return changeStatus({ status: s.key });
  };

  const targets = states.filter((s) => {
    if (s.key === 'closed') return ev.status === 'resolved' || hasPrivilege('force_close');
    if (s.key === 'on_hold' && !hasPrivilege('hold')) return false;
    if (!transitionOk(ev.status, s)) return false;
    return isAdmin || !s.allowedRoles || s.allowedRoles.some((r) => myRoleIds.includes(r));
  });

  const canExport = hasPrivilege('export_incident');
  const exportBtn = canExport && <button type="button" className="btn" onClick={() => setDlg({ type: 'export' })}>Exportar incidente…</button>;
  if (closed) {
    // Un incidente cerrado ya no se opera, pero sigue pudiéndose exportar.
    return canExport ? (
      <div className="ops-bar">
        <div className="ops-row">{exportBtn}</div>
        {dlg?.type === 'export' && <ExportDialog ev={ev} onClose={() => setDlg(null)} />}
      </div>
    ) : null;
  }
  const can = operate && !busy;
  const linkedIds = (ctx.links ?? []).map((l) => l.id);
  return (
    <div className="ops-bar">
      {wait && <WaitBanner wait={wait} />}
      {ctx.pendingRequest && !wait && (
        <div className="msg warn" role="status">
          Solicitud de {ctx.pendingRequest.kind === 'take' ? 'toma' : 'transferencia'} pendiente de {ctx.pendingRequest.kind === 'take' ? ctx.pendingRequest.from?.username : ctx.pendingRequest.to?.username}.
        </div>
      )}
      <div className="ops-row">
        {!owned && hasPrivilege('take') && <button type="button" className="btn primary" disabled={!can} onClick={() => take(false)}>Tomar</button>}
        {owned && !mine && hasPrivilege('take') && !wait && <button type="button" className="btn" disabled={!can || !!ctx.pendingRequest} title="Se le pide al dueño que acepte (15 s)" onClick={() => take(false)}>Solicitar toma</button>}
        {owned && !mine && hasPrivilege('take_override') && (
          <button type="button" className="btn danger" disabled={!can} onClick={() => window.confirm(`¿Quitarle la alarma a ${ev.ownerName} sin pedirle consentimiento?`) && take(true)}>Forzar toma</button>
        )}
        {owned && (mine || hasPrivilege('release_override')) && <button type="button" className="btn" disabled={!can} onClick={release}>Liberar</button>}
        {hasPrivilege('forward') && <button type="button" className="btn" disabled={!can} onClick={() => setDlg({ type: 'forward' })}>Reenviar</button>}
        {hasPrivilege('transfer') && <button type="button" className="btn" disabled={!can} onClick={() => setDlg({ type: 'transfer' })}>Transferir</button>}
        <span className="menu-wrap" ref={menuRef}>
          <button type="button" className="btn" disabled={!can || targets.length === 0} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)}>Cambiar estado ▾</button>
          {menu && (
            <div className="menu-pop" role="menu">
              {targets.map((s) => (
                <button key={s.key} type="button" role="menuitem" className="door-menu-item" onClick={() => pickStatus(s)}>
                  <span className="st-chip-dot" style={{ background: s.color }} /> {s.name}
                </button>
              ))}
            </div>
          )}
        </span>
        {hasPrivilege('reminders') && <button type="button" className="btn" disabled={!can} onClick={() => setDlg({ type: 'reminder' })}>{ctx.reminder ? 'Recordatorio…' : 'Recordatorio'}</button>}
        {hasPrivilege('link') && <button type="button" className="btn" disabled={!can} onClick={() => setDlg({ type: 'link' })}>Vincular</button>}
        {exportBtn}
      </div>
      {dlg?.type === 'export' && <ExportDialog ev={ev} onClose={() => setDlg(null)} />}

      {dlg?.type === 'forward' && (
        <ForwardDialog
          ev={ev}
          users={users.filter((u) => u.id !== user.id)}
          roles={roles}
          onClose={() => setDlg(null)}
          onSubmit={async (b) => {
            const r = await run(() => post('forward', b));
            if (r.ok) setDlg(null);
          }}
        />
      )}
      {dlg?.type === 'transfer' && (
        <TransferDialog
          ev={ev}
          users={users}
          roles={roles}
          me={user.id}
          onClose={() => setDlg(null)}
          onSubmit={async ({ name, ...b }) => {
            const r = await run(() => post('transfer', b));
            if (r.ok) {
              setDlg(null);
              afterOwnership(r.data, name ?? 'el usuario');
            }
          }}
        />
      )}
      {dlg?.type === 'hold' && <HoldDialog onClose={() => setDlg(null)} onSubmit={(b) => changeStatus(b)} />}
      {dlg?.type === 'force-resolve' && (
        <ReasonDialog
          title="Forzar la resolución"
          text={dlg.code === 'TOO_EARLY' ? 'Todavía no pasó el tiempo mínimo de resolución. Puede resolverla igual indicando el motivo.' : 'El procedimiento no está completo. Puede resolverla igual indicando el motivo.'}
          okText="Resolver igual"
          onClose={() => setDlg(null)}
          onSubmit={(reason) => changeStatus({ status: 'resolved', force: true, reason })}
        />
      )}
      {dlg?.type === 'force-close' && (
        <ReasonDialog
          title="Cerrar sin resolver"
          text="La alarma no está resuelta. Puede cerrarla igual indicando el motivo."
          okText="Cerrar igual"
          onClose={() => setDlg(null)}
          onSubmit={(reason) => changeStatus({ status: 'closed', force: true, reason })}
        />
      )}
      {dlg?.type === 'reminder' && (
        <ReminderDialog
          cur={ctx.reminder}
          onClose={() => setDlg(null)}
          onSave={async (b) => {
            const r = await run(() => api.put(`/api/alarm-events/${ev.id}/reminder`, b));
            if (r.ok) setDlg(null);
          }}
          onRemove={async () => {
            const r = await run(() => api.del(`/api/alarm-events/${ev.id}/reminder`));
            if (r.ok) setDlg(null);
          }}
        />
      )}
      {dlg?.type === 'link' && (
        <LinkDialog ev={ev} linkedIds={linkedIds} onClose={() => setDlg(null)} onLink={(id) => run(() => api.post(`/api/alarm-events/${ev.id}/links/${id}`, {}))} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Datos de estado, dueño y tiempos (dentro de la tarjeta)
// ---------------------------------------------------------------------------------------------------------------------
export function StatusFields({ ev }) {
  const now = useNow(1000);
  const navigate = useNav();
  const resolved = ev.status === 'resolved' || ev.state === 'closed';
  const responded = ev.status !== 'new';
  const minLeft = ev.resolutionMinAt ? Date.parse(ev.resolutionMinAt) - now : 0;
  return (
    <>
      {ev.kind === 'collaborative' && <div><span className="badge-collab">Colaborativo</span></div>}
      {ev.parent && (
        <div>
          <span className="muted">Parte de:</span>{' '}
          <button type="button" className="linklike" onClick={() => navigate(`/alarm:${ev.parent.id}`)}>#{ev.parent.id} · {ev.parent.alarmName}</button>
        </div>
      )}
      <div><span className="muted">Estado:</span> <StatusChip ev={ev} /> {ev.categoryName && <span className="muted small">· {ev.categoryName}</span>}</div>
      <div>
        <span className="muted">Dueño:</span> {ev.ownerName ? <strong>{ev.ownerName}</strong> : <span className="muted">Sin dueño</span>}
        {ev.ownerName && ev.ownerSince && <span className="muted small"> · desde hace {fmtElapsed(ev.ownerSince, now)}</span>}
      </div>
      <div><span className="muted">Transcurrido:</span> {ev.state === 'closed' ? '—' : fmtElapsed(ev.activatedAt, now)}</div>
      {ev.responseDueAt && (
        <div>
          <span className="muted">Respuesta:</span>{' '}
          {responded && ev.responseAt ? <span className={ev.responseOverdue ? 'due over' : 'muted'}>{ev.responseOverdue ? 'Respondida fuera de plazo' : `Respondida en ${fmtElapsed(ev.activatedAt, Date.parse(ev.responseAt))}`}</span> : <Due dueAt={ev.responseDueAt} overdue={ev.responseOverdue} now={now} />}
        </div>
      )}
      {ev.resolutionDueAt && (
        <div>
          <span className="muted">Resolución (máx.):</span>{' '}
          <Due dueAt={ev.resolutionDueAt} overdue={ev.resolutionOverdue} done={resolved} now={now} />
        </div>
      )}
      {ev.resolutionMinAt && !resolved && minLeft > 0 && <div><span className="muted">Se puede resolver en:</span> <span className="due">{fmtClock(minLeft)}</span></div>}
      {ev.status === 'on_hold' && ev.holdUntil && <div><span className="muted">En espera, vuelve en:</span> <span className="due">{fmtClock(Math.max(0, Date.parse(ev.holdUntil) - now))}</span></div>}
      {ev.resolvedAt && <div><span className="muted">Resuelta:</span> {ev.resolvedBy ?? '—'} · {fmtDate(ev.resolvedAt)}{ev.resolveReason ? ` (${ev.resolveReason})` : ''}</div>}
      {ev.closeReason && <div><span className="muted">Motivo de cierre:</span> {ev.closeReason}</div>}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Paneles: destinatarios, vínculos, recordatorio y bitácora
// ---------------------------------------------------------------------------------------------------------------------
export function OpsPanels({ ev, ctx, reload, onError }) {
  const navigate = useNav();
  const { user, hasPrivilege, canOperate } = useAuth();
  const closed = ev.state === 'closed';
  const [subDlg, setSubDlg] = useState(false);
  const [stateNames, setStateNames] = useState({});
  const collab = ev.kind === 'collaborative';
  const children = ev.children ?? [];
  const canAddSub = collab && !closed && canOperate('alarms') && (ev.ownerUserId === user.id || hasPrivilege('alarm_manual_trigger'));
  useEffect(() => {
    if (!collab) return;
    api.get('/api/incident-states', { silent: true }).then((l) => setStateNames(Object.fromEntries(l.map((s) => [s.key, { name: s.name, color: s.color }])))).catch(() => {});
  }, [collab]);
  const rec = ctx.recipients ?? [];
  const links = ctx.links ?? [];
  const log = ctx.eventLog ?? [];
  const rem = ctx.reminder;
  const VIA = { dispatch: 'automático', forward: 'reenvío', transfer: 'transferencia' };

  async function unlink(id) {
    try {
      await api.del(`/api/alarm-events/${ev.id}/links/${id}`);
      onError('');
    } catch (e) {
      onError(e.message);
    }
    reload();
  }
  const MODE = { once: 'una vez', interval: 'cada intervalo', daily: 'todos los días' };
  return (
    <>
      {collab && (
        <section className="alarm-card ops-panel">
          <h4 className="live-title">Subincidentes</h4>
          {children.length === 0 ? (
            <div className="muted small">Sin subincidentes.</div>
          ) : (
            <ul className="plain-list">
              {children.map((c) => {
                const st = stateNames[c.status];
                return (
                  <li key={c.id} className="link-row">
                    <Prio p={c.priority} />
                    <button type="button" className="linklike" onClick={() => navigate(`/alarm:${c.id}`)}>#{c.id} · {c.alarmName}</button>
                    <span className="st-chip" style={st?.color ? { borderColor: st.color, color: st.color, background: `${st.color}22` } : undefined}>{st?.name ?? c.status}</span>
                    <span className="muted small">{c.ownerName ? `Dueño: ${c.ownerName}` : 'Sin dueño'}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {canAddSub && <div><button type="button" className="btn small" onClick={() => setSubDlg(true)}>Agregar subincidente</button></div>}
          <div className="muted small">Cambiar el estado del incidente colaborativo se propaga a los subincidentes abiertos, y viceversa.</div>
          {subDlg && (
            <SubIncidentDialog
              ev={ev}
              onClose={() => setSubDlg(false)}
              onSubmit={async (alarmId) => {
                try {
                  await api.post(`/api/alarm-events/${ev.id}/sub-events`, { alarmId });
                  onError('');
                  setSubDlg(false);
                } catch (e) {
                  onError(e.message);
                  setSubDlg(false);
                }
                reload();
              }}
            />
          )}
        </section>
      )}

      <section className="alarm-card ops-panel">
        <h4 className="live-title">Destinatarios</h4>
        {ev.visibleAll && rec.length === 0 ? (
          <div className="muted small">Visible para todos los usuarios con acceso a Alarmas.</div>
        ) : rec.length === 0 ? (
          <div className="muted small">Sin destinatarios (solo el dueño y quienes ven todas las alarmas).</div>
        ) : (
          <ul className="plain-list">
            {rec.map((r) => (
              <li key={r.id}>
                <strong>{r.username ?? `Rol ${r.roleName}`}</strong> <span className="muted small">· {VIA[r.via] ?? r.via}{r.addedBy ? ` por ${r.addedBy}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="alarm-card ops-panel">
        <h4 className="live-title">Alarmas vinculadas</h4>
        {links.length === 0 ? (
          <div className="muted small">Sin vínculos.</div>
        ) : (
          <ul className="plain-list">
            {links.map((l) => (
              <li key={l.id} className="link-row">
                <Prio p={l.priority} />
                <button type="button" className="linklike" onClick={() => navigate(`/alarm:${l.id}`)}>#{l.id} · {l.alarmName}</button>
                <span className="muted small">{l.statusName}</span>
                {!closed && hasPrivilege('link') && canOperate('alarms') && <button type="button" className="btn small flat" title="Desvincular" onClick={() => unlink(l.id)}>✕</button>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="alarm-card ops-panel">
        <h4 className="live-title">Recordatorio</h4>
        {!rem ? (
          <div className="muted small">Sin recordatorio.</div>
        ) : (
          <div className="alarm-fields">
            <div>{rem.message}</div>
            <div className="muted small">
              {MODE[rem.mode]}{rem.mode === 'interval' ? ` (${rem.everyMinutes} min)` : rem.mode === 'daily' ? ` (${rem.time})` : ''} · {rem.active && rem.nextAt ? `próximo: ${fmtDate(rem.nextAt)}` : 'ya se cumplió'} · por {rem.createdBy}
            </div>
          </div>
        )}
      </section>

      <section className="alarm-card ops-panel">
        <h4 className="live-title">Bitácora del evento</h4>
        {log.length === 0 ? (
          <div className="muted small">Sin registros.</div>
        ) : (
          <ul className="plain-list log-list">
            {[...log].reverse().map((l) => (
              <li key={l.id}>
                <span className="muted small nowrap">{fmtDate(l.at)}</span>
                <div>{l.text}{l.by ? <span className="muted small"> · {l.by}</span> : null}</div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
