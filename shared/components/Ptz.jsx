import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal } from './credentials/common.jsx';

// Control PTZ compartido (app de escritorio y panel de prueba web). El movimiento es "hombre muerto": mientras se mantiene
// el botón se renueva el comando cada RENEW_MS; el servidor detiene la cámara si deja de llegar (concesión de 700 ms).

const LS_SPEED = 'omnicontrol-ptz-speed';
const RENEW_MS = 300;
const UPDATE_THROTTLE_MS = 120;

const loadSpeed = () => {
  try {
    const v = Number(localStorage.getItem(LS_SPEED));
    return v >= 0.1 && v <= 1 ? v : 0.5;
  } catch {
    return 0.5;
  }
};

/** Direcciones del pad (ONVIF: x>0 derecha, y>0 arriba, zoom>0 acercar). null = botón central (detener). */
export const PTZ_PAD = [
  { k: 'nw', label: '↖', title: 'Arriba a la izquierda', v: { x: -1, y: 1 } },
  { k: 'n', label: '▲', title: 'Arriba', v: { y: 1 } },
  { k: 'ne', label: '↗', title: 'Arriba a la derecha', v: { x: 1, y: 1 } },
  { k: 'w', label: '◀', title: 'Izquierda', v: { x: -1 } },
  { k: 'stop', label: '■', title: 'Detener', v: null },
  { k: 'e', label: '▶', title: 'Derecha', v: { x: 1 } },
  { k: 'sw', label: '↙', title: 'Abajo a la izquierda', v: { x: -1, y: -1 } },
  { k: 's', label: '▼', title: 'Abajo', v: { y: -1 } },
  { k: 'se', label: '↘', title: 'Abajo a la derecha', v: { x: 1, y: -1 } },
];

/** Teclas: flechas (movimiento, combinables) y +/- (zoom). Devuelve el vector o null si no hay ninguna pulsada. */
export function vectorFromKeys(keys) {
  const v = { x: 0, y: 0, zoom: 0 };
  if (keys.has('ArrowLeft')) v.x -= 1;
  if (keys.has('ArrowRight')) v.x += 1;
  if (keys.has('ArrowUp')) v.y += 1;
  if (keys.has('ArrowDown')) v.y -= 1;
  if (keys.has('+') || keys.has('=')) v.zoom += 1;
  if (keys.has('-') || keys.has('_')) v.zoom -= 1;
  return v.x || v.y || v.zoom ? v : null;
}
export const PTZ_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '=', '-', '_']);

/**
 * Estado y acciones PTZ de una cámara. `api` = cliente (get/post/del). cameraId null = desactivado.
 * move(vec): inicia (y renueva) el movimiento; stop(): detiene. Se detiene solo al desmontar, cambiar de cámara,
 * ocultar la pestaña o perder el foco la ventana.
 */
