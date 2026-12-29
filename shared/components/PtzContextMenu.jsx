import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SavePresetModal, DeletePresetModal } from '@shared/components/Ptz.jsx';

const stop = (e) => e.stopPropagation();

/**
 * Menú contextual PTZ (clic derecho sobre el video): ir a una posición, guardar la actual, borrar una.
 * Se cierra con Escape, clic fuera, scroll/rueda o al perder el foco la ventana.
 */
export default function PtzContextMenu({ x, y, ptz, canWrite, onClose }) {
  const [view, setView] = useState('main'); // main | goto | delete
  const [modal, setModal] = useState(null); // { type: 'save' } | { type: 'delete', preset }
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useEffect(() => {
    if (ptz.presets == null) ptz.loadPresets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (modal) return undefined;
    const outside = (e) => {
      if (!ref.current?.contains(e.target)) onClose();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('wheel', onClose, { capture: true, passive: true });
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('blur', onClose);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('wheel', onClose, true);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [modal, onClose]);

  // Mantiene el menú dentro de la ventana
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      left: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)),
      top: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)),
    });
  }, [x, y, view, ptz.presets]);

  const presets = ptz.presets;
  const writeTip = canWrite ? undefined : 'Requiere permiso de escritura en Video';

  let body;
  if (!ptz.presetsSupported) {
    body = <div className="ptz-ctx-note">Esta cámara no admite posiciones guardadas.</div>;
  } else if (view === 'main') {
    body = (
      <>
        <button type="button" className="ptz-ctx-item" onClick={() => setView('goto')}>Ir a posición ▸</button>
        <button type="button" className="ptz-ctx-item" disabled={!canWrite} title={writeTip || 'Guardar la posición actual'} onClick={() => setModal({ type: 'save' })}>
          Guardar posición actual…
        </button>
        <button type="button" className="ptz-ctx-item" disabled={!canWrite} title={writeTip} onClick={() => setView('delete')}>
          Borrar posición… ▸
        </button>
      </>
    );
  } else {
    const isGoto = view === 'goto';
    body = (
      <>
        <button type="button" className="ptz-ctx-item back" onClick={() => setView('main')}>◂ {isGoto ? 'Ir a posición' : 'Borrar posición'}</button>
        {presets == null && <div className="ptz-ctx-note">Cargando…</div>}
        {presets != null && presets.length === 0 && <div className="ptz-ctx-note">(sin posiciones)</div>}
        {(presets ?? []).map((p) => (
          <button
            key={p.token}
            type="button"
            className="ptz-ctx-item"
            onClick={() => {
              if (isGoto) {
                ptz.gotoPreset(p.token);
                onClose();
              } else {
                setModal({ type: 'delete', preset: p });
              }
            }}
          >
            {p.name}
          </button>
        ))}
      </>
    );
  }

  return createPortal(
    <div onPointerDown={stop} onMouseDown={stop} onClick={stop} onDoubleClick={stop} onContextMenu={stop} onKeyDown={stop} onKeyUp={stop}>
      {!modal && (
        <div ref={ref} className="ptz-ctx" style={pos} role="menu" onContextMenu={(e) => e.preventDefault()}>
          {body}
        </div>
      )}
      {modal?.type === 'save' && <SavePresetModal ptz={ptz} onClose={onClose} />}
      {modal?.type === 'delete' && <DeletePresetModal ptz={ptz} preset={modal.preset} onClose={onClose} />}
    </div>,
    document.body
  );
}
