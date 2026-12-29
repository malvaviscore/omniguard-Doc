import { useState } from 'react';
import { useAuth } from '../auth.jsx';
import ThemeToggle from '@shared/ThemeToggle.jsx';
import PaletteToggle from '@shared/PaletteToggle.jsx';
import { Wordmark } from '@shared/Brand.jsx';
import { unlockAudio } from '@shared/alarmSounds.js';
import TotpStep from '@shared/components/totp/TotpStep.jsx';

export default function Login() {
  const { login, loginTotp } = useAuth();
  const [challenge, setChallenge] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [suggestCode, setSuggestCode] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setSuggestCode(false);
    try {
      unlockAudio(); // el clic de inicio de sesión es el gesto que habilita el sonido de las alarmas en el navegador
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
            : err.message || 'No se pudo iniciar sesión.'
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
        {error && <div className="msg error">{error}</div>}
        {/* No revela si la cuenta está sin configurar: se sugiere ante cualquier rechazo de "admin". */}
        {suggestCode && <div className="muted small">En una instalación nueva, entre como admin con la contraseña vacía (en blanco).</div>}
        <button className="btn primary" disabled={busy || !username}>
          {busy ? 'Ingresando…' : 'Iniciar sesión'}
        </button>
      </form>
    </div>
  );
}
