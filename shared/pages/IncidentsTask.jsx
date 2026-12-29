import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import ManageLayout, { Tabs } from '../ManageLayout.jsx';
import { useConfigSync, ConfigConflict } from '../components/useConfigSync.jsx';
import ProtocolFlowEditor, { cloneFlow, emptyFlow, flowFingerprint, flowStepCount, flowToPayload } from '../components/ProtocolFlowEditor.jsx';
import { TYPES } from '../components/protocol/model.js';

// ---------------- Protocolos ----------------
const PTABS = ['Identidad', 'Diagrama'];
const fp = (x) => JSON.stringify([x.name, x.description, flowFingerprint(x)]);

/** Valida la forma básica de un JSON importado; devuelve el mensaje de error o null. */
function checkImport(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return 'El archivo no tiene el formato de un protocolo.';
  if (!Array.isArray(d.nodes) || !Array.isArray(d.edges)) return 'El archivo debe tener las listas «nodes» y «edges».';
  if (d.nodes.length > 300 || d.edges.length > 800) return 'El diagrama es demasiado grande (máximo 300 nodos y 800 conexiones).';
  for (const n of d.nodes) {
    if (!n || typeof n.key !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(n.key)) return 'Hay un nodo con identificador inválido.';
    if (n.type !== 'decision' && !TYPES[n.type]) return `El nodo «${n.key}» tiene un tipo desconocido.`;
  }
  const keys = new Set(d.nodes.map((n) => n.key));
  if (keys.size !== d.nodes.length) return 'Hay nodos con identificador repetido.';
  for (const e of d.edges) if (!e || !keys.has(e.from) || !keys.has(e.to)) return 'Hay una conexión que apunta a un nodo inexistente.';
  return null;
}

