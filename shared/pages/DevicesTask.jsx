import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { api, fmtDate } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import ManageLayout, { Tabs } from '../ManageLayout.jsx';
import { useDevices, StatusDot, STATUS_LABEL } from '../components/useDevices.jsx';
import { useConfigSync, ConfigConflict, deviceDraft as toDraft, deviceFingerprint } from '../components/useConfigSync.jsx';
import { Modal } from '../components/credentials/common.jsx';
import { CamIcon } from '../icons.jsx';
import { DeviceIcon, DeviceIconPicker, NON_CAMERA_ICONS, deviceIconName } from '../deviceIcons.jsx';
import { useNav, requestVideoSelect } from '../nav.jsx';
import IntercomConfig, { emptyIntercomConfig, intercomPayload } from '../components/IntercomConfig.jsx';
import NvrPanel, { nvrSummary } from '../components/NvrPanel.jsx';

const EMPTY = { id: null, name: '', type: '', location: '', mqttUsername: '', mqttPassword: '', category: 'generic', icon: null };
const TABS = ['Identidad', 'Conexión MQTT', 'Estado e historial'];
const INTERCOM_TABS = ['Identidad', 'Intercomunicador', 'Estado e historial'];
const CATEGORY_LABEL = { cctv: 'CCTV', access: 'Control de acceso', generic: 'Genérico', intercom: 'Intercomunicador', nvr: 'NVR' };
// Estado de las cámaras expresado con el vocabulario de los equipos (error = sin conexión).
const CAM_STATUS = { online: 'online', error: 'offline', unknown: 'unknown' };
const DRAG_TYPE = 'application/x-omni-items';
const NONE = 'none'; // clave del grupo "Sin grupo"

const itemKey = (kind, id) => `${kind === 'camera' ? 'c' : 'd'}:${id}`;

