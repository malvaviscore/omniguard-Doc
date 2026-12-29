import { useEffect, useState } from 'react';
import { connectSocket } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';

const LABEL = {
  online: 'Conectado',
  connecting: 'Conectando…',
  offline: 'Sin conexión',
};
const DOT = { online: 'st-online', connecting: 'st-fault', offline: 'st-alarm' };

/** Estado de la conexión en vivo (Socket.IO) con el servidor. */
export default function ConnectionIndicator() {
  const { expire } = useAuth();
  const [state, setState] = useState('connecting');

  useEffect(() => {
    const s = connectSocket();
    setState(s.connected ? 'online' : 'connecting');
    const onConnect = () => setState('online');
    const onDisconnect = () => setState('offline');
    const onError = (err) => {
      // `expire` es opcional (escritorio); en la web, apiClient vuelve al inicio de sesión.
      if (err?.message === 'UNAUTHORIZED' && expire) expire('La sesión expiró. Inicie sesión nuevamente.');
      else setState('offline');
    };
    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);
    s.on('connect_error', onError);
    return () => {
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
      s.off('connect_error', onError);
    };
  }, [expire]);

  return (
    <span className="conn-ind" title={`Servidor: ${LABEL[state]}`} data-state={state}>
      <span className={`dot ${DOT[state]}`} /> {LABEL[state]}
    </span>
  );
}
