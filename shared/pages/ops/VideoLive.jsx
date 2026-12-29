import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ManageLayout from '@shared/ManageLayout.jsx';
import { api } from '@app/api.js';
import { CamIcon } from '@shared/icons.jsx';
import VideoCell from '@shared/components/VideoCell.jsx';
import { useConfigSync } from '@shared/components/useConfigSync.jsx';

const GRIDS = [1, 4, 9, 16];
const LS_KEY = 'omnicontrol-video-layout';
const MAX_CELLS = 16;
const MODES = ['auto', 'main', 'sub']; // calidad por celda: automática, HD (principal) o SD (liviana)

function loadLayout() {
  try {
    const l = JSON.parse(localStorage.getItem(LS_KEY));
    const cells = Array.isArray(l?.cells) ? l.cells.slice(0, MAX_CELLS).map((c) => (Number.isInteger(c) ? c : null)) : [];
    while (cells.length < MAX_CELLS) cells.push(null);
    const modes = Array.isArray(l?.modes) ? l.modes.slice(0, MAX_CELLS).map((m) => (MODES.includes(m) ? m : 'auto')) : [];
    while (modes.length < MAX_CELLS) modes.push('auto');
    return { grid: GRIDS.includes(l?.grid) ? l.grid : 4, cells, modes };
  } catch {
    return { grid: 4, cells: Array(MAX_CELLS).fill(null), modes: Array(MAX_CELLS).fill('auto') };
  }
}

// Estado de la cámara (campo status, de la lectura ONVIF o la prueba RTSP) -> punto de color
const camStatus = (c) => (c.status === 'online' ? 'online' : c.status === 'error' ? 'fault' : 'unknown');

export default function VideoLive() {
  const [cameras, setCameras] = useState(null);
  const [error, setError] = useState('');
  const [layout, setLayout] = useState(loadLayout);
  const [selCell, setSelCell] = useState(0);
  const [treeSel, setTreeSel] = useState(null);
  const cellRefs = useRef([]);
  const gridRef = useRef(null);

  const load = useCallback(
    () =>
      api
        .get('/api/video/cameras')
        .then((c) => {
          setCameras(c);
          setError('');
        })
        .catch((e) => setError(e.message)),
    []
  );
  useEffect(() => {
    load();
    const t = setInterval(load, 30000); // el estado de las cámaras cambia con "probe", se refresca periódicamente
    return () => clearInterval(t);
  }, [load]);
  useConfigSync('video', load, { entity: 'camera' });

  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(layout));
    } catch {
      /* ignorar */
    }
  }, [layout]);

  const byId = useMemo(() => new Map((cameras ?? []).map((c) => [c.id, c])), [cameras]);
  const { grid, cells, modes } = layout;
  const cols = Math.sqrt(grid);
  // Cámaras con video en la grilla visible: con 1 a 4 se prefiere HD en modo Auto (ver VideoCell).
  const visibleCount = cells.slice(0, grid).filter((id) => id != null && byId.has(id)).length;

  const assign = useCallback(
    (idx, camId) =>
      setLayout((l) => {
        const next = l.cells.slice();
        next[idx] = camId;
        return { ...l, cells: next };
      }),
    []
  );

  const setMode = useCallback(
    (idx, mode) =>
      setLayout((l) => {
        const next = l.modes.slice();
        next[idx] = mode;
        return { ...l, modes: next };
      }),
    []
  );

  /** Doble clic en una cámara del árbol: va a la celda seleccionada y avanza a la siguiente vacía. */
  function assignToSelected(cam) {
    assign(selCell, cam.id);
    const visible = cells.slice(0, grid);
    const nextEmpty = visible.findIndex((c, i) => i !== selCell && (c == null || !byId.has(c)));
    if (nextEmpty !== -1) setSelCell(nextEmpty);
  }

  function toggleFullscreen(idx) {
    const el = cellRefs.current[idx];
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen();
    else el.requestFullscreen?.().catch(() => {});
  }
  function gridFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else gridRef.current?.requestFullscreen?.().catch(() => {});
  }

  return (
    <ManageLayout
      title="Cámaras"
      items={cameras ?? []}
      selectedId={treeSel}
      onSelect={(c) => setTreeSel(c.id)}
      searchText={(c) => `${c.name} ${c.host} ${c.manufacturer ?? ''} ${c.model ?? ''}`}
      renderItem={(c) => (
        <span
          className="cam-item"
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData('text/omni-camera', String(c.id));
            e.dataTransfer.effectAllowed = 'copy';
          }}
          onDoubleClick={() => assignToSelected(c)}
          title="Doble clic o arrastrar a una celda"
        >
          <CamIcon cam={c} status={camStatus(c)} />{c.name}
          {!c.liveUri && <span className="muted small"> · {c.protocol === 'rtsp' ? 'sin URL' : 'sin perfil'}</span>}
        </span>
      )}
      message={error ? { kind: 'error', text: error } : null}
      actions={
        <>
          <span className="muted small">Grilla</span>
          {GRIDS.map((g) => (
            <button key={g} className={`btn small${g === grid ? ' primary' : ''}`} onClick={() => setLayout((l) => ({ ...l, grid: g }))}>
              {g === 1 ? '1' : `${Math.sqrt(g)}×${Math.sqrt(g)}`}
            </button>
          ))}
          <span className="sep" />
          <button className="btn" onClick={gridFullscreen}>Pantalla completa</button>
          <button className="btn" onClick={() => setLayout((l) => ({ ...l, cells: Array(MAX_CELLS).fill(null), modes: Array(MAX_CELLS).fill('auto') }))}>Vaciar</button>
        </>
      }
    >
      <div ref={gridRef} className="video-grid" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)`, gridTemplateRows: `repeat(${cols}, 1fr)` }}>
        {cells.slice(0, grid).map((camId, i) => (
          <VideoCell
            key={i}
            ref={(el) => (cellRefs.current[i] = el)}
            index={i}
            camera={camId != null ? byId.get(camId) : null}
            selected={i === selCell}
            mode={modes[i] ?? 'auto'}
            visibleCount={visibleCount}
            onMode={setMode}
            onSelect={setSelCell}
            onClear={(idx) => assign(idx, null)}
            onDropCamera={(idx, id) => {
              assign(idx, id);
              setSelCell(idx);
            }}
            onToggleFullscreen={toggleFullscreen}
          />
        ))}
      </div>
    </ManageLayout>
  );
}
