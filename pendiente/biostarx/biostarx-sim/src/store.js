// Estado del simulador: semilla, persistencia en data/state.json y credenciales.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Codigos de evento usados (nombres al estilo BioStar). Ver README: los codigos exactos no estan confirmados
// por la documentacion publica; el cliente de OmniGuard tambien clasifica por nombre.
export const EVENT_TYPES = [
  { code: '4097', name: 'VERIFY_SUCCESS_ID_FINGERPRINT', description: 'Acceso concedido (huella)' },
  { code: '4099', name: 'VERIFY_SUCCESS_ID_FACE', description: 'Acceso concedido (rostro)' },
  { code: '4102', name: 'VERIFY_SUCCESS_CARD', description: 'Acceso concedido (tarjeta)' },
  { code: '4352', name: 'VERIFY_FAIL_ID', description: 'Acceso denegado (usuario)' },
  { code: '4358', name: 'VERIFY_FAIL_CARD', description: 'Acceso denegado (tarjeta)' },
  { code: '20224', name: 'DEVICE_TAMPERING_ON', description: 'Sabotaje del equipo' },
  { code: '20480', name: 'DOOR_FORCED_OPEN', description: 'Puerta forzada' },
  { code: '20481', name: 'DOOR_HELD_OPEN', description: 'Puerta abierta demasiado tiempo' },
  { code: '20482', name: 'DOOR_OPEN_REQUEST', description: 'Puerta abierta por comando' },
  { code: '20736', name: 'DOOR_UNLOCKED', description: 'Puerta desbloqueada' },
  { code: '20737', name: 'DOOR_LOCKED', description: 'Puerta bloqueada' },
  { code: '20738', name: 'DOOR_RELEASED', description: 'Puerta liberada' },
  { code: '20992', name: 'DEVICE_CONNECTED', description: 'Equipo conectado' },
  { code: '20993', name: 'DEVICE_DISCONNECTED', description: 'Equipo desconectado' },
];

const ALARM_CODES = new Set(['20224', '20480', '20481', '20993']);
export const isAlarmCode = (c) => ALARM_CODES.has(String(c));

