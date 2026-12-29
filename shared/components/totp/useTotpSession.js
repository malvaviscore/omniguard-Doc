import { useCallback, useState } from 'react';

/** Estado de sesión del segundo factor, común a la web y al escritorio: oferta tras ingresar y códigos restantes. */
export function useTotpSession() {
  const [offerTotp, setOffer] = useState(false);
  const [recoveryLeft, setRecoveryLeft] = useState(null);
  return {
    offerTotp,
    recoveryLeft,
    onLogin: useCallback((r) => {
      setOffer(true);
      setRecoveryLeft(r?.recoveryCodesLeft ?? null);
    }, []),
    postponeTotp: useCallback(() => setOffer(false), []),
    dismissRecovery: useCallback(() => setRecoveryLeft(null), []),
    resetTotpSession: useCallback(() => {
      setOffer(false);
      setRecoveryLeft(null);
    }, []),
  };
}
