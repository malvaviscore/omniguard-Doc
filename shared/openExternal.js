/**
 * Abre una dirección http/https en el navegador del sistema. En el escritorio usa el puente seguro de Electron (window.omni.openExternal,
 * que valida el protocolo en el proceso principal); en la web abre una pestaña nueva sin acceso al opener.
 */
export function openExternal(url) {
  let u;
  try {
    u = new URL(String(url));
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  if (typeof window !== 'undefined' && window.omni?.openExternal) {
    window.omni.openExternal(u.toString());
    return true;
  }
  window.open(u.toString(), '_blank', 'noopener,noreferrer');
  return true;
}
