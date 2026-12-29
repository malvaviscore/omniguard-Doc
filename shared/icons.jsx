// Iconos SVG (trazo, 24x24) compartidos por la consola web y la app de escritorio.
import { DeviceIcon, cameraIconName } from './deviceIcons.jsx';

const base = {
  width: 40, height: 40, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
};

/** Módulos: cuatro bloques. */
export const IconModules = (p) => (
  <svg {...base} {...p}>
    <rect x="4" y="4" width="7" height="7" rx="1.5" />
    <rect x="13" y="4" width="7" height="7" rx="1.5" />
    <rect x="4" y="13" width="7" height="7" rx="1.5" />
    <path d="M16.5 13v7M13 16.5h7" />
  </svg>
);
/** Dispositivos: equipo con indicador. */
export const IconDevices = (p) => (
  <svg {...base} {...p}>
    <rect x="3" y="6" width="18" height="12" rx="2" />
    <circle cx="8" cy="12" r="1.6" />
    <path d="M13 10h5M13 14h5" />
  </svg>
);
/** Usuarios: dos personas. */
export const IconUsers = (p) => (
  <svg {...base} {...p}>
    <circle cx="9" cy="8" r="3.2" />
    <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
    <circle cx="17" cy="9" r="2.4" />
    <path d="M17 14c2.2 0 4 1.8 4 4" />
  </svg>
);
/** Auditoría: documento con líneas. */
export const IconAudit = (p) => (
  <svg {...base} {...p}>
    <path d="M6 3h9l4 4v14H6z" />
    <path d="M14 3v5h5M9 12h7M9 16h7" />
  </svg>
);
/** Llave. */
export const IconKey = (p) => (
  <svg {...base} {...p}>
    <circle cx="8" cy="15" r="4" />
    <path d="M11 12l9-9M16 7l3 3M14 9l2 2" />
  </svg>
);
/** Licencia: certificado con sello. */
export const IconBackup = (p) => (
  <svg {...base} {...p}>
    <path d="M4 7c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z" />
    <path d="M4 7v10c0 1.7 3.6 3 8 3s8-1.3 8-3V7" />
    <path d="M12 16.5v-5M9.8 13.5L12 11.3l2.2 2.2" />
  </svg>
);

