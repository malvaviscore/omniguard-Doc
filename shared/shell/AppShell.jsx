import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@app/auth.jsx';
import { IconHome, IconKey } from '../icons.jsx';
import ThemeToggle from '../ThemeToggle.jsx';
import PaletteToggle from '../PaletteToggle.jsx';
import Logo from '../Brand.jsx';
import { NavCtx, TabActiveCtx } from '../nav.jsx';
import LicenseBanner from '../components/LicenseBanner.jsx';
import ConnectionIndicator from '../components/ConnectionIndicator.jsx';
import AlarmNotifier from '../components/AlarmNotifier.jsx';
import { ManualTriggerProvider, ManualTriggerButton } from '../components/ManualTrigger.jsx';
import OperatorControl from '../components/OperatorControl.jsx';
import OperatorSignals from '../components/OperatorSignals.jsx';
import QuickCall from '../components/QuickCall.jsx';
import Home from './Home.jsx';
import LicenseGate from './LicenseGate.jsx';
import SoundGate from './SoundGate.jsx';
import { AlarmAutoOpen, ProtocolToasts } from './Globals.jsx';
import SystemBanner from '../components/SystemBanner.jsx';
import { requestIncident } from '../nav.jsx';
import { closeTab } from './tabs.mjs';
import { useLive } from '../components/hooks.jsx';
import { TITLES, VIEW_ELEMENTS, baseOf, paramOf, viewAllowed, viewToHash, hashToView } from './views.jsx';

const Passthrough = ({ children }) => <>{children}</>;

function TopBar({ view, go, title, extras }) {
  const auth = useAuth();
  const { logout, hasPrivilege, moduleEnabled } = auth;
  return (
    <header className="topbar">
      <button className="brand" onClick={() => go('home')} title="Inicio" aria-label="OmniGuard - Inicio">
        <Logo size={24} />
      </button>
      <button className="btn flat" onClick={() => go('home')}>
        <IconHome /> Inicio
      </button>
      <span className="task-name">{title ?? TITLES[view] ?? ''}</span>
      <span className="spacer" />
      {moduleEnabled('alarms') && <OperatorControl />}
      <ManualTriggerButton />
      {extras?.({ go, hasPrivilege })}
      <ConnectionIndicator />
      <SoundGate />
      <QuickCall onOpenCalls={viewAllowed('calls', auth) ? () => go('calls') : undefined} />
      <button className="btn flat" onClick={() => go('change-password')} title="Cambiar mi contraseña">
        <IconKey width={16} height={16} /> Cambiar contraseña
      </button>
      <PaletteToggle />
      <ThemeToggle />
      <button className="btn" onClick={logout}>Cerrar sesión</button>
    </header>
  );
}

/** Barra de pestañas: "Inicio" fija + una por módulo abierto (con ✕ para cerrarla). */
function TabBar({ tabs, active, onActivate, onClose, titleOf, alarmMeta }) {
  const item = (v, closable) => {
    const title = titleOf(v);
    const m = baseOf(v) === 'alarm' ? alarmMeta[paramOf(v)] : null;
    return (
      <div key={v} className={`tab-item${v === active ? ' active' : ''}`} role="presentation" onAuxClick={(e) => closable && e.button === 1 && onClose(v)}>
        <button type="button" role="tab" aria-selected={v === active} className="tab-label" onClick={() => onActivate(v)} title={title}>
          {m?.priority != null && <span className={`tab-prio p${m.priority}${m.state === 'closed' ? ' off' : ''}`} aria-hidden="true" />}
          {title}
        </button>
        {closable && (
          <button type="button" className="tab-close" title={`Cerrar ${title}`} aria-label={`Cerrar ${title}`} onClick={() => onClose(v)}>
            ✕
          </button>
        )}
      </div>
    );
  };
  return (
    <nav className="tabbar" role="tablist" aria-label="Módulos abiertos">
      {item('home', false)}
      {tabs.map((v) => item(v, true))}
    </nav>
  );
}

