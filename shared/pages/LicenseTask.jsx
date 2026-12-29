import { useCallback, useEffect, useRef, useState } from 'react';
import { api, fmtDate } from '@app/api.js';
import { useConfigSync } from '../components/useConfigSync.jsx';

const MAX_BYTES = 64 * 1024;
const TYPE_LABEL = { full: 'Licencia cargada', none: 'Sin licencia' };
const STATE_LABEL = { active: 'Activa', expiring: 'Por vencer', expired: 'Vencida', none: 'Sin licencia' };

const fmtSize = (n) => (n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} bytes`);
/** 'AAAA-MM-DD' → 'DD-MM-AAAA' (es una fecha sin hora: no se convierte de zona). */
const fmtDay = (s) => (s ? s.split('-').reverse().join('-') : 'Sin vencimiento');
const days = (n) => `${n} ${n === 1 ? 'día' : 'días'}`;
const names = (list) => (list?.length ? list.map((m) => m.name).join(', ') : 'Ninguno');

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

/** Lee un archivo como base64 (sin el prefijo data:). */
function readBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    r.readAsDataURL(file);
  });
}

/** Mensajes breves de resultado: [msg, flash(kind, text)]. */
export function useFlash() {
  const [msg, setMsg] = useState(null);
  const flash = useCallback((kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 8000);
  }, []);
  return [msg, flash];
}

/** Ejecuta una acción marcando «ocupado» y mostrando su error. */
function useAct(flash) {
  const [busy, setBusy] = useState(false);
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
  return [busy, act];
}

/** Generar la solicitud (.req). La usan la página Licencia y la pantalla de activación. */
export function LicenseRequestPanel({ flash, title = 'Solicitar licencia' }) {
  const [client, setClient] = useState('');
  const [note, setNote] = useState('');
  const [busy, act] = useAct(flash);

  const request = () =>
    act(async () => {
      const r = await api.post('/api/license/request', { client: client.trim(), note: note.trim() });
      saveBlob(new Blob([r.content], { type: 'text/plain;charset=utf-8' }), r.fileName);
      flash('ok', `Solicitud generada: ${r.fileName}`);
    });

  return (
    <div className="panel lic-card">
      <h3 className="props-title">{title}</h3>
      <div className="form">
        <label>
          Cliente
          <input value={client} onChange={(e) => setClient(e.target.value)} maxLength={120} />
        </label>
        <label>
          Nota (opcional)
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </label>
        <div className="row-actions">
          <button className="btn primary" disabled={busy} onClick={request}>Generar solicitud (.req)</button>
        </div>
        <div className="muted small">El archivo lleva datos físicos del servidor (no de esta PC) para emitir la licencia. No incluye contraseñas, cámaras ni usuarios.</div>
      </div>
    </div>
  );
}

/** Cargar el archivo de licencia (.lic) con su vista previa. `onLoaded(estado)` tras cargarlo. */
export function LicenseUploadPanel({ flash, hasFile, onLoaded, title = 'Cargar licencia (.lic)' }) {
  const [upload, setUpload] = useState(null); // { fileName, fileBase64, preview }
  const [busy, act] = useAct(flash);
  const fileRef = useRef(null);

  const clearUpload = () => {
    setUpload(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  function pick(e) {
    const f = e.target.files?.[0] ?? null;
    setUpload(null);
    if (!f) return;
    const error = !/\.lic$/i.test(f.name) ? 'El archivo debe tener extensión .lic.' : f.size > MAX_BYTES ? 'El archivo supera 64 KB.' : null;
    if (error) {
      clearUpload();
      return flash('error', error);
    }
    act(async () => {
      const fileBase64 = await readBase64(f);
      const preview = await api.post('/api/license/preview', { fileName: f.name, fileBase64 });
      setUpload({ fileName: f.name, fileBase64, preview });
    });
  }

  const submit = () => {
    const off = upload.preview.disables;
    if (off.length && !window.confirm(`Con esta licencia se desactivan: ${names(off)}. Sus datos se conservan. ¿Cargarla?`)) return;
    act(async () => {
      const lic = await api.post('/api/license', { fileName: upload.fileName, fileBase64: upload.fileBase64 });
      clearUpload();
      flash('ok', 'Licencia cargada.');
      onLoaded(lic);
    });
  };

  const preview = upload?.preview;

  return (
    <div className="panel lic-card">
      <h3 className="props-title">{title}</h3>
      <div className="form">
        <label>
          Archivo de licencia (.lic, hasta 64 KB)
          <input ref={fileRef} type="file" accept=".lic" onChange={pick} />
        </label>
        {preview && (
          <>
            {preview.license && (
              <div className="lic-grid">
                <div><span className="muted">Número</span><strong className="mono">{preview.license.number}</strong></div>
                <div><span className="muted">Cliente</span><strong>{preview.license.client || '—'}</strong></div>
                <div><span className="muted">Equipo</span><strong>{preview.license.machineName || '—'}</strong></div>
                <div><span className="muted">Vencimiento</span><strong>{fmtDay(preview.license.expiresOn)}</strong></div>
              </div>
            )}
            {preview.license && <div><span className="muted">Módulos:</span> {names(preview.license.modules)}</div>}
            {!preview.valid && <div className="msg error">{preview.message}</div>}
            {preview.valid && preview.disables.length > 0 && <div className="msg warn">Se desactivan: {names(preview.disables)}. Sus datos se conservan.</div>}
            <div className="row-actions">
              <button className="btn primary" disabled={busy || !preview.valid} onClick={submit}>{hasFile ? 'Reemplazar' : 'Cargar'}</button>
              <button className="btn" disabled={busy} onClick={clearUpload}>Cancelar</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function LicenseTask() {
  const [lic, setLic] = useState(null);
  const [msg, flash] = useFlash();
  const [busy, act] = useAct(flash);

  const load = useCallback(() => api.get('/api/license').then(setLic).catch((e) => flash('error', e.message)), [flash]);
  useEffect(() => {
    load();
  }, [load]);
  useConfigSync('license', load);

  const hasFile = !!lic?.file;
  const full = lic?.type === 'full';

  const remove = () => {
    if (!window.confirm('¿Quitar la licencia cargada? OmniGuard queda bloqueado hasta cargar otra. Los datos se conservan y las cámaras siguen grabando.')) return;
    act(async () => {
      setLic(await api.del('/api/license'));
      flash('ok', 'Licencia quitada.');
    });
  };

  return (
    <div className="task-pane" style={{ overflow: 'auto' }}>
      <div className="actionbar">
        {msg && <span className={`msg-inline ${msg.kind}`}>{msg.text}</span>}
      </div>
      {!lic ? (
        <div className="muted pad">Cargando…</div>
      ) : (
        <>
          <div className="panel lic-card">
            <h3 className="props-title">Estado de la licencia</h3>
            <div className="lic-grid">
              <div><span className="muted">Tipo</span><strong>{TYPE_LABEL[lic.type] ?? lic.type}</strong></div>
              <div><span className="muted">Estado</span><strong>{STATE_LABEL[lic.state] ?? lic.state}</strong></div>
              {full && (
                <>
                  <div><span className="muted">Número</span><strong className="mono">{lic.number}</strong></div>
                  <div><span className="muted">Cliente</span><strong>{lic.client || '—'}</strong></div>
                  <div><span className="muted">Vencimiento</span><strong>{fmtDay(lic.expiresOn)}</strong></div>
                  {lic.daysLeft != null && <div><span className="muted">Días restantes</span><strong>{lic.daysLeft}</strong></div>}
                </>
              )}
            </div>
            {full && (
              <div><span className="muted">Módulos incluidos:</span> {names(lic.modules)} <span className="muted small">(además de las funciones siempre incluidas)</span></div>
            )}
            {lic.readOnly && (
              <div className="msg error">
                {lic.state === 'expired' ? 'Licencia vencida' : 'La licencia es de otro equipo'}: el sistema está en modo solo lectura. Se puede operar (comandos, alarmas, incidencias) pero no guardar cambios de configuración.
              </div>
            )}
            {lic.mismatch && lic.graceDaysLeft > 0 && (
              <div className="msg warn">
                Este equipo no coincide con el de la licencia. Quedan {days(lic.graceDaysLeft)} para cargar una nueva: genere la solicitud y envíela.
              </div>
            )}
            {!lic.readOnly && lic.state === 'expiring' && (
              <div className="msg warn">
                La licencia vence en {days(lic.daysLeft)}.
              </div>
            )}
            {lic.validation && !lic.validation.valid && (
              <div className="msg error">El archivo cargado no es válido: {lic.validation.reason}</div>
            )}
            {hasFile && (
              <div className="info">
                <div>Archivo: <strong>{lic.file.name}</strong> ({fmtSize(lic.file.size)})</div>
                <div>SHA-256: <code className="small">{lic.file.sha256}</code></div>
                <div className="muted small">Cargado el {fmtDate(lic.file.uploadedAt)} por {lic.file.uploadedBy}</div>
                <div className="row-actions">
                  <button className="btn" disabled={busy} onClick={remove}>Quitar licencia</button>
                </div>
              </div>
            )}
          </div>

          <LicenseRequestPanel flash={flash} />
          {/* La clave reinicia el panel (archivo elegido) cuando cambia la licencia cargada. */}
          <LicenseUploadPanel key={lic.file?.sha256 ?? 'none'} flash={flash} hasFile={hasFile} onLoaded={setLic} />
        </>
      )}
    </div>
  );
}
