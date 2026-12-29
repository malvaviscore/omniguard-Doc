import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useLive } from '@shared/components/hooks.jsx';
import { Modal } from '@shared/components/credentials/common.jsx';
import { AlarmIcon } from '@shared/icons.jsx';
import { playAlarmSound } from '@shared/alarmSounds.js';
import { useNow } from '@shared/components/alarmUi.jsx';
import { alarmNotifies } from '../notifications.mjs';
import { notifyAlarm } from '../systemNotify.js';

const TOAST_MS = 30000;

const TTR_TEXT = {
  response: { title: 'Venció el tiempo de respuesta', text: (m) => `Nadie respondió a «${m.alarmName}» a tiempo.`, level: 'danger' },
  resolution_max: { title: 'Venció el tiempo de resolución', text: (m) => `«${m.alarmName}» superó el tiempo máximo para resolverse.`, level: 'danger' },
  resolution_min: { title: 'Ya se puede resolver', text: (m) => `Se cumplió el tiempo mínimo de resolución de «${m.alarmName}».`, level: 'info' },
};

/** Texto del resultado de una solicitud de propiedad desde el punto de vista del usuario actual. */
function resultToast(m, me, mine) {
  const who = m.owner?.username;
  if (m.result === 'forced') return { title: 'Alarma tomada por otro usuario', text: m.owner ? `${who} tomó una alarma que tenías.` : 'Otro usuario tomó una alarma que tenías.', level: 'danger' };
  if (m.result === 'cancelled') return null;
  if (mine) return null; // respondí yo mismo: el resultado ya se ve en pantalla
  const youGotIt = m.transferred && m.owner?.id === me;
  if (m.kind === 'take') {
    if (m.result === 'rejected') return { title: 'Solicitud rechazada', text: 'El dueño rechazó su pedido para tomar la alarma.', level: 'danger' };
    if (m.result === 'timeout') return youGotIt ? { title: 'Alarma asignada', text: 'El dueño no respondió en 15 s: la alarma pasó a usted.', level: 'info' } : { title: 'Alarma transferida', text: `El dueño no respondió en 15 s: la alarma pasó a ${who ?? 'otro usuario'}.`, level: 'info' };
    if (m.result === 'accepted') return { title: 'Solicitud aceptada', text: youGotIt ? 'El dueño aceptó: la alarma es suya.' : `El dueño aceptó la toma de ${who ?? 'otro usuario'}.`, level: 'info' };
  } else {
    if (m.result === 'rejected') return { title: 'Transferencia rechazada', text: 'El usuario rechazó recibir la alarma.', level: 'danger' };
    if (m.result === 'timeout') return { title: 'Transferencia sin respuesta', text: 'El usuario no respondió en 15 s: la alarma no se transfirió.', level: 'danger' };
    if (m.result === 'accepted') return { title: 'Transferencia aceptada', text: `${who ?? 'El usuario'} aceptó la alarma.`, level: 'info' };
  }
  return null;
}

function OwnershipDialog({ req, onAnswer }) {
  const now = useNow(250);
  const left = Date.parse(req.expiresAt) - now;
  const secs = Math.max(0, Math.ceil(left / 1000));
  const by = req.requestedBy?.username ?? 'Otro usuario';
  const [busy, setBusy] = useState(false);
  const answer = async (accept) => {
    setBusy(true);
    await onAnswer(req, accept);
    setBusy(false);
  };
  return (
    <Modal
      title={req.kind === 'take' ? 'Solicitud para tomar su alarma' : 'Le quieren transferir una alarma'}
      locked
      footer={
        <>
          <button type="button" className="btn" disabled={busy} onClick={() => answer(false)}>Rechazar</button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => answer(true)}>Aceptar</button>
        </>
      }
    >
      <p>
        {req.kind === 'take'
          ? <><strong>{by}</strong> quiere tomar la alarma <strong>«{req.alarmName}»</strong>, que tiene asignada.</>
          : <><strong>{by}</strong> quiere transferirte la alarma <strong>«{req.alarmName}»</strong>.</>}
      </p>
      <div className="own-count" role="timer" aria-live="off">
        <span className="own-secs">{secs}</span> s
      </div>
      <div className="muted small">
        {req.kind === 'take' ? 'Si no responde, la alarma se transfiere automáticamente cuando termine la cuenta.' : 'Si no responde, la transferencia se cancela.'}
      </div>
    </Modal>
  );
}

