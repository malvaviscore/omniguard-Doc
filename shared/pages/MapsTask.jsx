import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, fmtDate } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import ManageLayout, { Tabs } from '../ManageLayout.jsx';
import { IconMap } from '../icons.jsx';
import { useConfigSync, ConfigConflict } from '../components/useConfigSync.jsx';
import { useLicenseStatus } from '../components/LicenseBanner.jsx';
import { useDevices } from '../components/useDevices.jsx';
import { useMapImage } from '../components/useMapImage.jsx';
import MapCanvas, { MapMarker, ItemIcon, itemIconData, kindText } from '../components/MapCanvas.jsx';

const MAX_BYTES = 15 * 1024 * 1024;
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const ACCEPT = '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp';
const DRAG_TYPE = 'text/omni-map-item';
const TABS = ['Dispositivos', 'Cámaras', 'Mapas'];
const TAB_KIND = { Dispositivos: 'device', Cámaras: 'camera', Mapas: 'map' };

// Borrador: solo los elementos del plano (el nombre y la imagen se guardan por separado, de inmediato).
const toDraft = (m) => ({ id: m.id, items: (m.items ?? []).map((i) => ({ ...i, key: `s${i.id}`, label: i.label ?? '' })) });
const fingerprint = (x) =>
  JSON.stringify((x?.items ?? []).map((i) => [i.kind, i.refId, Math.round(i.x * 10000), Math.round(i.y * 10000), i.rotation, i.label || '']));
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const normRot = (r) => ((Math.round(Number(r) || 0) % 360) + 360) % 360;

/** Valida el archivo en el navegador (el servidor valida de nuevo por contenido). Devuelve un mensaje de error o ''. */
function checkFile(f) {
  if (!f) return 'Elija un archivo de imagen.';
  const okExt = /\.(png|jpe?g|webp)$/i.test(f.name);
  if (!okExt || (f.type && !TYPES.includes(f.type))) return 'Formato no permitido: solo PNG, JPG o WebP.';
  if (f.size > MAX_BYTES) return 'La imagen supera 15 MB.';
  if (f.size === 0) return 'El archivo está vacío.';
  return '';
}

/** Lee un archivo como base64 (sin el prefijo data:). */
function readBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    r.readAsDataURL(file);
  });
}

