import { memo, useEffect } from 'react';
import { Handle, Position, BaseEdge, EdgeLabelRenderer, getBezierPath, useUpdateNodeInternals } from '@xyflow/react';
import { TYPES, portsOf, portLabel, nodeWidth, hasInput, isCloser, PRIORITY_NAMES, DOOR_ACTIONS, OUTPUT_ACTIONS, COND_KINDS, INPUT_KINDS, WAIT_MODES, CATALOG_ACTION_LABELS } from './model.js';
import { useLookups } from './lookups.jsx';

// Iconos de trazo (24x24, heredan el color del texto).
const PATHS = {
  play: 'M7 4l12 8-12 8z',
  stop: 'M6 6h12v12H6z',
  check: 'M5 12l5 5 9-10',
  help: 'M9.5 9a2.5 2.5 0 115 0c0 1.6-2.5 2-2.5 4M12 17.5v.5',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  clock: 'M12 7v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18z',
  bolt: 'M13 3L5 13h6l-1 8 8-10h-6z',
  flag: 'M6 21V4M6 4h11l-2 4 2 4H6',
  camera: 'M4 8h4l2-3h4l2 3h4v11H4zM12 11a3 3 0 100 6 3 3 0 000-6z',
  split: 'M12 4v6M12 10L6 20M12 10l6 10',
  layers: 'M12 4l9 5-9 5-9-5zM3 14l9 5 9-5',
  merge: 'M6 4l6 10M18 4l-6 10M12 14v7',
  note: 'M5 4h14v12l-4 4H5zM14 20v-4h5M8 9h8M8 13h5',
  clockSm: 'M12 7v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18z',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A15 15 0 013 6a2 2 0 012-2z',
  back: 'M9 7L4 12l5 5M4 12h11a5 5 0 010 10h-2',
};
export function Icon({ name, size = 14 }) {
  return (
    <svg className="pf-ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name] ?? PATHS.note} />
    </svg>
  );
}

export function fmtSeconds(s) {
  const n = Number(s);
  if (!Number.isFinite(n)) return '—';
  if (n >= 3600 && n % 3600 === 0) return `${n / 3600} h`;
  if (n >= 60 && n % 60 === 0) return `${n / 60} min`;
  return `${n} s`;
}

