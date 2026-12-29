import { useCallback, useEffect, useState } from 'react';
import ManageLayout from '@shared/ManageLayout.jsx';
import { api, fmtDate } from '@app/api.js';
import { useConfigSync } from '@shared/components/useConfigSync.jsx';
import TotpReset from '@shared/components/totp/TotpReset.jsx';

/** Supervisor (sin users write): solo ve Operadores y puede restablecer su contraseña. */
export default function OperatorPasswords() {
  const [users, setUsers] = useState([]);
  const [selId, setSelId] = useState(null);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState(null);
  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 5000);
  };
  const reload = useCallback(() => api.get('/api/users').then(setUsers), []);
  useEffect(() => {
    reload().catch((e) => flash('error', e.message));
  }, [reload]);
  useConfigSync('users', reload, { entity: 'user' });

  const selected = users.find((u) => u.id === selId);
  const valid = pw.length >= 8 && pw === pw2;

  async function resetPw() {
    if (!window.confirm(`¿Restablecer la contraseña de "${selected.username}"?`)) return;
    try {
      await api.post(`/api/users/${selected.id}/reset-password`, { password: pw });
      setPw('');
      setPw2('');
      await reload();
      flash('ok', 'Contraseña restablecida. El operador deberá cambiarla al ingresar.');
    } catch (e) {
      flash('error', e.message);
    }
  }

  return (
    <ManageLayout
      title="Operadores"
      items={users}
      selectedId={selId}
      onSelect={(u) => {
        setSelId(u.id);
        setPw('');
        setPw2('');
        setMsg(null);
      }}
      searchText={(u) => u.username}
      renderItem={(u) => (
        <>
          <span className={`dot ${u.active === false ? 'st-offline' : 'st-online'}`} /> {u.username}
        </>
      )}
      message={msg}
      actions={<span className="muted small">Contraseñas de operadores</span>}
    >
      {!selected ? (
        <div className="muted pad">Seleccione un operador.</div>
      ) : (
        <>
          <h3 className="props-title">{selected.username}</h3>
          <div className="tab-body">
            <div className="form">
              <div className="muted small">Último ingreso: {fmtDate(selected.lastLogin)}</div>
              <div className="muted small">Estado: {selected.active ? 'Activo' : 'Inactivo'}</div>
              <h4>Restablecer contraseña</h4>
              <label>
                Nueva contraseña (mín. 8)
                <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
              </label>
              <div className="muted small">Sin el nombre de usuario, contraseñas comunes, secuencias ni un solo carácter repetido.</div>
              <label>
                Confirmar contraseña
                <input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />
              </label>
              {pw2 !== '' && pw !== pw2 && <div className="msg-inline error">Las contraseñas no coinciden.</div>}
              <div><button className="btn primary" disabled={!valid} onClick={resetPw}>Restablecer</button></div>
              <div className="muted small">El operador deberá cambiarla al próximo ingreso.</div>
              <TotpReset user={selected} onDone={reload} flash={flash} />
            </div>
          </div>
        </>
      )}
    </ManageLayout>
  );
}
