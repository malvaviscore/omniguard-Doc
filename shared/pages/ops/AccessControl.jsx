import { useCallback, useEffect, useMemo, useState } from 'react';
import { DeviceIcon, deviceIconName } from '@shared/deviceIcons.jsx';
import ManageLayout, { Tabs } from '@shared/ManageLayout.jsx';
import { api, fmtDate } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useDevices, useLive, StatusDot, STATUS_LABEL } from '@shared/components/hooks.jsx';
import { useConfigSync, ConfigConflict, deviceDraft as toDraft, deviceFingerprint } from '@shared/components/useConfigSync.jsx';
import { CardEventsTable, useCardEvents } from '@shared/components/CardEvents.jsx';
import { InputsTable, OutputsTable, EventText, useIoState, outputLabel } from '@shared/components/AccessIo.jsx';

const TABS = ['Identidad', 'Información', 'Entradas', 'Salidas', 'Eventos'];
const EMPTY = { id: null, name: '', type: '', location: '', mqttUsername: '', mqttPassword: '', category: 'access' };
const GROUPS = [
  ['controller', 'Controladores'],
  ['reader', 'Lectores'],
  ['io', 'Expansores E/S'],
  [null, 'Sin identificar'],
];
const KIND_LABEL = { controller: 'Controlador', reader: 'Lector', io: 'Expansor E/S' };
const groupIndex = (d) => {
  const i = GROUPS.findIndex(([k]) => k === (d.kind ?? null));
  return i === -1 ? GROUPS.length - 1 : i;
};
const groupLabel = (d) => GROUPS[groupIndex(d)][1];
const ACTIONS = { on: 'Encender', off: 'Apagar', pulse: 'Pulso' };
const MAX_EVENTS = 200;

