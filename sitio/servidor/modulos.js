// Módulos a elección. Copia de OPTIONAL_MODULES del producto (server/src/services/modules.js): el sitio se instala
// aparte y no lee OmniGuard. Una prueba avisa si dejan de coincidir.
export const MODULOS = [
  { key: 'alarms', name: 'Alarmas y protocolos', description: 'Alarmas, incidencias, protocolos y perfiles de operador.' },
  { key: 'automations', name: 'Automatizaciones', description: 'Reglas y acciones automáticas.', requires: 'alarms' },
  { key: 'access', name: 'Control de acceso y lector de tarjetas', description: 'Puertas, salidas, eventos de acceso y lectura de tarjetas.' },
  { key: 'credentials', name: 'Acreditaciones', description: 'Tarjetas DESFire, empresas y zonas.', requires: 'access' },
  { key: 'reports', name: 'Informes', description: 'Reportes en pantalla, Excel y PDF.' },
  { key: 'telephony', name: 'Telefonía e intercomunicadores', description: 'Llamadas, intercomunicadores y megafonía (Asterisk).' },
];

export const nombreModulo = (key) => MODULOS.find((m) => m.key === key)?.name ?? key;
