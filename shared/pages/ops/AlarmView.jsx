import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, fmtDate } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useLive } from '@shared/components/hooks.jsx';
import { useMapImage } from '@shared/components/useMapImage.jsx';
import MapCanvas, { MapMarker, kindText } from '@shared/components/MapCanvas.jsx';
import ProtocolRun, { isRunComplete } from '@shared/components/ProtocolRun.jsx';
import FlowViewer from '@shared/components/protocol/FlowViewer.jsx';
import VideoCell from '@shared/components/VideoCell.jsx';
import { OpsBar, OpsPanels, StatusFields } from '@shared/components/AlarmOps.jsx';
import { EvIcon } from '@shared/components/alarmUi.jsx';
import { usePhone } from '@shared/phoneCtx.js';
import { useNav, requestPlayback } from '@shared/nav.jsx';
import { justClosed } from '@shared/shell/tabs.mjs';

const PRIORITY_LABEL = { 1: 'Muy baja', 2: 'Baja', 3: 'Media', 4: 'Alta', 5: 'Crítica' };
const SOURCE_LABEL = { manual: 'Manual', device: 'Dispositivo', device_status: 'Dispositivo', mqtt: 'Entrada MQTT', mqtt_input: 'Entrada MQTT', automation: 'Automatización' };
const MAX_CAMS = 4;

/** Una cámara del evento (VideoCell en modo auto, sin controles de selección). */
function EventCamera({ camera, focused = false, playback = false }) {
  const cam = useMemo(() => ({ id: camera.id, name: camera.name }), [camera.id, camera.name]);
  const ref = useRef(null);
  return (
    <div className={`alarm-cam-slot${focused ? ' focused' : ''}`}>
      <VideoCell
        ref={ref}
        camera={cam}
        index={0}
        selected={focused}
        mode="auto"
        onMode={() => {}}
        onSelect={() => {}}
        onClear={() => {}}
        onDropCamera={() => {}}
        onToggleFullscreen={() => {
          if (document.fullscreenElement) document.exitFullscreen();
          else ref.current?.requestFullscreen?.().catch(() => {});
        }}
      />
      {focused && <span className="alarm-cam-tag">{playback ? 'Reproducción no disponible — en vivo' : 'Cámara indicada por el procedimiento'}</span>}
      {!focused && playback && <span className="alarm-cam-tag">Reproducción no disponible — en vivo</span>}
    </div>
  );
}

/** Mapa de solo lectura enfocado en el dispositivo de origen (marcador rojo parpadeante). */
function EventMap({ mapId, focus, deviceId, cameraIds }) {
  const [detail, setDetail] = useState(null);
  const [intento, setIntento] = useState(0);
  useLive([], () => !detail && setIntento((n) => n + 1)); // al reconectar, si el mapa no se pudo cargar
  useEffect(() => {
    let off = false;
    setDetail(null);
    api.get(`/api/maps/${mapId}`, { silent: true }).then((d) => !off && setDetail(d)).catch(() => {});
    return () => {
      off = true;
    };
  }, [mapId, intento]);
  const { src } = useMapImage(detail);
  if (!detail) return <div className="alarm-map muted pad">Cargando mapa…</div>;
  return (
    <div className="alarm-map">
      <MapCanvas src={src} width={detail.width} height={detail.height} focus={focus}>
        {({ scale }) =>
          detail.items.map((it) => {
            const source = it.kind === 'device' && it.refId === deviceId;
            const camHit = it.kind === 'camera' && cameraIds.includes(it.refId);
            return (
              <MapMarker
                key={it.id}
                item={{ ...it, pulse: source }}
                scale={scale}
                status={source ? 'alarm' : undefined}
                selected={source || camHit}
                title={`${kindText(it.kind)}: ${it.refName}${source ? ' · origen de la alarma' : ''}`}
              />
            );
          })
        }
      </MapCanvas>
    </div>
  );
}

