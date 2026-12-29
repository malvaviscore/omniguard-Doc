import { useCallback, useEffect, useState } from 'react';
import { fmtDate } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { totpRequest } from './totpApi.js';
import TotpSetup from './TotpSetup.jsx';
import RecoveryCodes from './RecoveryCodes.jsx';

/** Sección «Segundo factor» de la cuenta propia: estado, activar, regenerar códigos y desactivar. */
export default function TotpSection() {
  const auth = useAuth();
  const [status, setStatus] = useState(null);
  const [mode, setMode] = useState(''); // '' | 'enable' | 'replace' | 'regen' | 'disable'
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () => totpRequest(auth, 'get', '/api/auth/totp').then(setStatus).catch((e) => setMsg({ kind: 'error', text: e.message })),
    // auth cambia en cada render del proveedor; la carga solo depende del usuario.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [auth.user.id]
  );
  useEffect(() => {
    load();
  }, [load]);

  function open(m) {
    setMode(m);
    setPassword('');
    setCode('');
    setMsg(null);
  }
  async function close() {
    open('');
    setCodes(null);
    await load();
    await auth.refreshUser();
  }
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const body = { password, code: code.trim() };
      if (mode === 'regen') {
        const r = await totpRequest(auth, 'post', '/api/auth/totp/recovery-codes', body);
        open('');
        setCodes(r.recoveryCodes ?? []);
      } else {
        await totpRequest(auth, 'post', '/api/auth/totp/disable', body);
        await close();
        setMsg({ kind: 'ok', text: 'Segundo factor desactivado.' });
      }
    } catch (err) {
      setMsg({ kind: 'error', text: err.code === 'INVALID_CODE' ? 'El código no es correcto.' : err.code === 'TOTP_REQUIRED_BY_ROLE' ? 'Su rol exige segundo factor: no se puede desactivar.' : err.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel form-narrow totp-section">
      <h3>Segundo factor</h3>
      {msg && <div className={`msg ${msg.kind}`} role="status">{msg.text}</div>}
      {!status ? (
        !msg && <div className="muted">Cargando…</div>
      ) : codes ? (
        <RecoveryCodes codes={codes} username={auth.user.username} onDone={close} />
      ) : mode === 'enable' || mode === 'replace' ? (
        <TotpSetup replace={mode === 'replace'} onDone={close} extra={<button type="button" className="btn flat" onClick={close}>Cancelar</button>} />
      ) : mode ? (
        <form className="totp-setup" onSubmit={submit}>
          <div>{mode === 'regen' ? 'Los códigos anteriores dejarán de servir.' : 'Se quitará el segundo factor de su cuenta.'}</div>
          <label>
            Su contraseña actual
            <input type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          </label>
          <label>
            Código de la aplicación (o de recuperación)
            <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" maxLength={40} />
          </label>
          <div className="row-actions">
            <button className="btn primary" disabled={busy || !password || !code.trim()}>{mode === 'regen' ? 'Generar códigos' : 'Desactivar'}</button>
            <button type="button" className="btn flat" onClick={() => open('')}>Cancelar</button>
          </div>
        </form>
      ) : status.enabled ? (
        <>
          <div>Activado{status.enabledAt ? ` desde el ${fmtDate(status.enabledAt)}` : ''}. Códigos de recuperación sin usar: <strong>{status.recoveryCodesLeft}</strong>.</div>
          <div className="row-actions">
            <button type="button" className="btn" onClick={() => open('replace')}>Cambiar de teléfono</button>
            <button type="button" className="btn" onClick={() => open('regen')}>Regenerar códigos</button>
            {!status.required && <button type="button" className="btn" onClick={() => open('disable')}>Desactivar</button>}
          </div>
          {status.required && <div className="muted small">Su rol exige segundo factor.</div>}
        </>
      ) : (
        <>
          <div>No está activado.{status.required ? ' Su rol lo exige.' : ''} Al ingresar se pedirá, además de la contraseña, un código de su teléfono.</div>
          <div className="row-actions">
            <button type="button" className="btn primary" onClick={() => open('enable')}>Activar</button>
          </div>
        </>
      )}
    </div>
  );
}
