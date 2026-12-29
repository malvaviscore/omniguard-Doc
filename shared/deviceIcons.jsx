// Íconos de dispositivos y cámaras (trazo 24x24, currentColor) compartidos por la consola web y la app de escritorio.
// Fuente: brand/iconos/dispositivos/*.svg. Un nombre desconocido cae a "generico" (nunca rompe).

/** Contenido interior (SVG) de cada ícono. */
const PATHS = {
  'camara-bala': '<rect x="3" y="7" width="13" height="6" rx="1.5"/><path d="M2 7h15.5"/><path d="M16 9l4.5-1.5v5L16 11"/><path d="M8.5 13v3.5H4.5"/><path d="M4.5 14.5v5"/><path d="M5.5 10h.01"/>',
  'camara-domo': '<path d="M3 7h18"/><path d="M5 7v2a7 7 0 0 0 14 0V7"/><circle cx="12" cy="10.5" r="2.2"/><path d="M12 10.5h.01"/>',
  'camara-ptz': '<path d="M9 2.5h6M12 2.5V5"/><rect x="8" y="5" width="8" height="3" rx="1"/><path d="M6.5 8h11v2.5a5.5 5.5 0 0 1-11 0z"/><circle cx="12" cy="11.5" r="1.8"/><path d="M3 12a9 9 0 0 0 3.2 6.5"/><path d="M4.6 18.8h1.8V17"/><path d="M21 12a9 9 0 0 1-3.2 6.5"/><path d="M19.4 18.8h-1.8V17"/>',
  'camara-360': '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1.3"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2"/>',
  'nvr': '<rect x="2.5" y="7" width="19" height="9.5" rx="1.5"/><path d="M5.5 10.5h6M5.5 13h6"/><path d="M15.5 11.75h.01M18.5 11.75h.01"/><path d="M5 16.5v1.5M19 16.5v1.5"/>',
  'servidor': '<rect x="4" y="3.5" width="16" height="7" rx="1.5"/><rect x="4" y="13.5" width="16" height="7" rx="1.5"/><path d="M7.5 7h.01M7.5 17h.01"/><path d="M11 7h5.5M11 17h5.5"/>',
  'almacenamiento': '<ellipse cx="12" cy="6" rx="7" ry="2.5"/><path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6"/><path d="M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5"/>',
  'controlador-acceso': '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2.5V5M12 2.5V5M15 2.5V5M9 19v2.5M12 19v2.5M15 19v2.5M2.5 9H5M2.5 15H5M19 9h2.5M19 15h2.5"/>',
  'lector-tarjetas': '<rect x="4" y="3" width="10" height="18" rx="2"/><path d="M7.5 17.5h3"/><rect x="6.5" y="6" width="5" height="7" rx="1"/><path d="M17 9a4 4 0 0 1 0 6"/><path d="M19.5 7a7 7 0 0 1 0 10"/>',
  'puerta': '<path d="M5 21V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17"/><path d="M3 21h18"/><path d="M15 12h1.5"/>',
  'cerradura': '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/><path d="M12 14.5v2"/>',
  'boton-salida': '<rect x="4" y="4" width="16" height="16" rx="2.5"/><circle cx="12" cy="12" r="4.5"/><path d="M10 12h4M12.5 10.5 14 12l-1.5 1.5"/>',
  'sensor-puerta': '<rect x="3" y="8" width="7" height="8" rx="1.5"/><rect x="14" y="8" width="7" height="8" rx="1.5"/><path d="M11 12h2" stroke-dasharray="0.5 1.5"/><path d="M6.5 11v2M17.5 11v2"/>',
  'expansor-es': '<rect x="7" y="4" width="10" height="16" rx="2"/><path d="M10 8h4M10 12h4M10 16h4"/><path d="M2 8h3.5M4 6.5 5.5 8 4 9.5"/><path d="M17 16h3.5M19 14.5l1.5 1.5-1.5 1.5"/>',
  'intercomunicador': '<rect x="6" y="2.5" width="12" height="19" rx="2"/><circle cx="12" cy="6.5" r="1.5"/><path d="M9.5 10.5h5M9.5 12.5h5M9.5 14.5h5"/><circle cx="12" cy="18" r="1.3"/>',
  'telefono-ip': '<path d="M3 9.5C4.5 6.5 8 5 12 5s7.5 1.5 9 4.5L18.5 11 16 9.5V8c-2.5-.7-5.5-.7-8 0v1.5L5.5 11z"/><rect x="5" y="12.5" width="14" height="8" rx="2"/><path d="M9 15.5h.01M12 15.5h.01M15 15.5h.01M9 18h.01M12 18h.01M15 18h.01"/>',
  'sirena': '<path d="M7 18v-5a5 5 0 0 1 10 0v5"/><path d="M5 18h14v2.5H5z"/><path d="M12 13v2"/><path d="M12 2.5v2M4.6 5.6 6 7M19.4 5.6 18 7M2.5 12h2M19.5 12h2"/>',
  'luz': '<path d="M9.5 18h5M10.5 21h3"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.1V16h5v-.1c0-.8.4-1.6 1.1-2.1A6 6 0 0 0 12 3z"/>',
  'boton-panico': '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5.5"/><path d="M12 9.5v3"/><path d="M12 14.6h.01"/>',
  'sensor-movimiento': '<path d="M8 3.5h8V8a4 4 0 0 1-8 0z"/><path d="M7 15a7 7 0 0 0 10 0"/><path d="M4.5 18a11 11 0 0 0 15 0"/>',
  'tamper': '<path d="M4 11h16v8a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z"/><path d="M4 11 6 4.5l10.5 3"/><path d="M12 13.5v2.5"/><path d="M12 18.3h.01"/>',
  'generico': '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="8" cy="12" r="2"/><path d="M13 10.5h5M13 13.5h3"/>',
  'mapa-enlazado': '<path d="M9 4 3 6.5V20l6-2.5 6 2.5 6-2.5V4l-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/>',
};

