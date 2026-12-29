import { useEffect, useState } from 'react';
import { AlarmIcon } from '@shared/icons.jsx';

export const PRIORITY_LABEL = { 1: 'Muy baja', 2: 'Baja', 3: 'Media', 4: 'Alta', 5: 'Crítica' };

/** Hora actual que se refresca cada `ms` (para cuentas regresivas y tiempos transcurridos). */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

const pad = (n) => String(n).padStart(2, '0');

/** Cuenta regresiva "mm:ss" o "h:mm:ss" (días si corresponde). `ms` < 0 se muestra en positivo (tiempo vencido). */
export function fmtClock(ms) {
  const s = Math.floor(Math.abs(ms) / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h}:${pad(m)}:${pad(s % 60)}`;
  return `${pad(m)}:${pad(s % 60)}`;
}

/** Tiempo transcurrido legible: "45 s", "12 min", "3 h 05 min", "2 d 4 h". */
export function fmtElapsed(fromIso, now) {
  const t = Date.parse(fromIso);
  if (!Number.isFinite(t)) return '—';
  const s = Math.max(0, Math.floor((now - t) / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${pad(m % 60)} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

/** Icono del tipo de alarma con su color (si no tiene, el color de texto). */
export function EvIcon({ ev, size = 18 }) {
  return <AlarmIcon name={ev.icon ?? 'alarm'} size={size} color={ev.color || undefined} />;
}

/** Chip con el estado del incidente (color propio del estado). */
export function StatusChip({ ev }) {
  const c = ev.statusColor || '#607d8b';
  return (
    <span className="st-chip" style={{ borderColor: c, color: c, background: `${c}22` }} title={ev.statusName}>
      <span className="st-chip-dot" style={{ background: c }} />
      {ev.statusName ?? ev.status}
    </span>
  );
}

export const Prio = ({ p }) => <span className={`prio p${p}`} title={PRIORITY_LABEL[p]}>{p}</span>;

/**
 * Vencimiento de respuesta/resolución. Muestra la cuenta regresiva o, si ya venció (o el servidor lo marcó), "vencida" en rojo.
 * `done` = el hito ya se cumplió (no se muestra cuenta).
 */
export function Due({ dueAt, overdue, done, now }) {
  if (!dueAt) return <span className="muted">—</span>;
  if (done) return <span className="muted">Cumplida</span>;
  const left = Date.parse(dueAt) - now;
  const over = overdue || left <= 0;
  return (
    <span className={`due${over ? ' over' : ''}`} title={new Date(dueAt).toLocaleString('es-CL')}>
      {over ? `Vencida ${left < 0 ? `hace ${fmtClock(left)}` : ''}`.trim() : fmtClock(left)}
    </span>
  );
}

/** Muestra el id del usuario como etiqueta de dueño. */
export const OwnerText = ({ ev }) => (ev.ownerName ? <span>{ev.ownerName}</span> : <span className="muted">Sin dueño</span>);
