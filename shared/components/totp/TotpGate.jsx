import { useAuth } from '@app/auth.jsx';
import ThemeToggle from '../../ThemeToggle.jsx';
import PaletteToggle from '../../PaletteToggle.jsx';
import { Wordmark } from '../../Brand.jsx';
import { fmtDate } from '@app/api.js';
import TotpSetup from './TotpSetup.jsx';

/** Pantalla de alta tras ingresar: obligatoria si venció el plazo; si no, con «Más tarde». */
export default function TotpGate() {
  const { user, refreshUser, logout, postponeTotp } = useAuth();
  const must = !!user.totp?.mustSetup;

  async function done() {
    postponeTotp();
    await refreshUser();
  }

  return (
    <div className="center-screen totp-gate">
      <PaletteToggle className="palette-toggle-fixed" />
      <ThemeToggle className="theme-toggle-fixed" />
      <div className="login-card">
        <div className="login-brand">
          <Wordmark size={34} />
        </div>
        <h3>Active el segundo factor</h3>
        <div className="msg warn">
          {must
            ? 'Su rol exige segundo factor y el plazo venció: actívelo para continuar.'
            : `Su rol exige segundo factor.${user.totp?.deadline ? ` Tiene hasta el ${fmtDate(user.totp.deadline)} para activarlo.` : ''}`}
        </div>
        <TotpSetup
          onDone={done}
          extra={
            <>
              {!must && <button type="button" className="btn" onClick={postponeTotp}>Más tarde</button>}
              <button type="button" className="btn flat" onClick={logout}>Cerrar sesión</button>
            </>
          }
        />
      </div>
    </div>
  );
}
