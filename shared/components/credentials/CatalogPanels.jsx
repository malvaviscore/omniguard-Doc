import { useCallback, useEffect, useState } from 'react';
import { api } from '@app/api.js';
import { useConfigSync } from '../useConfigSync.jsx';
import { Modal } from './common.jsx';
import { BAND_STYLES, BAND_KEYS } from '../../credentialPrint.js';

const useFlash = () => {
  const [msg, setMsg] = useState(null);
  const flash = useCallback((kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 5000);
  }, []);
  return [msg, flash];
};

/**
 * Selector del color de la banda inferior de la credencial impresa. `value` null = sin definir
 * (empresa: rojo; departamento: hereda el de la empresa, que se muestra con `inherited`).
 */
function BandPicker({ value, onChange, disabled, allowNone = false, inherited = null }) {
  const shown = value ?? inherited ?? 'red';
  return (
    <span className="band-swatches" role="radiogroup" aria-label="Color de la banda de la credencial">
      {allowNone && (
        <button type="button" className={`band-swatch none${value === null ? ' sel' : ''}`} disabled={disabled} aria-pressed={value === null} title="Heredar el color de la empresa" onClick={() => onChange(null)}>Heredar</button>
      )}
      {BAND_KEYS.map((k) => (
        <button
          key={k}
          type="button"
          className={`band-swatch${(allowNone ? value === k : shown === k) ? ' sel' : ''}`}
          style={{ background: BAND_STYLES[k].swatch, opacity: allowNone && value === null && shown === k ? 0.55 : 1 }}
          disabled={disabled}
          aria-pressed={allowNone ? value === k : shown === k}
          aria-label={BAND_STYLES[k].label}
          title={BAND_STYLES[k].label}
          onClick={() => onChange(k)}
        />
      ))}
    </span>
  );
}

