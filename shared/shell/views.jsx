import DevicesTask from '../pages/DevicesTask.jsx';
import VideoTask from '../pages/VideoTask.jsx';
import AlarmsTask from '../pages/AlarmsTask.jsx';
import IncidentsTask from '../pages/IncidentsTask.jsx';
import AutomationsTask from '../pages/AutomationsTask.jsx';
import UsersTask from '../pages/UsersTask.jsx';
import AuditTask from '../pages/AuditTask.jsx';
import ChangePassword from '../pages/ChangePassword.jsx';
import LicenseTask from '../pages/LicenseTask.jsx';
import BackupTask from '../pages/BackupTask.jsx';
import SecurityTask from '../pages/SecurityTask.jsx';
import ReportsTask from '../pages/ReportsTask.jsx';
import MapsTask from '../pages/MapsTask.jsx';
import CredentialsTask from '../pages/CredentialsTask.jsx';
import ModulesTask from '../pages/ModulesTask.jsx';
import CardReaderTask from '../pages/CardReaderTask.jsx';
import TelephonyTask from '../pages/TelephonyTask.jsx';
import VideoLive from '../pages/ops/VideoLive.jsx';
import AccessControl from '../pages/ops/AccessControl.jsx';
import MapsLive from '../pages/ops/MapsLive.jsx';
import Monitor from '../pages/ops/Monitor.jsx';
import Alarms from '../pages/ops/Alarms.jsx';
import Incidents from '../pages/ops/Incidents.jsx';
import AlarmView from '../pages/ops/AlarmView.jsx';
import OperatorPasswords from '../pages/ops/OperatorPasswords.jsx';
import Operators from '../pages/ops/Operators.jsx';
import Calls from '../pages/ops/Calls.jsx';
import Playback from '../pages/ops/Playback.jsx';

export const TITLES = {
  home: 'Inicio',
  monitor: 'Monitoreo',
  alarms: 'Alarmas',
  incidents: 'Incidencias',
  video: 'Video en vivo',
  playback: 'Reproducción',
  access: 'Control de Acceso',
  maps: 'Mapas',
  calls: 'Llamadas',
  'cfg-maps': 'Mapas (editor)',
  credentials: 'Acreditaciones',
  'card-reader': 'Lector de tarjetas',
  operators: 'Contraseñas de operadores',
  'operators-live': 'Operadores',
  devices: 'Dispositivos',
  'cfg-video': 'Video (cámaras)',
  'cfg-alarms': 'Alarmas (definiciones)',
  'cfg-incidents': 'Protocolos',
  automations: 'Automatizaciones',
  users: 'Usuarios',
  audit: 'Auditoría',
  reports: 'Informes',
  telephony: 'Telefonía',
  modules: 'Módulos',
  license: 'Licencia',
  backup: 'Respaldo',
  security: 'Seguridad',
  'change-password': 'Cambiar contraseña',
  alarm: 'Alarma',
};

// Pestañas con parámetro: 'alarm:<id del evento>' (una por alarma). El resto de las vistas no lleva parámetro.
export const baseOf = (v) => String(v).split(':')[0];
export const paramOf = (v) => String(v).slice(String(v).indexOf(':') + 1);

// Pantallas de configuración: vista -> módulo requerido (Usuarios exige escritura).
export const CONFIG_VIEWS = {
  devices: { module: 'devices' },
  'cfg-video': { module: 'video' },
  'cfg-alarms': { module: 'alarms' },
  'cfg-incidents': { module: 'incidents' },
  automations: { module: 'automations' },
  'cfg-maps': { module: 'maps', level: 'write' },
  users: { module: 'users', level: 'write' },
  audit: { module: 'audit' },
  reports: { module: 'reports' },
};

/** Vista -> contenido del módulo (cada módulo abierto queda montado en su pestaña). */
export const VIEW_ELEMENTS = {
  alarm: (param, ctx) => <AlarmView eventId={Number(param)} onMeta={ctx.onMeta} onClosed={ctx.onClosed} />,
  video: () => <VideoLive />,
  playback: () => <Playback />,
  access: () => <AccessControl />,
  maps: () => <MapsLive />,
  'cfg-maps': () => <MapsTask />,
  credentials: () => <CredentialsTask />,
  'card-reader': () => <CardReaderTask />,
  calls: () => <Calls />,
  monitor: () => <Monitor />,
  alarms: () => <Alarms />,
  incidents: (param, ctx) => <Incidents onAllClosed={ctx.onIncidentsDone} />,
  operators: () => <OperatorPasswords />,
  'operators-live': () => <Operators />,
  devices: () => <DevicesTask />,
  'cfg-video': () => <VideoTask />,
  'cfg-alarms': () => <AlarmsTask />,
  'cfg-incidents': () => <IncidentsTask />,
  automations: () => <AutomationsTask />,
  users: () => <UsersTask />,
  audit: () => <AuditTask />,
  reports: () => <ReportsTask />,
  telephony: () => <TelephonyTask />,
  modules: () => <ModulesTask />,
  license: () => <LicenseTask />,
  backup: () => <BackupTask />,
  security: () => <SecurityTask />,
  'change-password': () => <ChangePassword />,
};

/** ¿Puede el usuario abrir esta vista? `auth` = useAuth() del anfitrión (contrato en shared/authContract.js). */
export function viewAllowed(v, auth) {
  const { user, can, canManageOperatorPasswords, hasPrivilege } = auth;
  if (!user) return false;
  const b = baseOf(v);
  if (b === 'alarm') return /^alarm:\d+$/.test(v) && can('alarms', 'read');
  if (b === 'operators') return canManageOperatorPasswords();
  if (b === 'operators-live') return hasPrivilege('assign_profiles');
  if (b === 'calls') return hasPrivilege('make_calls');
  if (b === 'playback') return hasPrivilege('video:playback') && can('video', 'read');
  if (b === 'telephony') return hasPrivilege('manage_telephony');
  if (b === 'home' || b === 'change-password') return true;
  if (b === 'card-reader') return can('card_reader', 'read');
  if (b === 'modules' || b === 'license' || b === 'backup' || b === 'security') return !!user.roles?.includes('Administrador');
  if (CONFIG_VIEWS[b]) return can(CONFIG_VIEWS[b].module, CONFIG_VIEWS[b].level ?? 'read');
  return can(b, 'read');
}

// --- URL con hash (web): 'home' <-> '#/', 'video' <-> '#/video', 'alarm:12' <-> '#/alarm/12' ---
export const viewToHash = (v) => (v === 'home' ? '#/' : `#/${String(v).replace(':', '/')}`);
export function hashToView(hash) {
  const p = String(hash ?? '').replace(/^#\/?/, '').replace(/\/+$/, '');
  if (!p) return 'home';
  const [b, ...rest] = p.split('/');
  const v = rest.length ? `${b}:${rest.join('/')}` : b;
  return VIEW_ELEMENTS[baseOf(v)] || v === 'home' ? v : 'home';
}
