import { useState } from 'react';
import ThemeToggle from '@shared/ThemeToggle.jsx';
import PaletteToggle from '@shared/PaletteToggle.jsx';
import { Wordmark } from '@shared/Brand.jsx';
import { api } from '../net.js';
import { useAuth } from '../auth.jsx';

/** Cambio obligatorio de contraseña (must_change_password). El token actual se conserva. */
export default function ChangePassword() {
  const { user, refresh, logout } = useAuth();
  const min = user.roles?.includes('Administrador') ? 12 : 8; // misma regla que server/src/services/passwordPolicy.js
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (pw.length < min) return setError(`La nueva contraseña debe tener al menos ${min} caracteres.`);
    if (pw !== pw2) return setError('La confirmación no coincide.');
    setBusy(true);
    try {
      await api.post('/api/auth/change-password', { currentPassword: cur, newPassword: pw });
      await refresh();
    } catch (err) {
      setError(err.message || 'No se pudo cambiar la contraseña.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="center-screen">
      <PaletteToggle className="palette-toggle-fixed" />
      <ThemeToggle className="theme-toggle-fixed" />
      <form className="login-card" style={{ width: 380 }} onSubmit={submit}>
        <div className="login-brand">
          <Wordmark size={34} />
        </div>
        <h3 style={{ margin: 0 }}>Cambiar contraseña</h3>
        <div className="msg warn">
          Debe establecer una nueva contraseña antes de continuar.
          {user.username === 'admin' && ' En el primer ingreso, deje la contraseña actual en blanco (vacía).'}
        </div>
        <label>
          Contraseña actual
          <input type="password" autoFocus value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" />
        </label>
        <label>
          Nueva contraseña (mín. {min} caracteres)
          <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
        </label>
        <div className="muted small">Sin el nombre de usuario, contraseñas comunes, secuencias ni un solo carácter repetido.</div>
        <label>
          Repetir nueva contraseña
          <input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />
        </label>
        {error && <div className="msg error">{error}</div>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn primary" disabled={busy}>Aplicar</button>
          <button type="button" className="btn flat" onClick={logout}>Cerrar sesión</button>
        </div>
      </form>
    </div>
  );
}
