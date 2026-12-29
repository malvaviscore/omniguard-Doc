import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setApiHandlers, disconnectSocket } from './api.js';
import { authHelpers } from '@shared/authContract.js';
import { useTotpSession } from '@shared/components/totp/useTotpSession.js';

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const totp = useTotpSession();
  const { offerTotp, recoveryLeft, onLogin, postponeTotp, dismissRecovery, resetTotpSession } = totp;

  const refresh = useCallback(async () => {
    try {
      const { user } = await api.get('/api/auth/me', { silent: true });
      setUser(user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  // Actualiza el usuario sin cerrar la sesión si la consulta falla.
  const refreshUser = useCallback(async () => {
    try {
      const { user } = await api.get('/api/auth/me', { silent: true });
      setUser(user);
    } catch {
      /* se reintenta con la próxima petición */
    }
  }, []);

  useEffect(() => {
    setApiHandlers({
      onTotpSetup: refreshUser,
      onUnauthorized: () => {
        disconnectSocket();
        setUser(null);
      },
      onPasswordChange: () => setUser((u) => (u ? { ...u, mustChangePassword: true } : u)),
    });
    refresh();
  }, [refresh, refreshUser]);

  const value = useMemo(
    () => ({
      user,
      loading,
      refresh,
      refreshUser,
      offerTotp,
      recoveryLeft,
      postponeTotp,
      dismissRecovery,
      // can, canOperate, hasPrivilege, canManageOperatorPasswords: contrato común (shared/authContract.js)
      ...authHelpers(user),
      // Devuelve { totpRequired, challenge } si falta el segundo paso.
      login: async (username, password) => {
        const r = await api.post('/api/auth/login', { username, password, totp: true });
        if (r.totpRequired) return r;
        onLogin(r);
        setUser(r.user);
        return r;
      },
      loginTotp: async (challenge, code) => {
        const r = await api.post('/api/auth/login/totp', { challenge, code });
        onLogin(r);
        setUser(r.user);
        return r;
      },
      logout: async () => {
        try {
          await api.post('/api/auth/logout', {}, { silent: true });
        } catch (e) {
          // Origen rechazado: el servidor no cerró la sesión, así que se avisa y se conserva.
          if (e.code === 'BAD_ORIGIN') return window.alert(e.message);
        }
        disconnectSocket();
        resetTotpSession();
        setUser(null);
      },
    }),
    [user, loading, refresh, refreshUser, offerTotp, recoveryLeft, onLogin, postponeTotp, dismissRecovery, resetTotpSession]
  );
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
