import { useEffect, useState } from 'react';
import { IconPhone } from '../icons.jsx';
import { usePhone } from './PhoneProvider.jsx';
import { useAuth } from '@app/auth.jsx';
import { PHONE_LABEL as LABEL, installText } from './phoneState.mjs';

const DOT = { registered: 'st-online', connecting: 'st-fault', failed: 'st-alarm', noaudio: 'st-fault', insecure: 'st-fault', othertab: 'st-unknown', off: 'st-unknown' };

/** Estado del teléfono del operador en la barra superior. Al hacer clic abre la página de llamadas. */
export default function PhoneIndicator({ onOpen }) {
  const phone = usePhone();
  const { moduleEnabled } = useAuth();
  const [, tick] = useState(0);
  const installing = !!phone?.install && phone.install.step !== 'failed';
  useEffect(() => {
    if (!installing) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 20_000); // minutos transcurridos
    return () => clearInterval(t);
  }, [installing]);
  if (!phone || !moduleEnabled('telephony')) return null;
  const { state, message, link } = phone.reg;
  const progress = state === 'registered' ? null : installText(phone.install);
  if (progress)
    return (
      <button type="button" className="btn flat phone-ind" data-state="installing" onClick={onOpen} disabled={!onOpen}
        title={installing ? 'La telefonía se configura sola al terminar.' : 'Revise el registro de la instalación en el servidor.'}>
        <IconPhone width={16} height={16} /> <span className={`dot ${installing ? 'st-fault' : 'st-alarm'}`} />
        <span className="phone-ind-text">{progress}</span>
      </button>
    );
  return (
    <>
      <button
        type="button"
        className="btn flat phone-ind"
        data-state={state}
        onClick={onOpen}
        disabled={!onOpen}
        title={message ? `${LABEL[state]}: ${message}` : LABEL[state]}
      >
        <IconPhone width={16} height={16} /> <span className={`dot ${DOT[state]}`} />
        <span className="phone-ind-text">{state === 'insecure' && link ? '' : LABEL[state]}</span>
      </button>
      {state === 'insecure' && link && <a className="phone-secure-link" href={link} title={`${message}: ${link}`}>Activar llamadas</a>}
    </>
  );
}