/**
 * Avisos globales de la operación de incidentes: solicitudes de propiedad (diálogo con cuenta de 15 s), resultados,
 * vencimientos de tiempos, recordatorios y sonido por tipo de alarma (once/loop; el bucle se detiene al tomar, reconocer
 * o abrir la alarma).
 */
export default function AlarmNotifier({ openRef, activeView }) {
  const { user, can } = useAuth();
  const canRead = can('alarms', 'read');
  const [toasts, setToasts] = useState([]);
  const [reqs, setReqs] = useState([]);
  const [ringing, setRinging] = useState([]); // ids de eventos con sonido en bucle
  const seen = useRef(null); // ids de eventos ya conocidos (los que existían al cargar no suenan)
  const loops = useRef(new Map()); // eventId -> { stop }
  const responded = useRef(new Set());
  const me = user?.id;
  const viewRef = useRef(activeView);
  viewRef.current = activeView;

  const pushToast = useCallback((t) => {
    const id = `${Date.now()}:${Math.random()}`;
    setToasts((l) => [...l.slice(-4), { id, ...t }]);
    setTimeout(() => setToasts((l) => l.filter((x) => x.id !== id)), TOAST_MS);
  }, []);
  const drop = (id) => setToasts((l) => l.filter((x) => x.id !== id));

  const stopLoop = useCallback((id) => {
    const h = loops.current.get(id);
    if (!h) return;
    h.stop();
    loops.current.delete(id);
    setRinging([...loops.current.keys()]);
  }, []);
  const stopAll = useCallback(() => {
    for (const h of loops.current.values()) h.stop();
    loops.current.clear();
    setRinging([]);
  }, []);
  useEffect(() => stopAll, [stopAll]);

  // Siembra: incidentes que ya existen (no suenan) y solicitudes de propiedad pendientes.
  const seed = useCallback(() => {
    if (canRead) {
      api
        .get('/api/alarm-events/active', { silent: true })
        .then((list) => {
          seen.current = new Set([...(seen.current ?? []), ...list.map((e) => e.id)]);
        })
        .catch(() => {
          seen.current ??= new Set();
        });
    }
    api
      .get('/api/ownership-requests/pending', { silent: true })
      .then((list) => setReqs((cur) => [...cur.filter((r) => !list.some((x) => x.requestId === r.requestId)), ...list.filter((r) => Date.parse(r.expiresAt) > Date.now()).map((r) => ({ ...r, alarmName: r.alarmName ?? `#${r.eventId}` }))]))
      .catch(() => {});
  }, [canRead]);
  useEffect(seed, [seed]);

  useLive(['alarm:event'], (ev) => {
    if (!ev) return void seed(); // reconexión
    if (ev.id == null || !canRead) return;
    // Un incidente que sale de «Nuevo», cambia de dueño o se cierra deja de sonar.
    if (ev.status !== 'new' || ev.state === 'closed' || ev.ownerUserId != null) stopLoop(ev.id);
    if (!seen.current) return;
    if (seen.current.has(ev.id)) return;
    seen.current.add(ev.id);
    if (alarmNotifies(ev)) notifyAlarm(ev, () => openRef.current(`alarm:${ev.id}`)); // solo con la ventana oculta o sin foco
    if (viewRef.current === `alarm:${ev.id}`) return; // ya está abierta en pantalla
    if (ev.state !== 'active' || ev.status !== 'new' || !ev.sound || ev.sound.mode === 'none' || !ev.sound.file) return;
    const h = playAlarmSound(ev.sound.file, ev.sound.mode);
    if (ev.sound.mode === 'loop') {
      loops.current.set(ev.id, h);
      setRinging([...loops.current.keys()]);
    }
  });

  // Abrir la pestaña de la alarma silencia su sonido.
  useEffect(() => {
    const m = /^alarm:(\d+)$/.exec(String(activeView));
    if (m) stopLoop(Number(m[1]));
  }, [activeView, stopLoop]);

  useLive(['ownership:request'], (m) => {
    if (!m?.requestId) return;
    setReqs((l) => (l.some((r) => r.requestId === m.requestId) ? l : [...l, m]));
  });
  useLive(['ownership:result'], (m) => {
    if (!m) return;
    if (m.requestId != null) setReqs((l) => l.filter((r) => r.requestId !== m.requestId));
    if (m.eventId != null && m.transferred) stopLoop(m.eventId);
    const mine = m.requestId != null && responded.current.has(m.requestId);
    const t = resultToast(m, me, mine);
    if (t) pushToast({ ...t, eventId: m.eventId });
  });
  useLive(['alarm:ttr'], (m) => {
    const k = TTR_TEXT[m?.kind];
    if (k) pushToast({ title: k.title, text: k.text(m), level: k.level, eventId: m.eventId });
  });
  useLive(['alarm:reminder'], (m) => {
    if (m) pushToast({ title: `Recordatorio · ${m.alarmName}`, text: m.message, level: 'info', eventId: m.eventId });
  });

  // Las solicitudes vencidas se quitan solas (el servidor resuelve por tiempo y avisa con 'ownership:result').
  const now = useNow(1000);
  useEffect(() => {
    setReqs((l) => (l.some((r) => Date.parse(r.expiresAt) + 1500 < now) ? l.filter((r) => Date.parse(r.expiresAt) + 1500 >= now) : l));
  }, [now]);

  async function answer(req, accept) {
    responded.current.add(req.requestId);
    try {
      await api.post(`/api/ownership-requests/${req.requestId}`, { accept });
    } catch (e) {
      pushToast({ title: 'No se pudo responder', text: e.message, level: 'danger' });
    }
    setReqs((l) => l.filter((r) => r.requestId !== req.requestId));
  }

  const first = reqs[0];
  return (
    <>
      {first && <OwnershipDialog key={first.requestId} req={first} onAnswer={answer} />}
      {(toasts.length > 0 || ringing.length > 0) && (
        <div className="toast-stack stack-bottom" role="region" aria-label="Avisos de alarmas">
          {ringing.length > 0 && (
            <div className="toast ringing" role="status">
              <div className="toast-title"><AlarmIcon name="bell" size={16} /> {ringing.length === 1 ? 'Una alarma está sonando' : `${ringing.length} alarmas están sonando`}</div>
              <div className="toast-text muted small">El sonido se detiene al tomar o reconocer la alarma, o al abrirla.</div>
              <div className="row-actions">
                <button type="button" className="btn small" onClick={stopAll}>Silenciar</button>
                {ringing.length === 1 && <button type="button" className="btn small primary" onClick={() => openRef.current(`alarm:${ringing[0]}`)}>Ver alarma</button>}
              </div>
            </div>
          )}
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.level === 'info' ? 'info' : ''}`} role="alert">
              <div className="toast-title">{t.title}</div>
              <div className="toast-text">{t.text}</div>
              <div className="row-actions">
                {t.eventId != null && (
                  <button type="button" className="btn small primary" onClick={() => { openRef.current(`alarm:${t.eventId}`); drop(t.id); }}>Ver alarma</button>
                )}
                <button type="button" className="btn small" onClick={() => drop(t.id)}>Descartar</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