/** Lista {id, label} de todos los íconos (para selectores). */
export const DEVICE_ICONS = [
  { id: 'camara-bala', label: 'Cámara bala' },
  { id: 'camara-domo', label: 'Cámara domo' },
  { id: 'camara-ptz', label: 'Cámara PTZ' },
  { id: 'camara-360', label: 'Cámara 360°' },
  { id: 'nvr', label: 'NVR / grabador' },
  { id: 'servidor', label: 'Servidor' },
  { id: 'almacenamiento', label: 'Almacenamiento' },
  { id: 'controlador-acceso', label: 'Controlador de acceso' },
  { id: 'lector-tarjetas', label: 'Lector de tarjetas' },
  { id: 'puerta', label: 'Puerta' },
  { id: 'cerradura', label: 'Cerradura' },
  { id: 'boton-salida', label: 'Botón de salida' },
  { id: 'sensor-puerta', label: 'Sensor de puerta' },
  { id: 'expansor-es', label: 'Expansor E/S' },
  { id: 'intercomunicador', label: 'Intercomunicador' },
  { id: 'telefono-ip', label: 'Teléfono IP' },
  { id: 'sirena', label: 'Sirena' },
  { id: 'luz', label: 'Luz / baliza' },
  { id: 'boton-panico', label: 'Botón de pánico' },
  { id: 'sensor-movimiento', label: 'Sensor de movimiento' },
  { id: 'tamper', label: 'Tamper' },
  { id: 'generico', label: 'Genérico' },
  { id: 'mapa-enlazado', label: 'Mapa enlazado' },
];

/** Tipos de cámara seleccionables. */
export const CAMERA_TYPES = ['camara-bala', 'camara-domo', 'camara-ptz', 'camara-360'];

const LABELS = Object.fromEntries(DEVICE_ICONS.map((i) => [i.id, i.label]));
export const deviceIconLabel = (name) => LABELS[name] ?? LABELS.generico;
export const isDeviceIcon = (name) => typeof name === 'string' && Object.hasOwn(PATHS, name);

/** Íconos que no son cámara (selector de dispositivos). */
export const NON_CAMERA_ICONS = DEVICE_ICONS.filter((i) => !CAMERA_TYPES.includes(i.id));

/** Ícono de una cámara: tipo elegido; si no, PTZ cuando lo soporta; si no, bala. */
export function cameraIconName(cam) {
  const t = cam?.iconType;
  if (isDeviceIcon(t) && CAMERA_TYPES.includes(t)) return t;
  return cam?.ptzSupported ? 'camara-ptz' : 'camara-bala';
}

/** Ícono de un dispositivo: el elegido; si no, según categoría y tipo (kind). */
export function deviceIconName(dev) {
  if (isDeviceIcon(dev?.icon)) return dev.icon;
  const cat = dev?.category;
  if (cat === 'intercom') return 'intercomunicador';
  if (cat === 'access') {
    if (dev?.kind === 'reader') return 'lector-tarjetas';
    if (dev?.kind === 'controller') return 'controlador-acceso';
    if (dev?.kind === 'io') return 'expansor-es';
    return 'puerta';
  }
  return 'generico';
}

/** Dibuja el ícono por nombre. Hereda el color (currentColor). */
export function DeviceIcon({ name, size = 20, className, title, ...rest }) {
  const html = PATHS[name] ?? PATHS.generico;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : 'true'}
      aria-label={title || undefined}
      {...rest}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/**
 * Selector en grilla de botones-ícono. `value` null/'' = Automático. `options` = [{id, label}].
 * Reutiliza las clases .icon-grid / .icon-opt.
 */
export function DeviceIconPicker({ value, onChange, options, autoLabel = 'Automático', disabled, ariaLabel }) {
  const cur = value || null;
  return (
    <div className="icon-grid" role="radiogroup" aria-label={ariaLabel}>
      <button
        type="button"
        role="radio"
        aria-checked={cur === null}
        className={`icon-opt${cur === null ? ' sel' : ''}`}
        style={{ fontSize: 12, fontWeight: 600 }}
        disabled={disabled}
        title={autoLabel}
        aria-label={autoLabel}
        onClick={() => onChange(null)}
      >
        Auto
      </button>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={cur === o.id}
          className={`icon-opt${cur === o.id ? ' sel' : ''}`}
          disabled={disabled}
          title={o.label}
          aria-label={o.label}
          onClick={() => onChange(o.id)}
        >
          <DeviceIcon name={o.id} size={24} />
        </button>
      ))}
    </div>
  );
}
