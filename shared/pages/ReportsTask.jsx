import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@app/api.js';
import { getPalette } from '../theme.js';
import { useLive } from '../components/useLive.jsx';

// Informes: elige el informe, ajusta los filtros, mira la vista previa y exporta a Excel (CSV) o PDF.

const REPORTS = [
  { type: 'access', title: 'Accesos', desc: 'Decisiones de acceso con tarjeta', filters: ['range', 'deviceId', 'groupId', 'kind', 'result', 'companyId', 'credentialNumber'] },
  { type: 'credentials', title: 'Acreditaciones', desc: 'Credenciales, zonas y vigencia', filters: ['companyId', 'status', 'validity'] },
  { type: 'system-users', title: 'Usuarios del sistema', desc: 'Cuentas, roles y último ingreso', filters: ['role', 'active'] },
  { type: 'devices', title: 'Dispositivos', desc: 'Equipos y cámaras: estado actual y ubicación', filters: ['category', 'status', 'groupId'] },
  { type: 'health', title: 'Salud del sistema', desc: 'Disponibilidad por dispositivo y cámara, y estado del servidor', filters: ['range', 'groupId'] },
  { type: 'alarms', title: 'Alarmas', desc: 'Activaciones y tiempos de respuesta', filters: ['range', 'alarmId', 'state'] },
  { type: 'response-times', title: 'Tiempos de respuesta y resolución', desc: 'Promedios y máximos por alarma u operador, y vencidos', filters: ['range', 'alarmId', 'groupBy'] },
  { type: 'calls', title: 'Llamadas', desc: 'Llamadas de intercomunicadores y entre operadores', filters: ['range', 'deviceId', 'userId', 'status', 'direction'] },
  { type: 'audit', title: 'Auditoría', desc: 'Acciones de los operadores', filters: ['range', 'userId', 'action'] },
];

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return ymd(d);
};
const PRESETS = [
  { label: 'Hoy', range: () => ({ from: ymd(new Date()), to: ymd(new Date()) }) },
  { label: 'Últimos 7 días', range: () => ({ from: daysAgo(6), to: ymd(new Date()) }) },
  { label: 'Últimos 30 días', range: () => ({ from: daysAgo(29), to: ymd(new Date()) }) },
  { label: 'Este mes', range: () => ({ from: ymd(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), to: ymd(new Date()) }) },
];

const STATUS = { online: 'En línea', offline: 'Sin conexión', alarm: 'Alarma', fault: 'Falla', unknown: 'Desconocido' };
const CRED_STATUS = { pending: 'Pendiente', active: 'Activa', needs_reburn: 'Requiere regrabar', revoked: 'Revocada' };
const CALL_STATUS = { ringing: 'Timbrando', answered: 'En curso', ended: 'Finalizada', missed: 'Perdida', failed: 'Fallida' };
const CALL_DIRECTION = { in: 'Entrante', out: 'Saliente', internal: 'Interna', page: 'Megafonía' };
const ALARM_STATE = { active: 'Activa', acknowledged: 'Reconocida', closed: 'Cerrada' };

const NOWRAP = new Set(['ts', 'activatedAt', 'ackAt', 'lastSeen', 'lastLogin', 'createdAt', 'burnedAt', 'validFrom', 'validTo', 'card', 'run']);

const initialFilters = (r) => (r.filters.includes('range') ? { from: daysAgo(6), to: ymd(new Date()) } : {});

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

