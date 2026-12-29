// Sin licencia activa no se monta el shell: solo la pantalla de activación. El servidor bloquea igual la API
// (403 LICENSE_REQUIRED); aquí se decide qué mostrar y se cambia solo cuando el estado cambia.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, connectSocket, setApiHandlers } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import ThemeToggle from '../ThemeToggle.jsx';
import PaletteToggle from '../PaletteToggle.jsx';
import Logo from '../Brand.jsx';
import { NavCtx } from '../nav.jsx';
import ChangePassword from '../pages/ChangePassword.jsx';
import { LicenseRequestPanel, LicenseUploadPanel, useFlash } from '../pages/LicenseTask.jsx';
import { useConfigSync } from '../components/useConfigSync.jsx';

const RETRY_MS = 3000;

/** Estado de la licencia para decidir el bloqueo. status null = todavía no se sabe (nunca se asume desbloqueado). */
function useGate() {
  const auth = useAuth();
  const refreshUser = useRef(auth.refreshUser);
  refreshUser.current = auth.refreshUser;
  const [status, setStatus] = useState(null);
  const [failed, setFailed] = useState(false);
  const wasLocked = useRef(false);
  const seq = useRef(0);
  const retry = useRef(null);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    clearTimeout(retry.current);
    try {
      const s = await api.get('/api/license/status');
      if (mine !== seq.current) return;
      if (s.locked) wasLocked.current = true;
      else if (wasLocked.current) {
        await refreshUser.current?.(); // permisos y módulos nuevos antes de montar el shell
        if (mine !== seq.current) return;
        wasLocked.current = false;
        // Se abre el Inicio, no la pestaña que hubiera quedado en la dirección.
        if (window.location.hash) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
      }
      setFailed(false);
      setStatus(s);
    } catch {
      if (mine !== seq.current) return;
      setFailed(true);
      retry.current = setTimeout(load, RETRY_MS);
    }
  }, []);

  useEffect(() => {
    setApiHandlers({ onLicenseRequired: load });
    load();
    const s = connectSocket();
    const onChanged = (ev) => {
      if (ev?.module === 'license') load();
    };
    s.on('connect', load);
    s.on('license:status', load);
    s.on('config:changed', onChanged);
    return () => {
      setApiHandlers({ onLicenseRequired: () => {} });
      s.off('connect', load);
      s.off('license:status', load);
      s.off('config:changed', onChanged);
      clearTimeout(retry.current);
      seq.current++;
    };
  }, [load]);

  return { status, failed, reload: load };
}

/** Pasos del Administrador: generar la solicitud y cargar la licencia. */
function Activation({ reload }) {
  const [lic, setLic] = useState(null);
  const [msg, flash] = useFlash();
  const load = useCallback(() => api.get('/api/license').then(setLic).catch((e) => flash('error', e.message)), [flash]);
  useEffect(() => {
    load();
  }, [load]);
  useConfigSync('license', load);
  return (
    <>
      <h1>Active OmniGuard</h1>
      <div className="muted">Para usar OmniGuard se necesita una licencia. Genere la solicitud, envíela y cargue aquí el archivo que reciba.</div>
      {lic?.validation && !lic.validation.valid && <div className="msg error">El archivo cargado no es válido: {lic.validation.reason}</div>}
      {msg && <div className={`msg ${msg.kind}`} role="status">{msg.text}</div>}
      <LicenseRequestPanel flash={flash} title="1. Generar la solicitud (.req)" />
      <LicenseUploadPanel flash={flash} hasFile={!!lic?.file} onLoaded={reload} title="2. Cargar la licencia (.lic)" />
    </>
  );
}

function LockedScreen({ reload }) {
  const { isAdmin, logout } = useAuth();
  const [password, setPassword] = useState(false);
  useEffect(() => {
    document.title = 'OmniGuard · Activación';
  }, []);
  return (
    <div className="app gate-app">
      <header className="topbar">
        <span className="brand"><Logo size={24} /></span>
        <span className="spacer" />
        {isAdmin && <button className="btn flat" onClick={() => setPassword(true)}>Cambiar contraseña</button>}
        <PaletteToggle />
        <ThemeToggle />
        <button className="btn" onClick={logout}>Cerrar sesión</button>
      </header>
      <main className="content">
        {isAdmin && password ? (
          // Al aplicar o cancelar, la página vuelve a la activación.
          <NavCtx.Provider value={() => setPassword(false)}>
            <ChangePassword />
          </NavCtx.Provider>
        ) : (
          <div className="license-gate">
            {isAdmin ? <Activation reload={reload} /> : <div className="msg warn" role="status">OmniGuard no tiene una licencia activa. Avise al administrador.</div>}
          </div>
        )}
      </main>
    </div>
  );
}

export default function LicenseGate({ children }) {
  const { status, failed, reload } = useGate();
  if (!status) {
    return <div className="center-screen muted">{failed ? 'Sin respuesta del servidor. Se vuelve a intentar…' : 'Cargando…'}</div>;
  }
  return status.locked ? <LockedScreen reload={reload} /> : children;
}