/** Si el origen de la alarma es un intercomunicador: botón para llamarlo y, con una llamada asociada en curso, sus controles. */
function IntercomCallBox({ eventId, deviceId }) {
  const phone = usePhone();
  const [entry, setEntry] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let off = false;
    if (!phone?.makeCalls || deviceId == null) return undefined;
    api
      .get('/api/calls/directory', { silent: true })
      .then((d) => !off && setEntry((d?.intercoms ?? []).find((i) => Number(i.deviceId) === Number(deviceId)) ?? null))
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [phone?.makeCalls, deviceId]);
  if (!phone?.makeCalls || !entry) return null;
  const live = phone.calls.find(
    (c) => c.status !== 'ended' && (Number(c.alarmEventId) === Number(eventId) || (c.from?.type === 'device' && Number(c.from?.id) === Number(deviceId)))
  );
  const act = async (fn) => {
    setErr('');
    try {
      await fn();
    } catch (e) {
      setErr(e.message);
    }
  };
  return (
    <div className="alarm-intercom">
      {live ? (
        <>
          <div className="muted small">Llamada con {entry.name}: {live.status === 'connected' ? 'en curso' : live.status === 'ringing' ? 'entrante' : 'conectando…'}</div>
          <div className="row-actions">
            {live.direction === 'in' && live.status === 'ringing' && <button type="button" className="btn primary small" disabled={!live.hasSession} onClick={() => phone.answer(live.key)}>Contestar</button>}
            {live.status === 'connected' && <button type="button" className="btn small" onClick={() => phone.toggleMute(live.key)}>{live.muted ? 'Activar micrófono' : 'Silenciar'}</button>}
            {live.status === 'connected' && live.doorAvailable && <button type="button" className="btn small" onClick={() => act(() => phone.openDoor(live.key))}>Abrir puerta</button>}
            <button type="button" className="btn danger small" onClick={() => phone.hangup(live.key)}>Colgar</button>
          </div>
        </>
      ) : (
        <button
          type="button"
          className="btn small"
          disabled={!phone.canCall || phone.busy || !entry.registered}
          title={!phone.canCall ? phone.reg.message || 'El teléfono no está registrado.' : !entry.registered ? 'El intercomunicador no está registrado.' : undefined}
          onClick={() => act(async () => phone.dial(entry.extension, { name: entry.name, location: entry.location, deviceId: entry.deviceId, cameraId: entry.cameraId, isIntercom: true, door: true }))}
        >
          Llamar al intercomunicador
        </button>
      )}
      {err && <div className="msg error" role="alert">{err}</div>}
    </div>
  );
}

/**
 * Pestaña "Alarma": mapa enfocado en el origen, cámaras del evento y, a la derecha, la tarjeta de la alarma y su protocolo.
 * `onMeta(eventId, { name, priority, state })` informa el título de la pestaña.
 * `onClosed(eventId, name)` se llama si la alarma se cierra con la pestaña abierta (no si ya estaba cerrada al abrirla).
 */
