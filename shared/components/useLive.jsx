import { useEffect, useRef } from 'react';
import { connectSocket } from '@app/api.js';

/** Suscribe un handler a eventos Socket.IO (y a la reconexión) mientras el componente esté montado. */
export function useLive(events, handler) {
  const ref = useRef(handler);
  ref.current = handler;
  const key = events.join('|');
  useEffect(() => {
    const s = connectSocket();
    const fn = (...a) => ref.current(...a);
    const list = [...events, 'connect'];
    list.forEach((e) => s.on(e, fn));
    return () => list.forEach((e) => s.off(e, fn));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

export const PRIORITY_LABEL = { 1: 'Muy baja', 2: 'Baja', 3: 'Media', 4: 'Alta', 5: 'Crítica' };
