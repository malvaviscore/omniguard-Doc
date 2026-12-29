import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlow, ReactFlowProvider, Background, Controls, MiniMap, useReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { getTheme, subscribeTheme } from '../theme.js';
import {
  TYPES, TYPE_ORDER, MAX_NODES, newNode, newKey, portsOf, portLabel, canConnect, edgeId, autoLayout, validateFlow,
} from './protocol/model.js';
import { nodeTypes, edgeTypes, Icon } from './protocol/nodes.jsx';
import { toRf } from './protocol/rfmap.js';
import Inspector from './protocol/Inspector.jsx';
import Simulator from './protocol/Simulator.jsx';
import { LookupCtx, useLoadLookups } from './protocol/lookups.jsx';

// El editor y sus utilidades siguen exportándose desde este archivo (lo usan las pantallas de Protocolos).
export { NODE_LABEL, emptyFlow, cloneFlow, flowFingerprint, flowStepCount, flowToPayload, autoLayout } from './protocol/model.js';

const HISTORY_MAX = 100;
const GRID = 20;
let CLIPBOARD = null; // { nodes, edges, pastes } (compartido entre protocolos: permite copiar de uno a otro)

function useTheme() {
  const [t, setT] = useState(getTheme());
  useEffect(() => subscribeTheme(setT), []);
  return t;
}

const isEditable = (t) => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

