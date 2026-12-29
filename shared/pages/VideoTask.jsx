import { useCallback, useEffect, useState } from 'react';
import { api, fmtDate } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import ManageLayout, { Tabs } from '../ManageLayout.jsx';
import { CamIcon } from '../icons.jsx';
import { useConfigSync, ConfigConflict } from '../components/useConfigSync.jsx';
import { PtzPanel, usePtz } from '../components/Ptz.jsx';
import { takePendingVideoSelect } from '../nav.jsx';
import { DeviceIconPicker, CAMERA_TYPES, deviceIconLabel } from '../deviceIcons.jsx';
import { applyBrand, userEdit, stopAfterOnvif, detectErrorText, transportToSend, transportLabel, ptzPresetsVisible, TRANSPORT_OPTIONS, YOOSEE_GUIDE } from '../components/cameraBrand.mjs';
import { cameraNeedsPassword, PASSWORD_MOVED_TEXT } from '../components/addressRules.mjs';

// Borrador de una cámara: la contraseña nunca viaja del servidor. Se comparan solo los campos editables.
const toDraft = (c) => ({ ...c, password: '' });
// Los tokens ONVIF pueden ser "0": nunca se descartan por falsy.
const tk = (v) => (v == null || v === '' ? null : String(v));
const fp = (x) =>
  JSON.stringify([x.name, x.host, String(x.port), x.username, x.password, tk(x.liveProfileToken), tk(x.recordProfileToken), x.protocol || 'onvif', x.mainUrl || '', x.subUrl || '', x.iconType || null, x.nvrId ?? null, x.recordMode || 'auto', x.retentionDays ?? null, x.rtspTransport || 'tcp']);

const TABS = ['Identidad', 'Streams', 'Grabación', 'Información'];
// detectMode: 'auto' = Nombre/IP/usuario/clave + "Detectar"; 'manual' = campos ONVIF / RTSP a mano (casos especiales)
const EMPTY = {
  id: null, protocol: 'onvif', name: '', host: '', port: 80, username: '', password: '', liveProfileToken: null, recordProfileToken: null,
  mainUrl: '', subUrl: '', detectMode: 'auto', onvifPortAdv: '', rtspPortAdv: '',
  nvrId: undefined, recordMode: 'auto', retentionDays: null, brand: '', // sin grabador elegido: lo pone el servidor (NVR dedicado si hay)
};
// Campos de grabación que viajan al guardar (grabador, modo y retención propia; vacío = la del NVR o la automática del servidor).
// El grabador solo viaja si se eligió o cambió: un NVR recién agregado pudo tomar la cámara con el formulario abierto.
const recBody = (d, saved) => ({
  ...(d.nvrId === undefined || (saved && (saved.nvrId ?? null) === (d.nvrId ?? null)) ? {} : { nvrId: d.nvrId ?? null }),
  recordMode: d.recordMode || 'auto',
  retentionDays: d.retentionDays === '' || d.retentionDays == null ? null : Number(d.retentionDays),
});
const describeStream = (r) => [r.video?.codec, r.video?.width ? `${r.video.width}x${r.video.height}` : null, r.audio?.codec ? `audio ${r.audio.codec}` : null].filter(Boolean).join(' ');
const ST = { online: 'online', error: 'alarm', unknown: 'unknown' };
const ST_LABEL = { online: 'En línea', error: 'Error', unknown: 'Sin verificar' };
const METHOD_LABEL = { onvif: 'ONVIF', rtsp: 'RTSP directo' };
const ROLE_LABEL = { main: 'Principal', sub: 'Secundario' };

/** Panel de prueba PTZ de una cámara guardada (los controles reales viven en la app de escritorio). */
function PtzTest({ camera, canWrite }) {
  const ptz = usePtz(api, camera.id, ptzPresetsVisible(camera));
  return (
    <div style={{ marginTop: 10 }}>
      <div className="muted small" style={{ marginBottom: 6 }}>Probar PTZ (mantenga presionado el botón para mover):</div>
      <PtzPanel ptz={ptz} canWrite={canWrite} className="ptz-light" />
    </div>
  );
}

