import { useState } from 'react';
import { useAuth } from '@app/auth.jsx';
import { safeQr } from '../../totp.mjs';
import { totpRequest } from './totpApi.js';
import RecoveryCodes from './RecoveryCodes.jsx';

/**
 * Alta del segundo factor: contraseña -> QR y código -> códigos de recuperación. `onDone` al confirmar «Los guardé».
 * `replace`: cambio de teléfono (pide además un código vigente o de recuperación).
 */
export default function TotpSetup({ onDone, extra = null, replace = false }) {
  const auth = useAuth();
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState(null); // { secret, qr }
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(e, fn) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(err.code === 'INVALID_CODE' ? 'El código no es correcto.' : err.message);
    } finally {
      setBusy(false);
    }
  }
  const start = (e) =>
    run(e, async () => {
      setSetup(await totpRequest(auth, 'post', '/api/auth/totp/setup', { password, ...(replace ? { code: code.trim() } : {}) }));
      setPassword('');
      setCode('');
    });
  const enable = (e) =>
    run(e, async () => {
      const r = await totpRequest(auth, 'post', '/api/auth/totp/enable', { code: code.trim() });
      setSetup(null);
      setCodes(r.recoveryCodes ?? []);
    });

  if (codes) return <div className="totp-setup"><RecoveryCodes codes={codes} username={auth.user.username} onDone={onDone} /></div>;
  if (!setup)
    return (
      <form className="totp-setup" onSubmit={start}>
        <div className="muted small">
          {replace
            ? 'El teléfono anterior y los códigos de recuperación actuales dejarán de servir al terminar.'
            : 'Necesita una aplicación de códigos en su teléfono (Google Authenticator, Microsoft Authenticator u otra).'}
        </div>
        <label>
          Su contraseña actual
          <input type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </label>
        {replace && (
          <label>
            Código actual (del teléfono anterior o de recuperación)
            <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" maxLength={40} />
          </label>
        )}
        {error && <div className="msg error" role="alert">{error}</div>}
        <div className="row-actions">
          <button className="btn primary" disabled={busy || !password || (replace && !code.trim())}>Comenzar</button>
          {extra}
        </div>
      </form>
    );
  return (
    <form className="totp-setup" onSubmit={enable}>
      <div>1. Escanee el código QR con la aplicación.</div>
      {safeQr(setup.qr) && <img className="totp-qr" src={safeQr(setup.qr)} alt="Código QR para la aplicación de códigos" />}
      <div className="muted small">¿No puede escanearlo? Escriba esta clave en la aplicación:</div>
      <code className="totp-secret">{setup.secret}</code>
      <label>
        2. Escriba el código de 6 dígitos que muestra
        <input autoFocus value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" inputMode="numeric" maxLength={10} />
      </label>
      {error && <div className="msg error" role="alert">{error}</div>}
      <div className="row-actions">
        <button className="btn primary" disabled={busy || !code.trim()}>Activar</button>
        {extra}
      </div>
    </form>
  );
}
