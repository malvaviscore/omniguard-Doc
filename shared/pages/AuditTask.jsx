import { useCallback, useEffect, useRef, useState } from 'react';
import { api, fmtDate } from '@app/api.js';
import { useConfigSync } from '../components/useConfigSync.jsx';
import { EMPTY_FILTERS, auditUrl, collectOptions, toOptions } from '../auditFilters.mjs';

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export default function AuditTask() {
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [q, setQ] = useState(''); // texto libre ya "asentado" (no se consulta en cada tecla)
  const [data, setData] = useState({ items: [], total: 0, pageSize: 25 });
  const [opts, setOpts] = useState(null);
  const [seen, setSeen] = useState({ users: {}, actions: {} });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0); // solo se muestra la respuesta de la última consulta

  const set = (patch) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };
  useEffect(() => {
    const timer = setTimeout(() => setQ(filters.q), 300);
    return () => clearTimeout(timer);
  }, [filters.q]);

  const { from, to, userId, action } = filters;
  const load = useCallback(() => {
    const id = ++request.current;
    return api
      .get(auditUrl({ from, to, userId, action, q }, { page, pageSize: 25 }))
      .then((d) => {
        if (id !== request.current) return;
        setData(d);
        setSeen((s) => collectOptions(s, d.items));
        setError('');
      })
      .catch((e) => id === request.current && setError(e.message));
  }, [page, from, to, userId, action, q]);
  useEffect(() => {
    load();
  }, [load]);
  // Cada cambio de configuración deja registros de auditoría: se refresca la página actual.
  useConfigSync('*', load);
  useEffect(() => {
    api.get('/api/reports/options', { silent: true }).then(setOpts).catch(() => {});
  }, []);

  async function exportCsv() {
    setBusy(true);
    setError('');
    try {
      const { blob, filename } = await api.file(auditUrl(filters, { format: 'csv' }));
      saveBlob(blob, filename);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const users = opts ? opts.users.map((u) => ({ value: u.id, label: u.username })) : toOptions(seen.users);
  const actions = opts ? opts.actions : toOptions(seen.actions);
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  return (
    <div className="task-pane">
      <div className="rep-filters">
        <label className="rep-field"><span>Desde</span><input type="date" value={from} max={to || undefined} onChange={(e) => set({ from: e.target.value })} /></label>
        <label className="rep-field"><span>Hasta</span><input type="date" value={to} min={from || undefined} onChange={(e) => set({ to: e.target.value })} /></label>
        <label className="rep-field">
          <span>Usuario</span>
          <select value={userId} onChange={(e) => set({ userId: e.target.value })}>
            <option value="">Todos</option>
            {users.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label className="rep-field">
          <span>Acción</span>
          <select value={action} onChange={(e) => set({ action: e.target.value })}>
            <option value="">Todas</option>
            {actions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label className="rep-field"><span>Texto</span><input type="search" value={filters.q} placeholder="Buscar…" onChange={(e) => set({ q: e.target.value })} /></label>
      </div>
      <div className="toolbar">
        <button className="btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹ Anterior</button>
        <span className="muted">Página {page} de {pages} · {data.total} eventos</span>
        <button className="btn" disabled={page >= pages} onClick={() => setPage(page + 1)}>Siguiente ›</button>
        <button className="btn" onClick={load}>Actualizar</button>
        <button className="btn" disabled={busy} onClick={exportCsv}>{busy ? 'Exportando…' : 'Exportar CSV'}</button>
      </div>
      {error && <div className="msg error">{error}</div>}
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Detalle</th></tr>
          </thead>
          <tbody>
            {data.items.map((a) => (
              <tr key={a.id}>
                <td className="nowrap">{fmtDate(a.ts)}</td>
                <td>{a.username ?? (a.userId ? `#${a.userId}` : '—')}</td>
                <td>{a.actionText ?? a.action}</td>
                <td>{a.detailText ?? ''}</td>
              </tr>
            ))}
            {data.items.length === 0 && <tr><td colSpan="4" className="muted">Sin eventos.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