export default function DevicesTask() {
  const { can, hasPrivilege, user, moduleEnabled } = useAuth();
  const nav = useNav();
  const canGroups = can('devices', 'write');
  const canVideo = can('video', 'read');
  const { devices: allDevices, reload: reloadDevices } = useDevices();
  const [cams, setCams] = useState([]);
  const [groups, setGroups] = useState([]);
  const [selKey, setSelKey] = useState(null); // 'd:ID' | 'c:ID'
  const [draft, setDraft] = useState(null);
  const [tab, setTab] = useState(TABS[0]);
  const [msg, setMsg] = useState(null);
  const [history, setHistory] = useState([]);
  const [checked, setChecked] = useState(() => new Set());
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [dragKeys, setDragKeys] = useState(null);
  const [dropOn, setDropOn] = useState(null);
  const [dialog, setDialog] = useState(null); // { type: 'new'|'rename'|'delete'|'move', group?, text?, target? }
  const [dialogErr, setDialogErr] = useState('');
  const [secretOnce, setSecretOnce] = useState(null); // { id, value }: contraseña SIP recién generada (se muestra una sola vez)
  const [hostInfo, setHostInfo] = useState({ host: '', port: 5060 });
  const [nvrs, setNvrs] = useState([]); // nodos NVR (estado, cámaras y disco) de /api/nvr
  const [addingNvr, setAddingNvr] = useState(false);

  const loadExtra = useCallback(() => {
    api.get('/api/device-groups', { silent: true }).then(setGroups).catch(() => setGroups([]));
    if (canVideo) api.get('/api/video/cameras', { silent: true }).then(setCams).catch(() => setCams([]));
    else setCams([]);
    api.get('/api/nvr', { silent: true }).then(setNvrs).catch(() => setNvrs([]));
  }, [canVideo]);
  const reload = useCallback(() => Promise.all([reloadDevices(), loadExtra()]), [reloadDevices, loadExtra]);
  useEffect(() => {
    loadExtra();
  }, [loadExtra]);
  // Cambios de grupos, cámaras y equipos hechos por otros usuarios.
  useConfigSync(['devices', 'video', 'access'], reload);
  // El estado, el disco y las cámaras de los NVR cambian solos: se refrescan cada 20 s.
  useEffect(() => {
    const t = setInterval(() => api.get('/api/nvr', { silent: true }).then(setNvrs).catch(() => {}), 20000);
    return () => clearInterval(t);
  }, []);
  const nvrByDevice = useMemo(() => new Map(nvrs.map((n) => [n.deviceId, n])), [nvrs]);

  // Lista unificada: equipos MQTT (con su categoría) y cámaras.
  const items = useMemo(() => {
    const out = allDevices.map((d) => ({
      key: itemKey('device', d.id), kind: 'device', id: d.id, name: d.name, groupId: d.groupId ?? null,
      category: d.category ?? 'generic', status: d.status ?? 'unknown', sub: d.category === 'nvr' ? [nvrSummary(nvrByDevice.get(d.id)), d.location].filter(Boolean).join(' · ') : d.location, raw: d,
    }));
    for (const c of cams) {
      out.push({
        key: itemKey('camera', c.id), kind: 'camera', id: c.id, name: c.name, groupId: c.groupId ?? null,
        category: 'cctv', status: CAM_STATUS[c.status] ?? 'unknown', sub: c.nvrName ? `${c.host} · NVR ${c.nvrName}` : c.host, raw: c,
      });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [allDevices, cams, nvrByDevice]);
  const byKey = useMemo(() => new Map(items.map((i) => [i.key, i])), [items]);
  const canWriteItem = (it) => (it.kind === 'camera' ? can('video', 'write') : can(it.category === 'access' ? 'access' : 'devices', 'write'));
  const anyMovable = items.some(canWriteItem);

  const selItem = selKey ? byKey.get(selKey) ?? null : null;
  const selDevice = selItem?.kind === 'device' ? selItem.raw : null;
  const selCam = selItem?.kind === 'camera' ? selItem.raw : null;
  const selId = selDevice?.id ?? null;
  const selNvr = selDevice?.category === 'nvr' ? nvrByDevice.get(selDevice.id) ?? null : null;
  const isNvrSel = addingNvr || selDevice?.category === 'nvr';
  const isNew = !!draft && draft.id === null;
  const isIntercom = draft?.category === 'intercom';
  const tabs = isIntercom ? INTERCOM_TABS : TABS;
  const curTab = tabs.includes(tab) ? tab : tabs[0];
  const isAdmin = isNew ? can('devices', 'write') : selItem ? canWriteItem(selItem) : can('devices', 'write');
  const sync = useConfigSync('devices', reloadDevices, {
    selId, selected: selDevice, draft, isNew, toDraft, fingerprint: deviceFingerprint, setDraft, setSelId: (id) => setSelKey(id == null ? null : itemKey('device', id)),
  });

  useEffect(() => {
    if (selDevice && !isNew && selDevice.category !== 'nvr') setDraft(toDraft(selDevice));
    else if (!isNew) setDraft(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selKey]);

  useEffect(() => {
    if (curTab === 'Estado e historial' && selId) {
      api.get(`/api/devices/${selId}/history?limit=50`).then(setHistory).catch(() => setHistory([]));
    }
  }, [curTab, selId, selDevice?.lastSeen, selDevice?.status]);

  // Datos del servidor SIP para configurar el equipo (solo los puede leer quien gestiona la telefonía).
  useEffect(() => {
    if (!isIntercom) return;
    api.get('/api/telephony/settings', { silent: true }).then((s) => setHostInfo({ host: s.publicHost ?? '', port: s.sipPort ?? 5060 })).catch(() => {});
  }, [isIntercom]);

  // Se quitan de la selección múltiple los elementos que dejaron de existir.
  useEffect(() => {
    setChecked((s) => {
      const next = new Set([...s].filter((k) => byKey.has(k)));
      return next.size === s.size ? s : next;
    });
  }, [byKey]);

  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 5000);
  };
  const set = (k) => (e) => setDraft({ ...draft, [k]: e.target.value });

  function select(it) {
    setSelKey(it.key);
    setAddingNvr(false);
    setDraft(it.kind === 'device' && it.category !== 'nvr' ? toDraft(it.raw) : null);
    setSecretOnce((s) => (s && s.id === it.id ? s : null));
    setMsg(null);
  }
  function add() {
    setAddingNvr(false);
    setSelKey(null);
    setDraft({ ...EMPTY });
    setTab(TABS[0]);
  }
  function addNvr() {
    setSelKey(null);
    setDraft(null);
    setSecretOnce(null);
    setAddingNvr(true);
  }
  function addIntercom() {
    setAddingNvr(false);
    setSelKey(null);
    setSecretOnce(null);
    setDraft({ id: null, name: '', type: 'Intercomunicador', location: '', category: 'intercom', config: emptyIntercomConfig() });
    setTab(INTERCOM_TABS[0]);
  }
  async function regenerateSecret() {
    if (!selDevice || !window.confirm('¿Regenerar la contraseña SIP? El equipo dejará de registrarse hasta que se le cargue la nueva.')) return;
    try {
      const r = await api.post(`/api/devices/${selDevice.id}/sip-secret`, {});
      setSecretOnce({ id: selDevice.id, value: r.sipSecretPlain ?? r.sipSecret ?? r.secret ?? '' });
      await reloadDevices();
      flash('ok', 'Contraseña SIP regenerada.');
    } catch (e) {
      flash('error', e.message);
    }
  }
  /** Contraseña SIP escrita por el usuario. Devuelve true si se guardó. */
  async function saveSecret(password) {
    if (!selDevice) return false;
    try {
      const r = await api.post(`/api/devices/${selDevice.id}/sip-secret`, { password });
      // Un servidor anterior ignora la contraseña escrita y devuelve una generada: hay que mostrarla.
      setSecretOnce(r.sipSecretPlain ? { id: selDevice.id, value: r.sipSecretPlain } : null);
      await reloadDevices();
      if (r.sipSecretPlain) flash('error', 'Este servidor no admite elegir la contraseña: generó una.');
      else flash('ok', 'Contraseña SIP guardada. Cargue la misma en el equipo.');
      return !r.sipSecretPlain;
    } catch (e) {
      flash('error', e.message);
      return false;
    }
  }
  async function apply() {
    try {
      let body = { ...draft };
      if (draft.category === 'intercom') {
        body = { name: draft.name, type: draft.type, location: draft.location, category: 'intercom', icon: draft.icon ?? null, config: intercomPayload(draft.config) };
        if (isNew && draft.sipPassword) body.sipPassword = draft.sipPassword;
      } else if (!body.mqttPassword) delete body.mqttPassword;
      const saved = isNew ? await api.post('/api/devices', body) : await api.put(`/api/devices/${draft.id}`, body);
      await reloadDevices();
      setSelKey(itemKey('device', saved.id));
      setDraft(toDraft(saved));
      if (saved.sipSecretPlain) setSecretOnce({ id: saved.id, value: saved.sipSecretPlain });
      flash('ok', 'Cambios aplicados.');
    } catch (e) {
      flash('error', e.message);
    }
  }
  function cancel() {
    if (isNew) setDraft(null);
    else if (selDevice) setDraft(toDraft(selDevice));
  }
  async function remove() {
    if (!selDevice) return;
    setDialog({ type: 'removeDevice' });
  }
  async function doRemove() {
    try {
      await api.del(`/api/devices/${selDevice.id}`);
      await reloadDevices();
      setSelKey(null);
      setDraft(null);
      setDialog(null);
      flash('ok', 'Dispositivo eliminado.');
    } catch (e) {
      setDialog(null);
      flash('error', e.message);
    }
  }

  // ---- Grupos ----
  const groupItems = useMemo(() => {
    const m = new Map([[NONE, []]]);
    for (const g of groups) m.set(g.id, []);
    for (const it of items) {
      const k = it.groupId != null && m.has(it.groupId) ? it.groupId : NONE;
      m.get(k).push(it);
    }
    return m;
  }, [groups, items]);

  async function moveTo(groupId, keys) {
    const list = [...keys].map((k) => byKey.get(k)).filter(Boolean).filter((it) => (it.groupId ?? null) !== groupId);
    if (list.length === 0) return;
    if (!list.every(canWriteItem)) {
      flash('error', 'No tiene permiso para mover alguno de los elementos.');
      return;
    }
    try {
      await api.post('/api/device-groups/move', { groupId, items: list.map((it) => ({ kind: it.kind, id: it.id })) });
      await reload();
      setChecked(new Set());
      const g = groups.find((x) => x.id === groupId);
      flash('ok', `${list.length} ${list.length === 1 ? 'elemento movido' : 'elementos movidos'} a «${g?.name ?? 'Sin grupo'}».`);
    } catch (e) {
      flash('error', e.message);
    }
  }

  // ---- Cámaras arrastradas a un NVR ----
  const isNvrAdmin = can('devices', 'write') && !!user?.roles?.includes('Administrador');
  const camerasOf = (keys) => [...(keys ?? [])].map((k) => byKey.get(k)).filter((it) => it?.kind === 'camera');
  /** Suma las cámaras a ese grabador (las que tenía otro grabador pasan a este). «Nunca» se respeta. */
  async function assignToNvr(nvr, keys, force = false) {
    const cameras = camerasOf(keys);
    const list = cameras.filter((it) => it.raw.nvrId !== nvr.id);
    if (!cameras.length) return flash('error', 'Solo se pueden asociar cámaras a un NVR.');
    if (!list.length) return flash('ok', cameras.length === 1 ? `«${cameras[0].name}» ya graba en «${nvr.name}».` : `Esas cámaras ya graban en «${nvr.name}».`);
    try {
      const r = await api.put(`/api/nvr/${nvr.id}/cameras`, { cameraIds: list.map((it) => it.id), add: true, record: false, force });
      setDialog(null);
      await reload();
      setChecked(new Set());
      const never = list.filter((it) => it.raw.recordMode === 'off').length;
      flash(r.warning ? 'warn' : 'ok', [
        list.length === 1 ? `«${list[0].name}» asociada a «${nvr.name}».` : `${list.length} cámaras asociadas a «${nvr.name}».`,
        never ? `${never === list.length ? 'No graba' : `${never} no graba`}${never === 1 ? '' : 'n'}: tiene${never === 1 ? '' : 'n'} la grabación en «Nunca».` : '',
        r.warning ?? '',
      ].filter(Boolean).join(' '));
    } catch (e) {
      if (e.status === 409 && e.data?.error === 'OVER_CAPACITY') {
        setDialogErr('');
        setDialog({ type: 'nvrOver', nvr, keys: [...keys], capacity: e.data.capacity, requested: e.data.requested });
      } else {
        setDialog(null);
        flash('error', e.message);
      }
    }
  }
  /** Propiedades de destino para soltar cámaras sobre un NVR ({} si no corresponde: el resto del arrastre sigue igual). */
  function nvrDropProps(nvr, zone) {
    if (!nvr || !isNvrAdmin || !dragKeys || !camerasOf(dragKeys).length) return {};
    return {
      onDragOver: (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (dropOn !== zone) setDropOn(zone);
      },
      onDragLeave: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && dropOn === zone) setDropOn(null);
      },
      onDrop: (e) => {
        e.preventDefault();
        const keys = [...dragKeys];
        endDrag();
        assignToNvr(nvr, keys);
      },
    };
  }

  async function submitDialog() {
    setDialogErr('');
    if (dialog.type === 'nvrOver') return assignToNvr(dialog.nvr, dialog.keys, true);
    try {
      if (dialog.type === 'new') {
        await api.post('/api/device-groups', { name: dialog.text });
      } else if (dialog.type === 'rename') {
        await api.put(`/api/device-groups/${dialog.group.id}`, { name: dialog.text });
      } else if (dialog.type === 'delete') {
        await api.del(`/api/device-groups/${dialog.group.id}`);
      } else if (dialog.type === 'move') {
        const target = dialog.target === '' || dialog.target === NONE ? null : Number(dialog.target);
        await moveTo(target, checked);
      }
      setDialog(null);
      if (dialog.type !== 'move') {
        await reload();
        flash('ok', dialog.type === 'new' ? 'Grupo creado.' : dialog.type === 'rename' ? 'Grupo renombrado.' : 'Grupo eliminado; sus dispositivos quedaron sin grupo.');
      }
    } catch (e) {
      setDialogErr(e.message);
    }
  }

  function onDragStart(e, it) {
    const keys = checked.has(it.key) ? [...checked] : [it.key];
    const movable = keys.filter((k) => byKey.get(k) && canWriteItem(byKey.get(k)));
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(movable));
    e.dataTransfer.setData('text/plain', it.name);
    e.dataTransfer.effectAllowed = 'move';
    setDragKeys(new Set(movable));
  }
  const endDrag = () => {
    setDragKeys(null);
    setDropOn(null);
  };
  function onDrop(e, groupId) {
    e.preventDefault();
    let keys = [];
    try {
      keys = JSON.parse(e.dataTransfer.getData(DRAG_TYPE) || '[]');
    } catch {
      keys = [];
    }
    endDrag();
    if (keys.length) moveTo(groupId, keys);
  }
  const toggleCollapse = (k) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const toggleCheck = (k) =>
    setChecked((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  function renderRow(it) {
    const movable = canWriteItem(it);
    const zone = `nvr:${it.id}`;
    const drop = it.category === 'nvr' ? nvrDropProps(nvrByDevice.get(it.id), zone) : {};
    return (
      <li
        key={it.key}
        className={`dg-item ${it.key === selKey ? 'sel' : ''} ${dragKeys?.has(it.key) ? 'dragging' : ''} ${drop.onDrop && dropOn === zone ? 'drop' : ''}`}
        draggable={movable}
        onDragStart={movable ? (e) => onDragStart(e, it) : undefined}
        onDragEnd={endDrag}
        {...drop}
        onClick={() => select(it)}
        title={`${CATEGORY_LABEL[it.category]}${it.sub ? ` · ${it.sub}` : ''}`}
      >
        {anyMovable && (
          <input
            type="checkbox"
            checked={checked.has(it.key)}
            disabled={!movable}
            onClick={(e) => e.stopPropagation()}
            onChange={() => toggleCheck(it.key)}
            aria-label={`Seleccionar ${it.name}`}
          />
        )}
        {it.kind === 'camera' && <CamIcon cam={it.raw} status={it.status === 'offline' ? 'alarm' : it.status} title="Cámara" />}
        {it.kind !== 'camera' && <span className="cam-ico inherit"><DeviceIcon name={deviceIconName(it.raw)} size={16} /></span>}
        <StatusDot status={it.status} />
        <span className="dg-label">
          {it.name} <span className="muted small">{CATEGORY_LABEL[it.category]}{it.sub ? ` · ${it.sub}` : ''}</span>
        </span>
      </li>
    );
  }

  function renderList({ query }) {
    const match = (it) => !query || `${it.name} ${it.sub ?? ''} ${CATEGORY_LABEL[it.category]} ${it.raw.type ?? ''} ${it.raw.model ?? ''}`.toLowerCase().includes(query);
    const sections = [...groups.map((g) => ({ key: g.id, group: g, name: g.name })), { key: NONE, group: null, name: 'Sin grupo' }];
    return (
      <ul>
        {isNew && (
          <li className="sel dg-item" onClick={() => {}}>
            <StatusDot status="unknown" /> <span className="dg-label">{draft.name || '(nuevo dispositivo)'}</span>
          </li>
        )}
        {sections.map((s) => {
          const all = groupItems.get(s.key) ?? [];
          const list = all.filter(match);
          if (query && list.length === 0) return null;
          const open = !!query || !collapsed.has(s.key);
          const target = s.group ? s.group.id : null;
          const canDrop = anyMovable;
          return (
            <Fragment key={`g${s.key}`}>
                <li
                  className={`dg-head ${dropOn === s.key ? 'drop' : ''}`}
                  onClick={() => toggleCollapse(s.key)}
                  onDragOver={canDrop && dragKeys ? (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (dropOn !== s.key) setDropOn(s.key); } : undefined}
                  onDragLeave={() => dropOn === s.key && setDropOn(null)}
                  onDrop={canDrop ? (e) => onDrop(e, target) : undefined}
                >
                  <span className={`dg-chev ${open ? 'open' : ''}`} aria-hidden="true">▸</span>
                  <span className="dg-name">{s.name}</span>
                  <span className="dg-count">{all.length}</span>
                  {s.group && canGroups && (
                    <>
                      <button type="button" className="dg-btn" title="Renombrar grupo" aria-label={`Renombrar ${s.name}`} onClick={(e) => { e.stopPropagation(); setDialogErr(''); setDialog({ type: 'rename', group: s.group, text: s.group.name }); }}>✎</button>
                      <button type="button" className="dg-btn" title="Eliminar grupo" aria-label={`Eliminar ${s.name}`} onClick={(e) => { e.stopPropagation(); setDialogErr(''); setDialog({ type: 'delete', group: s.group }); }}>✕</button>
                    </>
                  )}
                </li>
                {open && list.map(renderRow)}
                {open && list.length === 0 && (
                  <li className="dg-empty muted">{all.length ? 'Sin coincidencias' : anyMovable ? 'Arrastre dispositivos aquí' : 'Sin dispositivos'}</li>
                )}
            </Fragment>
          );
        })}
      </ul>
    );
  }

  const listHeader = (
    <div className="dg-tools">
      {canGroups && <button type="button" className="btn small" onClick={() => { setDialogErr(''); setDialog({ type: 'new', text: '' }); }}>Nuevo grupo</button>}
      {anyMovable && (
        <button type="button" className="btn small" disabled={checked.size === 0} onClick={() => { setDialogErr(''); setDialog({ type: 'move', target: NONE }); }}>
          Mover a grupo…{checked.size ? ` (${checked.size})` : ''}
        </button>
      )}
      {checked.size > 0 && <button type="button" className="btn small flat" onClick={() => setChecked(new Set())}>Limpiar selección</button>}
    </div>
  );

  const panelDrop = selNvr ? nvrDropProps(selNvr, 'nvr-panel') : {};
  const ro = !isAdmin;
  const groupNameOf = (gid) => groups.find((g) => g.id === gid)?.name ?? 'Sin grupo';

  return (
    <>
      <ManageLayout
        title="Dispositivos"
        items={items}
        selectedId={null}
        onSelect={select}
        searchText={(d) => d.name}
        listHeader={listHeader}
        renderList={renderList}
        message={msg}
        actions={
          <>
            <button className="btn" disabled={!can('devices', 'write')} onClick={add}>Agregar</button>
            {moduleEnabled('telephony') && <button className="btn" disabled={!can('devices', 'write')} onClick={addIntercom}>Agregar intercomunicador</button>}
            <button className="btn" disabled={!isNvrAdmin} onClick={addNvr} title={isNvrAdmin ? undefined : 'Solo el Administrador puede agregar NVR'}>Agregar NVR</button>
            <button className="btn" disabled={!isAdmin || !selDevice || isNew || isNvrSel} onClick={remove} title={isNvrSel ? 'Los NVR se eliminan desde su propio panel' : undefined}>Eliminar</button>
            <span className="sep" />
            <button className="btn primary" disabled={!isAdmin || !draft || isNvrSel} onClick={apply}>Aplicar</button>
            <button className="btn" disabled={!draft || isNvrSel} onClick={cancel}>Cancelar</button>
          </>
        }
      >
        {addingNvr ? (
          <NvrPanel
            isNew
            canWrite={isNvrAdmin}
            groups={groups}
            cams={cams}
            nvrs={nvrs}
            flash={flash}
            onCancel={() => setAddingNvr(false)}
            onSaved={async (n) => {
              await reload();
              setAddingNvr(false);
              if (n?.deviceId != null) setSelKey(itemKey('device', n.deviceId));
            }}
          />
        ) : selNvr ? (
          <div className={`nvr-drop ${panelDrop.onDrop ? (dropOn === 'nvr-panel' ? 'over' : 'ready') : ''}`} {...panelDrop}>
          <NvrPanel
            key={selNvr.id}
            nvr={selNvr}
            canWrite={isNvrAdmin}
            groups={groups}
            cams={cams}
            nvrs={nvrs}
            flash={flash}
            onCancel={() => {}}
            onSaved={() => reload()}
            onDeleted={async () => {
              setSelKey(null);
              await reload();
            }}
          />
          </div>
        ) : selCam ? (
          <>
            <h3 className="props-title">{selCam.name}</h3>
            <div className="form">
              <div><CamIcon cam={selCam} status={CAM_STATUS[selCam.status] === 'offline' ? 'alarm' : CAM_STATUS[selCam.status]} /> <StatusDot status={CAM_STATUS[selCam.status] ?? 'unknown'} /> {STATUS_LABEL[CAM_STATUS[selCam.status] ?? 'unknown']}</div>
              <div>Categoría: <strong>CCTV</strong></div>
              <div>Dirección: {selCam.host}{selCam.port ? `:${selCam.port}` : ''}</div>
              <div>Marca y modelo: {[selCam.manufacturer, selCam.model].filter(Boolean).join(' ') || '—'}</div>
              <div>Grupo: {groupNameOf(selCam.groupId)}</div>
              <div className="muted small">Última verificación: {fmtDate(selCam.lastCheck)}</div>
              <div>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => {
                    requestVideoSelect(selCam.id);
                    nav('/cfg-video');
                  }}
                >
                  Editar en Video
                </button>
              </div>
              <div className="muted small">Las cámaras se configuran en la pantalla de Video.</div>
            </div>
          </>
        ) : !draft ? (
          <div className="muted pad">Seleccione un dispositivo{can('devices', 'write') ? ' o agregue uno nuevo' : ''}.</div>
        ) : (
          <>
            <ConfigConflict sync={sync} />
            <h3 className="props-title">{isNew ? (isIntercom ? 'Nuevo intercomunicador' : 'Nuevo dispositivo') : draft.name}</h3>
            <Tabs tabs={tabs} value={curTab} onChange={setTab} />
            <div className="tab-body">
              {curTab === TABS[0] && (
                <div className="form">
                  <label>Nombre<input disabled={ro} value={draft.name} onChange={set('name')} /></label>
                  <label>Tipo<input disabled={ro} value={draft.type} onChange={set('type')} placeholder="Sensor, control de acceso…" /></label>
                  <label>Ubicación<input disabled={ro} value={draft.location} onChange={set('location')} /></label>
                  <div>
                    <span>Ícono <span className="muted small">(automático según la categoría)</span></span>
                    <DeviceIconPicker ariaLabel="Ícono del dispositivo" disabled={ro} value={draft.icon} onChange={(v) => setDraft({ ...draft, icon: v })} options={NON_CAMERA_ICONS} />
                  </div>
                  {!isNew && <div className="muted small">Categoría: {CATEGORY_LABEL[draft.category] ?? draft.category} · Grupo: {groupNameOf(draft.groupId)} · ID del dispositivo: {draft.id}</div>}
                </div>
              )}
              {curTab === INTERCOM_TABS[1] && isIntercom && (
                <IntercomConfig
                  draft={draft}
                  setDraft={setDraft}
                  ro={ro}
                  isNew={isNew}
                  devices={allDevices}
                  cameras={cams}
                  canManage={hasPrivilege('manage_telephony')}
                  secretOnce={secretOnce && secretOnce.id === draft.id ? secretOnce : null}
                  onRegenerate={regenerateSecret}
                  onSaveSecret={saveSecret}
                  hostInfo={hostInfo}
                />
              )}
              {curTab === TABS[1] && !isIntercom && (
                <div className="form">
                  <label>Usuario MQTT<input disabled={ro} value={draft.mqttUsername} onChange={set('mqttUsername')} autoComplete="off" /></label>
                  <label>
                    Contraseña MQTT {isNew ? '(mín. 8)' : '(dejar vacío para no cambiar)'}
                    <input disabled={ro} type="password" value={draft.mqttPassword} onChange={set('mqttPassword')} autoComplete="new-password" />
                  </label>
                  {!isNew && (
                    <div className="info">
                      <div>Tópico de publicación: <code>omnicontrol/devices/{draft.id}/health</code></div>
                      <div>Suscripción permitida: <code>omnicontrol/devices/{draft.id}/#</code></div>
                      <div>MQTT TCP 1883 · MQTT sobre WebSocket 8883</div>
                    </div>
                  )}
                </div>
              )}
              {curTab === TABS[2] && (isNew ? (
                <div className="muted">Disponible después de crear el dispositivo.</div>
              ) : (
                <>
                  <div className="form">
                    <div><StatusDot status={selDevice?.status} /> {STATUS_LABEL[selDevice?.status] ?? '—'}</div>
                    <div className="muted small">Último contacto: {fmtDate(selDevice?.lastSeen)}</div>
                  </div>
                  <div className="table-wrap short">
                    <table className="grid">
                      <thead><tr><th>Fecha</th><th>Estado</th><th>Datos</th></tr></thead>
                      <tbody>
                        {history.map((h) => (
                          <tr key={h.id}>
                            <td className="nowrap">{fmtDate(h.ts)}</td>
                            <td>{STATUS_LABEL[h.status] ?? h.status}</td>
                            <td className="mono small">{h.payload ? JSON.stringify(h.payload) : ''}</td>
                          </tr>
                        ))}
                        {history.length === 0 && <tr><td colSpan="3" className="muted">Sin historial.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </>
              ))}
            </div>
            {ro && <div className="muted small pad">Solo lectura: se requiere permiso de escritura para modificar.</div>}
          </>
        )}
      </ManageLayout>

      {dialog && (
        <Modal
          title={
            dialog.type === 'new' ? 'Nuevo grupo' : dialog.type === 'rename' ? 'Renombrar grupo' : dialog.type === 'delete' ? 'Eliminar grupo'
              : dialog.type === 'move' ? 'Mover a grupo' : dialog.type === 'nvrOver' ? 'Se supera la capacidad del NVR' : 'Eliminar dispositivo'
          }
          onClose={() => setDialog(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setDialog(null)}>Cancelar</button>
              <button
                type="button"
                className="btn primary"
                disabled={(dialog.type === 'new' || dialog.type === 'rename') && !dialog.text?.trim()}
                onClick={dialog.type === 'removeDevice' ? doRemove : submitDialog}
              >
                {dialog.type === 'new' ? 'Crear' : dialog.type === 'rename' ? 'Guardar' : dialog.type === 'move' ? 'Mover' : dialog.type === 'nvrOver' ? 'Asociar de todos modos' : 'Eliminar'}
              </button>
            </>
          }
        >
          {(dialog.type === 'new' || dialog.type === 'rename') && (
            <label className="rep-field">
              <span>Nombre del grupo</span>
              <input autoFocus maxLength={80} value={dialog.text} onChange={(e) => setDialog({ ...dialog, text: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && dialog.text.trim()) submitDialog(); }} />
            </label>
          )}
          {dialog.type === 'delete' && (
            <div className="dg-confirm">
              <p>¿Eliminar el grupo «{dialog.group.name}»?</p>
              <p className="muted small">Sus dispositivos y cámaras no se borran: quedan en «Sin grupo».</p>
            </div>
          )}
          {dialog.type === 'removeDevice' && <p>¿Eliminar el dispositivo «{selDevice?.name}»? Esta acción no se puede deshacer.</p>}
          {dialog.type === 'nvrOver' && <p>«{dialog.nvr.name}» admite {dialog.capacity} cámaras y quedaría con {dialog.requested}. ¿Asociarlas de todos modos?</p>}
          {dialog.type === 'move' && (
            <label className="rep-field">
              <span>Mover {checked.size} {checked.size === 1 ? 'elemento' : 'elementos'} a</span>
              <select value={dialog.target} onChange={(e) => setDialog({ ...dialog, target: e.target.value })}>
                <option value={NONE}>Sin grupo</option>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </label>
          )}
          {dialogErr && <div className="msg error">{dialogErr}</div>}
        </Modal>
      )}
    </>
  );
}


