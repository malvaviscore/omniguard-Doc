import { useState } from 'react';
import ThemeToggle from '@shared/ThemeToggle.jsx';
import PaletteToggle from '@shared/PaletteToggle.jsx';
import { Wordmark } from '@shared/Brand.jsx';
import { useAuth } from '../auth.jsx';
import ServerSetup from './ServerSetup.jsx';
import TotpStep from '@shared/components/totp/TotpStep.jsx';

export default function Login() {
  const { login, loginTotp, notice, cfg } = useAuth();
  const [challenge, setChallenge] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [suggestCode, setSuggestCode] = useState(false);
  const [changeServer, setChangeServer] = useState(false);

  if (changeServer) return <ServerSetup onCancel={() => setChangeServer(false)} />;

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setSuggestCode(false);
    try {
      const r = await login(username, password);
      if (r.totpRequired) {
        setPassword('');
        setChallenge(r.challenge);
      }
    } catch (err) {
      setSuggestCode(err.status === 401 && username.trim() === 'admin');
      setError(
        err.code === 'TOO_MANY_ATTEMPTS' || err.status === 429
          ? err.data?.retryAfterSec
            ? `Demasiados intentos. Espere ${err.data.retryAfterSec} segundos.`
            : 'Demasiados intentos. Pruebe de nuevo más tarde.'
          : err.status === 401
            ? 'Usuario o contraseña incorrectos.'
            : 'No se pudo contactar al servidor.'
      );
    } finally {
      setBusy(false);
    }
  }

  function restart(message) {
    setChallenge('');
    setError(message);
  }

  if (challenge)
    return (
      <div className="center-screen">
        <PaletteToggle className="palette-toggle-fixed" />
        <ThemeToggle className="theme-toggle-fixed" />
        <div className="login-card">
          <div className="login-brand">
            <Wordmark size={34} />
          </div>
          <TotpStep challenge={challenge} onSubmit={loginTotp} onRestart={restart} />
        </div>
      </div>
    );

  return (
    <div className="center-screen">
      <PaletteToggle className="palette-toggle-fixed" />
      <ThemeToggle className="theme-toggle-fixed" />
      <form className="login-card" onSubmit={submit}>
        <div className="login-brand">
          <Wordmark size={34} />
        </div>
        <label>
          Usuario
          <input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
        </label>
        <label>
          Contraseña
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </label>
        {notice && !error && <div className="msg warn">{notice}</div>}
        {error && <div className="msg error">{error}</div>}
        {/* No revela si la cuenta está sin configurar: se sugiere ante cualquier rechazo de "admin". */}
        {suggestCode && <div className="muted small">En una instalación nueva, entre como admin con la contraseña vacía (en blanco).</div>}
        <button className="btn primary" disabled={busy || !username}>
          {busy ? 'Ingresando…' : 'Iniciar sesión'}
        </button>
        <div className="muted small server-line">
          <span title={cfg.serverUrl}>{cfg.serverUrl}</span>
          <button type="button" className="btn flat small" onClick={() => setChangeServer(true)}>
            Cambiar servidor
          </button>
        </div>
      </form>
    </div>
  );
}
