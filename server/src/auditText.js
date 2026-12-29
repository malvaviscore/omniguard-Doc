// Textos legibles (español de Chile) para el registro de auditoría: convierte cada acción de audit_log y su detalle
// (JSON) en una acción y una frase. Se usa en la pantalla de Auditoría (la API ya entrega el texto) y en el informe.
// Nunca se muestra JSON crudo ni claves/contraseñas. Módulo puro (sin acceso a la base de datos): los nombres que no
// vienen en el detalle los entrega, si puede, el contexto `ctx` ({ alarmName(id), credentialLabel(id) }).
import { fmtDateOnly } from './services/reports/format.js';
import { PRIVILEGES } from './constants.js';

/** Nombres de los informes (también usados por routes/reports.js). */
export const REPORT_TITLES = {
  access: 'Accesos',
  credentials: 'Acreditaciones',
  'system-users': 'Usuarios del sistema',
  devices: 'Dispositivos',
  health: 'Salud del sistema',
  alarms: 'Alarmas',
  'response-times': 'Tiempos de respuesta y resolución',
  audit: 'Auditoría',
  calls: 'Llamadas',
};
export const FORMAT_TEXT = { json: 'pantalla', csv: 'Excel (CSV)', pdf: 'PDF' };

const MODULE_LABEL = {
  monitor: 'Monitoreo', devices: 'Dispositivos', users: 'Usuarios', audit: 'Auditoría', video: 'Video', access: 'Control de Acceso',
  alarms: 'Alarmas', incidents: 'Protocolos', automations: 'Automatizaciones', maps: 'Mapas', credentials: 'Acreditaciones',
  card_reader: 'Leer tarjetas', reports: 'Informes',
};
const LEVEL_TEXT = { none: 'Sin acceso', read: 'Lectura', write: 'Escritura' };
const STATUS_TEXT = { online: 'En línea', offline: 'Sin conexión', alarm: 'Alarma', fault: 'Falla', unknown: 'Desconocido' };
const CATEGORY_TEXT = { access: 'control de acceso', generic: 'genérico', intercom: 'intercomunicador', nvr: 'NVR' };
const PRINT_FORMAT_TEXT = { cr80: 'tarjeta CR80', a4: 'hoja A4', pdf: 'PDF' };
const STEP_TEXT = {
  detect: 'Detectar tarjeta', version: 'Leer versión', 'picc-auth': 'Autenticar clave PICC', 'picc-key': 'Cambiar clave PICC',
  app: 'Aplicación', 'app-auth': 'Autenticar aplicación', 'app-keys': 'Cambiar claves de la aplicación', file: 'Archivo de datos',
  write: 'Escribir datos', verify: 'Verificar lectura', finalize: 'Configuración final de la tarjeta', revoke: 'Borrar aplicación',
};
const SLOT_TEXT = { piccCurrent: 'PICC actual', piccNew: 'PICC nueva', appMaster: 'maestra de la aplicación', read: 'de lectura', write: 'de escritura' };
const TRIGGER_TEXT = {
  manual: 'manual', device_status: 'estado de dispositivo', mqtt_input: 'entrada MQTT', alarm_activated: 'alarma activada', schedule: 'programada',
  incident_state: 'cambio de estado de incidente', access_event: 'evento de acceso', door_alarm: 'alarma de puerta', intercom_call: 'llamada de intercomunicador',
};
const OUTPUT_ACTION_TEXT = { on: 'activó', off: 'desactivó', pulse: 'pulsó' };
const PRIORITY_TEXT = { 1: 'Muy baja', 2: 'Baja', 3: 'Media', 4: 'Alta', 5: 'Crítica' };
const diskText = (d) => (Number.isFinite(d.free) ? ` (libre: ${(d.free / 1024 ** 3).toFixed(1)} GB)` : '');
const prio = (p) => PRIORITY_TEXT[p] ?? (has(p) ? String(p) : '—');
const INCIDENT_STATUS_TEXT = { new: 'Nuevo', in_progress: 'En curso', on_hold: 'En espera', resolved: 'Resuelto', closed: 'Cerrado' };
const REMINDER_TEXT = { once: 'una vez', interval: 'cada cierto tiempo', daily: 'diario' };
const PRIVILEGE_NAME = Object.fromEntries(PRIVILEGES.map((p) => [p.key, p.name]));
const SOURCE_TEXT = { manual: 'manual', device_status: 'dispositivo', mqtt_input: 'entrada MQTT', automation: 'automatización', intercom: 'intercomunicador', camera: 'vigilancia de cámaras', nvr: 'vigilancia de NVR' };

