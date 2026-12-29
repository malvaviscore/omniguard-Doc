import { useState } from 'react';
import { PRIORITY_LABEL } from './useLive.jsx';
import StepCard from './protocol/StepCard.jsx';

const fmt = (s) => (s ? new Date(s).toLocaleString('es-CL', { hourCycle: 'h23' }) : '');
const hhmm = (s) => (s ? new Date(s).toLocaleTimeString('es-CL', { hourCycle: 'h23' }) : '');

/** ¿El protocolo con diagrama ya llegó a su fin (sin pasos pendientes)? */
export function isRunComplete(run) {
  if (!run?.flow || run.state !== 'open') return false;
  return (run.activeKeys ?? []).every((k) => run.steps.find((s) => s.key === k)?.type === 'end');
}

/** Pasos activos (con su orden de rama). Los fines no se muestran como tarjetas. */
export function activeSteps(run) {
  if (!run?.flow || run.state !== 'open') return [];
  return (run.activeKeys ?? []).map((k) => run.steps.find((s) => s.key === k)).filter((s) => s && s.type !== 'end');
}

/** Texto legible de una entrada de la actividad (`nodes` = pasos o nodos para resolver las etiquetas de respuestas). */
export function describeLog(l, nodes = []) {
  const n = nodes.find((x) => x.key === l.key);
  const r = String(l.result ?? '');
  switch (l.type) {
    case 'question': {
      const label = n?.config?.answers?.find((a) => a.id === r)?.label ?? (r === 'yes' ? 'Sí' : r === 'no' ? 'No' : r);
      return { ico: '?', tone: 'info', text: `Respondió «${label}»` };
    }
    case 'call': return { ico: '☎', tone: r === 'answered' ? 'ok' : 'info', text: r === 'answered' ? 'Llamada contestada' : 'Llamada no contestada' };
    case 'input': return { ico: '✎', tone: 'info', text: `Ingresó: ${l.value ?? '—'}` };
    case 'wait':
      return r === 'timeout' ? { ico: '⏱', tone: 'danger', text: 'Tiempo de espera agotado' } : { ico: '⏱', tone: 'muted', text: l.note || 'Espera cumplida' };
    case 'skip': return { ico: '⤼', tone: 'muted', text: `Omitió el paso: ${l.note || 'sin motivo'}` };
    case 'overdue': return { ico: '!', tone: 'danger', text: 'Paso vencido: se superó el tiempo máximo' };
    case 'auto_answer': return { ico: '⚙', tone: 'info', text: `Respuesta automática: «${l.note || r}»` };
    case 'auto_action':
      return r === 'ok' ? { ico: '⚡', tone: 'ok', text: 'Acción automática: correcta' } : { ico: '⚡', tone: 'danger', text: `Acción automática: error${l.note ? ` (${l.note})` : ''}` };
    case 'condition': return { ico: '⑂', tone: 'muted', text: `Condición: siguió por «${l.note || r}»` };
    case 'show_camera': return { ico: '▣', tone: 'muted', text: 'Cámara mostrada al operador' };
    case 'join':
      return r === 'discarded' ? { ico: '⋈', tone: 'muted', text: l.note || 'Rama descartada' } : { ico: '⋈', tone: 'muted', text: `Ramas unidas${l.note ? ` (${l.note})` : ''}` };
    case 'escalation':
      return r.startsWith('priority:')
        ? { ico: '▲', tone: 'danger', text: `Escalamiento: prioridad → ${PRIORITY_LABEL[Number(r.slice(9))] ?? r.slice(9)}${l.note ? ` · ${l.note}` : ''}` }
        : { ico: '▲', tone: 'danger', text: `Escalamiento: se avisó a los operadores${l.note ? ` · ${l.note}` : ''}` };
    case 'back': return { ico: '↩', tone: 'muted', text: l.note || 'Volvió al paso anterior' };
    case 'comment': return { ico: '✉', tone: 'info', text: l.note };
    case 'priority':
      return r.startsWith('priority:') ? { ico: '▲', tone: 'danger', text: `Prioridad → ${PRIORITY_LABEL[Number(r.slice(9))] ?? r.slice(9)}` } : { ico: '▲', tone: 'muted', text: 'Prioridad sin cambios' };
    case 'end':
      return r === 'skipped' ? { ico: '■', tone: 'muted', text: `Cerrado sin completar${l.note ? `: ${l.note}` : ''}` } : { ico: '■', tone: 'ok', text: `Procedimiento completado${l.note ? ` · Resultado: ${l.note}` : ''}` };
    default:
      return { ico: '✓', tone: 'ok', text: 'Hecho' };
  }
}

