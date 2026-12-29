import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Tabs } from '@shared/ManageLayout.jsx';
import { AlarmIcon } from '@shared/icons.jsx';
import { api, fmtDate } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useLive } from '@shared/components/hooks.jsx';
import { useConfigSync } from '@shared/components/useConfigSync.jsx';
import { useNav } from '@shared/nav.jsx';
import { useManualTrigger } from '@shared/components/ManualTrigger.jsx';
import { EvIcon, Prio, StatusChip, Due, OwnerText, fmtElapsed, useNow } from '@shared/components/alarmUi.jsx';
import { ExportDialog } from '@shared/components/AlarmOps.jsx';

const TABS = ['Activas', 'Historial', 'Disparo manual'];
const SOURCE_LABEL = { manual: 'Manual', device_status: 'Dispositivo', mqtt_input: 'Entrada MQTT', automation: 'Automatización' };
const SCOPES = [['all', 'Todas'], ['mine', 'Mis alarmas'], ['free', 'Sin dueño']];

export default function Alarms() {
  const { user, canOperate, hasPrivilege } = useAuth();
  const canExport = hasPrivilege('export_incident');
  const [expanded, setExpanded] = useState(() => new Set()); // padres colaborativos con sus subincidentes desplegados
  const [exporting, setExporting] = useState(null);
  const navigate = useNav();
  const manual = useManualTrigger();
  const operate = canOperate('alarms');
  const now = useNow(1000);
  const [tab, setTab] = useState(TABS[0]);
  const [active, setActive] = useState([]);
  const [history, setHistory] = useState([]);
  const [manualList, setManualList] = useState([]);
  const [states, setStates] = useState([]);
  const [cats, setCats] = useState([]);
  const [scope, setScope] = useState('all');
  const [statusF, setStatusF] = useState('');
  const [catF, setCatF] = useState('');
  const [msg, setMsg] = useState(null);

  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 5000);
  };

  const reload = useCallback(() => {
    api.get('/api/alarm-events/active').then(setActive).catch((e) => flash('error', e.message));
    api.get('/api/alarm-events/history?limit=200').then(setHistory).catch(() => {});
  }, []);
  const loadRef = useCallback(() => {
    api.get('/api/incident-states', { silent: true }).then(setStates).catch(() => setStates([]));
    api.get('/api/alarm-categories', { silent: true }).then(setCats).catch(() => setCats([]));
    api.get('/api/alarms/manual', { silent: true }).then(setManualList).catch(() => setManualList([]));
  }, []);
  useEffect(() => {
    reload();
    loadRef();
  }, [reload, loadRef]);
  useConfigSync('alarms', loadRef);
  useLive(['alarm:event'], reload); // también se dispara en 'connect'

  async function act(ev, action) {
    if (action === 'close' && !window.confirm(`¿Cerrar la alarma "${ev.alarmName}"?`)) return;
    try {
      await api.post(`/api/alarm-events/${ev.id}/${action}`, action === 'close' ? {} : undefined);
      flash('ok', action === 'ack' ? 'Alarma reconocida.' : 'Alarma cerrada.');
      reload();
    } catch (e) {
      flash('error', e.message);
    }
  }

  // Prioridad (mayor primero) y antigüedad (la más antigua primero).
  const rows = useMemo(
    () =>
      active
        .filter((e) => (scope === 'mine' ? e.ownerUserId === user.id : scope === 'free' ? e.ownerUserId == null : true))
        .filter((e) => !statusF || e.status === statusF)
        .filter((e) => !catF || String(e.categoryId ?? '') === catF)
        .sort((a, b) => b.priority - a.priority || Date.parse(a.activatedAt) - Date.parse(b.activatedAt)),
    [active, scope, statusF, catF, user.id]
  );
  const unacked = active.filter((e) => e.status === 'new').length;
  const stateName = (key) => states.find((s) => s.key === key)?.name ?? key;
  const toggleExpand = (id) => setExpanded((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="task-pane">
      <div className="toolbar">
        <strong>Alarmas</strong>
        <span className="legend"><span className={`dot ${unacked ? 'st-alarm' : 'st-online'}`} /> {active.length} activas · {unacked} sin atender</span>
        {msg && <span className={`msg-inline ${msg.kind}`}>{msg.text}</span>}
        <span className="spacer" />
        {manual.available && <button type="button" className="btn danger" onClick={() => manual.open({})}>Activar alarma</button>}
      </div>
      {!operate && <div className="msg warn">Su usuario no tiene permiso para operar alarmas (solo lectura).</div>}
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'Activas' && (
        <div className="toolbar filters-bar">
          <div className="seg-row" role="group" aria-label="Alcance">
            {SCOPES.map(([k, l]) => (
              <button key={k} type="button" className={`btn small${scope === k ? ' primary' : ''}`} aria-pressed={scope === k} onClick={() => setScope(k)}>{l}</button>
            ))}
          </div>
          <select className="filter-select" value={statusF} onChange={(e) => setStatusF(e.target.value)} aria-label="Filtrar por estado">
            <option value="">Todos los estados</option>
            {states.filter((s) => s.key !== 'closed').map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
          </select>
          <select className="filter-select" value={catF} onChange={(e) => setCatF(e.target.value)} aria-label="Filtrar por categoría">
            <option value="">Todas las categorías</option>
            {cats.map((c) => <option key={c.id} value={String(c.id)}>{c.path}</option>)}
          </select>
          <span className="muted small">{rows.length} de {active.length}</span>
        </div>
      )}
      <div className="table-wrap">
        {tab === 'Activas' && (
          <table className="grid">
            <thead>
              <tr><th>Prio.</th><th>Alarma</th><th>Categoría</th><th>Estado</th><th>Dueño</th><th>Transcurrido</th><th>Respuesta</th><th>Resolución</th><th title="Recordatorio programado" /><th>Acciones</th></tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <Fragment key={e.id}>
                <tr className={e.status === 'new' ? 'row-alarm row-pulse' : ''}>
                  <td><Prio p={e.priority} /></td>
                  <td>
                    {e.kind === 'collaborative' && (
                      <button type="button" className="btn small flat expand-btn" aria-expanded={expanded.has(e.id)} title={expanded.has(e.id) ? 'Ocultar subincidentes' : 'Ver subincidentes'} onClick={() => toggleExpand(e.id)}>
                        {expanded.has(e.id) ? '▾' : '▸'}
                      </button>
                    )}
                    <span className="ev-name"><EvIcon ev={e} size={18} /> {e.alarmName}</span>
                    {e.kind === 'collaborative' && <span className="badge-collab" title={`${(e.children ?? []).length} subincidente(s)`}>Colaborativo</span>}
                    {e.parent && (
                      <span className="muted small"> · <button type="button" className="linklike" onClick={() => navigate(`/alarm:${e.parent.id}`)}>Parte de #{e.parent.id}</button></span>
                    )}
                    {e.incidentId ? <span className="muted small"> · incidencia #{e.incidentId}</span> : null}
                    {e.detail ? <div className="muted small">{e.detail}</div> : null}
                  </td>
                  <td>{e.categoryName ?? <span className="muted">—</span>}</td>
                  <td className="nowrap"><StatusChip ev={e} /></td>
                  <td className="nowrap"><OwnerText ev={e} /></td>
                  <td className="nowrap" title={fmtDate(e.activatedAt)}>{fmtElapsed(e.activatedAt, now)}</td>
                  <td className="nowrap"><Due dueAt={e.responseDueAt} overdue={e.responseOverdue} done={e.status !== 'new'} now={now} /></td>
                  <td className="nowrap"><Due dueAt={e.resolutionDueAt} overdue={e.resolutionOverdue} done={e.status === 'resolved'} now={now} /></td>
                  <td>{e.hasReminder && <span title={e.nextReminderAt ? `Recordatorio: ${fmtDate(e.nextReminderAt)}` : 'Recordatorio programado'}><AlarmIcon name="bell" size={16} color="var(--fault)" /></span>}</td>
                  <td>
                    <div className="row-actions">
                      <button className="btn small" onClick={() => navigate(`/alarm:${e.id}`)}>Abrir</button>
                      <button className="btn small" disabled={!operate || e.status !== 'new'} onClick={() => act(e, 'ack')}>Reconocer</button>
                      <button className="btn small" disabled={!operate} onClick={() => act(e, 'close')}>Cerrar</button>
                      {canExport && <button className="btn small" title="Exportar incidente…" onClick={() => setExporting(e)}>Exportar…</button>}
                    </div>
                  </td>
                </tr>
                {e.kind === 'collaborative' && expanded.has(e.id) && (
                  <tr className="sub-row">
                    <td />
                    <td colSpan="9">
                      {(e.children ?? []).length === 0 ? <span className="muted small">Sin subincidentes.</span> : (
                        <table className="grid sub-grid">
                          <thead><tr><th>Prio.</th><th>Subincidente</th><th>Estado</th><th>Dueño</th><th /></tr></thead>
                          <tbody>
                            {e.children.map((c) => (
                              <tr key={c.id}>
                                <td><Prio p={c.priority} /></td>
                                <td>#{c.id} · {c.alarmName}</td>
                                <td className="nowrap">{stateName(c.status)}</td>
                                <td className="nowrap">{c.ownerName ?? <span className="muted">Sin dueño</span>}</td>
                                <td><button className="btn small" onClick={() => navigate(`/alarm:${c.id}`)}>Abrir</button></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
              {rows.length === 0 && <tr><td colSpan="10" className="muted">{active.length ? 'Ninguna alarma coincide con los filtros.' : 'No hay alarmas activas.'}</td></tr>}
            </tbody>
          </table>
        )}
        {tab === 'Historial' && (
          <table className="grid">
            <thead><tr><th>Prio.</th><th>Alarma</th><th>Categoría</th><th>Estado</th><th>Dueño</th><th>Activada</th><th>Origen</th><th>Reconocida</th><th>Cerrada</th>{canExport && <th />}</tr></thead>
            <tbody>
              {history.map((e) => (
                <tr key={e.id}>
                  <td><Prio p={e.priority} /></td>
                  <td>
                    <span className="ev-name"><EvIcon ev={e} size={18} /> {e.alarmName}</span>
                    {e.kind === 'collaborative' && <span className="badge-collab">Colaborativo</span>}
                    {e.parent && <span className="muted small"> · Parte de #{e.parent.id}</span>}
                  </td>
                  <td>{e.categoryName ?? <span className="muted">—</span>}</td>
                  <td className="nowrap"><StatusChip ev={e} /></td>
                  <td className="nowrap"><OwnerText ev={e} /></td>
                  <td className="nowrap">{fmtDate(e.activatedAt)}</td>
                  <td className="nowrap">{SOURCE_LABEL[e.source] ?? e.source}{e.activatedBy ? ` (${e.activatedBy})` : ''}</td>
                  <td className="nowrap">{e.ackBy ? `${e.ackBy} · ${fmtDate(e.ackAt)}` : '—'}</td>
                  <td className="nowrap">{e.closedBy ? `${e.closedBy} · ${fmtDate(e.closedAt)}` : '—'}</td>
                  {canExport && <td><button className="btn small" title="Exportar incidente…" onClick={() => setExporting(e)}>Exportar…</button></td>}
                </tr>
              ))}
              {history.length === 0 && <tr><td colSpan="10" className="muted">Sin historial de alarmas.</td></tr>}
            </tbody>
          </table>
        )}
        {tab === 'Disparo manual' && (
          <table className="grid">
            <thead><tr><th>Prio.</th><th>Alarma</th><th>Categoría</th><th>Acciones</th></tr></thead>
            <tbody>
              {manualList.map((a) => (
                <tr key={a.id}>
                  <td><Prio p={a.priority} /></td>
                  <td><span className="ev-name"><EvIcon ev={a} size={18} /> {a.name}</span></td>
                  <td>{a.category ?? <span className="muted">—</span>}</td>
                  <td><button className="btn small danger" disabled={!manual.available} onClick={() => manual.open({ alarmId: a.id })}>Activar…</button></td>
                </tr>
              ))}
              {manualList.length === 0 && <tr><td colSpan="4" className="muted">No hay alarmas con activación manual disponibles para su usuario.</td></tr>}
            </tbody>
          </table>
        )}
      </div>
      {exporting && <ExportDialog ev={exporting} onClose={() => setExporting(null)} />}
    </div>
  );
}