/** Acción -> texto corto. Cada acción auditada por el servidor debe tener su entrada (hay un test que lo verifica). */
export const ACTION_TEXT = {
  login_ok: 'Inicio de sesión',
  login_failed: 'Intento de ingreso fallido',
  login_throttled: 'Ingreso frenado por intentos fallidos',
  totp_enabled: 'Segundo factor activado',
  totp_disabled: 'Segundo factor desactivado',
  totp_reset: 'Segundo factor restablecido',
  totp_failed: 'Código de segundo factor rechazado',
  totp_recovery_used: 'Código de recuperación usado',
  totp_codes_regenerated: 'Códigos de recuperación regenerados',
  totp_policy_changed: 'Exigencia de segundo factor modificada',
  tls_ca_created: 'Autoridad certificadora creada',
  tls_cert_renewed: 'Certificado HTTPS renovado',
  tls_custom_installed: 'Certificado propio cargado',
  tls_custom_removed: 'Certificado propio quitado',
  tls_redirect_changed: 'Redirección a HTTPS modificada',
  backup_settings_updated: 'Ajustes de respaldo modificados',
  backup_created: 'Respaldo creado',
  backup_failed: 'Respaldo fallido',
  backup_downloaded: 'Respaldo descargado',
  pre_update_backup_failed: 'Copia previa a la actualización fallida',
  disk_warning: 'Aviso de espacio en disco',
  disk_critical: 'Disco casi lleno',
  disk_normal: 'Espacio en disco normalizado',
  recording_paused: 'Grabación detenida por disco lleno',
  recording_resumed: 'Grabación reanudada',
  logout: 'Cierre de sesión',
  password_changed: 'Cambio de contraseña',
  password_change_failed: 'Cambio de contraseña fallido',
  password_reset: 'Contraseña restablecida',
  user_created: 'Usuario creado',
  user_updated: 'Usuario modificado',
  user_deleted: 'Usuario eliminado',
  role_permissions_updated: 'Permisos de rol modificados',
  roles_migrated_v2: 'Roles reorganizados',
  device_created: 'Dispositivo creado',
  device_updated: 'Dispositivo modificado',
  device_deleted: 'Dispositivo eliminado',
  device_command: 'Comando a salida de dispositivo',
  alarm_ack: 'Alarma de dispositivo reconocida',
  device_group_create: 'Grupo de dispositivos creado',
  device_group_rename: 'Grupo de dispositivos renombrado',
  device_group_delete: 'Grupo de dispositivos eliminado',
  device_group_move: 'Dispositivos movidos de grupo',
  door_open: 'Puerta abierta',
  door_release: 'Puerta liberada',
  door_lock: 'Puerta bloqueada',
  door_normal: 'Puerta en modo normal',
  alarm_created: 'Alarma creada',
  alarm_updated: 'Alarma modificada',
  alarm_deleted: 'Alarma eliminada',
  alarm_activated: 'Alarma activada',
  alarm_event_ack: 'Alarma reconocida',
  alarm_event_closed: 'Alarma cerrada',
  alarm_priority_change: 'Prioridad de alarma modificada',
  alarm_manual_trigger: 'Alarma activada manualmente',
  alarm_event_status: 'Estado de incidente modificado',
  alarm_event_owner: 'Propiedad de incidente modificada',
  alarm_event_link: 'Incidentes vinculados',
  alarm_event_reminder: 'Recordatorio de incidente',
  alarm_event_export: 'Incidente exportado',
  operator_profile_changed: 'Perfil de operador configurado',
  operator_changed: 'Perfiles o disponibilidad de operador modificados',
  incident_state_changed: 'Estado de incidente configurado',
  alarm_category_changed: 'Categoría de alarma configurada',
  role_privileges_updated: 'Privilegios de rol modificados',
  incident_advance: 'Protocolo avanzado',
  incident_back: 'Protocolo: volvió atrás',
  incident_comment: 'Comentario en incidencia',
  incident_auto_action: 'Acción automática de protocolo',
  incident_escalation: 'Escalamiento de protocolo',
  incident_skip: 'Paso de protocolo omitido',
  protocol_duplicated: 'Protocolo duplicado',
  protocol_created: 'Protocolo creado',
  protocol_updated: 'Protocolo modificado',
  protocol_deleted: 'Protocolo eliminado',
  incident_opened: 'Incidencia abierta',
  incident_step: 'Paso de incidencia',
  incident_closed: 'Incidencia cerrada',
  automation_created: 'Automatización creada',
  automation_updated: 'Automatización modificada',
  automation_deleted: 'Automatización eliminada',
  automation_run: 'Automatización ejecutada',
  automation_skipped: 'Automatización omitida',
  camera_created: 'Cámara creada',
  camera_updated: 'Cámara modificada',
  camera_deleted: 'Cámara eliminada',
  video_settings_updated: 'Ajustes de video modificados',
  camera_probed: 'Cámara verificada',
  camera_probe_failed: 'Verificación de cámara fallida',
  camera_detected: 'Streams de cámara detectados',
  camera_ptz_session: 'Control PTZ de cámara',
  camera_ptz_preset_set: 'Preset PTZ guardado',
  camera_ptz_preset_removed: 'Preset PTZ eliminado',
  nvr_created: 'NVR agregado',
  nvr_updated: 'NVR modificado',
  nvr_deleted: 'NVR eliminado',
  nvr_cameras_assigned: 'Cámaras asignadas a un NVR',
  nvr_cameras_taken: 'Cámaras pasadas al NVR nuevo',
  playback_viewed: 'Vio grabación',
  clip_downloaded: 'Descargó clip',
  map_created: 'Mapa creado',
  map_updated: 'Mapa modificado',
  map_deleted: 'Mapa eliminado',
  map_items_updated: 'Elementos del mapa modificados',
  company_created: 'Empresa creada',
  company_updated: 'Empresa modificada',
  company_deleted: 'Empresa eliminada',
  department_created: 'Departamento creado',
  department_updated: 'Departamento modificado',
  department_deleted: 'Departamento eliminado',
  zone_created: 'Zona creada',
  zone_updated: 'Zona modificada',
  zone_deleted: 'Zona eliminada',
  desfire_backup_exported: 'Respaldo de claves DESFire exportado',
  desfire_backup_imported: 'Respaldo de claves DESFire importado',
  desfire_profile_created: 'Perfil DESFire creado',
  desfire_profile_updated: 'Perfil DESFire modificado',
  desfire_profile_deleted: 'Perfil DESFire eliminado',
  desfire_profile_activated: 'Perfil DESFire activado',
  desfire_profiles_comm_full: 'Perfiles DESFire actualizados',
  desfire_key_revealed: 'Clave DESFire revelada',
  desfire_key_reveal_denied: 'Revelado de clave DESFire denegado',
  credential_created: 'Credencial creada',
  credential_updated: 'Credencial modificada',
  credential_deleted: 'Credencial eliminada',
  credential_photo_set: 'Foto de credencial actualizada',
  credential_photo_delete: 'Foto de credencial eliminada',
  credential_reactivated: 'Credencial reactivada',
  credential_revoked: 'Credencial revocada',
  credential_card_reassigned: 'Tarjeta reasignada',
  credential_print: 'Credenciales impresas',
  credential_print_settings: 'Ajustes de impresión de credenciales modificados',
  credential_burn: 'Credencial grabada',
  credential_revoke_card: 'Tarjeta borrada',
  card_read: 'Tarjeta leída',
  license_demo_started: 'Licencia de demostración iniciada',
  license_uploaded: 'Licencia cargada',
  license_removed: 'Licencia eliminada',
  license_request_created: 'Solicitud de licencia generada',
  license_rejected: 'Licencia rechazada',
  license_machine_mismatch: 'Licencia de otro equipo detectada',
  report_export: 'Informe exportado',
  telephony_settings: 'Configuración de telefonía modificada',
  modules_updated: 'Módulos modificados',
  sip_secret_regenerated: 'Contraseña SIP regenerada',
  call_rejected_unknown: 'Llamada rechazada de origen desconocido',
  sound_uploaded: 'Audio de megafonía cargado',
  sound_deleted: 'Audio de megafonía eliminado',
  page_played: 'Audio reproducido en megafonía',
};