/**
 * Shell único de OmniGuard (web y escritorio): barra superior de operador, pestañas, Inicio por permisos y avisos globales.
 * Props de plataforma:
 *   Wrapper                componente que envuelve todo (p. ej. PhoneProvider del escritorio)
 *   renderGlobals({openRef})  elementos globales extra (p. ej. CallPopups)
 *   renderTopbarExtras({go, hasPrivilege})  botones/indicadores extra de la barra superior (p. ej. PhoneIndicator)
 *   syncHash               refleja la pestaña activa en la URL (#/video, #/alarm/12) y la lee al cargar / navegar
 * Debe montarse con el usuario ya autenticado (y sin cambio de contraseña pendiente).
 * Sin licencia activa no se monta nada de esto (ver LicenseGate).
 */
export default function AppShell(props) {
  return (
    <LicenseGate>
      <Shell {...props} />
    </LicenseGate>
  );
}

function Shell({ Wrapper = Passthrough, renderGlobals, renderTopbarExtras, syncHash = false }) {
  const auth = useAuth();
  const { user, can, moduleEnabled } = auth;
  const initial = syncHash ? hashToView(window.location.hash) : 'home';
  // Pestañas abiertas (sin Inicio, que es fija) y la activa, en un solo estado con una referencia sincronizada:
  // dos cierres en el mismo tick (incidente colaborativo con hijos) se aplican uno sobre el otro.
  const [tabState, setTabState] = useState(() => ({ tabs: initial === 'home' ? [] : [initial], active: initial }));
  const tabsRef = useRef(tabState);
  const setNav = useCallback((fn) => {
    const next = fn(tabsRef.current);
    if (next === tabsRef.current) return false;
    tabsRef.current = next;
    setTabState(next);
    return true;
  }, []);
  const { tabs, active } = tabState;
  const replaceHash = useRef(false); // al cerrar sola la pestaña activa no se agrega otra entrada al historial
  const [closedNotices, setClosedNotices] = useState([]); // avisos "… cerrada" con opción de volver a verla
  const [alarmMeta, setAlarmMeta] = useState({}); // eventId -> { name, priority, state } (título de las pestañas de alarma)
  const autoOpened = useRef(new Set()); // eventos cuya pestaña ya se abrió sola en esta sesión
  const onMeta = useCallback((id, m) => setAlarmMeta((s) => (JSON.stringify(s[id]) === JSON.stringify(m) ? s : { ...s, [id]: m })), []);
  const titleOf = (v) => {
    if (baseOf(v) !== 'alarm') return TITLES[v] ?? v;
    const m = alarmMeta[paramOf(v)];
    return `Alarma · ${m?.name ?? `#${paramOf(v)}`}${m?.state === 'closed' ? ' (cerrada)' : ''}`;
  };

  const allowed = (v) => viewAllowed(v, auth);

  // El Administrador cambió los módulos: se recargan los permisos (las pestañas que ya no correspondan se cierran solas).
  useLive(['modules:changed'], (m) => m && auth.refreshUser?.());

  // Abre un módulo (o solo lo activa si ya está abierto).
  const open = (v) => {
    if (v !== 'home' && (!VIEW_ELEMENTS[baseOf(v)] || !allowed(v))) return;
    setNav((s) => ({ tabs: v === 'home' || s.tabs.includes(v) ? s.tabs : [...s.tabs, v], active: v }));
  };
  const close = useCallback((v) => setNav((s) => closeTab(s, v)), [setNav]);
  const openRef = useRef(open);
  openRef.current = open;

  const dropNotice = useCallback((id) => setClosedNotices((l) => l.filter((x) => x.id !== id)), []);
  /** Cierra sola la pestaña de algo que terminó y deja un aviso breve para volver a verlo. */
  const autoClose = useCallback((view, text, incidentId = null) => {
    const wasActive = tabsRef.current.active === view;
    if (!setNav((s) => closeTab(s, view))) return;
    if (wasActive) replaceHash.current = true;
    const id = `${view}:${Date.now()}`;
    setClosedNotices((l) => [...l.slice(-3), { id, view, text, incidentId }]);
    setTimeout(() => dropNotice(id), 8000);
  }, [setNav, dropNotice]);
  const onAlarmClosed = useCallback((eventId, name) => {
    autoOpened.current.add(eventId); // no se vuelve a abrir sola
    autoClose(`alarm:${eventId}`, `Alarma «${name}» cerrada`);
  }, [autoClose]);
  const onIncidentsDone = useCallback((incident) => autoClose('incidents', `Incidencia «${incident.title}» cerrada`, incident.id), [autoClose]);
  const viewNotice = (n) => {
    if (n.incidentId != null) requestIncident(n.incidentId);
    openRef.current(n.view);
    dropNotice(n.id);
  };

  // Si un módulo deja de estar permitido (cambio de permisos), se cierra su pestaña.
  useEffect(() => {
    if (!user) return;
    setNav((s) => {
      const ok = s.tabs.filter((v) => allowed(v));
      if (ok.length === s.tabs.length) return s;
      return { tabs: ok, active: ok.includes(s.active) ? s.active : 'home' };
    });
  });

  useEffect(() => {
    document.title = `OmniGuard · ${titleOf(active)}`;
  });

  // Web: la pestaña activa vive en la URL (hash). Adelante/atrás del navegador y enlaces compartidos abren la pestaña.
  useEffect(() => {
    if (!syncHash) return undefined;
    const apply = () => {
      const v = hashToView(window.location.hash);
      if (v !== tabsRef.current.active) openRef.current(v);
    };
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, [syncHash]);
  const shown = tabs.filter((v) => allowed(v));
  const current = active === 'home' || shown.includes(active) ? active : 'home';
  useEffect(() => {
    if (!syncHash) return;
    const h = viewToHash(current);
    const url = `${window.location.pathname}${window.location.search}${h}`;
    if (replaceHash.current) {
      replaceHash.current = false;
      window.history.replaceState(null, '', url);
    } else if (window.location.hash !== h) window.history.pushState(null, '', url);
  }, [syncHash, current]);

  // Navegación para las páginas compartidas: '/' -> inicio, '/users' -> vista 'users', etc.
  const navigate = useCallback((path) => openRef.current(path === '/' ? 'home' : String(path).replace(/^\//, '')), []);

  return (
    <NavCtx.Provider value={navigate}>
      <Wrapper>
        <ManualTriggerProvider>
          <AlarmAutoOpen openRef={openRef} opened={autoOpened} allowed={can('alarms', 'read')} />
          <ProtocolToasts openRef={openRef} allowed={can('alarms', 'read') || can('incidents', 'read')} closed={closedNotices} onViewClosed={viewNotice} onDropClosed={dropNotice} />
          {moduleEnabled('alarms') && <AlarmNotifier openRef={openRef} activeView={current} />}
          <OperatorSignals openRef={openRef} />
          {renderGlobals?.({ openRef })}
          <div className="app">
            <TopBar view={current} go={open} title={titleOf(current)} extras={renderTopbarExtras} />
            <TabBar tabs={shown} active={current} onActivate={open} onClose={close} titleOf={titleOf} alarmMeta={alarmMeta} />
            <LicenseBanner onOpen={() => open('license')} />
            <SystemBanner onOpen={open} />
            {auth.recoveryLeft != null && (
              <div className="license-banner expiring" role="status">
                <span>Ingresó con un código de recuperación. Le quedan {auth.recoveryLeft}.</span>
                <a href="#" onClick={(e) => { e.preventDefault(); open('change-password'); }}>Generar nuevos</a>
                <button type="button" className="btn small flat" onClick={auth.dismissRecovery} aria-label="Descartar aviso">✕</button>
              </div>
            )}
            <main className="content">
              <div className="tab-pane" hidden={current !== 'home'}>
                <TabActiveCtx.Provider value={current === 'home'}>
                  <Home go={open} />
                </TabActiveCtx.Provider>
              </div>
              {shown.map((v) => (
                <div key={v} className="tab-pane" hidden={current !== v}>
                  <TabActiveCtx.Provider value={current === v}>{VIEW_ELEMENTS[baseOf(v)](paramOf(v), { onMeta, onClosed: onAlarmClosed, onIncidentsDone })}</TabActiveCtx.Provider>
                </div>
              ))}
            </main>
          </div>
        </ManualTriggerProvider>
      </Wrapper>
    </NavCtx.Provider>
  );
}
