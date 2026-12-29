import { createContext, useContext } from 'react';

/**
 * Contexto del softphone. Lo provee PhoneProvider (shared/phone) en la web y en el escritorio. Las pantallas
 * compartidas toleran que no haya proveedor (phone?.makeCalls, phone?.canCall...).
 */
export const PhoneCtx = createContext(null);
export const usePhone = () => useContext(PhoneCtx);
