import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { IconLock } from '../icons.jsx';
import { DeviceIcon, cameraIconName, deviceIconName } from '../deviceIcons.jsx';

const MIN_REL = 0.2; // zoom mínimo relativo al "ajustar a la ventana"
const MAX_ABS = 8; // zoom máximo absoluto (1 = tamaño real de la imagen)
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/**
 * Visor de plano con zoom (rueda / botones) y desplazamiento (arrastrar el fondo).
 * El plano se dibuja a su tamaño real (width x height) dentro de un escenario transformado; los hijos se reciben
 * como función `children({ scale })` y se posicionan con porcentajes (x, y entre 0 y 1). Los marcadores se
 * contra-escalan con 1/scale para mantener un tamaño constante en pantalla.
 *
 * Por ref expone: toCoords(clientX, clientY) -> { x, y } (0..1 sobre el plano, sin recortar), fit(), zoomBy(f).
 */
const MapCanvas = forwardRef(function MapCanvas(
  { src, width, height, children, onBackgroundClick, onDropData, dropType = 'text/omni-map-item', toolbarExtra, className = '', focus = null },
  ref
) {
  // `focus` = { x, y, zoom? } (0..1): en lugar de ajustar a la ventana, centra ese punto con un zoom mayor (alarmas).
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const boxRef = useRef(null);
  const stageRef = useRef(null);
  const [view, setView] = useState({ s: 1, tx: 0, ty: 0 });
  const [fitScale, setFitScale] = useState(1);
  const viewRef = useRef(view);
  viewRef.current = view;
  const fitRef = useRef(1);
  const fittedFor = useRef(null);
  const touched = useRef(false);
  const drag = useRef(null);
  const [panning, setPanning] = useState(false);

  const fit = useCallback((skipFocus = false) => {
    const box = boxRef.current;
    if (!box || !width || !height) return;
    const bw = box.clientWidth;
    const bh = box.clientHeight;
    if (!bw || !bh) return;
    const s = Math.min(bw / width, bh / height, 1.5) * 0.96;
    fitRef.current = s;
    touched.current = false;
    setFitScale(s);
    const f = focusRef.current;
    if (f && skipFocus !== true && Number.isFinite(f.x) && Number.isFinite(f.y)) {
      const z = clamp(s * (f.zoom ?? 2.2), s, MAX_ABS);
      touched.current = true; // se queda enfocado: el redimensionado no lo vuelve a ajustar
      setView({ s: z, tx: bw / 2 - f.x * width * z, ty: bh / 2 - f.y * height * z });
      return;
    }
    setView({ s, tx: (bw - width * s) / 2, ty: (bh - height * s) / 2 });
  }, [width, height]);

  const focusKey = focus ? `${focus.x},${focus.y}` : '';
  useEffect(() => {
    if (focusKey) fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  // Ajusta al cargar otro plano (o cambiar sus dimensiones) y cuando el contenedor deja de tener tamaño cero.
  useLayoutEffect(() => {
    const key = `${src ? 1 : 0}:${width}x${height}`;
    if (fittedFor.current !== key) {
      fittedFor.current = key;
      fit();
    }
  }, [src, width, height, fit]);
  useEffect(() => {
    const box = boxRef.current;
    if (!box || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => {
      if (!touched.current) fit(); // mientras el usuario no hizo zoom/desplazamiento, sigue ajustado a la ventana
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, [fit]);

  const zoomAt = useCallback((factor, cx, cy) => {
    touched.current = true;
    setView((v) => {
      const s = clamp(v.s * factor, fitRef.current * MIN_REL, MAX_ABS);
      if (s === v.s) return v;
      const k = s / v.s;
      return { s, tx: cx - (cx - v.tx) * k, ty: cy - (cy - v.ty) * k };
    });
  }, []);

  // La rueda debe poder cancelar el scroll de la página: listener no pasivo.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      const r = box.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top);
    };
    box.addEventListener('wheel', onWheel, { passive: false });
    return () => box.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const toCoords = useCallback((clientX, clientY) => {
    const r = stageRef.current?.getBoundingClientRect();
    if (!r || !r.width || !r.height) return null;
    return { x: (clientX - r.left) / r.width, y: (clientY - r.top) / r.height };
  }, []);

  const zoomCenter = (f) => {
    const box = boxRef.current;
    if (box) zoomAt(f, box.clientWidth / 2, box.clientHeight / 2);
  };
  useImperativeHandle(ref, () => ({ toCoords, fit: () => fit(true), zoomBy: zoomCenter }), [toCoords, fit]); // eslint-disable-line react-hooks/exhaustive-deps

  // Desplazamiento: arrastrar el fondo (los marcadores detienen el evento y se mueven solos).
  const onPointerDown = (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    drag.current = { x: e.clientX, y: e.clientY, tx: viewRef.current.tx, ty: viewRef.current.ty, moved: false, id: e.pointerId };
    boxRef.current.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved) setPanning(true);
    d.moved = true;
    touched.current = true;
    setView((v) => ({ ...v, tx: d.tx + dx, ty: d.ty + dy }));
  };
  const endPointer = (e) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    setPanning(false);
    boxRef.current.releasePointerCapture?.(e.pointerId);
    if (!d.moved && e.type === 'pointerup') onBackgroundClick?.(e);
  };

  const onDragOver = (e) => {
    if (onDropData && Array.from(e.dataTransfer.types).includes(dropType)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  };
  const onDrop = (e) => {
    if (!onDropData) return;
    const raw = e.dataTransfer.getData(dropType);
    if (!raw) return;
    e.preventDefault();
    let data = null;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }
    const c = toCoords(e.clientX, e.clientY);
    if (c) onDropData(data, clamp(c.x, 0, 1), clamp(c.y, 0, 1));
  };

  return (
    <div className={`map-canvas ${className}`}>
      <div className="map-tools">
        <button type="button" className="btn small" title="Acercar" onClick={() => zoomCenter(1.25)}>+</button>
        <button type="button" className="btn small" title="Alejar" onClick={() => zoomCenter(1 / 1.25)}>−</button>
        <button type="button" className="btn small" title="Ajustar a la ventana" onClick={() => fit(true)}>Ajustar</button>
        <span className="muted small map-zoom">{Math.round((view.s / (fitScale || 1)) * 100)}%</span>
        {toolbarExtra}
      </div>
      <div
        ref={boxRef}
        className={`map-viewport${panning ? ' panning' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        {src ? (
          <div
            ref={stageRef}
            className="map-stage"
            style={{ width, height, transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.s})` }}
          >
            <img src={src} width={width} height={height} alt="Plano" draggable={false} />
            {children?.({ scale: view.s })}
          </div>
        ) : (
          <div className="map-empty muted">Cargando plano…</div>
        )}
      </div>
    </div>
  );
});

