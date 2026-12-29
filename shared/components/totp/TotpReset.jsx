import { api } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';

/** Estado del segundo factor de otro usuario y «Restablecer segundo factor» (mismas reglas que restablecer la contraseña). */
export default function TotpReset({ user, disabled = false, onDone, flash }) {
  const { user: me } = useAuth();
  const own = me?.id === user.id;
  async function reset() {
    if (!window.confirm(`¿Restablecer el segundo factor de "${user.username}"? Se cerrarán sus sesiones y podrá ingresar solo con la contraseña hasta activarlo de nuevo.`)) return;
    try {
      await api.post(`/api/users/${user.id}/totp/reset`, {});
      await onDone?.();
      flash('ok', 'Segundo factor restablecido.');
    } catch (e) {
      flash('error', e.message);
    }
  }
  return (
    <>
      <div className="muted small">Segundo factor: {user.totpEnabled ? 'activado' : 'sin activar'}.</div>
      {user.totpEnabled && own && <div className="muted small">El suyo se gestiona en «Cambiar contraseña».</div>}
      {user.totpEnabled && !own && (
        <div>
          <button type="button" className="btn" disabled={disabled} onClick={reset}>Restablecer segundo factor</button>
        </div>
      )}
    </>
  );
}