export function usePtz(api, cameraId, presetsSupported = true) {
  const [speed, setSpeedState] = useState(loadSpeed);
  const [error, setError] = useState('');
  const [presets, setPresets] = useState(null); // null = sin cargar
  const [moving, setMoving] = useState(false);
  const speedRef = useRef(speed);
  const cur = useRef(null);
  const timer = useRef(null);
  const idRef = useRef(cameraId);
  idRef.current = cameraId;

  const path = (id, tail) => `/api/video/cameras/${id}/ptz/${tail}`;

  const lastSend = useRef(0);
  const trail = useRef(null);

  const send = useCallback(() => {
    const v = cur.current;
    const id = idRef.current;
    if (!v || id == null) return;
    lastSend.current = Date.now();
    api
      .post(path(id, 'move'), { x: v.x ?? 0, y: v.y ?? 0, zoom: v.zoom ?? 0, speed: v.speed ?? speedRef.current })
      .then(() => setError(''))
      .catch((e) => {
        setError(e.message || 'No se pudo mover la cámara');
        clearInterval(timer.current);
        timer.current = null;
        cur.current = null;
        setMoving(false);
      });
  }, [api]);

  const stop = useCallback(() => {
    clearInterval(timer.current);
    clearTimeout(trail.current);
    timer.current = null;
    trail.current = null;
    if (!cur.current) return;
    cur.current = null;
    setMoving(false);
    const id = idRef.current;
    if (id != null) api.post(path(id, 'stop'), {}).catch(() => {});
  }, [api]);

  const move = useCallback(
    (v) => {
      if (idRef.current == null || !v) return;
      cur.current = v;
      setMoving(true);
      send();
      clearInterval(timer.current);
      timer.current = setInterval(send, RENEW_MS);
    },
    [send]
  );

  /**
   * Cambia el vector actual sin reiniciar la renovación (gestos de arrastre / rueda). Envía con throttle de
   * UPDATE_THROTTLE_MS (el último valor se envía al vencer el throttle). update(null) = detener.
   */
  const update = useCallback(
    (v) => {
      if (!v) return stop();
      if (idRef.current == null) return;
      cur.current = v;
      if (!timer.current) {
        setMoving(true);
        send();
        timer.current = setInterval(send, RENEW_MS);
        return;
      }
      const wait = UPDATE_THROTTLE_MS - (Date.now() - lastSend.current);
      if (wait <= 0) {
        clearTimeout(trail.current);
        trail.current = null;
        send();
      } else if (!trail.current) {
        trail.current = setTimeout(() => {
          trail.current = null;
          send();
        }, wait);
      }
    },
    [send, stop]
  );

  const setSpeed = useCallback((s) => {
    speedRef.current = s;
    setSpeedState(s);
    try {
      localStorage.setItem(LS_SPEED, String(s));
    } catch {
      /* ignorar */
    }
  }, []);

  // Seguridad: cambiar de cámara, desmontar, ventana sin foco o pestaña oculta = detener
  useEffect(() => {
    const onHide = () => stop();
    const onVis = () => document.hidden && stop();
    window.addEventListener('blur', onHide);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('blur', onHide);
      document.removeEventListener('visibilitychange', onVis);
      stop();
    };
  }, [cameraId, stop]);

  useEffect(() => setPresets(null), [cameraId]);

  const loadPresets = useCallback(async () => {
    if (cameraId == null || !presetsSupported) return;
    try {
      const r = await api.get(path(cameraId, 'presets'));
      setPresets(r.presets ?? []);
      setError('');
    } catch (e) {
      setPresets([]);
      setError(e.message || 'No se pudieron leer los presets');
    }
  }, [api, cameraId, presetsSupported]);

  const gotoPreset = useCallback(
    async (token) => {
      try {
        await api.post(path(cameraId, `presets/${encodeURIComponent(token)}/goto`), {});
        setError('');
      } catch (e) {
        setError(e.message || 'No se pudo ir al preset');
      }
    },
    [api, cameraId]
  );

  const savePreset = useCallback(
    async (name) => {
      try {
        await api.post(path(cameraId, 'presets'), { name });
        setError('');
        await loadPresets();
        return true;
      } catch (e) {
        setError(e.message || 'No se pudo guardar el preset');
        return false;
      }
    },
    [api, cameraId, loadPresets]
  );

  const removePreset = useCallback(
    async (token) => {
      try {
        await api.del(path(cameraId, `presets/${encodeURIComponent(token)}`));
        setError('');
        await loadPresets();
        return true;
      } catch (e) {
        setError(e.message || 'No se pudo borrar el preset');
        return false;
      }
    },
    [api, cameraId, loadPresets]
  );

  return { enabled: cameraId != null, presetsSupported, speed, setSpeed, error, moving, move, update, stop, presets, loadPresets, gotoPreset, savePreset, removePreset };
}

const stopEv = (e) => e.stopPropagation();