/** Empresas y departamentos: dos listas simples con alta, renombrado y baja. */
export function CompaniesPanel({ canWrite }) {
  const [companies, setCompanies] = useState([]);
  const [name, setName] = useState('');
  const [msg, flash] = useFlash();
  const reload = useCallback(() => api.get('/api/credentials/companies').then(setCompanies).catch(() => {}), []);
  useEffect(() => { reload(); }, [reload]);
  useConfigSync('credentials', reload, { entity: ['company'] });

  const add = async () => {
    try {
      await api.post('/api/credentials/companies', { name });
      setName('');
      await reload();
    } catch (e) { flash('error', e.message); }
  };
  const rename = async (c) => {
    const n = window.prompt('Nuevo nombre de la empresa', c.name);
    if (!n || n === c.name) return;
    try { await api.put(`/api/credentials/companies/${c.id}`, { name: n }); await reload(); } catch (e) { flash('error', e.message); }
  };
  const setBand = async (c, bandColor) => {
    try { await api.put(`/api/credentials/companies/${c.id}`, { bandColor }); await reload(); } catch (e) { flash('error', e.message); }
  };
  const del = async (c) => {
    if (!window.confirm(`¿Eliminar la empresa "${c.name}"? Se eliminan también sus departamentos.`)) return;
    try { await api.del(`/api/credentials/companies/${c.id}`); await reload(); } catch (e) { flash('error', e.message); }
  };
  return (
    <div className="cred-panel">
      {msg && <div className={`msg ${msg.kind}`}>{msg.text}</div>}
      {canWrite && (
        <div className="cred-inline">
          <input placeholder="Nueva empresa" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && add()} />
          <button className="btn primary" disabled={!name.trim()} onClick={add}>Agregar</button>
        </div>
      )}
      <div className="table-wrap">
        <table className="grid">
          <thead><tr><th>N°</th><th>Empresa</th><th>Acreditaciones</th><th>Banda de la credencial</th><th /></tr></thead>
          <tbody>
            {companies.map((c) => (
              <tr key={c.id}>
                <td className="mono">{c.number}</td><td>{c.name}</td><td>{c.credentials}</td>
                <td><BandPicker value={c.bandColor} disabled={!canWrite} onChange={(v) => setBand(c, v)} /></td>
                <td className="nowrap">
                  {canWrite && <><button className="btn small" onClick={() => rename(c)}>Renombrar</button> <button className="btn small" onClick={() => del(c)}>Eliminar</button></>}
                </td>
              </tr>
            ))}
            {companies.length === 0 && <tr><td colSpan="5" className="muted">Sin empresas.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function DepartmentsPanel({ canWrite }) {
  const [companies, setCompanies] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [companyId, setCompanyId] = useState('');
  const [name, setName] = useState('');
  const [msg, flash] = useFlash();
  const reload = useCallback(async () => {
    const [c, d] = await Promise.all([api.get('/api/credentials/companies'), api.get('/api/credentials/departments')]);
    setCompanies(c);
    setDepartments(d);
  }, []);
  useEffect(() => { reload().catch(() => {}); }, [reload]);
  useConfigSync('credentials', reload, { entity: ['company', 'department'] });
  const cname = (id) => companies.find((c) => c.id === id)?.name ?? '—';

  const add = async () => {
    try {
      await api.post('/api/credentials/departments', { companyId: Number(companyId), name });
      setName('');
      await reload();
    } catch (e) { flash('error', e.message); }
  };
  const rename = async (d) => {
    const n = window.prompt('Nuevo nombre del departamento', d.name);
    if (!n || n === d.name) return;
    try { await api.put(`/api/credentials/departments/${d.id}`, { name: n }); await reload(); } catch (e) { flash('error', e.message); }
  };
  const setBand = async (d, bandColor) => {
    try { await api.put(`/api/credentials/departments/${d.id}`, { bandColor }); await reload(); } catch (e) { flash('error', e.message); }
  };
  const del = async (d) => {
    if (!window.confirm(`¿Eliminar el departamento "${d.name}"?`)) return;
    try { await api.del(`/api/credentials/departments/${d.id}`); await reload(); } catch (e) { flash('error', e.message); }
  };
  return (
    <div className="cred-panel">
      {msg && <div className={`msg ${msg.kind}`}>{msg.text}</div>}
      {canWrite && (
        <div className="cred-inline">
          <select value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            <option value="">— Empresa —</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input placeholder="Nuevo departamento" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          <button className="btn primary" disabled={!name.trim() || !companyId} onClick={add}>Agregar</button>
        </div>
      )}
      <div className="table-wrap">
        <table className="grid">
          <thead><tr><th>Empresa</th><th>Departamento</th><th>Acreditaciones</th><th>Banda de la credencial</th><th /></tr></thead>
          <tbody>
            {departments.map((d) => (
              <tr key={d.id}>
                <td>{cname(d.companyId)}</td><td>{d.name}</td><td>{d.credentials}</td>
                <td><BandPicker allowNone value={d.bandColor} inherited={companies.find((c) => c.id === d.companyId)?.bandColor} disabled={!canWrite} onChange={(v) => setBand(d, v)} /></td>
                <td className="nowrap">
                  {canWrite && <><button className="btn small" onClick={() => rename(d)}>Renombrar</button> <button className="btn small" onClick={() => del(d)}>Eliminar</button></>}
                </td>
              </tr>
            ))}
            {departments.length === 0 && <tr><td colSpan="5" className="muted">Sin departamentos.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Zonas (1-256): cada zona agrupa puertas/lectores de control de acceso. */
export function ZonesPanel({ canWrite }) {
  const [zones, setZones] = useState([]);
  const [encoders, setEncoders] = useState([]);
  const [edit, setEdit] = useState(null);
  const [msg, flash] = useFlash();
  const reload = useCallback(async () => {
    const [z, d] = await Promise.all([api.get('/api/credentials/zones'), api.get('/api/credentials/encoders')]);
    setZones(z);
    setEncoders(d);
  }, []);
  useEffect(() => { reload().catch(() => {}); }, [reload]);
  useConfigSync('credentials', reload, { entity: ['zone'] });

  const open = (z) => setEdit(z
    ? { id: z.id, number: z.number, name: z.name, description: z.description, devices: z.devices.map((d) => ({ deviceId: d.deviceId, door: d.door ?? '' })), error: '' }
    : { id: null, number: '', name: '', description: '', devices: [], error: '' });
  const toggleDev = (id) => setEdit((e) => ({
    ...e,
    devices: e.devices.some((d) => d.deviceId === id) ? e.devices.filter((d) => d.deviceId !== id) : [...e.devices, { deviceId: id, door: '' }],
  }));
  const setDoor = (id, door) => setEdit((e) => ({ ...e, devices: e.devices.map((d) => (d.deviceId === id ? { ...d, door } : d)) }));
  const save = async () => {
    const body = {
      name: edit.name, description: edit.description, ...(edit.number !== '' ? { number: Number(edit.number) } : {}),
      devices: edit.devices.map((d) => ({ deviceId: d.deviceId, door: d.door === '' ? null : Number(d.door) })),
    };
    try {
      if (edit.id) await api.put(`/api/credentials/zones/${edit.id}`, body);
      else await api.post('/api/credentials/zones', body);
      setEdit(null);
      await reload();
    } catch (e) { setEdit((x) => ({ ...x, error: e.message })); }
  };
  const del = async (z) => {
    const extra = z.credentials ? ` Hay ${z.credentials} acreditaciones con esta zona; las activas pasarán a "Requiere regrabar".` : '';
    if (!window.confirm(`¿Eliminar la zona ${z.number} "${z.name}"?${extra}`)) return;
    try { await api.del(`/api/credentials/zones/${z.id}`); await reload(); } catch (e) { flash('error', e.message); }
  };
  return (
    <div className="cred-panel">
      {msg && <div className={`msg ${msg.kind}`}>{msg.text}</div>}
      <div className="muted small">Las zonas (1 a 256) se graban en la tarjeta como un mapa de bits. Asigne a cada zona los dispositivos de control de acceso (y opcionalmente la puerta/salida) que la protegen.</div>
      {canWrite && <div className="cred-inline"><button className="btn primary" onClick={() => open(null)}>Nueva zona</button></div>}
      <div className="table-wrap">
        <table className="grid">
          <thead><tr><th>N°</th><th>Zona</th><th>Dispositivos</th><th>Acreditaciones</th><th /></tr></thead>
          <tbody>
            {zones.map((z) => (
              <tr key={z.id}>
                <td>{z.number}</td>
                <td>{z.name}<div className="muted small">{z.description}</div></td>
                <td>{z.devices.map((d) => `${d.deviceName}${d.door ? ` (${d.door})` : ''}`).join(', ') || <span className="muted">—</span>}</td>
                <td>{z.credentials}</td>
                <td className="nowrap">
                  {canWrite && <><button className="btn small" onClick={() => open(z)}>Editar</button> <button className="btn small" onClick={() => del(z)}>Eliminar</button></>}
                </td>
              </tr>
            ))}
            {zones.length === 0 && <tr><td colSpan="5" className="muted">Sin zonas.</td></tr>}
          </tbody>
        </table>
      </div>
      {edit && (
        <Modal
          title={edit.id ? `Zona ${edit.number}` : 'Nueva zona'}
          onClose={() => setEdit(null)}
          footer={<><button className="btn primary" disabled={!edit.name.trim()} onClick={save}>Guardar</button><button className="btn" onClick={() => setEdit(null)}>Cancelar</button></>}
        >
          <div className="form">
            <label>Número (1-256, vacío = siguiente libre)<input type="number" min="1" max="256" value={edit.number} onChange={(e) => setEdit({ ...edit, number: e.target.value })} /></label>
            <label>Nombre<input value={edit.name} maxLength={120} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
            <label>Descripción<input value={edit.description} maxLength={500} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></label>
            <fieldset className="cred-fieldset">
              <legend>Dispositivos de acceso</legend>
              {encoders.length === 0 && <div className="muted small">No hay dispositivos de control de acceso.</div>}
              {encoders.map((d) => {
                const sel = edit.devices.find((x) => x.deviceId === d.id);
                return (
                  <div key={d.id} className="cred-devrow">
                    <label className="check"><input type="checkbox" checked={!!sel} onChange={() => toggleDev(d.id)} /> {d.name}</label>
                    {sel && <input className="door" type="number" min="1" max="64" placeholder="Puerta/salida" value={sel.door} onChange={(e) => setDoor(d.id, e.target.value)} />}
                  </div>
                );
              })}
            </fieldset>
            {edit.id && <div className="msg warn small">Cambiar el número de la zona obliga a regrabar las tarjetas activas que la tengan.</div>}
            {edit.error && <div className="msg error">{edit.error}</div>}
          </div>
        </Modal>
      )}
    </div>
  );
}
