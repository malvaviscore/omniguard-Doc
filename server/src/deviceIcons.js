// Identificadores de íconos de dispositivos (deben coincidir con shared/deviceIcons.jsx).
export const CAMERA_ICON_TYPES = ['camara-bala', 'camara-domo', 'camara-ptz', 'camara-360'];
export const DEVICE_ICON_IDS = [
  ...CAMERA_ICON_TYPES,
  'nvr', 'servidor', 'almacenamiento', 'controlador-acceso', 'lector-tarjetas', 'puerta', 'cerradura', 'boton-salida',
  'sensor-puerta', 'expansor-es', 'intercomunicador', 'telefono-ip', 'sirena', 'luz', 'boton-panico', 'sensor-movimiento',
  'tamper', 'generico', 'mapa-enlazado',
];

/**
 * Normaliza el campo de ícono del cuerpo. Devuelve { value } (id o null = automático), { skip: true } si no viene, o { error }.
 */
function parseIcon(raw, allowed, label) {
  if (raw === undefined) return { skip: true };
  if (raw === null || raw === '') return { value: null };
  const v = String(raw).trim();
  if (!allowed.includes(v)) return { error: `${label} inválido.` };
  return { value: v };
}
export const parseCameraIconType = (raw) => parseIcon(raw, CAMERA_ICON_TYPES, 'Tipo de cámara');
export const parseDeviceIcon = (raw) => parseIcon(raw, DEVICE_ICON_IDS, 'Ícono');
