import { useState } from 'react';
import ThemeToggle from '@shared/ThemeToggle.jsx';
import PaletteToggle from '@shared/PaletteToggle.jsx';
import { Wordmark } from '@shared/Brand.jsx';
import { useAuth } from '../auth.jsx';

export default function ServerSetup({ onCancel }) {
  const { cfg } = useAuth();
  const [url, setUrl] = useState(cfg.serverUrl || '');
  const [media, setMedia] = useState(cfg.mediaUrl || '');
  const [result, setResult] = useState(null); // {ok, message}
  const [busy, setBusy] = useState(false);

  async function probe() {
    setBusy(true);
    setResult(null);
    try {
      setResult(await window.omni.probeServer(url));
    } catch (e) {
      setResult({ ok: false, message: e.message });
    } finally {
      setBusy(false);
    }
  }

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      let serverUrl = url.trim();
      // Solo un nombre o IP: se guarda la dirección que responda (puerto 80 y luego 3000).
      if (!/^https?:\/\//i.test(serverUrl)) {
        const r = await window.omni.probeServer(serverUrl);
        if (!r.ok) {
          setResult(r);
          setBusy(false);
          return;
        }
        serverUrl = r.url;
      }
      await window.omni.setConfig({ serverUrl, mediaUrl: media });
      // Recarga para que la CSP (connect-src) incorpore el servidor configurado.
      // (navegación con URL distinta: un reload() restauraría los valores de los inputs en la pantalla siguiente)
      window.location.replace(`app://omnicontrol/index.html?t=${Date.now()}`);
    } catch (err) {
      setResult({ ok: false, message: String(err.message ?? err).replace(/^Error invoking remote method '[^']+': Error: /, '') });
      setBusy(false);
    }
  }

  return (
    <div className="center-screen">
      <PaletteToggle className="palette-toggle-fixed" />
      <ThemeToggle className="theme-toggle-fixed" />
      <form className="login-card server-card" onSubmit={save}>
        <div className="login-brand">
          <Wordmark size={34} />
        </div>
        <h3 style={{ margin: 0 }}>Servidor</h3>
        <label>
          URL del servidor OmniGuard
          <input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Nombre o IP del servidor" spellCheck="false" />
        </label>
        <label>
          URL de video (MediaMTX), opcional
          <input value={media} onChange={(e) => setMedia(e.target.value)} placeholder="Por defecto: mismo host, puerto 8889" spellCheck="false" />
        </label>
        {result && <div className={`msg ${result.ok ? 'ok' : 'error'}`}>{result.message}</div>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn" disabled={busy || !url.trim()} onClick={probe}>
            Probar conexión
          </button>
          <button className="btn primary" disabled={busy || !url.trim()}>
            Guardar y continuar
          </button>
          {onCancel && (
            <button type="button" className="btn flat" onClick={onCancel}>
              Cancelar
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