function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(pw, salt, 32).toString('hex') };
}
export function checkPassword(admin, pw) {
  const { hash } = hashPassword(String(pw ?? ''), admin.salt);
  const a = Buffer.from(hash, 'hex'); const b = Buffer.from(admin.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const g = (id, name) => ({ id: String(id), name });

function seed() {
  const deviceTypes = [
    { id: '1', name: 'BioStation 3', code: 'BS3', capability: { card: true, fingerprint: true, face: false, relay: 2, rs485: 1 } },
    { id: '2', name: 'FaceStation F2', code: 'FSF2', capability: { card: true, fingerprint: false, face: true, relay: 1, rs485: 1 } },
    { id: '3', name: 'X-Station 2', code: 'XS2', capability: { card: true, fingerprint: false, face: false, relay: 2, rs485: 1 } },
    { id: '4', name: 'OM-120', code: 'OM120', capability: { slave: true, relay: 4, rs485: 1 } },
  ];
  const mkDev = (id, name, typeId, ip, status, serial) => ({
    id: String(id), name, device_group_id: g(1, 'All Devices'),
    device_type_id: g(typeId, deviceTypes.find((t) => t.id === String(typeId)).name),
    lan: { ip, port: '51211', mode: 'static', gateway: '192.168.10.1', subnet_mask: '255.255.255.0' },
    status, serial_number: serial, firmware_version: '1.4.2', last_sync: null, authentication_mode: 'card_or_fingerprint',
    slaves: [], alarm: false,
  });
  const mkAvail = (id, name, typeId, ip) => ({
    id: String(id), name, device_type_id: g(typeId, deviceTypes.find((t) => t.id === String(typeId)).name),
    lan: { ip, port: '51211', mode: 'static', gateway: '192.168.10.1', subnet_mask: '255.255.255.0' },
    serial_number: `SN${id}`, firmware_version: '1.4.2',
  });
  const mkDoor = (id, name, devId, devName, relay) => ({
    id: String(id), name, door_group_id: g(1, 'All Doors'), entry_device_id: g(devId, devName),
    relay_output_index: relay, open_duration: 3, held_open_duration: 10,
    runtime: { mode: 'normal', unlockUntil: 0, openUntil: 0, alarm: null, sensor: false },
  });
  return {
    version: 1,
    nextId: { device: 1000, door: 100, user: 2000, card: 500, group: 100, event: 1, alert: 1, generic: 100 },
    deviceTypes,
    devices: [
      mkDev(541000001, 'Entrada principal', 1, '192.168.10.21', '1', 'BS3-0001'),
      mkDev(542000002, 'Oficinas', 2, '192.168.10.22', '1', 'FSF2-0002'),
    ],
    discoverable: [
      mkAvail(543000010, 'X-Station 2 nuevo', 3, '192.168.10.31'),
      mkAvail(544000011, 'BioStation 3 nuevo', 1, '192.168.10.32'),
      mkAvail(545000012, 'FaceStation F2 nuevo', 2, '192.168.10.33'),
    ],
    deviceGroups: [g(1, 'All Devices')],
    doors: [
      mkDoor(1, 'Puerta principal', 541000001, 'Entrada principal', 0),
      mkDoor(2, 'Oficinas', 542000002, 'Oficinas', 0),
      mkDoor(3, 'Bodega', 541000001, 'Entrada principal', 1),
    ],
    doorGroups: [g(1, 'All Doors')],
    userGroups: [g(1, 'All Users')],
    users: [
      { user_id: '1001', name: 'Ana Perez', email: 'ana@example.com', status: 'AC', user_group_id: g(1, 'All Users'),
        start_datetime: '2026-01-01T00:00:00.00Z', expiry_datetime: '2030-12-31T23:59:00.00Z', pin: null, photo: '',
        cards: [{ card_id: 'CARD0001' }], access_groups: [g(1, 'Todos')], fingerprint_templates: [], face_templates: [], exported_to: [] },
      { user_id: '1002', name: 'Luis Gomez', email: 'luis@example.com', status: 'AC', user_group_id: g(1, 'All Users'),
        start_datetime: '2026-01-01T00:00:00.00Z', expiry_datetime: '2030-12-31T23:59:00.00Z', pin: null, photo: '',
        cards: [{ card_id: 'CARD0002' }], access_groups: [g(1, 'Todos')], fingerprint_templates: [], face_templates: [], exported_to: [] },
    ],
    cards: [
      { id: '1', card_id: 'CARD0001', display_card_id: '0001', card_type: g(1, 'CSN'), is_blocked: false, user_id: '1001' },
      { id: '2', card_id: 'CARD0002', display_card_id: '0002', card_type: g(1, 'CSN'), is_blocked: false, user_id: '1002' },
      { id: '3', card_id: 'CARD0003', display_card_id: '0003', card_type: g(1, 'CSN'), is_blocked: false, user_id: null },
    ],
    cardTypes: [g(1, 'CSN'), g(2, 'Wiegand'), g(3, 'Secure Credential')],
    blacklist: [],
    wiegandFormats: [
      { id: '1', name: 'Wiegand 26 bit', total_bits: 26 },
      { id: '2', name: 'Wiegand 34 bit', total_bits: 34 },
    ],
    accessLevels: [{ id: '1', name: 'Acceso total', description: '', door_ids: ['1', '2', '3'], schedule_id: g(1, 'Siempre') }],
    accessGroups: [{ id: '1', name: 'Todos', description: '', access_levels: [g(1, 'Acceso total')], user_groups: [g(1, 'All Users')] }],
    schedules: [{ id: '1', name: 'Siempre', description: '24/7', use_daily_iteration: false, days: [] }],
    holidayGroups: [{ id: '1', name: 'Feriados 2026', holidays: [{ date: '2026-12-25', name: 'Navidad' }] }],
    zones: [{ id: '1', name: 'Antipassback entrada', zone_type: 'APB', door_ids: ['1'], status: 'enabled' }],
    elevators: [{ id: '1', name: 'Ascensor A', device_id: g(541000001, 'Entrada principal'), floors: 8,
      runtime: { mode: 'normal', alarm: null } }],
    firmwares: [
      { id: '1', version: '1.4.3', device_type_id: g(1, 'BioStation 3'), filename: 'bs3_1.4.3.bin' },
      { id: '2', version: '1.5.0', device_type_id: g(2, 'FaceStation F2'), filename: 'fsf2_1.5.0.bin' },
    ],
    alerts: [],
    events: [],
    admin: null,
  };
}

export function loadState(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'state.json');
  let state;
  let password = null;
  try { state = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { state = null; }
  if (!state || typeof state !== 'object' || state.version !== 1) state = seed();
  if (!state.admin) {
    password = crypto.randomBytes(9).toString('base64url');
    state.admin = { login_id: 'admin', ...hashPassword(password) };
    fs.writeFileSync(path.join(dataDir, 'credenciales.txt'),
      `Simulador BioStar X\r\nUsuario: admin\r\nContrasena: ${password}\r\n`, 'utf8');
  }
  let timer = null;
  const save = () => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(state));
    fs.renameSync(file + '.tmp', file);
  };
  return {
    state, newPassword: password,
    touch() { if (!timer) timer = setTimeout(() => { timer = null; try { save(); } catch { /* ignora */ } }, 250); },
    flush() { if (timer) { clearTimeout(timer); timer = null; } try { save(); } catch { /* ignora */ } },
  };
}
