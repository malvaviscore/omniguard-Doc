import { useAuth } from '@app/auth.jsx';
import {
  IconVideo, IconAccess, IconAlarm, IconIncident, IconDevices, IconUsers, IconAudit, IconAutomation, IconKey, IconLicense, IconMap, IconCredential, IconCardReader, IconReport, IconOperators, IconPhone, IconTelephony, IconBackup, IconLock, IconModules,
} from '../icons.jsx';

// Operación: pantallas nativas de operación.
const OPERATION = [
  { view: 'monitor', module: 'monitor', label: 'Monitoreo', desc: 'Estado de dispositivos', Icon: IconDevices },
  { view: 'alarms', module: 'alarms', label: 'Alarmas', desc: 'Activas, historial y disparo', Icon: IconAlarm },
  { view: 'incidents', module: 'incidents', label: 'Incidencias', desc: 'Protocolos en curso', Icon: IconIncident },
  { view: 'video', module: 'video', label: 'Video en vivo', desc: 'Cámaras y grilla de video', Icon: IconVideo },
  { view: 'access', module: 'access', label: 'Control de Acceso', desc: 'Dispositivos, salidas y eventos', Icon: IconAccess },
  { view: 'maps', module: 'maps', label: 'Mapas', desc: 'Planos en vivo con estado y control', Icon: IconMap },
  { view: 'card-reader', module: 'card_reader', label: 'Lector de tarjetas', desc: 'Leer los datos de una tarjeta', Icon: IconCardReader },
];

// Configuración: pantallas nativas (compartidas con la consola web). Control de Acceso ya incluye su configuración.
const CONFIG = [
  { view: 'credentials', module: 'credentials', label: 'Acreditaciones', desc: 'Tarjetas DESFire, empresas y zonas', Icon: IconCredential },
  { view: 'devices', module: 'devices', label: 'Dispositivos', desc: 'Alta y configuración', Icon: IconDevices },
  { view: 'cfg-video', module: 'video', label: 'Video', desc: 'Cámaras y streams', Icon: IconVideo },
  { view: 'cfg-alarms', module: 'alarms', label: 'Alarmas', desc: 'Definiciones de alarmas', Icon: IconAlarm },
  { view: 'cfg-incidents', module: 'incidents', label: 'Protocolos', desc: 'Protocolos de actuación', Icon: IconIncident },
  { view: 'automations', module: 'automations', label: 'Automatizaciones', desc: 'Reglas y acciones', Icon: IconAutomation },
  { view: 'cfg-maps', module: 'maps', label: 'Mapas', desc: 'Editor de planos', Icon: IconMap, needsWrite: true },
  { view: 'users', module: 'users', label: 'Usuarios', desc: 'Cuentas, roles y permisos', Icon: IconUsers, needsWrite: true },
  { view: 'audit', module: 'audit', label: 'Auditoría', desc: 'Registro de eventos', Icon: IconAudit },
  { view: 'reports', module: 'reports', label: 'Informes', desc: 'Reportes en pantalla, Excel y PDF', Icon: IconReport },
  { view: 'telephony', privilege: 'manage_telephony', label: 'Telefonía', desc: 'Intercomunicadores, audios y Asterisk', Icon: IconTelephony },
  { view: 'modules', admin: true, label: 'Módulos', desc: 'Activar o desactivar funciones', Icon: IconModules },
  { view: 'license', admin: true, label: 'Licencia', desc: 'Estado y carga de licencia', Icon: IconLicense },
  { view: 'backup', admin: true, label: 'Respaldo', desc: 'Copias cifradas y espacio en disco', Icon: IconBackup },
  { view: 'security', admin: true, label: 'Seguridad', desc: 'HTTPS, certificado y segundo factor', Icon: IconLock },
];

const Tile = ({ label, desc, Icon, onClick }) => (
  <a href="#" className="tile" onClick={(e) => { e.preventDefault(); onClick(); }}>
    <Icon />
    <span className="tile-label">{label}</span>
    <span className="tile-desc">{desc}</span>
  </a>
);

export default function Home({ go }) {
  const { can, canManageOperatorPasswords, hasPrivilege, user } = useAuth();
  const isAdmin = !!user?.roles?.includes('Administrador');

  const operation = OPERATION.filter((t) => can(t.module, 'read'));
  const operatorPw = canManageOperatorPasswords();
  const operatorsLive = hasPrivilege('assign_profiles');
  const callsPage = hasPrivilege('make_calls');
  const playbackPage = hasPrivilege('video:playback') && can('video', 'read');
  const config = CONFIG.filter((t) => (t.admin ? isAdmin : t.privilege ? hasPrivilege(t.privilege) : can(t.module, t.needsWrite ? 'write' : 'read')));

  const nothing = operation.length === 0 && !operatorPw && !operatorsLive && !callsPage && !playbackPage && config.length === 0;

  return (
    <div className="home">
      {nothing && <div className="msg">Su rol no tiene módulos habilitados.</div>}
      {(operation.length > 0 || operatorPw || operatorsLive || callsPage || playbackPage) && (
        <>
          <h2>Operación</h2>
          <div className="tiles">
            {operation.map(({ view, label, desc, Icon }) => (
              <Tile key={view} label={label} desc={desc} Icon={Icon} onClick={() => go(view)} />
            ))}
            {playbackPage && <Tile label="Reproducción" desc="Grabaciones de las cámaras por fecha y hora" Icon={IconVideo} onClick={() => go('playback')} />}
            {callsPage && <Tile label="Llamadas" desc="Teclado, directorio, historial y megafonía" Icon={IconPhone} onClick={() => go('calls')} />}
            {operatorsLive && (
              <Tile label="Operadores" desc="Conectados, disponibilidad y perfiles" Icon={IconOperators} onClick={() => go('operators-live')} />
            )}
            {operatorPw && (
              <Tile label="Contraseñas de operadores" desc="Restablecer contraseñas" Icon={IconKey} onClick={() => go('operators')} />
            )}
          </div>
        </>
      )}
      {config.length > 0 && (
        <>
          <h2 className="home-section">Configuración</h2>
          <div className="tiles">
            {config.map(({ view, label, desc, Icon }) => (
              <Tile key={view} label={label} desc={desc} Icon={Icon} onClick={() => go(view)} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