export default function IncidentsTask() {
  const { can } = useAuth();
  const canWrite = can('incidents', 'write');
  const fileRef = useRef(null);
  const csvRef = useRef(null);
  const [list, setList] = useState([]);
  const [selId, setSelId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [tab, setTab] = useState(PTABS[0]);
  const [msg, setMsg] = useState(null);

  const reload = useCallback(() => api.get('/api/protocols').then(setList), []);
  useEffect(() => {
    reload();
  }, [reload]);

  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 5000);
  };
  const isNew = draft && draft.id === null;
  const selected = list.find((p) => p.id === selId) ?? null;
  const ro = !canWrite;
  const clone = (p) => ({ id: p.id, name: p.name, description: p.description ?? '', ...cloneFlow(p) });

  const sync = useConfigSync('incidents', reload, { entity: 'protocol', selId, selected, draft, isNew, toDraft: clone, fingerprint: fp, setDraft, setSelId });
  const [flowError, setFlowError] = useState(null);
  const dirty = !!draft && (isNew || (!!selected && fp(draft) !== fp(clone(selected))));
  const confirmDiscard = () => !dirty || window.confirm('Hay cambios sin guardar en este protocolo. ¿Descartarlos?');

  function select(p) {
    if (p.id !== selId && !confirmDiscard()) return;
    setSelId(p.id);
    setDraft(p.id === null ? p : clone(p));
    setMsg(null);
    setFlowError(null);
  }
  function add() {
    if (!confirmDiscard()) return;
    setSelId(null);
    setDraft({ id: null, name: '', description: '', ...emptyFlow() });
    setTab(PTABS[0]);
    setFlowError(null);
  }
  async function apply() {
    try {
      const body = { name: draft.name, description: draft.description, ...flowToPayload(draft) };
      const saved = isNew ? await api.post('/api/protocols', body) : await api.put(`/api/protocols/${draft.id}`, body);
      await reload();
      setSelId(saved.id);
      setDraft(clone(saved));
      setFlowError(null);
      flash('ok', 'Cambios aplicados.');
    } catch (e) {
      setFlowError(e.message);
      setTab(PTABS[1]);
      flash('error', e.message);
    }
  }
  function cancel() {
    setFlowError(null);
    if (isNew) setDraft(null);
    else if (selected) setDraft(clone(selected));
  }
  const setFlow = (f) => setDraft((d) => ({ ...d, nodes: f.nodes, edges: f.edges }));
  async function remove() {
    if (!selected || !window.confirm(`¿Eliminar el protocolo "${selected.name}"?`)) return;
    try {
      await api.del(`/api/protocols/${selected.id}`);
      await reload();
      setSelId(null);
      setDraft(null);
      flash('ok', 'Protocolo eliminado.');
    } catch (e) {
      flash('error', e.message);
    }
  }
  async function duplicate() {
    if (!selected || isNew || !confirmDiscard()) return;
    try {
      const copy = await api.post(`/api/protocols/${selected.id}/duplicate`, {});
      await reload();
      setSelId(copy.id);
      setDraft(clone(copy));
      setFlowError(null);
      flash('ok', `Protocolo duplicado como «${copy.name}».`);
    } catch (e) {
      flash('error', e.message);
    }
  }
  function exportJson() {
    if (!draft) return;
    const data = { name: draft.name, description: draft.description, ...flowToPayload(draft), version: 1 };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(draft.name || 'protocolo').replace(/[^\w\-áéíóúñÁÉÍÓÚÑ ]+/g, '').trim().replace(/\s+/g, '-') || 'protocolo'}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function importJson(ev) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    try {
      if (file.size > 1024 * 1024) throw new Error('El archivo supera 1 MB.');
      let data;
      try {
        data = JSON.parse(await file.text());
      } catch {
        throw new Error('El archivo no es un JSON válido.');
      }
      const bad = checkImport(data);
      if (bad) throw new Error(bad);
      if (!confirmDiscard()) return;
      setSelId(null);
      setDraft({ id: null, name: String(data.name ?? '').slice(0, 120) || 'Protocolo importado', description: String(data.description ?? '').slice(0, 1000), ...cloneFlow(data) });
      setTab(PTABS[1]);
      setFlowError(null);
      flash('ok', 'Protocolo importado. Revíselo y aplique los cambios para guardarlo.');
    } catch (e) {
      flash('error', e.message);
    }
  }
  /** Descarga el protocolo guardado como CSV con BOM UTF-8 (para que Excel muestre bien las tildes). */
  async function exportCsv() {
    if (!selected || isNew) return;
    try {
      const { blob, filename } = await api.file(`/api/protocols/${selected.id}/export.csv`);
      const head = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
      const hasBom = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf;
      const out = new Blob(hasBom ? [blob] : [new Uint8Array([0xef, 0xbb, 0xbf]), blob], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(out);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `protocolo-${selected.id}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      flash('error', e.message);
    }
  }
  /** Importa un CSV como protocolo nuevo (se envía como text/csv, sin BOM). */
  async function importCsv(ev) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    try {
      if (file.size > 1024 * 1024) throw new Error('El archivo supera 1 MB.');
      if (!confirmDiscard()) return;
      const text = (await file.text()).replace(/^\uFEFF/, '');
      const name = file.name.replace(/\.csv$/i, '').slice(0, 120);
      const created = await api.postText(`/api/protocols/import-csv?name=${encodeURIComponent(name)}`, text, 'text/csv; charset=utf-8');
      await reload();
      setSelId(created.id);
      setDraft(clone(created));
      setTab(PTABS[1]);
      setFlowError(null);
      flash('ok', `Protocolo importado como «${created.name}».`);
    } catch (e) {
      flash('error', e.message);
    }
  }
  const items = isNew ? [{ ...draft, name: draft.name || '(nuevo protocolo)' }, ...list] : list;

  return (
    <ManageLayout
      title="Protocolos"
      items={items}
      selectedId={isNew ? null : selId}
      onSelect={select}
      searchText={(p) => p.name}
      renderItem={(p) => (
        <>
          {p.name} <span className="muted small">{flowStepCount(p)} {flowStepCount(p) === 1 ? 'paso' : 'pasos'}</span>
        </>
      )}
      message={msg}
      actions={
        <>
          <button className="btn" disabled={!canWrite} onClick={add}>Agregar</button>
          <button className="btn" disabled={!canWrite || !selected || isNew} onClick={remove}>Eliminar</button>
          <button className="btn" disabled={!canWrite || !selected || isNew} onClick={duplicate} title="Crea una copia del protocolo guardado">Duplicar</button>
          <button className="btn" disabled={!draft} onClick={exportJson} title="Descarga el diagrama como archivo JSON">Exportar JSON</button>
          <button className="btn" disabled={!canWrite} onClick={() => fileRef.current?.click()} title="Carga un diagrama desde un archivo JSON como protocolo nuevo">Importar JSON</button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={importJson} />
          <button className="btn" disabled={!selected || isNew} onClick={exportCsv} title="Descarga el protocolo guardado como CSV (abre bien en Excel)">Exportar CSV</button>
          <button className="btn" disabled={!canWrite} onClick={() => csvRef.current?.click()} title="Crea un protocolo nuevo desde un archivo CSV">Importar CSV</button>
          <input ref={csvRef} type="file" accept="text/csv,.csv" hidden onChange={importCsv} />
          <span className="sep" />
          <button className="btn primary" disabled={!canWrite || !draft} onClick={apply}>Aplicar</button>
          <button className="btn" disabled={!draft} onClick={cancel}>Cancelar</button>
        </>
      }
    >
      {!draft ? (
        <div className="muted pad">Seleccione un protocolo{canWrite ? ' o agregue uno nuevo' : ''}.</div>
      ) : (
        <>
          <ConfigConflict sync={sync} />
          <h3 className="props-title">
            {isNew ? 'Nuevo protocolo' : draft.name}
            {dirty && <span className="map-dirty" role="status">● Cambios sin guardar</span>}
          </h3>
          <Tabs tabs={PTABS} value={tab} onChange={setTab} />
          <div className="tab-body">
            {tab === PTABS[0] && (
              <div className="form">
                <label>Nombre<input disabled={ro} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
                <label>Descripción<input disabled={ro} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>
              </div>
            )}
            {tab === PTABS[1] && (
              <ProtocolFlowEditor
                key={draft.id ?? 'new'}
                flow={{ nodes: draft.nodes, edges: draft.edges }}
                onChange={(f) => {
                  setFlowError(null);
                  setFlow(f);
                }}
                readOnly={ro}
                error={flowError}
                ownId={draft.id}
              />
            )}
          </div>
          {ro && <div className="muted small pad">Solo lectura: se requiere permiso de escritura en Protocolos.</div>}
        </>
      )}
    </ManageLayout>
  );
}
