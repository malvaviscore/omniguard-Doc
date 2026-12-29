import { useEffect, useRef, useState } from 'react';
import { TYPES, PRIORITY_NAMES, CALL_ANSWERS, waitHasTimeout } from './model.js';
import { Icon, fmtSeconds } from './nodes.jsx';
import { autoDescription, describeWait } from './simulate.js';
import { useLookups } from './lookups.jsx';
import { useTabActive } from '../../nav.jsx';
import { openExternal } from '../../openExternal.js';
import { useStepCall } from './callCtx.js';

/** Milisegundos restantes hasta `dueAt` (ISO); se actualiza cada segundo. null si no hay vencimiento. */
export function useRemaining(dueAt) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!dueAt) return undefined;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [dueAt]);
  return dueAt ? Math.max(0, Date.parse(dueAt) - now) : null;
}

export function fmtDur(ms) {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, '0');
  const rr = String(r).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${rr}` : `${mm}:${rr}`;
}

const isEditable = (t) => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

function InputField({ cfg, value, onChange, disabled }) {
  const kind = cfg?.kind ?? 'text';
  if (kind === 'list')
    return (
      <select disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Elegir una opción">
        <option value="">(elegir una opción)</option>
        {(cfg.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  return (
    <input
      type={kind === 'number' ? 'number' : kind === 'date' ? 'date' : 'text'}
      disabled={disabled}
      value={value}
      maxLength={kind === 'text' ? 1000 : undefined}
      onChange={(e) => onChange(e.target.value)}
      placeholder={kind === 'text' ? 'Escriba la respuesta' : undefined}
      aria-label="Dato solicitado"
    />
  );
}

function Escalation({ step }) {
  const left = useRemaining(step.config?.escalate && step.type !== 'wait' ? step.dueAt : null);
  const e = step.config?.escalate;
  if (!e || left == null) return null;
  return (
    <div className="pr-esc" role="status">
      <Icon name="clockSm" size={13} /> Se escalará en {fmtDur(left)}:{' '}
      {e.do === 'priority' ? `sube la prioridad a ${e.priority} · ${PRIORITY_NAMES[e.priority] ?? ''}` : 'avisa a los operadores'}
    </div>
  );
}

function WaitBody({ step, sim, disabled, onAct, onSkipOpen, allSteps }) {
  const lk = useLookups();
  const cfg = step.config ?? {};
  const mode = cfg.mode ?? 'duration';
  const timed = mode === 'duration' || mode === 'until_time';
  const timeout = waitHasTimeout(cfg);
  const left = useRemaining(sim ? null : step.dueAt);
  const simLabel = { event: 'Simular evento cumplido', state: 'Simular estado cumplido', priority: 'Simular prioridad cumplida', procedure: null }[mode];
  return (
    <>
      <div className="pr-wait-text">{describeWait(cfg, lk, allSteps)}</div>
      {timed && (
        <div className="pr-count" aria-live="off">
          {sim ? (mode === 'duration' ? fmtSeconds(cfg.seconds) : cfg.time) : left != null ? fmtDur(left) : '…'}
        </div>
      )}
      {!timed && timeout && (
        <div className="pr-max" role="status">
          <Icon name="clockSm" size={13} /> Tiempo máximo de espera: {sim ? fmtSeconds(cfg.timeoutSeconds) : left != null ? fmtDur(left) : '…'}
        </div>
      )}
      <div className="muted small">
        {sim
          ? 'En la operación real esta espera avanza sola al cumplirse.'
          : timeout ? 'El procedimiento continúa solo al cumplirse la condición o al agotarse el tiempo.' : 'El procedimiento continúa solo al cumplirse la espera.'}
      </div>
      <div className="row-actions">
        {sim && timed && <button type="button" className="btn primary" onClick={() => onAct('done', { wait: true })}>Simular fin de espera</button>}
        {sim && simLabel && <button type="button" className="btn primary" onClick={() => onAct('done', { wait: true })}>{simLabel}</button>}
        {sim && mode === 'procedure' && <span className="muted small">Se cumple al responder esa pregunta en la otra rama.</span>}
        {sim && timeout && <button type="button" className="btn" onClick={() => onAct('timeout', { wait: true })}>Simular timeout</button>}
        {cfg.skippable && <button type="button" className="btn" disabled={disabled} onClick={onSkipOpen}>Omitir espera</button>}
      </div>
    </>
  );
}

function SkipDialog({ busy, onCancel, onConfirm }) {
  const [reason, setReason] = useState('');
  const [working, setWorking] = useState(false);
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onCancel]);
  async function go() {
    setWorking(true);
    try {
      await onConfirm(reason.trim());
    } finally {
      setWorking(false);
    }
  }
  return (
    <div className="pr-modal-back" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="pr-modal" role="dialog" aria-modal="true" aria-label="Omitir paso">
        <h4 className="pf-panel-title">Omitir paso</h4>
        <label>
          Motivo (obligatorio)
          <textarea rows={3} maxLength={500} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Por qué se omite este paso" />
        </label>
        <div className="row-actions">
          <button type="button" className="btn primary" disabled={busy || working || !reason.trim()} onClick={go}>Omitir paso</button>
          <button type="button" className="btn" onClick={onCancel}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}

/**
 * Tarjeta de un paso activo (operador o simulador).
 * step: { key, type, text, textRendered, answersRendered, linksRendered, required, config, running, dueAt, overdueAt, overdue, activeSince };
 * onAct(result, extras: { note, value, skip, wait }); onSkip(motivo) devuelve una promesa con true si se omitió;
 * early = ISO hasta cuando falta el tiempo mínimo (informado por el servidor con 409 TOO_EARLY); shortcuts = atajos 1-10 globales (un único paso activo).
 */
export default function StepCard({ step, title, sim = false, busy = false, disabled = false, canBack = false, onAct, onBack, onSkip, onMinMet, allSteps = [], early = null, shortcuts = false }) {
  const lk = useLookups();
  const tabActive = useTabActive();
  const [note, setNote] = useState('');
  const [value, setValue] = useState('');
  const [skipping, setSkipping] = useState(false);
  useEffect(() => {
    setNote('');
    setValue('');
    setSkipping(false);
  }, [step.key, step.activeSince]);
  const cfg = step.config ?? {};
  const off = disabled || busy;
  const meta = TYPES[step.type] ?? TYPES.action;
  const interactive = step.type === 'action' || step.type === 'question' || step.type === 'input' || step.type === 'call';
  const valid = step.type !== 'input' || (cfg.kind === 'number' ? value !== '' && Number.isFinite(Number(value)) : String(value).trim() !== '');
  const text = step.textRendered ?? step.text;
  const answers = step.type === 'question' ? (step.answersRendered ?? cfg.answers ?? []) : [];
  const callAnswers = step.type === 'call' ? (step.answersRendered ?? cfg.answers ?? CALL_ANSWERS()) : [];
  const links = step.linksRendered ?? cfg.links ?? [];
  const stepCall = useStepCall();
  const [dialing, setDialing] = useState(false);
  const [callErr, setCallErr] = useState('');
  useEffect(() => {
    setDialing(false);
    setCallErr('');
  }, [step.key, step.activeSince]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Tiempo mínimo (el servidor lo exige con 409 TOO_EARLY) y máximo (marca «Vencido»).
  const minIso = sim || !interactive || !cfg.minSeconds ? null : (early ?? (step.activeSince ? new Date(Date.parse(step.activeSince) + cfg.minSeconds * 1000).toISOString() : null));
  const minLeft = useRemaining(minIso);
  const minBlocked = interactive && !!cfg.minSeconds && (sim ? !step.minMet : minLeft != null && minLeft > 0);
  const maxLeft = useRemaining(sim || !interactive || step.overdue ? null : (step.overdueAt ?? null));
  const needNote = interactive && !!cfg.forceComment && !note.trim();
  const blocked = needNote || minBlocked;

  const act = (result, extras = {}) => onAct(result, { note: note.trim() || undefined, ...extras });
  // Paso «Llamar»: marca con el softphone y, al terminar la llamada, responde sola («Contestada» / «No contestada»).
  async function dial() {
    setCallErr('');
    setDialing(true);
    try {
      const result = await stepCall.dial(cfg.target, cfg.timeoutSec);
      if (alive.current) act(result === 'answered' ? 'answered' : 'no_answer');
    } catch (e) {
      if (alive.current) setCallErr(e?.message || 'No se pudo realizar la llamada.');
    } finally {
      if (alive.current) setDialing(false);
    }
  }
  const confirmSkip = async (reason) => {
    const ok = await onSkip?.(reason);
    if (ok !== false) setSkipping(false);
  };

  // Atajos 1-10 para las respuestas: globales si es el único paso activo; si no, solo con el foco dentro de la tarjeta.
  const latest = useRef(null);
  latest.current = { answers, off, blocked, skipping, act };
  const handleKey = (e) => {
    const s = latest.current;
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || isEditable(e.target) || s.skipping || !s.answers.length) return;
    const i = e.key === '0' ? 9 : /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : -1;
    if (i < 0 || i >= s.answers.length || s.off || s.blocked) return;
    e.preventDefault();
    s.act(s.answers[i].id);
  };
  useEffect(() => {
    if (!shortcuts || !tabActive || sim || step.type !== 'question') return undefined;
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shortcuts, tabActive, sim, step.type]);

  return (
    <div className={`pr-card pf-cat-${meta.cat} t-${step.type}`} data-step-key={step.key} onKeyDown={!shortcuts && !sim ? handleKey : undefined}>
      <div className="pr-card-head">
        <span className="pf-badge"><Icon name={meta.icon} /></span>
        <span className="pr-card-type">{title ? `${title} · ` : ''}{meta.label}</span>
        {step.required && <span className="pf-tag">Obligatorio</span>}
        {step.overdue && <span className="pf-tag overdue" title="Se superó el tiempo máximo de este paso">Vencido</span>}
      </div>
      <div className="pr-card-text">{text}</div>

      {links.length > 0 && (
        <div className="pr-links">
          {links.map((l, i) => (
            <a key={i} className="pr-link" href={l.url} target="_blank" rel="noopener noreferrer" title={l.url} onClick={(e) => { e.preventDefault(); openExternal(l.url); }}>
              {l.label} <span aria-hidden="true">↗</span>
            </a>
          ))}
        </div>
      )}

      {minBlocked && (
        <div className="pr-hint" role="status">
          <Icon name="clockSm" size={13} /> Tiempo mínimo: podrá continuar {sim ? `tras ${fmtSeconds(cfg.minSeconds)}` : `en ${fmtDur(minLeft ?? 0)}`}.
          {sim && <button type="button" className="btn small" onClick={onMinMet}>Simular tiempo cumplido</button>}
        </div>
      )}
      {maxLeft != null && (
        <div className="pr-max" role="status"><Icon name="clockSm" size={13} /> Tiempo máximo: {fmtDur(maxLeft)}</div>
      )}
      {needNote && !minBlocked && <div className="pr-hint" role="status">Este paso exige un comentario: escríbalo para poder continuar.</div>}

      {step.type === 'question' && (
        <>
          {sim && step.deviceAutos?.length > 0 && (
            <div className="pr-hint" role="note">
              Validación automática por dispositivo de origen:{' '}
              {step.deviceAutos.map((id) => (
                <button key={id} type="button" className="btn small" onClick={() => act(id)}>Simular: coincide («{answers.find((a) => a.id === id)?.label ?? id}»)</button>
              ))}
            </div>
          )}
          <div className="pr-answers">
            {answers.map((a, i) => (
              <button key={a.id} type="button" className="btn big" disabled={off || blocked} onClick={() => act(a.id)} title={i < 10 ? `Atajo: tecla ${i === 9 ? 0 : i + 1}` : undefined}>
                {i < 10 && <kbd className="pr-key" aria-hidden="true">{i === 9 ? 0 : i + 1}</kbd>} {a.label}
              </button>
            ))}
          </div>
        </>
      )}
      {step.type === 'call' && (
        <>
          {!sim && stepCall?.available && (
            <div className="row-actions">
              <button type="button" className="btn primary big" disabled={off || blocked || dialing || stepCall.busy} onClick={dial}>
                {dialing ? 'Llamando…' : 'Llamar'}
              </button>
              <span className="muted small">Al terminar la llamada se marca sola la respuesta; también puede elegirla a mano.</span>
            </div>
          )}
          {!sim && !stepCall?.available && <div className="muted small">Este equipo no tiene telefonía disponible: elija la respuesta a mano.</div>}
          {callErr && <div className="msg error" role="alert">{callErr}</div>}
          <div className="pr-answers">
            {callAnswers.map((a) => (
              <button key={a.id} type="button" className="btn big" disabled={off || blocked || dialing} onClick={() => act(a.id)}>{a.label}</button>
            ))}
          </div>
        </>
      )}
      {step.type === 'action' && (
        <div className="row-actions"><button type="button" className="btn primary big" disabled={off || blocked} onClick={() => act('done')}>Hecho</button></div>
      )}
      {step.type === 'input' && (
        <div className="pr-input">
          <InputField cfg={cfg} value={value} onChange={setValue} disabled={off} />
          <button type="button" className="btn primary" disabled={off || blocked || !valid} onClick={() => act('done', { value: cfg.kind === 'number' ? String(Number(value)) : String(value).trim() })}>Confirmar</button>
        </div>
      )}
      {step.type === 'wait' && <WaitBody step={step} sim={sim} disabled={off} onAct={onAct} onSkipOpen={() => setSkipping(true)} allSteps={allSteps} />}
      {step.type === 'auto_action' && !sim && (
        <div className="pr-running" role="status">{cfg.action === 'close' ? 'Cierre automático programado…' : step.running ? 'Ejecutando…' : 'Esperando el resultado…'}</div>
      )}
      {step.type === 'auto_action' && sim && (
        <>
          <div className="muted small">{autoDescription(cfg, lk)}</div>
          <div className="row-actions">
            {cfg.action === 'close' ? (
              <button type="button" className="btn primary" onClick={() => onAct('done')}>Simular cierre</button>
            ) : (
              <>
                <button type="button" className="btn primary" onClick={() => onAct('ok')}>Simular: correcto</button>
                <button type="button" className="btn danger" onClick={() => onAct('error')}>Simular: error</button>
              </>
            )}
          </div>
        </>
      )}
      {step.type === 'condition' && sim && (
        <>
          <div className="muted small">Elija por qué rama seguiría el protocolo.</div>
          <div className="pr-answers">
            {(cfg.rules ?? []).map((r) => <button key={r.id} type="button" className="btn big" onClick={() => onAct(r.id)}>{r.label}</button>)}
            <button type="button" className="btn big" onClick={() => onAct('else')}>Otro caso</button>
          </div>
        </>
      )}
      {step.type === 'join' && <div className="pr-running">Esperando otras ramas…</div>}

      {interactive && (!sim || cfg.forceComment) && (
        <textarea
          rows={1}
          maxLength={1000}
          placeholder={cfg.forceComment ? 'Comentario (obligatorio)' : 'Nota (opcional)'}
          aria-required={cfg.forceComment ? 'true' : undefined}
          aria-label={cfg.forceComment ? 'Comentario obligatorio' : 'Nota opcional'}
          className={needNote ? 'pr-need' : undefined}
          value={note}
          disabled={off}
          onChange={(e) => setNote(e.target.value)}
        />
      )}
      {!sim && <Escalation step={step} />}
      {(onBack || (cfg.skippable && interactive)) && (
        <div className="pr-card-foot">
          {onBack && (
            <button type="button" className="btn small" disabled={sim ? !canBack : off || !canBack} onClick={onBack} title="Deshace la última respuesta que llevó a este paso">
              <Icon name="back" size={13} /> Volver
            </button>
          )}
          {cfg.skippable && interactive && (
            <button type="button" className="btn small" disabled={off} onClick={() => setSkipping(true)} title="Omite este paso indicando un motivo">Omitir</button>
          )}
        </div>
      )}
      {skipping && <SkipDialog busy={busy} onCancel={() => setSkipping(false)} onConfirm={confirmSkip} />}
    </div>
  );
}