/** Panel PTZ: cruceta de 8 direcciones, zoom, velocidad y presets (modales propios, sin window.prompt/confirm). */
export function PtzPanel({ ptz, canWrite = false, className = '' }) {
  const [showPresets, setShowPresets] = useState(false);
  const [sel, setSel] = useState('');
  const [askName, setAskName] = useState(null); // null = cerrado; '' = abierto
  const [confirmDel, setConfirmDel] = useState(null); // preset a borrar

  const hold = (v) => ({
    onPointerDown: (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      ptz.move(v);
    },
    onPointerUp: ptz.stop,
    onPointerCancel: ptz.stop,
    onPointerLeave: ptz.stop,
    onBlur: ptz.stop,
    onContextMenu: (e) => e.preventDefault(),
  });

  const togglePresets = () => {
    setShowPresets((s) => !s);
    if (ptz.presets == null) ptz.loadPresets();
  };
  const selected = (ptz.presets ?? []).find((p) => p.token === sel);

  return (
    <div className={`ptz-panel ${className}`} onClick={stopEv} onDoubleClick={stopEv} onMouseDown={stopEv}>
      <div className="ptz-main">
        <div className="ptz-pad" role="group" aria-label="Dirección PTZ">
          {PTZ_PAD.map((b) =>
            b.v ? (
              <button key={b.k} type="button" className="ptz-btn" title={b.title} aria-label={b.title} {...hold(b.v)}>
                {b.label}
              </button>
            ) : (
              <button key={b.k} type="button" className="ptz-btn ptz-stop" title={b.title} aria-label={b.title} onClick={ptz.stop}>
                {b.label}
              </button>
            )
          )}
        </div>
        <div className="ptz-side">
          <button type="button" className="ptz-btn" title="Acercar (+)" aria-label="Acercar" {...hold({ zoom: 1 })}>＋</button>
          <button type="button" className="ptz-btn" title="Alejar (-)" aria-label="Alejar" {...hold({ zoom: -1 })}>－</button>
          {ptz.presetsSupported && (
            <button type="button" className={`ptz-btn${showPresets ? ' on' : ''}`} title="Posiciones guardadas (presets)" onClick={togglePresets}>P</button>
          )}
        </div>
      </div>
      <label className="ptz-speed" title="Velocidad del movimiento">
        <span>Vel.</span>
        <input type="range" min="0.1" max="1" step="0.05" value={ptz.speed} onChange={(e) => ptz.setSpeed(Number(e.target.value))} />
      </label>
      {!ptz.presetsSupported && <div className="ptz-note">Esta cámara no admite posiciones guardadas.</div>}
      {ptz.presetsSupported && showPresets && (
        <div className="ptz-presets">
          <select value={sel} onChange={(e) => setSel(e.target.value)} aria-label="Preset">
            <option value="">{ptz.presets == null ? 'Cargando…' : ptz.presets.length ? 'Elegir posición…' : '(sin presets)'}</option>
            {(ptz.presets ?? []).map((p) => <option key={p.token} value={p.token}>{p.name}</option>)}
          </select>
          <div className="ptz-preset-actions">
            <button type="button" className="btn small" disabled={!sel} onClick={() => ptz.gotoPreset(sel)}>Ir</button>
            <button type="button" className="btn small" disabled={!canWrite} title={canWrite ? 'Guardar la posición actual' : 'Requiere permiso de escritura en Video'} onClick={() => setAskName('')}>Guardar actual</button>
            <button type="button" className="btn small" disabled={!canWrite || !sel} onClick={() => setConfirmDel(selected ?? null)}>Borrar</button>
          </div>
        </div>
      )}
      {ptz.error && <div className="ptz-error" title={ptz.error}>{ptz.error}</div>}
      {askName !== null && <SavePresetModal ptz={ptz} onClose={() => setAskName(null)} />}
      {confirmDel && <DeletePresetModal ptz={ptz} preset={confirmDel} onClose={() => setConfirmDel(null)} onDone={() => setSel('')} />}
    </div>
  );
}

/** Modal "Guardar posición PTZ" (pide el nombre y guarda la posición actual). */
export function SavePresetModal({ ptz, onClose }) {
  const [name, setName] = useState('');
  const nameRef = useRef(null);
  useEffect(() => {
    nameRef.current?.focus();
  }, []);
  const save = async () => {
    if (name.trim() && (await ptz.savePreset(name.trim()))) onClose();
  };
  return (
    <Modal
      title="Guardar posición PTZ"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button type="button" className="btn primary" disabled={!name.trim()} onClick={save}>Guardar</button>
        </>
      }
    >
      <label className="ptz-name">
        Nombre de la posición
        <input
          ref={nameRef}
          value={name}
          maxLength={64}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
          }}
          placeholder="Ej.: Entrada principal"
        />
      </label>
    </Modal>
  );
}

/** Modal de confirmación para borrar un preset ({ token, name }). */
export function DeletePresetModal({ ptz, preset, onClose, onDone }) {
  return (
    <Modal
      title="Borrar posición"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button
            type="button"
            className="btn primary"
            onClick={async () => {
              onClose();
              if (await ptz.removePreset(preset.token)) onDone?.();
            }}
          >
            Borrar
          </button>
        </>
      }
    >
      ¿Borrar la posición «{preset.name}» de la cámara?
    </Modal>
  );
}