/** Línea de detalle de un nodo (resumen de su configuración). */
export function nodeDetail(n, lk) {
  const c = n.config ?? {};
  const dev = (id) => lk.devices?.find((d) => d.id === Number(id))?.name;
  const cam = (id) => lk.cameras?.find((x) => x.id === Number(id))?.name ?? (id ? `Cámara ${id}` : 'Sin cámara');
  switch (n.type) {
    case 'priority': return `Prioridad → ${n.priority ?? '—'} · ${PRIORITY_NAMES[n.priority] ?? ''}`;
    case 'wait': {
      const mode = c.mode ?? 'duration';
      const base = mode === 'duration' ? fmtSeconds(c.seconds) : mode === 'until_time' ? `Hasta las ${c.time ?? '—'}` : `Espera: ${WAIT_MODES[mode] ?? mode}`;
      return `${base}${c.skippable ? ' · omitible' : ''}`;
    }
    case 'call': {
      const t = c.target ?? {};
      const who = t.type === 'extension'
        ? `Extensión ${t.number || '—'}`
        : t.type === 'user'
          ? `Operador ${lk.users?.find((u) => u.id === Number(t.id))?.username ?? '—'}`
          : `Intercomunicador ${dev(t.id) ?? '—'}`;
      return `${who} · espera ${fmtSeconds(c.timeoutSec ?? 30)}`;
    }
    case 'input': return `Dato: ${INPUT_KINDS[c.kind] ?? '—'}`;
    case 'show_camera': return `${cam(c.cameraId)}${c.mode === 'playback' ? ` · reproducción (${fmtSeconds(Math.abs(Number(c.offsetSeconds) || 0))} antes)` : ''}`;
    case 'subprotocol': return lk.protocols?.find((x) => x.id === Number(c.protocolId))?.name ?? (c.protocolId ? `Protocolo ${c.protocolId}` : 'Sin protocolo');
    case 'condition': return `Según: ${COND_KINDS[c.by] ?? '—'}`;
    case 'join': return c.mode === 'any' ? 'Continúa con la primera rama' : 'Espera todas las ramas';
    case 'end': return [c.outcome ? `Resultado: ${c.outcome}` : '', c.closeAlarm ? 'Cierra la alarma' : ''].filter(Boolean).join(' · ');
    case 'auto_action':
      if (c.action === 'door') return `Puerta ${dev(c.deviceId) ?? '—'} · ${DOOR_ACTIONS[c.doorAction] ?? ''}`;
      if (c.action === 'output') return `${dev(c.deviceId) ?? '—'} · salida ${c.output ?? '—'} · ${OUTPUT_ACTIONS[c.outputAction] ?? ''}`;
      if (c.action === 'ptz_preset') return `${cam(c.cameraId)} · preset ${c.presetToken || '—'}`;
      if (c.action === 'alarm') return `Alarma ${lk.alarms?.find((x) => x.id === Number(c.alarmId))?.name ?? '—'}`;
      if (c.action === 'ack_alarm') return 'Reconoce la alarma';
      if (c.action === 'set_description') return `Descripción: ${String(c.text ?? '').slice(0, 60) || '—'}`;
      if (c.action === 'ptz_home') return `${cam(c.cameraId)} · posición de inicio`;
      if (c.action === 'close') return `Cierra la incidencia y la alarma${Number(c.delaySeconds) > 0 ? ` tras ${fmtSeconds(c.delaySeconds)}` : ''}${c.outcome ? ` · ${c.outcome}` : ''}`;
      return CATALOG_ACTION_LABELS[c.action] ?? (c.action ? String(c.action) : '');
    default: return '';
  }
}

/** Insignias pequeñas con las opciones activas de un nodo (comentario obligatorio, omitible, enlaces, tiempos, auto-respuesta). */
export function nodeBadges(n) {
  const c = n.config ?? {};
  const out = [];
  if (n.type === 'action' || n.type === 'question' || n.type === 'input' || n.type === 'call') {
    if (c.forceComment) out.push({ k: 'fc', t: 'Comentario', title: 'El operador debe escribir un comentario' });
    if (c.skippable) out.push({ k: 'sk', t: 'Omitible', title: 'El operador puede omitir el paso indicando un motivo' });
    if (c.links?.length) out.push({ k: 'ln', t: `Enlaces ${c.links.length}`, title: `${c.links.length} enlace(s) para el operador` });
    if (Number(c.minSeconds) > 0) out.push({ k: 'mn', t: `Mín ${fmtSeconds(c.minSeconds)}`, title: 'Tiempo mínimo antes de poder avanzar' });
    if (Number(c.maxSeconds) > 0) out.push({ k: 'mx', t: `Máx ${fmtSeconds(c.maxSeconds)}`, title: 'Tiempo máximo: después se marca como vencido' });
    if (n.type === 'question' && (c.answers ?? []).some((a) => a.auto)) out.push({ k: 'au', t: 'Auto', title: 'Alguna respuesta se valida sola' });
  }
  if (n.type === 'wait' && (c.mode ?? 'duration') !== 'duration' && c.mode) out.push({ k: 'wm', t: WAIT_MODES[c.mode] ?? c.mode, title: 'Modo de espera' });
  if (n.type === 'wait' && c.skippable) out.push({ k: 'sk', t: 'Omitible', title: 'El operador puede omitir la espera' });
  if (n.type === 'wait' && Number(c.timeoutSeconds) > 0 && c.mode && c.mode !== 'duration' && c.mode !== 'until_time') out.push({ k: 'to', t: `Tiempo máx ${fmtSeconds(c.timeoutSeconds)}`, title: 'Si no ocurre a tiempo, sale por «Tiempo agotado»' });
  if (n.type === 'join' && c.mode === 'any') out.push({ k: 'jn', t: 'Cualquiera', title: 'Continúa con la primera rama que llega' });
  return out;
}
/**
 * Nodo del diagrama. `data`: { node, mark, problem } con mark = '' | 'visited' | 'active' | 'error' | 'dim' | 'sim'.
 * Los puertos de salida se dibujan abajo, uno por respuesta/regla/resultado; cada uno admite varias conexiones.
 */
