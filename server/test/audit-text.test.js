// Textos legibles de auditoría: toda acción auditada por el servidor tiene texto propio y nunca se muestra JSON crudo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACTION_TEXT, KNOWN_ACTIONS, describeAction, describeDetail, describeAudit } from '../src/auditText.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(here, '../src');

// Lista fija de las acciones que el servidor registra con audit(...) (grep de `audit(` en server/src).
const ALL_ACTIONS = [
  'totp_enabled', 'totp_disabled', 'totp_reset', 'totp_failed', 'totp_recovery_used', 'totp_codes_regenerated', 'totp_policy_changed',
  'tls_ca_created', 'tls_cert_renewed', 'tls_custom_installed', 'tls_custom_removed', 'tls_redirect_changed',
  'login_throttled', 'backup_settings_updated', 'backup_created', 'backup_failed', 'backup_downloaded', 'pre_update_backup_failed',
  'disk_warning', 'disk_critical', 'disk_normal', 'recording_paused', 'recording_resumed',
  'login_ok', 'login_failed', 'logout', 'password_changed', 'password_change_failed', 'password_reset',
  'user_created', 'user_updated', 'user_deleted', 'role_permissions_updated', 'roles_migrated_v2',
  'device_created', 'device_updated', 'device_deleted', 'device_command', 'alarm_ack',
  'device_group_create', 'device_group_rename', 'device_group_delete', 'device_group_move',
  'door_open', 'door_release', 'door_lock', 'door_normal',
  'alarm_created', 'alarm_updated', 'alarm_deleted', 'alarm_activated', 'alarm_event_ack', 'alarm_event_closed',
  'alarm_priority_change', 'alarm_manual_trigger', 'alarm_event_status', 'alarm_event_owner', 'alarm_event_link', 'alarm_event_reminder',
  'incident_state_changed', 'alarm_category_changed', 'role_privileges_updated', 'incident_advance', 'incident_back', 'incident_comment', 'incident_auto_action', 'incident_escalation', 'incident_skip', 'protocol_duplicated',
  'protocol_created', 'protocol_updated', 'protocol_deleted', 'incident_opened', 'incident_step', 'incident_closed',
  'automation_created', 'automation_updated', 'automation_deleted', 'automation_run', 'automation_skipped',
  'camera_created', 'camera_updated', 'camera_deleted', 'video_settings_updated', 'camera_probed', 'camera_probe_failed',
  'camera_detected', 'camera_ptz_session', 'camera_ptz_preset_set', 'camera_ptz_preset_removed',
  'map_created', 'map_updated', 'map_deleted', 'map_items_updated',
  'company_created', 'company_updated', 'company_deleted', 'department_created', 'department_updated', 'department_deleted',
  'zone_created', 'zone_updated', 'zone_deleted',
  'desfire_backup_exported', 'desfire_backup_imported', 'desfire_profile_created', 'desfire_profile_updated', 'desfire_profile_deleted',
  'desfire_profile_activated', 'desfire_profiles_comm_full', 'desfire_key_revealed', 'desfire_key_reveal_denied',
  'credential_created', 'credential_updated', 'credential_deleted', 'credential_photo_set', 'credential_photo_delete',
  'credential_reactivated', 'credential_revoked', 'credential_card_reassigned', 'credential_burn', 'credential_revoke_card',
  'credential_print', 'credential_print_settings',
  'card_read', 'license_demo_started', 'license_uploaded', 'license_removed', 'license_request_created', 'license_rejected', 'license_machine_mismatch', 'report_export',
  'alarm_event_export', 'operator_profile_changed', 'operator_changed',
  'telephony_settings', 'modules_updated', 'sip_secret_regenerated', 'call_rejected_unknown', 'sound_uploaded', 'sound_deleted', 'page_played',
  'nvr_created', 'nvr_updated', 'nvr_deleted', 'nvr_cameras_assigned', 'nvr_cameras_taken', 'playback_viewed', 'clip_downloaded',
];

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
}

test('toda acción auditada en el código fuente está en la lista fija y tiene texto propio', () => {
  const found = new Set();
  for (const f of walk(SRC)) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\baudit\(\s*[^,()]+,\s*'([a-z0-9_]+)'/g)) found.add(m[1]);
  }
  assert.ok(found.size > 50, `se esperaban muchas acciones, hay ${found.size}`);
  for (const a of found) assert.ok(ALL_ACTIONS.includes(a), `acción nueva sin registrar en la lista del test: ${a}`);
  for (const a of ALL_ACTIONS) {
    assert.ok(ACTION_TEXT[a], `sin texto de acción: ${a}`);
    assert.notEqual(describeAction(a), a, a);
    assert.ok(!/_/.test(describeAction(a)), a);
  }
  assert.deepEqual([...KNOWN_ACTIONS].sort(), [...ALL_ACTIONS].sort(), 'ACTION_TEXT y la lista fija deben coincidir');
});