/** Lista "Actividad reciente" (más nueva primero). */
export function ActivityLog({ log, nodes, empty = 'Aún no hay actividad.' }) {
  const rows = [...(log ?? [])].reverse();
  return (
    <ol className="pr-log">
      {rows.map((l) => {
        const d = describeLog(l, nodes);
        const title = l.type === 'comment' ? 'Comentario' : (nodes.find((x) => x.key === l.key)?.textRendered ?? l.text);
        return (
          <li key={l.id} className={`pr-item tone-${d.tone}`}>
            <span className="pr-ico" aria-hidden="true">{d.ico}</span>
            <div className="pr-body">
              {l.type !== 'comment' && title && <div className="pr-text">{title}</div>}
              <div className={l.type === 'comment' ? 'pr-note' : 'pr-what'}>{d.text}</div>
              {l.note && !['comment', 'condition', 'join', 'back', 'wait', 'escalation', 'end', 'skip', 'overdue', 'auto_answer'].includes(l.type) && <div className="pr-note">{l.note}</div>}
              <div className="muted small">{l.by ? `${l.by} · ` : ''}<time title={fmt(l.at)}>{hhmm(l.at)}</time></div>
            </div>
          </li>
        );
      })}
      {rows.length === 0 && <li className="muted small">{empty}</li>}
    </ol>
  );
}

/**
 * Ejecución de un protocolo con diagrama (panel del operador): una tarjeta por rama activa, volver, comentarios y actividad.
 * `run` = incidencia; `onAdvance(key, result, { note, value })`, `onBack(key)` y `onComment(text)` devuelven promesas.
 */
export default function ProtocolRun({ run, operate, onAdvance, onBack, onSkip, onComment, busy = false, notice = '', early = {} }) {
  const [commenting, setCommenting] = useState(false);
  const [comment, setComment] = useState('');
  if (!run) return null;
  const open = run.state === 'open';
  const steps = activeSteps(run);
  const complete = isRunComplete(run);
  const canBack = (run.log ?? []).some((l) => ['action', 'question', 'input', 'call'].includes(l.type));
  const waitingJoins = run.steps.filter((s) => s.type === 'join' && !s.done && (s.visits ?? 0) > 0);
  const endStep = run.steps.find((s) => s.type === 'end' && s.done);
  const outcome = run.outcome || (complete ? (endStep?.outcomeRendered ?? endStep?.config?.outcome) : '') || '';
  const nodes = run.steps;

  async function sendComment() {
    const t = comment.trim();
    if (!t) return;
    try {
      await onComment(t);
      setComment('');
      setCommenting(false);
    } catch {
      /* el error lo muestra quien llama */
    }
  }

  return (
    <div className="pr">
      <section className="pr-sec" aria-label="Procedimiento">
        <h5 className="pr-h">Procedimiento{steps.length > 1 ? ` · ${steps.length} ramas activas` : ''}</h5>
        {run.description && <div className="pr-desc" role="note"><span className="muted small">Descripción</span> {run.description}</div>}
        {notice && <div className="msg warn" role="status">{notice}</div>}
        {steps.map((s, i) => (
          <StepCard
            key={s.key}
            step={s}
            title={steps.length > 1 ? `Rama ${i + 1}` : ''}
            busy={busy}
            disabled={!operate}
            canBack={canBack}
            allSteps={nodes}
            early={early[s.key] ?? null}
            shortcuts={steps.length === 1}
            onAct={(result, extras) => onAdvance(s.key, result, extras)}
            onBack={onBack ? () => onBack(s.key) : undefined}
            onSkip={onSkip ? (reason) => onSkip(s.key, reason) : undefined}
          />
        ))}
        {open && steps.length > 0 && waitingJoins.length > 0 && <div className="pr-running">Esperando otras ramas en «{waitingJoins.map((j) => j.text).join('», «')}»…</div>}
        {complete && <div className="pr-complete">Procedimiento completado</div>}
        {outcome && (open ? complete : true) && <div className="pr-outcome">Resultado: {outcome}</div>}
        {!open && <div className="muted small">Protocolo cerrado{run.closeReason ? ` sin completar: ${run.closeReason}` : ''}.</div>}
        {open && !operate && <div className="muted small">Su usuario no tiene permiso para operar este protocolo.</div>}
      </section>

      {open && (
        <div className="pr-comment">
          {!commenting ? (
            <button type="button" className="btn small" disabled={!operate} onClick={() => setCommenting(true)}>Agregar comentario</button>
          ) : (
            <>
              <textarea rows={2} maxLength={1000} autoFocus value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Comentario para la actividad de la alarma" />
              <div className="row-actions">
                <button type="button" className="btn primary small" disabled={busy || !comment.trim()} onClick={sendComment}>Guardar comentario</button>
                <button type="button" className="btn small" onClick={() => { setCommenting(false); setComment(''); }}>Cancelar</button>
              </div>
            </>
          )}
        </div>
      )}

      <section className="pr-sec" aria-label="Actividad reciente">
        <h5 className="pr-h">Actividad reciente</h5>
        <ActivityLog log={run.log} nodes={run.steps} />
      </section>
    </div>
  );
}
