import { useCallback, useEffect, useState } from 'react';
import { api, connectSocket } from '@app/api.js';

export function useDevices() {
  const [devices, setDevices] = useState([]);
  const [error, setError] = useState('');

  const reload = useCallback(
    () => api.get('/api/devices').then(setDevices).catch((e) => setError(e.message)),
    []
  );

  useEffect(() => {
    reload();
    const s = connectSocket();
    const onUpdate = (d) =>
      setDevices((list) => {
        const i = list.findIndex((x) => x.id === d.id);
        if (i === -1) return [...list, d].sort((a, b) => a.name.localeCompare(b.name));
        const copy = list.slice();
        copy[i] = d;
        return copy;
      });
    const onRemoved = (d) => setDevices((list) => list.filter((x) => x.id !== d.id));
    s.on('device:update', onUpdate);
    s.on('device:removed', onRemoved);
    s.on('connect', reload);
    return () => {
      s.off('device:update', onUpdate);
      s.off('device:removed', onRemoved);
      s.off('connect', reload);
    };
  }, [reload]);

  return { devices, reload, error };
}

export const STATUS_LABEL = {
  online: 'En línea',
  offline: 'Sin conexión',
  alarm: 'Alarma',
  fault: 'Falla',
  unknown: 'Desconocido',
};

export function StatusDot({ status }) {
  return <span className={`dot st-${status}`} title={STATUS_LABEL[status] ?? status} />;
}
