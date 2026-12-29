import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import VideoCell from '../components/VideoCell.jsx';
import { IconPhone } from '../icons.jsx';
import { usePhone } from './PhoneProvider.jsx';
import { keyTone } from '../components/ringtone.js';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];

const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

function useElapsed(from, active) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active || !from) return undefined;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [from, active]);
  return from ? Math.max(0, Math.round((now - from) / 1000)) : 0;
}

/** Teclado numérico para enviar tonos DTMF durante la llamada. */
export function DtmfPad({ onKey }) {
  return (
    <div className="call-pad" role="group" aria-label="Teclado de la llamada">
      {KEYS.map((k) => (
        <button key={k} type="button" className="btn call-key" onClick={() => { keyTone(k); onKey(k); }}>{k}</button>
      ))}
    </div>
  );
}

function CallVideo({ cameraId }) {
  const [name, setName] = useState(`Cámara ${cameraId}`);
  const ref = useRef(null);
  useEffect(() => {
    let off = false;
    api.get(`/api/video/cameras/${cameraId}`, { silent: true }).then((c) => !off && c?.name && setName(c.name)).catch(() => {});
    return () => {
      off = true;
    };
  }, [cameraId]);
  const cam = useMemo(() => ({ id: Number(cameraId), name }), [cameraId, name]);
  return (
    <div className="call-video">
      <VideoCell
        ref={ref}
        camera={cam}
        index={0}
        selected={false}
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
    </div>
  );
}

function CallCard({ call, openRef }) {
  const phone = usePhone();
  const { can } = useAuth();
  const [pad, setPad] = useState(false);
  const [err, setErr] = useState('');
  const [doorBusy, setDoorBusy] = useState(false);
  const [doorOk, setDoorOk] = useState(false);
  const live = call.status === 'connected';
  const elapsed = useElapsed(call.answeredAt, live);
  const incomingRinging = call.direction === 'in' && call.status === 'ringing';
  const anotherActive = phone.calls.some((c) => c.key !== call.key && (c.status === 'connected' || c.status === 'connecting'));
  const from = call.from ?? {};

  let state;
  if (call.status === 'ended') {
    state = call.answeredByOther ? `Atendida por ${call.answeredByOther}` : call.rejected ? 'Rechazada' : call.missed ? 'Llamada perdida' : call.answeredAt ? `Finalizada · ${mmss(Math.round((call.endedAt - call.answeredAt) / 1000))}` : phone.reasonText(call.reason) || 'Finalizada';
  } else if (call.status === 'connected') state = `En curso · ${mmss(elapsed)}`;
  else if (call.status === 'connecting') state = 'Conectando…';
  else if (call.status === 'dialing') state = 'Llamando…';
  else if (call.status === 'ringing-out') state = 'Timbrando en el destino…';
  else state = call.hasSession ? 'Llamada entrante' : 'Llamada entrante (conectando…)';

  async function door() {
    setErr('');
    setDoorBusy(true);
    try {
      await phone.openDoor(call.key);
      setDoorOk(true);
      setTimeout(() => setDoorOk(false), 3000);
    } catch (e) {
      setErr(e.message);
    } finally {
      setDoorBusy(false);
    }
  }

  return (
    <div className={`call-card${incomingRinging ? ' ringing' : ''}${call.status === 'ended' ? ' ended' : ''}`} role="dialog" aria-label={`Llamada de ${from.name ?? ''}`}>
      <div className="call-head">
        <IconPhone width={22} height={22} />
        <div className="call-id">
          <strong className="call-title" title={from.name}>{from.name ?? 'Llamada'}</strong>
          <span className="muted small">{[from.extension ? `Ext. ${from.extension}` : '', from.location].filter(Boolean).join(' · ')}</span>
        </div>
        <span className="call-state" role="status">{state}</span>
      </div>
      {call.cameraId != null && call.status !== 'ended' && <CallVideo cameraId={call.cameraId} />}
      {call.status !== 'ended' && (
        <div className="call-actions">
          {incomingRinging && (
            <>
              <button type="button" className="btn primary big" disabled={!call.hasSession || anotherActive} onClick={() => phone.answer(call.key)} title={anotherActive ? 'Termine la llamada en curso para contestar' : undefined}>Contestar</button>
              <button type="button" className="btn big" onClick={() => phone.reject(call.key)}>Rechazar</button>
            </>
          )}
          {(live || call.status === 'dialing' || call.status === 'ringing-out' || call.status === 'connecting') && (
            <button type="button" className="btn danger big" onClick={() => phone.hangup(call.key)}>Colgar</button>
          )}
          {live && (
            <>
              <button type="button" className={`btn${call.muted ? ' primary' : ''}`} onClick={() => phone.toggleMute(call.key)} aria-pressed={!!call.muted}>{call.muted ? 'Activar micrófono' : 'Silenciar'}</button>
              <button type="button" className={`btn${pad ? ' primary' : ''}`} onClick={() => setPad((p) => !p)} aria-pressed={pad}>Teclado</button>
            </>
          )}
          {call.doorAvailable && (live || incomingRinging) && (
            <button type="button" className="btn" disabled={doorBusy || !live} onClick={door} title={live ? undefined : 'Conteste para poder abrir la puerta'}>
              {doorOk ? 'Puerta abierta' : 'Abrir puerta'}
            </button>
          )}
          {call.alarmEventId != null && can('alarms', 'read') && (
            <button type="button" className="btn" onClick={() => openRef.current(`alarm:${call.alarmEventId}`)}>Ver incidente</button>
          )}
        </div>
      )}
      {pad && live && <DtmfPad onKey={(k) => phone.sendDtmf(call.key, k)} />}
      {err && <div className="msg error" role="alert">{err}</div>}
    </div>
  );
}

/** Popups flotantes de llamadas (entrantes y en curso), por encima de todo. */
export default function CallPopups({ openRef }) {
  const phone = usePhone();
  if (!phone || phone.calls.length === 0) return null;
  return (
    <div className="call-stack" role="region" aria-label="Llamadas">
      {phone.calls.map((c) => <CallCard key={c.key} call={c} openRef={openRef} />)}
    </div>
  );
}