const SAMPLES = {
  login_throttled: { username: 'ana', ip: '10.0.0.5', seconds: 2 }, backup_settings_updated: { changed: ['password'], dir: 'D:/r', time: '03:00', enabled: true },
  backup_created: { file: 'omniguard-respaldo-x.ogbak', size: 10, kind: 'manual' }, backup_failed: { kind: 'diario', error: 'sin espacio' },
  backup_downloaded: { file: 'omniguard-respaldo-x.ogbak' }, pre_update_backup_failed: { error: 'sin espacio' },
  disk_warning: { free: 1e9 }, disk_critical: { free: 1e9 }, disk_normal: { free: 9e10 }, recording_paused: { free: 1e9 }, recording_resumed: { free: 9e10 },
  login_ok: { username: 'admin', ip: '10.0.0.5' }, login_failed: { username: 'x', ip: '10.0.0.5' }, logout: {},
  password_changed: { username: 'admin' }, password_reset: { id: 2, username: 'ana', target: 'ana' },
  user_created: { id: 2, username: 'ana', roles: ['Operador'] },
  user_updated: { id: 2, before: { username: 'ana', roles: ['Operador'], active: true }, after: { username: 'ana', roles: ['Supervisor'], active: false } },
  user_deleted: { id: 2, username: 'ana' },
  role_permissions_updated: { role: 'Supervisor', before: { reports: 'none' }, after: { reports: 'read' } },
  roles_migrated_v2: { removedRoles: ['Visor'], usersMoved: [] },
  device_created: { id: 1, name: 'Lector', mqttUsername: 'l1', category: 'access' }, device_updated: { id: 1, name: 'Lector', mqttPasswordChanged: false },
  device_deleted: { id: 1, name: 'Lector', category: 'access' }, device_command: { deviceId: 1, name: 'Lector', output: 1, action: 'pulse' },
  alarm_ack: { deviceId: 1, name: 'Lector', status: 'alarm' },
  device_group_create: { id: 1, name: 'Planta baja' }, device_group_rename: { id: 1, from: 'Planta baja', to: 'Piso 1' },
  device_group_delete: { id: 1, name: 'Piso 1', devices: 2, cameras: 1 },
  device_group_move: { groupId: 1, group: 'Piso 1', devices: ['Lector'], cameras: ['Cam'] },
  door_open: { deviceId: 1, name: 'Lector', output: 1 }, door_release: { deviceId: 1, name: 'Lector', output: 1 },
  door_lock: { deviceId: 1, name: 'Lector', output: 1 }, door_normal: { deviceId: 1, name: 'Lector', output: 1 },
  alarm_created: { id: 1, name: 'Intrusión', triggerType: 'manual' }, alarm_updated: { id: 1, name: 'Intrusión', enabled: true, triggerType: 'manual' },
  alarm_deleted: { id: 1, name: 'Intrusión' }, alarm_activated: { eventId: 1, alarmId: 1, name: 'Intrusión', source: 'manual', by: 'admin', detail: null },
  alarm_event_ack: { eventId: 1, alarmId: 1 }, alarm_event_closed: { eventId: 1, alarmId: 1 },
  alarm_priority_change: { eventId: 1, alarmId: 1, from: 3, to: 5, source: 'usuario', by: 'admin' },
  alarm_manual_trigger: { eventId: 3, alarmId: 1, name: 'Intrusión', by: 'ana', comment: 'Visto desde la cámara 2' },
  alarm_event_status: { eventId: 3, alarmId: 1, from: 'in_progress', to: 'on_hold', by: 'ana', holdMinutes: 30, reason: 'Espera a bomberos' },
  alarm_event_owner: { eventId: 3, alarmId: 1, op: 'transfer', by: 'ana', from: 'ana', to: 'luis' },
  alarm_event_link: { eventId: 3, otherId: 4, op: 'link', by: 'ana' },
  alarm_event_reminder: { eventId: 3, alarmId: 1, op: 'set', mode: 'daily', by: 'ana' },
  incident_state_changed: { op: 'created', key: 'esperando_policia', name: 'Esperando a la policía' },
  alarm_category_changed: { op: 'updated', id: 2, name: 'Seguridad perimetral' },
  role_privileges_updated: { role: 'Operador', before: ['take'], after: ['take', 'hold'] },
  incident_advance: { incidentId: 1, title: 'Incendio', key: 'a1', type: 'decision', text: '¿Resuelto?', result: 'no' },
  incident_back: { incidentId: 1, title: 'Incendio', key: 'a1', text: 'Revisar', from: 'Llamar' },
  incident_comment: { incidentId: 1, title: 'Incendio', note: 'Llegó bomberos' },
  incident_auto_action: { incidentId: 1, title: 'Incendio', key: 'x', text: 'Abrir puerta', action: 'door', result: 'error', error: 'sin conexión' },
  incident_skip: { incidentId: 1, title: 'Incendio', key: 'a1', text: 'Revisar', reason: 'No aplica' },
  incident_escalation: { incidentId: 1, title: 'Incendio', key: 'a1', text: 'Revisar', do: 'priority', priority: 5, minutes: 5 },
  protocol_duplicated: { id: 2, name: 'Evacuación (copia)', sourceId: 1, sourceName: 'Evacuación' },
  protocol_created: { id: 1, name: 'Evacuación', steps: 3 }, protocol_updated: { id: 1, name: 'Evacuación', steps: 3 }, protocol_deleted: { id: 1, name: 'Evacuación' },
  incident_opened: { id: 1, protocolId: 1, title: 'Incendio', by: 'admin' }, incident_step: { incidentId: 1, stepId: 2, done: true }, incident_closed: { id: 1, title: 'Incendio' },
  automation_created: { id: 1, name: 'Auto', triggerType: 'device_status' }, automation_updated: { id: 1, name: 'Auto', enabled: false, triggerType: 'device_status' },
  automation_deleted: { id: 1, name: 'Auto' }, automation_run: { id: 1, name: 'Auto', trigger: 'alarma', result: 'alarma #1 activada' },
  automation_skipped: { id: 1, name: 'Auto', reason: 'profundidad máxima (posible bucle)' },
  camera_created: { id: 1, name: 'Cam', host: '10.0.0.9', port: 554 }, camera_updated: { id: 1, name: 'Cam', host: '10.0.0.9', port: 554, passwordChanged: true },
  camera_deleted: { id: 1, name: 'Cam' }, video_settings_updated: { quickStart: true }, camera_probed: { id: 1, name: 'Cam', profiles: 2 }, camera_probe_failed: { id: 1, name: 'Cam', error: 'timeout' },
  camera_detected: { id: 1, name: 'Cam', method: 'onvif', streams: 2, ptz: true }, camera_ptz_session: { id: 1, name: 'Cam' },
  camera_ptz_preset_set: { id: 1, name: 'Cam', preset: 'Entrada' }, camera_ptz_preset_removed: { id: 1, name: 'Cam', preset: 'Entrada' },
  map_created: { id: 1, name: 'Piso 1', width: 800, height: 600 }, map_updated: { id: 1, name: 'Piso 1', renamed: false, imageReplaced: true },
  map_deleted: { id: 1, name: 'Piso 1' }, map_items_updated: { id: 1, name: 'Piso 1', items: 4, removed: 1 },
  company_created: { id: 1, number: 1, name: 'ACME' }, company_updated: { id: 1, name: 'ACME' }, company_deleted: { id: 1, name: 'ACME' },
  department_created: { id: 1, companyId: 1, name: 'TI' }, department_updated: { id: 1, name: 'TI' }, department_deleted: { id: 1, name: 'TI' },
  zone_created: { id: 1, number: 2, name: 'Bodega' }, zone_updated: { id: 1, number: 2, name: 'Bodega' }, zone_deleted: { id: 1, number: 2, name: 'Bodega' },
  desfire_backup_exported: { profiles: 2 }, desfire_backup_imported: { profiles: ['Perfil A'] },
  desfire_profile_created: { id: 1, name: 'Perfil A' }, desfire_profile_updated: { id: 1, name: 'Perfil A', revision: 2, keysChanged: true },
  desfire_profile_deleted: { id: 1, name: 'Perfil A' }, desfire_profile_activated: { id: 1, name: 'Perfil A' }, desfire_profiles_comm_full: { profiles: ['A'] },
  desfire_key_revealed: { profileId: 1, profile: 'Perfil A', slot: 'read' }, desfire_key_reveal_denied: { profileId: 1, slot: 'read' },
  credential_created: { id: 1, number: '000001', name: 'Ana Prueba' }, credential_updated: { id: 1, status: 'active', cardChanged: true },
  credential_deleted: { id: 1, number: '000001' }, credential_photo_set: { id: 1 }, credential_photo_delete: { id: 1 }, credential_reactivated: { id: 1 },
  credential_revoked: { id: 1, wipeCard: false }, credential_card_reassigned: { id: 1, newCredential: 2 },
  credential_burn: { id: 1, encoder: 'Lector A', result: 'error', step: 'write' }, credential_revoke_card: { id: 1, encoder: 'Lector A', result: 'ok', step: null },
  credential_print: { count: 3, numbers: ['000001', '000002', '000004'], format: 'cr80', duplex: true },
  credential_print_settings: { contact: 'Recepción, +56 2 2345 6789' },
  card_read: { encoder: 'Lector A', result: 'ok', uid: '04AABB', credential: 3, reason: null },
  license_demo_started: { startedAt: '2026-12-01T00:00:00.000Z', expiresAt: '2027-03-01T00:00:00.000Z', days: 90 },
  license_uploaded: { fileName: 'a.lic', number: 'OG-2026-0001', client: 'ACME', expiresOn: '2027-12-24', modules: ['Informes'], sha256: 'ff' },
  license_removed: { number: 'OG-2026-0001', fileName: 'a.lic', sha256: 'ff' },
  license_request_created: { requestId: 'REQ-3F9A1C27', fileName: 'x.req', client: 'ACME' },
  license_rejected: { fileName: 'a.lic', code: 'BAD_SIGNATURE', reason: 'La firma de la licencia no es válida.' },
  license_machine_mismatch: { number: 'OG-2026-0001', graceDays: 15 },
  report_export: { type: 'access', format: 'csv', filters: { from: '2026-12-15' }, summary: '15-12-2026' },
  alarm_event_export: { eventId: 7, format: 'pdf', by: 'ana', to: 'download', file: 'incidente-7-20261219-1030.pdf' },
  operator_profile_changed: { op: 'created', id: 2, name: 'Perímetro' },
  operator_changed: { userId: 3, username: 'ana', available: false, profiles: 2, by: 'sup', self: false },
  modules_updated: { enabled: ['Informes'], disabled: ['Automatizaciones'] },
  telephony_settings: { changed: ['enabled', 'publicHost'], enabled: true }, sip_secret_regenerated: { deviceId: 4, name: 'Portería' },
  call_rejected_unknown: { endpoint: '9999', number: '9999', dialed: '1' }, sound_uploaded: { id: 2, name: 'Evacuación', durationMs: 4000 },
  sound_deleted: { id: 2, name: 'Evacuación' }, page_played: { sound: 'Evacuación', zones: ['Bodega', 'Patio'], repeat: 2 },
  nvr_created: { id: 1, name: 'NVR bodega', host: '10.0.0.20', agentPort: 9810 }, nvr_updated: { id: 1, name: 'NVR bodega', keyChanged: true },
  nvr_cameras_taken: { id: 1, name: 'NVR bodega', cameras: 6, left: 2 },
  nvr_deleted: { id: 1, name: 'NVR bodega', cameras: 3 }, nvr_cameras_assigned: { id: 1, name: 'NVR bodega', added: 4, removed: 1, overCapacity: false },
  totp_enabled: { username: 'ana' }, totp_disabled: { username: 'ana' }, totp_reset: { id: 3, username: 'ana', target: 'ana', via: 'consola' },
  totp_failed: { username: 'ana', ip: '10.0.0.2' }, totp_recovery_used: { username: 'ana', ip: '10.0.0.2', left: 9 }, totp_codes_regenerated: { username: 'ana' },
  totp_policy_changed: { roles: ['Administrador'] }, tls_ca_created: { name: 'OmniGuard CA pc', notAfter: '2036-01-01T00:00:00.000Z' },
  tls_cert_renewed: { reason: 'nombres', names: ['pc'] }, tls_custom_installed: { format: 'pem', names: ['seguridad.lan'] }, tls_custom_removed: {},
  tls_redirect_changed: { enabled: true },
  playback_viewed: { id: 5, name: 'Cam', start: '2026-12-20T10:00:00.000Z', durationSec: 600 }, clip_downloaded: { id: 5, name: 'Cam', start: '2026-12-20T10:00:00.000Z', durationSec: 120 },
};

