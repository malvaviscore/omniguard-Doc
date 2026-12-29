import { useCallback, useEffect, useRef, useState } from 'react';
import { api, fmtDate } from '@app/api.js';
import { platform } from '../platform.js';
import { useNav, useTabActive } from '../nav.jsx';
import { portNotices, secureUrl } from '../tls.mjs';
import { useLive } from '../components/useLive.jsx';

const MAX_BYTES = 256 * 1024;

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

const readFile = (file, as) =>
  new Promise((resolve, reject) => {
    if (file.size > MAX_BYTES) return reject(new Error('El archivo supera los 256 KB.'));
    const r = new FileReader();
    r.onload = () => resolve(as === 'base64' ? String(r.result).split(',')[1] ?? '' : String(r.result));
    r.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    if (as === 'base64') r.readAsDataURL(file);
    else r.readAsText(file);
  });

/** Nombre del servidor tal como lo usa esta aplicación (en la web, el de la página). */
function serverHost() {
  try {
    return new URL(api.baseUrl() || window.location.origin).hostname;
  } catch {
    return '';
  }
}

/** Certificado propio: PEM (certificado y clave) o PFX. */
function CustomCertForm({ busy, onSubmit }) {
  const [format, setFormat] = useState('pem');
  const [cert, setCert] = useState(null);
  const [key, setKey] = useState(null);
  const [pfx, setPfx] = useState(null);
  const [passphrase, setPassphrase] = useState('');
  const [round, setRound] = useState(0); // vacía los campos de archivo tras cargar

  const ready = format === 'pem' ? cert && key : !!pfx;
  function submit(e) {
    e.preventDefault();
    onSubmit(
      async () => {
        const extra = passphrase ? { passphrase } : {};
        return format === 'pem'
          ? { format, cert: await readFile(cert, 'text'), key: await readFile(key, 'text'), ...extra }
          : { format, pfx: await readFile(pfx, 'base64'), ...extra };
      },
      () => {
        setCert(null);
        setKey(null);
        setPfx(null);
        setPassphrase('');
        setRound((n) => n + 1);
      }
    );
  }

  return (
    <form className="form" onSubmit={submit}>
      <label>
        Formato
        <select value={format} onChange={(e) => setFormat(e.target.value)}>
          <option value="pem">PEM (certificado y clave)</option>
          <option value="pfx">PFX / P12</option>
        </select>
      </label>
      {format === 'pem' ? (
        <>
          <label>
            Certificado (con su cadena)
            <input key={`c${round}`} type="file" accept=".pem,.crt,.cer" onChange={(e) => setCert(e.target.files[0] ?? null)} />
          </label>
          <label>
            Clave privada
            <input key={`k${round}`} type="file" accept=".pem,.key" onChange={(e) => setKey(e.target.files[0] ?? null)} />
          </label>
        </>
      ) : (
        <label>
          Archivo PFX
          <input key={`p${round}`} type="file" accept=".pfx,.p12" onChange={(e) => setPfx(e.target.files[0] ?? null)} />
        </label>
      )}
      <label>
        Contraseña {format === 'pem' ? 'de la clave (si tiene)' : 'del archivo'}
        <input type="password" value={passphrase} autoComplete="off" onChange={(e) => setPassphrase(e.target.value)} />
      </label>
      <div className="row-actions">
        <button className="btn primary" disabled={busy || !ready}>Cargar certificado</button>
      </div>
    </form>
  );
}

