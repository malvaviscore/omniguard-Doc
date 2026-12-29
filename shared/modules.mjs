// Módulos a elección vistos desde la interfaz (la lista y el estado los manda el servidor: GET /api/modules y user.modules).
const OPTIONAL = ['alarms', 'automations', 'access', 'credentials', 'reports', 'telephony'];
// Módulos de permisos y privilegios que pertenecen a otro módulo (igual que server/src/services/modules.js).
const ALIAS = { incidents: 'alarms', card_reader: 'access', make_calls: 'telephony', manage_telephony: 'telephony' };
const ALARM_PRIVILEGES = [
  'alarm_manual_trigger', 'take', 'take_override', 'release_override', 'forward', 'transfer', 'link', 'reminders', 'change_priority', 'hold',
  'force_resolve', 'force_close', 'manage_states', 'view_all_alarms', 'export_incident', 'change_profile', 'assign_profiles',
];

/** Módulo opcional al que pertenece la clave (módulo, permiso o privilegio), o null si es parte fija. */
export function moduleOf(key) {
  const k = ALARM_PRIVILEGES.includes(key) ? 'alarms' : (ALIAS[key] ?? key);
  return OPTIONAL.includes(k) ? k : null;
}
