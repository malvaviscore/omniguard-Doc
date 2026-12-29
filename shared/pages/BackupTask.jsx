import { useCallback, useEffect, useState } from 'react';
import { api, fmtDate } from '@app/api.js';
import { useLive } from '../components/hooks.jsx';
import { useConfigSync } from '../components/useConfigSync.jsx';

const fmtSize = (n) => {
  if (n == null) return '—';
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
};
const DISK_LABEL = { data: 'Datos y grabaciones', recordings: 'Grabaciones' };
const LEVEL_LABEL = { normal: 'Normal', warning: 'Poco espacio', critical: 'Casi lleno' };
const KIND_LABEL = { diario: 'Diario', manual: 'Manual' };

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Tarjeta con el uso del disco del servidor. */
function DiskCard({ health }) {
  const disks = health?.disks ?? [];
  if (!disks.length) return null;
  const separate = disks.length > 1;
  return (
    <div className="panel lic-card">
      <h3 className="props-title">Espacio en disco</h3>
      {disks.map((d) => (
        <div key={d.kind}>
          <div>
            <strong>{d.kind === 'data' && separate ? 'Datos' : DISK_LABEL[d.kind]}</strong>
            <span className="muted"> · {fmtSize(d.free)} libres de {fmtSize(d.total)} ({d.usedPct}% usado) · {LEVEL_LABEL[d.level]}</span>
          </div>
          <div className={`lic-bar ${d.level === 'critical' ? 'expired' : d.level === 'warning' ? 'expiring' : 'active'}`} title={`${d.usedPct}% usado`}>
            <span style={{ width: `${d.usedPct}%` }} />
          </div>
        </div>
      ))}
      {health.recordingPaused && <div className="msg error">Grabación local detenida: se reanuda sola al liberar espacio.</div>}
    </div>
  );
}