// ---------------------------------------------------------------------------------------------------------------
const has = (v) => v !== undefined && v !== null && v !== '';
const q = (v) => `«${has(v) ? v : '—'}»`;
const txt = (v) => (has(v) ? String(v) : null);
const names = (arr) => (Array.isArray(arr) && arr.length ? arr.map(q).join(', ') : 'ninguno');
const upFirst = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const pad6 = (n) => String(n).padStart(6, '0');
const yesNo = (v) => (v ? 'sí' : 'no');
const withIp = (d) => (d?.ip ? ` (IP ${d.ip})` : '');
const where = (d) => (d?.client === 'desktop' ? ' desde la aplicación de escritorio' : ' desde la web');
export const dateRange = (f) => {
  const a = f?.from ? fmtDateOnly(f.from) : null;
  const b = f?.to ? fmtDateOnly(f.to) : null;
  if (a && b) return `${a} a ${b}`;
  if (a) return `desde el ${a}`;
  if (b) return `hasta el ${b}`;
  return null;
};

const SENSITIVE = /pass|clave|key|secret|token|hex|sha|hash/i;
const humanKey = (k) => upFirst(String(k).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-]+/g, ' ').toLowerCase());
function humanValue(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'sí' : 'no';
  if (Array.isArray(v)) return v.map(humanValue).filter(Boolean).join(', ');
  if (typeof v === 'object') return pairs(v);
  return String(v);
}
/** Lista "clave: valor" legible (sin llaves ni comillas); omite campos sensibles y vacíos. */
function pairs(obj) {
  return Object.entries(obj)
    .filter(([k, v]) => !SENSITIVE.test(k) && has(v) && !(Array.isArray(v) && v.length === 0))
    .map(([k, v]) => `${humanKey(k)}: ${humanValue(v)}`)
    .join('; ');
}

const cred = (d, ctx) => {
  if (d?.number != null) return `N° ${d.number}`;
  const l = d?.id != null ? ctx?.credentialLabel?.(d.id) : null;
  return l ?? (d?.id != null ? `#${d.id}` : '');
};

function permsDiff(before, after) {
  const out = [];
  for (const m of Object.keys(MODULE_LABEL)) {
    const b = before?.[m] ?? 'none';
    const a = after?.[m] ?? 'none';
    if (a !== b) out.push(`${MODULE_LABEL[m]}: ${LEVEL_TEXT[b] ?? b} → ${LEVEL_TEXT[a] ?? a}`);
  }
  return out;
}

function userChanges(b, a) {
  const out = [];
  if (b?.username !== a?.username && a?.username) out.push(`nombre de usuario ${q(b?.username)} → ${q(a.username)}`);
  const rb = (b?.roles ?? []).join(', ');
  const ra = (a?.roles ?? []).join(', ');
  if (rb !== ra) out.push(`roles ${rb || 'ninguno'} → ${ra || 'ninguno'}`);
  if (!!b?.active !== !!a?.active) out.push(a?.active ? 'quedó activo' : 'quedó inactivo');
  return out;
}

const outcome = (d) => (d?.result === 'ok' ? 'correcta' : 'con error');

