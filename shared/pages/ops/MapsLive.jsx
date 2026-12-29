import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, fmtDate } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useNav, requestPlayback } from '@shared/nav.jsx';
import { useDevices, useLive, STATUS_LABEL, StatusDot } from '@shared/components/hooks.jsx';
import { useConfigSync } from '@shared/components/useConfigSync.jsx';
import { useMapImage } from '@shared/components/useMapImage.jsx';
import MapCanvas, { MapMarker, ItemIcon, kindText } from '@shared/components/MapCanvas.jsx';
import { EventText, useIoState } from '@shared/components/AccessIo.jsx';
import VideoCell from '@shared/components/VideoCell.jsx';
import LiveSidePanel from '@shared/components/LiveSidePanel.jsx';
import { useManualTrigger } from '@shared/components/ManualTrigger.jsx';
import { usePhone } from '@shared/phoneCtx.js';

const LS_KEY = 'omnicontrol-maps-last';
const MAX_WINDOWS = 4;
const EVENT_FLASH_MS = 3000;

/** Ventana flotante y movible con el video de una cámara (reutiliza VideoCell, sin tocar su lógica de calidad). */
function CameraWindow({ win, bounds, onClose, onFocus }) {
  const [pos, setPos] = useState({ x: win.x, y: win.y });
  const [mode, setMode] = useState('auto');
  const cellRef = useRef(null);
  const drag = useRef(null);
  const camera = useMemo(() => ({ id: win.cameraId, name: win.name }), [win.cameraId, win.name]);

  const onDown = (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    onFocus(win.key);
    drag.current = { id: e.pointerId, dx: e.clientX - pos.x, dy: e.clientY - pos.y };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const maxX = Math.max(0, (bounds.current?.clientWidth ?? 1000) - 120);
    const maxY = Math.max(0, (bounds.current?.clientHeight ?? 700) - 40);
    setPos({ x: Math.min(maxX, Math.max(0, e.clientX - d.dx)), y: Math.min(maxY, Math.max(0, e.clientY - d.dy)) });
  };
  const onUp = (e) => {
    if (drag.current?.id === e.pointerId) drag.current = null;
  };

  return (
    <div className="float-win" style={{ left: pos.x, top: pos.y, zIndex: 20 + win.z }} onPointerDown={() => onFocus(win.key)}>
      <div className="float-head" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <ItemIcon kind="camera" width={14} height={14} />
        <span className="float-title">{win.name}</span>
        <button type="button" className="btn flat small" title="Cerrar" onClick={() => onClose(win.key)}>✕</button>
      </div>
      <div className="float-body">
        <VideoCell
          ref={cellRef}
          camera={camera}
          index={0}
          selected={false}
          mode={mode}
          onMode={(i, m) => setMode(m)}
          onSelect={() => {}}
          onClear={() => onClose(win.key)}
          onDropCamera={() => {}}
          onToggleFullscreen={() => {
            if (document.fullscreenElement) document.exitFullscreen();
            else cellRef.current?.requestFullscreen?.().catch(() => {});
          }}
        />
      </div>
    </div>
  );
}

const DOOR_MODE_TEXT = { normal: 'Normal', released: 'Liberada', locked: 'Bloqueada' };
// Acciones de puerta: [acción, texto, modo que la deja ya aplicada]
const DOOR_ITEMS = [
  ['open', 'Abrir', null],
  ['release', 'Liberar', 'released'],
  ['lock', 'Bloquear', 'locked'],
  ['normal', 'Normal', 'normal'],
];
/** Por qué una acción de puerta está deshabilitada (o '' si se puede ejecutar). */
function doorDisabledReason(action, mode, canCommand, busy) {
  if (!canCommand) return 'Su usuario no tiene permiso para operar este dispositivo.';
  if (busy) return 'Ejecutando otra acción…';
  const it = DOOR_ITEMS.find((x) => x[0] === action);
  if (it?.[2] && it[2] === mode) return `La puerta ya está en modo ${DOOR_MODE_TEXT[mode].toLowerCase()}.`;
  if (action === 'open' && mode === 'locked') return 'La puerta está bloqueada.';
  return '';
}

