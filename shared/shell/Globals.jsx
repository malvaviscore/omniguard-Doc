import { useState } from 'react';
import { useLive } from '../components/hooks.jsx';

/** Alarma nueva con protocolo: abre y activa su pestaña (una sola vez por evento en esta sesión). */
export function AlarmAutoOpen({ openRef, opened, allowed }) {
  useLive(['alarm:event'], (ev) => {
    if (!allowed || !ev || ev.state !== 'active' || !ev.protocolId) return;
    if (opened.current.has(ev.id)) return;
    opened.current.add(ev.id);
    openRef.current(`alarm:${ev.id}`);
  });
  return null;
}

const TOAST_KINDS = {
  'protocol:escalation': { title: 'Escalamiento de protocolo', text: (m) => `Sin respuesta en el paso: «${m.text}»` },
  'protocol:skip': { title: 'Paso omitido', text: (m) => `${m.actor ? `${m.actor} omitió` : 'Se omitió'} el paso «${m.text}»${m.reason ? `. Motivo: ${m.reason}` : ''}` },
  'protocol:overdue': { title: 'Paso vencido', text: (m) => `Se superó el tiempo máximo del paso: «${m.text}»` },
};

/** Avisos a los operadores de un protocolo: escalamiento, paso omitido ('protocol:skip') y paso vencido ('protocol:overdue'). */
export function ProtocolToasts({ openRef, allowed, closed = [], onViewClosed, onDropClosed }) {
  const [items, setItems] = useState([]);
  const push = (kind) => (m) => {
    if (!allowed || !m?.incidentId) return;
    const id = `${kind}:${m.incidentId}:${m.key}:${Date.now()}`;
    setItems((l) => [...l.slice(-3), { id, kind, ...m }]);
    setTimeout(() => setItems((l) => l.filter((x) => x.id !== id)), 30000);
  };
  useLive(['protocol:escalation'], push('protocol:escalation'));
  useLive(['protocol:skip'], push('protocol:skip'));
  useLive(['protocol:overdue'], push('protocol:overdue'));
  if (!items.length && !closed.length) return null;
  const drop = (id) => setItems((l) => l.filter((x) => x.id !== id));
  return (
    <div className="toast-stack" role="region" aria-label="Avisos de protocolos y cierres">
      {closed.map((t) => (
        <div key={t.id} className="toast info" role="status">
          <div className="toast-title">{t.text}</div>
          <div className="row-actions">
            <button type="button" className="btn small primary" onClick={() => onViewClosed(t)}>Ver</button>
            <button type="button" className="btn small" onClick={() => onDropClosed(t.id)}>Descartar</button>
          </div>
        </div>
      ))}
      {items.map((t) => (
        <div key={t.id} className="toast" role="alert">
          <div className="toast-title">{TOAST_KINDS[t.kind].title}</div>
          <div className="toast-text">{TOAST_KINDS[t.kind].text(t)}</div>
          <div className="row-actions">
            <button type="button" className="btn small primary" onClick={() => { openRef.current(t.alarmEventId ? `alarm:${t.alarmEventId}` : 'incidents'); drop(t.id); }}>
              {t.alarmEventId ? 'Ver alarma' : 'Ver incidencia'}
            </button>
            <button type="button" className="btn small" onClick={() => drop(t.id)}>Descartar</button>
          </div>
        </div>
      ))}
    </div>
  );
}