export default function VideoTask() {
  const { can, canOperate } = useAuth();
  const canWrite = can('video', 'write');
  const [cams, setCams] = useState([]);
  const [selId, setSelId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [tab, setTab] = useState(TABS[0]);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [disc, setDisc] = useState(null); // null = oculto; {loading, devices}
  // Detección automática (alta de cámara nueva): { phase: 'onvif'|'rtsp'|'error'|'done', result, error, live, record }
  const [det, setDet] = useState(null);
  const [vset, setVset] = useState(null); // Ajustes de video globales ({ quickStart, centralNvr, convertVideo, convertAvailable }); null = panel oculto
  const [nvrs, setNvrs] = useState([]); // grabadores disponibles (NVR); la lista pide permiso de Dispositivos y puede venir vacía
  const [nvrErr, setNvrErr] = useState(''); // NVR antiguo: el aviso queda visible hasta cambiar de grabador o de cámara
  const [retention, setRetention] = useState(null); // retención automática del servidor: { days, estimate, insufficient }
  const estimate = retention?.estimate ?? null; // lo que cabe hoy, aunque todavía no se haya aplicado
  const noSpace = !!retention?.insufficient;
  const loadRetention = useCallback(() => api.get('/api/video/retention', { silent: true }).then(setRetention).catch(() => {}), []);

  const loadNvrs = useCallback(() => api.get('/api/nvr', { silent: true }).then(setNvrs).catch(() => setNvrs([])), []);
  const recorderId = draft ? (draft.nvrId === undefined ? nvrs.find((n) => n.isDefault)?.id ?? null : draft.nvrId) : null; // null = servidor local
  const reload = useCallback(() => api.get('/api/video/cameras').then(setCams).catch((e) => flash('error', e.message)), []);
  useEffect(() => {
    reload();
    loadRetention();
    loadNvrs();
  }, [reload, loadRetention, loadNvrs]);

  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 6000);
  };
  async function openSettings() {
    if (vset) return setVset(null);
    loadRetention();
    try {
      setVset(await api.get('/api/video/settings'));
    } catch (e) {
      flash('error', e.message);
    }
  }
  async function toggleQuickStart(on) {
    const prev = vset;
    setVset({ ...vset, quickStart: on });
    try {
      setVset(await api.put('/api/video/settings', { quickStart: on }));
      flash('ok', on ? 'Inicio rápido activado: la calidad SD queda conectada.' : 'Inicio rápido desactivado: las cámaras se conectan al abrirlas.');
    } catch (e) {
      setVset(prev);
      flash('error', e.message);
    }
  }
  async function toggleConvertVideo(on) {
    const prev = vset;
    setVset({ ...vset, convertVideo: on });
    try {
      setVset(await api.put('/api/video/settings', { convertVideo: on }));
      flash('ok', on ? 'Conversión activada: los equipos sin H.265 verán el video convertido.' : 'Conversión desactivada: el video se entrega solo en su formato original.');
    } catch (e) {
      setVset(prev);
      flash('error', e.message);
    }
  }
  async function toggleCentralNvr(on) {
    const prev = vset;
    setVset({ ...vset, centralNvr: on });
    try {
      setVset(await api.put('/api/video/settings', { centralNvr: on }));
      flash('ok', on ? 'El servidor graba las cámaras sin nodo NVR.' : 'El servidor dejó de grabar las cámaras en modo Automático.');
    } catch (e) {
      setVset(prev);
      flash('error', e.message);
    }
  }
  const isNew = draft && draft.id === null;
  const isAuto = isNew && draft.detectMode !== 'manual';
  const isRtsp = draft?.protocol === 'rtsp';
  const selected = cams.find((c) => c.id === selId) ?? null;
  const needPassword = !!draft && !isNew && cameraNeedsPassword(selected, draft);
  const set = (k) => (e) => {
    setDraft(userEdit(draft, k, e.target.value));
    // Cambiar host/credenciales/puertos invalida la detección hecha
    if (isAuto && ['host', 'username', 'password', 'onvifPortAdv', 'rtspPortAdv'].includes(k)) setDet(null);
  };
  const ro = !canWrite;
  // "Editar en Video" desde Dispositivos: abre esta cámara (si no hay cambios propios sin guardar).
  const [wantSel, setWantSel] = useState(() => takePendingVideoSelect());
  useEffect(() => {
    const on = () => setWantSel(takePendingVideoSelect());
    window.addEventListener('omni:video-select', on);
    return () => window.removeEventListener('omni:video-select', on);
  }, []);
  useEffect(() => {
    if (wantSel == null) return;
    const c = cams.find((x) => x.id === wantSel);
    if (!c) return;
    const dirty = draft && (isNew || (selected && fp(draft) !== fp(toDraft(selected))));
    setWantSel(null);
    if (!dirty) select(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantSel, cams]);
  const sync = useConfigSync('video', reload, { selId, selected, draft, isNew, toDraft, fingerprint: fp, setDraft, setSelId });

  function select(c) {
    setSelId(c.id);
    setDraft(c.id === null ? c : toDraft(c));
    setMsg(null);
    setDet(null);
    setNvrErr('');
  }
  function add(prefill = {}, brand = '') {
    setSelId(null);
    setDraft(applyBrand({ ...EMPTY, ...prefill }, brand));
    loadNvrs();
    setNvrErr('');
    setTab(TABS[0]);
    setDet(null);
  }

  /** Detección: primero ONVIF y, si no responde, rutas RTSP conocidas. Muestra el avance real de cada etapa. */
  async function detect() {
    const host = String(draft.host ?? '').trim();
    if (!host) return flash('error', 'Ingrese la IP o el host de la cámara.');
    const base = { host, username: draft.username, password: draft.password || '' };
    if (draft.onvifPortAdv) base.onvifPort = Number(draft.onvifPortAdv);
    if (draft.rtspPortAdv) base.rtspPort = Number(draft.rtspPortAdv);
    if (draft.brand) base.brand = draft.brand;
    const done = (r, extra = []) => {
      const main = r.streams.find((s) => s.role === 'main') ?? r.streams[0];
      const sub = r.streams.find((s) => s.role === 'sub') ?? null;
      setDet({ phase: 'done', result: { ...r, warnings: [...extra, ...(r.warnings ?? [])] }, live: (sub ?? main)?.token ?? null, record: main?.token ?? null });
    };
    setDet({ phase: 'onvif' });
    let first;
    try {
      done(await api.post('/api/video/detect', { ...base, only: 'onvif' }));
      return;
    } catch (e) {
      first = e;
      if (![422].includes(e.status) || stopAfterOnvif(e, draft.brand)) return setDet({ phase: 'error', error: e.message });
    }
    setDet({ phase: 'rtsp' });
    try {
      done(await api.post('/api/video/detect', { ...base, only: 'rtsp' }), ['ONVIF no respondió: se detectó por rutas RTSP.']);
    } catch (e) {
      setDet({ phase: 'error', error: detectErrorText(first, e) });
    }
  }

  async function save() {
    let body;
    if (isAuto) {
      if (!det?.result) throw new Error('Primero use "Detectar" o elija configuración manual.');
      body = {
        name: draft.name,
        host: draft.host.trim(),
        username: draft.username,
        detectionId: det.result.detectionId,
        liveProfileToken: det.live,
        recordProfileToken: det.record,
        ...recBody(draft),
      };
      if (draft.iconType) body.iconType = draft.iconType;
    } else {
      body = isRtsp
        ? { protocol: 'rtsp', name: draft.name, mainUrl: draft.mainUrl, subUrl: draft.subUrl, username: draft.username, iconType: draft.iconType ?? null }
        : {
            name: draft.name,
            host: draft.host,
            port: Number(draft.port) || 80,
            username: draft.username,
            liveProfileToken: tk(draft.liveProfileToken),
            recordProfileToken: tk(draft.recordProfileToken),
            iconType: draft.iconType ?? null,
          };
      if (isNew && !isRtsp) body.protocol = 'onvif';
      Object.assign(body, recBody(draft, isNew ? null : cams.find((c) => c.id === draft.id)));
      const transport = transportToSend(draft);
      if (transport) body.rtspTransport = transport;
    }
    if (draft.password) body.password = draft.password;
    if (needPassword) {
      setTab(TABS[0]);
      throw new Error(PASSWORD_MOVED_TEXT);
    }
    let saved;
    setNvrErr('');
    try {
      saved = isNew ? await api.post('/api/video/cameras', body) : await api.put(`/api/video/cameras/${draft.id}`, body);
    } catch (e) {
      if (e.code === 'DETECTION_EXPIRED') setDet(null);
      if (e.code === 'NVR_UPDATE_REQUIRED') setNvrErr(e.message);
      throw e;
    }
    await reload();
    setSelId(saved.id);
    setDraft(toDraft(saved));
    setDet(null);
    return saved;
  }
  async function apply() {
    try {
      const wasNew = isNew;
      const probing = !isAuto && transportToSend(draft) === 'auto';
      const saved = await save();
      flash('ok', wasNew && saved.ptzSupported ? 'Cámara guardada (con PTZ).' : probing ? 'Cambios aplicados. El transporte de video se está probando.' : 'Cambios aplicados.');
    } catch (e) {
      flash('error', e.message);
    }
  }
  function cancel() {
    setNvrErr('');
    if (isNew) {
      setDraft(null);
      setDet(null);
    } else if (selected) setDraft(toDraft(selected));
  }
  async function remove() {
    if (!selected || !window.confirm(`¿Eliminar la cámara "${selected.name}"?`)) return;
    try {
      await api.del(`/api/video/cameras/${selected.id}`);
      await reload();
      setSelId(null);
      setDraft(null);
      flash('ok', 'Cámara eliminada.');
    } catch (e) {
      flash('error', e.message);
    }
  }
  async function probe() {
    setBusy(true);
    try {
      const saved = await save();
      if (saved.protocol === 'rtsp') {
        const cam = await api.post(`/api/video/cameras/${saved.id}/test`);
        await reload();
        setDraft(toDraft(cam));
        const parts = (cam.test?.results ?? []).map((r) => `${r.label}: ${r.ok ? describeStream(r) || 'OK' : r.message}`);
        const warns = cam.test?.warnings ?? [];
        flash(warns.length ? 'warn' : 'ok', `Conexión correcta. ${parts.join(' · ')}${warns.length ? ` — ${warns.join(' ')}` : ''}`);
      } else {
        const cam = await api.post(`/api/video/cameras/${saved.id}/probe`);
        await reload();
        setDraft(toDraft(cam));
        flash('ok', `Perfiles leídos: ${cam.profiles.length}.`);
      }
    } catch (e) {
      await reload();
      flash('error', isRtsp ? `No se pudo conectar: ${e.message}` : `No se pudo leer la cámara: ${e.message}`);
    } finally {
      setBusy(false);
    }
  }
  /** Vuelve a detectar los streams de una cámara guardada con sus credenciales (reasigna perfiles y PTZ). */
  async function redetect() {
    setBusy(true);
    try {
      await save();
      const cam = await api.post(`/api/video/cameras/${draft.id}/detect`);
      await reload();
      setDraft(toDraft(cam));
      const d = cam.detection;
      flash('ok', `Detección ${METHOD_LABEL[d.method] ?? d.method}: ${d.streams.length} stream(s)${d.ptz?.supported ? ', con PTZ' : ''}.`);
    } catch (e) {
      await reload();
      flash('error', `No se pudo detectar: ${e.message}`);
    } finally {
      setBusy(false);
    }
  }
  async function discover() {
    setDisc({ loading: true, devices: [] });
    try {
      const r = await api.post('/api/video/discover');
      setDisc({ loading: false, devices: r.devices });
    } catch (e) {
      setDisc(null);
      flash('error', e.message);
    }
  }

  const items = isNew ? [{ ...draft, id: null, name: draft.name || '(nueva cámara)', status: 'unknown' }, ...cams] : cams;
  const profiles = selected?.profiles ?? [];
  const detecting = det?.phase === 'onvif' || det?.phase === 'rtsp';
  const res = det?.result;

  return (
    <ManageLayout
      title="Cámaras"
      items={items}
      selectedId={isNew ? null : selId}
      onSelect={select}
      searchText={(c) => `${c.name} ${c.host} ${c.model ?? ''}`}
      renderItem={(c) => (
        <>
          <CamIcon cam={c} status={ST[c.status] ?? 'unknown'} title={ST_LABEL[c.status]} />{c.name}
          <span className="muted small"> {c.host}</span>
          {c.ptzSupported && <span className="muted small"> · PTZ</span>}
          {c.nvrStatus === 'offline' && <span className="muted small"> · No disponible (NVR sin conexión)</span>}
        </>
      )}
      message={msg}
      actions={
        <>
          <button className="btn" disabled={!canWrite} onClick={() => add()}>Agregar</button>
          <button className="btn" disabled={!canWrite || !selected || isNew} onClick={remove}>Eliminar</button>
          {!isRtsp && (
            <button className="btn" disabled={!canWrite || disc?.loading} onClick={discover}>
              {disc?.loading ? 'Descubriendo…' : 'Descubrir'}
            </button>
          )}
          <button className="btn" onClick={openSettings}>Ajustes</button>
          <span className="sep" />
          <button className="btn primary" disabled={!canWrite || !draft || (isAuto && !res)} title={isAuto && !res ? 'Primero detecte la cámara' : undefined} onClick={apply}>
            {isNew ? 'Guardar' : 'Aplicar'}
          </button>
          <button className="btn" disabled={!draft} onClick={cancel}>Cancelar</button>
        </>
      }
    >
      {vset && (
        <div className="info" style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <strong>Ajustes de video</strong>
            <button className="btn small" onClick={() => setVset(null)}>Cerrar</button>
          </div>
          <label className="check" style={{ marginTop: 6 }}>
            <input type="checkbox" disabled={!canWrite} checked={!!vset.quickStart} onChange={(e) => toggleQuickStart(e.target.checked)} />
            Inicio rápido (mantener la calidad SD conectada)
          </label>
          <div className="muted small">Las cámaras con dos calidades quedan conectadas en SD para que el video aparezca antes al abrirlas. Consume algo de red y CPU aunque nadie las mire; las que graban ya están siempre conectadas.</div>
          <label className="check" style={{ marginTop: 10 }}>
            <input type="checkbox" disabled={!canWrite} checked={!!vset.centralNvr} onChange={(e) => toggleCentralNvr(e.target.checked)} />
            El servidor graba las cámaras sin nodo NVR
          </label>
          {noSpace ? (
            <div className="msg warn" role="alert">Espacio insuficiente para grabar: libere disco o reduzca las retenciones manuales. Mientras tanto se conserva la retención actual.</div>
          ) : (
            <div className="muted small">{estimate != null ? `≈ ${estimate} días con el almacenamiento actual.` : 'Los días de grabación se calculan según el almacenamiento disponible; todavía no hay estimación.'}</div>
          )}
          <label className="check" style={{ marginTop: 10 }}>
            <input type="checkbox" disabled={!canWrite} checked={!!vset.convertVideo} onChange={(e) => toggleConvertVideo(e.target.checked)} />
            Convertir el video que un equipo no puede mostrar (H.265, MJPEG)
          </label>
          <div className="muted small">El servidor convierte a H.264 solo mientras alguien mira y su equipo no puede mostrar el original; consume procesador. Se graba siempre el video original.</div>
          {vset.convertAvailable === false && <div className="msg warn" role="alert">Falta FFmpeg en el servidor: no se puede convertir el video.</div>}
        </div>
      )}
      {disc && (
        <div className="info" style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <strong>Descubrimiento ONVIF (WS-Discovery)</strong>
            <button className="btn small" onClick={() => setDisc(null)}>Cerrar</button>
          </div>
          {disc.loading ? (
            <div>Buscando durante ~5 s…</div>
          ) : disc.devices.length === 0 ? (
            <div>No se encontraron cámaras en la red.</div>
          ) : (
            <table className="grid">
              <thead><tr><th>Host</th><th>Puerto</th><th>Nombre</th><th>URN</th><th /></tr></thead>
              <tbody>
                {disc.devices.map((d) => (
                  <tr key={`${d.host}:${d.port}`}>
                    <td>{d.host}</td><td>{d.port}</td>
                    <td>{d.name ?? ''}{d.brandHint === 'yoosee' && <> <span className="det-badge">Posible Yoosee</span></>}</td><td className="mono small">{d.urn}</td>
                    <td>
                      <button className="btn small" disabled={d.known} onClick={() => { add({ name: d.name || d.host, host: d.host, port: d.port, onvifPortAdv: d.port !== 80 ? String(d.port) : '' }, d.brandHint ?? ''); setDisc(null); }}>
                        {d.known ? 'Ya agregada' : 'Agregar'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
      {!draft ? (
        <div className="muted pad">Seleccione una cámara{canWrite ? ' o agregue una nueva' : ''}.</div>
      ) : (
        <>
          <ConfigConflict sync={sync} />
          <h3 className="props-title">{isNew ? 'Nueva cámara' : draft.name}</h3>
          <Tabs tabs={TABS} value={tab} onChange={setTab} />
          {nvrErr && <div className="msg error" role="alert">{nvrErr}</div>}
          <div className="tab-body">
            {tab === TABS[0] && isAuto && (
              <div className="form">
                <label>
                  Marca
                  <select disabled={ro || detecting} value={draft.brand || ''} onChange={(e) => { setDraft(applyBrand(draft, e.target.value)); setDet(null); }}>
                    <option value="">Automática</option>
                    <option value="yoosee">Yoosee</option>
                  </select>
                </label>
                {draft.brand === 'yoosee' && (
                  <div className="info">
                    <ol className="brand-guide">
                      {YOOSEE_GUIDE.map((step) => <li key={step}>{step}</li>)}
                    </ol>
                  </div>
                )}
                <label>Nombre<input disabled={ro} value={draft.name} onChange={set('name')} placeholder="Ej.: Entrada principal" /></label>
                <label>IP / host<input disabled={ro} value={draft.host} onChange={set('host')} placeholder="192.168.1.2" autoComplete="off" spellCheck="false" /></label>
                <label>Usuario<input disabled={ro} value={draft.username} onChange={set('username')} autoComplete="off" /></label>
                <label>Contraseña<input disabled={ro} type="password" value={draft.password} onChange={set('password')} autoComplete="new-password" /></label>
                <div>
                  <span>Tipo de cámara <span className="muted small">(automático: PTZ si la cámara lo soporta, si no bala)</span></span>
                  <DeviceIconPicker ariaLabel="Tipo de cámara" disabled={ro} value={draft.iconType} onChange={(v) => setDraft({ ...draft, iconType: v })} options={CAMERA_TYPES.map((id) => ({ id, label: deviceIconLabel(id) }))} autoLabel="Automático (según PTZ)" />
                </div>
                <details>
                  <summary className="muted small">Avanzado (puertos)</summary>
                  <label>Puerto ONVIF (vacío = probar los habituales)<input disabled={ro} type="number" min="1" max="65535" value={draft.onvifPortAdv} onChange={set('onvifPortAdv')} placeholder="80, 8000, 8080, 8899…" /></label>
                  <label>Puerto RTSP<input disabled={ro} type="number" min="1" max="65535" value={draft.rtspPortAdv} onChange={set('rtspPortAdv')} placeholder="554" /></label>
                </details>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <button className="btn primary" style={{ fontSize: 15, padding: '8px 28px' }} disabled={ro || detecting || !draft.host.trim()} onClick={detect}>
                    {detecting ? 'Detectando…' : 'Detectar'}
                  </button>
                  <button className="btn flat small" disabled={ro || detecting} onClick={() => { setDraft({ ...draft, detectMode: 'manual' }); setDet(null); }}>
                    Configuración manual…
                  </button>
                </div>
                {det?.phase === 'onvif' && <div className="info">Buscando ONVIF…</div>}
                {det?.phase === 'rtsp' && <div className="info">Probando rutas RTSP…</div>}
                {det?.phase === 'error' && <div className="msg error" role="alert">{det.error}</div>}
                {res && (
                  <div className="info det-card">
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <strong>Cámara detectada</strong>
                      <span className="det-badge">{METHOD_LABEL[res.method]}{res.method === 'onvif' && res.onvifPort ? ` · puerto ${res.onvifPort}` : ''}{res.method === 'rtsp' && res.family ? ` · ${res.family}` : ''}</span>
                      {res.ptz?.supported ? <span className="det-badge ok">PTZ</span> : <span className="det-badge">Sin PTZ</span>}
                      {res.rtspTransport && <span className="det-badge">Video por {transportLabel(res.rtspTransport)}</span>}
                    </div>
                    {(res.device?.manufacturer || res.device?.model) && (
                      <div className="small">{[res.device.manufacturer, res.device.model].filter(Boolean).join(' · ')}{res.device.firmware ? ` · fw ${res.device.firmware}` : ''}</div>
                    )}
                    <div className="table-wrap short">
                      <table className="grid">
                        <thead><tr><th>Stream</th><th>Resolución</th><th>Códec</th><th>FPS</th><th>Ver en vivo</th><th>Grabar</th></tr></thead>
                        <tbody>
                          {res.streams.map((s) => (
                            <tr key={s.token}>
                              <td>{s.name || s.token}{s.role ? <span className="muted small"> ({ROLE_LABEL[s.role]})</span> : null}</td>
                              <td className="nowrap">{s.width ? `${s.width}x${s.height}` : '—'}</td>
                              <td>{s.codec ?? '—'}</td>
                              <td>{s.fps ?? '—'}</td>
                              <td><input type="radio" name="det-live" aria-label={`Ver en vivo ${s.name || s.token}`} checked={det.live === s.token} onChange={() => setDet({ ...det, live: s.token })} /></td>
                              <td><input type="radio" name="det-rec" aria-label={`Grabar ${s.name || s.token}`} checked={det.record === s.token} onChange={() => setDet({ ...det, record: s.token })} /></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {res.warnings?.map((w, i) => <div key={i} className="muted small">• {w}</div>)}
                    <div>
                      <button className="btn primary" disabled={ro || !draft.name.trim()} title={!draft.name.trim() ? 'Escriba un nombre' : undefined} onClick={apply}>Guardar</button>
                    </div>
                  </div>
                )}
                <div className="muted small">La contraseña se guarda cifrada y nunca se devuelve al navegador.</div>
              </div>
            )}
            {tab === TABS[0] && !isAuto && (
              <div className="form">
                {isNew && (
                  <div>
                    <button className="btn flat small" onClick={() => setDraft({ ...draft, detectMode: 'auto', protocol: 'onvif' })}>← Volver a detección automática</button>
                  </div>
                )}
                <label>Nombre<input disabled={ro} value={draft.name} onChange={set('name')} /></label>
                <label>
                  Conexión
                  <select disabled={ro || !isNew} value={draft.protocol || 'onvif'} onChange={set('protocol')}>
                    <option value="onvif">ONVIF</option>
                    <option value="rtsp">RTSP directo</option>
                  </select>
                </label>
                {isRtsp ? (
                  <>
                    <label>
                      URL principal (obligatoria)
                      <input disabled={ro} value={draft.mainUrl ?? ''} onChange={set('mainUrl')} placeholder="rtsp://192.168.1.2:554/11" autoComplete="off" spellCheck="false" />
                    </label>
                    <label>
                      URL secundaria (opcional, calidad liviana)
                      <input disabled={ro} value={draft.subUrl ?? ''} onChange={set('subUrl')} placeholder="rtsp://192.168.1.2:554/12" autoComplete="off" spellCheck="false" />
                    </label>
                  </>
                ) : (
                  <>
                    <label>Host / IP<input disabled={ro} value={draft.host} onChange={set('host')} /></label>
                    <label>Puerto ONVIF<input disabled={ro} type="number" value={draft.port} onChange={set('port')} /></label>
                  </>
                )}
                <label>
                  Transporte de video
                  <select disabled={ro} value={draft.rtspTransport || 'tcp'} onChange={(e) => setDraft({ ...draft, rtspTransport: e.target.value, transportChosen: true })}>
                    {TRANSPORT_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                  <span className="muted small">Si la cámara conecta pero no da imagen, pruebe UDP.</span>
                </label>
                <div>
                  <span>Tipo de cámara <span className="muted small">(automático: PTZ si la cámara lo soporta, si no bala)</span></span>
                  <DeviceIconPicker ariaLabel="Tipo de cámara" disabled={ro} value={draft.iconType} onChange={(v) => setDraft({ ...draft, iconType: v })} options={CAMERA_TYPES.map((id) => ({ id, label: deviceIconLabel(id) }))} autoLabel="Automático (según PTZ)" />
                </div>
                <label>Usuario<input disabled={ro} value={draft.username} onChange={set('username')} autoComplete="off" /></label>
                <label>
                  Contraseña {!isNew && (needPassword ? '(obligatoria)' : selected?.hasPassword ? '(guardada; dejar vacío para no cambiar)' : '(sin contraseña)')}
                  <input disabled={ro} type="password" required={needPassword} aria-invalid={needPassword} value={draft.password} onChange={set('password')} autoComplete="new-password" />
                </label>
                {needPassword && <div className="msg warn" role="alert">{PASSWORD_MOVED_TEXT}</div>}
                <div className="muted small">
                  {isRtsp ? 'Si la URL trae usuario:clave se guardan aparte y la URL queda sin credenciales. ' : ''}
                  La contraseña se guarda cifrada y nunca se devuelve al navegador.
                </div>
              </div>
            )}
            {tab === TABS[1] && (isNew ? (
              <div className="muted">Disponible después de crear la cámara.</div>
            ) : (
              <>
                <div className="form">
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button className="btn" disabled={ro || busy} onClick={redetect} title="Busca de nuevo los streams con las credenciales guardadas y reasigna visualización/grabación">
                      {busy ? 'Detectando…' : 'Volver a detectar'}
                    </button>
                    <button className="btn" disabled={ro || busy} onClick={probe}>
                      {isRtsp ? (busy ? 'Probando…' : 'Probar conexión') : busy ? 'Leyendo…' : 'Leer perfiles (ONVIF)'}
                    </button>
                  </div>
                  {!isRtsp && (
                    <>
                      <label>
                        Perfil de visualización
                        <select disabled={ro || !profiles.length} value={tk(draft.liveProfileToken) ?? ''} onChange={set('liveProfileToken')}>
                          <option value="">(ninguno)</option>
                          {profiles.map((p) => <option key={p.token} value={p.token}>{p.name} ({p.width}x{p.height})</option>)}
                        </select>
                      </label>
                      <label>
                        Perfil de grabación
                        <select disabled={ro || !profiles.length} value={tk(draft.recordProfileToken) ?? ''} onChange={set('recordProfileToken')}>
                          <option value="">(ninguno)</option>
                          {profiles.map((p) => <option key={p.token} value={p.token}>{p.name} ({p.width}x{p.height})</option>)}
                        </select>
                      </label>
                    </>
                  )}
                </div>
                <div className="table-wrap short">
                  <table className="grid">
                    <thead><tr><th>Perfil</th><th>Códec</th><th>Resolución</th><th>FPS</th><th>URI RTSP</th></tr></thead>
                    <tbody>
                      {profiles.map((p) => (
                        <tr key={p.token}>
                          <td>{p.name}</td><td>{p.encoding}</td>
                          <td className="nowrap">{p.width && `${p.width}x${p.height}`}</td><td>{p.fps}</td>
                          <td className="mono small">{p.uri}</td>
                        </tr>
                      ))}
                      {profiles.length === 0 && (
                        <tr><td colSpan="5" className="muted">Sin streams. Use "Volver a detectar".</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="muted small pad">Las URI se muestran sin credenciales.</div>
              </>
            ))}
            {tab === TABS[2] && (
              <div className="form">
                <label>
                  Grabador
                  <select
                    disabled={ro}
                    value={recorderId ?? ''}
                    onChange={(e) => {
                      const v = e.target.value === '' ? null : Number(e.target.value);
                      // Al pasar a un NVR con grabación «Nunca» se propone «Siempre» (se puede volver a cambiar)
                      setNvrErr('');
                      setDraft({ ...draft, nvrId: v, recordMode: v != null && draft.recordMode === 'off' ? 'continuous' : draft.recordMode });
                    }}
                  >
                    <option value="">Servidor local</option>
                    {nvrs.map((n) => <option key={n.id} value={n.id}>{n.name}{n.status === 'offline' ? ' (sin conexión)' : ''}</option>)}
                    {draft.nvrId != null && !nvrs.some((n) => n.id === draft.nvrId) && <option value={draft.nvrId}>{draft.nvrName ?? `NVR ${draft.nvrId}`}</option>}
                  </select>
                </label>
                <label>
                  Grabación
                  <select disabled={ro} value={draft.recordMode || 'auto'} onChange={set('recordMode')}>
                    <option value="auto">Automático</option>
                    <option value="continuous">Siempre (24/7)</option>
                    <option value="off">Nunca (solo video en vivo)</option>
                  </select>
                  <span className="muted small">Automático: graba en el NVR dedicado; si no hay uno, en el servidor.</span>
                </label>
                <label>
                  Retención (días){' '}
                  <span className="muted small">(vacío = {recorderId != null ? `la del NVR${nvrs.find((n) => n.id === recorderId) ? `: ${nvrs.find((n) => n.id === recorderId).defaultRetentionDays}` : ''}` : noSpace ? 'automática; espacio insuficiente' : estimate != null ? `automática: ≈ ${estimate} días con el almacenamiento actual` : 'automática según el almacenamiento'})</span>
                  <input disabled={ro} type="number" min="1" max="3650" value={draft.retentionDays ?? ''} onChange={(e) => setDraft({ ...draft, retentionDays: e.target.value === '' ? null : e.target.value })} />
                </label>
                {noSpace && recorderId == null && draft.recordMode !== 'off' && <div className="msg warn" role="alert">Espacio insuficiente en el servidor para la retención prevista.</div>}
                {!isNew && draft.nvrId != null && draft.nvrStatus === 'offline' && <div className="msg warn">No disponible: el NVR «{draft.nvrName}» está sin conexión. Sin video en vivo ni grabaciones hasta que vuelva.</div>}
                <div className="muted small">
                  Mientras graba, la cámara se mantiene conectada y graba su stream principal; el video en vivo de la grilla sigue usando el secundario si existe.
                  {nvrs.length === 0 ? ' Para grabar en un servidor aparte, agregue un NVR en Dispositivos.' : ''}
                </div>
              </div>
            )}
            {tab === TABS[3] && (isNew ? (
              <div className="muted">Disponible después de crear la cámara.</div>
            ) : (
              <div className="form">
                <div><span className={`dot st-${ST[selected?.status] ?? 'unknown'}`} /> {ST_LABEL[selected?.status] ?? '—'}</div>
                {selected?.lastError && <div className="msg error">{selected.lastError}</div>}
                <div>Dirección IP: {selected?.host ?? '—'}</div>
                <div>Dirección MAC: {selected?.mac ?? 'No disponible'}</div>
                {!isRtsp && (
                  <>
                    <div>Fabricante: {selected?.manufacturer ?? '—'}</div>
                    <div>Modelo: {selected?.model ?? '—'}</div>
                    <div>Firmware: {selected?.firmware ?? '—'}</div>
                    <div>Número de serie: {selected?.serial ?? '—'}</div>
                  </>
                )}
                {isRtsp && <div>Conexión: RTSP directo ({selected?.host}:{selected?.port})</div>}
                <div>Transporte de video: {transportLabel(selected?.rtspTransport)}</div>
                <div>PTZ: {selected?.ptzSupported ? (ptzPresetsVisible(selected) ? 'Sí (movimiento y presets ONVIF)' : 'Sí (solo movimiento)') : 'No'}</div>
                <div className="muted small">Última verificación: {fmtDate(selected?.lastCheck)}{selected?.detectedAt ? ` · Última detección: ${fmtDate(selected.detectedAt)}` : ''}</div>
                {selected?.ptzSupported && canOperate('video') && <PtzTest key={selected.id} camera={selected} canWrite={canWrite} />}
              </div>
            ))}
          </div>
          {ro && <div className="muted small pad">Solo lectura: se requiere permiso de escritura en Video.</div>}
        </>
      )}
    </ManageLayout>
  );
}
