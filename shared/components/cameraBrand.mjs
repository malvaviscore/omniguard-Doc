// Lógica pura de la marca de cámara, el transporte de video y las posiciones PTZ (sin React, con pruebas).

export const BRAND_DEFAULTS = {
  yoosee: { username: 'admin', onvifPortAdv: '5000', rtspPortAdv: '554' },
};

export const YOOSEE_GUIDE = [
  'En la app Yoosee, abra la configuración de la cámara y busque "Conexión NVR", "Contraseña del dispositivo" o similar (el nombre cambia según la versión).',
  'Active ONVIF/RTSP si aparece y cree una contraseña de letras y números.',
  'Escriba esa contraseña aquí. No es la de su cuenta Yoosee.',
  'Reserve la IP de la cámara en el router.',
];

export const TRANSPORT_OPTIONS = [
  { id: 'auto', label: 'Automático' },
  { id: 'tcp', label: 'TCP' },
  { id: 'udp', label: 'UDP' },
];

const isEmpty = (v) => v == null || String(v).trim() === '';

/** Vacía solo lo que completó una marca y sigue igual; lo escrito por el usuario no se toca. */
function undoFilled(draft) {
  const out = { ...draft };
  for (const [k, v] of Object.entries(draft.brandFilled ?? {})) if (out[k] === v) out[k] = '';
  out.brandFilled = {};
  return out;
}

/** Cambia la marca del borrador ('' = automática) y completa únicamente los campos vacíos. */
export function applyBrand(draft, brand) {
  const out = undoFilled(draft);
  out.brand = BRAND_DEFAULTS[brand] ? brand : '';
  for (const [k, v] of Object.entries(BRAND_DEFAULTS[out.brand] ?? {})) {
    if (!isEmpty(out[k])) continue;
    out[k] = v;
    out.brandFilled[k] = v;
  }
  return out;
}

/** Un campo editado por el usuario deja de considerarse completado por la marca. */
export function userEdit(draft, key, value) {
  const { [key]: _drop, ...brandFilled } = draft.brandFilled ?? {};
  return { ...draft, [key]: value, brandFilled };
}

/** Con Yoosee, una clave rechazada es definitiva: probar rutas RTSP no aporta nada. */
export const stopAfterOnvif = (error, brand) => brand === 'yoosee' && error?.code === 'DETECT_AUTH';

/** Si ONVIF rechazó las credenciales y RTSP tampoco sirvió, el mensaje útil es el de la contraseña. */
export const detectErrorText = (first, second) => (first?.code === 'DETECT_AUTH' ? first.message : second.message);

/** Valor de rtspTransport a enviar al guardar: solo si el usuario lo eligió. */
export const transportToSend = (draft) => (draft.transportChosen && TRANSPORT_OPTIONS.some((o) => o.id === draft.rtspTransport) ? draft.rtspTransport : undefined);

export const transportLabel = (v) => TRANSPORT_OPTIONS.find((o) => o.id === v)?.label ?? 'TCP';

/** null o ausente = la cámara admite posiciones guardadas. */
export const ptzPresetsVisible = (camera) => camera?.ptzPresets !== false;
