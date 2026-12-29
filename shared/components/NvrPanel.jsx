import { useEffect, useMemo, useState } from 'react';
import { api, fmtDate } from '@app/api.js';
import { Tabs } from '../ManageLayout.jsx';
import { Modal } from './credentials/common.jsx';
import { StatusDot, STATUS_LABEL } from './useDevices.jsx';

// Panel de un nodo NVR dentro de Dispositivos (alta, edición, prueba de conexión, cámaras asignadas, estado).
// La clave de emparejamiento la muestra el NVR al instalarlo; aquí solo se escribe y nunca vuelve del servidor.

const TABS = ['Identidad', 'Cámaras', 'Estado'];

export const fmtBytes = (n) => {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let v = Number(n);
  let i = 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
};

export const emptyNvr = () => ({ id: null, name: '', host: '', agentPort: 9810, webrtcPort: 8889, key: '', maxCameras: 150, defaultRetentionDays: 15, location: '', groupId: null, autoAssign: true });
const toDraft = (n) => ({ ...n, key: '', location: n.location ?? '', groupId: n.groupId ?? null });

/** Resumen de una fila de la lista: cámaras/capacidad y disco libre. */
export function nvrSummary(n) {
  if (!n) return '';
  const parts = [`${n.cameraCount ?? 0}/${n.maxCameras} cámaras`];
  if (n.diskFree != null) parts.push(`${fmtBytes(n.diskFree)} libres`);
  return parts.join(' · ');
}

function DiskBar({ n }) {
  if (n?.diskTotal == null) return <span className="muted small">Sin datos de disco.</span>;
  const pct = Math.min(100, Math.max(0, n.diskUsedPercent ?? 0));
  const color = pct >= 90 ? '#c0392b' : pct >= 75 ? '#d68910' : '#2e8b57';
  return (
    <div>
      <div style={{ height: 10, background: 'rgba(128,128,128,.25)', borderRadius: 5, overflow: 'hidden', maxWidth: 360 }} role="img" aria-label={`Disco usado ${pct}%`}>
        <div style={{ width: `${pct}%`, height: '100%', background: color }} />
      </div>
      <div className="muted small">{fmtBytes(n.diskTotal - (n.diskFree ?? 0))} usados de {fmtBytes(n.diskTotal)} ({pct}%) · {fmtBytes(n.diskFree)} libres</div>
    </div>
  );
}

function AssignDialog({ nvr, cams, groups, nvrs, onClose, onDone }) {
  const [sel, setSel] = useState(() => new Set(cams.filter((c) => c.nvrId === nvr.id).map((c) => c.id)));
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  const [record, setRecord] = useState(true);
  const [err, setErr] = useState('');
  const [over, setOver] = useState(null); // { capacity, requested } cuando el servidor pide confirmar
  const [busy, setBusy] = useState(false);
  const nameOf = (id) => nvrs.find((x) => x.id === id)?.name ?? 'otro NVR';
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return cams.filter((c) => (!t || `${c.name} ${c.host}`.toLowerCase().includes(t)) && (group === '' || (group === 'none' ? c.groupId == null : String(c.groupId) === group)));
  }, [cams, q, group]);
  const toggle = (id) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allShown = list.length > 0 && list.every((c) => sel.has(c.id));
  const toggleShown = () =>
    setSel((s) => {
      const n = new Set(s);
      for (const c of list) {
        if (allShown) n.delete(c.id);
        else n.add(c.id);
      }
      return n;
    });
  async function submit(force) {
    setBusy(true);
    setErr('');
    try {
      const r = await api.put(`/api/nvr/${nvr.id}/cameras`, { cameraIds: [...sel], force: force === true, record });
      onDone(r);
    } catch (e) {
      if (e.status === 409 && e.data?.error === 'OVER_CAPACITY') setOver({ capacity: e.data.capacity, requested: e.data.requested });
      else {
        setOver(null);
        setErr(e.message);
      }
    } finally {
      setBusy(false);
    }
  }
  const tooMany = sel.size > nvr.maxCameras;
  return (
    <Modal
      wide
      title={`Asignar cámaras a «${nvr.name}»`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          {over ? (
            <button type="button" className="btn primary" disabled={busy} onClick={() => submit(true)}>Asignar de todos modos ({over.requested}/{over.capacity})</button>
          ) : (
            <button type="button" className="btn primary" disabled={busy} onClick={() => submit(false)}>{busy ? 'Aplicando…' : `Aplicar (${sel.size})`}</button>
          )}
        </>
      }
    >
      <div className="form">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input className="search" placeholder="Buscar cámara…" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 200px' }} />
          <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Filtrar por grupo">
            <option value="">Todos los grupos</option>
            <option value="none">Sin grupo</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <button type="button" className="btn small" onClick={toggleShown} disabled={list.length === 0}>{allShown ? 'Quitar las mostradas' : 'Marcar las mostradas'}</button>
        </div>
        <div className={tooMany ? 'msg warn' : 'muted small'}>
          Seleccionadas: {sel.size} de {nvr.maxCameras} de capacidad{tooMany ? ' (se supera la capacidad configurada)' : ''}. Las desmarcadas vuelven al servidor local.
        </div>
        <div className="table-wrap short" style={{ maxHeight: 340, overflow: 'auto' }}>
          <table className="grid">
            <thead><tr><th /><th>Cámara</th><th>Dirección</th><th>Grabador actual</th></tr></thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id}>
                  <td><input type="checkbox" checked={sel.has(c.id)} onChange={() => toggle(c.id)} aria-label={`Asignar ${c.name}`} /></td>
                  <td>{c.name}</td>
                  <td className="muted small">{c.host}</td>
                  <td className="muted small">{c.nvrId == null ? 'Servidor local' : c.nvrId === nvr.id ? 'Este NVR' : nameOf(c.nvrId)}</td>
                </tr>
              ))}
              {list.length === 0 && <tr><td colSpan="4" className="muted">Sin cámaras.</td></tr>}
            </tbody>
          </table>
        </div>
        <label className="check">
          <input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} />
          Activar grabación continua en las cámaras con grabación «Nunca»
        </label>
        {over && <div className="msg warn">El NVR admite {over.capacity} cámaras y se están asignando {over.requested}. Confirme para asignarlas de todos modos.</div>}
        {err && <div className="msg error" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}

