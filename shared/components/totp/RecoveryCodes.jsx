import { useState } from 'react';
import { recoveryFileText } from '../../totp.mjs';

// Los códigos viven solo en el estado de este componente: no se guardan en el navegador ni se registran.
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const t = document.createElement('textarea');
    t.value = text;
    document.body.appendChild(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  }
}

/** Muestra los códigos de recuperación una sola vez; «Continuar» exige marcar «Los guardé». */
export default function RecoveryCodes({ codes, username, onDone }) {
  const [saved, setSaved] = useState(false);
  const [msg, setMsg] = useState('');

  const copy = async () => setMsg((await copyText(codes.join('\n'))) ? 'Códigos copiados.' : 'No se pudo copiar.');
  function download() {
    const url = URL.createObjectURL(new Blob([recoveryFileText(codes, username)], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'omniguard-codigos-recuperacion.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  return (
    <>
      <div className="msg warn">Guarde estos códigos ahora: no se volverán a mostrar. Cada uno sirve una sola vez si no tiene el teléfono.</div>
      <ul className="totp-codes mono">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <div className="row-actions">
        <button type="button" className="btn" onClick={copy}>Copiar</button>
        <button type="button" className="btn" onClick={download}>Descargar</button>
        {msg && <span className="msg-inline">{msg}</span>}
      </div>
      <label className="check">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        Los guardé
      </label>
      <div className="row-actions">
        <button type="button" className="btn primary" disabled={!saved} onClick={onDone}>Continuar</button>
      </div>
    </>
  );
}