/** Frases de detalle por acción: (d, ctx) => texto. `d` es el JSON del detalle ({} si no hay). */
const DETAIL = {
  login_ok: (d) => `Ingresó al sistema${where(d)}${d.deviceName ? ` (equipo ${d.deviceName})` : ''}${withIp(d)}`,
  login_failed: (d) => `Ingreso rechazado para el usuario ${q(d.username ?? '—')}${d.client === 'desktop' ? ' desde la aplicación de escritorio' : ''}${withIp(d)}`,
  login_throttled: (d) => `Se impuso una espera de ${d.seconds ?? '—'} segundos al usuario ${q(d.username ?? '—')} por intentos fallidos${withIp(d)}`,
  totp_enabled: () => 'Activó el segundo factor en su cuenta',
  totp_disabled: () => 'Desactivó el segundo factor de su cuenta',
  totp_reset: (d) => `Restableció el segundo factor del usuario ${q(d.target ?? d.username ?? `#${d.id}`)}${d.via === 'consola' ? ' desde la consola del servidor' : ''}`,
  totp_failed: (d) => (d.reason === 'client_outdated' ? `Ingreso rechazado para ${q(d.username ?? '—')}: la aplicación no admite el segundo factor${withIp(d)}` : `Código rechazado para el usuario ${q(d.username ?? '—')}${withIp(d)}`),
  totp_recovery_used: (d) => `Usó un código de recuperación (quedan ${d.left ?? '—'})${withIp(d)}`,
  totp_codes_regenerated: () => 'Generó códigos de recuperación nuevos',
  totp_policy_changed: (d) => `Segundo factor obligatorio para: ${d.roles?.length ? d.roles.join(', ') : 'ningún rol'}`,
  tls_ca_created: (d) => `El sistema creó la autoridad certificadora ${q(d.name ?? 'OmniGuard CA')}`,
  tls_cert_renewed: (d) => `El sistema renovó el certificado HTTPS${d.reason === 'vencimiento' ? ' por estar por vencer' : d.reason === 'nombres' ? ' porque cambiaron las direcciones del equipo' : ''}`,
  tls_custom_installed: (d) => `Cargó un certificado propio${Array.isArray(d.names) && d.names.length ? ` para ${d.names.slice(0, 6).join(', ')}` : ''}`,
  tls_custom_removed: () => 'Quitó el certificado propio y volvió al de OmniGuard',
  tls_redirect_changed: (d) => `${d.enabled ? 'Activó' : 'Desactivó'} la redirección de HTTP a HTTPS`,
  backup_settings_updated: (d) => `Modificó los ajustes de respaldo${d.changed?.includes('password') ? ' (nueva contraseña de respaldo)' : ''}: ${d.enabled ? `diario a las ${d.time}` : 'diario desactivado'}, carpeta ${q(d.dir ?? '—')}`,
  backup_created: (d) => `Creó el respaldo ${d.kind === 'diario' ? 'diario' : 'manual'} ${q(d.file ?? '')}`,
  backup_failed: (d) => `Falló el respaldo ${d.kind === 'diario' ? 'diario' : 'manual'}: ${d.error ?? 'sin detalle'}`,
  backup_downloaded: (d) => `Descargó el respaldo ${q(d.file ?? '')}`,
  pre_update_backup_failed: (d) => `No se pudo copiar la base antes de actualizar: ${d.error ?? 'sin detalle'}`,
  disk_warning: (d) => `Queda poco espacio en el disco${diskText(d)}`,
  disk_critical: (d) => `El disco está casi lleno${diskText(d)}`,
  disk_normal: (d) => `El espacio en disco volvió a la normalidad${diskText(d)}`,
  recording_paused: (d) => `Detuvo la grabación local porque el disco está casi lleno${diskText(d)}`,
  recording_resumed: (d) => `Reanudó la grabación local${diskText(d)}`,
  logout: (d) => `Cerró la sesión${d.client === 'desktop' ? ' de la aplicación de escritorio' : ''}`,
  password_changed: (d) => `Cambió su propia contraseña${d.username ? ` (usuario ${q(d.username)})` : ''}`,
  password_change_failed: () => 'Intentó cambiar su contraseña, pero la contraseña actual era incorrecta',
  password_reset: (d) => `Restableció la contraseña del usuario ${q(d.target ?? d.username ?? `#${d.id}`)}; deberá cambiarla al ingresar`,
  user_created: (d) => `Creó el usuario ${q(d.username)} con ${Array.isArray(d.roles) && d.roles.length === 1 ? 'el rol' : 'los roles'} ${names(d.roles)}`,
  user_updated: (d) => {
    const ch = userChanges(d.before, d.after);
    return `Modificó al usuario ${q(d.after?.username ?? d.before?.username ?? `#${d.id}`)}${ch.length ? `: ${ch.join('; ')}` : ' (sin cambios visibles)'}`;
  },
  user_deleted: (d) => `Eliminó al usuario ${q(d.username ?? `#${d.id}`)}`,
  role_permissions_updated: (d) => {
    const ch = permsDiff(d.before, d.after);
    return `Cambió los permisos del rol ${q(d.role)}${ch.length ? `: ${ch.join('; ')}` : ' (sin cambios)'}`;
  },
  roles_migrated_v2: (d) => `El sistema dejó solo los roles Administrador, Supervisor y Operador${Array.isArray(d.removedRoles) && d.removedRoles.length ? `; se retiraron ${names(d.removedRoles)}` : ''}${Array.isArray(d.usersMoved) && d.usersMoved.length ? ` y se reasignaron ${d.usersMoved.length} usuario(s)` : ''}`,
  device_created: (d) => d.category === 'intercom' ? `Creó el intercomunicador ${q(d.name)} (extensión ${d.extension ?? '—'})` : `Creó el dispositivo ${q(d.name)} (${CATEGORY_TEXT[d.category] ?? d.category ?? 'genérico'}, usuario MQTT ${q(d.mqttUsername)})`,
  device_updated: (d) => `Modificó el dispositivo ${q(d.name ?? `#${d.id}`)}${d.mqttPasswordChanged ? ' y cambió su contraseña MQTT' : ''}`,
  device_deleted: (d) => `Eliminó el dispositivo ${q(d.name ?? `#${d.id}`)} (${CATEGORY_TEXT[d.category] ?? d.category ?? 'genérico'})`,
  device_command: (d) => `${upFirst(OUTPUT_ACTION_TEXT[d.action] ?? d.action)} la salida ${d.output} de ${q(d.name ?? `#${d.deviceId}`)}`,
  alarm_ack: (d) => `Reconoció la alarma del dispositivo ${q(d.name ?? `#${d.deviceId}`)} (estado ${STATUS_TEXT[d.status] ?? d.status ?? 'desconocido'})`,
  device_group_create: (d) => `Creó el grupo de dispositivos ${q(d.name)}`,
  device_group_rename: (d) => `Renombró el grupo de dispositivos ${q(d.from)} a ${q(d.to)}`,
  device_group_delete: (d) => {
    const n = (Number(d.devices) || 0) + (Number(d.cameras) || 0);
    return `Eliminó el grupo de dispositivos ${q(d.name ?? `#${d.id}`)}${n ? `; ${n} elemento(s) quedaron sin grupo` : ''}`;
  },
  device_group_move: (d) => {
    const all = [...(Array.isArray(d.devices) ? d.devices : []), ...(Array.isArray(d.cameras) ? d.cameras : [])];
    const shown = all.slice(0, 5).map(q).join(', ');
    return `Movió ${all.length} elemento(s) al grupo ${d.group ? q(d.group) : '«Sin grupo»'}${all.length ? `: ${shown}${all.length > 5 ? ` y ${all.length - 5} más` : ''}` : ''}`;
  },
  door_open: (d) => `Abrió la puerta de ${q(d.name)}${has(d.output) ? ` (salida ${d.output})` : ''}${d.via === 'intercom_call' ? ' desde llamada de intercomunicador' : ''}`,
  door_release: (d) => `Liberó la puerta de ${q(d.name)} (salida ${d.output})`,
  door_lock: (d) => `Bloqueó la puerta de ${q(d.name)} (salida ${d.output})`,
  door_normal: (d) => `Devolvió la puerta de ${q(d.name)} al modo normal (salida ${d.output})`,
  alarm_created: (d) => `Creó la alarma ${q(d.name)} (activación ${TRIGGER_TEXT[d.triggerType] ?? d.triggerType ?? 'manual'})`,
  alarm_updated: (d) => `Modificó la alarma ${q(d.name)}${d.enabled === false ? ' y la dejó deshabilitada' : ''} (activación ${TRIGGER_TEXT[d.triggerType] ?? d.triggerType ?? 'manual'})`,
  alarm_deleted: (d) => `Eliminó la alarma ${q(d.name ?? `#${d.id}`)}`,
  alarm_activated: (d) => `Se activó la alarma ${q(d.name ?? `#${d.alarmId}`)} (origen: ${SOURCE_TEXT[d.source] ?? d.source ?? 'desconocido'}${d.by && d.by !== d.source ? `, por ${d.by}` : ''}${d.detail && d.detail !== d.by ? `; ${d.detail}` : ''})`,
  alarm_event_ack: (d, ctx) => `Reconoció la alarma ${q(ctx?.alarmName?.(d.alarmId) ?? `#${d.alarmId}`)} (evento #${d.eventId})`,
  alarm_event_closed: (d, ctx) =>
    `Cerró la alarma ${q(ctx?.alarmName?.(d.alarmId) ?? `#${d.alarmId}`)} (evento #${d.eventId})${d.incomplete ? ` sin completar el protocolo${d.reason ? `: ${d.reason}` : ''}` : ''}`,
  alarm_manual_trigger: (d, ctx) =>
    `Activó manualmente la alarma ${q(d.name ?? ctx?.alarmName?.(d.alarmId) ?? `#${d.alarmId}`)} (evento #${d.eventId})${d.comment ? `: ${d.comment}` : ''}`,
  alarm_event_status: (d, ctx) => {
    const st = (k) => INCIDENT_STATUS_TEXT[k] ?? k ?? '—';
    const name = q(ctx?.alarmName?.(d.alarmId) ?? `#${d.alarmId}`);
    return `Cambió el incidente #${d.eventId} de la alarma ${name} de ${q(st(d.from))} a ${q(st(d.to))}${d.holdMinutes ? ` por ${d.holdMinutes} min` : ''}${d.forced ? ' (forzado)' : ''}${d.reason ? `; motivo: ${d.reason}` : ''}`;
  },
  alarm_event_owner: (d) => {
    const text = {
      take: `Tomó el incidente #${d.eventId}`,
      take_override: `Tomó el incidente #${d.eventId} de ${d.from ?? 'otro operador'} sin consentimiento`,
      take_request: `Pidió tomar el incidente #${d.eventId} de ${d.from ?? 'otro operador'}`,
      release: `Liberó el incidente #${d.eventId}`,
      forward: `Reenvió el incidente #${d.eventId} a ${d.to ?? '—'}`,
      transfer: `Transfirió el incidente #${d.eventId} a ${d.to ?? 'un rol'}`,
      transfer_request: `Ofreció transferir el incidente #${d.eventId} a ${d.to ?? '—'}, a la espera de su consentimiento`,
      auto_assign: `El sistema asignó el incidente #${d.eventId} a ${d.to ?? '—'}`,
    };
    return text[d.op] ?? `Cambió la propiedad del incidente #${d.eventId}`;
  },
  alarm_event_link: (d) => `${d.op === 'unlink' ? 'Desvinculó' : 'Vinculó'} el incidente #${d.eventId} ${d.op === 'unlink' ? 'del' : 'con el'} incidente #${d.otherId}`,
  alarm_event_reminder: (d) =>
    d.op === 'remove' ? `Quitó el recordatorio del incidente #${d.eventId}` : `Programó un recordatorio (${REMINDER_TEXT[d.mode] ?? d.mode ?? '—'}) en el incidente #${d.eventId}`,
  alarm_event_export: (d) => `Exportó el incidente #${d.eventId} (${String(d.format ?? '').toUpperCase()})${d.to === 'disk' ? ' a la carpeta de exportaciones' : ''}`,
  operator_profile_changed: (d) => `${{ created: 'Creó', updated: 'Modificó', deleted: 'Eliminó' }[d.op] ?? 'Cambió'} el perfil de operador ${q(d.name ?? `#${d.id}`)}`,
  operator_changed: (d) =>
    `${d.self ? 'Cambió su disponibilidad y perfiles' : `Cambió la disponibilidad y los perfiles de ${q(d.username ?? `#${d.userId}`)}`}: ${d.available === false ? 'no disponible' : 'disponible'}, ${d.profiles ?? 0} perfil(es)`,
  incident_state_changed: (d) => `${{ created: 'Creó', updated: 'Modificó', deleted: 'Eliminó' }[d.op] ?? 'Cambió'} el estado de incidente ${q(d.name ?? d.key)}`,
  alarm_category_changed: (d) => `${{ created: 'Creó', updated: 'Modificó', deleted: 'Eliminó' }[d.op] ?? 'Cambió'} la categoría de alarma ${q(d.name ?? `#${d.id}`)}`,
  role_privileges_updated: (d) => {
    const b = new Set(d.before ?? []);
    const a = new Set(d.after ?? []);
    const name = (k) => PRIVILEGE_NAME[k] ?? k;
    const ch = [...[...a].filter((k) => !b.has(k)).map((k) => `+ ${name(k)}`), ...[...b].filter((k) => !a.has(k)).map((k) => `- ${name(k)}`)];
    return `Cambió los privilegios del rol ${q(d.role)}${ch.length ? `: ${ch.join('; ')}` : ' (sin cambios)'}`;
  },
  alarm_priority_change: (d, ctx) =>
    d.source === 'protocolo'
      ? `La prioridad de la alarma ${q(d.name ?? ctx?.alarmName?.(d.alarmId) ?? `#${d.alarmId}`)} pasó de ${prio(d.from)} a ${prio(d.to)} por el protocolo${d.node ? ` (paso ${q(d.node)})` : ''}`
      : `Cambió la prioridad de la alarma ${q(d.name ?? ctx?.alarmName?.(d.alarmId) ?? `#${d.alarmId}`)} de ${prio(d.from)} a ${prio(d.to)}`,
  incident_advance: (d) =>
    d.type === 'decision' || d.type === 'question'
      ? `Respondió ${d.answer ?? (d.result === 'yes' ? 'Sí' : d.result === 'no' ? 'No' : d.result)} a la pregunta ${q(d.text)} de la incidencia ${q(d.title ?? `#${d.incidentId}`)}${d.note ? ` (nota: ${d.note})` : ''}`
      : d.type === 'input'
        ? `Registró ${q(d.value ?? '')} en el paso ${q(d.text)} de la incidencia ${q(d.title ?? `#${d.incidentId}`)}${d.note ? ` (nota: ${d.note})` : ''}`
        : `Marcó como hecho el paso ${q(d.text)} de la incidencia ${q(d.title ?? `#${d.incidentId}`)}${d.note ? ` (nota: ${d.note})` : ''}`,
  incident_back: (d) => `Volvió al paso ${q(d.text)} de la incidencia ${q(d.title ?? `#${d.incidentId}`)} (desde ${q(d.from)})`,
  incident_comment: (d) => `Comentó en la incidencia ${q(d.title ?? `#${d.incidentId}`)}: ${d.note}`,
  incident_auto_action: (d) =>
    `El protocolo ejecutó ${q(d.text)} en la incidencia ${q(d.title ?? `#${d.incidentId}`)}: ${d.result === 'ok' ? 'correcto' : `error${d.error ? ` (${d.error})` : ''}`}`,
  incident_escalation: (d) =>
    `Escalamiento del paso ${q(d.text)} de la incidencia ${q(d.title ?? `#${d.incidentId}`)} tras ${d.minutes} min: ${d.do === 'priority' ? `prioridad ${d.priority}` : 'notificación'}`,
  incident_skip: (d) => `Omitió el paso ${q(d.text)} de la incidencia ${q(d.title ?? `#${d.incidentId}`)}: ${d.reason}`,
  protocol_duplicated: (d) => `Duplicó el protocolo ${q(d.sourceName ?? `#${d.sourceId}`)} como ${q(d.name)}`,
  protocol_created: (d) => `Creó el protocolo ${q(d.name)} con ${d.steps ?? 0} paso(s)`,
  protocol_updated: (d) => `Modificó el protocolo ${q(d.name)} (${d.steps ?? 0} paso(s))`,
  protocol_deleted: (d) => `Eliminó el protocolo ${q(d.name ?? `#${d.id}`)}`,
  incident_opened: (d) => `Abrió la incidencia ${q(d.title)}${d.by ? ` (por ${d.by})` : ''}`,
  incident_step: (d) => `${d.done ? 'Marcó como hecho' : 'Desmarcó'} un paso de la incidencia #${d.incidentId}`,
  incident_closed: (d) => `Cerró la incidencia ${q(d.title ?? `#${d.id}`)}${d.incomplete ? ` sin completar el protocolo${d.reason ? `: ${d.reason}` : ''}` : ''}`,
  automation_created: (d) => `Creó la automatización ${q(d.name)} (activación ${TRIGGER_TEXT[d.triggerType] ?? d.triggerType ?? ''})`,
  automation_updated: (d) => `Modificó la automatización ${q(d.name)}${d.enabled === false ? ' y la dejó deshabilitada' : ''}`,
  automation_deleted: (d) => `Eliminó la automatización ${q(d.name ?? `#${d.id}`)}`,
  automation_run: (d) => `Se ejecutó la automatización ${q(d.name)}${d.trigger ? ` por ${d.trigger}` : ''}${d.result ? `: ${d.result}` : ''}`,
  automation_skipped: (d) => `Se omitió la automatización ${q(d.name)}${d.reason ? `: ${d.reason}` : ''}`,
  camera_created: (d) => `Agregó la cámara ${q(d.name)} (${d.host}${d.port ? `:${d.port}` : ''})`,
  camera_updated: (d) => `Modificó la cámara ${q(d.name)} (${d.host}${d.port ? `:${d.port}` : ''})${d.passwordChanged ? ' y cambió su contraseña' : ''}`,
  video_settings_updated: (d) =>
    [
      d.quickStart === undefined ? null : `${d.quickStart ? 'Activó' : 'Desactivó'} el inicio rápido de video (calidad SD siempre conectada)`,
      d.centralNvr === undefined ? null : `${d.centralNvr ? 'Activó' : 'Desactivó'} la grabación en el servidor de las cámaras sin nodo NVR`,
      d.convertVideo === undefined ? null : `${d.convertVideo ? 'Activó' : 'Desactivó'} la conversión del video H.265 para los equipos que no lo admiten`,
    ].filter(Boolean).join('. '),
  camera_deleted: (d) => `Eliminó la cámara ${q(d.name ?? `#${d.id}`)}`,
  camera_probed: (d) => `Verificó la conexión con la cámara ${q(d.name)}${d.profiles != null ? ` (${d.profiles} perfil(es) de video)` : ''}${d.subError ? `; la segunda calidad no está disponible: ${d.subError}` : ''}`,
  camera_probe_failed: (d) => `No se pudo verificar la cámara ${q(d.name)}${d.error ? `: ${d.error}` : ''}`,
  camera_detected: (d) => `Detectó automáticamente los streams de la cámara ${q(d.name)} (${d.method === 'onvif' ? 'ONVIF' : 'RTSP'}, ${d.streams ?? 0} stream(s)${d.ptz ? ', con PTZ' : ''})`,
  camera_ptz_session: (d) => `Comenzó a controlar la cámara PTZ ${q(d.name)}`,
  camera_ptz_preset_set: (d) => `Guardó la posición PTZ ${q(d.preset)} en la cámara ${q(d.name)}`,
  camera_ptz_preset_removed: (d) => `Eliminó la posición PTZ ${q(d.preset)} de la cámara ${q(d.name)}`,
  nvr_created: (d) => `Agregó el NVR ${q(d.name)} (${d.host}${d.agentPort ? `:${d.agentPort}` : ''})`,
  nvr_updated: (d) => `Modificó el NVR ${q(d.name ?? `#${d.id}`)}${d.keyChanged ? ' y cambió su clave de emparejamiento' : ''}`,
  nvr_deleted: (d) => `Eliminó el NVR ${q(d.name ?? `#${d.id}`)}${d.cameras ? ` (${d.cameras} cámara(s) volvieron al servidor local)` : ''}`,
  nvr_cameras_assigned: (d) => `Asignó cámaras al NVR ${q(d.name ?? `#${d.id}`)}: ${d.added ?? 0} agregada(s), ${d.removed ?? 0} quitada(s)${d.overCapacity ? ' (supera la capacidad configurada)' : ''}`,
  nvr_cameras_taken: (d) => `El NVR ${q(d.name ?? `#${d.id}`)} comenzó a grabar ${d.cameras ?? 0} cámara(s) que grababa el servidor${d.left ? `; ${d.left} siguen en el servidor` : ''}`,
  playback_viewed: (d) => `Vio la grabación de la cámara ${q(d.name ?? `#${d.id}`)}${d.start ? ` desde ${d.start}` : ''}${d.durationSec ? ` (${d.durationSec} s)` : ''}`,
  clip_downloaded: (d) => `Descargó un clip de la cámara ${q(d.name ?? `#${d.id}`)}${d.start ? ` desde ${d.start}` : ''}${d.durationSec ? ` (${d.durationSec} s)` : ''}`,
  map_created: (d) => `Creó el mapa ${q(d.name)}${d.width ? ` (${d.width}×${d.height} px)` : ''}`,
  map_updated: (d) => `Modificó el mapa ${q(d.name)}${d.renamed ? ' (cambió el nombre)' : ''}${d.imageReplaced ? ' y reemplazó el plano' : ''}`,
  map_deleted: (d) => `Eliminó el mapa ${q(d.name ?? `#${d.id}`)}`,
  map_items_updated: (d) => `Guardó los elementos del mapa ${q(d.name)}: ${d.items ?? 0} elemento(s)${d.removed ? `, ${d.removed} retirado(s)` : ''}`,
  company_created: (d) => `Creó la empresa ${q(d.name)}${d.number != null ? ` (N° ${d.number})` : ''}`,
  company_updated: (d) => `Modificó la empresa ${q(d.name)}`,
  company_deleted: (d) => `Eliminó la empresa ${q(d.name ?? `#${d.id}`)}`,
  department_created: (d) => `Creó el departamento ${q(d.name)}`,
  department_updated: (d) => `Modificó el departamento ${q(d.name)}`,
  department_deleted: (d) => `Eliminó el departamento ${q(d.name ?? `#${d.id}`)}`,
  zone_created: (d) => `Creó la zona ${d.number != null ? `${d.number} ` : ''}${q(d.name)}`,
  zone_updated: (d) => `Modificó la zona ${d.number != null ? `${d.number} ` : ''}${q(d.name)}`,
  zone_deleted: (d) => `Eliminó la zona ${d.number != null ? `${d.number} ` : ''}${q(d.name ?? `#${d.id}`)}`,
  desfire_backup_exported: (d) => `Exportó un respaldo cifrado de los perfiles DESFire (${d.profiles ?? 0} perfil(es))`,
  desfire_backup_imported: (d) => `Importó un respaldo de perfiles DESFire: ${names(d.profiles)}`,
  desfire_profile_created: (d) => `Creó el perfil DESFire ${q(d.name)}`,
  desfire_profile_updated: (d) => `Modificó el perfil DESFire ${q(d.name)}${d.revision ? ` (revisión ${d.revision})` : ''}${d.keysChanged ? ' y cambió sus claves' : ''}`,
  desfire_profile_deleted: (d) => `Eliminó el perfil DESFire ${q(d.name ?? `#${d.id}`)}`,
  desfire_profile_activated: (d) => `Activó el perfil DESFire ${q(d.name)}`,
  desfire_profiles_comm_full: (d) => `El sistema actualizó la configuración de ${Array.isArray(d.profiles) ? d.profiles.length : 'varios'} perfil(es) DESFire`,
  desfire_key_revealed: (d) => `Reveló la clave ${SLOT_TEXT[d.slot] ?? d.slot} del perfil DESFire ${q(d.profile ?? `#${d.profileId}`)}`,
  desfire_key_reveal_denied: (d) => `Intentó revelar la clave ${SLOT_TEXT[d.slot] ?? d.slot} del perfil DESFire #${d.profileId} con una contraseña incorrecta`,
  credential_created: (d) => `Creó la credencial N° ${d.number}${d.name ? ` de ${q(d.name)}` : ''}`,
  credential_updated: (d, ctx) => `Modificó la credencial ${cred(d, ctx)}${d.cardChanged ? '; los datos de la tarjeta cambiaron y debe regrabarse' : ''}`,
  credential_deleted: (d, ctx) => `Eliminó la credencial ${cred(d, ctx)}`,
  credential_photo_set: (d, ctx) => `Actualizó la foto de la credencial ${cred(d, ctx)}`,
  credential_photo_delete: (d, ctx) => `Eliminó la foto de la credencial ${cred(d, ctx)}`,
  credential_reactivated: (d, ctx) => `Reactivó la credencial ${cred(d, ctx)}`,
  credential_revoked: (d, ctx) => `Revocó la credencial ${cred(d, ctx)}${d.wipeCard === false ? ' (sin borrar la tarjeta)' : ''}`,
  credential_card_reassigned: (d, ctx) => `La tarjeta de la credencial ${cred({ id: d.id }, ctx)} pasó a la credencial ${cred({ id: d.newCredential }, ctx)}`,
  credential_print: (d) => {
    const nums = Array.isArray(d.numbers) ? d.numbers.map(String) : [];
    const n = Number.isInteger(d.count) ? d.count : nums.length;
    const shown = nums.slice(0, 12).join(', ');
    const rest = nums.length > 12 ? `, y ${nums.length - 12} más` : '';
    return `Imprimió ${n} ${n === 1 ? 'credencial' : 'credenciales'} (${PRINT_FORMAT_TEXT[d.format] ?? 'impresión'}, ${d.duplex ? 'con dorso' : 'sin dorso'})${shown ? `: ${shown}${rest}` : ''}`;
  },
  credential_print_settings: (d) => (has(d.contact) ? `Cambió el contacto de devolución impreso en el dorso de las credenciales a ${q(d.contact)}` : 'Quitó el contacto de devolución impreso en el dorso de las credenciales'),
  credential_burn: (d, ctx) => `Grabación ${outcome(d)} de la credencial ${cred(d, ctx)} en ${q(d.encoder ?? 'lector')}${d.result !== 'ok' && d.step ? ` (falló en: ${STEP_TEXT[d.step] ?? d.step})` : ''}`,
  credential_revoke_card: (d, ctx) => `Borrado ${outcome(d)} de la tarjeta de la credencial ${cred(d, ctx)} en ${q(d.encoder ?? 'lector')}${d.result !== 'ok' && d.step ? ` (falló en: ${STEP_TEXT[d.step] ?? d.step})` : ''}`,
  card_read: (d) => `Lectura ${outcome(d)} de una tarjeta en ${q(d.encoder ?? 'lector')}${d.credential != null ? ` (credencial N° ${pad6(d.credential)})` : ''}${d.result !== 'ok' && d.reason ? `: ${d.reason}` : ''}`,
  license_demo_started: (d) => `Se inició la licencia de demostración de ${d.days ?? 90} días${d.expiresAt ? ` (vence el ${fmtDateOnly(String(d.expiresAt).slice(0, 10))})` : ''}`,
  license_uploaded: (d) => `Cargó el archivo de licencia ${q(d.fileName ?? '')}${has(d.number) ? ` (N° ${d.number}${has(d.client) ? `, ${d.client}` : ''}; ${has(d.expiresOn) ? `vence el ${fmtDateOnly(d.expiresOn)}` : 'sin vencimiento'}; módulos: ${names(d.modules)})` : ''}`,
  license_request_created: (d) => `Generó una solicitud de licencia${has(d.requestId) ? ` (${d.requestId})` : ''}${has(d.client) ? ` para ${q(d.client)}` : ''}`,
  license_rejected: (d) => `${d.stored ? 'El archivo de licencia guardado no es válido' : 'Se rechazó el archivo de licencia'} ${q(d.fileName)}${has(d.reason) ? `: ${d.reason}` : ''}`,
  license_machine_mismatch: (d) => `El equipo no coincide con el de la licencia${has(d.number) ? ` N° ${d.number}` : ''}; hay ${d.graceDays ?? 15} días de gracia`,
  license_removed: (d) => `Quitó la licencia cargada${d.fileName ? ` (archivo ${q(d.fileName)})` : ''}; OmniGuard queda bloqueado`,
  telephony_settings: (d) => `Modificó la configuración de telefonía${d.enabled === true ? ' (telefonía habilitada)' : d.enabled === false ? ' (telefonía deshabilitada)' : ''}`,
  sip_secret_regenerated: (d) => `${d.manual ? 'Cambió' : 'Regeneró'} la contraseña SIP del intercomunicador ${q(d.name ?? `#${d.deviceId}`)}`,
  call_rejected_unknown: (d) => `Llamada rechazada de origen desconocido${has(d.endpoint) ? ` (origen ${d.endpoint})` : ''}`,
  sound_uploaded: (d) => `Cargó el audio de megafonía ${q(d.name)}`,
  sound_deleted: (d) => `Eliminó el audio de megafonía ${q(d.name ?? `#${d.id}`)}`,
  page_played: (d) => `Reprodujo el audio ${q(d.sound)} en zonas: ${names(d.zones)}`,
  modules_updated: (d) => {
    const ch = [d.enabled?.length ? `activó ${names(d.enabled)}` : '', d.disabled?.length ? `desactivó ${names(d.disabled)}` : ''].filter(Boolean);
    const head = d.source === 'installer' ? 'El instalador' : 'Cambió los módulos:';
    return ch.length ? `${head} ${ch.join(' y ')}` : 'Guardó los módulos sin cambios';
  },
  report_export: (d) => {
    const title = REPORT_TITLES[d.type] ?? d.type;
    const fmt = FORMAT_TEXT[d.format] ?? d.format;
    const extra = d.summary || dateRange(d.filters);
    return `${d.format === 'json' ? 'Consultó' : 'Exportó'} el informe de ${title}${d.format === 'json' ? '' : ` en ${fmt}`}${extra ? ` (${extra})` : ''}`;
  },
};