test('cada acción produce una frase legible (sin JSON, llaves ni "undefined")', () => {
  for (const a of ALL_ACTIONS) {
    const sample = a === 'password_change_failed' ? 'contraseña actual incorrecta' : (SAMPLES[a] ?? assert.fail(`falta muestra para ${a}`));
    const t = describeDetail(a, typeof sample === 'string' ? sample : JSON.stringify(sample));
    assert.ok(t.length > 5 || a === 'logout', `${a}: texto vacío`);
    assert.ok(!/[{}[\]]|undefined|null|\[object/.test(t), `${a}: ${t}`);
    // Con detalle vacío tampoco debe fallar ni mostrar llaves.
    const empty = describeDetail(a, null);
    assert.ok(!/[{}]/.test(empty), `${a} (vacío): ${empty}`);
  }
});

test('ejemplos de frases', () => {
  assert.equal(describeAction('login_ok'), 'Inicio de sesión');
  assert.equal(describeAction('door_release'), 'Puerta liberada');
  assert.equal(describeAction('credential_burn'), 'Credencial grabada');
  assert.equal(describeAction('credential_photo_set'), 'Foto de credencial actualizada');
  assert.equal(describeAction('report_export'), 'Informe exportado');
  assert.equal(describeDetail('door_release', JSON.stringify({ deviceId: 1, name: 'Prueba acs', output: 1 })), 'Liberó la puerta de «Prueba acs» (salida 1)');
  assert.equal(
    describeDetail('report_export', JSON.stringify({ type: 'access', format: 'pdf', filters: { from: '2026-12-15', to: '2026-12-16' } })),
    'Exportó el informe de Accesos en PDF (15-12-2026 a 16-12-2026)'
  );
  assert.match(describeDetail('role_permissions_updated', JSON.stringify(SAMPLES.role_permissions_updated)), /Informes: Sin acceso → Lectura/);
  assert.equal(describeDetail('password_change_failed', 'contraseña actual incorrecta'), 'Intentó cambiar su contraseña, pero la contraseña actual era incorrecta');
});

test('impresión de credenciales: frase legible con formato y números', () => {
  assert.equal(describeAction('credential_print'), 'Credenciales impresas');
  assert.equal(
    describeDetail('credential_print', JSON.stringify(SAMPLES.credential_print)),
    'Imprimió 3 credenciales (tarjeta CR80, con dorso): 000001, 000002, 000004'
  );
  assert.equal(
    describeDetail('credential_print', JSON.stringify({ count: 1, numbers: ['000007'], format: 'a4', duplex: false })),
    'Imprimió 1 credencial (hoja A4, sin dorso): 000007'
  );
  assert.match(describeDetail('credential_print', JSON.stringify({ count: 1, numbers: ['000007'], format: 'pdf', duplex: true })), /\(PDF, con dorso\)/);
});

test('nombres completados por el contexto y fallback para acciones desconocidas', () => {
  const ctx = { alarmName: () => 'Intrusión', credentialLabel: (id) => `N° 00000${id} (Ana)` };
  assert.equal(describeDetail('alarm_event_ack', JSON.stringify({ eventId: 4, alarmId: 1 }), ctx), 'Reconoció la alarma «Intrusión» (evento #4)');
  assert.equal(describeDetail('credential_photo_set', JSON.stringify({ id: 7 }), ctx), 'Actualizó la foto de la credencial N° 000007 (Ana)');
  assert.equal(
    describeDetail('alarm_priority_change', JSON.stringify({ eventId: 4, alarmId: 1, from: 3, to: 5, source: 'usuario' }), ctx),
    'Cambió la prioridad de la alarma «Intrusión» de Media a Crítica'
  );
  assert.equal(describeAction('algo_nuevo_raro'), 'Algo Nuevo Raro');
  const t = describeDetail('algo_nuevo_raro', JSON.stringify({ someField: 'x', nested: { a: 1, b: [1, 2] }, active: true, password: 'secreta', keyHex: 'AA' }));
  assert.equal(t, 'Some field: x; Nested: A: 1; B: 1, 2; Active: sí');
  assert.equal(describeAudit({ action: 'algo_nuevo_raro', detail: 'texto libre' }).detailText, 'Texto libre');
});

test('nunca se muestran claves ni contraseñas en la auditoría', () => {
  const t = describeDetail('desfire_key_revealed', JSON.stringify({ profileId: 1, profile: 'P', slot: 'read', hex: '00112233445566778899AABBCCDDEEFF', password: 'x' }));
  assert.ok(!/0011|password/.test(t), t);
  const u = describeDetail('license_uploaded', JSON.stringify(SAMPLES.license_uploaded));
  assert.ok(!/ff\b/.test(u.replace(/\bformato\b/g, '')), u);
});

