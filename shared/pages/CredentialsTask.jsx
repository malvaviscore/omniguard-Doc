import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fmtDate } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { Tabs } from '../ManageLayout.jsx';
import { useConfigSync } from '../components/useConfigSync.jsx';
import { Modal, StatusBadge, STATUS_LABEL, fmtDay } from '../components/credentials/common.jsx';
import BurnDialog from '../components/credentials/BurnDialog.jsx';
import { CompaniesPanel, DepartmentsPanel, ZonesPanel } from '../components/credentials/CatalogPanels.jsx';
import { CardEventsTable } from '../components/CardEvents.jsx';
import DesfireConfig from '../components/credentials/DesfireConfig.jsx';
import CredentialPrint from '../components/credentials/CredentialPrint.jsx';
import { CredentialAvatar, PhotoField } from '../components/credentials/CredentialPhoto.jsx';
import { padNo, formatRunInput, formatRun, runError } from '../credentialFormat.js';

const EMPTY = { id: null, firstName: '', lastNames: '', run: '', address: '', phone: '', email: '', companyId: '', departmentId: '', validFrom: '', validTo: '', zoneIds: [], notes: '', photo: null };

export default function CredentialsTask() {
  const { can, user } = useAuth();
  const canWrite = can('credentials', 'write');
  const isAdmin = !!user?.roles?.includes('Administrador');
  const TABS = ['Acreditaciones', 'Imprimir credencial', 'Empresas', 'Departamentos', 'Zonas', ...(isAdmin ? ['Configuración DESFire'] : [])];
  const [tab, setTab] = useState(TABS[0]);

  return (
    <div className="manage cred-root">
      <div className="cred-head">
        <h2 className="cred-title">Acreditaciones</h2>
        <Tabs tabs={TABS} value={tab} onChange={setTab} />
      </div>
      <div className="cred-body">
        {tab === 'Acreditaciones' && <CredentialsList canWrite={canWrite} isAdmin={isAdmin} />}
        {tab === 'Imprimir credencial' && <CredentialPrint canWrite={canWrite} isAdmin={isAdmin} />}
        {tab === 'Empresas' && <CompaniesPanel canWrite={canWrite} />}
        {tab === 'Departamentos' && <DepartmentsPanel canWrite={canWrite} />}
        {tab === 'Zonas' && <ZonesPanel canWrite={canWrite} />}
        {tab === 'Configuración DESFire' && <DesfireConfig isAdmin={isAdmin} />}
      </div>
    </div>
  );
}

