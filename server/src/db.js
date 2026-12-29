import Database from 'better-sqlite3';
import { config } from './config.js';
import { normToken, normProfiles } from './tokenNorm.js';
import { ADMIN, SUPERVISOR, OPERATOR, MODULES, OPERATOR_DEFAULT_READ, LEGACY_ROLES, PRIVILEGES, BUILTIN_STATES, PHASE3A_PRIVILEGES, PHASE3B_PRIVILEGES, NVR_PRIVILEGES } from './constants.js';

export const db = new Database(config.dbFile);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export const now = () => new Date().toISOString();

function addColumnIfMissing(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}

/**
 * Convierte los protocolos lineales (solo pasos) en diagramas: cada protocolo sin nodo de inicio recibe
 * Inicio -> pasos (acciones, en orden) -> Fin, encadenados. Idempotente.
 */
export function migrateProtocolFlows() {
  const pending = db
    .prepare(`SELECT id FROM protocols p WHERE NOT EXISTS (SELECT 1 FROM protocol_steps s WHERE s.protocol_id = p.id AND s.type = 'start')`)
    .all();
  if (!pending.length) return;
  const insNode = db.prepare('INSERT INTO protocol_steps(protocol_id, ord, text, required, type, key, x, y) VALUES (?,?,?,?,?,?,?,?)');
  const insEdge = db.prepare('INSERT INTO protocol_edges(protocol_id, from_key, to_key, branch) VALUES (?,?,?,NULL)');
  db.transaction(() => {
    for (const { id } of pending) {
      db.prepare('DELETE FROM protocol_edges WHERE protocol_id = ?').run(id);
      const steps = db.prepare('SELECT id FROM protocol_steps WHERE protocol_id = ? ORDER BY ord, id').all(id);
      const upd = db.prepare(`UPDATE protocol_steps SET ord = ?, type = 'action', key = ?, x = 0, y = ? WHERE id = ?`);
      const keys = ['start'];
      steps.forEach((s, i) => {
        const key = `a${i + 1}`;
        upd.run(i + 2, key, (i + 1) * 120, s.id);
        keys.push(key);
      });
      keys.push('end');
      insNode.run(id, 1, 'Inicio', 0, 'start', 'start', 0, 0);
      insNode.run(id, steps.length + 2, 'Fin', 0, 'end', 'end', 0, (steps.length + 1) * 120);
      for (let i = 0; i < keys.length - 1; i++) insEdge.run(id, keys[i], keys[i + 1]);
    }
  })();
}

/**
 * Protocolos v2: los nodos 'decision' pasan a 'question' con respuestas Sí/No (ids yes/no: las aristas siguen valiendo)
 * en protocolos guardados e incidencias abiertas; las incidencias con diagrama reciben active_keys. Idempotente.
 */
export function migrateDecisionNodes() {
  const cfg = JSON.stringify({ answers: [{ id: 'yes', label: 'Sí' }, { id: 'no', label: 'No' }] });
  db.prepare(`UPDATE protocol_steps SET type = 'question', config = ? WHERE type = 'decision'`).run(cfg);
  db.prepare(
    `UPDATE incident_steps SET type = 'question', config = ? WHERE type = 'decision' AND incident_id IN (SELECT id FROM incidents WHERE state = 'open')`
  ).run(cfg);
  db.prepare(
    `UPDATE incidents SET active_keys = CASE
       WHEN current_key IS NOT NULL AND EXISTS (SELECT 1 FROM incident_steps s WHERE s.incident_id = incidents.id AND s.key = incidents.current_key AND s.type <> 'end')
       THEN json_array(current_key) ELSE '[]' END
     WHERE flow = 1 AND active_keys IS NULL`
  ).run();
}

