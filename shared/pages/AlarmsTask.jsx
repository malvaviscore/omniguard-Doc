import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import ManageLayout, { Tabs } from '../ManageLayout.jsx';
import { useDevices } from '../components/useDevices.jsx';
import { PRIORITY_LABEL } from '../components/useLive.jsx';
import { useConfigSync, ConfigConflict } from '../components/useConfigSync.jsx';
import { AlarmIcon, ALARM_ICON_KEYS, ALARM_ICON_LABEL } from '../icons.jsx';
import { SOUND_KEYS, SOUND_LABEL, previewSound } from '../alarmSounds.js';
import RecipientsEditor, { EMPTY_RECIPIENTS } from '../components/RecipientsEditor.jsx';
import AlarmStatesTask from './AlarmStatesTask.jsx';

const TABS = ['Identidad', 'Disparador', 'Protocolo y cámaras', 'Propiedades', 'Destinatarios', 'Tiempos'];
const EMPTY = {
  id: null, name: '', priority: 3, description: '', protocolId: '', enabled: true,
  triggerType: 'manual', cameraIds: [], triggerConfig: { deviceId: '', status: 'alarm', input: 1, state: 'active' },
  allowManual: true, icon: '', color: '', categoryId: '', sound: { mode: 'none', file: 'alert' }, autoCloseMinutes: '', autoOpen: false,
  times: { responseMaxMin: null, resolutionMinMin: null, resolutionMaxMin: null }, recipients: EMPTY_RECIPIENTS,
  kind: 'simple', subAlarmIds: [], exportOnClose: false, exportFormat: 'pdf',
};
const EXPORT_FORMATS = { pdf: 'PDF', html: 'HTML', xml: 'XML', zip: 'ZIP (XML + PDF + HTML)' };

/** Subalarmas de una alarma colaborativa: lista ordenable de alarmas simples. */
function SubAlarms({ value, onChange, candidates, ro }) {
  const byId = new Map(candidates.map((a) => [a.id, a]));
  const free = candidates.filter((a) => !value.includes(a.id));
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= value.length) return;
    const c = value.slice();
    [c[i], c[j]] = [c[j], c[i]];
    onChange(c);
  };
  return (
    <div className="cam-pick">
      <div className="cam-pick-title">Subalarmas (en este orden se crean los subincidentes)</div>
      {value.length === 0 && <div className="muted small">Sin subalarmas: agregue al menos una.</div>}
      {value.map((id, i) => (
        <div key={id} className="pf-idline">
          <span className="grow">{i + 1}. {byId.get(id)?.name ?? `Alarma ${id} (no disponible)`}</span>
          <button type="button" className="btn small" disabled={ro || i === 0} onClick={() => move(i, -1)} title="Subir" aria-label="Subir">↑</button>
          <button type="button" className="btn small" disabled={ro || i === value.length - 1} onClick={() => move(i, 1)} title="Bajar" aria-label="Bajar">↓</button>
          <button type="button" className="btn small" disabled={ro} onClick={() => onChange(value.filter((x) => x !== id))} title="Quitar" aria-label="Quitar">✕</button>
        </div>
      ))}
      <select
        disabled={ro || free.length === 0}
        value=""
        aria-label="Agregar subalarma"
        onChange={(e) => e.target.value && onChange([...value, Number(e.target.value)])}
      >
        <option value="">{free.length ? '+ Agregar subalarma…' : 'No hay más alarmas simples'}</option>
        {free.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
      <div className="muted small">Solo se pueden elegir alarmas simples. Cada subincidente usa los destinatarios, el procedimiento y los tiempos de su propia alarma.</div>
    </div>
  );
}
const TRIGGER_LABEL = { manual: 'Manual', device_status: 'Estado de dispositivo', mqtt_input: 'Entrada MQTT' };
const SOUND_MODE_LABEL = { none: 'Sin sonido', once: 'Una vez', loop: 'En bucle (hasta tomar o reconocer la alarma)' };

const Prio = ({ p }) => <span className={`prio p${p}`} title={PRIORITY_LABEL[p]}>{p}</span>;