export default function AccessControl() {
  const { can, canOperate } = useAuth();
  const canWrite = can('access', 'write');
  const operate = canOperate('access');
  const { devices: all, reload } = useDevices();
  const devices = useMemo(
    () => all.filter((d) => d.category === 'access').sort((a, b) => groupIndex(a) - groupIndex(b) || a.name.localeCompare(b.name)),
    [all]
  );
  const [selId, setSelId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [tab, setTab] = useState(TABS[0]);
  const [msg, setMsg] = useState(null);
  const [events, setEvents] = useState([]); // más recientes primero (todos los dispositivos de acceso)
  const [onlySelected, setOnlySelected] = useState(true);

  const selected = devices.find((d) => d.id === selId) ?? null;
  const ioState = useIoState(selected?.id ?? null);
  const isNew = draft && draft.id === null;
  const ro = !canWrite;
  const sync = useConfigSync('access', reload, { selId, selected, draft, isNew, toDraft, fingerprint: deviceFingerprint, setDraft, setSelId });
  const accessIds = useMemo(() => new Set(devices.map((d) => d.id)), [devices]);

  const cardRows = useCardEvents(onlySelected && selected ? selected.id : null, 50);
  const loadEvents = useCallback(() => api.get('/api/access/events?limit=200').then(setEvents).catch(() => {}), []);
  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  useLive(['access:event', 'connect'], (ev) => {
    if (!ev || ev.deviceId == null) return void loadEvents(); // 'connect': refresca el historial
    setEvents((list) => [{ id: ev.id ?? `l${Date.now()}${Math.random()}`, ...ev }, ...list].slice(0, MAX_EVENTS));
  });

  useEffect(() => {
    if (selected && !isNew) setDraft((d) => (d && d.id === selected.id ? d : toDraft(selected)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selId]);

  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 5000);
  };
  const set = (k) => (e) => setDraft({ ...draft, [k]: e.target.value });

  function select(d) {
    setSelId(d.id);
    setDraft(d.id === null ? d : toDraft(d));
    setMsg(null);
  }
  function add() {
    setSelId(null);
    setDraft({ ...EMPTY });
    setTab(TABS[0]);
  }
  async function apply() {
    try {
      const body = { ...draft, category: 'access' };
      if (!body.mqttPassword) delete body.mqttPassword;
      const saved = isNew ? await api.post('/api/devices', body) : await api.put(`/api/devices/${draft.id}`, body);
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
    if (!selected || !window.confirm(`¿Eliminar el dispositivo "${selected.name}"?`)) return;
    try {
      await api.del(`/api/devices/${selected.id}`);
      await reload();
      setSelId(null);
      setDraft(null);
      flash('ok', 'Dispositivo eliminado.');
    } catch (e) {
      flash('error', e.message);
    }
  }
  async function sendOutput(output, action) {
    try {
      await api.post(`/api/devices/${selected.id}/command`, { output, action });
      flash('ok', `Comando enviado: ${outputLabel(selected.ioConfig, output)}, ${ACTIONS[action].toLowerCase()}.`);
      ioState.reload();
    } catch (e) {
      flash('error', e.message);
    }
  }

  const items = isNew ? [{ ...draft, name: draft.name || '(nuevo dispositivo)', kind: null }, ...devices] : devices;
  const info = selected?.infoPayload;
  const shownEvents = useMemo(
    () => events.filter((e) => accessIds.has(e.deviceId) && (!onlySelected || !selected || e.deviceId === selected.id)).slice(0, 100),
    [events, accessIds, onlySelected, selected]
  );
  const nameOf = (id) => devices.find((d) => d.id === id)?.name ?? `#${id}`;
  const ioOf = (id) => devices.find((d) => d.id === id)?.ioConfig ?? null;

  return (
    <ManageLayout
      title="Control de Acceso"
      items={items}
      selectedId={isNew ? null : selId}
      onSelect={select}
      groupBy={groupLabel}
      searchText={(d) => `${d.name} ${d.type} ${d.location} ${d.mqttUsername} ${KIND_LABEL[d.kind] ?? ''}`}
      renderItem={(d) => (
        <>
          <StatusDot status={d.status ?? 'unknown'} /> <span className="cam-ico inherit"><DeviceIcon name={deviceIconName(d)} size={16} /></span>{d.name}
          <span className="muted small"> {d.location}</span>
        </>
      )}
      message={msg}
      actions={
        <>
          <button className="btn" disabled={!canWrite} onClick={add}>Agregar</button>
          <button className="btn" disabled={!canWrite || !selected || isNew} onClick={remove}>Eliminar</button>
          <span className="sep" />
          <button className="btn primary" disabled={!canWrite || !draft} onClick={apply}>Aplicar</button>
          <button className="btn" disabled={!draft} onClick={cancel}>Cancelar</button>
        </>
      }
    >
      {!draft ? (
        <div className="muted pad">Seleccione un dispositivo{canWrite ? ' o agregue uno nuevo' : ''}.</div>
      ) : (
        <>
          <ConfigConflict sync={sync} />
          <h3 className="props-title">{isNew ? 'Nuevo dispositivo de acceso' : draft.name}</h3>
          <Tabs tabs={TABS} value={tab} onChange={setTab} />
          <div className="tab-body">
            {tab === 'Identidad' && (
              <div className="form">
                <label>Nombre<input disabled={ro} value={draft.name} onChange={set('name')} /></label>
                <label>Descripción / tipo<input disabled={ro} value={draft.type} onChange={set('type')} placeholder="Lector de tarjetas, controlador de puerta…" /></label>
                <label>Ubicación<input disabled={ro} value={draft.location} onChange={set('location')} /></label>
                <label>Usuario MQTT<input disabled={ro} value={draft.mqttUsername} onChange={set('mqttUsername')} autoComplete="off" /></label>
                <label>
                  Contraseña MQTT {isNew ? '(mín. 8)' : '(dejar vacío para no cambiar)'}
                  <input disabled={ro} type="password" value={draft.mqttPassword} onChange={set('mqttPassword')} autoComplete="new-password" />
                </label>
                {!isNew && (
                  <div className="info">
                    <div>ID del dispositivo: {draft.id}</div>
                    <div>Publica en: <code>omnicontrol/devices/{draft.id}/health</code>, <code>/info</code>, <code>/events</code></div>
                    <div>Escucha comandos en: <code>omnicontrol/devices/{draft.id}/commands</code></div>
                  </div>
                )}
              </div>
            )}
            {tab === 'Información' && (isNew ? (
              <div className="muted">Disponible después de crear el dispositivo.</div>
            ) : (
              <div className="form wide">
                <div><StatusDot status={selected?.status} /> {STATUS_LABEL[selected?.status] ?? '—'} <span className="muted small">· último contacto {fmtDate(selected?.lastSeen)}</span></div>
                <div>Tipo detectado: <strong>{KIND_LABEL[selected?.kind] ?? 'Sin identificar'}</strong></div>
                <div>Modelo: {info?.model ?? '—'}</div>
                <div>Firmware: {selected?.firmware ?? '—'}</div>
                <div>Entradas: {selected?.inputs ?? '—'} · Salidas: {selected?.outputs ?? '—'}</div>
                <div className="muted small">Último info recibido: {fmtDate(selected?.infoAt)}</div>
              </div>
            ))}
            {tab === 'Entradas' && (isNew ? (
              <div className="muted">Disponible después de crear el dispositivo.</div>
            ) : (
              <div className="form wide">
                <InputsTable dev={selected} ioState={ioState} />
              </div>
            ))}
            {tab === 'Salidas' && (isNew ? (
              <div className="muted">Disponible después de crear el dispositivo.</div>
            ) : (
              <div className="form wide">
                {!operate && <div className="msg warn">Su usuario no tiene permiso para operar salidas.</div>}
                {selected?.status === 'offline' && <div className="msg warn">El dispositivo está sin conexión: el comando podría no llegar.</div>}
                <OutputsTable dev={selected} ioState={ioState} operate={operate} onCommand={sendOutput} />
              </div>
            ))}
            {tab === 'Eventos' && (
              <div className="form wide">
                <label className="check-line">
                  <input type="checkbox" checked={onlySelected} onChange={(e) => setOnlySelected(e.target.checked)} />
                  Solo el dispositivo seleccionado
                </label>
                <div className="table-wrap short tall">
                  <table className="grid">
                    <thead><tr><th>Hora</th><th>Dispositivo</th><th>Evento</th></tr></thead>
                    <tbody>
                      {shownEvents.map((e) => (
                        <tr key={e.id}><td className="nowrap">{fmtDate(e.ts)}</td><td>{nameOf(e.deviceId)}</td><td><EventText io={ioOf(e.deviceId)} ev={e} /></td></tr>
                      ))}
                      {shownEvents.length === 0 && <tr><td colSpan="3" className="muted">Sin eventos de entrada recientes.</td></tr>}
                    </tbody>
                  </table>
                </div>
                <h4>Accesos con tarjeta</h4>
                <CardEventsTable rows={cardRows} showDevice={!onlySelected || !selected} />
              </div>
            )}
          </div>
        </>
      )}
    </ManageLayout>
  );
}