export default function AlarmView({ eventId, onMeta, onClosed }) {
  const { canOperate, hasPrivilege, can } = useAuth();
  const nav = useNav();
  const operateAlarms = canOperate('alarms');
  const operateRun = operateAlarms || canOperate('incidents');
  const [ctx, setCtx] = useState(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false); // formulario "cerrar sin completar"
  const [reason, setReason] = useState('');
  const [panel, setPanel] = useState('proc'); // 'proc' | 'diagram' (el diagrama se superpone al centro; el procedimiento sigue a la derecha)
  const [notice, setNotice] = useState(''); // aviso suave (p. ej. otro operador avanzó antes)
  const [focusCam, setFocusCam] = useState(null); // cámara indicada por un nodo "Mostrar cámara": { id, name, seq }
  const [early, setEarly] = useState({}); // key del paso -> ISO hasta el que falta el tiempo mínimo (409 TOO_EARLY)
  const seenSeq = useRef(0);

  const load = useCallback(async () => {
    try {
      setCtx(await api.get(`/api/alarm-events/${eventId}/context`, { silent: true }));
      setMissing(false);
    } catch (e) {
      if (e.status === 404) setMissing(true);
      else setError(e.message);
    }
  }, [eventId]);
  useEffect(() => {
    load();
  }, [load]);

  // Operación del incidente (dueño, destinatarios, vínculos, recordatorio, bitácora): se refresca sin tocar cámaras, mapa ni protocolo.
  const opsTimer = useRef(null);
  const refreshOps = useCallback(async () => {
    try {
      const c = await api.get(`/api/alarm-events/${eventId}/context`, { silent: true });
      setCtx((cur) => (cur ? { ...cur, event: c.event, device: c.device, recipients: c.recipients, links: c.links, reminder: c.reminder, eventLog: c.eventLog, pendingRequest: c.pendingRequest } : cur));
    } catch (e) {
      if (e.status === 404) setMissing(true);
    }
  }, [eventId]);
  useEffect(() => () => clearTimeout(opsTimer.current), []);

  // Tiempo real: el evento y la incidencia llegan completos; solo si falta el vínculo se vuelve a pedir el contexto.
  useLive(['alarm:event', 'incident:update'], (msg) => {
    if (!msg) return void load(); // reconexión
    if (msg.alarmId !== undefined) {
      if (msg.parentEventId === eventId) { // un subincidente cambió: se refresca el resumen de hijos del colaborativo
        clearTimeout(opsTimer.current);
        opsTimer.current = setTimeout(refreshOps, 300);
        return;
      }
      if (msg.id !== eventId) return;
      setCtx((c) => (c ? { ...c, event: { ...c.event, ...msg } } : c));
      clearTimeout(opsTimer.current);
      opsTimer.current = setTimeout(refreshOps, 200);
      if (msg.incidentId && !ctx?.run) load();
    } else if (msg.steps !== undefined) {
      if (msg.alarmEventId !== eventId) return;
      setCtx((c) => (c ? { ...c, run: msg } : c));
    }
  });

  const ev = ctx?.event;
  useEffect(() => {
    if (ev) onMeta?.(eventId, { name: ev.alarmName, priority: ev.priority, state: ev.state });
    else if (missing) onMeta?.(eventId, { name: `#${eventId}`, priority: null, state: 'closed' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, ev?.alarmName, ev?.priority, ev?.state, missing]);

  // Cierre visto en vivo (este u otro operador, protocolo o propagación padre/hijo), por recarga o por la respuesta.
  const lastState = useRef(null);
  useEffect(() => {
    if (!ev?.state) return;
    const closedNow = justClosed(lastState.current, ev.state);
    lastState.current = ev.state;
    if (closedNow) onClosed?.(eventId, ev.alarmName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, ev?.state]);

  const run = ctx?.run ?? null;
  const flow = !!run?.flow;
  const closed = ev?.state === 'closed';
  const complete = isRunComplete(run);

  // focusSeq sube con cada nodo "Mostrar cámara": la cámara indicada pasa al primer lugar del video de la alarma.
  const focusId = run?.focusCameraId ?? null;
  const focusSeq = run?.focusSeq ?? 0;
  useEffect(() => {
    if (!focusId || focusSeq === seenSeq.current) return;
    seenSeq.current = focusSeq;
    const known = ctx?.cameras?.find((c) => c.id === focusId);
    if (known) return void setFocusCam({ id: known.id, name: known.name, seq: focusSeq });
    setFocusCam({ id: focusId, name: `Cámara ${focusId}`, seq: focusSeq });
    api.get(`/api/video/cameras/${focusId}`, { silent: true }).then((c) => setFocusCam((f) => (f && f.id === focusId ? { ...f, name: c?.name ?? f.name } : f))).catch(() => {});
  }, [focusId, focusSeq]); // eslint-disable-line react-hooks/exhaustive-deps

  const allCams = useMemo(() => {
    const base = ctx?.cameras ?? [];
    if (!focusCam) return base;
    return [focusCam, ...base.filter((c) => c.id !== focusCam.id)];
  }, [ctx?.cameras, focusCam]);
  const cams = allCams.slice(0, MAX_CAMS);
  const camCols = cams.length <= 1 ? 1 : cams.length === 3 ? 3 : 2;
  const focus = useMemo(() => (ctx?.map ? { x: ctx.map.focus.x, y: ctx.map.focus.y, zoom: 2.4 } : null), [ctx?.map?.id, ctx?.map?.focus.x, ctx?.map?.focus.y]); // eslint-disable-line react-hooks/exhaustive-deps

  async function call(fn, stepKey = null) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
      return true;
    } catch (e) {
      if (e.code === 'TOO_EARLY') {
        const secs = Number(e.data?.remainingSeconds ?? 0);
        if (stepKey) setEarly((m) => ({ ...m, [stepKey]: new Date(Date.now() + secs * 1000).toISOString() }));
        setNotice(e.message || 'Todavía es pronto para avanzar este paso.');
      } else if (e.code === 'STALE_STEP' && e.data?.incident) {
        // Otro operador avanzó antes: se muestra el estado actual y se avisa sin tratarlo como error.
        setCtx((c) => ({ ...c, run: e.data.incident }));
        setNotice('Otro operador ya avanzó este paso. Se actualizó el procedimiento.');
      } else {
        setError(e.message);
        if (e.status === 409) await load();
      }
      return false;
    } finally {
      setBusy(false);
    }
  }
  // Tras actuar sobre el procedimiento se vuelve a pedir el evento (el protocolo pudo cerrarlo y el socket estar caído).
  const setRun = (r) => {
    setCtx((c) => ({ ...c, run: r }));
    refreshOps();
  };
  // La respuesta del cierre trae el evento: se aplica aunque el tiempo real no esté disponible.
  const applyEvent = (e) => e?.state && setCtx((c) => (c ? { ...c, event: { ...c.event, ...e } } : c));
  const advance = (key, result, extras = {}) =>
    call(() => api.post(`/api/incidents/${run.id}/advance`, { key, result, note: extras.note, value: extras.value }).then(setRun), key);
  const skip = (key, reason) => call(() => api.post(`/api/incidents/${run.id}/skip`, { key, reason }).then(setRun), key);
  const back = (key) => call(() => api.post(`/api/incidents/${run.id}/back`, { key }).then(setRun));
  const comment = async (note) => {
    if (!(await call(() => api.post(`/api/incidents/${run.id}/comment`, { note }).then(setRun)))) throw new Error('comment');
  };
  const ack = () => call(() => api.post(`/api/alarm-events/${eventId}/ack`));
  const setPriority = (p) => call(() => api.post(`/api/alarm-events/${eventId}/priority`, { priority: Number(p) }));
  const closeComplete = () => {
    if (!window.confirm(`¿Cerrar la alarma "${ev.alarmName}"?`)) return;
    return call(() => api.post(`/api/alarm-events/${eventId}/close`, {}).then(applyEvent));
  };
  const closeIncomplete = () =>
    call(async () => {
      const e = await api.post(`/api/alarm-events/${eventId}/close`, { force: true, reason });
      setClosing(false);
      setReason('');
      applyEvent(e);
    });

  if (missing) return <div className="task-pane"><div className="msg warn">La alarma ya no existe.</div></div>;
  if (!ctx) return <div className="task-pane muted pad">{error || 'Cargando alarma…'}</div>;

  const hasMap = !!ctx.map;
  const hasCams = cams.length > 0;
  return (
    <div className="task-pane alarm-view">
      <div className="alarm-center">
        {!hasMap && !hasCams && <div className="alarm-nodata muted">Esta alarma no tiene mapa ni cámaras asociadas.</div>}
        {hasCams && (
          <div className={`alarm-cams ${hasMap ? 'with-map' : 'full'}`} style={{ gridTemplateColumns: `repeat(${camCols}, 1fr)` }}>
            {cams.map((c) => <EventCamera key={c.id} camera={c} focused={!!focusCam && c.id === focusCam.id && cams.length > 1} playback={run?.focusMode === 'playback' && !!focusCam && c.id === focusCam.id} />)}
          </div>
        )}
        {hasMap && <EventMap mapId={ctx.map.id} focus={focus} deviceId={ctx.event.deviceId} cameraIds={cams.map((c) => c.id)} />}
        {allCams.length > MAX_CAMS && <div className="muted small">Mostrando {MAX_CAMS} de {allCams.length} cámaras.</div>}
        {/* El diagrama se superpone sin desmontar el video ni el mapa (las transmisiones siguen activas debajo). */}
        {run && flow && panel === 'diagram' && (
          <div className="alarm-diagram" role="region" aria-label="Diagrama del procedimiento">
            <FlowViewer run={run} />
          </div>
        )}
      </div>

      <aside className="alarm-aside">
        <section className={`alarm-card ${closed ? 'closed' : ev.state === 'active' ? 'active' : ''}`}>
          <div className="alarm-card-head">
            <span className={`prio p${ev.priority}`} title={PRIORITY_LABEL[ev.priority]}>{ev.priority}</span>
            <EvIcon ev={ev} size={20} />
            <strong className="alarm-card-title">{ev.alarmName}</strong>
          </div>
          <div className="alarm-fields">
            <label>
              Prioridad
              <select value={ev.priority} disabled={!operateAlarms || closed || busy || !hasPrivilege('change_priority')} title={hasPrivilege('change_priority') ? undefined : 'Su usuario no puede cambiar la prioridad'} onChange={(e) => setPriority(e.target.value)}>
                {[5, 4, 3, 2, 1].map((p) => <option key={p} value={p}>{p} · {PRIORITY_LABEL[p]}</option>)}
              </select>
            </label>
            <StatusFields ev={ev} />
            <div><span className="muted">Origen:</span> {SOURCE_LABEL[ev.source] ?? ev.source}{ev.activatedBy ? ` (${ev.activatedBy})` : ''}</div>
            {ctx.device && (
              <div><span className="muted">Dispositivo:</span> {ctx.device.name}{ctx.device.location ? ` · ${ctx.device.location}` : ''}</div>
            )}
            {ev.detail && <div><span className="muted">Detalle:</span> {ev.detail}</div>}
            <div><span className="muted">Activada:</span> {fmtDate(ev.activatedAt)}</div>
            {ev.ackBy && <div><span className="muted">Reconocida:</span> {ev.ackBy} · {fmtDate(ev.ackAt)}</div>}
            {closed && <div><span className="muted">Cerrada:</span> {ev.closedBy ?? '—'} · {fmtDate(ev.closedAt)}</div>}
          </div>
          {closed && <div className="msg ok">Alarma cerrada.</div>}
          {error && <div className="msg error" role="alert">{error}</div>}
          {!operateAlarms && !closed && <div className="muted small">Su usuario no tiene permiso para operar alarmas (solo lectura).</div>}
          {ctx.device?.category === 'intercom' && <IntercomCallBox eventId={eventId} deviceId={ev.deviceId} />}
          <OpsBar ev={ev} ctx={ctx} reload={refreshOps} onError={setError} />
          {cams.length > 0 && hasPrivilege('video:playback') && can('video', 'read') && (
            <div className="row-actions">
              <button
                type="button"
                className="btn"
                title="Abre la grabación de la primera cámara, 30 segundos antes de que se activara la alarma"
                onClick={() => {
                  requestPlayback(cams[0].id, new Date(ev.activatedAt).getTime() - 30000);
                  nav('/playback');
                }}
              >
                Ver lo ocurrido
              </button>
            </div>
          )}
          {!closed && (
            <div className="row-actions">
              <button type="button" className="btn" disabled={!operateAlarms || busy || ev.state !== 'active'} onClick={ack}>Reconocer</button>
              {!flow && (
                <button type="button" className="btn primary" disabled={!operateAlarms || busy} onClick={closeComplete}>Cerrar alarma</button>
              )}
              {flow && !complete && ( // el cierre normal está en la sección del protocolo, al completarlo
                <button type="button" className="btn" disabled={!operateAlarms || busy || closing} onClick={() => setClosing(true)}>Cerrar sin completar</button>
              )}
            </div>
          )}
          {closing && !closed && (
            <div className="alarm-close-form">
              <label>
                Motivo (obligatorio)
                <textarea rows={2} maxLength={500} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Por qué se cierra sin completar el protocolo" />
              </label>
              <div className="row-actions">
                <button type="button" className="btn primary" disabled={busy || !reason.trim()} onClick={closeIncomplete}>Cerrar alarma</button>
                <button type="button" className="btn" disabled={busy} onClick={() => { setClosing(false); setReason(''); }}>Cancelar</button>
              </div>
            </div>
          )}
        </section>

        {run && flow && (
          <section className="alarm-protocol">
            <div className="alarm-proto-head">
              <h4 className="live-title">Protocolo{ev.protocolName ? ` · ${ev.protocolName}` : ''}</h4>
              <div className="pr-seg" role="group" aria-label="Vista del protocolo">
                <button type="button" className={panel === 'proc' ? 'on' : ''} aria-pressed={panel === 'proc'} onClick={() => setPanel('proc')}>Procedimiento</button>
                <button type="button" className={panel === 'diagram' ? 'on' : ''} aria-pressed={panel === 'diagram'} onClick={() => setPanel('diagram')}>Diagrama</button>
              </div>
            </div>
            <ProtocolRun run={run} operate={operateRun && !closed} busy={busy} notice={notice} early={early} onAdvance={advance} onBack={back} onSkip={skip} onComment={comment} />
            {complete && !closed && operateAlarms && (
              <button type="button" className="btn primary" disabled={busy} onClick={closeComplete}>Cerrar alarma</button>
            )}
          </section>
        )}
        {run && !flow && (
          <section className="alarm-protocol">
            <h4 className="live-title">Protocolo{ev.protocolName ? ` · ${ev.protocolName}` : ''}</h4>
            <div className="muted small">Este protocolo no tiene diagrama: sígalo desde Incidencias (incidencia #{run.id}).</div>
          </section>
        )}
        <OpsPanels ev={ev} ctx={ctx} reload={refreshOps} onError={setError} />
      </aside>
    </div>
  );
}