export const PfNode = memo(function PfNode({ id, data, selected }) {
  const n = data.node;
  const closer = isCloser(n);
  const meta = closer ? { ...TYPES.auto_action, cat: 'end', icon: 'stop', label: 'Cierre automático' } : (TYPES[n.type] ?? TYPES.note);
  const lk = useLookups();
  const ports = portsOf(n);
  const update = useUpdateNodeInternals();
  const portSig = ports.join('|');
  useEffect(() => {
    update(id);
  }, [id, portSig, update]);
  const detail = nodeDetail(n, lk);
  const esc = n.config?.escalate;
  const badges = nodeBadges(n);
  return (
    <div className={`pf-node pf-cat-${meta.cat} t-${n.type}${closer ? ' is-close' : ''} ${selected ? 'sel' : ''} ${data.mark ? `m-${data.mark}` : ''} ${data.problem ? 'has-problem' : ''}`} style={{ width: nodeWidth(n) }}>
      {hasInput(n) && <Handle type="target" position={Position.Top} className="pf-h-in" />}
      <div className="pf-head">
        <span className="pf-badge"><Icon name={meta.icon} /></span>
        <span className="pf-type">{meta.label}</span>
        {n.required && <span className="pf-tag" title="El operador debe completarlo">Obligatorio</span>}
        {esc && <span className="pf-tag esc" title={`Escala tras ${esc.minutes} min`}><Icon name="clockSm" size={10} /> {esc.minutes} min</span>}
        {data.problem && <span className="pf-warn" title="Este bloque tiene problemas">!</span>}
      </div>
      <div className="pf-text">{n.text || <span className="muted">(sin texto)</span>}</div>
      {detail && <div className="pf-detail">{detail}</div>}
      {badges.length > 0 && (
        <div className="pf-badges">
          {badges.map((b) => <span key={b.k} className={`pf-mini k-${b.k}`} title={b.title}>{b.t}</span>)}
        </div>
      )}
      {ports.length > 0 && (
        <div className="pf-ports">
          {ports.map((p) => (
            <div key={p ?? 'out'} className={`pf-port ${p === 'error' ? 'error' : p === 'ok' ? 'ok' : ''}`}>
              <span className="pf-port-label" title={portLabel(n, p)}>{portLabel(n, p) || '\u00a0'}</span>
              <Handle type="source" position={Position.Bottom} id={p ?? undefined} className="pf-h-out" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

/** Arista bezier con la etiqueta del puerto. `data`: { label, kind: 'plain'|'ok'|'error', mark }. */
export function PfEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, data, selected }) {
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, curvature: 0.35 });
  const cls = `pf-edge k-${data?.kind ?? 'plain'} ${selected ? 'sel' : ''} ${data?.mark ? `m-${data.mark}` : ''}`;
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} className={cls} interactionWidth={26} />
      {data?.label ? (
        <EdgeLabelRenderer>
          <div className={`pf-elabel k-${data.kind ?? 'plain'} ${selected ? 'sel' : ''} ${data.mark ? `m-${data.mark}` : ''}`} style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}>
            {data.label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

export const nodeTypes = Object.fromEntries(Object.keys(TYPES).map((t) => [t, PfNode]));
export const edgeTypes = { pf: PfEdge };