/** Migración idempotente y no destructiva. */
export function migrate() {
  // --- Esquema base (Fase 0) ---
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NULL,
      role_id INTEGER NOT NULL REFERENCES roles(id),
      must_change_password INTEGER NOT NULL DEFAULT 1,
      active INTEGER NOT NULL DEFAULT 1,
      last_login TEXT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      mqtt_username TEXT NOT NULL UNIQUE,
      mqtt_password_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'unknown',
      last_payload TEXT NULL,
      last_seen TEXT NULL,
      created_at TEXT NOT NULL,
      ack_at TEXT NULL,
      ack_by TEXT NULL
    );
    CREATE TABLE IF NOT EXISTS device_health_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      payload TEXT NULL,
      ts TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_health_device_ts ON device_health_log(device_id, ts);
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NULL,
      action TEXT NOT NULL,
      detail TEXT NULL,
      ts TEXT NOT NULL
    );
  `);

  // --- Fase 1: roles múltiples y permisos ---
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_roles (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, role_id)
    );
    CREATE TABLE IF NOT EXISTS role_permissions (
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      module TEXT NOT NULL,
      level TEXT NOT NULL CHECK (level IN ('none','read','write')),
      PRIMARY KEY (role_id, module)
    );
  `);

  // --- Fase 1: columnas nuevas en devices (control de acceso) ---
  addColumnIfMissing('devices', 'category', `TEXT NOT NULL DEFAULT 'generic'`);
  addColumnIfMissing('devices', 'kind', 'TEXT NULL');
  addColumnIfMissing('devices', 'info_payload', 'TEXT NULL');
  addColumnIfMissing('devices', 'info_at', 'TEXT NULL');
  addColumnIfMissing('devices', 'firmware', 'TEXT NULL');
  addColumnIfMissing('devices', 'inputs', 'INTEGER NULL');
  addColumnIfMissing('devices', 'outputs', 'INTEGER NULL');
  addColumnIfMissing('devices', 'io_config', 'TEXT NULL');
  addColumnIfMissing('devices', 'door_mode', `TEXT NOT NULL DEFAULT 'normal' CHECK (door_mode IN ('normal','released','locked'))`);
  addColumnIfMissing('devices', 'door_mode_by', 'TEXT NULL');
  addColumnIfMissing('devices', 'door_mode_at', 'TEXT NULL');

  // --- Fase 1: video, alarmas, incidencias, automatizaciones ---
  db.exec(`
    CREATE TABLE IF NOT EXISTS cameras (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      host TEXT NOT NULL,
      port INTEGER NOT NULL DEFAULT 80,
      username TEXT NOT NULL DEFAULT '',
      password TEXT NULL,
      manufacturer TEXT NULL,
      model TEXT NULL,
      firmware TEXT NULL,
      serial TEXT NULL,
      profiles TEXT NULL,
      live_profile_token TEXT NULL,
      record_profile_token TEXT NULL,
      live_uri TEXT NULL,
      record_uri TEXT NULL,
      status TEXT NOT NULL DEFAULT 'unknown',
      last_error TEXT NULL,
      last_check TEXT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS protocols (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS protocol_steps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      protocol_id INTEGER NOT NULL REFERENCES protocols(id) ON DELETE CASCADE,
      ord INTEGER NOT NULL,
      text TEXT NOT NULL,
      required INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS alarms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 3,
      description TEXT NOT NULL DEFAULT '',
      protocol_id INTEGER NULL REFERENCES protocols(id) ON DELETE SET NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      trigger_type TEXT NOT NULL DEFAULT 'manual',
      trigger_config TEXT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS alarm_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      alarm_id INTEGER NOT NULL REFERENCES alarms(id) ON DELETE CASCADE,
      state TEXT NOT NULL DEFAULT 'active',
      source TEXT NOT NULL DEFAULT 'manual',
      detail TEXT NULL,
      activated_at TEXT NOT NULL,
      activated_by TEXT NULL,
      ack_at TEXT NULL,
      ack_by TEXT NULL,
      closed_at TEXT NULL,
      closed_by TEXT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_alarm_events_state ON alarm_events(state, alarm_id);
    CREATE TABLE IF NOT EXISTS incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      alarm_event_id INTEGER NULL REFERENCES alarm_events(id) ON DELETE SET NULL,
      protocol_id INTEGER NULL REFERENCES protocols(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'open',
      opened_at TEXT NOT NULL,
      opened_by TEXT NULL,
      closed_at TEXT NULL,
      closed_by TEXT NULL
    );
    CREATE TABLE IF NOT EXISTS incident_steps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      incident_id INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      step_id INTEGER NULL REFERENCES protocol_steps(id) ON DELETE SET NULL,
      ord INTEGER NOT NULL DEFAULT 0,
      text TEXT NOT NULL,
      required INTEGER NOT NULL DEFAULT 0,
      done INTEGER NOT NULL DEFAULT 0,
      done_at TEXT NULL,
      done_by TEXT NULL,
      note TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS automations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      trigger_type TEXT NOT NULL,
      trigger_config TEXT NULL,
      actions TEXT NOT NULL DEFAULT '[]',
      last_run_at TEXT NULL,
      last_result TEXT NULL,
      created_at TEXT NOT NULL
    );
  `);

  // --- v1.8.0: protocolos como diagrama de flujo, prioridad por evento, cámaras por alarma y ejecución del protocolo ---
  addColumnIfMissing('protocol_steps', 'type', `TEXT NOT NULL DEFAULT 'action'`);
  addColumnIfMissing('protocol_steps', 'key', 'TEXT NULL');
  addColumnIfMissing('protocol_steps', 'x', 'REAL NULL');
  addColumnIfMissing('protocol_steps', 'y', 'REAL NULL');
  addColumnIfMissing('protocol_steps', 'priority', 'INTEGER NULL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS protocol_edges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      protocol_id INTEGER NOT NULL REFERENCES protocols(id) ON DELETE CASCADE,
      from_key TEXT NOT NULL,
      to_key TEXT NOT NULL,
      branch TEXT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_protocol_edges ON protocol_edges(protocol_id);
  `);
  addColumnIfMissing('alarms', 'camera_ids', 'TEXT NULL');
  addColumnIfMissing('alarm_events', 'priority', 'INTEGER NULL');
  addColumnIfMissing('alarm_events', 'device_id', 'INTEGER NULL');
  db.exec(`UPDATE alarm_events SET priority = (SELECT a.priority FROM alarms a WHERE a.id = alarm_events.alarm_id) WHERE priority IS NULL`);
  addColumnIfMissing('incident_steps', 'type', `TEXT NOT NULL DEFAULT 'action'`);
  addColumnIfMissing('incident_steps', 'key', 'TEXT NULL');
  addColumnIfMissing('incident_steps', 'priority', 'INTEGER NULL');
  addColumnIfMissing('incident_steps', 'answer', 'TEXT NULL');
  addColumnIfMissing('incidents', 'flow', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('incidents', 'current_key', 'TEXT NULL');
  addColumnIfMissing('incidents', 'close_reason', 'TEXT NULL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS incident_edges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      incident_id INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      from_key TEXT NOT NULL,
      to_key TEXT NOT NULL,
      branch TEXT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_incident_edges ON incident_edges(incident_id);
    CREATE TABLE IF NOT EXISTS incident_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      incident_id INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      key TEXT NULL,
      type TEXT NOT NULL,
      text TEXT NOT NULL DEFAULT '',
      result TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      actor TEXT NULL,
      at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_incident_log ON incident_log(incident_id, id);
  `);
  migrateProtocolFlows();

  // --- Protocolos v2: bloques con config, varias conexiones por puerto, ramas paralelas (tokens), volver atrás ---
  addColumnIfMissing('protocol_steps', 'config', 'TEXT NULL');
  addColumnIfMissing('incident_steps', 'config', 'TEXT NULL');
  addColumnIfMissing('incident_steps', 'value', 'TEXT NULL');
  addColumnIfMissing('incident_steps', 'due_at', 'TEXT NULL');
  addColumnIfMissing('incident_steps', 'visits', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('incident_steps', 'escalated', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('incidents', 'active_keys', 'TEXT NULL');
  addColumnIfMissing('incidents', 'focus_camera_id', 'INTEGER NULL');
  addColumnIfMissing('incidents', 'focus_seq', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('incidents', 'outcome', 'TEXT NULL');
  addColumnIfMissing('incident_log', 'value', 'TEXT NULL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS incident_path (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      incident_id INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      from_key TEXT NULL,
      port TEXT NULL,
      parent_id INTEGER NULL,
      merged TEXT NULL,
      state TEXT NOT NULL DEFAULT 'active',
      actor TEXT NULL,
      undone INTEGER NOT NULL DEFAULT 0,
      at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_incident_path ON incident_path(incident_id, id);
  `);
  migrateDecisionNodes();

  // --- Protocolos v3 (paridad con Mission Control): descripción de la incidencia, modo de cámara, vencimiento "máximo" por paso ---
  addColumnIfMissing('incidents', 'description', 'TEXT NULL');
  addColumnIfMissing('incidents', 'focus_mode', 'TEXT NULL');
  addColumnIfMissing('incidents', 'focus_from', 'TEXT NULL');
  addColumnIfMissing('incident_steps', 'overdue_at', 'TEXT NULL');
  addColumnIfMissing('incident_steps', 'overdued', 'INTEGER NOT NULL DEFAULT 0');

  // --- Fase 2: tokens de la app de escritorio y eventos de entradas de acceso ---
  db.exec(`
    CREATE TABLE IF NOT EXISTS api_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL DEFAULT 'desktop',
      name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_used_at TEXT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_id);
    CREATE TABLE IF NOT EXISTS access_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      input INTEGER NOT NULL,
      state TEXT NOT NULL,
      ts TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_access_events_dev_ts ON access_events(device_id, ts);
    CREATE INDEX IF NOT EXISTS idx_access_events_ts ON access_events(ts);
  `);
  addColumnIfMissing('access_events', 'reason', 'TEXT NULL');

  // --- Cámaras: protocolo de alta ('onvif' | 'rtsp' directo) ---
  addColumnIfMissing('cameras', 'protocol', `TEXT NOT NULL DEFAULT 'onvif'`);
  // --- Cámaras 1.10.0: PTZ ONVIF y detección automática de streams ---
  addColumnIfMissing('cameras', 'ptz_supported', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('cameras', 'ptz_profile_token', 'TEXT NULL');
  addColumnIfMissing('cameras', 'ptz_xaddr', 'TEXT NULL');
  addColumnIfMissing('cameras', 'onvif_port', 'INTEGER NULL');
  addColumnIfMissing('cameras', 'detected_at', 'TEXT NULL');
  // --- Cámaras 1.23.1: transporte de video ('tcp' | 'udp') y si admite posiciones PTZ (NULL = no se sabe) ---
  addColumnIfMissing('cameras', 'rtsp_transport', `TEXT NOT NULL DEFAULT 'tcp'`);
  addColumnIfMissing('cameras', 'ptz_presets', 'INTEGER NULL');
  // --- Íconos de dispositivos: tipo de cámara y ícono de dispositivo (NULL = automático) ---
  addColumnIfMissing('cameras', 'icon_type', 'TEXT NULL');
  addColumnIfMissing('cameras', 'mac', 'TEXT NULL'); // 1.25.4
  addColumnIfMissing('devices', 'icon', 'TEXT NULL');
  // --- Cámaras 1.10.1: tokens de perfil siempre texto ("0.0" -> "0", 0 -> "0" dentro de profiles). Idempotente. ---
  for (const r of db.prepare('SELECT id, profiles, live_profile_token, record_profile_token, ptz_profile_token FROM cameras').all()) {
    let profiles = r.profiles;
    try {
      if (profiles) profiles = JSON.stringify(normProfiles(JSON.parse(profiles)));
    } catch {
      /* se deja tal cual */
    }
    const live = normToken(r.live_profile_token);
    const rec = normToken(r.record_profile_token);
    const ptzTok = normToken(r.ptz_profile_token);
    if (profiles !== r.profiles || live !== r.live_profile_token || rec !== r.record_profile_token || ptzTok !== r.ptz_profile_token) {
      db.prepare('UPDATE cameras SET profiles=?, live_profile_token=?, record_profile_token=?, ptz_profile_token=? WHERE id=?').run(
        profiles ?? null, live, rec, ptzTok, r.id
      );
    }
  }

  // --- Licencia: una única fila (id = 1). Las columnas demo_* quedan sin uso desde 1.26.1 (ver license.js). ---
  db.exec(`
    CREATE TABLE IF NOT EXISTS license (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      demo_started_at TEXT NOT NULL,
      demo_expires_at TEXT NOT NULL,
      key_enc TEXT NULL,
      key_masked TEXT NULL,
      file_name TEXT NULL,
      file_size INTEGER NULL,
      file_sha256 TEXT NULL,
      uploaded_at TEXT NULL,
      uploaded_by TEXT NULL,
      validation_valid INTEGER NULL,
      validation_reason TEXT NULL
    );
  `);
  // 1.26.0: desde cuándo el equipo no coincide con el de la licencia (empiezan los días de gracia).
  addColumnIfMissing('license', 'mismatch_since', 'TEXT NULL');

  // --- Mapas: planos (imagen en disco, ver routes/maps.js) y elementos posicionados sobre ellos ---
  db.exec(`
    CREATE TABLE IF NOT EXISTS maps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      image_file TEXT NOT NULL,
      image_mime TEXT NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS map_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      map_id INTEGER NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('device','camera','map')),
      ref_id INTEGER NOT NULL,
      x REAL NOT NULL,
      y REAL NOT NULL,
      rotation INTEGER NOT NULL DEFAULT 0,
      label TEXT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_map_items_map ON map_items(map_id);
  `);

  // --- Acreditaciones (credenciales DESFire): empresas, departamentos, zonas, perfiles y grabaciones ---
  db.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (company_id, name)
    );
    CREATE TABLE IF NOT EXISTS zones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      number INTEGER NOT NULL UNIQUE CHECK (number BETWEEN 1 AND 256),
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS zone_devices (
      zone_id INTEGER NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
      device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      door INTEGER NULL,
      PRIMARY KEY (zone_id, device_id)
    );
    CREATE TABLE IF NOT EXISTS desfire_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      active INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL DEFAULT 1,
      config TEXT NOT NULL,
      keys_enc TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS desfire_profile_revisions (
      profile_id INTEGER NOT NULL REFERENCES desfire_profiles(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,
      snapshot_enc TEXT NOT NULL,
      created_at TEXT NOT NULL,
      created_by TEXT NULL,
      PRIMARY KEY (profile_id, revision)
    );
    CREATE TABLE IF NOT EXISTS credentials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      credential_number INTEGER NOT NULL UNIQUE,
      first_name TEXT NOT NULL,
      last_names TEXT NOT NULL DEFAULT '',
      company_id INTEGER NULL REFERENCES companies(id) ON DELETE SET NULL,
      department_id INTEGER NULL REFERENCES departments(id) ON DELETE SET NULL,
      valid_from TEXT NULL,
      valid_to TEXT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','needs_reburn','revoked')),
      card_uid TEXT NULL,
      issue_counter INTEGER NOT NULL DEFAULT 0,
      profile_id INTEGER NULL,
      profile_rev INTEGER NULL,
      burned_at TEXT NULL,
      burned_by TEXT NULL,
      encoder TEXT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_credentials_company ON credentials(company_id);
    CREATE TABLE IF NOT EXISTS credential_zones (
      credential_id INTEGER NOT NULL REFERENCES credentials(id) ON DELETE CASCADE,
      zone_id INTEGER NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
      PRIMARY KEY (credential_id, zone_id)
    );
    CREATE TABLE IF NOT EXISTS credential_burns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      credential_id INTEGER NOT NULL REFERENCES credentials(id) ON DELETE CASCADE,
      ts TEXT NOT NULL,
      user TEXT NULL,
      op TEXT NOT NULL DEFAULT 'burn',
      encoder TEXT NULL,
      uid TEXT NULL,
      result TEXT NOT NULL,
      error_step TEXT NULL,
      error TEXT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_credential_burns_cred ON credential_burns(credential_id, ts);
    CREATE TABLE IF NOT EXISTS access_card_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      credential_id INTEGER NULL REFERENCES credentials(id) ON DELETE SET NULL,
      card_uid TEXT NULL,
      credential_number INTEGER NULL,
      granted INTEGER NOT NULL,
      reason TEXT NOT NULL,
      person TEXT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_access_card_events_ts ON access_card_events(ts);
    CREATE INDEX IF NOT EXISTS idx_access_card_events_dev ON access_card_events(device_id, ts);
    CREATE INDEX IF NOT EXISTS idx_access_card_events_cred ON access_card_events(credential_id, ts);
  `);

  // --- Acreditaciones 1.5.1: RUN, dirección, teléfono, correo; número correlativo de empresa ---
  addColumnIfMissing('credentials', 'run', 'TEXT NULL');
  addColumnIfMissing('credentials', 'address', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('credentials', 'phone', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('credentials', 'email', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('companies', 'number', 'INTEGER NULL');
  // Foto de perfil (archivo en <carpeta de la DB>/credential-photos/<id>.<ext>)
  addColumnIfMissing('credentials', 'photo_mime', 'TEXT NULL');
  addColumnIfMissing('credentials', 'photo_updated_at', 'TEXT NULL');
  // Impresión de credenciales (1.9.0): color de la banda inferior por empresa/departamento y registro de impresiones.
  addColumnIfMissing('companies', 'band_color', 'TEXT NULL');
  addColumnIfMissing('departments', 'band_color', 'TEXT NULL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS credential_prints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      credential_id INTEGER NOT NULL REFERENCES credentials(id) ON DELETE CASCADE,
      printed_at TEXT NOT NULL,
      printed_by TEXT NULL,
      format TEXT NOT NULL CHECK (format IN ('cr80','a4','pdf')),
      duplex INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_credential_prints_cred ON credential_prints(credential_id, printed_at);
  `);
  // Un RUN solo puede estar asignado a una acreditación no revocada (las revocadas liberan el RUN).
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_credentials_run ON credentials(run) WHERE run IS NOT NULL AND status != 'revoked'`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_companies_number ON companies(number)`);

  // --- Grupos de dispositivos (un nivel): devices y cameras comparten los grupos; NULL = "Sin grupo" ---
  db.exec(`
    CREATE TABLE IF NOT EXISTS device_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);
  addColumnIfMissing('devices', 'group_id', 'INTEGER NULL REFERENCES device_groups(id) ON DELETE SET NULL');
  addColumnIfMissing('cameras', 'group_id', 'INTEGER NULL REFERENCES device_groups(id) ON DELETE SET NULL');
  // Acciones manuales de puerta (abrir/liberar/bloquear/normal) comparten la tabla de accesos: kind 'card' | 'manual'.
  addColumnIfMissing('access_card_events', 'kind', `TEXT NOT NULL DEFAULT 'card'`);
  addColumnIfMissing('access_card_events', 'action', 'TEXT NULL');
  addColumnIfMissing('access_card_events', 'operator', 'TEXT NULL');
  addColumnIfMissing('access_card_events', 'door_name', 'TEXT NULL');
  // Cambios de estado de las cámaras (para el informe de salud). Sin datos anteriores a esta migración.
  db.exec(`
    CREATE TABLE IF NOT EXISTS camera_status_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      camera_id INTEGER NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      ts TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_camera_status_log ON camera_status_log(camera_id, ts);
  `);

  // --- Seeds ---
  db.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  migrateAccreditationSequences();
  const insRole = db.prepare('INSERT OR IGNORE INTO roles(name) VALUES (?)');
  for (const r of [ADMIN, SUPERVISOR, OPERATOR]) insRole.run(r);

  // Usuarios existentes: copiar role_id a user_roles solo si el usuario no tiene ningún rol asignado.
  db.exec(`
    INSERT INTO user_roles(user_id, role_id)
    SELECT u.id, u.role_id FROM users u
    WHERE NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id)
  `);

  const roleId = (name) => db.prepare('SELECT id FROM roles WHERE name = ?').get(name).id;
  const operatorDefaults = (m) => (OPERATOR_DEFAULT_READ.includes(m) ? 'read' : 'none');
  // Supervisor ve el módulo Usuarios (restringido por código a contraseñas de Operadores).
  const supervisorDefaults = (m) => (m === 'users' ? 'read' : operatorDefaults(m));

  // Permisos por defecto: Administrador por par faltante; Supervisor/Operador solo si el rol no tiene filas
  // (no pisan cambios del Administrador).
  const insPerm = db.prepare('INSERT OR IGNORE INTO role_permissions(role_id, module, level) VALUES (?,?,?)');
  const hasPermRows = (id) => !!db.prepare('SELECT 1 FROM role_permissions WHERE role_id = ? LIMIT 1').get(id);
  db.transaction(() => {
    for (const m of MODULES) insPerm.run(roleId(ADMIN), m, 'write');
    for (const [role, fn] of [[OPERATOR, operatorDefaults], [SUPERVISOR, supervisorDefaults]]) {
      const id = roleId(role);
      if (!hasPermRows(id)) for (const m of MODULES) insPerm.run(id, m, fn(m));
    }
  })();

  migrateHealthLogDedup();
  migrateRolesV2(roleId, operatorDefaults);
  migrateMapsPerms(roleId);
  migrateCredentialsPerms(roleId);
  migrateCardReaderPerms(roleId);
  migrateReportsPerms(roleId);
  migrateAlarmsPhase2(roleId);
  migratePhase3a(roleId);
  migratePhase3b(roleId);
  migrateNvr(roleId);
  migrateTotp();
  migrateHealth(); // después de las migraciones de alarmas (usa sus columnas)
  // Sesiones (1.22.0): cambiar o restablecer la contraseña, desactivar o borrar un usuario sube su versión.
  addColumnIfMissing('users', 'session_version', 'INTEGER NOT NULL DEFAULT 0');
  const admin =db.prepare('SELECT id FROM users WHERE username = ?').get('admin');
  if (!admin) {
    const info = db
      .prepare(
        `INSERT INTO users(username, password_hash, role_id, must_change_password, active, created_at)
       VALUES ('admin', NULL, ?, 1, 1, ?)`
      )
      .run(roleId(ADMIN), now());
    db.prepare('INSERT OR IGNORE INTO user_roles(user_id, role_id) VALUES (?,?)').run(info.lastInsertRowid, roleId(ADMIN));
  }
}

/**
 * Migración única (marca meta 'health_log_dedup_v1'): borra de device_health_log las filas que repiten el estado
 * de la fila anterior del mismo dispositivo (conserva la primera de cada racha; eran keep-alives).
 */
function migrateHealthLogDedup() {
  if (db.prepare(`SELECT 1 FROM meta WHERE key = 'health_log_dedup_v1'`).get()) return;
  db.transaction(() => {
    const info = db
      .prepare(
        `DELETE FROM device_health_log WHERE id IN (
           SELECT id FROM (
             SELECT id, status, LAG(status) OVER (PARTITION BY device_id ORDER BY ts, id) AS prev_status
             FROM device_health_log
           ) WHERE prev_status IS NOT NULL AND prev_status = status
         )`
      )
      .run();
    db.prepare(`INSERT INTO meta(key, value) VALUES ('health_log_dedup_v1', ?)`).run(now());
    if (info.changes) console.log(`[db] historial de salud: ${info.changes} filas repetidas eliminadas`);
  })();
}

/**
 * Migración única (marca meta 'roles_v2'): deja solo Administrador, Supervisor y Operador.
 * Los usuarios con roles heredados conservan Administrador/Supervisor/Operador; si se quedan sin roles pasan a Operador.
 */
function migrateRolesV2(roleId, operatorDefaults) {
  if (db.prepare(`SELECT 1 FROM meta WHERE key = 'roles_v2'`).get()) return;
  db.transaction(() => {
    const adminId = roleId(ADMIN);
    const supId = roleId(SUPERVISOR);
    const opId = roleId(OPERATOR);
    const legacy = db
      .prepare(`SELECT id, name FROM roles WHERE name IN (${LEGACY_ROLES.map(() => '?').join(',')})`)
      .all(...LEGACY_ROLES);
    const legacyIds = new Set(legacy.map((r) => r.id));
    const names = new Map(db.prepare('SELECT id, name FROM roles').all().map((r) => [r.id, r.name]));
    const moved = [];

    for (const u of db.prepare('SELECT id, username, role_id FROM users').all()) {
      const cur = db.prepare('SELECT role_id FROM user_roles WHERE user_id = ?').all(u.id).map((r) => r.role_id);
      const keep = cur.filter((id) => !legacyIds.has(id));
      if (keep.length !== cur.length || cur.length === 0) {
        if (keep.length === 0) keep.push(opId);
        db.prepare('DELETE FROM user_roles WHERE user_id = ?').run(u.id);
        for (const id of keep) db.prepare('INSERT INTO user_roles(user_id, role_id) VALUES (?,?)').run(u.id, id);
        moved.push({ username: u.username, before: cur.map((id) => names.get(id)), after: keep.map((id) => names.get(id)) });
      }
      if (legacyIds.has(u.role_id)) {
        const primary = keep.includes(adminId) ? adminId : keep.includes(supId) ? supId : opId;
        db.prepare('UPDATE users SET role_id = ? WHERE id = ?').run(primary, u.id);
      }
    }

    for (const id of legacyIds) {
      db.prepare('DELETE FROM role_permissions WHERE role_id = ?').run(id);
      db.prepare('DELETE FROM user_roles WHERE role_id = ?').run(id);
      db.prepare('DELETE FROM roles WHERE id = ?').run(id);
    }

    // Nuevos permisos por defecto de Operador (una sola vez).
    db.prepare('DELETE FROM role_permissions WHERE role_id = ?').run(opId);
    for (const m of MODULES) db.prepare('INSERT INTO role_permissions(role_id, module, level) VALUES (?,?,?)').run(opId, m, operatorDefaults(m));

    db.prepare(`INSERT INTO meta(key, value) VALUES ('roles_v2', ?)`).run(now());
    audit(null, 'roles_migrated_v2', { removedRoles: legacy.map((r) => r.name), usersMoved: moved });
  })();
}

/**
 * Migración única (marca meta 'maps_perms_v1'): el módulo 'maps' queda en read para Supervisor y Operador
 * (Administrador ya es write por el seed). No pisa filas existentes ni se repite si el Administrador cambia luego el nivel.
 */
function migrateMapsPerms(roleId) {
  if (db.prepare(`SELECT 1 FROM meta WHERE key = 'maps_perms_v1'`).get()) return;
  db.transaction(() => {
    const ins = db.prepare('INSERT OR IGNORE INTO role_permissions(role_id, module, level) VALUES (?,?,?)');
    ins.run(roleId(ADMIN), 'maps', 'write');
    ins.run(roleId(SUPERVISOR), 'maps', 'read');
    ins.run(roleId(OPERATOR), 'maps', 'read');
    db.prepare(`INSERT INTO meta(key, value) VALUES ('maps_perms_v1', ?)`).run(now());
  })();
}

/**
 * Migración única (marca meta 'credentials_perms_v1'): el módulo 'credentials' (Acreditaciones) queda en write para
 * Administrador y en none para Supervisor y Operador (el Administrador puede otorgarlo luego desde Usuarios > Roles).
 */
function migrateCredentialsPerms(roleId) {
  if (db.prepare(`SELECT 1 FROM meta WHERE key = 'credentials_perms_v1'`).get()) return;
  db.transaction(() => {
    const ins = db.prepare('INSERT OR IGNORE INTO role_permissions(role_id, module, level) VALUES (?,?,?)');
    ins.run(roleId(ADMIN), 'credentials', 'write');
    ins.run(roleId(SUPERVISOR), 'credentials', 'none');
    ins.run(roleId(OPERATOR), 'credentials', 'none');
    db.prepare(`INSERT INTO meta(key, value) VALUES ('credentials_perms_v1', ?)`).run(now());
  })();
}

/**
 * Migración única (marca meta 'card_reader_perms_v1'): el módulo 'card_reader' (Leer tarjetas) queda en write para
 * Administrador y en none para Supervisor y Operador (el Administrador puede otorgarlo desde Usuarios > Roles).
 */
function migrateCardReaderPerms(roleId) {
  if (db.prepare(`SELECT 1 FROM meta WHERE key = 'card_reader_perms_v1'`).get()) return;
  db.transaction(() => {
    const ins = db.prepare('INSERT OR IGNORE INTO role_permissions(role_id, module, level) VALUES (?,?,?)');
    ins.run(roleId(ADMIN), 'card_reader', 'write');
    ins.run(roleId(SUPERVISOR), 'card_reader', 'none');
    ins.run(roleId(OPERATOR), 'card_reader', 'none');
    db.prepare(`INSERT INTO meta(key, value) VALUES ('card_reader_perms_v1', ?)`).run(now());
  })();
}

/**
 * Migración única (marca meta 'reports_perms_v1'): el módulo 'reports' (Informes) queda en write para Administrador y
 * en none para Supervisor y Operador (el Administrador puede otorgarlo desde Usuarios > Roles).
 */
function migrateReportsPerms(roleId) {
  if (db.prepare(`SELECT 1 FROM meta WHERE key = 'reports_perms_v1'`).get()) return;
  db.transaction(() => {
    const ins = db.prepare('INSERT OR IGNORE INTO role_permissions(role_id, module, level) VALUES (?,?,?)');
    ins.run(roleId(ADMIN), 'reports', 'write');
    ins.run(roleId(SUPERVISOR), 'reports', 'none');
    ins.run(roleId(OPERATOR), 'reports', 'none');
    db.prepare(`INSERT INTO meta(key, value) VALUES ('reports_perms_v1', ?)`).run(now());
  })();
}

/**
 * Gestión de incidentes y alarmas (paridad con Mission Control, fase 2). Idempotente:
 *  - configuración por tipo de alarma (columnas de `alarms`), estados de incidente, propiedad, destinatarios, vínculos,
 *    recordatorios, temporizadores persistentes, bitácora del evento y privilegios por rol;
 *  - `alarm_events.status` (clave de estado) convive con `state` (active|acknowledged|closed, derivado: new->active,
 *    closed->closed, cualquier otro->acknowledged) para no romper consultas, informes ni la API anterior.
 * Migraciones únicas con marca meta: 'alarm_manual_v1' (allow_manual) y 'alarm_privileges_v1' (privilegios por defecto).
 */
function migrateAlarmsPhase2(roleId) {
  addColumnIfMissing('alarms', 'allow_manual', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('alarms', 'icon', 'TEXT NULL');
  addColumnIfMissing('alarms', 'color', 'TEXT NULL');
  addColumnIfMissing('alarms', 'sound', 'TEXT NULL');
  addColumnIfMissing('alarms', 'category_id', 'INTEGER NULL');
  addColumnIfMissing('alarms', 'auto_close_minutes', 'INTEGER NULL');
  addColumnIfMissing('alarms', 'auto_open', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('alarms', 'times', 'TEXT NULL');
  addColumnIfMissing('alarms', 'recipients', 'TEXT NULL');

  addColumnIfMissing('alarm_events', 'status', 'TEXT NULL');
  addColumnIfMissing('alarm_events', 'hold_until', 'TEXT NULL');
  addColumnIfMissing('alarm_events', 'hold_prev_status', 'TEXT NULL');
  addColumnIfMissing('alarm_events', 'resolved_at', 'TEXT NULL');
  addColumnIfMissing('alarm_events', 'resolved_by', 'TEXT NULL');
  addColumnIfMissing('alarm_events', 'resolve_reason', 'TEXT NULL');
  addColumnIfMissing('alarm_events', 'response_at', 'TEXT NULL');
  addColumnIfMissing('alarm_events', 'close_reason', 'TEXT NULL');
  addColumnIfMissing('alarm_events', 'owner_user_id', 'INTEGER NULL');
  addColumnIfMissing('alarm_events', 'owner_since', 'TEXT NULL');
  addColumnIfMissing('alarm_events', 'map_id', 'INTEGER NULL');
  addColumnIfMissing('alarm_events', 'visible_all', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('alarm_events', 'response_due_at', 'TEXT NULL');
  addColumnIfMissing('alarm_events', 'resolution_due_at', 'TEXT NULL');
  addColumnIfMissing('alarm_events', 'resolution_min_at', 'TEXT NULL');
  addColumnIfMissing('alarm_events', 'response_overdue', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('alarm_events', 'resolution_overdue', 'INTEGER NOT NULL DEFAULT 0');

  db.exec(`
    CREATE TABLE IF NOT EXISTS incident_states (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#607d8b',
      builtin INTEGER NOT NULL DEFAULT 0,
      allowed_roles TEXT NULL,
      accepted_from TEXT NOT NULL DEFAULT '[]',
      ord INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS alarm_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      parent_id INTEGER NULL,
      ord INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS alarm_event_recipients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES alarm_events(id) ON DELETE CASCADE,
      user_id INTEGER NULL,
      role_id INTEGER NULL,
      via TEXT NOT NULL CHECK (via IN ('dispatch','forward','transfer')),
      added_by TEXT NULL,
      at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_alarm_recipients_event ON alarm_event_recipients(event_id);
    CREATE INDEX IF NOT EXISTS idx_alarm_recipients_user ON alarm_event_recipients(user_id);
    CREATE TABLE IF NOT EXISTS alarm_event_links (
      a_id INTEGER NOT NULL REFERENCES alarm_events(id) ON DELETE CASCADE,
      b_id INTEGER NOT NULL REFERENCES alarm_events(id) ON DELETE CASCADE,
      by TEXT NULL,
      at TEXT NOT NULL,
      PRIMARY KEY (a_id, b_id),
      CHECK (a_id < b_id)
    );
    CREATE TABLE IF NOT EXISTS alarm_event_reminders (
      event_id INTEGER NOT NULL UNIQUE REFERENCES alarm_events(id) ON DELETE CASCADE,
      message TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('once','interval','daily')),
      at TEXT NULL,
      every_minutes INTEGER NULL,
      time TEXT NULL,
      next_at TEXT NULL,
      created_by TEXT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS alarm_event_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES alarm_events(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      text TEXT NOT NULL,
      actor TEXT NULL,
      at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_alarm_event_log ON alarm_event_log(event_id, id);
    CREATE TABLE IF NOT EXISTS alarm_event_timers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES alarm_events(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      ref INTEGER NULL,
      due_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_alarm_event_timers ON alarm_event_timers(event_id, kind);
    CREATE TABLE IF NOT EXISTS ownership_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES alarm_events(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('take','transfer')),
      from_user_id INTEGER NULL,
      to_user_id INTEGER NOT NULL,
      requested_by INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      resolved_at TEXT NULL
    );
    CREATE TABLE IF NOT EXISTS role_privileges (
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      PRIMARY KEY (role_id, key)
    );
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_alarm_events_status ON alarm_events(status)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_alarm_events_owner ON alarm_events(owner_user_id)`);

  db.transaction(() => {
    // Estados predefinidos: se completan los que falten (no se pisa el nombre/color que haya editado el Administrador).
    const insState = db.prepare('INSERT OR IGNORE INTO incident_states(key, name, color, builtin, allowed_roles, accepted_from, ord) VALUES (?,?,?,1,NULL,?,?)');
    for (const s of BUILTIN_STATES) insState.run(s.key, s.name, s.color, JSON.stringify(s.acceptedFrom), s.ord);
    // state -> status (solo filas sin status): active->new, acknowledged->in_progress, closed->closed.
    db.prepare(
      `UPDATE alarm_events SET
         status = CASE state WHEN 'active' THEN 'new' WHEN 'acknowledged' THEN 'in_progress' ELSE 'closed' END,
         response_at = COALESCE(response_at, ack_at),
         resolved_at = CASE WHEN state = 'closed' THEN COALESCE(resolved_at, closed_at) ELSE resolved_at END,
         resolved_by = CASE WHEN state = 'closed' THEN COALESCE(resolved_by, closed_by) ELSE resolved_by END
       WHERE status IS NULL`
    ).run();
    // allow_manual: una sola vez, las alarmas manuales existentes conservan su uso actual.
    if (!db.prepare(`SELECT 1 FROM meta WHERE key = 'alarm_manual_v1'`).get()) {
      db.prepare(`UPDATE alarms SET allow_manual = CASE WHEN trigger_type = 'manual' THEN 1 ELSE 0 END`).run();
      db.prepare(`INSERT INTO meta(key, value) VALUES ('alarm_manual_v1', ?)`).run(now());
    }
    // Privilegios por defecto (una sola vez; luego los edita el Administrador).
    if (!db.prepare(`SELECT 1 FROM meta WHERE key = 'alarm_privileges_v1'`).get()) {
      const ins = db.prepare('INSERT OR IGNORE INTO role_privileges(role_id, key) VALUES (?,?)');
      for (const p of PRIVILEGES) for (const r of p.roles) ins.run(roleId(r), p.key);
      db.prepare(`INSERT INTO meta(key, value) VALUES ('alarm_privileges_v1', ?)`).run(now());
    }
  })();
}

/**
 * Fase 3A (1.18.0), idempotente: incidentes exportables, automatizaciones v2 (historial de ejecuciones), incidentes
 * colaborativos (alarmas con subalarmas y eventos hijos) y perfiles de operador con disponibilidad.
 * Migración única con marca meta 'phase3a_privileges_v1': siembra los privilegios nuevos (solo esas tres claves).
 */
function migratePhase3a(roleId) {
  addColumnIfMissing('alarms', 'kind', `TEXT NOT NULL DEFAULT 'simple'`);
  addColumnIfMissing('alarms', 'export_on_close', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('alarms', 'export_format', `TEXT NOT NULL DEFAULT 'pdf'`);
  addColumnIfMissing('alarm_events', 'parent_event_id', 'INTEGER NULL');
  addColumnIfMissing('alarm_events', 'dispatch_mode', 'TEXT NULL'); // 'profiles' | 'auto_assign' (modo con que se despachó)
  addColumnIfMissing('alarm_events', 'auto_owner', 'INTEGER NOT NULL DEFAULT 0'); // el dueño lo asignó el sistema (auto_assign)
  addColumnIfMissing('users', 'available', 'INTEGER NOT NULL DEFAULT 1');
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_alarm_events_parent ON alarm_events(parent_event_id);
    CREATE TABLE IF NOT EXISTS alarm_sub_alarms (
      parent_alarm_id INTEGER NOT NULL REFERENCES alarms(id) ON DELETE CASCADE,
      child_alarm_id INTEGER NOT NULL REFERENCES alarms(id) ON DELETE CASCADE,
      sort INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (parent_alarm_id, child_alarm_id)
    );
    CREATE TABLE IF NOT EXISTS operator_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      filter TEXT NOT NULL DEFAULT '{}',
      allowed TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      profile_id INTEGER NOT NULL REFERENCES operator_profiles(id) ON DELETE CASCADE,
      assigned_by INTEGER NULL,
      assigned_at TEXT NOT NULL,
      PRIMARY KEY (user_id, profile_id)
    );
    CREATE TABLE IF NOT EXISTS automation_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      automation_id INTEGER NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
      at TEXT NOT NULL,
      trigger_summary TEXT NOT NULL DEFAULT '',
      ok INTEGER NULL,
      log TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS idx_automation_runs ON automation_runs(automation_id, id);
  `);
  if (!db.prepare(`SELECT 1 FROM meta WHERE key = 'phase3a_privileges_v1'`).get()) {
    db.transaction(() => {
      const ins = db.prepare('INSERT OR IGNORE INTO role_privileges(role_id, key) VALUES (?,?)');
      for (const p of PRIVILEGES) if (PHASE3A_PRIVILEGES.includes(p.key)) for (const r of p.roles) ins.run(roleId(r), p.key);
      db.prepare(`INSERT INTO meta(key, value) VALUES ('phase3a_privileges_v1', ?)`).run(now());
    })();
  }
}

/**
 * Fase 3B (1.19.0), idempotente: telefonía / intercomunicador SIP. Columna de configuración de dispositivos (intercomunicador),
 * extensión y secreto SIP de los usuarios, biblioteca de audios y registro de llamadas.
 * Migración única con marca meta 'phase3b_privileges_v1': siembra los privilegios nuevos (solo esas dos claves).
 */
function migratePhase3b(roleId) {
  addColumnIfMissing('devices', 'config', 'TEXT NULL');
  addColumnIfMissing('users', 'sip_extension', 'TEXT NULL');
  addColumnIfMissing('users', 'sip_secret', 'TEXT NULL');
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_sip_extension ON users(sip_extension) WHERE sip_extension IS NOT NULL;
    CREATE TABLE IF NOT EXISTS sip_sounds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      file TEXT NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      created_by INTEGER NULL
    );
    CREATE TABLE IF NOT EXISTS calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      direction TEXT NOT NULL,
      device_id INTEGER NULL,
      from_user_id INTEGER NULL,
      to_user_id INTEGER NULL,
      answered_by INTEGER NULL,
      alarm_event_id INTEGER NULL,
      number TEXT NULL,
      status TEXT NOT NULL DEFAULT 'ringing',
      reason TEXT NULL,
      started_at TEXT NOT NULL,
      answered_at TEXT NULL,
      ended_at TEXT NULL,
      duration_s INTEGER NULL,
      recording TEXT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_calls_started ON calls(started_at);
    CREATE INDEX IF NOT EXISTS idx_calls_device ON calls(device_id, started_at);
  `);
  if (!db.prepare(`SELECT 1 FROM meta WHERE key = 'phase3b_privileges_v1'`).get()) {
    db.transaction(() => {
      const ins = db.prepare('INSERT OR IGNORE INTO role_privileges(role_id, key) VALUES (?,?)');
      for (const p of PRIVILEGES) if (PHASE3B_PRIVILEGES.includes(p.key)) for (const r of p.roles) ins.run(roleId(r), p.key);
      db.prepare(`INSERT INTO meta(key, value) VALUES ('phase3b_privileges_v1', ?)`).run(now());
    })();
  }
}

/**
 * Nodos NVR y grabación (1.21.0), idempotente. Tabla nvr_nodes (conexión al agente, clave cifrada, capacidad, estado informado),
 * columnas de grabación en cameras (nvr_id vacío = servidor local) e historial de asignaciones camera_nvr_history.
 * Cada NVR tiene además una fila espejo en devices (category 'nvr', device_id) que aporta lista, grupo, ícono, estado y alarmas.
 * Migración única con marca meta 'nvr_nodes_v1': siembra el privilegio 'video:playback' (Ver grabaciones).
 */
function migrateNvr(roleId) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS nvr_nodes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER NULL REFERENCES devices(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      host TEXT NOT NULL,
      agent_port INTEGER NOT NULL DEFAULT 9810,
      webrtc_port INTEGER NOT NULL DEFAULT 8889,
      key_enc TEXT NOT NULL,
      max_cameras INTEGER NOT NULL DEFAULT 150,
      default_retention_days INTEGER NOT NULL DEFAULT 15,
      status TEXT NOT NULL DEFAULT 'unknown',
      version TEXT NULL,
      cpu_percent REAL NULL,
      mem_percent REAL NULL,
      disk_total INTEGER NULL,
      disk_free INTEGER NULL,
      recording_cameras INTEGER NULL,
      last_seen TEXT NULL,
      last_error TEXT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS camera_nvr_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      camera_id INTEGER NOT NULL,
      nvr_id INTEGER NULL,
      from_at TEXT NOT NULL,
      to_at TEXT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_camera_nvr_history ON camera_nvr_history(camera_id, from_at);
    -- Cámaras que dejaron el servidor central (borradas o pasadas a un NVR): sus grabaciones locales se borran al vencer.
    CREATE TABLE IF NOT EXISTS removed_recordings (
      camera_id INTEGER PRIMARY KEY,
      retention_days INTEGER NOT NULL,
      removed_at TEXT NOT NULL
    );
  `);
  addColumnIfMissing('nvr_nodes', 'features', 'TEXT NULL'); // 1.23.1: capacidades anunciadas por el agente (JSON)
  addColumnIfMissing('nvr_nodes', 'auto_assign', 'INTEGER NOT NULL DEFAULT 0'); // 1.26.2: 1 = al responder por primera vez toma las cámaras del servidor
  addColumnIfMissing('cameras', 'nvr_id', 'INTEGER NULL');
  addColumnIfMissing('cameras', 'record_mode', `TEXT NOT NULL DEFAULT 'auto'`);
  addColumnIfMissing('cameras', 'retention_days', 'INTEGER NULL');
  db.exec(`CREATE INDEX IF NOT EXISTS idx_cameras_nvr ON cameras(nvr_id)`);
  if (!db.prepare(`SELECT 1 FROM meta WHERE key = 'nvr_nodes_v1'`).get()) {
    db.transaction(() => {
      const ins = db.prepare('INSERT OR IGNORE INTO role_privileges(role_id, key) VALUES (?,?)');
      for (const p of PRIVILEGES) if (NVR_PRIVILEGES.includes(p.key)) for (const r of p.roles) ins.run(roleId(r), p.key);
      db.prepare(`INSERT INTO meta(key, value) VALUES ('nvr_nodes_v1', ?)`).run(now());
    })();
  }
  migrateCentralNvr();
}

/**
 * 1.24.0: el central graba como NVR las cámaras sin nodo. Migración única 'central_nvr_v1': el valor por defecto de
 * record_mode pasa a 'auto' (SQLite no permite cambiarlo: se rehace la columna), las cámaras sin NVR en 'off' pasan a
 * 'auto' ('continuous' y las de un nodo NVR en 'off' se conservan) y se activa centralNvr si no estaba definido.
 */
function migrateCentralNvr() {
  if (db.prepare(`SELECT 1 FROM meta WHERE key = 'central_nvr_v1'`).get()) return;
  db.transaction(() => {
    const col = db.prepare('PRAGMA table_info(cameras)').all().find((c) => c.name === 'record_mode');
    if (col.dflt_value !== `'auto'`) {
      db.exec(`
        ALTER TABLE cameras ADD COLUMN record_mode_v2 TEXT NOT NULL DEFAULT 'auto';
        UPDATE cameras SET record_mode_v2 = record_mode;
        ALTER TABLE cameras DROP COLUMN record_mode;
        ALTER TABLE cameras RENAME COLUMN record_mode_v2 TO record_mode;
      `);
    }
    db.prepare(`UPDATE cameras SET record_mode = 'auto' WHERE record_mode = 'off' AND nvr_id IS NULL`).run();
    let settings = {};
    try {
      settings = JSON.parse(db.prepare(`SELECT value FROM meta WHERE key = 'video_settings'`).get()?.value ?? '{}') ?? {};
    } catch {
      /* ajuste ilegible: se reescribe */
    }
    if (settings.centralNvr === undefined) {
      db.prepare(`INSERT INTO meta(key, value) VALUES ('video_settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(JSON.stringify({ ...settings, centralNvr: true }));
    }
    db.prepare(`INSERT INTO meta(key, value) VALUES ('central_nvr_v1', ?)`).run(now());
  })();
}

/** Segundo factor (1.23.0): clave y códigos por usuario, plazo de alta y roles que lo exigen (por defecto, ninguno lo exige). */
function migrateTotp() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_totp (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      secret_enc TEXT NOT NULL,
      enabled_at TEXT NOT NULL,
      last_step INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS totp_recovery (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      used_at TEXT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_totp_recovery_user ON totp_recovery(user_id);
  `);
  addColumnIfMissing('users', 'totp_deadline', 'TEXT NULL');
  addColumnIfMissing('roles', 'totp_required', 'INTEGER NOT NULL DEFAULT 0');
  // Los tokens que ya existían son de escritorios anteriores: siguen funcionando sin alta.
  addColumnIfMissing('api_tokens', 'legacy_client', 'INTEGER NOT NULL DEFAULT 1');
  // 1.23.4: el segundo factor ya no se exige por defecto. Se limpia la exigencia que las versiones
  // anteriores fijaban automáticamente al rol Administrador; sigue activable desde Seguridad.
  if (!db.prepare(`SELECT 1 FROM meta WHERE key = 'totp_default_off_v1'`).get()) {
    db.transaction(() => {
      db.prepare('UPDATE roles SET totp_required = 0 WHERE name = ?').run(ADMIN);
      db.prepare('UPDATE users SET totp_deadline = NULL').run();
      db.prepare(`INSERT INTO meta(key, value) VALUES ('totp_default_off_v1', ?)`).run(now());
    })();
  }
}

/**
 * Contadores correlativos que nunca se reutilizan (meta 'credential_seq' y 'company_seq'). Se inicializan con el mayor
 * número existente (los números actuales se conservan) y las empresas sin número reciben uno en orden de alta.
 */
function migrateAccreditationSequences() {
  db.transaction(() => {
    const ins = db.prepare('INSERT OR IGNORE INTO meta(key, value) VALUES (?, ?)');
    ins.run('credential_seq', String(db.prepare('SELECT COALESCE(MAX(credential_number), 0) AS n FROM credentials').get().n));
    ins.run('company_seq', String(db.prepare('SELECT COALESCE(MAX(number), 0) AS n FROM companies').get().n));
    for (const c of db.prepare('SELECT id FROM companies WHERE number IS NULL ORDER BY id').all()) {
      db.prepare('UPDATE companies SET number = ? WHERE id = ?').run(nextSeq('company_seq'), c.id);
    }
  })();
}

/**
 * Siguiente valor de un contador correlativo (meta). Llamar dentro de una transacción: si ésta se revierte, el
 * contador también. Nunca devuelve un valor ya entregado, aunque se eliminen filas.
 */
export function nextSeq(key) {
  db.prepare(`UPDATE meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = ?`).run(key);
  return Number(db.prepare('SELECT value FROM meta WHERE key = ?').get(key).value);
}

/**
 * Salud de cámaras y nodos (1.22.1), idempotente: sujeto cámara en alarm_events y las tres alarmas de sistema
 * (se crean si faltan, identificadas por alarms.system_key; el nombre y la configuración se pueden editar).
 */
const SYSTEM_ALARMS = [
  { key: 'camera_offline', name: 'Cámara sin conexión', priority: 3, description: 'Una cámara dejó de responder. Se cierra sola al recuperarse.' },
  { key: 'camera_not_recording', name: 'Cámara sin grabar', priority: 4, description: 'Una cámara con grabación continua no está entregando video al servidor. Se cierra sola al reanudarse.' },
  { key: 'node_offline', name: 'Nodo NVR sin conexión', priority: 4, description: 'Un nodo NVR dejó de responder. Se cierra sola al recuperarse.' },
];
function migrateHealth() {
  addColumnIfMissing('alarm_events', 'camera_id', 'INTEGER NULL');
  addColumnIfMissing('alarms', 'system_key', 'TEXT NULL');
  const has = db.prepare('SELECT 1 FROM alarms WHERE system_key = ?');
  const ins = db.prepare(`INSERT INTO alarms(name, priority, description, enabled, trigger_type, allow_manual, system_key, created_at) VALUES (?,?,?,1,'manual',0,?,?)`);
  for (const a of SYSTEM_ALARMS) if (!has.get(a.key)) ins.run(a.name, a.priority, a.description, a.key, now());
}

/** Registra el estado de una cámara en camera_status_log solo si cambió respecto del último registrado. */
export function logCameraStatus(cameraId, status) {
  const last = db.prepare('SELECT status FROM camera_status_log WHERE camera_id = ? ORDER BY ts DESC, id DESC LIMIT 1').get(cameraId);
  if (last?.status === status) return;
  db.prepare('INSERT INTO camera_status_log(camera_id, status, ts) VALUES (?,?,?)').run(cameraId, status, now());
}

export function audit(userId, action, detail = null) {
  db.prepare('INSERT INTO audit_log(user_id, action, detail, ts) VALUES (?,?,?,?)').run(
    userId ?? null,
    action,
    detail == null ? null : typeof detail === 'string' ? detail : JSON.stringify(detail),
    now()
  );
}
