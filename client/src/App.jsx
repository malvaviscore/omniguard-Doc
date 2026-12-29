import { useEffect } from 'react';
import { useAuth } from '@app/auth.jsx';
import Logo from '@shared/Brand.jsx';
import ThemeToggle from '@shared/ThemeToggle.jsx';
import PaletteToggle from '@shared/PaletteToggle.jsx';
import { NavCtx } from '@shared/nav.jsx';
import AppShell from '@shared/shell/AppShell.jsx';
import ChangePassword from '@shared/pages/ChangePassword.jsx';
import TotpGate from '@shared/components/totp/TotpGate.jsx';
import { needsTotpScreen } from '@shared/totp.mjs';
import { phoneShellProps } from '@shared/phone/shellPhone.jsx';
import { viewToHash } from '@shared/shell/views.jsx';
import Login from './pages/Login.jsx';

// Rutas de la web anterior (/devices, /video...) -> pestaña equivalente del shell (#/devices, #/cfg-video...).
const LEGACY = {
  '/devices': 'devices',
  '/users': 'users',
  '/audit': 'audit',
  '/video': 'cfg-video',
  '/access': 'access',
  '/alarms': 'cfg-alarms',
  '/incidents': 'cfg-incidents',
  '/automations': 'automations',
  '/maps': 'cfg-maps',
  '/credentials': 'credentials',
  '/card-reader': 'card-reader',
  '/reports': 'reports',
  '/telephony': 'telephony',
  '/license': 'license',
  '/modules': 'modules',
  '/change-password': 'change-password',
};

/** Deja la URL en '/' (con el hash de la pestaña): convierte las rutas antiguas y descarta las desconocidas (/login...). */
export function normalizeLegacyUrl() {
  const { pathname, hash, search } = window.location;
  if (pathname === '/' || pathname === '') return;
  const view = LEGACY[pathname.replace(/\/+$/, '')];
  window.history.replaceState(null, '', `/${search}${view && !hash ? viewToHash(view) : hash}`);
}

const noNav = () => {};

/** Cambio de contraseña obligatorio (primer ingreso o restablecimiento): sin pestañas hasta completarlo. */
function ForcedPasswordChange() {
  const { logout } = useAuth();
  return (
    <div className="app">
      <header className="topbar">
        <span className="brand"><Logo size={24} /></span>
        <span className="task-name">Cambiar contraseña</span>
        <span className="spacer" />
        <PaletteToggle />
        <ThemeToggle />
        <button className="btn" onClick={logout}>Cerrar sesión</button>
      </header>
      <main className="content">
        <NavCtx.Provider value={noNav}>
          <ChangePassword />
        </NavCtx.Provider>
      </main>
    </div>
  );
}

export default function App() {
  const { user, loading, offerTotp } = useAuth();
  useEffect(() => {
    if (!user) document.title = 'OmniGuard · Iniciar sesión';
  }, [user]);
  if (loading) return <div className="center-screen muted">Cargando…</div>;
  if (!user) return <Login />;
  if (user.mustChangePassword) return <ForcedPasswordChange />;
  if (needsTotpScreen(user, offerTotp)) return <TotpGate />;
  return <AppShell syncHash {...phoneShellProps} />;
}