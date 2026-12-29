import { useCallback, useEffect, useState } from 'react';
import { api, connectSocket, ROLE } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';

const HOUR_MS = 60 * 60 * 1000;

/**
 * Estado reducido de la licencia (GET /api/license/status). Se consulta al montar, cada hora
 * y al recibir `license:status` o `config:changed` de licencia por Socket.IO.
 */
export function useLicenseStatus() {
  const [status, setStatus] = useState(null);
  const load = useCallback(() => api.get('/api/license/status', { silent: true }).then(setStatus).catch(() => {}), []);
  useEffect(() => {
    load();
    const timer = setInterval(load, HOUR_MS);
    const s = connectSocket();
    const onChanged = (ev) => {
      if (ev?.module === 'license') load();
    };
    s.on('license:status', load);
    s.on('config:changed', onChanged);
    return () => {
      clearInterval(timer);
      s.off('license:status', load);
      s.off('config:changed', onChanged);
    };
  }, [load]);
  return status;
}

const days = (n) => `${n} ${n === 1 ? 'día' : 'días'}`;

function bannerText(s) {
  if (s.readOnly) return s.state !== 'expired' && s.mismatch ? 'La licencia es de otro equipo: modo solo lectura.' : 'Licencia vencida: modo solo lectura.';
  if (s.mismatch) return `La licencia no corresponde a este equipo: quedan ${days(s.graceDaysLeft)} para cargar una nueva.`;
  if (s.state !== 'expiring') return null;
  return `La licencia vence en ${days(s.daysLeft)}.`;
}

/** Franja de aviso global: licencia por vencer, equipo distinto o solo lectura. `onOpen` abre la página Licencia. */
export default function LicenseBanner({ onOpen }) {
  const { user } = useAuth();
  const status = useLicenseStatus();
  if (!status) return null;
  const text = bannerText(status);
  if (!text) return null;
  const expired = !!status.readOnly;
  const isAdmin = !!user?.roles?.includes(ROLE.ADMIN);
  return (
    <div className={`license-banner ${expired ? 'expired' : 'expiring'}`} role="status">
      <span>{text}</span>
      {isAdmin && onOpen && (
        <a
          href="#"
          onClick={(e) => {
            e.preventDefault();
            onOpen();
          }}
        >
          Ir a Licencia
        </a>
      )}
    </div>
  );
}
