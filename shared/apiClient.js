import { io } from 'socket.io-client';

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message || code || `HTTP ${status}`);
    this.status = status;
    this.code = code;
  }
}

// Los fallos de fetch («Failed to fetch») se muestran en español; una cancelación se deja como está.
const red = (pedido) =>
  pedido.catch((e) => {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK', 'Sin conexión con el servidor.');
  });

export const RANK = { none: 0, read: 1, write: 2 };
export const MODULES = [
  { key: 'monitor', label: 'Monitoreo (app de escritorio)' },
  { key: 'devices', label: 'Dispositivos' },
  { key: 'users', label: 'Usuarios' },
  { key: 'audit', label: 'Auditoría' },
  { key: 'video', label: 'Video' },
  { key: 'access', label: 'Control de Acceso' },
  { key: 'alarms', label: 'Alarmas' },
  { key: 'incidents', label: 'Protocolos' },
  { key: 'automations', label: 'Automatizaciones' },
  { key: 'maps', label: 'Mapas' },
  { key: 'credentials', label: 'Acreditaciones' },
  { key: 'card_reader', label: 'Leer tarjetas' },
  { key: 'reports', label: 'Informes' },
];
export const ROLE = { ADMIN: 'Administrador', SUPERVISOR: 'Supervisor', OPERATOR: 'Operador' };
export const fmtDate = (s) => (s ? new Date(s).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }) : '—');

/**
 * Cliente API configurable.
 *  - baseUrl: '' (mismo origen, web) o 'http://host:3000' (escritorio).
 *  - getToken: función que devuelve el token Bearer (o null). Sin token se usa la cookie de sesión.
 * Devuelve { api, connectSocket, disconnectSocket, setApiHandlers }.
 */
