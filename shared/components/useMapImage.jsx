import { useEffect, useState } from 'react';
import { api } from '@app/api.js';

// Caché en memoria de imágenes de planos ya descargadas (data URL), por mapa + versión de la imagen.
const cache = new Map();
const MAX_CACHED = 3;

/** Carga la imagen autenticada del mapa (map = { id, imageKey }). Devuelve { src, error }. */
export function useMapImage(map) {
  const key = map ? `${map.id}:${map.imageKey}` : null;
  const id = map?.id;
  const [state, setState] = useState({ key: null, src: null, error: '' });
  useEffect(() => {
    if (!key) {
      setState({ key: null, src: null, error: '' });
      return undefined;
    }
    if (cache.has(key)) {
      setState({ key, src: cache.get(key), error: '' });
      return undefined;
    }
    let cancelled = false;
    api
      .dataUrl(`/api/maps/${id}/image`)
      .then((src) => {
        cache.set(key, src);
        while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value);
        if (!cancelled) setState({ key, src, error: '' });
      })
      .catch((e) => {
        if (!cancelled) setState({ key, src: null, error: e.message || 'No se pudo cargar el plano.' });
      });
    return () => {
      cancelled = true;
    };
  }, [key, id]);
  return state.key === key ? state : { src: null, error: '' };
}
