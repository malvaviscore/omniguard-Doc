import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, conn, setApiHandlers, disconnectSocket } from './net.js';
import { authHelpers } from '@shared/authContract.js';
import { useTotpSession } from '@shared/components/totp/useTotpSession.js';

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

/**
 * phase: 'loading' | 'server' (falta configurar el servidor) | 'login' | 'ready'.
 * El token vive en memoria (conn.token) y en disco cifrado por safeStorage (proceso principal).
 */
export function AuthProvider({ children }) {
  const [phase, setPhase] = useState('loading');
  const [cfg, setCfg] = useState({ serverUrl: '', mediaUrl: '', hostname: 'Escritorio' });
  const [user, setUser] = useState(null);
  const [notice, setNotice] = useState('');
  const { offerTotp, recoveryLeft, onLogin, postponeTotp, dismissRecovery, resetTotpSession } = useTotpSession();

  const dropSession = useCallback(async (message = '') => {
    disconnectSocket();
    conn.token = null;
    resetTotpSession();
    setUser(null);
    setNotice(message);
    try {
      await window.omni.clearToken();
    } catch {
      /* ignorar */
    }
    setPhase((p) => (p === 'server' ? p : 'login'));
  }, [resetTotpSession]);

  // Sesión iniciada: guarda el token cifrado y entra.
  const enter = useCallback(
    async (r) => {
      conn.token = r.token;
      try {
        await window.omni.setToken(r.token);
      } catch {
        /* sin persistencia: la sesión dura mientras la app esté abierta */
      }
      setNotice('');
      onLogin(r);
      setUser(r.user);
      setPhase('ready');
      return r;
    },
    [onLogin]
  );

  const refresh = useCallback(async () => {
    const { user } = await api.get('/api/auth/me', { silent: true });
    setUser(user);
    return user;
  }, []);

  useEffect(() => {
    setApiHandlers({
      onUnauthorized: () => dropSession('La sesión expiró. Inicie sesión nuevamente.'),
      onPasswordChange: () => setUser((u) => (u ? { ...u, mustChangePassword: true } : u)),
      onTotpSetup: () => refresh().catch(() => {}),
    });
    (async () => {
      const c = await window.omni.getConfig();
      setCfg(c);
      if (!c.serverUrl) return setPhase('server');
      conn.serverUrl = c.serverUrl;
      conn.mediaUrl = c.mediaUrl;
      const token = await window.omni.getToken();
      if (!token) return setPhase('login');
      conn.token = token;
      try {
        await refresh();
        setPhase('ready');
      } catch (e) {
        if (e.status === 401) await dropSession();
        else {
          // Sin red con el servidor: pedir login (el token se conserva para el próximo intento).
          conn.token = null;
          setNotice('No se pudo contactar al servidor.');
          setPhase('login');
        }
      }
    })();
  }, [dropSession, refresh]);

  const value = useMemo(
    () => ({
      phase,
      cfg,
      user,
      notice,
      refresh,
      refreshUser: () => refresh().catch(() => {}),
      offerTotp,
      recoveryLeft,
      postponeTotp,
      dismissRecovery,
      setPhase,
      // can, canOperate, hasPrivilege, canManageOperatorPasswords: contrato común (shared/authContract.js)
      ...authHelpers(user),
      // Devuelve { totpRequired, challenge } si falta el segundo paso.
      login: async (username, password) => {
        const r = await api.post('/api/auth/desktop/login', { username, password, deviceName: cfg.hostname, totp: true });
        return r.totpRequired ? r : enter(r);
      },
      loginTotp: async (challenge, code) => enter(await api.post('/api/auth/login/totp', { challenge, code })),
      logout: async () => {
        try {
          if (conn.token) await api.post('/api/auth/desktop/logout', {}, { silent: true });
        } catch {
          /* ignorar */
        }
        await dropSession();
      },
      expire: (m) => dropSession(m),
    }),
    [phase, cfg, user, notice, refresh, dropSession, enter, offerTotp, recoveryLeft, postponeTotp, dismissRecovery]
  );
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