export default MapCanvas;

const KIND_TEXT = { device: 'Dispositivo', camera: 'Cámara', map: 'Mapa' };
export const kindText = (k) => KIND_TEXT[k] ?? k;

/**
 * Ícono según el tipo de elemento. `data` = registro del dispositivo/cámara (category, kind, icon, iconType, ptzSupported);
 * sin datos cae al ícono automático de la categoría.
 */
export function ItemIcon({ kind, category, data, width, height, ...p }) {
  const size = width ?? height ?? 20;
  let name;
  if (kind === 'camera') name = cameraIconName(data);
  else if (kind === 'map') name = 'mapa-enlazado';
  else name = deviceIconName({ ...data, category: data?.category ?? category });
  return <DeviceIcon name={name} size={size} {...p} />;
}

/** Datos de ícono de un elemento del plano (campos ref* que entrega el servidor). */
export const itemIconData = (item) => ({
  category: item.refCategory,
  kind: item.refKind,
  icon: item.refIcon,
  iconType: item.refIconType,
  ptzSupported: item.refPtzSupported,
  ptzPresets: item.refPtzPresets,
});

/**
 * Marcador posicionado por porcentaje sobre el plano. `status` ('online'|'offline'|'alarm'|'fault'|'unknown') colorea el borde;
 * `scale` es el zoom actual (el marcador se contra-escala para mantener su tamaño en pantalla).
 */
export const MapMarker = forwardRef(function MapMarker(
  { item, scale, status, selected, caption, onPointerDown, onPointerMove, onPointerUp, onClick, onDoubleClick, onContextMenu, title, dragging, doorMode },
  ref
) {
  const text = caption ?? (item.label || item.refName || '');
  const dm = doorMode === 'locked' || doorMode === 'released' ? doorMode : null; // modo de puerta (solo dispositivos de acceso)
  return (
    <div
      ref={ref}
      className={`map-marker kind-${item.kind}${status ? ` st-${status}` : ''}${dm ? ` dm-${dm}` : ''}${selected ? ' selected' : ''}${dragging ? ' dragging' : ''}${item.pulse ? ' pulse' : ''}`}
      onContextMenu={onContextMenu}
      style={{ left: `${item.x * 100}%`, top: `${item.y * 100}%`, transform: `translate(-50%, -50%) scale(${1 / scale})` }}
      title={title ?? text}
      onPointerDown={(e) => {
        e.stopPropagation(); // no inicia el desplazamiento del plano
        onPointerDown?.(e);
      }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <span className="mk-ico" style={{ transform: `rotate(${item.rotation || 0}deg)` }}>
        {dm === 'locked' ? (
          <IconLock width={20} height={20} aria-hidden="true" />
        ) : (
          <ItemIcon kind={item.kind} category={item.refCategory} data={itemIconData(item)} width={20} height={20} />
        )}
      </span>
      {dm && <span className={`mk-tag mk-tag-${dm}`}>{dm === 'locked' ? 'Bloqueada' : 'Liberada'}</span>}
      {text && <span className="mk-label">{text}</span>}
    </div>
  );
});