function Editor({ flow, onChange, readOnly, error, ownId }) {
  const rf = useReactFlow();
  const theme = useTheme();
  const wrap = useRef(null);
  const root = useRef(null);
  const [selNodes, setSelNodes] = useState([]);
  const [selEdges, setSelEdges] = useState([]);
  const [panelMode, setPanelMode] = useState('props'); // 'props' | 'sim'
  const [marks, setMarks] = useState(null); // resaltado del simulador
  const [showProblems, setShowProblems] = useState(false);
  const [, bump] = useState(0);
  const cur = useRef(flow);
  cur.current = flow;
  const past = useRef([]);
  const future = useRef([]);
  const histTag = useRef(null);
  const histTime = useRef(0);
  const lookups = useLoadLookups(true);

  const commit = useCallback(
    (fn, tag = null) => {
      const prev = cur.current;
      const next = fn(prev);
      if (next === prev) return;
      const now = Date.now();
      if (!(tag && histTag.current === tag && now - histTime.current < 1200)) {
        past.current.push(prev);
        if (past.current.length > HISTORY_MAX) past.current.shift();
        future.current = [];
      }
      histTag.current = tag;
      histTime.current = now;
      cur.current = next;
      onChange(next);
      bump((x) => x + 1);
    },
    [onChange]
  );

  const prune = (f) => {
    const keys = new Set(f.nodes.map((n) => n.key));
    const ids = new Set(f.edges.map(edgeId));
    setSelNodes((s) => s.filter((k) => keys.has(k)));
    setSelEdges((s) => s.filter((i) => ids.has(i)));
  };
  const undo = useCallback(() => {
    const p = past.current.pop();
    if (!p || readOnly) return;
    future.current.push(cur.current);
    cur.current = p;
    histTag.current = null;
    onChange(p);
    prune(p);
    bump((x) => x + 1);
  }, [onChange, readOnly]);
  const redo = useCallback(() => {
    const n = future.current.pop();
    if (!n || readOnly) return;
    past.current.push(cur.current);
    cur.current = n;
    histTag.current = null;
    onChange(n);
    prune(n);
    bump((x) => x + 1);
  }, [onChange, readOnly]);

  const problems = useMemo(() => validateFlow(flow), [flow]);
  const problemKeys = useMemo(() => new Set(problems.map((p) => p.key).filter(Boolean)), [problems]);

  const selKey = selNodes.length === 1 && selEdges.length === 0 ? selNodes[0] : null;
  const selNode = flow.nodes.find((n) => n.key === selKey) ?? null;
  const selEdge = selEdges.length === 1 && selNodes.length === 0 ? flow.edges.find((e) => edgeId(e) === selEdges[0]) ?? null : null;

  const rfData = useMemo(
    () => toRf(flow, { selNodes, selEdges, readOnly, problemKeys: marks ? null : problemKeys, nodeMarks: marks?.nodeMarks, edgeMarks: marks?.edgeMarks }),
    [flow, selNodes, selEdges, readOnly, problemKeys, marks]
  );

  const removeNodes = useCallback(
    (keys) => {
      const ks = new Set(keys.filter((k) => cur.current.nodes.find((n) => n.key === k)?.type !== 'start'));
      if (!ks.size || readOnly) return;
      commit((f) => ({ nodes: f.nodes.filter((n) => !ks.has(n.key)), edges: f.edges.filter((e) => !ks.has(e.from) && !ks.has(e.to)) }));
      setSelNodes((s) => s.filter((k) => !ks.has(k)));
    },
    [commit, readOnly]
  );
  const removeEdges = useCallback(
    (ids) => {
      const s = new Set(ids);
      if (!s.size || readOnly) return;
      commit((f) => ({ ...f, edges: f.edges.filter((e) => !s.has(edgeId(e))) }));
      setSelEdges((x) => x.filter((i) => !s.has(i)));
    },
    [commit, readOnly]
  );

  const onNodesChange = useCallback(
    (changes) => {
      for (const c of changes) {
        if (c.type === 'position' && c.position && !readOnly) {
          commit((f) => ({ ...f, nodes: f.nodes.map((n) => (n.key === c.id ? { ...n, x: Math.round(c.position.x), y: Math.round(c.position.y) } : n)) }), 'drag');
        } else if (c.type === 'select') {
          setSelNodes((s) => (c.selected ? (s.includes(c.id) ? s : [...s, c.id]) : s.filter((k) => k !== c.id)));
          if (c.selected) setSelEdges((s) => (s.length ? [] : s));
        } else if (c.type === 'remove' && !readOnly) {
          removeNodes([c.id]);
        }
      }
    },
    [commit, readOnly, removeNodes]
  );
  const onEdgesChange = useCallback(
    (changes) => {
      for (const c of changes) {
        if (c.type === 'select') {
          setSelEdges((s) => (c.selected ? (s.includes(c.id) ? s : [...s, c.id]) : s.filter((k) => k !== c.id)));
          if (c.selected) setSelNodes((s) => (s.length ? [] : s));
        } else if (c.type === 'remove' && !readOnly) removeEdges([c.id]);
      }
    },
    [readOnly, removeEdges]
  );

  // Varias conexiones por salida y varias entradas por nodo: solo se descartan las inválidas y las repetidas.
  const isValidConnection = useCallback((c) => canConnect(cur.current, c.source, c.target, c.sourceHandle ?? null), []);
  const onConnect = useCallback(
    (c) => {
      if (readOnly || !isValidConnection(c)) return;
      commit((f) => ({ ...f, edges: [...f.edges, { from: c.source, to: c.target, branch: c.sourceHandle ?? null }] }));
    },
    [commit, isValidConnection, readOnly]
  );

  const centerPoint = () => {
    const r = wrap.current?.getBoundingClientRect();
    return r ? rf.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 }) : { x: 0, y: 0 };
  };
  const addNode = (type, at = null) => {
    if (readOnly) return;
    if (cur.current.nodes.length >= MAX_NODES) return window.alert(`El diagrama alcanzó el máximo de ${MAX_NODES} nodos.`);
    if (type === 'start' && cur.current.nodes.some((n) => n.type === 'start')) return;
    const p = at ?? centerPoint();
    const off = at ? 0 : (cur.current.nodes.length % 6) * 24;
    const k = newKey(cur.current.nodes, type);
    const node = newNode(type, k, Math.round((p.x - 115 + off) / GRID) * GRID, Math.round((p.y - 40 + off) / GRID) * GRID);
    commit((f) => ({ ...f, nodes: [...f.nodes, node] }));
    setSelNodes([k]);
    setSelEdges([]);
    setPanelMode('props');
  };
  const patchNode = useCallback((key, patch, tag = null) => commit((f) => ({ ...f, nodes: f.nodes.map((n) => (n.key === key ? { ...n, ...patch } : n)) }), tag), [commit]);
  /** Cambia la config de un nodo y elimina las conexiones de las salidas que dejaron de existir (respuestas/reglas quitadas). */
  const patchConfig = useCallback(
    (key, cfgPatch, tag = null) =>
      commit((f) => {
        const n = f.nodes.find((x) => x.key === key);
        if (!n) return f;
        const node = { ...n, config: { ...n.config, ...cfgPatch } };
        const ports = portsOf(node);
        return {
          nodes: f.nodes.map((x) => (x.key === key ? node : x)),
          edges: f.edges.filter((e) => e.from !== key || ports.includes(e.branch ?? null)),
        };
      }, tag),
    [commit]
  );

  // Copiar / pegar / duplicar
  const copySel = useCallback(() => {
    const keys = new Set(selNodes.filter((k) => cur.current.nodes.find((n) => n.key === k)?.type !== 'start'));
    if (!keys.size) return false;
    CLIPBOARD = {
      nodes: JSON.parse(JSON.stringify(cur.current.nodes.filter((n) => keys.has(n.key)))),
      edges: cur.current.edges.filter((e) => keys.has(e.from) && keys.has(e.to)).map((e) => ({ ...e })),
      pastes: 0,
    };
    return true;
  }, [selNodes]);
  const pasteClip = useCallback(() => {
    if (!CLIPBOARD || readOnly) return;
    if (cur.current.nodes.length + CLIPBOARD.nodes.length > MAX_NODES) return window.alert(`El diagrama superaría el máximo de ${MAX_NODES} nodos.`);
    CLIPBOARD.pastes += 1;
    const d = 40 * CLIPBOARD.pastes;
    const map = new Map();
    const made = [];
    for (const n of CLIPBOARD.nodes) {
      const k = newKey([...cur.current.nodes, ...made], n.type);
      map.set(n.key, k);
      made.push({ ...JSON.parse(JSON.stringify(n)), key: k, x: n.x + d, y: n.y + d });
    }
    const edges = CLIPBOARD.edges.map((e) => ({ from: map.get(e.from), to: map.get(e.to), branch: e.branch ?? null }));
    commit((f) => ({ nodes: [...f.nodes, ...made], edges: [...f.edges, ...edges] }));
    setSelNodes(made.map((n) => n.key));
    setSelEdges([]);
  }, [commit, readOnly]);
  const duplicateSel = useCallback(() => {
    if (readOnly || !copySel()) return;
    pasteClip();
  }, [copySel, pasteClip, readOnly]);

  const deleteSelection = () => {
    removeNodes(selNodes);
    removeEdges(selEdges);
  };
  const arrange = () => {
    commit((f) => ({ ...f, nodes: autoLayout(f.nodes, f.edges) }));
    setTimeout(() => rf.fitView({ padding: 0.2, duration: 250 }), 60);
  };
  const focusNode = (key) => {
    setSelNodes([key]);
    setSelEdges([]);
    setPanelMode('props');
    rf.fitView({ nodes: [{ id: key }], duration: 300, padding: 0.6, maxZoom: 1.1 });
  };

  const onKeyDown = (e) => {
    if (isEditable(e.target)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) (e.preventDefault(), undo());
    else if (k === 'y' || (k === 'z' && e.shiftKey)) (e.preventDefault(), redo());
    else if (k === 'c') (copySel(), e.preventDefault());
    else if (k === 'v') (e.preventDefault(), pasteClip());
    else if (k === 'd') (e.preventDefault(), duplicateSel());
  };

  // Ajusta la vista al abrir un diagrama distinto.
  const firstKey = flow.nodes[0]?.key;
  useEffect(() => {
    const t = setTimeout(() => rf.fitView({ padding: 0.2, maxZoom: 1 }), 80);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstKey]);

  const canDelete = !readOnly && (selEdges.length > 0 || selNodes.some((k) => flow.nodes.find((n) => n.key === k)?.type !== 'start'));
  const hasStart = flow.nodes.some((n) => n.type === 'start');
  const errCount = problems.length;
  const simOn = panelMode === 'sim';

  return (
    <LookupCtx.Provider value={lookups}>
      <div className="pf-editor" ref={root} tabIndex={-1} onKeyDown={onKeyDown}>
        {error && <div className="msg error" role="alert">{error}</div>}
        <div className="pf-toolbar" role="toolbar" aria-label="Herramientas del diagrama">
          <button type="button" className="btn small" disabled={readOnly || !past.current.length} onClick={undo} title="Deshacer (Ctrl+Z)">Deshacer</button>
          <button type="button" className="btn small" disabled={readOnly || !future.current.length} onClick={redo} title="Rehacer (Ctrl+Y)">Rehacer</button>
          <span className="sep" />
          <button type="button" className="btn small" disabled={readOnly || !selNodes.length} onClick={copySel} title="Copiar los bloques seleccionados (Ctrl+C)">Copiar</button>
          <button type="button" className="btn small" disabled={readOnly || !CLIPBOARD} onClick={pasteClip} title="Pegar (Ctrl+V)">Pegar</button>
          <button type="button" className="btn small" disabled={readOnly || !selNodes.length} onClick={duplicateSel} title="Duplicar (Ctrl+D)">Duplicar</button>
          <span className="sep" />
          <button type="button" className="btn small" disabled={!canDelete} onClick={deleteSelection} title="Eliminar la selección (tecla Supr)">Eliminar selección</button>
          <button type="button" className="btn small" disabled={readOnly || !selEdges.length} onClick={() => removeEdges(selEdges)}>Eliminar conexión</button>
          <span className="sep" />
          <button type="button" className="btn small" disabled={readOnly} onClick={arrange} title="Ordenar el diagrama de arriba hacia abajo">Ordenar</button>
          <button type="button" className="btn small" onClick={() => rf.fitView({ padding: 0.2, duration: 250 })}>Ajustar vista</button>
          <span className="sep" />
          <button type="button" className={`btn small ${simOn ? 'primary' : ''}`} onClick={() => setPanelMode(simOn ? 'props' : 'sim')} title="Recorrer el diagrama sin ejecutar nada real">Probar</button>
          <button type="button" className={`btn small pf-prob-btn ${errCount ? 'bad' : 'good'}`} onClick={() => setShowProblems((s) => !s)} aria-expanded={showProblems}>
            {errCount ? `Problemas (${errCount})` : 'Sin problemas'}
          </button>
        </div>

        <div className="pf-body">
          <aside className="pf-palette" aria-label="Bloques disponibles">
            <div className="pf-pal-title">Bloques</div>
            {TYPE_ORDER.map((t) => {
              const meta = TYPES[t];
              const off = readOnly || (t === 'start' && hasStart);
              return (
                <button
                  key={t}
                  type="button"
                  className={`pf-pal pf-cat-${meta.cat}`}
                  disabled={off}
                  draggable={!off}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-pf-type', t);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => addNode(t)}
                  title={`${meta.desc}${t === 'start' && hasStart ? ' (ya existe)' : ''}`}
                >
                  <span className="pf-badge"><Icon name={meta.icon} /></span>
                  <span className="pf-pal-txt">
                    <strong>{meta.label}</strong>
                    <span className="pf-pal-desc">{meta.desc}</span>
                  </span>
                </button>
              );
            })}
          </aside>

          <div className="pf-center">
            <div
              className="pf-canvas"
              ref={wrap}
              onDragOver={(e) => {
                if (!readOnly && e.dataTransfer.types.includes('application/x-pf-type')) (e.preventDefault(), (e.dataTransfer.dropEffect = 'copy'));
              }}
              onDrop={(e) => {
                const t = e.dataTransfer.getData('application/x-pf-type');
                if (!t || readOnly) return;
                e.preventDefault();
                addNode(t, rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
              }}
            >
              <ReactFlow
                nodes={rfData.nodes}
                edges={rfData.edges}
                nodeTypes={nodeTypes}
                edgeTypes={edgeTypes}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onConnect={onConnect}
                isValidConnection={isValidConnection}
                onNodeDragStart={() => (histTag.current = null)}
                onPaneClick={() => (setSelNodes([]), setSelEdges([]))}
                deleteKeyCode={readOnly ? null : ['Delete', 'Backspace']}
                nodesDraggable={!readOnly}
                nodesConnectable={!readOnly}
                snapToGrid
                snapGrid={[GRID, GRID]}
                connectionRadius={28}
                minZoom={0.15}
                maxZoom={1.6}
                proOptions={{ hideAttribution: true }}
                colorMode={theme}
              >
                <Background gap={GRID} />
                <Controls showInteractive={false} />
                <MiniMap pannable zoomable className="pf-minimap" nodeColor={(n) => `var(--pf-${TYPES[n.type]?.cat ?? 'note'})`} />
              </ReactFlow>
            </div>
            {showProblems && (
              <div className="pf-problems" role="region" aria-label="Problemas del diagrama">
                {errCount === 0 ? (
                  <div className="muted small">El diagrama cumple todas las reglas del servidor.</div>
                ) : (
                  <ul>
                    {problems.map((p, i) => (
                      <li key={i}>
                        {p.key ? (
                          <button type="button" className="pf-prob-item" onClick={() => focusNode(p.key)} title="Ir al bloque">{p.message}</button>
                        ) : (
                          <span className="pf-prob-item static">{p.message}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="pf-panel">
            {simOn ? (
              <Simulator flow={flow} onMarks={setMarks} onClose={() => setPanelMode('props')} />
            ) : selNode ? (
              <Inspector
                key={selNode.key}
                node={selNode}
                flow={flow}
                readOnly={readOnly}
                ownId={ownId}
                onPatch={patchNode}
                onConfig={patchConfig}
                onDelete={() => removeNodes([selNode.key])}
                onDuplicate={duplicateSel}
              />
            ) : selEdge ? (
              <div className="form">
                <h4 className="pf-panel-title">Conexión</h4>
                <div className="small">
                  <strong>{flow.nodes.find((n) => n.key === selEdge.from)?.text || selEdge.from}</strong>
                  {portsOf(flow.nodes.find((n) => n.key === selEdge.from) ?? {}).length > 0 && selEdge.branch != null && (
                    <> · salida «{portLabel(flow.nodes.find((n) => n.key === selEdge.from), selEdge.branch)}»</>
                  )}
                  {' → '}
                  <strong>{flow.nodes.find((n) => n.key === selEdge.to)?.text || selEdge.to}</strong>
                </div>
                <button type="button" className="btn small" disabled={readOnly} onClick={() => removeEdges([edgeId(selEdge)])}>Eliminar conexión</button>
              </div>
            ) : (
              <div className="muted small pf-help">
                <p>Elija un bloque de la izquierda (clic o arrastrándolo) para agregarlo.</p>
                <p>Para conectar, arrastre desde un punto de salida (abajo del bloque) hasta otro bloque. Cada salida admite <strong>varias conexiones</strong>: el procedimiento sigue en paralelo por todas, y un bloque «Unión» espera a que lleguen todas.</p>
                <p>Clic en una conexión para seleccionarla y Supr para borrarla. Ctrl+Z / Ctrl+Y deshacen y rehacen; Ctrl+C, Ctrl+V y Ctrl+D copian, pegan y duplican.</p>
                <p>«Probar» recorre el diagrama sin ejecutar nada real.</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </LookupCtx.Provider>
  );
}

/**
 * Editor visual del protocolo. `flow` = { nodes, edges } (nodos con config); `onChange(flow)` con cada cambio;
 * `ownId` = id del protocolo que se edita (para no ofrecerlo como subprotocolo de sí mismo).
 */
export default function ProtocolFlowEditor(props) {
  return (
    <ReactFlowProvider>
      <Editor {...props} />
    </ReactFlowProvider>
  );
}