export default function MapsTask() {
  const { can } = useAuth();
  const lic = useLicenseStatus();
  const expired = !!lic?.readOnly;
  const canWrite = can('maps', 'write') && !expired;
  const ro = !canWrite;

  const [maps, setMaps] = useState([]);
  const [selId, setSelId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [draft, setDraft] = useState(null);
  const [selKey, setSelKey] = useState(null);
  const [tab, setTab] = useState(TABS[0]);
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(null); // { name, file }
  const [nameDraft, setNameDraft] = useState('');
  const [cameras, setCameras] = useState([]);
  const { devices } = useDevices();

  const canvasRef = useRef(null);
  const replaceRef = useRef(null);
  const createFileRef = useRef(null);
  const dragRef = useRef(null);
  const uid = useRef(0);
  const selIdRef = useRef(null);
  selIdRef.current = selId;

  const flash = useCallback((kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg((m) => (m && m.text === text ? null : m)), 6000);
  }, []);

  const loadCameras = useCallback(() => api.get('/api/video/cameras', { silent: true }).then(setCameras).catch(() => setCameras([])), []);
  useEffect(() => {
    loadCameras();
  }, [loadCameras]);

  const reload = useCallback(async () => {
    try {
      const list = await api.get('/api/maps');
      setMaps(list);
      const id = selIdRef.current;
      if (id != null) {
        if (list.some((m) => m.id === id)) setDetail(await api.get(`/api/maps/${id}`));
        else setDetail(null);
      }
      loadCameras();
    } catch (e) {
      flash('error', e.message);
    }
  }, [flash, loadCameras]);
  useEffect(() => {
    reload();
  }, [reload]);

  const selected = detail && detail.id === selId ? detail : null;
  const sync = useConfigSync('maps', reload, { entity: 'map', selId, selected, draft, isNew: false, toDraft, fingerprint, setDraft, setSelId });
  const { src, error: imgError } = useMapImage(selected);
  const dirty = !!(draft && selected && fingerprint(draft) !== fingerprint(toDraft(selected)));

  // El campo de nombre sigue al nombre del servidor (cambia al seleccionar otro mapa o si otro usuario lo renombra).
  useEffect(() => {
    setNameDraft(selected?.name ?? '');
  }, [selected?.id, selected?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  async function select(m) {
    if (m.id === null) return;
    if (dirty && !window.confirm('Hay cambios sin guardar en este mapa. ¿Descartarlos?')) return;
    setCreating(null);
    setSelKey(null);
    setQ('');
    try {
      const d = await api.get(`/api/maps/${m.id}`);
      setDetail(d);
      setSelId(d.id);
      setDraft(toDraft(d));
      setMsg(null);
    } catch (e) {
      flash('error', e.message);
    }
  }

  // --- creación / imagen / nombre / borrado ---
  function startCreate() {
    if (dirty && !window.confirm('Hay cambios sin guardar en este mapa. ¿Descartarlos?')) return;
    setCreating({ name: '', file: null });
    setSelId(null);
    setDetail(null);
    setDraft(null);
  }
  async function submitCreate() {
    const err = checkFile(creating.file);
    if (err) return flash('error', err);
    if (!creating.name.trim()) return flash('error', 'El nombre es requerido.');
    setBusy(true);
    try {
      const imageBase64 = await readBase64(creating.file);
      const m = await api.post('/api/maps', { name: creating.name.trim(), imageBase64 });
      setCreating(null);
      setDetail(m);
      setSelId(m.id);
      setDraft(toDraft(m));
      await reload();
      flash('ok', 'Mapa creado.');
    } catch (e) {
      flash('error', e.message);
    } finally {
      setBusy(false);
    }
  }
  async function rename() {
    setBusy(true);
    try {
      const m = await api.put(`/api/maps/${selected.id}`, { name: nameDraft.trim() });
      setDetail(m);
      await reload();
      flash('ok', 'Mapa renombrado.');
    } catch (e) {
      flash('error', e.message);
    } finally {
      setBusy(false);
    }
  }
  async function replaceImage(e) {
    const f = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!f || !selected) return;
    const err = checkFile(f);
    if (err) return flash('error', err);
    setBusy(true);
    try {
      const imageBase64 = await readBase64(f);
      const m = await api.put(`/api/maps/${selected.id}`, { imageBase64 });
      setDetail(m);
      await reload();
      flash('ok', 'Imagen reemplazada.');
    } catch (e2) {
      flash('error', e2.message);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!selected || !window.confirm(`¿Eliminar el mapa "${selected.name}" y todos sus elementos? Esta acción no se puede deshacer.`)) return;
    setBusy(true);
    try {
      await api.del(`/api/maps/${selected.id}`);
      setSelId(null);
      setDetail(null);
      setDraft(null);
      setSelKey(null);
      await reload();
      flash('ok', 'Mapa eliminado.');
    } catch (e) {
      flash('error', e.message);
    } finally {
      setBusy(false);
    }
  }

  // --- elementos del plano (borrador local) ---
  const items = draft?.items ?? [];
  const setItems = (fn) => setDraft((d) => (d ? { ...d, items: fn(d.items) } : d));
  const update = (key, patch) => setItems((l) => l.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  const placed = useMemo(() => new Set(items.map((i) => `${i.kind}:${i.refId}`)), [items]);
  const chosen = items.find((i) => i.key === selKey) ?? null;

  function addItem(kind, ref, x, y) {
    if (ro || placed.has(`${kind}:${ref.id}`)) return;
    const n = items.length;
    const item = {
      key: `n${++uid.current}`,
      kind,
      refId: ref.id,
      refName: ref.name,
      refCategory: kind === 'device' ? ref.category : undefined,
      refKind: kind === 'device' ? ref.kind ?? null : undefined,
      refIcon: kind === 'device' ? ref.icon ?? null : undefined,
      refIconType: kind === 'camera' ? ref.iconType ?? null : undefined,
      refPtzSupported: kind === 'camera' ? !!ref.ptzSupported : undefined,
      refPtzPresets: kind === 'camera' ? (ref.ptzPresets ?? null) : undefined,
      x: clamp01(x ?? 0.5 + ((n % 5) - 2) * 0.03),
      y: clamp01(y ?? 0.5 + ((Math.floor(n / 5) % 5) - 2) * 0.03),
      rotation: 0,
      label: '',
    };
    setItems((l) => [...l, item]);
    setSelKey(item.key);
  }
  const lookup = (kind, id) => (kind === 'device' ? devices.find((d) => d.id === id) : kind === 'camera' ? cameras.find((c) => c.id === id) : maps.find((m) => m.id === id));
  function onDropData(data, x, y) {
    const ref = lookup(data.kind, data.refId);
    if (ref) addItem(data.kind, ref, x, y);
  }
  function removeChosen() {
    if (!chosen) return;
    setItems((l) => l.filter((i) => i.key !== chosen.key));
    setSelKey(null);
  }

  // Mover marcadores arrastrándolos
  const startMove = (it) => (e) => {
    setSelKey(it.key);
    if (ro || e.button !== 0) return;
    dragRef.current = { key: it.key, id: e.pointerId };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const doMove = (e) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    const c = canvasRef.current?.toCoords(e.clientX, e.clientY);
    if (c) update(d.key, { x: clamp01(c.x), y: clamp01(c.y) });
  };
  const endMove = (e) => {
    if (dragRef.current?.id === e.pointerId) dragRef.current = null;
  };

  async function save() {
    setBusy(true);
    try {
      const body = {
        items: items.map((i) => ({
          kind: i.kind, refId: i.refId, x: clamp01(i.x), y: clamp01(i.y), rotation: normRot(i.rotation), label: i.label?.trim() ? i.label.trim() : null,
        })),
      };
      const m = await api.put(`/api/maps/${selected.id}/items`, body);
      setDetail(m);
      setDraft(toDraft(m));
      setSelKey(null);
      await reload();
      flash('ok', 'Cambios guardados.');
    } catch (e) {
      flash('error', e.message);
    } finally {
      setBusy(false);
    }
  }
  function discard() {
    if (selected) {
      setDraft(toDraft(selected));
      setSelKey(null);
    }
  }

  // --- paleta ---
  const kind = TAB_KIND[tab];
  const paletteAll = kind === 'device' ? devices : kind === 'camera' ? cameras : maps.filter((m) => m.id !== selId);
  const palette = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? paletteAll.filter((r) => `${r.name} ${r.location ?? ''} ${r.host ?? ''}`.toLowerCase().includes(t)) : paletteAll;
  }, [paletteAll, q]);

  const listItems = creating ? [{ id: null, name: creating.name || '(nuevo mapa)' }, ...maps] : maps;

  return (
    <ManageLayout
      title="Mapas"
      items={listItems}
      selectedId={creating ? null : selId}
      onSelect={select}
      searchText={(m) => m.name}
      renderItem={(m) => (
        <>
          <IconMap width={16} height={16} style={{ verticalAlign: 'middle', marginRight: 6 }} aria-hidden="true" />
          {m.name}
          {m.width && <span className="muted small"> {m.width}×{m.height}</span>}
        </>
      )}
      message={msg}
      actions={
        <>
          <button className="btn" disabled={ro || busy} onClick={startCreate}>Nuevo mapa</button>
          <button className="btn" disabled={ro || busy || !selected} onClick={() => replaceRef.current?.click()}>Reemplazar imagen</button>
          <button className="btn" disabled={ro || busy || !selected} onClick={remove}>Eliminar</button>
          <span className="sep" />
          <button className="btn primary" disabled={ro || busy || !dirty} onClick={save}>Guardar</button>
          <button className="btn" disabled={!dirty || busy} onClick={discard}>Descartar</button>
          {dirty && <span className="map-dirty" role="status">● Cambios sin guardar</span>}
          <input ref={replaceRef} type="file" accept={ACCEPT} hidden onChange={replaceImage} />
        </>
      }
    >
      {creating ? (
        <>
          <h3 className="props-title">Nuevo mapa</h3>
          <div className="form">
            <label>
              Nombre
              <input value={creating.name} maxLength={120} onChange={(e) => setCreating({ ...creating, name: e.target.value })} />
            </label>
            <label>
              Imagen del plano (PNG, JPG o WebP, hasta 15 MB)
              <input
                ref={createFileRef}
                type="file"
                accept={ACCEPT}
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  const err = f ? checkFile(f) : '';
                  if (err) {
                    flash('error', err);
                    e.target.value = '';
                    return setCreating({ ...creating, file: null });
                  }
                  setCreating({ ...creating, file: f, name: creating.name || (f ? f.name.replace(/\.[^.]+$/, '') : '') });
                }}
              />
            </label>
            <div className="row-actions">
              <button className="btn primary" disabled={busy || !creating.file || !creating.name.trim()} onClick={submitCreate}>
                {busy ? 'Subiendo…' : 'Crear'}
              </button>
              <button className="btn" disabled={busy} onClick={() => setCreating(null)}>Cancelar</button>
            </div>
          </div>
        </>
      ) : !selected || !draft ? (
        <div className="muted pad">Seleccione un mapa{canWrite ? ' o cree uno nuevo' : ''}.</div>
      ) : (
        <div className="map-editor">
          <ConfigConflict sync={sync} />
          <div className="map-head">
            <input
              className="map-name"
              value={nameDraft}
              maxLength={120}
              disabled={ro}
              onChange={(e) => setNameDraft(e.target.value)}
              aria-label="Nombre del mapa"
            />
            <button className="btn small" disabled={ro || busy || !nameDraft.trim() || nameDraft.trim() === selected.name} onClick={rename}>
              Renombrar
            </button>
            <span className="muted small">{selected.width}×{selected.height} px · modificado {fmtDate(selected.updatedAt)}</span>
          </div>
          {ro && (
            <div className="muted small">
              {expired ? 'Licencia vencida: el mapa está en modo solo lectura.' : 'Solo lectura: se requiere permiso de escritura en Mapas.'}
            </div>
          )}
          {imgError && <div className="msg error">{imgError}</div>}
          <div className="map-work">
            <MapCanvas
              ref={canvasRef}
              src={src}
              width={selected.width}
              height={selected.height}
              onBackgroundClick={() => setSelKey(null)}
              onDropData={ro ? undefined : onDropData}
              dropType={DRAG_TYPE}
            >
              {({ scale }) =>
                items.map((it) => (
                  <MapMarker
                    key={it.key}
                    item={it}
                    scale={scale}
                    selected={it.key === selKey}
                    onPointerDown={startMove(it)}
                    onPointerMove={doMove}
                    onPointerUp={endMove}
                    title={`${kindText(it.kind)}: ${it.refName}${it.label ? ` (${it.label})` : ''}`}
                  />
                ))
              }
            </MapCanvas>
            <aside className="map-side">
              <div className="map-sel">
                <div className="map-side-title">Elemento seleccionado</div>
                {!chosen ? (
                  <div className="muted small">Haga clic en un elemento del plano para editarlo.</div>
                ) : (
                  <div className="form">
                    <div className="map-sel-name">
                      <ItemIcon kind={chosen.kind} category={chosen.refCategory} data={itemIconData(chosen)} width={16} height={16} />
                      <strong>{chosen.refName}</strong>
                      <span className="muted small">{kindText(chosen.kind)}</span>
                    </div>
                    <label>
                      Etiqueta (opcional)
                      <input disabled={ro} value={chosen.label} maxLength={80} onChange={(e) => update(chosen.key, { label: e.target.value })} />
                    </label>
                    <label>
                      Rotación (0–359°)
                      <span className="row-actions">
                        <button type="button" className="btn small" disabled={ro} onClick={() => update(chosen.key, { rotation: normRot(chosen.rotation - 15) })}>−15°</button>
                        <input
                          type="number"
                          min="0"
                          max="359"
                          disabled={ro}
                          value={chosen.rotation}
                          onChange={(e) => update(chosen.key, { rotation: e.target.value === '' ? 0 : normRot(e.target.value) })}
                          style={{ width: 76 }}
                        />
                        <button type="button" className="btn small" disabled={ro} onClick={() => update(chosen.key, { rotation: normRot(chosen.rotation + 15) })}>+15°</button>
                      </span>
                    </label>
                    <div>
                      <button type="button" className="btn small" disabled={ro} onClick={removeChosen}>Quitar del plano</button>
                    </div>
                  </div>
                )}
              </div>
              <Tabs tabs={TABS} value={tab} onChange={(t) => { setTab(t); setQ(''); }} />
              <div className="map-palette">
                <input className="search" placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} />
                {!ro && <div className="muted small map-palette-hint">Arrastre al plano (o doble clic para agregar).</div>}
                <ul>
                  {palette.map((r) => {
                    const isPlaced = placed.has(`${kind}:${r.id}`);
                    return (
                      <li
                        key={r.id}
                        className={isPlaced ? 'placed' : ''}
                        draggable={!ro && !isPlaced}
                        onDragStart={(e) => {
                          e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ kind, refId: r.id }));
                          e.dataTransfer.effectAllowed = 'copy';
                        }}
                        onDoubleClick={() => addItem(kind, r)}
                        title={isPlaced ? 'Ya está en el plano' : 'Arrastrar al plano'}
                      >
                        <ItemIcon kind={kind} category={r.category} data={r} width={16} height={16} />
                        <span className="map-pal-name">{r.name}</span>
                        {isPlaced && <span className="muted small"> · en el plano</span>}
                      </li>
                    );
                  })}
                  {palette.length === 0 && <li className="muted empty">{paletteAll.length === 0 ? 'Sin elementos disponibles.' : 'Sin resultados'}</li>}
                </ul>
              </div>
            </aside>
          </div>
        </div>
      )}
    </ManageLayout>
  );
}
