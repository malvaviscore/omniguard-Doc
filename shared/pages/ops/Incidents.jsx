import { useCallback, useEffect, useMemo, useState } from 'react';
import ManageLayout from '@shared/ManageLayout.jsx';
import { api, fmtDate } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useLive } from '@shared/components/hooks.jsx';
import { useConfigSync } from '@shared/components/useConfigSync.jsx';
import ProtocolRun, { isRunComplete } from '@shared/components/ProtocolRun.jsx';
import FlowViewer from '@shared/components/protocol/FlowViewer.jsx';
import { takePendingIncident } from '@shared/nav.jsx';
import { openIncidents } from '@shared/shell/tabs.mjs';

const FILTERS = [
  ['open', 'Abiertas'],
  ['closed', 'Cerradas'],
  ['all', 'Todas'],
];

/** `onAllClosed(incidencia)`: este usuario cerró aquí la última incidencia abierta. */
export default function Incidents({ onAllClosed }) {
  const { canOperate } = useAuth();
  const operate = canOperate('incidents');
  const [pending] = useState(takePendingIncident); // "Ver" del aviso de cierre
  const [list, setList] = useState([]);
  const [filter, setFilter] = useState(pending != null ? 'all' : 'open');
  const [selId, setSelId] = useState(pending);
  const [detail, setDetail] = useState(null);
  const [protocols, setProtocols] = useState([]);
  const [creating, setCreating] = useState(false);
  const [newProto, setNewProto] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [notes, setNotes] = useState({}); // stepRowId -> texto en edición
  const [closing, setClosing] = useState(false); // formulario de cierre sin completar (protocolos con diagrama)
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState(null);

  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 6000);
  };

  const reloadList = useCallback(
    () =>
      api
        .get('/api/incidents')
        .then((l) => {
          setList(l);
          return l;
        })
        .catch((e) => {
          flash('error', e.message);
          return null;
        }),
    []
  );
  const loadDetail = useCallback((id) => api.get(`/api/incidents/${id}`).then(setDetail).catch(() => setDetail(null)), []);

  const loadProtocols = useCallback(() => api.get('/api/protocols').then(setProtocols).catch(() => setProtocols([])), []);
  useEffect(() => {
    reloadList();
    loadProtocols();
  }, [reloadList, loadProtocols]);
  useConfigSync('incidents', loadProtocols, { entity: 'protocol' });
  useEffect(() => {
    setNotes({});
    setEarly({});
    setClosing(false);
    setReason('');
    if (selId == null) setDetail(null);
    else loadDetail(selId);
  }, [selId, loadDetail]);

  // 'incident:update' trae la incidencia completa; 'connect' refresca todo.
  useLive(['incident:update'], (inc) => {
    if (!inc?.id) {
      reloadList();
      if (selId != null) loadDetail(selId);
      return;
    }
    setList((l) => {
      const { steps, edges, log, ...summary } = inc; // eslint-disable-line no-unused-vars
      const i = l.findIndex((x) => x.id === inc.id);
      if (i === -1) return [summary, ...l];
      const copy = l.slice();
      copy[i] = summary;
      return copy;
    });
    if (inc.id === selId) setDetail(inc);
  });

  const items = useMemo(() => list.filter((i) => filter === 'all' || i.state === filter), [list, filter]);
  const isOpen = detail?.state === 'open';
  const flowDone = isRunComplete(detail);
  const [showDiagram, setShowDiagram] = useState(false);
  const [notice, setNotice] = useState('');
  const [early, setEarly] = useState({}); // key del paso -> ISO hasta el que falta el tiempo mínimo (409 TOO_EARLY)

  async function toggleStep(step, done) {
    try {
      setDetail(await api.put(`/api/incidents/${detail.id}/steps/${step.id}`, { done }));
    } catch (e) {
      flash('error', e.message);
    }
  }
  async function saveNote(step) {
    const text = notes[step.id];
    if (text === undefined || text === (step.note ?? '')) return;
    try {
      setDetail(await api.put(`/api/incidents/${detail.id}/steps/${step.id}`, { note: text }));
      setNotes((n) => {
        const { [step.id]: _drop, ...rest } = n; // eslint-disable-line no-unused-vars
        return rest;
      });
    } catch (e) {
      flash('error', e.message);
    }
  }
  async function runCall(fn, stepKey = null) {
    setNotice('');
    try {
      setDetail(await fn());
      return true;
    } catch (e) {
      if (e.code === 'TOO_EARLY') {
        if (stepKey) setEarly((m) => ({ ...m, [stepKey]: new Date(Date.now() + Number(e.data?.remainingSeconds ?? 0) * 1000).toISOString() }));
        setNotice(e.message || 'Todavía es pronto para avanzar este paso.');
      } else if (e.code === 'STALE_STEP' && e.data?.incident) {
        setDetail(e.data.incident);
        setNotice('Otro operador ya avanzó este paso. Se actualizó el procedimiento.');
      } else {
        flash('error', e.message);
        if (e.status === 409) loadDetail(detail.id);
      }
      return false;
    }
  }
  const advance = (key, result, extras = {}) => runCall(() => api.post(`/api/incidents/${detail.id}/advance`, { key, result, note: extras.note, value: extras.value }), key);
  const skip = (key, reason) => runCall(() => api.post(`/api/incidents/${detail.id}/skip`, { key, reason }), key);
  const back = (key) => runCall(() => api.post(`/api/incidents/${detail.id}/back`, { key }));
  const comment = async (note) => {
    if (!(await runCall(() => api.post(`/api/incidents/${detail.id}/comment`, { note })))) throw new Error('comment');
  };
  async function closeIncident(force = false) {
    if (detail.flow && !flowDone && !force) return setClosing(true); // sin completar: pide el motivo
    if (!force && !window.confirm(`¿Cerrar la incidencia "${detail.title}"?`)) return;
    try {
      const done = await api.post(`/api/incidents/${detail.id}/close`, force ? { force: true, reason } : {});
      setClosing(false);
      setReason('');
      setSelId(null);
      setDetail(null);
      flash('ok', 'Incidencia cerrada.');
      // Se decide con la lista recién cargada: si no queda ninguna abierta se cierra la pestaña.
      const fresh = await reloadList();
      if (fresh && openIncidents(fresh) === 0) onAllClosed?.(done);
    } catch (e) {
      flash('error', e.message);
    }
  }
  async function create() {
    try {
      const inc = await api.post('/api/incidents', { protocolId: Number(newProto), title: newTitle.trim() || undefined });
      setCreating(false);
      setNewProto('');
      setNewTitle('');
      await reloadList();
      setFilter('open');
      setSelId(inc.id);
      flash('ok', 'Incidencia creada.');
    } catch (e) {
      flash('error', e.message);
    }
  }

  return (
    <ManageLayout
      title="Incidencias"
      items={items}
      selectedId={creating ? null : selId}
      onSelect={(i) => {
        setCreating(false);
        setSelId(i.id);
        setMsg(null);
      }}
      searchText={(i) => `${i.title} ${i.protocolName ?? ''} #${i.id}`}
      renderItem={(i) => (
        <>
          <span className={`dot ${i.state === 'open' ? 'st-fault' : 'st-online'}`} title={i.state === 'open' ? 'Abierta' : 'Cerrada'} /> {i.title}
          <span className="muted small"> {i.doneCount}/{i.stepCount}</span>
        </>
      )}
      message={msg}
      actions={
        <>
          <select className="filter-select" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filtrar incidencias">
            {FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <span className="sep" />
          <button className="btn" disabled={!operate} onClick={() => { setCreating(true); setMsg(null); }}>Nueva incidencia</button>
          <button className="btn primary" disabled={!operate || !isOpen || creating} onClick={() => closeIncident()}>Cerrar incidencia</button>
        </>
      }
    >
      {creating ? (
        <>
          <h3 className="props-title">Nueva incidencia</h3>
          <div className="form">
            <label>
              Protocolo
              <select value={newProto} onChange={(e) => setNewProto(e.target.value)}>
                <option value="">(elegir)</option>
                {protocols.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label>
              Título (opcional)
              <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} maxLength={200} placeholder="Por defecto, el nombre del protocolo" />
            </label>
            <div className="row-actions">
              <button className="btn primary" disabled={!newProto} onClick={create}>Crear</button>
              <button className="btn" onClick={() => setCreating(false)}>Cancelar</button>
            </div>
          </div>
        </>
      ) : !detail ? (
        <div className="muted pad">Seleccione una incidencia.</div>
      ) : (
        <>
          <h3 className="props-title">{detail.title}</h3>
          <div className="form wide">
            <div className="muted small">
              #{detail.id} · Protocolo: {detail.protocolName ?? '—'} · {isOpen ? 'Abierta' : 'Cerrada'} · abierta por {detail.openedBy ?? '—'} el {fmtDate(detail.openedAt)}
              {detail.closedAt ? ` · cerrada por ${detail.closedBy ?? '—'} el ${fmtDate(detail.closedAt)}` : ''}
            </div>
            {!operate && <div className="msg warn">Su usuario no tiene permiso para operar incidencias (solo lectura).</div>}
            {detail.flow && (
              <>
                <ProtocolRun run={detail} operate={operate} notice={notice} early={early} onAdvance={advance} onBack={back} onSkip={skip} onComment={comment} />
                <div className="row-actions">
                  <button type="button" className="btn small" onClick={() => setShowDiagram((s) => !s)}>{showDiagram ? 'Ocultar diagrama' : 'Ver diagrama'}</button>
                </div>
                {showDiagram && <div className="inc-diagram"><FlowViewer run={detail} /></div>}
                {closing && isOpen && (
                  <div className="alarm-close-form">
                    <label>
                      Motivo para cerrar sin completar el protocolo (obligatorio)
                      <textarea rows={2} maxLength={500} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
                    </label>
                    <div className="row-actions">
                      <button type="button" className="btn primary" disabled={!reason.trim()} onClick={() => closeIncident(true)}>Cerrar sin completar</button>
                      <button type="button" className="btn" onClick={() => { setClosing(false); setReason(''); }}>Cancelar</button>
                    </div>
                  </div>
                )}
              </>
            )}
            <ol className="steps-list">
              {!detail.flow && detail.steps.map((s) => (
                <li key={s.id} className="step-row step-block">
                  <label className="check">
                    <input type="checkbox" checked={s.done} disabled={!operate || !isOpen} onChange={(e) => toggleStep(s, e.target.checked)} />
                    <span>{s.ord}. {s.text}{s.required ? <span className="muted small"> (obligatorio)</span> : null}</span>
                  </label>
                  {s.done && <span className="muted small nowrap">{s.doneBy} · {fmtDate(s.doneAt)}</span>}
                  <input
                    className="step-note"
                    disabled={!operate || !isOpen}
                    placeholder="Nota"
                    value={notes[s.id] ?? s.note ?? ''}
                    maxLength={1000}
                    onChange={(e) => setNotes((n) => ({ ...n, [s.id]: e.target.value }))}
                    onBlur={() => saveNote(s)}
                  />
                </li>
              ))}
            </ol>
            {!detail.flow && detail.steps.length === 0 && <div className="muted">El protocolo no tiene pasos.</div>}
          </div>
        </>
      )}
    </ManageLayout>
  );
}
