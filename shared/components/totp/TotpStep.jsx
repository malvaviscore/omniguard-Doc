import { useState } from 'react';
import { totpStepError } from '../../totp.mjs';

/** Segundo paso del ingreso: código de la aplicación o de recuperación. `onRestart(mensaje)` vuelve a la contraseña. */
export default function TotpStep({ challenge, onSubmit, onRestart }) {
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSubmit(challenge, code.trim());
    } catch (err) {
      const r = totpStepError(err);
      if (r.restart) return onRestart(r.text);
      setError(r.text);
      setBusy(false);
    }
  }

  return (
    <form className="totp-step" onSubmit={submit}>
      <h3>Segundo factor</h3>
      <label>
        {recovery ? 'Código de recuperación' : 'Código de 6 dígitos de su aplicación'}
        <input
          key={recovery ? 'r' : 'c'}
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="one-time-code"
          inputMode={recovery ? 'text' : 'numeric'}
          maxLength={40}
          spellCheck="false"
        />
      </label>
      {error && <div className="msg error" role="alert">{error}</div>}
      <button className="btn primary" disabled={busy || !code.trim()}>{busy ? 'Verificando…' : 'Verificar'}</button>
      <div className="row-actions">
        <button type="button" className="btn flat small" onClick={() => { setRecovery((r) => !r); setCode(''); setError(''); }}>
          {recovery ? 'Usar la aplicación' : 'Usar un código de recuperación'}
        </button>
        <span className="spacer" />
        <button type="button" className="btn flat small" onClick={() => onRestart('')}>Volver</button>
      </div>
    </form>
  );
}