export default function NvrPanel({ nvr, isNew, canWrite, groups, cams, nvrs, flash, onSaved, onDeleted, onCancel }) {
  const [draft, setDraft] = useState(() => (isNew ? emptyNvr() : toDraft(nvr)));
  const [detail, setDetail] = useState(nvr ?? null);
  const [tab, setTab] = useState(TABS[0]);
  const [test, setTest] = useState(null); // { loading } | { ok, ... } | { error }
  const [busy, setBusy] = useState(false);
  const [assign, setAssign] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const id = nvr?.id ?? null;

  useEffect(() => {
    setDraft(isNew ? emptyNvr() : toDraft(nvr));
    setDetail(nvr ?? null);
    setTest(null);
    setTab(TABS[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, isNew]);
  // Detalle (con la lista de cámaras) y refresco cuando cambia el resumen del padre
  useEffect(() => {
    if (id == null) return;
    api.get(`/api/nvr/${id}`, { silent: true }).then(setDetail).catch(() => {});
  }, [id, nvr?.cameraCount, nvr?.status, nvr?.lastSeen]);

  const ro = !canWrite;
  const set = (k) => (e) => setDraft({ ...draft, [k]: e.target.value });
  const num = (v) => (v === '' ? '' : Number(v));
  const body = () => ({
    name: draft.name,
    host: draft.host.trim(),
    agentPort: num(draft.agentPort),
    webrtcPort: num(draft.webrtcPort),
    maxCameras: num(draft.maxCameras),
    defaultRetentionDays: num(draft.defaultRetentionDays),
    location: draft.location,
    groupId: draft.groupId == null || draft.groupId === '' ? null : Number(draft.groupId),
    ...(draft.key.trim() ? { key: draft.key.trim() } : {}),
  });

  async function runTest() {
    setTest({ loading: true });
    try {
      const r = await api.post('/api/nvr/test', { ...(id != null ? { id } : {}), host: draft.host.trim(), agentPort: num(draft.agentPort), webrtcPort: num(draft.webrtcPort), ...(draft.key.trim() ? { key: draft.key.trim() } : {}) });
      setTest(r);
    } catch (e) {
      setTest({ error: e.message });
    }
  }
  async function save() {
    setBusy(true);
    try {
      const saved = isNew ? await api.post('/api/nvr', { ...body(), autoAssign: draft.autoAssign !== false }) : await api.put(`/api/nvr/${id}`, body());
      flash('ok', isNew ? (draft.autoAssign !== false ? 'NVR agregado. En cuanto responda, comenzará a grabar las cámaras del servidor.' : 'NVR agregado.') : 'Cambios aplicados.');
      onSaved(saved);
    } catch (e) {
      flash('error', e.message);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    setConfirmDel(false);
    try {
      const r = await api.del(`/api/nvr/${id}`);
      flash('ok', `NVR eliminado${r?.cameras ? `; ${r.cameras} cámara(s) volvieron al servidor local en grabación automática (las de «Nunca» siguen sin grabar)` : ''}.`);
      onDeleted();
    } catch (e) {
      flash('error', e.message);
    }
  }

  const n = detail ?? nvr;
  const status = n?.status ?? 'unknown';
  const myCams = detail?.cameras ?? [];

  return (
    <>
      <h3 className="props-title">{isNew ? 'Nuevo NVR' : draft.name || nvr?.name}</h3>
      <Tabs tabs={isNew ? [TABS[0]] : TABS} value={isNew ? TABS[0] : tab} onChange={setTab} />
      <div className="tab-body">
        {(isNew || tab === TABS[0]) && (
          <div className="form">
            {isNew && (
              <div className="info">
                Instale el paquete «OmniGuard NVR» en el servidor de grabación (Windows o Linux). Al terminar muestra una <strong>clave de emparejamiento</strong>: escríbala aquí junto con la IP del equipo.
              </div>
            )}
            <label>Nombre<input disabled={ro} value={draft.name} onChange={set('name')} placeholder="Ej.: NVR bodega" /></label>
            <label>Dirección (IP o nombre)<input disabled={ro} value={draft.host} onChange={set('host')} placeholder="192.168.1.50" autoComplete="off" spellCheck="false" /></label>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <label>Puerto del agente<input disabled={ro} type="number" min="1" max="65535" value={draft.agentPort} onChange={set('agentPort')} /></label>
              <label>Puerto de video (WebRTC)<input disabled={ro} type="number" min="1" max="65535" value={draft.webrtcPort} onChange={set('webrtcPort')} /></label>
            </div>
            <label>
              Clave de emparejamiento {isNew ? '' : '(dejar vacío para no cambiar)'}
              <input disabled={ro} type="password" value={draft.key} onChange={set('key')} autoComplete="new-password" spellCheck="false" placeholder="XXXX-XXXX-XXXX-XXXX-…" />
            </label>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <label>Capacidad máxima (cámaras)<input disabled={ro} type="number" min="1" max="5000" value={draft.maxCameras} onChange={set('maxCameras')} /></label>
              <label>Retención por defecto (días)<input disabled={ro} type="number" min="1" max="3650" value={draft.defaultRetentionDays} onChange={set('defaultRetentionDays')} /></label>
            </div>
            <label>Ubicación<input disabled={ro} value={draft.location} onChange={set('location')} /></label>
            <label>
              Grupo
              <select disabled={ro} value={draft.groupId ?? ''} onChange={(e) => setDraft({ ...draft, groupId: e.target.value === '' ? null : Number(e.target.value) })}>
                <option value="">Sin grupo</option>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </label>
            {isNew && (
              <label className="check" style={{ alignItems: 'flex-start' }}>
                <input type="checkbox" checked={draft.autoAssign !== false} onChange={(e) => setDraft({ ...draft, autoAssign: e.target.checked })} />
                <span>
                  Grabar en este NVR las cámaras que ahora graba el servidor
                  <span className="muted small" style={{ display: 'block' }}>Pasan solas cuando el NVR responde, hasta su capacidad. Lo ya grabado en el servidor se puede seguir viendo.</span>
                </span>
              </label>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button type="button" className="btn" disabled={ro || test?.loading || !draft.host.trim() || (isNew && !draft.key.trim())} onClick={runTest}>
                {test?.loading ? 'Probando…' : 'Probar conexión'}
              </button>
              <button type="button" className="btn primary" disabled={ro || busy || !draft.name.trim() || !draft.host.trim() || (isNew && !draft.key.trim())} onClick={save}>
                {isNew ? 'Agregar NVR' : 'Aplicar'}
              </button>
              <button type="button" className="btn" onClick={() => (isNew ? onCancel() : (setDraft(toDraft(nvr)), setTest(null)))}>Cancelar</button>
              {!isNew && <button type="button" className="btn" disabled={ro} onClick={() => setConfirmDel(true)}>Eliminar NVR</button>}
            </div>
            {test?.error && <div className="msg error">{test.error}</div>}
            {test?.ok && (
              <div className="info">
                <div><strong>Conexión correcta.</strong> Agente {test.version ?? '—'}{test.hostname ? ` · ${test.hostname}` : ''}</div>
                <div className="small">CPU {test.cpuPercent ?? '—'}% · Memoria {test.memPercent ?? '—'}% · Disco libre {fmtBytes(test.diskFree)} de {fmtBytes(test.diskTotal)}</div>
                <div className="small" style={test.webrtc?.ok ? undefined : { color: 'var(--warn-text)' }}>{test.webrtc?.message}</div>
                {test.mediamtx === false && <div className="small" style={{ color: 'var(--warn-text)' }}>El agente no alcanza su MediaMTX local: revise el servicio OmniGuardNVRMediaMTX.</div>}
              </div>
            )}
            {ro && <div className="muted small">Solo lectura: se requiere permiso de escritura en Dispositivos.</div>}
          </div>
        )}

        {!isNew && tab === TABS[1] && (
          <div className="form">
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <strong>{myCams.length} de {n?.maxCameras} cámaras</strong>
              <button type="button" className="btn primary" disabled={ro || !cams.length} onClick={() => setAssign(true)}>Asignar cámaras…</button>
              {myCams.length > (n?.maxCameras ?? Infinity) && <span className="msg warn">Se superó la capacidad configurada.</span>}
            </div>
            {n?.autoAssign && <div className="info">Cuando este NVR responda, tomará las cámaras que graba el servidor.</div>}
            <div className="table-wrap short">
              <table className="grid">
                <thead><tr><th>Cámara</th><th>Grabación</th><th>Retención</th><th>Estado</th></tr></thead>
                <tbody>
                  {myCams.map((c) => (
                    <tr key={c.id}>
                      <td>{c.name}</td>
                      <td>{c.recordMode === 'continuous' ? 'Siempre' : c.recordMode === 'off' ? 'Nunca' : 'Automático'}</td>
                      <td>{c.retentionDays ? `${c.retentionDays} días` : `${n?.defaultRetentionDays} días (del NVR)`}</td>
                      <td>{c.status === 'online' ? 'En línea' : c.status === 'error' ? 'Error' : 'Sin verificar'}</td>
                    </tr>
                  ))}
                  {myCams.length === 0 && <tr><td colSpan="4" className="muted">Sin cámaras asignadas.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="muted small">Para sumar cámaras, también puede arrastrarlas desde la lista de la izquierda hasta este NVR. Las que se asignan dejan de grabar en el servidor local y graban en este NVR (salvo grabación «Nunca»). Cada cámara puede ajustar su grabación y retención en Video.</div>
          </div>
        )}

        {!isNew && tab === TABS[2] && (
          <div className="form">
            <div><StatusDot status={status} /> {STATUS_LABEL[status] ?? status}{status === 'fault' ? ' (disco casi lleno)' : ''}</div>
            {n?.lastError && status !== 'online' && <div className="msg error">{n.lastError}</div>}
            <div>Versión del agente: <strong>{n?.version ?? '—'}</strong></div>
            <div>CPU: {n?.cpuPercent != null ? `${n.cpuPercent}%` : '—'} · Memoria: {n?.memPercent != null ? `${n.memPercent}%` : '—'}</div>
            <div>Cámaras grabando: {n?.recordingCameras ?? '—'} de {n?.cameraCount ?? 0} asignadas</div>
            <DiskBar n={n} />
            <div className="muted small">Último contacto: {fmtDate(n?.lastSeen)} · Dirección: {n?.host}:{n?.agentPort} · Video WebRTC: {n?.webrtcPort}</div>
          </div>
        )}
      </div>

      {assign && n && (
        <AssignDialog
          nvr={n}
          cams={cams}
          groups={groups}
          nvrs={nvrs}
          onClose={() => setAssign(false)}
          onDone={(r) => {
            setAssign(false);
            setDetail(r.nvr ?? detail);
            flash(r.overCapacity ? 'warn' : 'ok', r.warning ?? `Cámaras asignadas (${r.added ?? 0} nuevas, ${r.removed ?? 0} devueltas al servidor local).`);
            onSaved(r.nvr ?? n, { keepSelection: true });
          }}
        />
      )}
      {confirmDel && (
        <Modal
          title="Eliminar NVR"
          onClose={() => setConfirmDel(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setConfirmDel(false)}>Cancelar</button>
              <button type="button" className="btn primary" onClick={remove}>Eliminar</button>
            </>
          }
        >
          <p>¿Eliminar el NVR «{n?.name}»?</p>
          <p className="muted small">Sus cámaras vuelven al servidor local en grabación automática (las de «Nunca» siguen sin grabar). Las grabaciones ya hechas quedan en el disco del NVR, pero dejan de poder verse desde OmniGuard.</p>
        </Modal>
      )}
    </>
  );
}
