import { createContext, useContext, useEffect, useState } from 'react';
import { api } from '@app/api.js';
import { FALLBACK_EVENT_TYPES, FALLBACK_VARIABLES } from './model.js';

const EMPTY = { devices: [], cameras: [], alarms: [], protocols: [], users: [], variables: FALLBACK_VARIABLES, eventTypes: FALLBACK_EVENT_TYPES };

/** Catálogos para los selectores del editor (dispositivos, cámaras, alarmas, protocolos, variables y tipos de evento). Contexto opcional: sin proveedor, vacío. */
export const LookupCtx = createContext(EMPTY);
export const useLookups = () => useContext(LookupCtx);

const arr = (v) => (Array.isArray(v) ? v : []);

/** Carga los catálogos una vez. Cada uno es opcional: si el usuario no tiene permiso, queda vacío. */
export function useLoadLookups(enabled = true) {
  const [data, setData] = useState(EMPTY);
  useEffect(() => {
    if (!enabled) return undefined;
    let off = false;
    const get = (u) => api.get(u, { silent: true }).then(arr).catch(() => []);
    const vars = api.get('/api/protocols/variables', { silent: true }).catch(() => null);
    Promise.all([get('/api/devices'), get('/api/video/cameras'), get('/api/alarms'), get('/api/protocols'), vars, get('/api/alarm-events/assignees')]).then(([devices, cameras, alarms, protocols, v, users]) => {
      if (off) return;
      setData({
        devices, cameras, alarms, protocols, users,
        variables: Array.isArray(v?.variables) && v.variables.length ? v.variables : FALLBACK_VARIABLES,
        eventTypes: v?.eventTypes && typeof v.eventTypes === 'object' ? { ...FALLBACK_EVENT_TYPES, ...v.eventTypes } : FALLBACK_EVENT_TYPES,
      });
    });
    return () => {
      off = true;
    };
  }, [enabled]);
  return data;
}

/** Presets PTZ de una cámara (se piden al elegirla). */
export function usePresets(cameraId) {
  const [state, setState] = useState({ loading: false, presets: [], error: '' });
  useEffect(() => {
    if (!cameraId) {
      setState({ loading: false, presets: [], error: '' });
      return undefined;
    }
    let off = false;
    setState({ loading: true, presets: [], error: '' });
    api
      .get(`/api/video/cameras/${cameraId}/ptz/presets`, { silent: true })
      .then((r) => !off && setState({ loading: false, presets: arr(r?.presets), error: '' }))
      .catch((e) => !off && setState({ loading: false, presets: [], error: e.message || 'No se pudieron leer los presets.' }));
    return () => {
      off = true;
    };
  }, [cameraId]);
  return state;
}
