import { useAuth } from './auth.jsx';
import AppShell from '@shared/shell/AppShell.jsx';
import ServerSetup from './pages/ServerSetup.jsx';
import Login from './pages/Login.jsx';
import ChangePassword from './pages/ChangePassword.jsx';
import TotpGate from '@shared/components/totp/TotpGate.jsx';
import { needsTotpScreen } from '@shared/totp.mjs';
import { phoneShellProps } from '@shared/phone/shellPhone.jsx';

// El escritorio monta el mismo shell que la web (shared/shell), con el mismo softphone.

export default function App() {
  const { phase, user, offerTotp } = useAuth();
  if (phase === 'loading') return <div className="center-screen muted">Cargando…</div>;
  if (phase === 'server') return <ServerSetup />;
  if (!user) return <Login />;
  if (user.mustChangePassword) return <ChangePassword />;
  if (needsTotpScreen(user, offerTotp)) return <TotpGate />;
  return <AppShell {...phoneShellProps} />;
}