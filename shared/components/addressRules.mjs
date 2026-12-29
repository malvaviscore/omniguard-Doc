// Cambió la dirección de un equipo con contraseña guardada: hay que escribirla de nuevo (el servidor lo exige igual).
export const PASSWORD_MOVED_TEXT = 'Cambió la dirección: escriba de nuevo la contraseña.';

// Con expresión regular: no todos los navegadores separan el host de una URL rtsp:.
const RTSP = /^(rtsps?):\/\/(?:([^/?#]*)@)?(\[[^\]]*\]|[^:/?#]*)(?::(\d*))?/i;

function rtsp(url) {
  const m = RTSP.exec(String(url ?? '').trim());
  if (!m) return null;
  const [user, ...pass] = (m[2] ?? '').split(':');
  return { dest: `${m[3].toLowerCase()}:${Number(m[4]) || (m[1].toLowerCase() === 'rtsps' ? 322 : 554)}`, user, pass: pass.join(':') };
}

/** ¿Falta la contraseña para guardar la cámara editada? `saved` = como la informa el servidor; `draft` = el formulario. */
export function cameraNeedsPassword(saved, draft) {
  if (!saved?.hasPassword || !draft) return false;
  if (saved.protocol === 'rtsp') {
    const next = [draft.mainUrl, draft.subUrl].map(rtsp).filter(Boolean);
    const embedded = next.find((u) => u.user);
    if (embedded ? embedded.pass : draft.password) return false;
    const had = new Set([saved.mainUrl, saved.subUrl].map((u) => rtsp(u)?.dest));
    return next.some((u) => !had.has(u.dest));
  }
  if (draft.password) return false;
  const host = (h) => String(h ?? '').trim().toLowerCase();
  return host(draft.host) !== host(saved.host) || (Number(draft.port) || 80) !== (saved.onvifPort || saved.port);
}

const origin = (url) => {
  try {
    const u = new URL(String(url ?? '').trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
};

/** ¿Falta la contraseña de ARI? `savedUrl` = la dirección en uso; una URL a medio escribir la rechaza el servidor. */
export function ariNeedsPassword(savedUrl, form) {
  if (!form.hasAriPassword || form.ariPassword) return false;
  const next = origin(form.ariUrl);
  return next !== null && next !== origin(savedUrl);
}