function Select({ label, value, onChange, options, any = 'Todos' }) {
  return (
    <label className="rep-field">
      <span>{label}</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">{any}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );
}

function FilterFields({ report, filters, set, opts }) {
  const f = (k) => filters[k] ?? '';
  const one = (k) => (v) => set({ [k]: v });
  return (
    <div className="rep-filters">
      {report.filters.includes('range') && (
        <>
          <label className="rep-field"><span>Desde</span><input type="date" value={f('from')} max={f('to') || undefined} onChange={(e) => set({ from: e.target.value })} /></label>
          <label className="rep-field"><span>Hasta</span><input type="date" value={f('to')} min={f('from') || undefined} onChange={(e) => set({ to: e.target.value })} /></label>
          <div className="rep-presets">
            {PRESETS.map((p) => (
              <button key={p.label} type="button" className="btn small" onClick={() => set(p.range())}>{p.label}</button>
            ))}
          </div>
        </>
      )}
      {report.filters.includes('deviceId') && (
        <Select label="Dispositivo" value={f('deviceId')} onChange={one('deviceId')} options={(opts?.devices ?? []).filter((d) => d.category === (report.type === 'calls' ? 'intercom' : 'access')).map((d) => ({ value: d.id, label: d.name }))} />
      )}
      {report.filters.includes('groupId') && (
        <Select label="Grupo" value={f('groupId')} onChange={one('groupId')} options={[{ value: 'none', label: 'Sin grupo' }, ...(opts?.groups ?? []).map((g) => ({ value: g.id, label: g.name }))]} />
      )}
      {report.filters.includes('kind') && (
        <Select label="Tipo" value={f('kind')} onChange={one('kind')} options={[{ value: 'card', label: 'Con tarjeta' }, { value: 'manual', label: 'Apertura manual' }]} />
      )}
      {report.filters.includes('result') && (
        <Select label="Resultado" value={f('result')} onChange={one('result')} options={[{ value: 'granted', label: 'Autorizado' }, { value: 'denied', label: 'Denegado' }]} />
      )}
      {report.filters.includes('companyId') && (
        <Select label="Empresa" value={f('companyId')} onChange={one('companyId')} options={(opts?.companies ?? []).map((c) => ({ value: c.id, label: c.name }))} />
      )}
      {report.filters.includes('credentialNumber') && (
        <label className="rep-field">
          <span>N° de tarjeta</span>
          <input inputMode="numeric" value={f('credentialNumber')} placeholder="000001" onChange={(e) => set({ credentialNumber: e.target.value.replace(/\D/g, '').slice(0, 9) })} />
        </label>
      )}
      {report.filters.includes('status') && report.type === 'credentials' && (
        <Select label="Estado" value={f('status')} onChange={one('status')} options={Object.entries(CRED_STATUS).map(([value, label]) => ({ value, label }))} />
      )}
      {report.filters.includes('status') && report.type === 'devices' && (
        <Select label="Estado" value={f('status')} onChange={one('status')} options={Object.entries(STATUS).map(([value, label]) => ({ value, label }))} />
      )}
      {report.filters.includes('status') && report.type === 'calls' && (
        <Select label="Estado" value={f('status')} onChange={one('status')} options={Object.entries(CALL_STATUS).map(([value, label]) => ({ value, label }))} />
      )}
      {report.filters.includes('direction') && (
        <Select label="Dirección" value={f('direction')} onChange={one('direction')} options={Object.entries(CALL_DIRECTION).map(([value, label]) => ({ value, label }))} />
      )}
      {report.filters.includes('validity') && (
        <Select label="Vigencia" value={f('validity')} onChange={one('validity')} any="Todas" options={[{ value: 'vigentes', label: 'Vigentes' }, { value: 'vencidas', label: 'Vencidas' }]} />
      )}
      {report.filters.includes('role') && (
        <Select label="Rol" value={f('role')} onChange={one('role')} options={(opts?.roles ?? []).map((r) => ({ value: r, label: r }))} />
      )}
      {report.filters.includes('active') && (
        <Select label="Activo" value={f('active')} onChange={one('active')} options={[{ value: '1', label: 'Sí' }, { value: '0', label: 'No' }]} />
      )}
      {report.filters.includes('category') && (
        <Select label="Categoría" value={f('category')} onChange={one('category')} options={[{ value: 'cctv', label: 'CCTV' }, { value: 'access', label: 'Control de acceso' }, { value: 'generic', label: 'Genérico' }]} />
      )}
      {report.filters.includes('alarmId') && (
        <Select label="Alarma" value={f('alarmId')} onChange={one('alarmId')} options={(opts?.alarms ?? []).map((a) => ({ value: a.id, label: a.name }))} />
      )}
      {report.filters.includes('groupBy') && (
        <Select label="Agrupar por" value={f('groupBy')} onChange={one('groupBy')} any="Alarma y operador" options={[{ value: 'alarm', label: 'Alarma' }, { value: 'operator', label: 'Operador' }]} />
      )}
      {report.filters.includes('state') && (
        <Select label="Estado" value={f('state')} onChange={one('state')} options={Object.entries(ALARM_STATE).map(([value, label]) => ({ value, label }))} />
      )}
      {report.filters.includes('userId') && (
        <Select label="Operador" value={f('userId')} onChange={one('userId')} options={(opts?.users ?? []).map((u) => ({ value: u.id, label: u.username }))} />
      )}
      {report.filters.includes('action') && (
        <Select label="Acción" value={f('action')} onChange={one('action')} options={(opts?.actions ?? []).map((a) => ({ value: a.value, label: a.label }))} />
      )}
    </div>
  );
}

export default function ReportsTask() {
  const [type, setType] = useState('access');
  const [filtersBy, setFiltersBy] = useState(() => Object.fromEntries(REPORTS.map((r) => [r.type, initialFilters(r)])));
  const [opts, setOpts] = useState(null);
  const [result, setResult] = useState(null); // { type, data }
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const report = REPORTS.find((r) => r.type === type);
  const filters = filtersBy[type];
  const setFilters = (patch) => setFiltersBy((s) => ({ ...s, [type]: { ...s[type], ...patch } }));

  const loadOpts = () =>
    api
      .get('/api/reports/options', { silent: true })
      .then((o) => {
        setOpts(o);
        setError('');
      })
      .catch((e) => setError(e.message));
  useEffect(() => {
    loadOpts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLive([], () => !opts && loadOpts()); // al reconectar con el servidor

  const query = useMemo(() => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v !== '' && v != null) p.set(k, v);
    return p;
  }, [filters]);

  const select = (t) => {
    setType(t);
    setResult(null);
    setError('');
  };

  const generate = useCallback(async () => {
    setBusy('preview');
    setError('');
    try {
      const q = new URLSearchParams(query);
      q.set('format', 'json');
      q.set('preview', '1');
      setResult({ type, data: await api.get(`/api/reports/${type}?${q}`) });
    } catch (e) {
      setResult(null);
      setError(e.message);
    } finally {
      setBusy('');
    }
  }, [query, type]);

  async function exportAs(format) {
    setBusy(format);
    setError('');
    try {
      const q = new URLSearchParams(query);
      q.set('format', format);
      if (format === 'pdf') q.set('palette', getPalette());
      const { blob, filename } = await api.file(`/api/reports/${type}?${q}`);
      saveBlob(blob, filename);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  const data = result?.type === type ? result.data : null;
  return (
    <div className="task-pane rep-layout">
      <nav className="rep-list" aria-label="Informes">
        {REPORTS.map((r) => (
          <button key={r.type} type="button" className={`rep-item${r.type === type ? ' active' : ''}`} onClick={() => select(r.type)}>
            <b>{r.title}</b>
            <span className="muted small">{r.desc}</span>
          </button>
        ))}
      </nav>
      <section className="rep-main">
        <h3 className="rep-title">{report.title}</h3>
        <FilterFields report={report} filters={filters} set={setFilters} opts={opts} />
        <div className="toolbar rep-actions">
          <button className="btn primary" disabled={!!busy} onClick={generate}>{busy === 'preview' ? 'Generando…' : 'Generar'}</button>
          <button className="btn" disabled={!!busy} onClick={() => exportAs('csv')}>{busy === 'csv' ? 'Exportando…' : 'Exportar Excel (CSV)'}</button>
          <button className="btn" disabled={!!busy} onClick={() => exportAs('pdf')}>{busy === 'pdf' ? 'Exportando…' : 'Exportar PDF'}</button>
        </div>
        {error && <div className="msg error">{error}</div>}
        {data?.summary && (
          <div className="rep-summary">
            <h4>Resumen del sistema</h4>
            <dl>
              {data.summary.map((s) => (
                <div key={s.label}><dt>{s.label}</dt><dd>{s.value}</dd></div>
              ))}
            </dl>
          </div>
        )}
        {data?.note && <div className="muted small">{data.note}</div>}
        {data && (
          <>
            <div className="muted small">
              {data.total} {data.total === 1 ? 'registro' : 'registros'}
              {data.filters?.length ? ` · ${data.filters.map((f) => `${f.label}: ${f.value}`).join(' · ')}` : ''}
            </div>
            {data.truncated && (
              <div className="msg warn">Vista previa limitada a {data.rows.length} filas de {data.total}. Exporte a Excel (CSV) o PDF para obtener el informe completo.</div>
            )}
            <div className="table-wrap">
              <table className="grid">
                <thead>
                  <tr>{data.columns.map((c) => <th key={c.key}>{c.label}</th>)}</tr>
                </thead>
                <tbody>
                  {data.rows.map((r, i) => (
                    <tr key={i}>{data.columns.map((c) => <td key={c.key} className={NOWRAP.has(c.key) ? 'nowrap' : undefined}>{r[c.key] === '' || r[c.key] == null ? <span className="muted">—</span> : String(r[c.key])}</td>)}</tr>
                  ))}
                  {data.rows.length === 0 && <tr><td colSpan={data.columns.length} className="muted">Sin datos para los filtros indicados.</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}
        {!data && !error && !busy && <div className="muted">Elija los filtros y pulse «Generar» para ver una vista previa.</div>}
      </section>
    </div>
  );
}