export function createApi({ baseUrl = '', getToken = () => null } = {}) {
  const handlers = { onUnauthorized: () => {}, onPasswordChange: () => {}, onTotpSetup: () => {}, onLicenseRequired: () => {} };
  // El servidor exige el alta del segundo factor o una licencia: se atiende aunque la petición sea silenciosa.
  const checkGate = (status, data) => {
    if (status !== 403) return;
    if (data?.error === 'TOTP_SETUP_REQUIRED') handlers.onTotpSetup();
    else if (data?.error === 'LICENSE_REQUIRED') handlers.onLicenseRequired();
  };
  const setApiHandlers = (h) => Object.assign(handlers, h);
  const base = () => (typeof baseUrl === 'function' ? baseUrl() : baseUrl).replace(/\/+$/, '');

  async function request(method, url, body, { silent = false, contentType = null, raw = false } = {}) {
    const token = getToken();
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = contentType ?? 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await red(fetch(base() + url, {
      method,
      credentials: token ? 'omit' : 'same-origin',
      headers: Object.keys(headers).length ? headers : undefined,
      body: body === undefined ? undefined : raw ? body : contentType ? String(body) : JSON.stringify(body),
    }));
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* sin cuerpo */
    }
    if (!res.ok) {
      const err = new ApiError(res.status, data?.error, data?.message);
      err.data = data; // cuerpo completo (p. ej. la incidencia que acompaña a un 409 STALE_STEP)
      checkGate(res.status, data);
      if (!silent) {
        // Un 401 al ingresar (contraseña o código del segundo paso) no es una sesión vencida.
        if (res.status === 401 && !/\/auth\/((desktop\/)?login|login\/totp)$/.test(url)) handlers.onUnauthorized();
        else if (res.status === 403 && data?.error === 'PASSWORD_CHANGE_REQUIRED') handlers.onPasswordChange();
      }
      throw err;
    }
    return data;
  }

  /** Descarga un recurso binario autenticado (p. ej. la imagen de un mapa) como data URL: 'img-src' del escritorio no admite blob:. */
  async function requestDataUrl(url) {
    const token = getToken();
    const res = await red(fetch(base() + url, {
      credentials: token ? 'omit' : 'same-origin',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    }));
    if (!res.ok) {
      if (res.status === 401) handlers.onUnauthorized();
      let data = null;
      try {
        data = await res.json();
      } catch {
        /* sin cuerpo */
      }
      checkGate(res.status, data);
      throw new ApiError(res.status, data?.error, data?.message);
    }
    const blob = await res.blob();
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error('No se pudo leer la imagen.'));
      r.readAsDataURL(blob);
    });
  }

  /** Descarga un archivo autenticado (informes CSV/PDF): devuelve { blob, filename } para guardarlo con un <a download>. */
  async function requestFile(url) {
    const token = getToken();
    const res = await red(fetch(base() + url, {
      credentials: token ? 'omit' : 'same-origin',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    }));
    if (!res.ok) {
      if (res.status === 401) handlers.onUnauthorized();
      let data = null;
      try {
        data = await res.json();
      } catch {
        /* sin cuerpo */
      }
      checkGate(res.status, data);
      throw new ApiError(res.status, data?.error, data?.message);
    }
    const cd = res.headers.get('Content-Disposition') ?? '';
    const filename = /filename="([^"]+)"/.exec(cd)?.[1] ?? 'informe';
    return { blob: await res.blob(), filename };
  }

  /** Cabeceras de autenticación de la app (Bearer en el escritorio; en la web vacío: se usa la cookie de sesión). */
  const authHeaders = () => {
    const token = getToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  };

  /**
   * fetch autenticado como el resto de la API (misma base y misma autenticación) para flujos que necesitan la Response
   * cruda (p. ej. WHEP: cuerpo SDP y cabecera Location). `url` relativa a la base de la API o absoluta.
   */
  const rawFetch = (url, init = {}) => {
    const token = getToken();
    return fetch(/^https?:\/\//i.test(url) ? url : base() + url, {
      ...init,
      credentials: token ? 'omit' : 'same-origin',
      headers: { ...(init.headers ?? {}), ...authHeaders() },
    }).then((res) => {
      if (res.status === 403) res.clone().json().then((d) => checkGate(403, d)).catch(() => {});
      return res;
    });
  };

  const api = {
    /** Base de la API ('' en la web, 'http://host:3000' en el escritorio). */
    baseUrl: () => base(),
    authHeaders,
    rawFetch,
    dataUrl: (u) => requestDataUrl(u),
    file: (u) => requestFile(u),
    get: (u, o) => request('GET', u, undefined, o),
    post: (u, b = {}, o) => request('POST', u, b, o),
    /** POST con cuerpo de texto plano (p. ej. importar un CSV con contentType 'text/csv'). */
    postText: (u, text, contentType = 'text/csv', o) => request('POST', u, text, { ...o, contentType }),
    /** POST con cuerpo binario (Blob/ArrayBuffer), p. ej. subir un WAV. */
    postBinary: (u, data, contentType = 'application/octet-stream', o) => request('POST', u, data, { ...o, contentType, raw: true }),
    put: (u, b, o) => request('PUT', u, b, o),
    del: (u, o) => request('DELETE', u, undefined, o),
  };

  let socket = null;
  function connectSocket() {
    if (socket) return socket;
    const b = base();
    const hasToken = !!getToken();
    socket = io(b || undefined, {
      withCredentials: !hasToken,
      ...(hasToken ? { auth: (cb) => cb({ token: getToken() }) } : {}),
    });
    watchSession(socket);
    return socket;
  }

  /**
   * socket.io no reconecta solo si el servidor cortó la conexión ('io server disconnect') ni si rechazó el ingreso
   * (connect_error UNAUTHORIZED). En esos casos se consulta la sesión: si ya no vale se vuelve al login; si sigue
   * vigente se reconecta, con espera creciente y un máximo de intentos (sin bucles).
   */
  function watchSession(s) {
    let attempts = 0;
    let timer = null;
    const recheck = () => {
      if (timer || attempts >= 5 || socket !== s) return;
      timer = setTimeout(async () => {
        timer = null;
        if (socket !== s) return;
        attempts++;
        try {
          const me = await request('GET', '/api/auth/me', undefined, { silent: true });
          if (socket !== s) return;
          if (me?.user?.mustChangePassword) handlers.onPasswordChange();
          else if (me?.user?.totp?.mustSetup) handlers.onTotpSetup();
          else s.connect();
        } catch (e) {
          if (socket !== s) return;
          if (e.status === 401) handlers.onUnauthorized();
          else recheck();
        }
      }, attempts === 0 ? 300 : Math.min(30000, 1000 * 2 ** attempts));
    };
    s.on('connect', () => {
      attempts = 0;
    });
    s.on('disconnect', (reason) => reason === 'io server disconnect' && recheck());
    s.on('connect_error', (e) => e?.message === 'UNAUTHORIZED' && recheck());
  }

  function disconnectSocket() {
    socket?.disconnect();
    socket = null;
  }

  return { api, connectSocket, disconnectSocket, setApiHandlers };
}
