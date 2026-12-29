import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@app/api.js';
import { useConfigSync } from '@shared/components/useConfigSync.jsx';
import { takePendingPlayback, useTabActive } from '@shared/nav.jsx';

// Reproducción de grabaciones: elige cámara y día, muestra una línea de tiempo de 24 h con los tramos grabados y reproduce
// desde el punto elegido. El video llega como MP4 por un ticket corto (<video src>); cada salto pide una ventana nueva.
const WINDOW_SEC = 600; // cada pedido trae 10 min; al terminar sigue solo con la siguiente
const RATES = [1, 2, 4];
const CLIP_MINUTES = [1, 2, 5, 10, 15, 30];
const DAY_MS = 24 * 3600 * 1000;

const pad = (n) => String(n).padStart(2, '0');
const toDay = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const dayStartMs = (day) => new Date(`${day}T00:00:00`).getTime();
const fmtClock = (ms) => (ms == null ? '--:--:--' : new Date(ms).toLocaleTimeString('es-CL', { hour12: false }));
const safeName = (s) => String(s ?? 'camara').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 40);

export default function Playback() {
  const tabActive = useTabActive();
  const videoRef = useRef(null);
  const winRef = useRef(null); // { start (ms), compat } de la ventana cargada
  const compatRef = useRef(new Set()); // cámaras cuyo video original este equipo no puede mostrar (se piden convertidas)
  const retryRef = useRef(0);
  const [cameras, setCameras] = useState([]);
  const [cameraId, setCameraId] = useState(null);
  const [day, setDay] = useState(() => toDay(Date.now()));
  const [segments, setSegments] = useState([]);
  const [warnings, setWarnings] = useState([]);
  const [loading, setLoading] = useState(false);
  const [cursor, setCursor] = useState(null); // instante reproducido (ms epoch)
  const [src, setSrc] = useState('');
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [msg, setMsg] = useState(null);
  const [clipMin, setClipMin] = useState(5);
  const [busyClip, setBusyClip] = useState(false);
  const [jumpTo, setJumpTo] = useState(null);
  const [wantCam, setWantCam] = useState(null);

  const flash = (kind, text) => setMsg(text ? { kind, text } : null);

  // Cámaras
  // El aviso de esta carga (cams) se quita cuando vuelve a funcionar (p. ej. al reconectar).
  const loadCams = useCallback(
    () =>
      api
        .get('/api/video/cameras')
        .then((c) => {
          setCameras(c);
          setMsg((m) => (m?.cams ? null : m));
        })
        .catch((e) => setMsg({ kind: 'error', text: e.message, cams: true })),
    []
  );
  useEffect(() => {
    loadCams();
  }, [loadCams]);
  useConfigSync('video', loadCams, { entity: 'camera' });
  const camera = cameras.find((c) => c.id === cameraId) ?? null;
  const unavailable = camera?.nvrStatus === 'offline';

  // Pedido desde otra pantalla ("Ver grabación" / "Ver lo ocurrido")
  const takeRequest = useCallback(() => {
    const r = takePendingPlayback();
    if (!r) return;
    setWantCam(r.cameraId);
    if (r.at != null) {
      setDay(toDay(r.at));
      setJumpTo(r.at);
    }
  }, []);
  useEffect(() => {
    takeRequest();
    window.addEventListener('omni:playback', takeRequest);
    return () => window.removeEventListener('omni:playback', takeRequest);
  }, [takeRequest]);
  useEffect(() => {
    if (wantCam != null && cameras.some((c) => c.id === wantCam)) {
      setCameraId(wantCam);
      setWantCam(null);
    }
  }, [wantCam, cameras]);
  useEffect(() => {
    if (cameraId == null && cameras.length && wantCam == null) setCameraId(cameras[0].id);
  }, [cameras, cameraId, wantCam]);

  // Tramos grabados del día
  const dayStart = useMemo(() => dayStartMs(day), [day]);
  const loadSegments = useCallback(async () => {
    if (cameraId == null || Number.isNaN(dayStart)) return [];
    setLoading(true);
    try {
      const r = await api.get(`/api/video/cameras/${cameraId}/recordings?from=${encodeURIComponent(new Date(dayStart).toISOString())}&to=${encodeURIComponent(new Date(dayStart + DAY_MS).toISOString())}`);
      const list = (r.segments ?? []).map((s) => ({ start: new Date(s.start).getTime(), end: new Date(s.start).getTime() + s.duration * 1000 })).sort((a, b) => a.start - b.start);
      setSegments(list);
      setWarnings(r.warnings ?? []);
      flash(null);
      return list;
    } catch (e) {
      setSegments([]);
      setWarnings([]);
      flash('error', e.status === 503 ? e.message : `No se pudieron leer las grabaciones: ${e.message}`);
      return [];
    } finally {
      setLoading(false);
    }
  }, [cameraId, dayStart]);

  // Corta la descarga en curso: quitar el atributo src no basta y el servidor seguiría convirtiendo.
  const release = (v) => {
    if (!v || !winRef.current?.compat) return;
    v.removeAttribute('src');
    v.load();
  };
  useEffect(() => {
    const v = videoRef.current;
    return () => release(v);
  }, []);

  // Al cambiar de cámara o de día se detiene lo que se reproducía
  useEffect(() => {
    release(videoRef.current);
    setSrc('');
    setPlaying(false);
    setCursor(null);
    winRef.current = null;
    setSegments([]);
    if (cameraId != null && !unavailable) loadSegments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraId, day, unavailable]);

  // Pausa al ocultar la pestaña
  useEffect(() => {
    if (!tabActive) videoRef.current?.pause();
  }, [tabActive]);

  /** Empieza a reproducir desde t (ms). Si t cae en un hueco salta al siguiente tramo grabado. */
  const startAt = useCallback(
    async (t, list = segments, compat = compatRef.current.has(cameraId)) => {
      if (cameraId == null) return;
      let at = t;
      const inside = list.find((s) => s.start <= at && at < s.end);
      if (!inside) {
        const next = list.find((s) => s.start > at);
        if (!next) {
          setPlaying(false);
          videoRef.current?.pause();
          flash('warn', 'No hay grabación desde ese momento en este día.');
          return;
        }
        at = next.start;
      }
      flash(null);
      try {
        const r = await api.get(`/api/video/cameras/${cameraId}/playback?start=${encodeURIComponent(new Date(at).toISOString())}&duration=${WINDOW_SEC}${compat ? '&compat=1' : ''}`);
        winRef.current = { start: at, compat };
        setCursor(at);
        setSrc(api.baseUrl() + r.url);
      } catch (e) {
        flash('error', e.status === 503 || e.status === 403 || e.status === 404 ? e.message : `No se pudo reproducir: ${e.message}`);
      }
    },
    [cameraId, segments]
  );

  // Salto pedido desde otra pantalla: cuando ya están los tramos del día
  useEffect(() => {
    if (jumpTo == null || cameraId == null || loading || unavailable) return;
    if (segments.length === 0) return;
    const t = jumpTo;
    setJumpTo(null);
    startAt(t);
  }, [jumpTo, segments, loading, cameraId, unavailable, startAt]);

  // Al cambiar el origen, arranca
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !src) return;
    v.playbackRate = rate;
    v.play().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = rate;
  }, [rate]);

  const onTime = () => {
    const v = videoRef.current;
    if (v && winRef.current) setCursor(winRef.current.start + v.currentTime * 1000);
  };
  const onEnded = () => {
    const v = videoRef.current;
    const w = winRef.current;
    if (!v || !w) return;
    // El MP4 fragmentado (convertido) puede no informar la duración: se avanza con lo reproducido.
    const played = Number.isFinite(v.duration) ? v.duration : v.currentTime > 0 ? v.currentTime : WINDOW_SEC;
    startAt(w.start + played * 1000 + 500);
  };
  // Formato que este equipo no muestra (H.265): se repite el tramo convertido por el servidor.
  const retryConverted = () => startAt(winRef.current.start, segments, true);
  const onLoaded = () => {
    const v = videoRef.current;
    const w = winRef.current;
    if (!v || !w) return;
    w.loaded = true;
    if (!w.compat) {
      if (v.videoWidth === 0) retryConverted();
    } else if (v.videoWidth > 0) compatRef.current.add(cameraId); // se recuerda solo si la conversión funcionó
  };
  // El ticket del video vence a los 5 min: si el navegador pide un tramo después y falla, se renueva desde donde iba (una vez por ventana)
  const onError = () => {
    // Error de decodificación, o el origen no se pudo abrir desde el principio: probar convertido.
    const code = videoRef.current?.error?.code;
    const w = winRef.current;
    if (src && w && !w.compat && (code === 3 || (code === 4 && !w.loaded))) return retryConverted();
    if (!src || retryRef.current >= 2) {
      flash('error', 'Se interrumpió la reproducción.');
      setPlaying(false);
      return;
    }
    retryRef.current += 1;
    startAt(cursor ?? winRef.current?.start ?? dayStart, segments, w?.compat || compatRef.current.has(cameraId));
  };
  useEffect(() => {
    retryRef.current = 0;
  }, [cameraId, day]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!src) return startAt(cursor ?? segments[0]?.start ?? dayStart);
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  };
  const jump = (sec) => cursor != null && startAt(cursor + sec * 1000);

  const onTimelineClick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    startAt(dayStart + frac * DAY_MS);
  };

  async function downloadClip() {
    if (cameraId == null || cursor == null) return;
    setBusyClip(true);
    try {
      const { blob, filename } = await api.file(`/api/video/cameras/${cameraId}/clip?start=${encodeURIComponent(new Date(cursor).toISOString())}&duration=${clipMin * 60}`);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename && filename !== 'informe' ? filename : `${safeName(camera?.name)}_${new Date(cursor).toISOString().replace(/[:.]/g, '-')}.mp4`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      flash('ok', 'Clip descargado.');
    } catch (e) {
      flash('error', `No se pudo descargar el clip: ${e.message}`);
    } finally {
      setBusyClip(false);
    }
  }

  const pct = (ms) => `${Math.min(100, Math.max(0, ((ms - dayStart) / DAY_MS) * 100))}%`;
  const hasRec = segments.length > 0;

  return (
    <div className="task-pane playback">
      <div className="actionbar">
        <label>
          Cámara{' '}
          <select value={cameraId ?? ''} onChange={(e) => setCameraId(e.target.value === '' ? null : Number(e.target.value))}>
            {cameras.length === 0 && <option value="">Sin cámaras</option>}
            {cameras.map((c) => (
              <option key={c.id} value={c.id}>{c.name}{c.nvrName ? ` · NVR ${c.nvrName}` : ''}{c.nvrStatus === 'offline' ? ' (sin conexión)' : ''}</option>
            ))}
          </select>
        </label>
        <label>
          Día <input type="date" value={day} max={toDay(Date.now())} onChange={(e) => e.target.value && setDay(e.target.value)} />
        </label>
        <button type="button" className="btn small" onClick={() => setDay(toDay(dayStart - DAY_MS))}>◀ Día anterior</button>
        <button type="button" className="btn small" disabled={dayStart + DAY_MS > Date.now()} onClick={() => setDay(toDay(dayStart + DAY_MS))}>Día siguiente ▶</button>
        <button type="button" className="btn small" disabled={cameraId == null || unavailable || loading} onClick={() => loadSegments()}>{loading ? 'Buscando…' : 'Actualizar'}</button>
        {msg && <span className={`msg-inline ${msg.kind}`}>{msg.text}</span>}
      </div>

      <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0, flex: 1 }}>
        <div style={{ background: '#000', borderRadius: 6, position: 'relative', flex: 1, minHeight: 240, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <video
            ref={videoRef}
            src={src || undefined}
            style={{ width: '100%', height: '100%', maxHeight: '60vh', objectFit: 'contain', display: src ? 'block' : 'none' }}
            onLoadedMetadata={onLoaded}
            onTimeUpdate={onTime}
            onEnded={onEnded}
            onError={onError}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            muted
            playsInline
          />
          {!src && (
            <div className="muted" style={{ color: '#ccc', textAlign: 'center', padding: 16 }}>
              {unavailable
                ? `No disponible (NVR «${camera?.nvrName}» sin conexión).`
                : cameraId == null
                  ? 'Elija una cámara.'
                  : loading
                    ? 'Buscando grabaciones…'
                    : hasRec
                      ? 'Haga clic en la línea de tiempo o en «Reproducir».'
                      : 'No hay grabaciones de esta cámara en el día elegido.'}
            </div>
          )}
        </div>

        <div>
          <div
            role="slider"
            aria-label="Línea de tiempo del día"
            aria-valuemin={0}
            aria-valuemax={1440}
            aria-valuenow={cursor != null ? Math.round((cursor - dayStart) / 60000) : 0}
            tabIndex={0}
            onClick={onTimelineClick}
            style={{ position: 'relative', height: 38, background: 'rgba(128,128,128,.22)', borderRadius: 4, cursor: 'pointer', overflow: 'hidden' }}
          >
            {segments.map((s) => (
              <div
                key={s.start}
                title={`${fmtClock(s.start)} – ${fmtClock(s.end)}`}
                style={{ position: 'absolute', top: 0, bottom: 0, left: pct(s.start), width: `max(2px, calc(${pct(s.end)} - ${pct(s.start)}))`, background: 'var(--accent, #2e8b57)', opacity: 0.85 }}
              />
            ))}
            {cursor != null && cursor >= dayStart && cursor <= dayStart + DAY_MS && (
              <div style={{ position: 'absolute', top: 0, bottom: 0, left: pct(cursor), width: 2, background: '#e74c3c' }} />
            )}
          </div>
          <div style={{ position: 'relative', height: 16, fontSize: 11 }} className="muted" aria-hidden="true">
            {Array.from({ length: 13 }, (_, i) => (
              <span key={i} style={{ position: 'absolute', left: `${(i / 12) * 100}%`, transform: i === 0 ? 'none' : i === 12 ? 'translateX(-100%)' : 'translateX(-50%)' }}>{pad(i * 2)}:00</span>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" className="btn primary" disabled={unavailable || !hasRec} onClick={togglePlay}>{playing ? 'Pausar' : 'Reproducir'}</button>
          <button type="button" className="btn" disabled={cursor == null} onClick={() => jump(-10)}>⏪ 10 s</button>
          <button type="button" className="btn" disabled={cursor == null} onClick={() => jump(10)}>10 s ⏩</button>
          <span className="muted small">Velocidad:</span>
          {RATES.map((r) => (
            <button key={r} type="button" className={`btn small ${rate === r ? 'primary' : ''}`} onClick={() => setRate(r)}>{r}x</button>
          ))}
          <span className="mono" style={{ marginLeft: 8 }}>{cursor != null ? new Date(cursor).toLocaleString('es-CL', { hour12: false }) : '—'}</span>
          <span style={{ flex: 1 }} />
          <label className="small">
            Clip de{' '}
            <select value={clipMin} onChange={(e) => setClipMin(Number(e.target.value))}>
              {CLIP_MINUTES.map((m) => <option key={m} value={m}>{m} min</option>)}
            </select>{' '}
            desde el punto actual
          </label>
          <button type="button" className="btn" disabled={cursor == null || busyClip} onClick={downloadClip}>{busyClip ? 'Preparando…' : 'Descargar clip'}</button>
        </div>
        {warnings.map((w, i) => (
          <div key={i} className="msg warn">{w.message ?? 'Un NVR no respondió: faltan sus grabaciones en la línea de tiempo.'}</div>
        ))}
        <div className="muted small">Verde: tramos grabados. Para saltar, haga clic en la línea de tiempo. Las grabaciones de cámaras que cambiaron de grabador se unen en una sola línea.</div>
      </div>
    </div>
  );
}
