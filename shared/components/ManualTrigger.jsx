import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useNav } from '@shared/nav.jsx';
import { useConfigSync } from '@shared/components/useConfigSync.jsx';
import { Modal } from '@shared/components/credentials/common.jsx';
import { IconAlarm } from '@shared/icons.jsx';
import { useDevices } from '@shared/components/hooks.jsx';
import { EvIcon, Prio } from '@shared/components/alarmUi.jsx';

const Ctx = createContext({ available: false, open: () => {} });
export const useManualTrigger = () => useContext(Ctx);

/**
 * Activación manual de alarmas: proveedor con la lista de alarmas disponibles (/api/alarms/manual, solo con el privilegio
 * alarm_manual_trigger) y el diálogo. `open({ deviceId?, mapId?, alarmId? })` lo abre con datos precargados.
 */
export function ManualTriggerProvider({ children }) {
  const { user, hasPrivilege } = useAuth();
  const allowed = !!user && hasPrivilege('alarm_manual_trigger');
  const [list, setList] = useState([]);
  const [dlg, setDlg] = useState(null); // preset
  const [toast, setToast] = useState(null);

  const load = useCallback(() => {
    if (!allowed) return setList([]);
    api.get('/api/alarms/manual', { silent: true }).then(setList).catch(() => setList([]));
  }, [allowed]);
  useEffect(load, [load]);
  useConfigSync(['alarms'], load);

  const value = useMemo(() => ({ available: allowed && list.length > 0, open: (preset = {}) => setDlg(preset) }), [allowed, list.length]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {dlg && (
        <ManualTriggerDialog
          alarms={list}
          preset={dlg}
          onClose={() => setDlg(null)}
          onDone={(ev, name) => {
            setDlg(null);
            setToast({ text: `Alarma «${name}» activada (#${ev.id}).` });
            setTimeout(() => setToast(null), 5000);
          }}
        />
      )}
      {toast && <div className="msg ok door-flash" role="status">{toast.text}</div>}
    </Ctx.Provider>
  );
}

/** Botón "Activar alarma" de la barra superior (solo si el usuario puede y hay alarmas manuales). */
export function ManualTriggerButton() {
  const { available, open } = useManualTrigger();
  if (!available) return null;
  return (
    <button type="button" className="btn danger" onClick={() => open({})} title="Activar una alarma manualmente">
      <IconAlarm width={16} height={16} /> Activar alarma
    </button>
  );
}

function ManualTriggerDialog({ alarms, preset, onClose, onDone }) {
  const navigate = useNav();
  const { can } = useAuth();
  const { devices } = useDevices();
  const [q, setQ] = useState('');
  const [selId, setSelId] = useState(preset.alarmId ?? null);
  const [comment, setComment] = useState('');
  const [deviceId, setDeviceId] = useState(preset.deviceId ?? '');
  const [mapId, setMapId] = useState(preset.mapId ?? '');
  const [maps, setMaps] = useState([]);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/api/maps', { silent: true }).then(setMaps).catch(() => setMaps([]));
  }, []);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return alarms.filter((a) => !t || `${a.name} ${a.category ?? ''}`.toLowerCase().includes(t));
  }, [alarms, q]);
  const sel = alarms.find((a) => a.id === selId) ?? null;
  const dev = devices.find((d) => d.id === Number(deviceId));

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const body = { comment: comment.trim() || undefined };
      if (deviceId !== '') body.deviceId = Number(deviceId);
      if (mapId !== '') body.mapId = Number(mapId);
      const ev = await api.post(`/api/alarms/${sel.id}/trigger`, body);
      onDone(ev, sel.name);
      if (can('alarms', 'read')) navigate(`/alarm:${ev.id}`);
    } catch (e) {
      setError(e.message);
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Activar alarma"
      wide
      onClose={busy ? undefined : onClose}
      footer={
        confirm ? (
          <>
            <span className="grow">¿Activar la alarma «{sel?.name}»{dev ? ` en ${dev.name}` : ''}?</span>
            <button type="button" className="btn" disabled={busy} onClick={() => setConfirm(false)}>Volver</button>
            <button type="button" className="btn danger" disabled={busy} onClick={submit}>{busy ? 'Activando…' : 'Confirmar y activar'}</button>
          </>
        ) : (
          <>
            <button type="button" className="btn" onClick={onClose}>Cancelar</button>
            <button type="button" className="btn primary" disabled={!sel} onClick={() => setConfirm(true)}>Activar…</button>
          </>
        )
      }
    >
      <input className="search" autoFocus placeholder="Buscar alarma por nombre o categoría…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar alarma" />
      <div className="pick-list" role="listbox" aria-label="Alarmas disponibles">
        {shown.map((a) => (
          <button key={a.id} type="button" role="option" aria-selected={a.id === selId} className={`pick-item${a.id === selId ? ' sel' : ''}`} onClick={() => setSelId(a.id)}>
            <EvIcon ev={a} size={20} />
            <span className="pick-name">{a.name}</span>
            {a.category && <span className="muted small">{a.category}</span>}
            <Prio p={a.priority} />
          </button>
        ))}
        {shown.length === 0 && <div className="muted pad">Ninguna alarma coincide.</div>}
      </div>
      <label>
        Comentario (opcional)
        <textarea rows={2} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Qué ocurre o por qué se activa" />
      </label>
      <div className="inline-fields">
        <label>
          Dispositivo de origen (opcional)
          <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
            <option value="">(ninguno)</option>
            {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label>
          Mapa de origen (opcional)
          <select value={mapId} onChange={(e) => setMapId(e.target.value)} disabled={maps.length === 0}>
            <option value="">(ninguno)</option>
            {maps.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
      </div>
      {error && <div className="msg error" role="alert">{error}</div>}
    </Modal>
  );
}
