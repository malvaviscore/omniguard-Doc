// Constantes compartidas (roles, módulos y niveles de permiso).
// Roles del sistema: solo Administrador, Supervisor y Operador.
export const ADMIN = 'Administrador';
export const SUPERVISOR = 'Supervisor';
export const OPERATOR = 'Operador';

export const MODULES = ['monitor', 'devices', 'users', 'audit', 'video', 'access', 'alarms', 'incidents', 'automations', 'maps', 'credentials', 'card_reader', 'reports'];
export const LEVELS = ['none', 'read', 'write'];
export const RANK = { none: 0, read: 1, write: 2 };

/** Permisos por defecto de Operador (y base de Supervisor): read en video y access, none en el resto. */
export const OPERATOR_DEFAULT_READ = ['video', 'access', 'maps'];

/** Roles heredados que la migración roles_v2 elimina. */
export const LEGACY_ROLES = ['Visor', 'Video', 'Control de Acceso', 'Incidencias', 'Alarmas', 'Automatizaciones'];

// ---------------------------------------------------------------------------------------------------------------------
// Privilegios granulares (operación de alarmas/incidentes). El Administrador siempre los tiene todos.
// `roles`: roles que los reciben por defecto (migración única 'alarm_privileges_v1').
// ---------------------------------------------------------------------------------------------------------------------
const AOS = [ADMIN, OPERATOR, SUPERVISOR];
const AS = [ADMIN, SUPERVISOR];
export const PRIVILEGES = [
  { key: 'alarm_manual_trigger', name: 'Activar alarmas manualmente', description: 'Permite disparar a mano las alarmas que admiten activación manual.', roles: AOS },
  { key: 'take', name: 'Tomar incidentes', description: 'Permite tomar un incidente sin dueño y pasarlo a «En curso».', roles: AOS },
  { key: 'take_override', name: 'Tomar incidentes de otro operador', description: 'Permite quitarle un incidente al operador que lo tiene, sin pedirle consentimiento.', roles: AS },
  { key: 'release_override', name: 'Liberar incidentes de otro operador', description: 'Permite liberar un incidente que tiene otro operador.', roles: AS },
  { key: 'forward', name: 'Reenviar incidentes', description: 'Permite agregar destinatarios a un incidente sin cambiar su dueño.', roles: AOS },
  { key: 'transfer', name: 'Transferir incidentes', description: 'Permite transferir un incidente a otro usuario o rol.', roles: AS },
  { key: 'link', name: 'Vincular incidentes', description: 'Permite vincular y desvincular incidentes relacionados.', roles: AOS },
  { key: 'reminders', name: 'Recordatorios', description: 'Permite programar y quitar recordatorios en un incidente.', roles: AOS },
  { key: 'change_priority', name: 'Cambiar la prioridad', description: 'Permite cambiar la prioridad de un incidente.', roles: AOS },
  { key: 'hold', name: 'Poner en espera', description: 'Permite poner un incidente «En espera» durante un tiempo.', roles: AOS },
  { key: 'force_resolve', name: 'Forzar la resolución', description: 'Permite resolver un incidente con el procedimiento incompleto o antes del tiempo mínimo, indicando el motivo.', roles: AS },
  { key: 'force_close', name: 'Forzar el cierre', description: 'Permite cerrar un incidente sin resolverlo o sin completar el procedimiento, indicando el motivo.', roles: AS },
  { key: 'manage_states', name: 'Administrar estados de incidente', description: 'Permite crear, editar y eliminar estados de incidente personalizados.', roles: [ADMIN] },
  { key: 'view_all_alarms', name: 'Ver todas las alarmas', description: 'Permite ver todos los incidentes, aunque no sea destinatario ni dueño.', roles: AS },
  // Fase 3A (migración única 'phase3a_privileges_v1')
  { key: 'export_incident', name: 'Exportar incidentes', description: 'Permite exportar un incidente (XML, PDF, HTML o ZIP).', roles: AOS },
  { key: 'change_profile', name: 'Cambiar mi perfil', description: 'Permite cambiar los propios perfiles de operador y la disponibilidad.', roles: AOS },
  { key: 'assign_profiles', name: 'Gestionar y asignar perfiles', description: 'Permite crear perfiles de operador, asignarlos a otros usuarios y ver los operadores conectados.', roles: AS },
  // Fase 3B (migración única 'phase3b_privileges_v1')
  { key: 'make_calls', name: 'Realizar llamadas', description: 'Permite llamar a intercomunicadores y a otros operadores, abrir la puerta desde una llamada y reproducir audios en las zonas de megafonía.', roles: AOS },
  { key: 'manage_telephony', name: 'Gestionar telefonía', description: 'Permite configurar la telefonía (servidor Asterisk, audios), regenerar contraseñas SIP y ver todas las llamadas y sus grabaciones.', roles: [ADMIN] },
  // Nodos NVR y reproducción (migración única 'nvr_nodes_v1')
  { key: 'video:playback', name: 'Ver grabaciones', description: 'Permite reproducir y descargar las grabaciones de video de las cámaras.', roles: AS },
];
/** Privilegios agregados con los nodos NVR (1.21.0). */
export const NVR_PRIVILEGES = ['video:playback'];
/** Privilegios agregados en la Fase 3A (se siembran una sola vez en bases existentes). */
export const PHASE3A_PRIVILEGES = ['export_incident', 'change_profile', 'assign_profiles'];
/** Privilegios agregados en la Fase 3B (telefonía / intercomunicador SIP). */
export const PHASE3B_PRIVILEGES = ['make_calls', 'manage_telephony'];
export const PRIVILEGE_KEYS = PRIVILEGES.map((p) => p.key);

/** Claves de icono permitidas para los tipos de alarma (la interfaz las dibuja). */
export const ALARM_ICONS = [
  'alarm', 'bell', 'siren', 'fire', 'smoke', 'flood', 'intrusion', 'door', 'lock', 'key', 'camera', 'motion', 'panic', 'medical',
  'gas', 'temperature', 'power', 'network', 'warning', 'person', 'vehicle', 'shield', 'light', 'wrench',
];
/** Sonidos incluidos con la aplicación (claves; los archivos viven en la interfaz). */
export const ALARM_SOUNDS = ['alert', 'siren', 'beep', 'chime', 'klaxon', 'pulse', 'bell', 'buzzer'];
export const SOUND_MODES = ['none', 'once', 'loop'];

/** Estados de incidente predefinidos (builtin). accepted_from: estados desde los que se puede llegar (los personalizados también llegan a in_progress/on_hold/resolved). */
export const BUILTIN_STATES = [
  { key: 'new', name: 'Nuevo', color: '#d32f2f', ord: 1, acceptedFrom: [] },
  { key: 'in_progress', name: 'En curso', color: '#1976d2', ord: 2, acceptedFrom: ['new', 'on_hold', 'resolved'] },
  { key: 'on_hold', name: 'En espera', color: '#f9a825', ord: 3, acceptedFrom: ['new', 'in_progress'] },
  { key: 'resolved', name: 'Resuelto', color: '#2e7d32', ord: 4, acceptedFrom: ['new', 'in_progress', 'on_hold'] },
  { key: 'closed', name: 'Cerrado', color: '#616161', ord: 5, acceptedFrom: ['resolved'] },
];
export const BUILTIN_STATE_KEYS = BUILTIN_STATES.map((s) => s.key);
export const HOLD_MIN_MINUTES = 1;
export const HOLD_MAX_MINUTES = 480 * 60;
export const OWNERSHIP_TIMEOUT_MS = 15000;
