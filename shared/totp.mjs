// Segundo factor: decisiones y textos de la interfaz. Lógica pura, probada desde server/test/ui-totp.test.js.

/**
 * ¿Mostrar la pantalla de alta? Siempre si el plazo venció (mustSetup). Con plazo vigente, solo justo después de
 * ingresar (`offer`), nunca a quien ya está trabajando ni de nuevo tras «Más tarde».
 */
export function needsTotpScreen(user, offer) {
  const t = user?.totp;
  if (!t || t.enabled) return false;
  return !!t.mustSetup || (!!offer && !!t.required);
}

/** Error del segundo paso del ingreso -> { text, restart } (restart: hay que volver a pedir la contraseña). */
export function totpStepError(err) {
  if (err?.code === 'CHALLENGE_EXPIRED') return { text: 'La verificación venció. Ingrese de nuevo su contraseña.', restart: true };
  if (err?.code === 'INVALID_CODE') return { text: 'El código no es correcto.', restart: false };
  if (err?.code === 'TOO_MANY_ATTEMPTS' || err?.status === 429) {
    const s = err.data?.retryAfterSec;
    return { text: s ? `Demasiados intentos. Espere ${s} segundos.` : 'Demasiados intentos. Pruebe de nuevo más tarde.', restart: false };
  }
  return { text: err?.status ? err.message : 'No se pudo contactar al servidor.', restart: false };
}

/** Contenido del archivo de códigos de recuperación que descarga el usuario. */
export const recoveryFileText = (codes, username) =>
  [`OmniGuard - códigos de recuperación de ${username}`, 'Cada código sirve una sola vez. Guárdalos en un lugar seguro.', '', ...codes, ''].join('\r\n');

/** Solo se muestra como imagen un QR recibido como SVG en data: (nunca HTML). */
export const safeQr = (qr) => (typeof qr === 'string' && qr.startsWith('data:image/svg+xml') ? qr : '');
