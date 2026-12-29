import { useEffect, useMemo, useState } from 'react';
import { ReactFlow, ReactFlowProvider, Background, Controls, useReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { getTheme, subscribeTheme } from '../../theme.js';
import { autoLayout, cloneFlow, edgeId } from './model.js';
import { nodeTypes, edgeTypes } from './nodes.jsx';
import { toRf } from './rfmap.js';

function useTheme() {
  const [t, setT] = useState(getTheme());
  useEffect(() => subscribeTheme(setT), []);
  return t;
}

function Viewer({ run }) {
  const rf = useReactFlow();
  const theme = useTheme();
  const flow = useMemo(() => {
    const f = cloneFlow({ nodes: run.steps, edges: run.edges });
    return { ...f, nodes: autoLayout(f.nodes, f.edges) };
  }, [run.steps.length, run.edges.length, run.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const active = useMemo(() => (run.state === 'open' ? (run.activeKeys ?? []) : []), [run.activeKeys, run.state]);
  const visited = useMemo(() => new Set(run.path ?? []), [run.path]);
  const walked = useMemo(() => new Set((run.pathEdges ?? []).map(edgeId)), [run.pathEdges]);

  const rfData = useMemo(() => {
    const nodeMarks = {};
    const stepBy = new Map(run.steps.map((s) => [s.key, s]));
    for (const n of flow.nodes) {
      const s = stepBy.get(n.key);
      if (active.includes(n.key) && n.type !== 'end') nodeMarks[n.key] = 'active';
      else if (n.type === 'auto_action' && s?.result === 'error') nodeMarks[n.key] = 'error';
      else if (visited.has(n.key)) nodeMarks[n.key] = 'visited';
      else nodeMarks[n.key] = 'dim';
    }
    const edgeMarks = {};
    for (const e of flow.edges) edgeMarks[edgeId(e)] = walked.has(edgeId(e)) ? 'visited' : 'dim';
    return toRf(flow, { readOnly: true, nodeMarks, edgeMarks });
  }, [flow, active, visited, walked, run.steps]);

  const fit = (opts = {}) => {
    const keys = active.length ? active : null;
    rf.fitView({ padding: 0.25, duration: 250, maxZoom: 1.1, ...(keys ? { nodes: keys.map((id) => ({ id })) } : {}), ...opts });
  };
  useEffect(() => {
    const t = setTimeout(() => rf.fitView({ padding: 0.2, maxZoom: 1 }), 80);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run.id, flow.nodes.length]);

  return (
    <div className="pf-viewer">
      <div className="pf-viewer-bar">
        <span className="pf-legend"><i className="lg active" /> Paso actual</span>
        <span className="pf-legend"><i className="lg visited" /> Recorrido</span>
        <span className="pf-legend"><i className="lg dim" /> Pendiente</span>
        <span className="spacer" />
        <button type="button" className="btn small" onClick={() => fit()}>Ir al paso actual</button>
        <button type="button" className="btn small" onClick={() => rf.fitView({ padding: 0.2, duration: 250 })}>Ver todo</button>
      </div>
      <div className="pf-canvas pf-canvas-ro">
        <ReactFlow
          nodes={rfData.nodes}
          edges={rfData.edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          minZoom={0.15}
          maxZoom={1.6}
          proOptions={{ hideAttribution: true }}
          colorMode={theme}
        >
          <Background gap={20} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </div>
  );
}

/** Diagrama en vivo de solo lectura: resalta lo recorrido (path/pathEdges) y los pasos activos (con pulso). */
export default function FlowViewer({ run }) {
  if (!run?.flow) return null;
  return (
    <ReactFlowProvider>
      <Viewer run={run} />
    </ReactFlowProvider>
  );
}
