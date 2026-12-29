import { useEffect, useMemo, useState } from 'react';
import { edgeId, PRIORITY_NAMES } from './model.js';
import { simStart, simAdvance, simBack, simCanBack, simMinMet, simStep } from './simulate.js';
import StepCard from './StepCard.jsx';
import { ActivityLog } from '../ProtocolRun.jsx';

/** Simulador local: recorre el diagrama sin llamar a la API de incidencias y resalta el recorrido en el lienzo. */
export default function Simulator({ flow, onMarks, onClose }) {
  const [prio, setPrio] = useState(3); // prioridad de la alarma simulada (la usan las condiciones y auto-respuestas por prioridad)
  const [sim, setSim] = useState(() => simStart(flow, { priority: 3 }));
  // El diagrama que se simula es el del momento de abrir/reiniciar: si se edita, se avisa y se puede reiniciar.
  const [base, setBase] = useState(flow);
  const changed = base !== flow && JSON.stringify([base.nodes, base.edges]) !== JSON.stringify([flow.nodes, flow.edges]);

  const reset = (p = prio) => {
    setBase(flow);
    setSim(simStart(flow, { priority: p }));
  };

  useEffect(() => {
    const nodeMarks = {};
    for (const k of sim.visited) nodeMarks[k] = 'visited';
    for (const t of sim.tokens) nodeMarks[t.key] = 'active';
    const edgeMarks = {};
    for (const e of sim.pathEdges) edgeMarks[edgeId(e)] = 'visited';
    onMarks({ nodeMarks, edgeMarks });
  }, [sim]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onMarks(null), []); // eslint-disable-line react-hooks/exhaustive-deps

  const steps = useMemo(
    () => sim.tokens.map((t) => {
      const n = base.nodes.find((x) => x.key === t.key);
      return n ? simStep(n, sim, t) : null;
    }).filter(Boolean),
    [sim, base]
  );
  const waitingJoins = Object.keys(sim.parked);

  return (
    <div className="pf-sim">
      <div className="pf-sim-head">
        <h4 className="pf-panel-title">Probar el protocolo</h4>
        <button type="button" className="btn small" onClick={onClose}>Cerrar</button>
      </div>
      <div className="muted small">Recorre el diagrama como lo haría un operador. No se ejecuta nada real ni se crea ninguna incidencia. Las variables usan valores de ejemplo.</div>
      <label className="pf-sim-prio">
        Prioridad de la alarma simulada
        <select value={prio} onChange={(e) => { const p = Number(e.target.value); setPrio(p); reset(p); }}>
          {[5, 4, 3, 2, 1].map((p) => <option key={p} value={p}>{p} · {PRIORITY_NAMES[p]}</option>)}
        </select>
      </label>
      {changed && (
        <div className="msg warn" role="status">
          El diagrama cambió desde que empezó la prueba. <button type="button" className="btn small" onClick={() => reset()}>Reiniciar con los cambios</button>
        </div>
      )}
      {sim.error && <div className="msg error" role="alert">{sim.error}</div>}
      {sim.description && <div className="pr-desc" role="note"><span className="muted small">Descripción</span> {sim.description}</div>}
      {steps.map((s, i) => (
        <StepCard
          key={s.key}
          step={s}
          sim
          title={steps.length > 1 ? `Rama ${i + 1}` : ''}
          canBack={simCanBack(sim, s.key)}
          allSteps={base.nodes}
          onAct={(result, extras) => setSim((cur) => simAdvance(base, cur, s.key, result, extras?.value ?? null, { note: extras?.note }))}
          onSkip={async (reason) => {
            setSim((cur) => simAdvance(base, cur, s.key, 'skip', null, { reason }));
            return true;
          }}
          onMinMet={() => setSim((cur) => simMinMet(cur, s.key))}
          onBack={() => setSim((cur) => simBack(cur, s.key))}
        />
      ))}
      {waitingJoins.length > 0 && <div className="pr-running">Esperando otras ramas en «{waitingJoins.map((k) => base.nodes.find((n) => n.key === k)?.text ?? k).join('», «')}»…</div>}
      {sim.done && !sim.error && (
        <div className="pr-complete">
          Fin de la simulación{sim.closeAlarm ? ' · la alarma se cerraría' : ''}
          {sim.outcome && <div className="pr-outcome">Resultado: {sim.outcome}</div>}
        </div>
      )}
      <div className="row-actions">
        <button type="button" className="btn small" onClick={() => reset()}>Reiniciar prueba</button>
      </div>
      <h5 className="pr-h">Recorrido</h5>
      <ActivityLog log={sim.log} nodes={base.nodes} empty="Todavía no hay pasos." />
    </div>
  );
}