export default function BackupTask() {
  const [info, setInfo] = useState(null);
  const [files, setFiles] = useState([]);
  const [health, setHealth] = useState(null);
  const [form, setForm] = useState(null); // { dir, time, enabled }
  const [pw, setPw] = useState({ password: '', passwordRepeat: '', currentPassword: '', acknowledged: false });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 8000);
  };
  const fill = (d) => setForm({ dir: d.dir === d.defaultDir ? '' : d.dir, time: d.time, enabled: d.enabled });
  const refresh = useCallback(async () => {
    try {
      const [i, f, h] = await Promise.all([api.get('/api/backup'), api.get('/api/backup/files'), api.get('/api/system/health')]);
      setInfo(i);
      setFiles(f);
      setHealth(h);
      setForm((cur) => cur ?? { dir: i.dir === i.defaultDir ? '' : i.dir, time: i.time, enabled: i.enabled });
    } catch (e) {
      flash('error', e.message);
    }
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);
  useConfigSync('backup', refresh);
  useLive(['backup:status', 'system:health'], refresh);

  // Mientras hay un respaldo en curso se consulta su estado (por si el tiempo real no está disponible).
  const running = !!info?.status?.running;
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [running, refresh]);

  const act = async (fn) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      flash('error', e.message);
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    act(async () => {
      const d = await api.put('/api/backup/settings', { dir: form.dir, time: form.time, enabled: form.enabled });
      setInfo(d);
      fill(d);
      flash('ok', 'Ajustes guardados.');
      refresh();
    });
  const savePassword = () =>
    act(async () => {
      const wasConfigured = info.configured;
      // La primera contraseña deja activado el respaldo diario.
      const d = await api.put('/api/backup/settings', { ...pw, ...(wasConfigured ? {} : { enabled: true }) });
      setInfo(d);
      fill(d);
      setPw({ password: '', passwordRepeat: '', currentPassword: '', acknowledged: false });
      flash('ok', wasConfigured ? 'Contraseña de respaldo cambiada. Los respaldos anteriores siguen usando la contraseña anterior.' : 'Respaldo configurado y diario activado.');
    });
  const testFolder = () =>
    act(async () => {
      const r = await api.post('/api/backup/test-folder', { dir: form.dir });
      flash('ok', `La carpeta funciona: ${r.dir}${r.sameDisk ? ' (está en el mismo disco que los datos)' : ''}.`);
    });
  const runNow = () =>
    act(async () => {
      setInfo(await api.post('/api/backup/run'));
      refresh();
    });
  const download = (name) =>
    act(async () => {
      const { blob } = await api.file(`/api/backup/files/${encodeURIComponent(name)}`);
      saveBlob(blob, name);
    });

  const pwReady = pw.password.length >= (info?.minPassword ?? 10) && pw.password === pw.passwordRepeat && pw.currentPassword && pw.acknowledged;

  return (
    <div className="task-pane" style={{ overflow: 'auto' }}>
      <div className="actionbar">
        <button className="btn primary" disabled={busy || !info?.configured || running} onClick={runNow}>Respaldar ahora</button>
        {running && <span className="msg-inline">Respaldando: {info.status.step}…</span>}
        {msg && <span className={`msg-inline ${msg.kind}`}>{msg.text}</span>}
      </div>
      {!info || !form ? (
        <div className="muted pad">Cargando…</div>
      ) : (
        <>
          <div className="panel lic-card">
            <h3 className="props-title">Estado del respaldo</h3>
            {!info.configured && <div className="msg warn">Sin configurar: defina la contraseña de respaldo. Mientras tanto no se hace ningún respaldo.</div>}
            {info.configured && !info.enabled && <div className="msg warn">El respaldo diario está desactivado.</div>}
            {info.alert === 'stale' && <div className="msg warn">Hace más de 48 horas que no hay un respaldo correcto.</div>}
            <div className="lic-grid">
              <div><span className="muted">Último correcto</span><strong>{info.lastOk ? fmtDate(info.lastOk.at) : '—'}</strong></div>
              <div><span className="muted">Diario</span><strong>{info.enabled ? `A las ${info.time}` : 'Desactivado'}</strong></div>
              <div><span className="muted">Carpeta</span><strong className="mono" style={{ wordBreak: 'break-all' }}>{info.dir}</strong></div>
            </div>
            {info.lastError && (!info.lastOk || info.lastError.at > info.lastOk.at) && (
              <div className="msg error">Último error ({fmtDate(info.lastError.at)}): {info.lastError.message}</div>
            )}
            {info.warnings.map((w) => <div key={w} className="info">{w}</div>)}
          </div>

          <div className="panel lic-card">
            <h3 className="props-title">{info.configured ? 'Cambiar la contraseña de respaldo' : 'Contraseña de respaldo'}</h3>
            <div className="form">
              <label>
                Contraseña de respaldo (mín. {info.minPassword} caracteres)
                <input type="password" value={pw.password} autoComplete="new-password" maxLength={200} onChange={(e) => setPw({ ...pw, password: e.target.value })} />
              </label>
              <label>
                Repetir contraseña de respaldo
                <input type="password" value={pw.passwordRepeat} autoComplete="new-password" maxLength={200} onChange={(e) => setPw({ ...pw, passwordRepeat: e.target.value })} />
              </label>
              <label>
                Su contraseña actual
                <input type="password" value={pw.currentPassword} autoComplete="current-password" onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />
              </label>
              <label className="check">
                <input type="checkbox" checked={pw.acknowledged} onChange={(e) => setPw({ ...pw, acknowledged: e.target.checked })} />
                Entiendo que si la olvido no se puede recuperar
              </label>
              <div className="row-actions">
                <button className="btn primary" disabled={busy || !pwReady} onClick={savePassword}>Guardar contraseña</button>
              </div>
            </div>
          </div>

          <div className="panel lic-card">
            <h3 className="props-title">Ajustes</h3>
            <div className="form">
              <label>
                Carpeta de destino (vacía: {info.defaultDir})
                <input value={form.dir} spellCheck={false} maxLength={260} placeholder={info.defaultDir} onChange={(e) => setForm({ ...form, dir: e.target.value })} />
              </label>
              <label>
                Hora del respaldo diario
                <input type="time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
              </label>
              <label className="check">
                <input type="checkbox" checked={form.enabled} disabled={!info.configured} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
                Respaldo diario activado
              </label>
              <div className="row-actions">
                <button className="btn primary" disabled={busy || !form.time} onClick={save}>Guardar</button>
                <button className="btn" disabled={busy} onClick={testFolder}>Probar carpeta</button>
              </div>
              <div className="muted small">Se conservan los diarios de los últimos 7 días y 4 semanas; los manuales no se borran solos.</div>
            </div>
          </div>

          <DiskCard health={health} />

          <div className="panel lic-card">
            <h3 className="props-title">Respaldos en la carpeta</h3>
            {files.length === 0 ? (
              <div className="muted">Todavía no hay respaldos.</div>
            ) : (
              <table className="grid">
                <thead>
                  <tr><th>Fecha</th><th>Tipo</th><th>Tamaño</th><th /></tr>
                </thead>
                <tbody>
                  {files.map((f) => (
                    <tr key={f.name}>
                      <td>{fmtDate(f.at)}</td>
                      <td>{KIND_LABEL[f.kind] ?? f.kind}</td>
                      <td>{fmtSize(f.size)}</td>
                      <td><button type="button" className="btn small" disabled={busy} onClick={() => download(f.name)}>Descargar</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="muted small">Para restaurar se usa un comando en el servidor, con el servicio detenido (ver el manual de instalación).</div>
          </div>
        </>
      )}
    </div>
  );
}