/** Duración en minutos con selector de unidad (minutos u horas). `value` = minutos o null. */
function Duration({ label, value, onChange, ro, hint }) {
  const [unit, setUnit] = useState(value && value % 60 === 0 ? 'h' : 'min');
  const shown = value == null ? '' : unit === 'h' ? value / 60 : value;
  return (
    <div className="dur-field">
      <label>
        {label}
        <div className="inline-fields">
          <input
            type="number"
            min="1"
            step="1"
            disabled={ro}
            value={shown}
            placeholder="sin límite"
            onChange={(e) => {
              const n = e.target.value === '' ? null : Math.round(Number(e.target.value) * (unit === 'h' ? 60 : 1));
              onChange(n);
            }}
          />
          <select disabled={ro} value={unit} onChange={(e) => setUnit(e.target.value)} aria-label="Unidad">
            <option value="min">minutos</option>
            <option value="h">horas</option>
          </select>
        </div>
      </label>
      {hint && <div className="muted small">{hint}</div>}
    </div>
  );
}

function AlarmDefs({ view, setView }) {
  const { can } = useAuth();
  const canWrite = can('alarms', 'write');
  const { devices } = useDevices();
  const [alarms, setAlarms] = useState([]);
  const [protocols, setProtocols] = useState([]);
  const [cameras, setCameras] = useState([]);
  const [cats, setCats] = useState([]);
  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [groups, setGroups] = useState([]);
  const [maps, setMaps] = useState([]);
  const [selId, setSelId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [tab, setTab] = useState(TABS[0]);
  const [msg, setMsg] = useState(null);

  const reload = useCallback(() => api.get('/api/alarms').then(setAlarms), []);
  const loadProtocols = useCallback(() => api.get('/api/protocols').then(setProtocols).catch(() => setProtocols([])), []);
  const canVideo = can('video', 'read');
  const loadCameras = useCallback(() => (canVideo ? api.get('/api/video/cameras', { silent: true }).then(setCameras).catch(() => setCameras([])) : Promise.resolve()), [canVideo]);
  const loadCats = useCallback(() => api.get('/api/alarm-categories', { silent: true }).then(setCats).catch(() => setCats([])), []);
  useEffect(() => {
    reload();
    loadProtocols();
    loadCameras();
    loadCats();
    api.get('/api/alarm-events/assignees', { silent: true }).then((l) => setUsers(l.map((u) => ({ id: u.id, name: u.username })))).catch(() => setUsers([]));
    api.get('/api/roles', { silent: true }).then((l) => setRoles(l.map((r) => ({ id: r.id, name: r.name })))).catch(() => setRoles([]));
    api.get('/api/device-groups', { silent: true }).then((l) => setGroups(l.map((g) => ({ id: g.id, name: g.name })))).catch(() => setGroups([]));
    api.get('/api/maps', { silent: true }).then((l) => setMaps(l.map((m) => ({ id: m.id, name: m.name })))).catch(() => setMaps([]));
  }, [reload, loadProtocols, loadCameras, loadCats]);
  useConfigSync(['video'], loadCameras);
  useConfigSync(['incidents'], loadProtocols);
  useConfigSync(['alarms'], loadCats, { entity: 'alarm_category' });

  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 5000);
  };
  const isNew = draft && draft.id === null;
  const selected = alarms.find((a) => a.id === selId) ?? null;
  const ro = !canWrite;
  const set = (k) => (e) => setDraft({ ...draft, [k]: e.target.value });
  const put = (p) => setDraft({ ...draft, ...p });
  const setCfg = (k) => (e) => setDraft({ ...draft, triggerConfig: { ...draft.triggerConfig, [k]: e.target.value } });
  const toDraft = (a) => ({
    ...EMPTY,
    ...a,
    protocolId: a.protocolId ?? '',
    cameraIds: a.cameraIds ?? [],
    triggerConfig: { ...EMPTY.triggerConfig, ...(a.triggerConfig ?? {}) },
    icon: a.icon ?? '',
    color: a.color ?? '',
    categoryId: a.categoryId ?? '',
    sound: a.sound && a.sound.mode !== 'none' ? { mode: a.sound.mode, file: a.sound.file } : { mode: 'none', file: 'alert' },
    autoCloseMinutes: a.autoCloseMinutes ?? '',
    times: { ...EMPTY.times, ...(a.times ?? {}) },
    recipients: a.recipients ? JSON.parse(JSON.stringify(a.recipients)) : EMPTY_RECIPIENTS,
    kind: a.kind === 'collaborative' ? 'collaborative' : 'simple',
    subAlarmIds: [...(a.subAlarmIds ?? [])],
    exportOnClose: !!a.exportOnClose,
    exportFormat: a.exportFormat ?? 'pdf',
  });

  const sync = useConfigSync(['alarms'], reload, { selId, selected, draft, isNew, toDraft, setDraft, setSelId });

  function select(a) {
    setSelId(a.id);
    setDraft(a.id === null ? a : toDraft(a));
    setMsg(null);
  }
  function add() {
    setSelId(null);
    setDraft(toDraft({}));
    setTab(TABS[0]);
  }
  async function apply() {
    try {
      if (draft.kind === 'collaborative' && draft.subAlarmIds.length === 0) throw new Error('Una alarma colaborativa necesita al menos una subalarma.');
      const c = draft.triggerConfig;
      const triggerConfig =
        draft.triggerType === 'device_status'
          ? { deviceId: Number(c.deviceId), status: c.status }
          : draft.triggerType === 'mqtt_input'
            ? { deviceId: Number(c.deviceId), input: Number(c.input), state: c.state }
            : null;
      const body = {
        name: draft.name, priority: Number(draft.priority), description: draft.description,
        protocolId: draft.protocolId === '' ? null : Number(draft.protocolId),
        enabled: draft.enabled, triggerType: draft.triggerType, triggerConfig, cameraIds: draft.cameraIds ?? [],
        allowManual: !!draft.allowManual,
        icon: draft.icon || null,
        color: draft.color || null,
        categoryId: draft.categoryId === '' ? null : Number(draft.categoryId),
        sound: draft.sound.mode === 'none' ? { mode: 'none' } : { mode: draft.sound.mode, file: draft.sound.file },
        autoCloseMinutes: draft.autoCloseMinutes === '' || draft.autoCloseMinutes == null ? null : Number(draft.autoCloseMinutes),
        autoOpen: !!draft.autoOpen,
        times: draft.times,
        recipients: draft.recipients,
        kind: draft.kind,
        subAlarmIds: draft.kind === 'collaborative' ? draft.subAlarmIds : [],
        exportOnClose: !!draft.exportOnClose,
        exportFormat: draft.exportFormat,
      };
      const saved = isNew ? await api.post('/api/alarms', body) : await api.put(`/api/alarms/${draft.id}`, body);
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
    if (!selected || !window.confirm(`¿Eliminar la alarma "${selected.name}"?`)) return;
    try {
      await api.del(`/api/alarms/${selected.id}`);
      await reload();
      setSelId(null);
      setDraft(null);
      flash('ok', 'Alarma eliminada.');
    } catch (e) {
      flash('error', e.message);
    }
  }

  const items = isNew ? [{ ...draft, name: draft.name || '(nueva alarma)' }, ...alarms] : alarms;
  const catOptions = useMemo(() => [...cats].sort((a, b) => a.path.localeCompare(b.path, 'es')), [cats]);
  const recCtx = useMemo(
    () => ({ roles, users, groups, maps, rolesNote: 'No se pudo cargar la lista de roles: hace falta permiso de escritura en Usuarios.' }),
    [roles, users, groups, maps]
  );

  return (
    <ManageLayout
      title="Alarmas"
      items={items}
      selectedId={isNew ? null : selId}
      onSelect={select}
      searchText={(a) => `${a.name} ${a.description ?? ''} ${a.categoryName ?? ''}`}
      renderItem={(a) => (
        <>
          <span className={`dot ${a.enabled === false ? 'st-offline' : 'st-online'}`} title={a.enabled === false ? 'Deshabilitada' : 'Habilitada'} />{' '}
          {a.icon ? <AlarmIcon name={a.icon} size={15} color={a.color || undefined} style={{ verticalAlign: 'middle' }} /> : null} <Prio p={a.priority} /> {a.name}
          {a.kind === 'collaborative' && <span className="badge-collab" title="Alarma colaborativa">Colaborativa</span>}
        </>
      )}
      message={msg}
      actions={
        <>
          <ViewToggle view={view} setView={setView} />
          <button className="btn" disabled={!canWrite} onClick={add}>Agregar</button>
          <button className="btn" disabled={!canWrite || !selected || isNew} onClick={remove}>Eliminar</button>
          <span className="sep" />
          <button className="btn primary" disabled={!canWrite || !draft} onClick={apply}>Aplicar</button>
          <button className="btn" disabled={!draft} onClick={cancel}>Cancelar</button>
        </>
      }
    >
      {!draft ? (
        <div className="muted pad">Seleccione una alarma{canWrite ? ' o agregue una nueva' : ''}.</div>
      ) : (
        <>
          <ConfigConflict sync={sync} />
          <h3 className="props-title">{isNew ? 'Nueva alarma' : draft.name}</h3>
          <Tabs tabs={TABS} value={tab} onChange={setTab} />
          <div className="tab-body">
            {tab === 'Identidad' && (
              <div className="form wide">
                <label>Nombre<input disabled={ro} value={draft.name} onChange={set('name')} /></label>
                <label>Descripción<input disabled={ro} value={draft.description} onChange={set('description')} /></label>
                <label>
                  Tipo de alarma
                  <select disabled={ro} value={draft.kind} onChange={(e) => put({ kind: e.target.value })}>
                    <option value="simple">Simple</option>
                    <option value="collaborative">Colaborativa (agrupa subalarmas)</option>
                  </select>
                </label>
                {draft.kind === 'collaborative' && (
                  <>
                    <SubAlarms
                      value={draft.subAlarmIds} ro={ro} onChange={(l) => put({ subAlarmIds: l })}
                      candidates={alarms.filter((a) => a.kind !== 'collaborative' && a.id !== draft.id)}
                    />
                    <div className="msg warn" role="note">La colaborativa no tiene TTR propio; configúrelo en cada subalarma.</div>
                  </>
                )}
                <div>
                  <div className="cam-pick-title">Icono</div>
                  <div className="icon-grid" role="radiogroup" aria-label="Icono de la alarma">
                    <button type="button" role="radio" aria-checked={!draft.icon} disabled={ro} className={`icon-opt${!draft.icon ? ' sel' : ''}`} title="Sin icono" onClick={() => put({ icon: '' })}>
                      <span className="muted small">Ninguno</span>
                    </button>
                    {ALARM_ICON_KEYS.map((k) => (
                      <button key={k} type="button" role="radio" aria-checked={draft.icon === k} disabled={ro} className={`icon-opt${draft.icon === k ? ' sel' : ''}`} title={ALARM_ICON_LABEL[k]} onClick={() => put({ icon: k })}>
                        <AlarmIcon name={k} size={24} color={draft.color || undefined} />
                      </button>
                    ))}
                  </div>
                </div>
                <div className="inline-fields">
                  <label>
                    Color
                    <span className="color-row">
                      <input type="color" disabled={ro} value={draft.color || '#ff1f3d'} onChange={(e) => put({ color: e.target.value })} aria-label="Color de la alarma" />
                      <button type="button" className="btn small" disabled={ro || !draft.color} onClick={() => put({ color: '' })}>Sin color</button>
                    </span>
                  </label>
                  <label>
                    Categoría
                    <select disabled={ro} value={draft.categoryId} onChange={set('categoryId')}>
                      <option value="">(sin categoría)</option>
                      {catOptions.map((c) => <option key={c.id} value={c.id}>{c.path}</option>)}
                    </select>
                  </label>
                  <label>
                    Prioridad
                    <select disabled={ro} value={draft.priority} onChange={set('priority')}>
                      {[1, 2, 3, 4, 5].map((p) => <option key={p} value={p}>{p} - {PRIORITY_LABEL[p]}</option>)}
                    </select>
                  </label>
                </div>
                <label className="check">
                  <input type="checkbox" disabled={ro} checked={!!draft.enabled} onChange={(e) => put({ enabled: e.target.checked })} />
                  Habilitada
                </label>
                <label className="check">
                  <input type="checkbox" disabled={ro} checked={!!draft.allowManual} onChange={(e) => put({ allowManual: e.target.checked })} />
                  Permitir activación manual (los usuarios con el privilegio «Activar alarmas manualmente» pueden dispararla)
                </label>
              </div>
            )}
            {tab === 'Disparador' && (
              <div className="form">
                <label>
                  Tipo de activación
                  <select disabled={ro} value={draft.triggerType} onChange={set('triggerType')}>
                    {Object.entries(TRIGGER_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </label>
                {draft.triggerType !== 'manual' && (
                  <label>
                    Dispositivo
                    <select disabled={ro} value={draft.triggerConfig.deviceId} onChange={setCfg('deviceId')}>
                      <option value="">(elegir)</option>
                      {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                  </label>
                )}
                {draft.triggerType === 'device_status' && (
                  <label>
                    Se activa cuando el dispositivo pasa a
                    <select disabled={ro} value={draft.triggerConfig.status} onChange={setCfg('status')}>
                      <option value="offline">Sin conexión</option>
                      <option value="fault">Falla</option>
                      <option value="alarm">Alarma</option>
                    </select>
                  </label>
                )}
                {draft.triggerType === 'mqtt_input' && (
                  <div className="inline-fields">
                    <label>Entrada<input disabled={ro} type="number" min="0" value={draft.triggerConfig.input} onChange={setCfg('input')} /></label>
                    <label>Estado<input disabled={ro} value={draft.triggerConfig.state} onChange={setCfg('state')} placeholder="active" /></label>
                  </div>
                )}
                {draft.triggerType === 'manual' && <div className="muted small">Solo se activa manualmente desde la aplicación de escritorio.</div>}
                {draft.triggerType === 'mqtt_input' && (
                  <div className="muted small">Evento esperado en <code>omnicontrol/devices/{'{id}'}/events</code>: {`{"input":${draft.triggerConfig.input},"state":"${draft.triggerConfig.state}"}`}</div>
                )}
              </div>
            )}
            {tab === 'Protocolo y cámaras' && (
              <div className="form">
                <label>
                  Protocolo asociado (se abre una incidencia al activarse)
                  <select disabled={ro} value={draft.protocolId} onChange={set('protocolId')}>
                    <option value="">(ninguno)</option>
                    {protocols.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
                <div className="cam-pick">
                  <div className="cam-pick-title">Cámaras a mostrar</div>
                  {!canVideo ? (
                    <div className="muted small">Se requiere permiso de lectura en Video para elegir cámaras.</div>
                  ) : cameras.length === 0 ? (
                    <div className="muted small">No hay cámaras configuradas.</div>
                  ) : (
                    <div className="cam-pick-list">
                      {cameras.map((c) => (
                        <label key={c.id} className="check">
                          <input
                            type="checkbox"
                            disabled={ro}
                            checked={(draft.cameraIds ?? []).includes(c.id)}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                cameraIds: e.target.checked ? [...(draft.cameraIds ?? []), c.id] : (draft.cameraIds ?? []).filter((x) => x !== c.id),
                              })
                            }
                          />
                          {c.name}
                        </label>
                      ))}
                    </div>
                  )}
                  <div className="muted small">Si no elige ninguna se mostrarán las cámaras del mismo grupo del dispositivo de origen.</div>
                </div>
              </div>
            )}
            {tab === 'Propiedades' && (
              <div className="form">
                <div className="cam-pick">
                  <div className="cam-pick-title">Sonido al llegar la alarma</div>
                  <label>
                    Modo
                    <select disabled={ro} value={draft.sound.mode} onChange={(e) => put({ sound: { ...draft.sound, mode: e.target.value } })}>
                      {Object.entries(SOUND_MODE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                  </label>
                  {draft.sound.mode !== 'none' && (
                    <div className="inline-fields">
                      <label>
                        Sonido
                        <select disabled={ro} value={draft.sound.file} onChange={(e) => put({ sound: { ...draft.sound, file: e.target.value } })}>
                          {SOUND_KEYS.map((k) => <option key={k} value={k}>{SOUND_LABEL[k]}</option>)}
                        </select>
                      </label>
                      <div className="sound-test"><button type="button" className="btn" onClick={() => previewSound(draft.sound.file)}>Probar</button></div>
                    </div>
                  )}
                </div>
                <div className="cam-pick">
                  <div className="cam-pick-title">Cierre y apertura</div>
                  <label className="check">
                    <input
                      type="checkbox"
                      disabled={ro}
                      checked={draft.autoCloseMinutes !== ''}
                      onChange={(e) => put({ autoCloseMinutes: e.target.checked ? 60 : '' })}
                    />
                    Cierre automático si nadie la toma
                  </label>
                  {draft.autoCloseMinutes !== '' && (
                    <label>
                      Minutos sin atender antes de cerrarla (1 a 43200)
                      <input type="number" min="1" max="43200" disabled={ro} value={draft.autoCloseMinutes} onChange={(e) => put({ autoCloseMinutes: e.target.value })} />
                    </label>
                  )}
                  <label className="check">
                    <input type="checkbox" disabled={ro} checked={!!draft.autoOpen} onChange={(e) => put({ autoOpen: e.target.checked })} />
                    Apertura automática (se asigna a un usuario conectado disponible y pasa a «En curso»)
                  </label>
                </div>
                <div className="cam-pick">
                  <div className="cam-pick-title">Exportación</div>
                  <label className="check">
                    <input type="checkbox" disabled={ro} checked={!!draft.exportOnClose} onChange={(e) => put({ exportOnClose: e.target.checked })} />
                    Exportar automáticamente al cerrar
                  </label>
                  {draft.exportOnClose && (
                    <label>
                      Formato
                      <select disabled={ro} value={draft.exportFormat} onChange={set('exportFormat')}>
                        {Object.entries(EXPORT_FORMATS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                      </select>
                    </label>
                  )}
                  <div className="muted small">Al cerrarse el incidente, el servidor guarda el archivo en su carpeta de exportaciones.</div>
                </div>
              </div>
            )}
            {tab === 'Destinatarios' && <RecipientsEditor value={draft.recipients} onChange={(r) => put({ recipients: r })} ctx={recCtx} ro={ro} />}
            {tab === 'Tiempos' && (
              <div className="form" key={draft.id ?? 'new'}>
                {draft.kind === 'collaborative' ? (
                  <div className="msg warn" role="note">La colaborativa no tiene TTR propio; configúrelo en cada subalarma.</div>
                ) : (
                  <>
                    <div className="muted small">Se cuentan desde que se activa la alarma. Déjelos vacíos para no exigir tiempos.</div>
                    <Duration label="Respuesta máxima" hint="Tiempo para que alguien la atienda (la saque de «Nuevo»)." ro={ro} value={draft.times.responseMaxMin} onChange={(n) => put({ times: { ...draft.times, responseMaxMin: n } })} />
                    <Duration label="Resolución mínima" hint="Antes de este tiempo no se puede resolver, salvo que se fuerce con motivo." ro={ro} value={draft.times.resolutionMinMin} onChange={(n) => put({ times: { ...draft.times, resolutionMinMin: n } })} />
                    <Duration label="Resolución máxima" hint="Tiempo límite para resolverla." ro={ro} value={draft.times.resolutionMaxMin} onChange={(n) => put({ times: { ...draft.times, resolutionMaxMin: n } })} />
                  </>
                )}
              </div>
            )}
          </div>
          {ro && <div className="muted small pad">Solo lectura: se requiere permiso de escritura en Alarmas.</div>}
        </>
      )}
    </ManageLayout>
  );
}

function ViewToggle({ view, setView }) {
  return (
    <>
      <button className={`btn ${view === 'alarms' ? 'primary' : ''}`} onClick={() => setView('alarms')}>Alarmas</button>
      <button className={`btn ${view === 'states' ? 'primary' : ''}`} onClick={() => setView('states')}>Estados y categorías</button>
      <span className="sep" />
    </>
  );
}

export default function AlarmsTask() {
  const [view, setView] = useState('alarms');
  return view === 'states' ? <AlarmStatesTask toggle={<ViewToggle view={view} setView={setView} />} /> : <AlarmDefs view={view} setView={setView} />;
}
