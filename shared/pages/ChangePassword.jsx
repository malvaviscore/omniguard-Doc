import { useState } from 'react';
import { useNav } from '../nav.jsx';
import { api } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import TotpSection from '../components/totp/TotpSection.jsx';

export default function ChangePassword() {
  const { user, refresh } = useAuth();
  const nav = useNav();
  const forced = user.mustChangePassword;
  const min = user.roles?.includes('Administrador') ? 12 : 8;
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [ok, setOk] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (pw.length < min) return setError(`La nueva contraseña debe tener al menos ${min} caracteres.`);
    if (pw !== pw2) return setError('La confirmación no coincide.');
    try {
      await api.post('/api/auth/change-password', { currentPassword: cur, newPassword: pw });
      setOk(true);
      await refresh();
      nav(forced ? '/' : '/users', { replace: true });
    } catch (err) {
      setError(err.message || 'No se pudo cambiar la contraseña.');
    }
  }

  return (
    <div className={forced ? 'center-pane' : 'center-pane account-pane'}>
      <form className="panel form-narrow" onSubmit={submit}>
        <h3>Cambiar contraseña</h3>
        {forced && (
          <div className="msg warn">
            Debe establecer una nueva contraseña antes de continuar.
            {user.username === 'admin' && ' En el primer ingreso, deje la contraseña actual en blanco (vacía).'}
          </div>
        )}
        <label>
          Contraseña actual
          <input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" />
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
        {ok && <div className="msg ok">Contraseña actualizada.</div>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn primary">Aplicar</button>
          {!forced && (
            <button type="button" className="btn" onClick={() => nav('/users')}>Cancelar</button>
          )}
        </div>
      </form>
      {!forced && <TotpSection />}
    </div>
  );
}