/** Página «Seguridad» (Administrador): lista de comprobación, HTTPS, certificado, CA para los puestos, redirección y segundo factor por rol. */
export default function SecurityTask() {
  const [tls, setTls] = useState(null);
  const [roles, setRoles] = useState(null);
  const [required, setRequired] = useState([]);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [checks, setChecks] = useState(null);
  const [checksError, setChecksError] = useState('');
  const navigate = useNav();
  const tabActive = useTabActive();
  const rolesDirty = useRef(false); // hay cambios de segundo factor sin guardar: al recargar no se pisan

  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 8000);
  };
  const loadTls = useCallback(() => api.get('/api/system/tls').then(setTls).catch((e) => flash('error', e.message)), []);
  const loadRoles = useCallback(
    () =>
      api
        .get('/api/system/totp-policy')
        .then((p) => {
          setRoles(p.roles);
          if (!rolesDirty.current) setRequired(p.roles.filter((r) => r.required).map((r) => r.id));
        })
        .catch((e) => flash('error', e.message)),
    []
  );
  const loadChecks = useCallback(
    () =>
      api
        .get('/api/security/checklist')
        .then((r) => {
          setChecks(r.items);
          setChecksError('');
        })
        .catch((e) => setChecksError(e.message)),
    []
  );
  // La pestaña queda montada: al volver de corregir un ajuste se consulta de nuevo (y lo que no se haya podido cargar).
  useEffect(() => {
    if (!tabActive) return;
    loadChecks();
    if (!tls) loadTls();
    if (!roles) loadRoles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabActive, loadChecks]);
  const reloadAll = () => {
    loadTls();
    loadRoles();
    loadChecks();
  };
  useLive([], reloadAll); // al reconectar con el servidor
  // HTTPS todavía abriendo: se vuelve a consultar en unos segundos.
  useEffect(() => {
    if (!tls?.starting) return undefined;
    const t = setTimeout(() => {
      loadTls();
      loadChecks();
    }, 3000);
    return () => clearTimeout(t);
  }, [tls, loadTls, loadChecks]);

  const act = async (fn) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      await loadChecks();
    } catch (e) {
      flash('error', e.message);
    } finally {
      setBusy(false);
    }
  };

  const install = (build, clear) =>
    act(async () => {
      await api.post('/api/system/tls/custom', await build());
      clear();
      await loadTls();
      flash('ok', 'Certificado instalado.');
    });
  const removeCustom = () =>
    act(async () => {
      if (!window.confirm('¿Volver al certificado de OmniGuard? Se elimina el certificado propio.')) return;
      await api.del('/api/system/tls/custom');
      await loadTls();
      flash('ok', 'Se usa el certificado de OmniGuard.');
    });
  const setRedirect = (on) =>
    act(async () => {
      await api.put('/api/system/tls', { redirectHttp: on });
      await loadTls();
    });
  const downloadCa = () =>
    act(async () => {
      const { blob } = await api.file('/api/tls/ca.crt');
      saveBlob(blob, 'OmniGuard-CA.crt');
    });
  const savePolicy = () =>
    act(async () => {
      await api.put('/api/system/totp-policy', { roleIds: required });
      await loadRoles();
      flash('ok', 'Roles actualizados.');
    });

  const host = serverHost();
  const url = tls?.listening ? secureUrl(host, tls.port) : '';
  const notices = tls ? portNotices({ https: tls, http: tls.http }) : [];
  const policyDirty = !!roles && JSON.stringify([...required].sort()) !== JSON.stringify(roles.filter((r) => r.required).map((r) => r.id).sort());
  rolesDirty.current = policyDirty;

  return (
    <div className="task-pane" style={{ overflow: 'auto' }}>
      <div className="actionbar">
        <button className="btn" disabled={busy} onClick={reloadAll}>Actualizar</button>
        {msg && <span className={`msg-inline ${msg.kind}`}>{msg.text}</span>}
      </div>
      <div className="panel lic-card">
        <h3 className="props-title">Lista de comprobación</h3>
        {checksError && <div className="msg error">{checksError}</div>}
        {!checks && !checksError && <div className="muted">Cargando…</div>}
        {checks?.map((c) => (
          <div key={c.id} className="check-item">
            <span className={`dot ${c.status === 'ok' ? 'st-online' : 'st-fault'}`} aria-hidden="true" />
            <div>
              <strong>{c.label}</strong> <span className="muted small">{c.status === 'ok' ? 'OK' : 'Atención'}</span>
              <div className="muted small">{c.detail}</div>
            </div>
            {c.view && c.view !== 'security' && (
              <button type="button" className="btn small" onClick={() => navigate(`/${c.view}`)}>Ir al ajuste</button>
            )}
          </div>
        ))}
      </div>
      {!tls ? (
        <div className="muted pad">Cargando…</div>
      ) : (
        <>
          <div className="panel lic-card">
            <h3 className="props-title">Dirección segura (HTTPS)</h3>
            {!tls.enabled && <div className="msg warn">HTTPS está desactivado en el servidor.</div>}
            {notices.map((n) => <div key={n.key} className={`msg ${n.bad ? 'error' : 'warn'}`}>{n.text}</div>)}
            {url && (
              <div>
                {platform.kind === 'web' ? <a href={url}>{url}</a> : <button type="button" className="btn flat" onClick={() => platform.openExternal(url)}>{url}</button>}
              </div>
            )}
            <div className="lic-grid">
              <div><span className="muted">Puerto HTTPS pedido</span><strong>{tls.requestedPort ?? '—'}</strong></div>
              <div><span className="muted">Puerto HTTPS en uso</span><strong>{tls.listening ? tls.port : tls.starting ? 'Iniciando…' : 'Sin escuchar'}</strong></div>
              <div><span className="muted">Puerto HTTP pedido</span><strong>{tls.http?.requestedPort || '—'}</strong></div>
              <div><span className="muted">Puertos HTTP en uso</span><strong>{[...new Set([tls.http?.port, tls.http?.compatPort].filter(Boolean))].join(' y ') || '—'}</strong></div>
            </div>
            <label className="check">
              <input type="checkbox" checked={!!tls.redirectHttp} disabled={busy || !tls.enabled} onChange={(e) => setRedirect(e.target.checked)} />
              Redirigir las páginas abiertas por HTTP a la dirección segura
            </label>
          </div>

          <div className="panel lic-card">
            <h3 className="props-title">Certificado</h3>
            {(tls.warnings ?? []).map((w) => <div key={w} className="msg warn">{w}</div>)}
            <div className="lic-grid">
              <div><span className="muted">Origen</span><strong>{tls.source === 'custom' ? 'Certificado propio' : 'OmniGuard'}</strong></div>
              <div><span className="muted">Emisor</span><strong>{tls.issuer ?? '—'}</strong></div>
              <div><span className="muted">Válido desde</span><strong>{tls.notBefore ? fmtDate(tls.notBefore) : '—'}</strong></div>
              <div><span className="muted">Vence</span><strong>{tls.notAfter ? fmtDate(tls.notAfter) : '—'}</strong></div>
            </div>
            <div className="muted small">Nombres: {(tls.names ?? []).join(', ') || '—'}</div>
            <div className="muted small">Huella SHA-256: <span className="mono totp-secret">{tls.fingerprint ?? '—'}</span></div>
            {tls.source === 'custom' && (
              <div className="row-actions">
                <button type="button" className="btn" disabled={busy} onClick={removeCustom}>Volver al certificado de OmniGuard</button>
              </div>
            )}
          </div>

          {tls.source !== 'custom' && (
            <div className="panel lic-card">
              <h3 className="props-title">Confiar en este servidor desde los puestos</h3>
              <div>Instale la autoridad (CA) de OmniGuard en cada puesto para abrir la dirección segura sin avisos.</div>
              <ol className="totp-steps">
                <li>Descargue <strong>OmniGuard-CA.crt</strong>.</li>
                <li>Windows: en una consola de administrador, <code>certutil -addstore -f Root OmniGuard-CA.crt</code>. El instalador «Solo Cliente» la importa si el archivo está junto a él.</li>
                <li>Linux: cópiela a <code>/usr/local/share/ca-certificates/</code> y ejecute <code>sudo update-ca-certificates</code> (Firefox y Chrome pueden pedir importarla en sus ajustes).</li>
                <li>Cierre y vuelva a abrir el navegador.</li>
              </ol>
              <div className="muted small">Huella de la CA: <span className="mono totp-secret">{tls.caFingerprint ?? '—'}</span>{tls.caNotAfter ? ` · vence ${fmtDate(tls.caNotAfter)}` : ''}</div>
              <div className="row-actions">
                <button type="button" className="btn primary" disabled={busy} onClick={downloadCa}>Descargar la CA</button>
              </div>
            </div>
          )}

          <div className="panel lic-card">
            <h3 className="props-title">Usar un certificado propio</h3>
            <CustomCertForm busy={busy} onSubmit={install} />
          </div>
        </>
      )}

      {roles && (
        <div className="panel lic-card">
          <h3 className="props-title">Segundo factor obligatorio</h3>
          <div className="muted small">Los usuarios de estos roles tienen 7 días desde su primer ingreso para activarlo.</div>
          {roles.map((r) => (
            <label key={r.id} className="check">
              <input type="checkbox" checked={required.includes(r.id)} onChange={(e) => setRequired((l) => (e.target.checked ? [...l, r.id] : l.filter((x) => x !== r.id)))} />
              {r.name}
            </label>
          ))}
          <div className="row-actions">
            <button type="button" className="btn primary" disabled={busy || !policyDirty} onClick={savePolicy}>Guardar roles</button>
          </div>
        </div>
      )}
    </div>
  );
}
