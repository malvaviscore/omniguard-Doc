import { api } from '@app/api.js';

/**
 * Peticiones del propio segundo factor. Van en modo silencioso: un 401 por contraseña o código equivocado no debe cerrar
 * la sesión. Si la sesión realmente venció (UNAUTHENTICATED) se vuelve al ingreso.
 */
export async function totpRequest(auth, method, url, body) {
  try {
    return method === 'get' ? await api.get(url, { silent: true }) : await api.post(url, body, { silent: true });
  } catch (e) {
    if (e.status === 401 && e.code === 'UNAUTHENTICATED') {
      if (auth.expire) auth.expire('La sesión expiró. Inicie sesión nuevamente.');
      else await auth.refresh();
    }
    throw e;
  }
}