export const KNOWN_ACTIONS = Object.keys(ACTION_TEXT);

/** Texto corto de la acción ("Inicio de sesión"). Acciones desconocidas: palabras con mayúscula inicial. */
export function describeAction(action) {
  if (ACTION_TEXT[action]) return ACTION_TEXT[action];
  const words = String(action ?? '').split(/[_\s]+/).filter(Boolean);
  return words.map((w) => upFirst(w.toLowerCase())).join(' ') || '—';
}

function parseDetail(raw) {
  if (raw == null || raw === '') return { obj: null, str: null };
  if (typeof raw === 'object') return { obj: raw, str: null };
  const s = String(raw);
  if (/^\s*[{[]/.test(s)) {
    try {
      const v = JSON.parse(s);
      if (v && typeof v === 'object') return { obj: v, str: null };
    } catch {
      /* texto libre */
    }
  }
  return { obj: null, str: s };
}

/** Frase del detalle. `raw`: texto guardado en audit_log.detail (JSON o texto). */
export function describeDetail(action, raw, ctx = null) {
  const { obj, str } = parseDetail(raw);
  const fn = DETAIL[action];
  if (fn) {
    try {
      if (obj && !Array.isArray(obj)) return fn(obj, ctx);
      if (!obj && (!str || action === 'password_change_failed')) return fn({}, ctx);
    } catch {
      /* cae al texto genérico */
    }
  }
  if (str) return upFirst(str);
  if (obj) return Array.isArray(obj) ? humanValue(obj) : pairs(obj);
  return '';
}

/** { action, detail } legibles para una fila de audit_log. */
export function describeAudit(row, ctx = null) {
  return { actionText: describeAction(row.action), detailText: describeDetail(row.action, row.detail, ctx) };
}
