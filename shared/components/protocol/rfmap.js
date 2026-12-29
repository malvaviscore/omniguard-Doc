import { MarkerType } from '@xyflow/react';
import { edgeId, edgeKind, portLabel, portsOf } from './model.js';

const COLOR = { plain: 'var(--muted)', ok: 'var(--ok)', error: 'var(--danger)' };

/**
 * Convierte el diagrama al formato de React Flow.
 * opts: { selNodes, selEdges, readOnly, nodeMarks: {key: mark}, edgeMarks: {id: mark}, problemKeys: Set, interactive }
 */
export function toRf(flow, opts = {}) {
  const { selNodes = [], selEdges = [], readOnly = false, nodeMarks = {}, edgeMarks = {}, problemKeys = null } = opts;
  const byKey = new Map(flow.nodes.map((n) => [n.key, n]));
  const nodes = flow.nodes.map((n) => ({
    id: n.key,
    type: n.type,
    position: { x: n.x, y: n.y },
    data: { node: n, mark: nodeMarks[n.key] ?? '', problem: !!problemKeys?.has(n.key) },
    selected: selNodes.includes(n.key),
    deletable: !readOnly && n.type !== 'start',
    draggable: !readOnly,
    connectable: !readOnly,
    ...(n.type === 'note' ? { zIndex: -1 } : {}),
  }));
  const edges = flow.edges.map((e) => {
    const id = edgeId(e);
    const src = byKey.get(e.from);
    const kind = edgeKind(e);
    const mark = edgeMarks[id] ?? '';
    const sel = selEdges.includes(id);
    const color = sel ? 'var(--accent)' : mark === 'visited' ? (kind === 'error' ? 'var(--danger)' : 'var(--ok)') : COLOR[kind];
    const ports = src ? portsOf(src) : [];
    const named = e.branch !== null && e.branch !== undefined && ports.length > 0;
    return {
      id,
      source: e.from,
      target: e.to,
      sourceHandle: e.branch ?? undefined,
      type: 'pf',
      data: { label: named && src ? portLabel(src, e.branch) : '', kind, mark },
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
      selected: sel,
      deletable: !readOnly,
      zIndex: sel ? 10 : 0,
    };
  });
  return { nodes, edges };
}