export const IconLicense = (p) => (
  <svg {...base} {...p}>
    <path d="M5 3h14a1 1 0 011 1v11a1 1 0 01-1 1H5a1 1 0 01-1-1V4a1 1 0 011-1z" />
    <path d="M8 7h8M8 10.5h5" />
    <circle cx="16" cy="15.5" r="2.6" />
    <path d="M14.8 17.7L14 21l2-1 2 1-.8-3.3" />
  </svg>
);
/** Inicio. */
export const IconHome = (p) => (
  <svg {...base} width={16} height={16} {...p}>
    <path d="M3 11l9-8 9 8M5 10v10h14V10" />
  </svg>
);
/** Tema claro (sol). */
export const IconSun = (p) => (
  <svg {...base} width={18} height={18} {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
);
/** Tema oscuro (luna). */
export const IconMoon = (p) => (
  <svg {...base} width={18} height={18} {...p}>
    <path d="M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z" />
  </svg>
);
/** Video: cámara. */
export const IconVideo = (p) => (
  <svg {...base} {...p}>
    <rect x="3" y="7" width="13" height="10" rx="2" />
    <path d="M16 11l5-3v8l-5-3" />
    <circle cx="8" cy="12" r="1.8" />
  </svg>
);
/** Control de acceso: lector. */
export const IconAccess = (p) => (
  <svg {...base} {...p}>
    <rect x="5" y="3" width="14" height="18" rx="2" />
    <circle cx="14.5" cy="12" r="1" />
    <path d="M9 8h3M9 16h3" />
  </svg>
);
/** Cámara tipo bala (estado en listas y mapas). */
export const IconCameraBullet = (p) => (
  <svg {...base} {...p}>
    <rect x="4" y="9" width="12" height="6" rx="1.5" />
    <path d="M3 7h14" />
    <path d="M16 9l3.5 1.2v3.6L16 15" />
    <path d="M8 15v4M5 19h6" />
  </svg>
);
/** Cámara sin imagen (tachada). */
export const IconCameraOff = (p) => (
  <svg {...base} {...p}>
    <rect x="4" y="9" width="12" height="6" rx="1.5" />
    <path d="M3 7h14" />
    <path d="M16 9l3.5 1.2v3.6L16 15" />
    <path d="M8 15v4M5 19h6" />
    <path d="M3 3l18 18" />
  </svg>
);
/** Icono de cámara con color de estado (st-online, st-offline...). */
export const CamIcon = ({ status, title, cam }) => (
  <span className={`cam-ico ${status ? `st-${status}` : 'inherit'}`} title={title}>
    <DeviceIcon name={cameraIconName(cam)} size={16} />
  </span>
);
/** Alarmas: campana. */
export const IconAlarm = (p) => (
  <svg {...base} {...p}>
    <path d="M6 17V11a6 6 0 0112 0v6l2 2H4z" />
    <path d="M10 21a2 2 0 004 0M12 3V2" />
  </svg>
);
/** Incidencias / protocolos: lista de verificación. */
export const IconIncident = (p) => (
  <svg {...base} {...p}>
    <path d="M9 4h6a1 1 0 011 1v1H8V5a1 1 0 011-1z" />
    <rect x="5" y="6" width="14" height="15" rx="2" />
    <path d="M9 12l2 2 4-4M9 17h6" />
  </svg>
);
/** Automatizaciones: engranaje con rayos. */
export const IconAutomation = (p) => (
  <svg {...base} {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" />
  </svg>
);
/** Mapas: plano plegado. */
export const IconMap = (p) => (
  <svg {...base} {...p}>
    <path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z" />
    <path d="M9 4v14M15 6v14" />
  </svg>
);
/** Puerta (elemento de mapa). */
export const IconDoor = (p) => (
  <svg {...base} {...p}>
    <path d="M6 21V4a1 1 0 011-1h10a1 1 0 011 1v17" />
    <path d="M4 21h16" />
    <circle cx="15" cy="12.5" r="1" />
    <path d="M9 8h3" />
  </svg>
);
/** Candado (puerta bloqueada). */
export const IconLock = (p) => (
  <svg {...base} {...p}>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 018 0v3" />
    <circle cx="12" cy="15.5" r="1" />
  </svg>
);
/** Enlace a otro mapa: plano con flecha de salto. */
export const IconMapLink = (p) => (
  <svg {...base} {...p}>
    <rect x="3" y="5" width="13" height="14" rx="2" />
    <path d="M7 15l3-3 2 2M13 8h8v8M21 8l-9 9" />
  </svg>
);
/** Acreditación / tarjeta de identificación: tarjeta con foto, líneas de datos y chip. */
export const IconCredential = (p) => (
  <svg {...base} {...p}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <circle cx="8.5" cy="11" r="2" />
    <path d="M5.5 16c.5-1.8 1.7-2.6 3-2.6s2.5.8 3 2.6M14 9.5h4.5M14 12.5h4.5M14 15.5h2.5" />
  </svg>
);
/** Lector de tarjetas: tarjeta entrando en un lector con ondas. */
export const IconCardReader = (p) => (
  <svg {...base} {...p}>
    <rect x="3" y="12" width="14" height="9" rx="2" />
    <path d="M6 16h5M6 18.5h3" />
    <path d="M13 8a5 5 0 0 1 8 0M15 5.5a2.5 2.5 0 0 1 4 0" />
    <circle cx="17" cy="9.8" r="0.9" />
  </svg>
);
/** Informes: hoja con gráfico de barras. */
export const IconReport = (p) => (
  <svg {...base} {...p}>
    <path d="M6 3h9l4 4v14H6z" />
    <path d="M14 3v5h5" />
    <path d="M9 18v-3M12 18v-6M15 18v-4" />
  </svg>
);
/** Operadores: persona con auricular. */
export const IconOperators = (p) => (
  <svg {...base} {...p}>
    <circle cx="12" cy="9" r="3.2" />
    <path d="M5.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6" />
    <path d="M6.5 10V9a5.5 5.5 0 0 1 11 0v1M17.5 10v2.5a2 2 0 0 1-2 2H14" />
  </svg>
);
/** Exportar: bandeja con flecha hacia abajo. */
export const IconExport = (p) => (
  <svg {...base} {...p}>
    <path d="M12 4v10M8 10.5l4 4 4-4" />
    <path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
  </svg>
);
/** Colaborativo: nodo padre con dos hijos. */
export const IconCollab = (p) => (
  <svg {...base} {...p}>
    <rect x="9" y="3" width="6" height="5" rx="1" />
    <rect x="3" y="16" width="6" height="5" rx="1" />
    <rect x="15" y="16" width="6" height="5" rx="1" />
    <path d="M12 8v4M6 16v-4h12v4" />
  </svg>
);

// ---------------------------------------------------------------------------------------------------------------------
// Iconos de tipos de alarma: las 24 claves del catálogo del servidor (ALARM_ICONS), dibujadas en línea.
// ---------------------------------------------------------------------------------------------------------------------
const AI = {
  alarm: <><circle cx="12" cy="13" r="7" /><path d="M12 9v4l2.5 1.5M4 5.5l3-2.5M20 5.5l-3-2.5" /></>,
  bell: <><path d="M6 17V11a6 6 0 0112 0v6l2 2H4z" /><path d="M10 21a2 2 0 004 0M12 3V2" /></>,
  siren: <><path d="M7 18v-6a5 5 0 0110 0v6" /><path d="M5 18h14v3H5zM12 3v2M4.5 6l1.5 1.5M19.5 6L18 7.5" /></>,
  fire: <path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 01-10 0c0-2 1-3.2 2-4.2 0 2 .8 3 2 3 0-3-1-5.2 1-8.8z" />,
  smoke: <><path d="M7 16a4 4 0 010-8 5 5 0 019.4-1A3.6 3.6 0 0117 16z" /><path d="M8 19.5c1.2-1 2.4-1 3.6 0s2.4 1 3.6 0" /></>,
  flood: <><path d="M12 3s5 5.5 5 9a5 5 0 01-10 0c0-3.5 5-9 5-9z" /><path d="M3 20c1.5-1.4 3-1.4 4.5 0s3 1.4 4.5 0 3-1.4 4.5 0 3 1.4 4.5 0" /></>,
  intrusion: <><circle cx="9" cy="7" r="2.6" /><path d="M4 20c0-3.3 2.2-6 5-6M14 12h7M18 9l3 3-3 3" /></>,
  door: <><path d="M6 21V4a1 1 0 011-1h10a1 1 0 011 1v17M4 21h16" /><circle cx="15" cy="12.5" r="1" /></>,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 018 0v3" /><circle cx="12" cy="15.5" r="1" /></>,
  key: <><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M16 7l3 3M14 9l2 2" /></>,
  camera: <><rect x="4" y="9" width="12" height="6" rx="1.5" /><path d="M3 7h14M16 9l3.5 1.2v3.6L16 15M8 15v4M5 19h6" /></>,
  motion: <><circle cx="12" cy="17" r="1.4" /><path d="M5 11a10 10 0 0114 0M8 14a6 6 0 018 0M2.5 8a14 14 0 0119 0" /></>,
  panic: <><path d="M8.5 3h7L21 8.5v7L15.5 21h-7L3 15.5v-7z" /><path d="M12 8v5M12 16v.5" /></>,
  medical: <path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" />,
  gas: <><rect x="8" y="8" width="8" height="13" rx="2" /><path d="M10 4h4v4h-4zM8 13h8" /></>,
  temperature: <><path d="M10 14.5V5a2 2 0 014 0v9.5a4 4 0 11-4 0z" /><path d="M12 9v7" /></>,
  power: <><path d="M12 3v8" /><path d="M6.6 6.6a8 8 0 1010.8 0" /></>,
  network: <><rect x="9" y="3" width="6" height="5" rx="1" /><rect x="3" y="16" width="6" height="5" rx="1" /><rect x="15" y="16" width="6" height="5" rx="1" /><path d="M12 8v4M6 16v-4h12v4" /></>,
  warning: <><path d="M12 3l10 18H2z" /><path d="M12 10v5M12 18v.5" /></>,
  person: <><circle cx="12" cy="8" r="3.5" /><path d="M5 21c0-4 3-7 7-7s7 3 7 7" /></>,
  vehicle: <><path d="M5 17H3v-5l2-5h14l2 5v5h-2M5 12h14" /><circle cx="7.5" cy="17" r="1.6" /><circle cx="16.5" cy="17" r="1.6" /></>,
  shield: <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />,
  light: <path d="M9 18h6M10 21h4M12 3a6 6 0 00-3.5 10.9c.7.6 1 1.3 1 2.1h5c0-.8.3-1.5 1-2.1A6 6 0 0012 3z" />,
  wrench: <path d="M15 4a4.5 4.5 0 00-4 6L3.5 17.5a2 2 0 003 3L14 13a4.5 4.5 0 006-4l-3 3-3-1-1-3z" />,
};
export const ALARM_ICON_KEYS = Object.keys(AI);
export const ALARM_ICON_LABEL = {
  alarm: 'Alarma', bell: 'Campana', siren: 'Sirena', fire: 'Incendio', smoke: 'Humo', flood: 'Inundación', intrusion: 'Intrusión', door: 'Puerta', lock: 'Cerradura',
  key: 'Llave', camera: 'Cámara', motion: 'Movimiento', panic: 'Pánico', medical: 'Emergencia médica', gas: 'Gas', temperature: 'Temperatura', power: 'Energía',
  network: 'Red', warning: 'Advertencia', person: 'Persona', vehicle: 'Vehículo', shield: 'Seguridad', light: 'Iluminación', wrench: 'Mantenimiento',
};
/** Icono de un tipo de alarma por su clave del catálogo (si no existe, se muestra la campana de alarma). */
export function AlarmIcon({ name, size = 18, color, style, ...p }) {
  return (
    <svg {...base} width={size} height={size} style={{ color: color || undefined, flex: 'none', ...style }} aria-hidden="true" {...p}>
      {AI[name] ?? AI.alarm}
    </svg>
  );
}
/** Teléfono (auricular). */
export const IconPhone = (p) => (
  <svg {...base} {...p}>
    <path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A15 15 0 013 6a2 2 0 012-2z" />
  </svg>
);
/** Intercomunicador: placa con altavoz y botón. */
export const IconIntercom = (p) => (
  <svg {...base} {...p}>
    <rect x="6" y="3" width="12" height="18" rx="2" />
    <circle cx="12" cy="8" r="1.4" />
    <path d="M9.5 12.5h5M9.5 14.5h5M9.5 16.5h5" />
    <circle cx="12" cy="19" r="0.6" />
  </svg>
);
/** Telefonía: auricular con ondas. */
export const IconTelephony = (p) => (
  <svg {...base} {...p}>
    <path d="M4 5h3l1.6 4-2 1.2a9 9 0 004.2 4.2L12 12.4l4 1.6v3a1.6 1.6 0 01-1.6 1.6A11.4 11.4 0 014 7.2 1.6 1.6 0 015.6 5.6" />
    <path d="M15 4a5 5 0 015 5M15 7a2 2 0 012 2" />
  </svg>
);