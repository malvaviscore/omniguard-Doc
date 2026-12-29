import { createApi } from '@shared/apiClient.js';

// Estado de conexión compartido por toda la app (servidor configurado + token Bearer en memoria).
export const conn = { serverUrl: '', mediaUrl: '', token: null };

export const { api, connectSocket, disconnectSocket, setApiHandlers } = createApi({
  baseUrl: () => conn.serverUrl,
  getToken: () => conn.token,
});

export { ApiError, RANK, fmtDate } from '@shared/apiClient.js';
