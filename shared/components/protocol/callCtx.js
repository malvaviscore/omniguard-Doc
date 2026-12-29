import { createContext, useContext } from 'react';

/**
 * Puente entre el paso «Llamar» de un procedimiento y el softphone.
 * Valor (con proveedor de teléfono): { available: bool, dial(target, timeoutSec) -> Promise<'answered'|'no_answer'>, busy: bool }.
 * Sin teléfono registrado el paso muestra solo las respuestas a mano.
 */
export const StepCallCtx = createContext(null);
export const useStepCall = () => useContext(StepCallCtx);
