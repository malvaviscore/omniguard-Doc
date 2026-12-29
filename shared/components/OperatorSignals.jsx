import { useMemo, useRef, useState } from 'react';
import { api } from '@app/api.js';
import { useLive } from '@shared/components/hooks.jsx';
import VideoCell from '@shared/components/VideoCell.jsx';
import { playAlarmSound } from '@shared/alarmSounds.js';

// Sonidos que pueden pedir las automatizaciones -> claves de shared/alarmSounds.js.
const SOUND_MAP = { alarm: 'alert', siren: 'siren', beep: 'beep', chime: 'chime' };
const MAX_POPUPS = 3;

/** Panel flotante con una cámara en vivo (celda de video existente) y un título. */
function CameraPopup({ item, onClose, onOpenAlarm }) {
  const cam = useMemo(() => ({ id: item.cameraId, name: item.name }), [item.cameraId, item.name]);
  const ref = useRef(null);
  return (
    <div className="cam-popup" role="dialog" aria-label={item.title}>
      <div className="cam-popup-head">
        <strong className="cam-popup-title" title={item.title}>{item.title}</strong>
        {item.alarmEventId != null && <button type="button" className="btn small" onClick={() => onOpenAlarm(item.alarmEventId)}>Ver alarma</button>}
        <button type="button" className="btn small flat" onClick={onClose} aria-label="Cerrar cámara" title="Cerrar">✕</button>
      </div>
      <div className="cam-popup-body">
        <VideoCell
          ref={ref}
          camera={cam}
          index={0}
          selected={false}
          mode="auto"
          onMode={() => {}}
          onSelect={() => {}}
          onClear={() => {}}
          onDropCamera={() => {}}
          onToggleFullscreen={() => {
            if (document.fullscreenElement) document.exitFullscreen();
            else ref.current?.requestFullscreen?.().catch(() => {});
          }}
        />
      </div>
    </div>
  );
}

/**
 * Órdenes que el servidor dirige a este operador (automatizaciones y procedimientos):
 *  - 'operator:show_camera' { cameraId, alarmEventId, title } -> abre la cámara en un panel flotante.
 *  - 'operator:play_sound' { sound } -> reproduce un aviso sonoro.
 */
export default function OperatorSignals({ openRef }) {
  const [items, setItems] = useState([]);
  const seq = useRef(0);

  useLive(['operator:play_sound'], (m) => {
    if (!m?.sound) return;
    playAlarmSound(SOUND_MAP[m.sound] ?? 'alert', 'once');
  });
  useLive(['operator:show_camera'], (m) => {
    if (!m || m.cameraId == null) return;
    const id = ++seq.current;
    const base = { id, cameraId: Number(m.cameraId), alarmEventId: m.alarmEventId ?? null, name: `Cámara ${m.cameraId}`, title: m.title || `Cámara ${m.cameraId}` };
    setItems((l) => [...l.filter((x) => x.cameraId !== base.cameraId).slice(-(MAX_POPUPS - 1)), base]);
    api
      .get(`/api/video/cameras/${m.cameraId}`, { silent: true })
      .then((c) => c?.name && setItems((l) => l.map((x) => (x.id === id ? { ...x, name: c.name, title: m.title || c.name } : x))))
      .catch(() => {});
  });

  if (!items.length) return null;
  return (
    <div className="cam-popup-stack" role="region" aria-label="Cámaras indicadas">
      {items.map((it) => (
        <CameraPopup key={it.id} item={it} onClose={() => setItems((l) => l.filter((x) => x.id !== it.id))} onOpenAlarm={(eid) => openRef.current(`alarm:${eid}`)} />
      ))}
    </div>
  );
}
