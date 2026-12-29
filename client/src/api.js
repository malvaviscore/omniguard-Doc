import { createApi, ApiError, RANK, fmtDate, MODULES, ROLE } from '@shared/apiClient.js';

// Web: mismo origen y cookie de sesión (sin baseUrl ni token).
const { api, connectSocket, disconnectSocket, setApiHandlers } = createApi();

export { api, connectSocket, disconnectSocket, setApiHandlers, ApiError, RANK, fmtDate, MODULES, ROLE };