function CredentialsList({ canWrite, isAdmin }) {
  const [items, setItems] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [zones, setZones] = useState([]);
  const [profile, setProfile] = useState(undefined); // perfil activo (undefined = cargando, null = ninguno)
  const [q, setQ] = useState('');
  const [fCompany, setFCompany] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [msg, setMsg] = useState(null);
  const [form, setForm] = useState(null);
  const [ask, setAsk] = useState(null);
  const [burn, setBurn] = useState(null); // { credential, kind }
  const [revokeFor, setRevokeFor] = useState(null);
  const [history, setHistory] = useState(null);

  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 6000);
  };

  const reload = useCallback(async () => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (fCompany) params.set('companyId', fCompany);
    if (fStatus) params.set('status', fStatus);
    const [c, co, de, zo, pr] = await Promise.all([
      api.get(`/api/credentials?${params}`),
      api.get('/api/credentials/companies'),
      api.get('/api/credentials/departments'),
      api.get('/api/credentials/zones'),
      api.get('/api/credentials/desfire-profiles'),
    ]);
    setItems(c);
    setCompanies(co);
    setDepartments(de);
    setZones(zo);
    setProfile(pr.find((p) => p.active) ?? null);
  }, [q, fCompany, fStatus]);

  useEffect(() => {
    const t = setTimeout(() => reload().catch((e) => flash('error', e.message)), 200);
    return () => clearTimeout(t);
  }, [reload]);
  useConfigSync('credentials', reload);

  const deptsOf = useMemo(() => departments.filter((d) => String(d.companyId) === String(form?.companyId)), [departments, form?.companyId]);

  const openForm = (c) => setForm(c
    ? { ...c, run: c.run ? formatRun(c.run) : '', companyId: c.companyId ?? '', departmentId: c.departmentId ?? '', validFrom: c.validFrom ?? '', validTo: c.validTo ?? '', photo: null, error: '' }
    : { ...EMPTY, error: '' });

  async function save() {
    const body = {
      firstName: form.firstName, lastNames: form.lastNames, run: form.run, address: form.address, phone: form.phone, email: form.email,
      companyId: form.companyId === '' ? null : Number(form.companyId),
      departmentId: form.departmentId === '' ? null : Number(form.departmentId),
      validFrom: form.validFrom || null, validTo: form.validTo || null, zoneIds: form.zoneIds, notes: form.notes,
    };
    try {
      const wasNew = form.id === null;
      let saved = wasNew ? await api.post('/api/credentials', body) : await api.put(`/api/credentials/${form.id}`, body);
      // La foto se sube/quita después de guardar (al crear, recién ahora existe el id).
      let photoError = '';
      try {
        if (form.photo?.dataUrl) saved = await api.put(`/api/credentials/${saved.id}/photo`, { dataUrl: form.photo.dataUrl });
        else if (form.photo?.remove) saved = await api.del(`/api/credentials/${saved.id}/photo`);
      } catch (pe) {
        photoError = pe.message || 'No se pudo guardar la foto.';
      }
      setForm(null);
      await reload();
      if (wasNew || saved.status === 'needs_reburn' || saved.status === 'pending') setAsk(saved);
      else flash('ok', 'Cambios guardados.');
      if (photoError) flash('error', `La acreditación se guardó, pero la foto no: ${photoError}`);
    } catch (e) {
      setForm((f) => ({ ...f, error: e.message }));
    }
  }

  async function remove(c) {
    if (!window.confirm(`¿Eliminar la acreditación N° ${padNo(c.credentialNumber)} (${c.firstName} ${c.lastNames})?`)) return;
    try { await api.del(`/api/credentials/${c.id}`); await reload(); } catch (e) { flash('error', e.message); }
  }
  async function revokeSystem(c) {
    try { await api.post(`/api/credentials/${c.id}/revoke`, {}); setRevokeFor(null); await reload(); flash('ok', 'Credencial revocada en el sistema. La tarjeta física conserva sus datos hasta que se borre.'); } catch (e) { flash('error', e.message); }
  }
  async function reactivate(c) {
    try { await api.post(`/api/credentials/${c.id}/reactivate`, {}); await reload(); } catch (e) { flash('error', e.message); }
  }
  async function openHistory(c) {
    try {
      const [rows, access] = await Promise.all([api.get(`/api/credentials/${c.id}/burns`), api.get(`/api/credentials/${c.id}/access-events`)]);
      setHistory({ c, rows, access });
    } catch (e) { flash('error', e.message); }
  }
  const toggleZone = (id) => setForm((f) => ({ ...f, zoneIds: f.zoneIds.includes(id) ? f.zoneIds.filter((z) => z !== id) : [...f.zoneIds, id] }));
  const noProfile = profile === null;
  const runErr = form ? runError(form.run) : '';

  return (
    <div className="cred-panel">
      {msg && <div className={`msg ${msg.kind}`}>{msg.text}</div>}
      {noProfile && (
        <div className="msg warn">
          No hay un perfil DESFire activo: no se pueden grabar tarjetas. {isAdmin ? 'Créelo en «Configuración DESFire».' : 'Pida a un Administrador que lo configure.'}
        </div>
      )}
      <div className="cred-toolbar">
        <input className="search" placeholder="Buscar por nombre, RUN, N° o UID…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={fCompany} onChange={(e) => setFCompany(e.target.value)}>
          <option value="">Todas las empresas</option>
          {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
          <option value="">Todos los estados</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          <option value="expired">Vencidas</option>
        </select>
        <span className="spacer" />
        {profile && <span className="muted small">Perfil activo: {profile.name}</span>}
        <button className="btn primary" disabled={!canWrite} onClick={() => openForm(null)}>Nueva acreditación</button>
      </div>
      <div className="table-wrap cred-table">
        <table className="grid">
          <thead>
            <tr><th>N° tarjeta</th><th>Nombre</th><th>RUN</th><th>Empresa / Depto.</th><th>Vigencia</th><th>Zonas</th><th>Estado</th><th>Grabación</th><th /></tr>
          </thead>
          <tbody>
            {items.map((c) => (
              <tr key={c.id}>
                <td className="mono nowrap">{padNo(c.credentialNumber)}</td>
                <td><span className="cred-namecell"><CredentialAvatar id={c.id} hasPhoto={c.hasPhoto} photoUpdatedAt={c.photoUpdatedAt} name={`${c.firstName} ${c.lastNames}`} size={28} /><span>{c.firstName} {c.lastNames}</span></span></td>
                <td className="nowrap">{c.run ? formatRun(c.run) : <span className="muted">sin RUN</span>}</td>
                <td>{c.companyName ?? '—'}{c.departmentName ? <div className="muted small">{c.departmentName}</div> : null}</td>
                <td className="nowrap">{fmtDay(c.validFrom)} → {fmtDay(c.validTo)}</td>
                <td>{c.zones.map((z) => z.number).join(', ') || <span className="muted">—</span>}</td>
                <td><StatusBadge c={c} /></td>
                <td className="small">{c.cardUid ? <>Grabada<div className="muted">emisión {c.issueCounter} · {fmtDate(c.burnedAt)}</div></> : <span className="muted">sin grabar</span>}</td>
                <td className="nowrap cred-actions-cell">
                  {canWrite && c.status !== 'revoked' && <button className="btn small primary" disabled={noProfile} onClick={() => setBurn({ credential: c, kind: 'burn' })}>{c.status === 'pending' ? 'Grabar' : 'Regrabar'}</button>}
                  {canWrite && c.status === 'revoked' && <button className="btn small" onClick={() => reactivate(c)}>Reactivar</button>}
                  {canWrite && <button className="btn small" onClick={() => openForm(c)}>Editar</button>}
                  {canWrite && c.status !== 'revoked' && <button className="btn small" onClick={() => setRevokeFor(c)}>Revocar</button>}
                  <button className="btn small" onClick={() => openHistory(c)}>Historial</button>
                  {canWrite && <button className="btn small" onClick={() => remove(c)}>Eliminar</button>}
                </td>
              </tr>
            ))}
            {items.length === 0 && <tr><td colSpan="9" className="muted">Sin acreditaciones.</td></tr>}
          </tbody>
        </table>
      </div>

      {form && (
        <Modal
          wide
          title={form.id ? `Acreditación N° ${padNo(form.credentialNumber)}` : 'Nueva acreditación'}
          onClose={() => setForm(null)}
          footer={<><button className="btn primary" disabled={!form.firstName.trim() || !!runErr || (form.id === null && !form.run.trim())} onClick={save}>Guardar</button><button className="btn" onClick={() => setForm(null)}>Cancelar</button></>}
        >
          <div className="form wide">
            <PhotoField credential={form.id ? form : null} name={`${form.firstName} ${form.lastNames}`} value={form.photo} disabled={!canWrite} onChange={(photo) => setForm((f) => ({ ...f, photo }))} />
            <div className="cred-grid">
              <label>Nombre<input value={form.firstName} maxLength={80} onChange={(e) => setForm({ ...form, firstName: e.target.value })} /></label>
              <label>Apellidos<input value={form.lastNames} maxLength={120} onChange={(e) => setForm({ ...form, lastNames: e.target.value })} /></label>
              <label>RUN{form.id === null ? ' *' : ''}
                <input value={form.run} maxLength={12} placeholder="12.345.678-5" inputMode="text" autoComplete="off"
                  onChange={(e) => setForm({ ...form, run: formatRunInput(e.target.value) })} />
                {runErr && <span className="field-err">{runErr}</span>}
              </label>
              <label>Teléfono<input value={form.phone} maxLength={30} placeholder="+56 9 1234 5678" onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
              <label>Correo electrónico<input type="email" value={form.email} maxLength={120} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
              <label className="span2">Dirección<input value={form.address} maxLength={200} onChange={(e) => setForm({ ...form, address: e.target.value })} /></label>
              <label>Empresa
                <select value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value, departmentId: '' })}>
                  <option value="">—</option>
                  {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label>Departamento
                <select value={form.departmentId} disabled={!form.companyId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
                  <option value="">—</option>
                  {deptsOf.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </label>
              <label>Vigencia desde<input type="date" value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} /></label>
              <label>Vigencia hasta<input type="date" value={form.validTo} onChange={(e) => setForm({ ...form, validTo: e.target.value })} /></label>
            </div>
            <fieldset className="cred-fieldset">
              <legend>Zonas de acceso</legend>
              <div className="cred-zones">
                {zones.map((z) => (
                  <label key={z.id} className="check"><input type="checkbox" checked={form.zoneIds.includes(z.id)} onChange={() => toggleZone(z.id)} /> {z.number} · {z.name}</label>
                ))}
                {zones.length === 0 && <span className="muted small">No hay zonas definidas (pestaña Zonas).</span>}
              </div>
            </fieldset>
            <label>Notas<textarea rows={2} maxLength={500} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
            {form.id && form.status === 'active' && <div className="msg warn small">Si cambia el RUN, la empresa, las zonas o la fecha «hasta», la credencial pasará a «Requiere regrabar» y habrá que volver a presentar la tarjeta.</div>}
            {form.error && <div className="msg error">{form.error}</div>}
          </div>
        </Modal>
      )}

      {ask && (
        <Modal
          title="¿Grabar la credencial ahora?"
          onClose={() => setAsk(null)}
          footer={
            <>
              <button className="btn primary" disabled={noProfile} onClick={() => { setBurn({ credential: ask, kind: 'burn' }); setAsk(null); }}>Grabar ahora</button>
              <button className="btn" onClick={() => setAsk(null)}>Más tarde</button>
            </>
          }
        >
          <p><b>{ask.firstName} {ask.lastNames}</b> · N° {padNo(ask.credentialNumber)}</p>
          <p className="muted">{ask.status === 'needs_reburn' ? 'Los datos cambiaron: hay que regrabar la tarjeta.' : 'La credencial quedó guardada y pendiente de grabar en una tarjeta.'}</p>
          {noProfile && <div className="msg warn">No hay un perfil DESFire activo.</div>}
        </Modal>
      )}

      {burn && <BurnDialog credential={burn.credential} kind={burn.kind} onClose={(changed) => { setBurn(null); if (changed) reload(); }} />}

      {revokeFor && (
        <Modal title={`Revocar N° ${padNo(revokeFor.credentialNumber)}`} onClose={() => setRevokeFor(null)} footer={<button className="btn" onClick={() => setRevokeFor(null)}>Cancelar</button>}>
          <p>{revokeFor.firstName} {revokeFor.lastNames}</p>
          <div className="cred-choice">
            <button className="btn" onClick={() => revokeSystem(revokeFor)}>Solo revocar en el sistema</button>
            <div className="muted small">La tarjeta conserva sus datos; los lectores del sistema ya no deben admitirla.</div>
            <button className="btn" disabled={revokeFor.status === 'pending' || noProfile} onClick={() => { setBurn({ credential: revokeFor, kind: 'revoke' }); setRevokeFor(null); }}>Revocar y borrar la aplicación de la tarjeta…</button>
            <div className="muted small">Pide presentar la tarjeta en un codificador y elimina su aplicación (necesita la clave PICC).</div>
          </div>
        </Modal>
      )}

      {history && (
        <Modal wide title={`Historial · N° ${padNo(history.c.credentialNumber)}`} onClose={() => setHistory(null)} footer={<button className="btn" onClick={() => setHistory(null)}>Cerrar</button>}>
          {history.c.cardUid && (
            <div className="cred-written">
              <div className="lbl">Datos grabados (vigentes){history.c.status === 'needs_reburn' ? ' · pendientes de regrabar' : ''}</div>
              <dl>
                <dt>N° de tarjeta</dt><dd className="mono">{padNo(history.c.credentialNumber)}</dd>
                <dt>RUN</dt><dd className="mono">{history.c.run ? formatRun(history.c.run) : '—'}</dd>
                <dt>Empresa N°</dt><dd className="mono">{history.c.companyNumber || '—'}{history.c.companyName ? ` · ${history.c.companyName}` : ''}</dd>
                <dt>Zonas</dt><dd className="mono">{history.c.zones.map((z) => z.number).join(', ') || '—'}</dd>
                <dt>Caducidad</dt><dd className="mono">{history.c.validTo ? fmtDay(history.c.validTo) : 'sin caducidad'}</dd>
                <dt>UID / emisión</dt><dd className="mono">{history.c.cardUid} · {history.c.issueCounter}</dd>
              </dl>
            </div>
          )}
          <div className="table-wrap short">
            <table className="grid">
              <thead><tr><th>Fecha</th><th>Operación</th><th>Usuario</th><th>Codificador</th><th>UID</th><th>Resultado</th></tr></thead>
              <tbody>
                {history.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{fmtDate(r.ts)}</td>
                    <td>{r.op === 'burn' ? 'Grabación' : 'Revocación'}</td>
                    <td>{r.user}</td><td>{r.encoder ?? '—'}</td><td className="mono small">{r.uid ?? '—'}</td>
                    <td>{r.result === 'ok' ? 'Correcta' : r.result === 'cancelled' ? 'Cancelada' : `Error${r.errorStep ? ` (${r.errorStep})` : ''}: ${r.error ?? ''}`}</td>
                  </tr>
                ))}
                {history.rows.length === 0 && <tr><td colSpan="6" className="muted">Sin grabaciones.</td></tr>}
              </tbody>
            </table>
          </div>
          <h4>Accesos</h4>
          <CardEventsTable rows={history.access ?? []} showDevice showPerson={false} />
        </Modal>
      )}
    </div>
  );
}
