import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@app/api.js';
import { useLive, PRIORITY_LABEL } from './useLive.jsx';
import { useNav } from '../nav.jsx';
import { useAuth } from '@app/auth.jsx';
import { CardBadge, useCardEvents } from './CardEvents.jsx';
import { CARD_REASON_TEXT, describeCardEvent, manualMessage } from '../eventDetail.js';
import { IconDoor } from '../icons.jsx';
import { padNo } from '../credentialFormat.js';
import { useCredentialPhoto } from './credentials/CredentialPhoto.jsx';

// Panel lateral: últimos accesos con tarjeta (todos los dispositivos) y alarmas activas, ambos en vivo.

const ALARM_STATE = { active: 'Activa', acknowledged: 'Reconocida' };
const SOURCE_LABEL = { manual: 'Manual', device_status: 'Dispositivo', mqtt_input: 'Entrada MQTT', automation: 'Automatización' };
const fmtTime = (s) => (s ? new Date(s).toLocaleTimeString('es-CL', { hourCycle: 'h23' }) : '—');

const PhotoPlaceholder = () => (
  <svg viewBox="0 0 24 24" width="62%" height="62%" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="8" r="3.6" />
    <path d="M4.5 20c.8-3.8 3.7-5.8 7.5-5.8s6.7 2 7.5 5.8" />
  </svg>
);

/** Foto de la credencial (44 px). Sin foto: silueta genérica; nunca las iniciales del nombre. */
function EventPhoto({ ev, size = 44 }) {
  const src = useCredentialPhoto(ev.credentialId, ev.hasPhoto, ev.photoUpdatedAt);
  return (
    <span className="cred-avatar square live-photo" style={{ width: size, height: size }} aria-hidden="true">
      {src ? <img src={src} alt="" /> : <PhotoPlaceholder />}
    </span>
  );
}

/** Variante "photo": foto + N° de tarjeta, sin nombre de la persona (ni en tooltips). */
function PhotoItem({ e, fresh }) {
  const reason = CARD_REASON_TEXT[e.reason] ?? e.reason;
  const device = e.deviceName ?? `#${e.deviceId}`;
  return (
    <li className={`live-item live-photo-item ${fresh ? 'fresh' : ''}`} title={`${e.granted ? 'Autorizado' : 'Denegado'} · ${device} · ${reason}`}>
      <EventPhoto ev={e} />
      <div className="live-photo-body">
        <div className="live-row">
          <span className="live-time">{fmtTime(e.ts)}</span>
          <CardBadge ev={e} />
        </div>
        <div className="live-card-no">{e.credentialNumber != null ? `N° ${padNo(e.credentialNumber)}` : <span className="muted">Tarjeta no identificada</span>}</div>
        <div className="live-sub muted small">{device} · {reason}</div>
      </div>
    </li>
  );
}

/** Acción manual de puerta desde el sistema (ambas variantes): ícono de puerta, nombre de la puerta, mensaje y operador. */
function ManualItem({ e, fresh, large }) {
  const door = e.doorName ?? e.deviceName ?? `#${e.deviceId}`;
  const msg = manualMessage(e);
  return (
    <li className={`live-item ${large ? 'live-photo-item' : ''} ${fresh ? 'fresh' : ''}`} title={describeCardEvent(e)}>
      {large && <span className="live-manual-ico" style={{ width: 44, height: 44 }} aria-hidden="true"><IconDoor /></span>}
      <div className={large ? 'live-photo-body' : undefined}>
        <div className="live-row">
          <span className="live-time">{fmtTime(e.ts)}</span>
          <CardBadge ev={e} />
        </div>
        <div className="live-main"><strong>{door}</strong></div>
        <div className="live-sub muted small">{msg} · por {e.operator ?? '—'}</div>
      </div>
    </li>
  );
}

function AccessList({ variant }) {
  const rows = useCardEvents(null, 10);
  const seen = useRef(null);
  const [fresh, setFresh] = useState(null);
  // Resalta unos segundos el evento nuevo (no el primero que se carga).
  useEffect(() => {
    const top = rows[0]?.id ?? null;
    if (seen.current !== null && top != null && top !== seen.current) {
      setFresh(top);
      const t = setTimeout(() => setFresh(null), 3000);
      seen.current = top;
      return () => clearTimeout(t);
    }
    if (top != null) seen.current = top;
    return undefined;
  }, [rows]);

  return (
    <ul className="live-list">
      {rows.map((e) => e.kind === 'manual' ? (
        <ManualItem key={e.id} e={e} fresh={e.id === fresh} large={variant === 'photo'} />
      ) : variant === 'photo' ? (
        <PhotoItem key={e.id} e={e} fresh={e.id === fresh} />
      ) : (
        <li key={e.id} className={`live-item ${e.id === fresh ? 'fresh' : ''}`} title={describeCardEvent(e)}>
          <div className="live-row">
            <span className="live-time">{fmtTime(e.ts)}</span>
            <CardBadge ev={e} />
          </div>
          <div className="live-main">
            {e.person ? `${e.person}${e.credentialNumber != null ? ` · N° ${padNo(e.credentialNumber)}` : ''}` : <span className="muted">Persona no identificada</span>}
          </div>
          <div className="live-sub muted small">
            {e.deviceName ?? `#${e.deviceId}`} · {CARD_REASON_TEXT[e.reason] ?? e.reason}
          </div>
        </li>
      ))}
      {rows.length === 0 && <li className="live-empty muted">Sin accesos registrados.</li>}
    </ul>
  );
}

function AlarmList() {
  const navigate = useNav();
  const [active, setActive] = useState([]);
  const load = useCallback(() => {
    api.get('/api/alarm-events/active', { silent: true }).then(setActive).catch(() => setActive([]));
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useLive(['alarm:event', 'connect'], load);

  return (
    <ul className="live-list">
      {active.map((a) => (
        <li key={a.id} className={`live-item ${a.state === 'active' ? 'alarm' : ''}`} title={a.detail ?? ''}>
          <div className="live-row">
            <span className="live-time">{fmtTime(a.activatedAt)}</span>
            <span className={`cred-badge ${a.state === 'active' ? 'st-revoked' : 'st-pending'}`}>{ALARM_STATE[a.state] ?? a.state}</span>
          </div>
          <div className="live-main">
            <span className={`prio p${a.priority}`} title={PRIORITY_LABEL[a.priority]}>{a.priority}</span> {a.alarmName}
          </div>
          <div className="live-sub muted small">
            {SOURCE_LABEL[a.source] ?? a.source}
            {a.detail ? ` · ${a.detail}` : ''}
          </div>
          <div className="live-actions">
            <button type="button" className="btn small" onClick={() => navigate(`/alarm:${a.id}`)}>Abrir</button>
          </div>
        </li>
      ))}
      {active.length === 0 && <li className="live-empty muted">Sin alarmas activas.</li>}
    </ul>
  );
}

/** variant="photo": los accesos muestran la foto y el N° de tarjeta, sin el nombre de la persona. */
export default function LiveSidePanel({ variant = 'default' }) {
  const { moduleEnabled } = useAuth();
  const access = moduleEnabled('access');
  const alarms = moduleEnabled('alarms');
  if (!access && !alarms) return null;
  return (
    <aside className="live-panel" aria-label="Accesos y alarmas en tiempo real">
      {access && (
        <section className="live-section">
          <h4 className="live-title">Accesos en tiempo real</h4>
          <AccessList variant={variant} />
        </section>
      )}
      {alarms && (
        <section className="live-section">
          <h4 className="live-title">Alarmas</h4>
          <AlarmList />
        </section>
      )}
    </aside>
  );
}