/** Menú contextual flotante (clic derecho) de un dispositivo de acceso. */
function DoorMenu({ menu, dev, canCommand, onAction, onClose, onAlarm, intercom, onCard, custom }) {
  const ref = useRef(null);
  useEffect(() => {
    const away = (e) => {
      if (!ref.current?.contains(e.target)) onClose();
    };
    const key = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key);
    window.addEventListener('wheel', onClose, { capture: true, passive: true });
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', key);
      window.removeEventListener('wheel', onClose, true);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
  const mode = dev?.doorMode ?? 'normal';
  const isDoor = dev?.category === 'access';
  const x = Math.min(menu.x, window.innerWidth - 190);
  const y = Math.min(menu.y, window.innerHeight - 230);
  if (custom) {
    // Menú genérico (cámara, mapa enlazado): custom = { title, items: [{ text, onClick, disabled?, title? }] }
    return (
      <div ref={ref} className="door-menu" role="menu" aria-label={custom.title} style={{ left: Math.max(4, x), top: Math.max(4, y) }}>
        <div className="door-menu-head">{custom.title}</div>
        {custom.items.map((it) => (
          <button key={it.text} type="button" role="menuitem" className="door-menu-item" disabled={!!it.disabled} title={it.title || undefined} onClick={() => { it.onClick(); onClose(); }}>
            {it.text}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div ref={ref} className="door-menu" role="menu" aria-label={`${isDoor ? 'Puerta' : 'Dispositivo'} ${dev?.name ?? ''}`} style={{ left: Math.max(4, x), top: Math.max(4, y) }}>
      <div className="door-menu-head">{dev?.name}{isDoor ? ` · ${DOOR_MODE_TEXT[mode]}` : ''}</div>
      {onCard && (
        <button type="button" role="menuitem" className="door-menu-item" onClick={() => { onCard(dev); onClose(); }}>
          Ver ficha
        </button>
      )}
      {isDoor && DOOR_ITEMS.map(([action, text]) => {
        const why = doorDisabledReason(action, mode, canCommand, false);
        return (
          <button key={action} type="button" role="menuitem" className="door-menu-item" disabled={!!why} title={why || undefined} onClick={() => { onAction(dev, action); onClose(); }}>
            {text}
          </button>
        );
      })}
      {intercom?.canCall && (
        <button type="button" role="menuitem" className="door-menu-item" disabled={!!intercom.callDisabled} title={intercom.callDisabled || undefined} onClick={() => { intercom.onCall(dev); onClose(); }}>
          Llamar
        </button>
      )}
      {intercom?.canDoor && (
        <button type="button" role="menuitem" className="door-menu-item" onClick={() => { intercom.onDoor(dev); onClose(); }}>
          Abrir puerta
        </button>
      )}
      {onAlarm && (
        <button type="button" role="menuitem" className="door-menu-item alarm" onClick={() => { onAlarm(dev); onClose(); }}>
          Activar alarma…
        </button>
      )}
    </div>
  );
}

/** Tarjeta flotante con el estado de un dispositivo y, si corresponde, sus salidas. */
function DeviceCard({ dev, item, canCommand, lastEvent, onClose, onDoor, intercom }) {
  const [feedback, setFeedback] = useState(null);
  const isAccess = dev?.category === 'access';
  const ioState = useIoState(isAccess ? dev.id : null);
  useEffect(() => setFeedback(null), [dev?.id]);
  if (!dev) return null;
  const io = dev.ioConfig ?? null;
  const doors = (io?.inputs ?? []).filter((i) => i.type === 'door');
  const locks = (io?.outputs ?? []).filter((o) => o.type === 'lock' && doors.some((d) => d.output === o.n));

  return (
    <div className="map-card" role="dialog" aria-label={`Dispositivo ${dev.name}`}>
      <div className="map-card-head">
        <ItemIcon kind="device" category={dev.category} data={dev} width={18} height={18} />
        <strong className="map-card-title">{item.label ? `${dev.name} (${item.label})` : dev.name}</strong>
        <button type="button" className="btn flat small" title="Cerrar" onClick={onClose}>✕</button>
      </div>
      <div className="map-card-body">
        <div><StatusDot status={dev.status ?? 'unknown'} /> {STATUS_LABEL[dev.status] ?? 'Desconocido'}</div>
        <div className="muted small">Última actualización: {fmtDate(dev.lastSeen)}</div>
        {dev.location && <div className="muted small">Ubicación: {dev.location}</div>}
        {lastEvent && (
          <div className="muted small">Último evento: <EventText io={io} ev={lastEvent} /> ({fmtDate(lastEvent.ts)})</div>
        )}
        {doors.map((d) => {
          const st = ioState.inputs?.[d.n];
          return (
            <div key={d.n}>
              Puerta{doors.length > 1 ? ` (${d.name})` : ''}:{' '}
              {st == null ? <span className="muted">sin datos</span> : <strong className={st === 'active' ? 'io-open' : ''}>{st === 'active' ? 'abierta' : 'cerrada'}</strong>}
            </div>
          );
        })}
        {locks.map((o) => {
          const st = ioState.outputs?.[o.n]?.state;
          if (st == null) return null;
          return (
            <div key={`lock${o.n}`}>
              Cerradura{locks.length > 1 ? ` (${o.name})` : ''}: <strong className={st === 'active' ? 'io-open' : ''}>{st === 'active' ? 'liberada' : 'cerrada'}</strong>
            </div>
          );
        })}
        {isAccess && (
          <div className="map-card-door">
            <div>Modo de puerta: <strong className={`door-mode-${dev.doorMode ?? 'normal'}`}>{DOOR_MODE_TEXT[dev.doorMode ?? 'normal']}</strong></div>
            <div className="row-actions">
              {DOOR_ITEMS.map(([action, text]) => {
                const why = doorDisabledReason(action, dev.doorMode ?? 'normal', canCommand, false);
                return (
                  <button key={action} type="button" className="btn small" disabled={!!why} title={why || undefined} onClick={() => onDoor(dev, action)}>
                    {text}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {dev.category === 'intercom' && intercom && (
          <div className="map-card-door">
            <div className="row-actions">
              {intercom.canCall && (
                <button type="button" className="btn small primary" disabled={!!intercom.callDisabled} title={intercom.callDisabled || undefined} onClick={() => intercom.onCall(dev)}>Llamar</button>
              )}
              {intercom.canDoor && <button type="button" className="btn small" onClick={() => intercom.onDoor(dev)}>Abrir puerta</button>}
            </div>
            {intercom.canCall && intercom.callDisabled && <div className="muted small">{intercom.callDisabled}</div>}
          </div>
        )}
        {isAccess && canCommand && dev.status === 'offline' && (
          <div className="msg warn">Sin conexión: el comando podría no llegar.</div>
        )}
        {isAccess && !canCommand && <div className="muted small">Su usuario no tiene permiso para operar salidas.</div>}
        {feedback && <div className={`msg ${feedback.kind === 'info' ? '' : feedback.kind}`}>{feedback.text}</div>}
      </div>
    </div>
  );
}

/**
 * Estado en vivo de las entradas de los dispositivos de acceso indicados (ids): carga inicial por io-state y
 * actualización por 'access:event'. Devuelve { [deviceId]: { [input]: 'active'|'inactive'|... } }.
 */
function useAccessInputs(ids) {
  // { [deviceId]: { inputs: {n: state}, outputs: {n: 'active'|'inactive'} } }
  const [states, setStates] = useState({});
  const key = ids.join(',');
  const loadAll = useCallback(() => {
    for (const id of key ? key.split(',').map(Number) : []) {
      api
        .get(`/api/devices/${id}/io-state`, { silent: true })
        .then((st) => {
          const outputs = {};
          for (const [n, o] of Object.entries(st?.outputs ?? {})) if (o?.state) outputs[n] = o.state;
          setStates((s) => ({ ...s, [id]: { inputs: st?.inputs ?? {}, outputs } }));
        })
        .catch(() => {});
    }
  }, [key]);
  useEffect(() => {
    loadAll();
  }, [loadAll]);
  useLive(['access:event'], (ev) => {
    if (!ev || ev.deviceId == null) return void loadAll(); // reconexión: refresca
    setStates((s) => ({
      ...s,
      [ev.deviceId]: { outputs: {}, ...s[ev.deviceId], inputs: { ...s[ev.deviceId]?.inputs, [ev.input]: ev.state } },
    }));
  });
  useLive(['access:output'], (ev) => {
    if (!ev || ev.deviceId == null) return;
    setStates((s) => {
      const cur = s[ev.deviceId] ?? { inputs: {}, outputs: {} };
      // output null = el servidor descartó el estado de salidas (offline/reconexión)
      const outputs = ev.output == null ? {} : { ...cur.outputs, [ev.output]: ev.state };
      return { ...s, [ev.deviceId]: { ...cur, outputs } };
    });
  });
  return states;
}

// El verde depende SOLO del estado de la salida (no de las entradas).
// Tamper y alarma no cuentan: sus salidas (sirena) ya se ven como alarma (rojo).
const NOT_GREEN = new Set(['tamper', 'alarm']);
/**
 * Salida activada: alguna salida de cerradura, o asociada a una entrada (salvo tamper/alarma), está activa.
 * El marcador queda verde exactamente mientras esa salida esté activa.
 */
const releasedLockOf = (dev, st) => {
  if (!dev) return false;
  const outs = new Set(
    (dev.ioConfig?.inputs ?? []).filter((i) => !NOT_GREEN.has(i.type) && i.output != null).map((i) => i.output)
  );
  for (const o of dev.ioConfig?.outputs ?? []) if (o.type === 'lock') outs.add(o.n);
  return [...outs].some((n) => st?.outputs?.[n] === 'active');
};

export default function MapsLive() {
  const { canOperate, can, hasPrivilege, moduleEnabled } = useAuth();
  const nav = useNav();
  const phone = usePhone();
  const manual = useManualTrigger();
  const { devices } = useDevices();
  const [maps, setMaps] = useState(null);
  const [mapId, setMapId] = useState(() => {
    const v = Number(localStorage.getItem(LS_KEY));
    return Number.isInteger(v) && v > 0 ? v : null;
  });
  const [detail, setDetail] = useState(null);
  const [stack, setStack] = useState([]); // mapas desde los que se navegó por enlaces ("volver")
  const [error, setError] = useState('');
  const [cardKey, setCardKey] = useState(null); // id del elemento (dispositivo) con tarjeta abierta
  const [wins, setWins] = useState([]);
  const [events, setEvents] = useState({}); // deviceId -> último access:event
  const [flashing, setFlashing] = useState({}); // deviceId -> true durante unos segundos
  const [menu, setMenu] = useState(null); // menú contextual de puerta { x, y, devId }
  const [flash, setFlash] = useState(null); // { kind: 'ok'|'error', text }
  const flashTimer = useRef(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const boundsRef = useRef(null);
  const zRef = useRef(0);
  const mapIdRef = useRef(mapId);
  mapIdRef.current = mapId;

  const load = useCallback(async () => {
    try {
      const list = await api.get('/api/maps');
      setMaps(list);
      setError('');
      const cur = mapIdRef.current;
      const id = list.some((m) => m.id === cur) ? cur : (list[0]?.id ?? null);
      if (id !== cur) setMapId(id);
      setDetail(id != null ? await api.get(`/api/maps/${id}`) : null);
    } catch (e) {
      setError(e.message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load, mapId]);
  useConfigSync('maps', load, { entity: 'map' });
  useEffect(() => {
    if (mapId != null) localStorage.setItem(LS_KEY, String(mapId));
  }, [mapId]);

  // Eventos de entradas: se muestran en la tarjeta y resaltan el marcador unos segundos.
  useLive(['access:event'], (ev) => {
    if (!ev || ev.deviceId == null) return;
    setEvents((m) => ({ ...m, [ev.deviceId]: ev }));
    setFlashing((m) => ({ ...m, [ev.deviceId]: true }));
    setTimeout(() => setFlashing((m) => ({ ...m, [ev.deviceId]: false })), EVENT_FLASH_MS);
  });

  const current = detail && detail.id === mapId ? detail : null;
  const { src, error: imgError } = useMapImage(current);
  const devById = useMemo(() => new Map(devices.map((d) => [d.id, d])), [devices]);
  // Dispositivos de acceso del mapa actual: estado de sus entradas (puerta abierta -> marcador verde).
  const accessIds = useMemo(
    () =>
      [...new Set((current?.items ?? []).filter((i) => i.kind === 'device').map((i) => i.refId))]
        .filter((id) => devById.get(id)?.category === 'access')
        .sort((a, b) => a - b),
    [current, devById]
  );
  const inputsByDev = useAccessInputs(accessIds);
  const card = useMemo(() => (current?.items ?? []).find((i) => i.id === cardKey && i.kind === 'device') ?? null, [current, cardKey]);
  const cardDev = card ? devById.get(card.refId) : null;

  function goMap(id) {
    setCardKey(null);
    setMapId(id);
  }
  function openLink(target) {
    if (target === mapId) return;
    setStack((s) => [...s, mapId]);
    goMap(target);
  }
  function back() {
    const prev = stack[stack.length - 1];
    if (prev == null) return;
    setStack(stack.slice(0, -1));
    goMap(prev);
  }
  function openCamera(it) {
    setWins((w) => {
      if (w.some((x) => x.cameraId === it.refId)) return w.map((x) => (x.cameraId === it.refId ? { ...x, z: ++zRef.current } : x));
      const n = w.length;
      const next = { key: `${it.refId}`, cameraId: it.refId, name: it.label || it.refName, x: 24 + n * 28, y: 24 + n * 28, z: ++zRef.current };
      return [...w.slice(-(MAX_WINDOWS - 1)), next];
    });
  }
  const closeWin = (key) => setWins((w) => w.filter((x) => x.key !== key));
  const focusWin = (key) => setWins((w) => w.map((x) => (x.key === key && x.z !== zRef.current ? { ...x, z: ++zRef.current } : x)));

  useEffect(() => () => clearTimeout(flashTimer.current), []);
  const showFlash = (kind, text) => {
    setFlash({ kind, text });
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 4000);
  };
  async function doorAction(dev, action) {
    // Sin mensaje de éxito: el cambio se ve en el marcador y en la ficha. Solo se avisan errores.
    try {
      await api.post(`/api/devices/${dev.id}/door`, { action });
    } catch (e) {
      showFlash('error', e.message);
    }
  }
  // Intercomunicador: llamar con el softphone y abrir la puerta (durante la llamada, o directo si la puerta es una salida / puerta de acceso).
  async function intercomDoor(dev) {
    const door = dev.config?.door ?? {};
    try {
      const live = (phone?.calls ?? []).find((c) => c.status === 'connected' && c.from?.type === 'device' && Number(c.from?.id) === Number(dev.id));
      if (live) await phone.openDoor(live.key);
      else if (door.mode === 'access_door' && door.doorDeviceId != null) await api.post(`/api/devices/${door.doorDeviceId}/door`, { action: 'open' });
      else if (door.mode === 'output' && door.deviceId != null && door.output != null) await api.post(`/api/devices/${door.deviceId}/command`, { output: door.output, action: 'pulse' });
      else if (door.mode === 'dtmf') showFlash('error', 'Este intercomunicador abre la puerta durante una llamada: llámalo primero.');
      else showFlash('error', 'Este intercomunicador no tiene apertura de puerta configurada.');
    } catch (e) {
      showFlash('error', e.message);
    }
  }
  function intercomCall(dev) {
    try {
      phone.dial(dev.config?.extension, { name: dev.name, location: dev.location, deviceId: dev.id, cameraId: dev.config?.cameraId ?? null, isIntercom: true, door: (dev.config?.door?.mode ?? 'none') !== 'none' });
    } catch (e) {
      showFlash('error', e.message);
    }
  }
  const intercomFor = (dev) => {
    if (dev?.category !== 'intercom' || !moduleEnabled('telephony')) return null;
    const hasDoor = (dev.config?.door?.mode ?? 'none') !== 'none';
    return {
      canCall: !!phone?.makeCalls,
      callDisabled: !phone?.canCall ? phone?.reg.message || 'El teléfono no está registrado.' : phone.busy ? 'Ya hay una llamada en curso.' : dev.status === 'offline' ? 'El intercomunicador está sin conexión.' : '',
      canDoor: hasDoor && !!phone?.makeCalls,
      onCall: intercomCall,
      onDoor: intercomDoor,
    };
  };
  // Grabaciones: abre Reproducción con la cámara del marcador (solo con el privilegio «Ver grabaciones»).
  const RECORDINGS_AVAILABLE = hasPrivilege('video:playback') && can('video', 'read');
  function onSearchRecordings(it) {
    requestPlayback(it.refId, Date.now() - 30000);
    nav('/playback');
  }
  function onMarkerContext(e, it) {
    e.preventDefault();
    e.stopPropagation();
    const pos = { x: e.clientX, y: e.clientY };
    if (it.kind === 'device') {
      const dev = devById.get(it.refId);
      if (!dev) return;
      setMenu({ ...pos, devId: dev.id, itemId: it.id });
    } else if (it.kind === 'camera') {
      setMenu({
        ...pos,
        custom: {
          title: it.label || it.refName || 'Cámara',
          items: [
            { text: 'Previsualizar', onClick: () => openCamera(it) },
            ...(RECORDINGS_AVAILABLE ? [{ text: 'Ver grabación', onClick: () => onSearchRecordings(it) }] : []),
          ],
        },
      });
    } else {
      setMenu({
        ...pos,
        custom: { title: it.label || it.refName || 'Mapa', items: [{ text: 'Abrir mapa', onClick: () => openLink(it.refId) }] },
      });
    }
  }

  return (
    <div className="task-pane map-live">
      <div className="actionbar">
        <span className="muted small">Mapa</span>
        <select className="filter-select" value={mapId ?? ''} onChange={(e) => { setStack([]); goMap(Number(e.target.value)); }} disabled={!maps?.length}>
          {(maps ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <button type="button" className="btn" disabled={stack.length === 0} onClick={back}>← Volver</button>
        <span className="sep" />
        <span className="legend"><span className="dot st-dooropen" /> Salida activada</span>
        <span className="legend"><span className="dot st-offline" /> Sin conexión</span>
        <span className="legend"><span className="dot st-fault" /> Falla</span>
        <span className="legend"><span className="dot st-alarm" /> Alarma</span>
        {error && <span className="msg-inline error">{error}</span>}
      </div>
      {maps && maps.length === 0 && <div className="muted pad">Todavía no hay mapas cargados.</div>}
      {imgError && <div className="msg error">{imgError}</div>}
      <div className="map-live-split">
      {current && (
        <div className="map-live-body" ref={boundsRef}>
          <MapCanvas src={src} width={current.width} height={current.height} onBackgroundClick={() => setCardKey(null)}>
            {({ scale }) =>
              current.items.map((it) => {
                const dev = it.kind === 'device' ? devById.get(it.refId) : null;
                const devStatus = it.kind === 'device' ? (dev?.status ?? 'unknown') : undefined;
                // Prioridad: alarma > falla > sin conexión/desconocido > salida activada (verde) > neutro.
                const mode = dev?.category === 'access' ? (dev.doorMode ?? 'normal') : 'normal';
                // Bloqueada: estado propio (candado naranja), salvo que la alarma/falla/sin conexión tengan prioridad de color.
                const released = devStatus === 'online' && (mode === 'released' || (mode !== 'locked' && releasedLockOf(dev, inputsByDev[it.refId])));
                const status = released ? 'dooropen' : devStatus;
                const doorNote = mode === 'released' ? ' · liberada' : mode === 'locked' ? ' · bloqueada' : released ? ' · salida activada' : '';
                return (
                  <MapMarker
                    key={it.id}
                    item={{ ...it, refCategory: dev?.category ?? it.refCategory, refKind: dev ? dev.kind : it.refKind, refIcon: dev ? dev.icon : it.refIcon }}
                    scale={scale}
                    status={status}
                    doorMode={mode === 'normal' ? null : mode}
                    selected={it.id === cardKey || (it.kind === 'device' && flashing[it.refId])}
                    onDoubleClick={it.kind === 'map' ? () => openLink(it.refId) : undefined}
                    onContextMenu={(e) => onMarkerContext(e, it)}
                    title={`${kindText(it.kind)}: ${it.refName}${devStatus ? ` · ${STATUS_LABEL[devStatus] ?? devStatus}` : ''}${doorNote}`}
                  />
                );
              })
            }
          </MapCanvas>
          {card && (
            <DeviceCard
              dev={cardDev ?? { id: card.refId, name: card.refName, status: 'unknown', category: card.refCategory }}
              item={card}
              canCommand={canOperate('access')}
              lastEvent={events[card.refId]}
              onClose={() => setCardKey(null)}
              onDoor={doorAction}
              intercom={intercomFor(cardDev)}
            />
          )}
          {wins.map((w) => (
            <CameraWindow key={w.key} win={w} bounds={boundsRef} onClose={closeWin} onFocus={focusWin} />
          ))}
        </div>
      )}
      {!current && <div className="map-live-body" />}
      <LiveSidePanel variant="photo" />
      </div>
      {menu && (menu.custom || devById.get(menu.devId)) && (
        <DoorMenu
          menu={menu}
          custom={menu.custom}
          onCard={() => setCardKey(menu.itemId)}
          dev={devById.get(menu.devId)}
          canCommand={canOperate('access')}
          onAction={doorAction}
          onClose={closeMenu}
          intercom={intercomFor(devById.get(menu.devId))}
          onAlarm={manual.available ? (d) => manual.open({ deviceId: d.id, mapId: current?.id }) : null}
        />
      )}
      {flash && <div className={`msg ${flash.kind} door-flash`} role="status">{flash.text}</div>}
    </div>
  );
}
