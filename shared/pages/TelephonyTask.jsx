import { useCallback, useEffect, useRef, useState } from 'react';
import { api, connectSocket, fmtDate } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { Tabs } from '../ManageLayout.jsx';
import AriWizard from '../components/telephony/AriWizard.jsx';
import { platform } from '../platform.js';
import { ariNeedsPassword, PASSWORD_MOVED_TEXT } from '../components/addressRules.mjs';

// Configuración de la telefonía (módulo Intercomunicador, Asterisk vía ARI): ajustes, estado, biblioteca de audios e instalación.

const TABS = ['Conexión', 'Estado', 'Audios', 'Instalación'];
const MAX_WAV = 10 * 1024 * 1024;
const blank = {
  enabled: false, ariUrl: 'http://127.0.0.1:8088', ariUser: 'omniguard', ariPassword: '', hasAriPassword: false, appName: 'omniguard',
  publicHost: '', sipPort: 5060, wssPort: 8089, certFingerprint: '', ringSeconds: 30, recordCalls: false, soundsDirLocal: '', soundsDirAsterisk: '',
};
const durText = (ms) => {
  const s = Math.round(Number(ms ?? 0) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export default function TelephonyTask() {
  const { hasPrivilege } = useAuth();
  const canManage = hasPrivilege('manage_telephony');
  const [tab, setTab] = useState(TABS[0]);
  const [form, setForm] = useState(blank);
  const [dirty, setDirty] = useState(false);
  const [savedAriUrl, setSavedAriUrl] = useState(blank.ariUrl); // dirección en uso según el servidor
  const [status, setStatus] = useState(null);
  const [sounds, setSounds] = useState([]);
  const [msg, setMsg] = useState(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState(null);
  const [soundName, setSoundName] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [advanced, setAdvanced] = useState(null); // null = según el caso
  const fileRef = useRef(null);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 6000);
  };
  const loadStatus = useCallback(() => api.get('/api/telephony/status', { silent: true }).then(setStatus).catch(() => setStatus(null)), []);
  const loadSounds = useCallback(() => api.get('/api/telephony/sounds', { silent: true }).then((l) => setSounds(Array.isArray(l) ? l : [])).catch(() => setSounds([])), []);
  const loadSettings = useCallback(
    (soloSinCambios) =>
      api.get('/api/telephony/settings').then((s) => {
        if (soloSinCambios === true && dirtyRef.current) return;
        setForm({ ...blank, ...s, ariPassword: '' });
        setSavedAriUrl(s.ariUrl);
        setDirty(false);
        setLoaded(true);
      }),
    []
  );

  useEffect(() => {
    loadSettings().catch((e) => flash('error', e.message));
    loadStatus();
    loadSounds();
    const s = connectSocket();
    const onStatus = () => loadStatus();
    // Al volver el servidor se recarga todo, sin pisar cambios sin aplicar.
    const onConnect = () => {
      loadSettings(true).catch(() => {});
      loadStatus();
      loadSounds();
    };
    s.on('telephony:status', onStatus);
    s.on('connect', onConnect);
    return () => {
      s.off('telephony:status', onStatus);
      s.off('connect', onConnect);
    };
  }, [loadSettings, loadStatus, loadSounds]);

  useEffect(() => () => previewUrl && URL.revokeObjectURL(previewUrl), [previewUrl]);

  const set = (k, v) => {
    setForm((f) => ({ ...f, [k]: v }));
    setDirty(true);
  };
  const num = (k) => (e) => set(k, e.target.value === '' ? '' : Number(e.target.value));
  const txt = (k) => (e) => set(k, e.target.value);

  function payload() {
    const body = { ...form };
    delete body.hasAriPassword;
    if (!body.ariPassword) delete body.ariPassword;
    return body;
  }
  const needPassword = ariNeedsPassword(savedAriUrl, form);
  /** Sin la contraseña no se envía nada: se muestra el campo. */
  function missingPassword() {
    if (!needPassword) return false;
    setTab(TABS[0]);
    setAdvanced(true);
    flash('error', PASSWORD_MOVED_TEXT);
    return true;
  }
  async function save() {
    if (missingPassword()) return;
    setBusy(true);
    try {
      await api.put('/api/telephony/settings', payload());
      await loadSettings();
      loadStatus();
      flash('ok', 'Configuración de telefonía guardada.');
    } catch (e) {
      flash('error', e.message);
    } finally {
      setBusy(false);
    }
  }
  async function test() {
    if (missingPassword()) return;
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult(await api.post('/api/telephony/test', payload()));
    } catch (e) {
      setTestResult({ ok: false, error: e.message });
    } finally {
      setTesting(false);
    }
  }

  function pickFile(e) {
    const f = e.target.files?.[0] ?? null;
    setFile(f);
    setPreviewUrl(f ? URL.createObjectURL(f) : '');
    if (f && !soundName) setSoundName(f.name.replace(/\.wav$/i, ''));
  }
  async function upload() {
    if (!file) return;
    if (file.size > MAX_WAV) return flash('error', 'El archivo supera los 10 MB.');
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      await api.postBinary(`/api/telephony/sounds?name=${encodeURIComponent(soundName.trim() || file.name)}`, buf, 'audio/wav');
      setFile(null);
      setSoundName('');
      setPreviewUrl('');
      if (fileRef.current) fileRef.current.value = '';
      await loadSounds();
      flash('ok', 'Audio subido y convertido a WAV 8 kHz mono.');
    } catch (e) {
      flash('error', e.message);
    } finally {
      setBusy(false);
    }
  }
  async function removeSound(s) {
    if (!window.confirm(`¿Eliminar el audio «${s.name}»?`)) return;
    try {
      await api.del(`/api/telephony/sounds/${s.id}`);
      await loadSounds();
      flash('ok', 'Audio eliminado.');
    } catch (e) {
      flash('error', e.message);
    }
  }

  const ro = !canManage;
  const rejected = !!status?.authError && !status.connected && !testResult?.ok;
  // En el escritorio, mientras el asistente está a la vista, los campos manuales arrancan plegados.
  const advancedOpen = advanced ?? (dirty || !(platform.asteriskSetup && loaded && (!form.hasAriPassword || rejected)));
  const reload = async () => {
    setTestResult(null);
    await loadSettings();
    await loadStatus();
  };
  const intercoms = status?.intercoms ?? [];
  const registered = intercoms.filter((i) => i.registered).length;
  const host = form.publicHost || '<IP del servidor>';
  const installCmd = `powershell -ExecutionPolicy Bypass -File ".\\tools\\asterisk\\install-asterisk-wsl.ps1" -PublicHost ${form.publicHost || '<IP-LAN-del-servidor>'}`;

  return (
    <div className="manage">
      <div className="actionbar">
        <button className="btn primary" disabled={ro || busy || !dirty} onClick={save}>Aplicar</button>
        <button className="btn" disabled={!dirty} onClick={() => loadSettings().catch((e) => flash('error', e.message))}>Cancelar</button>
        <span className="sep" />
        <button className="btn" disabled={ro || testing} onClick={test}>{testing ? 'Probando…' : 'Probar conexión'}</button>
        {msg && <span className={`msg-inline ${msg.kind}`}>{msg.text}</span>}
      </div>
      <div className="task-pane">
        <h3 className="props-title">Telefonía</h3>
        <div className="muted small">Intercomunicadores y softphone de los operadores sobre Asterisk. Mientras esté deshabilitada, el resto del sistema funciona normalmente.</div>
        <Tabs tabs={TABS} value={tab} onChange={setTab} />
        <div className="tab-body">
          {tab === TABS[0] && (
            <div className="form">
              <label className="check">
                <input type="checkbox" disabled={ro} checked={!!form.enabled} onChange={(e) => set('enabled', e.target.checked)} />
                Telefonía habilitada
              </label>
              {(loaded || !canManage) && <AriWizard form={form} dirty={dirty} canManage={canManage} rejected={rejected} onSaved={reload} />}
              <details className="adv" open={advancedOpen} onToggle={(e) => e.currentTarget.open !== advancedOpen && setAdvanced(e.currentTarget.open)}>
                <summary>Configuración avanzada</summary>
                <div className="form">
                  <label>Dirección de Asterisk (ARI)<input disabled={ro} value={form.ariUrl} onChange={txt('ariUrl')} placeholder="Ej.: http://127.0.0.1:8088" /></label>
                  <label>Usuario ARI<input disabled={ro} value={form.ariUser} onChange={txt('ariUser')} autoComplete="off" /></label>
                  <label>
                    Contraseña ARI {needPassword ? '(obligatoria)' : form.hasAriPassword ? '(dejar vacío para no cambiar)' : ''}
                    <input disabled={ro} type="password" required={needPassword} aria-invalid={needPassword} value={form.ariPassword} onChange={txt('ariPassword')} autoComplete="new-password" />
                  </label>
                  {needPassword && <div className="msg warn" role="alert">{PASSWORD_MOVED_TEXT}</div>}
                  <label>Aplicación Stasis<input disabled={ro} value={form.appName} onChange={txt('appName')} /></label>
                  <label>
                    Servidor para equipos y softphones (IP o nombre en la red local)
                    <input disabled={ro} value={form.publicHost} onChange={txt('publicHost')} placeholder="Ej.: 192.168.1.10" />
                  </label>
                  <div className="inline-fields">
                    <label>Puerto SIP (UDP)<input disabled={ro} type="number" min={1} max={65535} value={form.sipPort} onChange={num('sipPort')} /></label>
                    <label>Puerto WSS (softphone)<input disabled={ro} type="number" min={1} max={65535} value={form.wssPort} onChange={num('wssPort')} /></label>
                    <label>Segundos de timbre<input disabled={ro} type="number" min={5} max={120} value={form.ringSeconds} onChange={num('ringSeconds')} /></label>
                  </div>
                  <label>
                    Huella SHA-256 del certificado WSS (vacío = detectar automáticamente)
                    <input disabled={ro} className="mono" value={form.certFingerprint} onChange={txt('certFingerprint')} spellCheck={false} />
                  </label>
                  <label className="check">
                    <input type="checkbox" disabled={ro} checked={!!form.recordCalls} onChange={(e) => set('recordCalls', e.target.checked)} />
                    Grabar las llamadas
                  </label>
                  <label>Carpeta de audios (en este servidor)<input disabled={ro} value={form.soundsDirLocal} onChange={txt('soundsDirLocal')} /></label>
                  <label>Carpeta de audios vista desde Asterisk<input disabled={ro} value={form.soundsDirAsterisk} onChange={txt('soundsDirAsterisk')} /></label>
                </div>
              </details>
              {testResult && (
                <div className={`msg ${testResult.ok ? 'ok' : 'error'}`} role="status">
                  {testResult.ok ? `Conexión correcta. Asterisk ${testResult.version ?? ''}` : `No se pudo conectar: ${testResult.error ?? 'error desconocido'}`}
                </div>
              )}
              {ro && <div className="muted small">Solo lectura: se requiere el privilegio «Gestionar telefonía».</div>}
            </div>
          )}

          {tab === TABS[1] && (
            <div className="form wide">
              <div>
                <span className={`dot ${status?.enabled ? (status?.connected ? 'st-online' : 'st-offline') : 'st-unknown'}`} />{' '}
                {!status ? 'Sin información.' : !status.enabled ? 'Telefonía deshabilitada.' : status.connected ? `Conectado a Asterisk ${status.asteriskVersion ?? ''}` : 'Sin conexión con Asterisk.'}
              </div>
              {status?.lastError && !status.connected && <div className="msg warn">Último error: {status.lastError}</div>}
              <div className="muted small">Desde: {fmtDate(status?.since)} · Intercomunicadores registrados: {registered} de {intercoms.length}</div>
              <div className="table-wrap short">
                <table className="grid">
                  <thead><tr><th>Intercomunicador</th><th>Extensión</th><th>Estado</th></tr></thead>
                  <tbody>
                    {intercoms.map((i) => (
                      <tr key={i.deviceId}>
                        <td>{i.name}</td>
                        <td className="mono">{i.extension}</td>
                        <td><span className={`dot ${i.registered ? 'st-online' : 'st-offline'}`} /> {i.registered ? 'Registrado' : 'Sin registro'}</td>
                      </tr>
                    ))}
                    {intercoms.length === 0 && <tr><td colSpan="3" className="muted">No hay intercomunicadores configurados.</td></tr>}
                  </tbody>
                </table>
              </div>
              <div><button className="btn" onClick={loadStatus}>Actualizar</button></div>
            </div>
          )}

          {tab === TABS[2] && (
            <div className="form wide">
              <div className="muted small">Audios para la megafonía («Reproducir audio»). Solo WAV PCM, hasta 10 MB; se convierten a 8 kHz mono.</div>
              {canManage && (
                <div className="info">
                  <label>Archivo WAV<input ref={fileRef} type="file" accept=".wav,audio/wav,audio/x-wav" onChange={pickFile} /></label>
                  <label>Nombre visible<input value={soundName} maxLength={80} onChange={(e) => setSoundName(e.target.value)} /></label>
                  {previewUrl && <audio controls src={previewUrl} style={{ width: '100%' }} />}
                  <div><button className="btn primary" disabled={!file || busy} onClick={upload}>{busy ? 'Subiendo…' : 'Subir audio'}</button></div>
                </div>
              )}
              <div className="table-wrap short">
                <table className="grid">
                  <thead><tr><th>Nombre</th><th>Duración</th><th>Subido</th><th /></tr></thead>
                  <tbody>
                    {sounds.map((s) => (
                      <tr key={s.id}>
                        <td>{s.name}</td>
                        <td className="nowrap">{durText(s.durationMs ?? s.duration_ms)}</td>
                        <td className="nowrap">{fmtDate(s.createdAt ?? s.created_at)}</td>
                        <td><button className="btn small" disabled={ro} onClick={() => removeSound(s)}>Eliminar</button></td>
                      </tr>
                    ))}
                    {sounds.length === 0 && <tr><td colSpan="4" className="muted">Aún no hay audios.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === TABS[3] && (
            <div className="form wide">
              <div>Asterisk 20 se instala en el servidor con el script incluido (requiere ejecutar PowerShell como administrador). En Windows usa WSL; en Linux, el script <code>install-asterisk-linux.sh</code>.</div>
              <pre className="mono small" style={{ whiteSpace: 'pre-wrap', userSelect: 'all' }}>{installCmd}</pre>
              <div className="muted small">Ejecútelo desde la carpeta donde está instalado el servidor de OmniGuard. Al terminar escriba <code>telephony.json</code> y el servidor importa la conexión sola.</div>
              <h4>Datos para configurar un intercomunicador</h4>
              <div className="info">
                <div>Servidor SIP: <strong>{host}</strong></div>
                <div>Puerto: <strong>{form.sipPort || 5060}</strong> (UDP)</div>
                <div>Usuario: la extensión del equipo · Contraseña: la que muestra el dispositivo al crearlo o regenerarla</div>
                <div>Códecs: G.711 (µ-law / A-law) · DTMF: RFC 4733</div>
              </div>
              <div className="muted small">Abra en el firewall: UDP {form.sipPort || 5060}, UDP 10000-10199 (audio) y TCP {form.wssPort || 8089} (softphone de los operadores).</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
