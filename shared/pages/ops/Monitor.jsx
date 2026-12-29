import { useEffect, useMemo, useState } from 'react';
import { DeviceIcon, deviceIconName } from '@shared/deviceIcons.jsx';
import ManageLayout from '@shared/ManageLayout.jsx';
import { api, fmtDate } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useDevices, StatusDot, STATUS_LABEL } from '@shared/components/hooks.jsx';
import { describeHealth } from '@shared/eventDetail.js';
import { DeviceCardEvents } from '@shared/components/CardEvents.jsx';
import LiveSidePanel from '@shared/components/LiveSidePanel.jsx';
import { useManualTrigger } from '@shared/components/ManualTrigger.jsx';

const CATEGORY_LABEL = { access: 'Control de acceso', generic: 'Genérico' };
const FILTERS = [
  ['all', 'Todos los estados'],
  ['alarm', 'En alarma'],
  ['fault', 'Con falla'],
  ['offline', 'Sin conexión'],
  ['online', 'En línea'],
  ['unknown', 'Desconocidos'],
];
const fullJson = (v) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v));

export default function Monitor() {
  const { canOperate, moduleEnabled } = useAuth();
  const manual = useManualTrigger();
  const operate = canOperate('monitor');
  const { devices } = useDevices();
  const [filter, setFilter] = useState('all');
  const [groupFilter, setGroupFilter] = useState('all'); // 'all' | 'none' | id de grupo
  const [selId, setSelId] = useState(null);
  const [history, setHistory] = useState([]);
  const [msg, setMsg] = useState(null);

  // Agrupados: primero los grupos por nombre y al final "Sin grupo" (los encabezados salen de ManageLayout.groupBy).
  const groupOptions = useMemo(() => {
    const m = new Map();
    for (const d of devices) if (d.groupId != null) m.set(d.groupId, d.groupName ?? `#${d.groupId}`);
    return [...m].sort((a, b) => a[1].localeCompare(b[1], 'es'));
  }, [devices]);
  const items = useMemo(
    () =>
      devices
        .filter((d) => filter === 'all' || (d.status ?? 'unknown') === filter)
        .filter((d) => groupFilter === 'all' || (groupFilter === 'none' ? d.groupId == null : String(d.groupId) === groupFilter))
        .sort((a, b) => {
          if ((a.groupId == null) !== (b.groupId == null)) return a.groupId == null ? 1 : -1;
          return (a.groupName ?? '').localeCompare(b.groupName ?? '', 'es') || a.name.localeCompare(b.name, 'es');
        }),
    [devices, filter, groupFilter]
  );
  const selected = devices.find((d) => d.id === selId) ?? null;
  const counts = useMemo(() => {
    const c = { alarm: 0, fault: 0, offline: 0 };
    for (const d of devices) if (d.status in c) c[d.status]++;
    return c;
  }, [devices]);

  // El historial solo cambia con un cambio de estado o un reconocimiento (los keep-alive no generan filas).
  useEffect(() => {
    if (selId == null) {
      setHistory([]);
      return undefined;
    }
    let cancelled = false;
    api
      .get(`/api/devices/${selId}/history?limit=50`)
      .then((rows) => !cancelled && setHistory(rows))
      .catch(() => !cancelled && setHistory([]));
    return () => {
      cancelled = true;
    };
  }, [selId, selected?.status, selected?.ackAt]);

  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 5000);
  };

  async function ack() {
    try {
      await api.post(`/api/devices/${selected.id}/ack`);
      flash('ok', 'Alarma reconocida.');
    } catch (e) {
      flash('error', e.message);
    }
  }

  const canAck = operate && selected && (selected.status === 'alarm' || selected.status === 'fault');

  return (
    <ManageLayout
      title="Dispositivos"
      items={items}
      selectedId={selId}
      onSelect={(d) => {
        setSelId(d.id);
        setMsg(null);
      }}
      groupBy={(d) => d.groupName ?? 'Sin grupo'}
      searchText={(d) => `${d.name} ${d.type} ${d.location} ${CATEGORY_LABEL[d.category] ?? ''} ${STATUS_LABEL[d.status] ?? ''}`}
      renderItem={(d) => (
        <>
          <StatusDot status={d.status ?? 'unknown'} /> <span className="cam-ico inherit"><DeviceIcon name={deviceIconName(d)} size={16} /></span>{d.name}
          <span className="muted small"> {d.location}</span>
        </>
      )}
      message={msg}
      aside={moduleEnabled('access') || moduleEnabled('alarms') ? <LiveSidePanel /> : null}
      actions={
        <>
          <select className="filter-select" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filtrar por estado">
            {FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select className="filter-select" value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)} aria-label="Filtrar por grupo">
            <option value="all">Todos los grupos</option>
            <option value="none">Sin grupo</option>
            {groupOptions.map(([id, name]) => <option key={id} value={String(id)}>{name}</option>)}
          </select>
          <span className="sep" />
          <span className="legend"><span className="dot st-alarm" /> {counts.alarm}</span>
          <span className="legend"><span className="dot st-fault" /> {counts.fault}</span>
          <span className="legend"><span className="dot st-offline" /> {counts.offline}</span>
          <span className="sep" />
          <button className="btn primary" disabled={!canAck} onClick={ack} title={operate ? '' : 'Su usuario no puede operar Monitoreo'}>Reconocer</button>
          {manual.available && (
            <button className="btn danger" disabled={!selected} onClick={() => manual.open({ deviceId: selected.id })} title="Activar una alarma manual con el dispositivo seleccionado como origen">Activar alarma…</button>
          )}
        </>
      }
    >
      {!selected ? (
        <div className="muted pad">Seleccione un dispositivo para ver su estado e historial.</div>
      ) : (
        <>
          <h3 className="props-title">{selected.name}</h3>
          <div className="form wide">
            <div><StatusDot status={selected.status ?? 'unknown'} /> {STATUS_LABEL[selected.status] ?? '—'} <span className="muted small">· última señal {fmtDate(selected.lastSeen)}</span></div>
            <div>Categoría: <strong>{CATEGORY_LABEL[selected.category] ?? selected.category}</strong>{selected.type ? <span className="muted"> · {selected.type}</span> : null}</div>
            <div>Ubicación: {selected.location || '—'}</div>
            {selected.ackAt && (selected.status === 'alarm' || selected.status === 'fault') && (
              <div className="muted small">Reconocida por {selected.ackBy ?? '—'} el {fmtDate(selected.ackAt)}</div>
            )}
            {selected.lastPayload != null && (
              <div className="info" title={fullJson(selected.lastPayload)}>
                {describeHealth({ status: selected.status, payload: selected.lastPayload })}
              </div>
            )}
            {!operate && <div className="msg warn">Su usuario no tiene permiso para reconocer alarmas.</div>}
            <h4>Historial</h4>
            <div className="table-wrap short tall">
              <table className="grid">
                <thead><tr><th>Hora</th><th>Estado</th><th>Detalle</th></tr></thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.id} className={h.status === 'alarm' ? 'row-alarm' : h.status === 'fault' ? 'row-fault' : ''}>
                      <td className="nowrap">{fmtDate(h.ts)}</td>
                      <td className="nowrap"><StatusDot status={h.status} /> {STATUS_LABEL[h.status] ?? h.status}</td>
                      <td title={fullJson(h.payload)}>{describeHealth(h)}</td>
                    </tr>
                  ))}
                  {history.length === 0 && <tr><td colSpan="3" className="muted">Sin historial.</td></tr>}
                </tbody>
              </table>
            </div>
            {selected.category === 'access' && moduleEnabled('access') && <DeviceCardEvents deviceId={selected.id} />}
          </div>
        </>
      )}
    </ManageLayout>
  );
}

