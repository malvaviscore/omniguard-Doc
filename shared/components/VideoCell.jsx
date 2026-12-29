import { forwardRef, useCallback, useEffect, useRef, useState } from 'react';
import { CamIcon, IconCameraOff } from '@shared/icons.jsx';
import { api } from '@app/api.js';
import { useTabActive, useNav, requestPlayback } from '@shared/nav.jsx';
import { startWhep, codecSupported, unsupportedMessage } from '@shared/components/whep.js';
import { useAuth } from '@app/auth.jsx';
import { usePtz, vectorFromKeys, PTZ_KEYS } from '@shared/components/Ptz.jsx';
import { ptzPresetsVisible } from '@shared/components/cameraBrand.mjs';
import { vectorFromDrag, dragRadius, vectorSig, DEADZONE_PX } from '@shared/components/ptzGesture.mjs';
import PtzContextMenu from '@shared/components/PtzContextMenu.jsx';

const BACKOFF = [1000, 2000, 4000, 8000, 15000];
const LIVE_RESET_MS = 10000; // si estuvo en vivo >10 s, el backoff vuelve a empezar
const FREEZE_CHECK_MS = 2000; // cada cuánto se revisa que lleguen cuadros nuevos
const FREEZE_LIMIT_MS = 6000; // sin cuadros nuevos durante este tiempo = video congelado
const SWAP_RETRY_MS = 15000; // si falló un cambio de calidad, no se vuelve a intentar antes de esto
const UP_SCALE = 1.0; // pasa a HD cuando el video en la celda supera el umbral (ver más abajo)
const DOWN_SCALE = 0.85; // vuelve a SD recién por debajo del 85 % del umbral (histéresis)
const DEBOUNCE_MS = 800;
const UNSUPPORTED_RETRY_MS = 60000; // códec que este equipo no muestra: cada cuánto se vuelve a probar

const SLOW_MS = 8000; // pasado este tiempo conectando, el mensaje aclara que la demora es de la cámara
const SNAP_AFTER_MS = 1000; // captura del último fotograma poco después de empezar a reproducir
const SNAP_MAX_W = 640;
const SNAP_CACHE_MAX = 64;
const MSG_CAMERA = 'Conectando con la cámara…';
const MSG_IMAGE = 'Esperando imagen…';

// Última imagen de cada cámara (JPEG pequeño, solo en memoria: nunca se guarda en disco ni en localStorage).
// Se muestra atenuada mientras la cámara vuelve a conectar. Map con orden de uso = LRU.
const lastFrames = new Map();
let snapCanvas = null;
function rememberFrame(cameraId, video) {
  try {
    if (cameraId == null || !video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
    const w = Math.min(SNAP_MAX_W, video.videoWidth);
    const h = Math.max(1, Math.round((video.videoHeight * w) / video.videoWidth));
    snapCanvas ??= document.createElement('canvas');
    snapCanvas.width = w;
    snapCanvas.height = h;
    snapCanvas.getContext('2d').drawImage(video, 0, 0, w, h);
    const url = snapCanvas.toDataURL('image/jpeg', 0.7);
    lastFrames.delete(cameraId);
    lastFrames.set(cameraId, url);
    while (lastFrames.size > SNAP_CACHE_MAX) lastFrames.delete(lastFrames.keys().next().value);
  } catch {
    /* sin captura (lienzo contaminado o video sin cuadros): no es crítico */
  }
}

const STATUS_TEXT = {
  idle: '',
  connecting: 'Conectando…',
  live: 'En vivo',
  error: 'Error',
  unsupported: 'Códec no soportado',
};

const MODES = ['auto', 'main', 'sub'];
const MODE_TEXT = { auto: 'Auto', main: 'HD', sub: 'SD' };

const initialState = (cameraId) => ({
  status: cameraId == null ? 'idle' : 'connecting',
  message: '',
  quality: null, // calidad en reproducción: 'main' | 'sub'
  width: null,
  height: null,
  hasSub: false,
  main: null,
  sub: null,
  converted: false, // video convertido a H.264 por el servidor
  alternative: null, // nombre del otro stream de la cámara que se usa porque el elegido no se puede mostrar
  limited: false, // convertido en SD porque el servidor llegó a su límite de conversiones HD
  notice: false, // el mensaje de error se muestra también en la celda (avisos de la conversión)
});

const isH264 = (codec) => String(codec ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '') === 'H264';
const otherQuality = (q) => (q === 'main' ? 'sub' : 'main');
const NO_IMAGE_TRIES = 2; // sin imagen con un códec distinto de H.264: se pasa a la versión convertida
const NO_DECODE_MS = 5000; // si llega video pero no se decodifica ningún cuadro en este tiempo, se convierte sin esperar más
const NO_DECODE_PACKETS = 30;
const LEARNED_MS = 60 * 60_000; // cuánto se recuerda que una cámara no se ve en su formato original (al reabrirla no se vuelve a probar)
const learned = new Map(); // `cámara:calidad` -> hasta cuándo

/**
 * Reproduce una cámara por WebRTC (WHEP). Pide un ticket nuevo en cada (re)conexión y reintenta con backoff.
 * Soporta dos calidades (main/sub): el cambio abre la sesión nueva en un <video> oculto y, cuando empieza a
 * reproducir, lo intercambia por el anterior (sin parpadeo) y cierra la vieja.
 * Si el equipo no puede mostrar el video original: la otra calidad original y, si tampoco, lo que resuelva el
 * servidor (?compat=1): otro stream de la cámara en H.264 o, si no tiene, la versión convertida. Con HD pedida a propósito (`forcedMain`) se convierte la HD.
 * Los <video> se crean a mano dentro de boxRef (React no los toca).
 * Devuelve { status, message, quality, width, height, hasSub, main, sub, converted, alternative, limited, notice }.
 */
function useCameraStream(cameraId, boxRef, wanted, mutedRef, initialQuality, forcedMain) {
  const [state, setState] = useState(() => initialState(cameraId));
  const wantedRef = useRef(wanted);
  wantedRef.current = wanted;
  const initialRef = useRef(initialQuality);
  initialRef.current = initialQuality;
  const forcedMainRef = useRef(forcedMain);
  forcedMainRef.current = forcedMain;
  const reconcileRef = useRef(null);

  useEffect(() => {
    const box = boxRef.current;
    setState(initialState(cameraId));
    if (cameraId == null || !box) return undefined;
    let cancelled = false;
    let active = null; // stream en pantalla
    let pending = null; // stream que se está abriendo (conexión inicial o cambio de calidad)
    let retryTimer = null;
    let retryWaiting = false;
    let attempt = 0;
    let liveAt = 0;
    let swapBlockedUntil = 0;
    const unplayable = new Set(); // calidades cuyo video original este equipo no puede mostrar
    const blocked = new Map(); // calidad que no se pudo convertir -> hasta cuándo no se insiste
    const noImage = { main: 0, sub: 0 };
    for (const q of ['main', 'sub']) if ((learned.get(`${cameraId}:${q}`) ?? 0) > Date.now()) unplayable.add(q);
    let skipAlt = false; // el stream alternativo de la cámara tampoco se vio: pedir directamente el convertido
    let hasSub = null; // según la última respuesta del servidor
    let lastCodec = null; // códec del video original

    const isBlocked = (q) => (blocked.get(q) ?? 0) > Date.now();
    const markUnplayable = (q) => {
      unplayable.add(q);
      if (hasSub === false) unplayable.add(otherQuality(q)); // una sola calidad: es el mismo video
    };
    // Qué pedir para la calidad deseada: original, la otra calidad original o la convertida.
    function resolve(want) {
      if (!unplayable.has(want)) return { quality: want, compat: false };
      const alt = otherQuality(want);
      if (forcedMainRef.current && want === 'main' && !isBlocked(want)) return { quality: want, compat: true };
      if (hasSub !== false && !unplayable.has(alt)) return { quality: alt, compat: false };
      return { quality: want, compat: true };
    }
    const same = (st, t) => !!st && st.requested === t.quality && st.compat === t.compat;

    const newVideo = () => {
      const v = document.createElement('video');
      v.autoplay = true;
      v.playsInline = true;
      v.muted = mutedRef.current;
      v.className = 'vhidden';
      box.appendChild(v);
      return v;
    };
    const kill = (st) => {
      if (!st || st.killed) return;
      st.killed = true;
      // El que se está viendo deja su último fotograma en memoria (los reemplazos por cambio de calidad no: ya hay uno reciente).
      if (st === active && st.playedOnce) rememberFrame(cameraId, st.video);
      clearTimeout(st.watchdog);
      clearTimeout(st.decodeTimer);
      clearTimeout(st.snapTimer);
      clearInterval(st.freeze);
      try {
        st.session?.stop();
      } catch {
        /* ya cerrada */
      }
      st.video.srcObject = null;
      st.video.remove();
    };

    const retry = (message, notice = false) => {
      kill(active);
      kill(pending);
      active = null;
      pending = null;
      if (cancelled) return;
      if (liveAt && Date.now() - liveAt > LIVE_RESET_MS) attempt = 0;
      liveAt = 0;
      const wait = BACKOFF[Math.min(attempt, BACKOFF.length - 1)];
      attempt += 1;
      setState((s) => ({ ...s, status: 'error', notice, message: `${message} · reintentando en ${Math.round(wait / 1000)} s` }));
      clearTimeout(retryTimer);
      retryWaiting = true;
      retryTimer = setTimeout(() => {
        retryWaiting = false;
        begin(wantedRef.current);
      }, wait);
    };

    // Falla de un stream: si es el que se ve, reconecta; si era un cambio de calidad, se descarta y sigue el actual.
    const fail = (st, message) => {
      if (cancelled || st.killed) return;
      if (st.info?.alternative && !st.gotImage) skipAlt = true;
      // El equipo dice que puede con el códec pero no llega imagen: tras varios intentos se pide convertido.
      if (!st.compat && !st.gotImage && st.session && st.info?.codec && !isH264(st.info.codec)) {
        noImage[st.requested] += 1;
        if (noImage[st.requested] >= NO_IMAGE_TRIES) markUnplayable(st.requested);
      }
      if (st === active || !active) return retry(message);
      kill(st);
      if (pending === st) pending = null;
      swapBlockedUntil = Date.now() + SWAP_RETRY_MS;
    };

    // El equipo acepta el códec, recibe el video y no decodifica nada: no hace falta esperar a que se agoten los intentos.
    const checkDecoding = async (st) => {
      if (st.killed || st.compat || st.gotImage || document.hidden || !st.info?.codec || isH264(st.info.codec)) return;
      let packets = 0;
      let frames = 0;
      try {
        (await st.session.pc.getStats()).forEach((r) => {
          if (r.type !== 'inbound-rtp' || (r.kind ?? r.mediaType) !== 'video') return;
          packets += r.packetsReceived ?? 0;
          frames += r.framesDecoded ?? 0;
        });
      } catch {
        return;
      }
      if (cancelled || st.killed || st.gotImage || frames > 0 || packets < NO_DECODE_PACKETS) return;
      markUnplayable(st.requested);
      kill(st);
      if (pending === st) pending = null;
      if (!same(active, resolve(wantedRef.current))) begin(wantedRef.current);
    };

    // Detector de congelamiento: framesDecoded del inbound-rtp de video (o cuadros reproducidos) debe avanzar.
    const watchFreeze = (st) => {
      let last = -1;
      let lastChange = Date.now();
      st.freeze = setInterval(async () => {
        if (st.killed) return;
        if (document.hidden) {
          lastChange = Date.now(); // ventana minimizada: el navegador puede frenar el render
          return;
        }
        let frames = null;
        try {
          const stats = await st.session.pc.getStats();
          stats.forEach((r) => {
            if (r.type === 'inbound-rtp' && (r.kind === 'video' || r.mediaType === 'video') && typeof r.framesDecoded === 'number') frames = r.framesDecoded;
          });
        } catch {
          /* se usa el respaldo */
        }
        if (frames == null) {
          const q = st.video.getVideoPlaybackQuality?.();
          frames = q ? q.totalVideoFrames : st.video.currentTime;
        }
        if (st.killed) return;
        if (frames > 0) st.gotImage = true;
        if (frames !== last) {
          last = frames;
          lastChange = Date.now();
        } else if (Date.now() - lastChange >= FREEZE_LIMIT_MS) {
          fail(st, 'Video congelado');
        }
      }, FREEZE_CHECK_MS);
    };

    const onPlaying = (st) => {
      if (cancelled || st.killed) return;
      clearTimeout(st.watchdog);
      st.playedOnce = true;
      if (st.video.videoWidth > 0) {
        st.gotImage = true;
        noImage[st.requested] = 0;
      }
      clearTimeout(st.snapTimer);
      st.snapTimer = setTimeout(() => !st.killed && rememberFrame(cameraId, st.video), SNAP_AFTER_MS);
      if (pending === st) {
        // Intercambio: el nuevo pasa a la vista y el anterior se cierra
        pending = null;
        const old = active;
        active = st;
        st.video.classList.remove('vhidden');
        kill(old);
      }
      if (active !== st) return;
      if (!st.freeze) watchFreeze(st);
      for (const q of unplayable) learned.set(`${cameraId}:${q}`, Date.now() + LEARNED_MS);
      liveAt = Date.now();
      const i = st.info;
      setState({
        status: 'live',
        message: '',
        quality: i.quality,
        width: i.width ?? null,
        height: i.height ?? null,
        hasSub: !!i.hasSub,
        main: i.main ?? null,
        sub: i.sub ?? null,
        converted: !!i.converted,
        alternative: i.alternative ?? null,
        limited: !!i.limited,
        notice: false,
      });
      reconcile(); // por si mientras tanto cambió la calidad deseada
    };

    async function run(st) {
      try {
        // Con compat el servidor espera a que la conversión arranque (hasta unos 16 s; api.get no tiene plazo propio).
        const live = await api.get(`/api/video/cameras/${cameraId}/live?quality=${st.requested}${st.compat ? `&compat=1${skipAlt ? '' : '&alt=1'}` : ''}`);
        if (cancelled || st.killed) return;
        st.info = live;
        hasSub = !!live.hasSub;
        if (!st.compat && live.codec) lastCodec = live.codec;
        // Un servidor anterior ignora compat y devuelve el original.
        if ((st.compat && !live.converted && !live.alternative) || (live.codec && !codecSupported(live.codec))) {
          const e = new Error(`Códec ${live.codec}`);
          e.unsupported = true;
          throw e;
        }
        const s = await startWhep({
          // Intermediario del servidor (misma autenticación que la API). Servidor antiguo sin proxyPath: WHEP directo con ticket.
          proxyPath: live.proxyPath,
          rawFetch: api.rawFetch,
          whepUrl: live.whepUrl,
          ticket: live.ticket,
          video: st.video,
          onState: (cs) => {
            if (st.killed) return;
            if (cs === 'failed' || cs === 'closed') fail(st, 'Conexión de video perdida');
            // 'disconnected' puede recuperarse solo: se espera unos segundos
            if (cs === 'disconnected') {
              setTimeout(() => {
                if (!st.killed && st.session && st.session.pc.connectionState !== 'connected') fail(st, 'Conexión de video perdida');
              }, 4000);
            }
          },
        });
        if (cancelled || st.killed) {
          s.stop();
          return;
        }
        st.session = s;
        // La respuesta WHEP ya se aplicó: falta que llegue la primera imagen
        if (!active) setState((x) => (x.status === 'connecting' ? { ...x, message: MSG_IMAGE } : x));
        // Si no llegan cuadros en 12 s se considera fallido
        st.watchdog = setTimeout(() => !st.killed && fail(st, 'Sin imagen'), 12000);
        st.decodeTimer = setTimeout(() => checkDecoding(st), NO_DECODE_MS);
      } catch (e) {
        if (cancelled || st.killed) return;
        if (st.compat && st.info?.alternative && !skipAlt && e.unsupported) {
          skipAlt = true;
          return begin(wantedRef.current);
        }
        if (st.compat && (e.unsupported || String(e.code).startsWith('TRANSCODE_'))) return conversionFailed(st, e);
        if (e.unsupported) {
          // La otra calidad puede venir en un códec que sí se puede mostrar; si no, se pide convertido.
          markUnplayable(st.requested);
          kill(st);
          if (pending === st) pending = null;
          if (same(active, resolve(wantedRef.current))) return;
          return begin(wantedRef.current);
        }
        const terminal = e.status === 403 || e.status === 409;
        if (terminal && active) {
          // un cambio de calidad que no se puede hacer: se sigue con la actual
          kill(st);
          if (pending === st) pending = null;
          swapBlockedUntil = Date.now() + SWAP_RETRY_MS;
          return;
        }
        if (e.status === 403) return setState((s) => ({ ...s, status: 'error', message: 'Sin permiso de video' }));
        if (e.status === 409) return setState((s) => ({ ...s, status: 'error', message: 'La cámara no tiene perfil de video' }));
        fail(st, e.code === 'NETWORK' || e.message === 'Failed to fetch' ? 'Sin conexión con el servidor de video' : e.message);
      }
    }

    // No se pudo convertir: se sigue con lo que hay, se usa la otra calidad original o se explica el motivo.
    function conversionFailed(st, e) {
      const reason = e.unsupported ? '' : e.message;
      const q = st.requested;
      kill(st);
      if (pending === st) pending = null;
      if (active) {
        blocked.set(q, Date.now() + UNSUPPORTED_RETRY_MS);
        swapBlockedUntil = Date.now() + SWAP_RETRY_MS;
        return;
      }
      if (hasSub !== false && !unplayable.has(otherQuality(q))) {
        blocked.set(q, Date.now() + UNSUPPORTED_RETRY_MS);
        return begin(wantedRef.current);
      }
      // Sin cupo o fallo pasajero: se reintenta con el backoff normal.
      if (e.code === 'TRANSCODE_BUSY' || e.code === 'TRANSCODE_FAILED') return retry(reason, true);
      // Si se cambia el códec en la cámara o el ajuste, la celda se recupera sola.
      clearTimeout(retryTimer);
      retryWaiting = true;
      retryTimer = setTimeout(() => {
        retryWaiting = false;
        unplayable.clear();
        blocked.clear();
        skipAlt = false;
        for (const x of ['main', 'sub']) learned.delete(`${cameraId}:${x}`);
        noImage.main = 0;
        noImage.sub = 0;
        begin(wantedRef.current);
      }, UNSUPPORTED_RETRY_MS);
      setState((s) => ({ ...s, status: 'unsupported', message: [unsupportedMessage(lastCodec), reason].filter(Boolean).join(' ') }));
    }

    function begin(want) {
      if (cancelled) return;
      kill(pending);
      const t = resolve(want);
      const st = { requested: t.quality, compat: t.compat, video: newVideo(), info: null, session: null, killed: false, watchdog: null, freeze: null, gotImage: false };
      st.video.addEventListener('playing', () => onPlaying(st));
      pending = st;
      if (!active) setState((s) => ({ ...s, status: 'connecting', message: MSG_CAMERA }));
      run(st);
    }

    // Lleva la sesión a la calidad deseada (wantedRef) sin parpadeo.
    function reconcile() {
      if (cancelled || retryWaiting) return;
      const want = wantedRef.current;
      const t = resolve(want);
      if (t.compat && isBlocked(t.quality)) return; // se sigue con la calidad que sí funciona
      if (same(pending, t)) return;
      if (!pending && !active) return;
      if (!pending && same(active, t)) return;
      if (pending && !active) return begin(want); // conexión inicial con calidad equivocada: reiniciarla
      if (pending) {
        kill(pending);
        pending = null;
      }
      if (active && !same(active, t) && (active.info?.hasSub !== false || active.compat !== t.compat) && Date.now() >= swapBlockedUntil) begin(want);
    }
    reconcileRef.current = reconcile;

    // Primera conexión siempre en SD (salvo HD fijo): el cambio a HD, si corresponde, se hace después sin parpadeo.
    begin(initialRef.current);
    return () => {
      cancelled = true;
      reconcileRef.current = null;
      clearTimeout(retryTimer);
      kill(active);
      kill(pending);
    };
  }, [cameraId, boxRef, mutedRef]);

  useEffect(() => {
    reconcileRef.current?.();
  }, [wanted, forcedMain]);

  return state;
}

const VideoCell = forwardRef(function VideoCell(
  { camera, selected, index, mode = 'auto', onMode, onSelect, onClear, onDropCamera, onToggleFullscreen, visibleCount },
  cellRef
) {
  const tabActive = useTabActive(); // pestaña oculta: se detienen las sesiones de video (como si la celda se desmontara)
  const boxRef = useRef(null);
  const [muted, setMuted] = useState(true);
  const mutedRef = useRef(true);
  mutedRef.current = muted;
  const [over, setOver] = useState(false);
  const [size, setSize] = useState(null); // tamaño de la celda en px CSS
  const [wanted, setWanted] = useState(mode === 'main' ? 'main' : 'sub');
  const settled = useRef(false);
  const cameraId = camera?.id ?? null;

  // PTZ: la cámara lo anuncia (ptzSupported); si el objeto no lo trae (mapas, alarmas) se consulta una vez.
  const { canOperate, can, hasPrivilege } = useAuth();
  const nav = useNav();
  const canPlayback = !!hasPrivilege?.('video:playback') && can('video', 'read');
  const [ptzFetched, setPtzFetched] = useState(null); // { id, supported, ptzPresets }
  const ptzKnown = camera?.ptzSupported !== undefined && (!camera.ptzSupported || camera.ptzPresets !== undefined);
  useEffect(() => {
    if (cameraId == null || ptzKnown || !can('video', 'read')) return undefined;
    let off = false;
    api.get(`/api/video/cameras/${cameraId}`).then((c) => !off && setPtzFetched({ id: cameraId, supported: !!c.ptzSupported, ptzPresets: c.ptzPresets ?? null })).catch(() => {});
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraId, ptzKnown]);
  const ptzSupported = camera?.ptzSupported ?? (ptzFetched?.id === cameraId ? ptzFetched.supported : false);
  const ptzOn = ptzSupported && canOperate('video');
  const presetsOn = ptzPresetsVisible(camera?.ptzPresets !== undefined ? camera : ptzFetched?.id === cameraId ? ptzFetched : null);
  const ptz = usePtz(api, ptzOn ? cameraId : null, presetsOn);
  const keysDown = useRef(new Set());
  const keyVec = useRef('');
  const onPtzKey = (e, down) => {
    if (!ptzOn || !PTZ_KEYS.has(e.key) || e.target.closest?.('input, select, textarea')) return;
    e.preventDefault();
    e.stopPropagation();
    if (down) keysDown.current.add(e.key);
    else keysDown.current.delete(e.key);
    const v = vectorFromKeys(keysDown.current);
    const sig = v ? `${v.x}|${v.y}|${v.zoom}` : '';
    if (sig === keyVec.current) return; // repetición del teclado: sin cambio
    keyVec.current = sig;
    if (v) ptz.move(v);
    else ptz.stop();
  };

  // Gestos: arrastrar = joystick virtual, rueda = zoom, clic derecho = menú de posiciones
  const elRef = useRef(null);
  const setEl = useCallback(
    (node) => {
      elRef.current = node;
      if (typeof cellRef === 'function') cellRef(node);
      else if (cellRef) cellRef.current = node;
    },
    [cellRef]
  );
  const dragRef = useRef(null); // { id, ox, oy, active, sig }
  const suppressClick = useRef(false);
  const suppressTimer = useRef(null);
  const [drag, setDrag] = useState(null); // { ox, oy, cx, cy } relativo a la celda (solo mientras se arrastra)
  const [menu, setMenu] = useState(null); // { x, y }
  const [ptzMsg, setPtzMsg] = useState('');
  const wheelStop = useRef(null);
  const ptzUpdate = ptz.update;
  const ptzStop = ptz.stop;

  const endDrag = useCallback(() => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    if (d.active) {
      ptzStop();
      setDrag(null);
      suppressClick.current = true;
      clearTimeout(suppressTimer.current);
      suppressTimer.current = setTimeout(() => {
        suppressClick.current = false;
      }, 300);
    }
  }, [ptzStop]);

  const onGestureDown = (e) => {
    if (!ptzOn || e.button !== 0 || e.target.closest('button, input, select, textarea, .ptz-ctx')) return;
    suppressClick.current = false;
    dragRef.current = { id: e.pointerId, ox: e.clientX, oy: e.clientY, active: false, sig: '' };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* sin captura: igual funciona dentro de la celda */
    }
  };
  const onGestureMove = (e) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.ox;
    const dy = e.clientY - d.oy;
    if (!d.active && Math.hypot(dx, dy) < DEADZONE_PX) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!d.active) {
      d.active = true;
      setMenu(null);
    }
    setDrag({ ox: d.ox - rect.left, oy: d.oy - rect.top, cx: e.clientX - rect.left, cy: e.clientY - rect.top });
    const v = vectorFromDrag(dx, dy, dragRadius(rect.width, rect.height), DEADZONE_PX);
    const q = v && { ...v, speed: 1 };
    const sig = vectorSig(v);
    if (sig === d.sig) return;
    d.sig = sig;
    ptzUpdate(q);
  };

  useEffect(() => {
    const el = elRef.current;
    if (!ptzOn || !el) return undefined;
    const onWheel = (e) => {
      if (e.target.closest?.('.ptz-ctx, input, select, textarea')) return;
      e.preventDefault();
      if (dragRef.current?.active || !e.deltaY) return;
      ptzUpdate({ x: 0, y: 0, zoom: e.deltaY < 0 ? 1 : -1, speed: 0.5 });
      clearTimeout(wheelStop.current);
      wheelStop.current = setTimeout(() => {
        wheelStop.current = null;
        ptzStop();
      }, 300);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      clearTimeout(wheelStop.current);
    };
  }, [ptzOn, ptzUpdate, ptzStop]);

  useEffect(() => {
    if (!ptzOn) {
      dragRef.current = null;
      setDrag(null);
      setMenu(null);
    }
  }, [ptzOn]);
  useEffect(() => () => clearTimeout(suppressTimer.current), []);

  // Errores PTZ: etiqueta discreta que se oculta sola
  useEffect(() => {
    if (!ptz.error) return undefined;
    setPtzMsg(ptz.error);
    const t = setTimeout(() => setPtzMsg(''), 4000);
    return () => clearTimeout(t);
  }, [ptz.error]);

  const { status, message, quality, width, height, hasSub, sub, main: mainDims, converted, alternative, limited, notice } = useCameraStream(tabActive ? cameraId : null, boxRef, wanted, mutedRef, mode === 'main' ? 'main' : 'sub', mode === 'main');

  // El audio se aplica a los <video> existentes (el activo y, si hay, el que está negociando)
  useEffect(() => {
    boxRef.current?.querySelectorAll('video').forEach((v) => {
      v.muted = muted;
    });
  }, [muted]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const w = Math.round(r.width);
      const h = Math.round(r.height);
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    settled.current = false;
    setWanted(mode === 'main' ? 'main' : 'sub'); // otra cámara en la celda: vuelve a empezar en SD
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraId]);

  // Calidad deseada: fija (HD/SD) o automática según el tamaño real de la celda vs. el sub-stream
  const subW = sub?.width;
  const subH = sub?.height;
  useEffect(() => {
    if (mode !== 'auto') {
      settled.current = true;
      setWanted(mode);
      return undefined;
    }
    if (!size || !size.w || !size.h || !hasSub || !subW || !subH) return undefined; // celda oculta (pestaña inactiva): sin medir
    // Umbral = punto medio entre el ancho del sub-stream y el del principal (px CSS, sin devicePixelRatio: con
    // escalado de Windows al 125-150 % la grilla 2×2 ya superaba el sub y nunca volvía a SD).
    // Ej. 640 y 1920 -> 1280 px: grilla 1×1 o pantalla completa = HD; 2×2, 3×3, 4×4 = SD.
    // Con 1 a 4 cámaras visibles se prefiere HD: umbral más bajo (0,35 de la distancia entre sub y principal).
    const mainW = mainDims?.width || subW * 3;
    const fewCams = Number.isInteger(visibleCount) && visibleCount >= 1 && visibleCount <= 4;
    const threshold = fewCams ? subW + 0.35 * (mainW - subW) : (subW + mainW) / 2;
    const shownW = Math.min(size.w, (size.h * subW) / subH); // ancho real del video dentro de la celda
    const scale = shownW / threshold;
    const next = wanted === 'main' ? (scale < DOWN_SCALE ? 'sub' : 'main') : scale > UP_SCALE ? 'main' : 'sub';
    const first = !settled.current;
    settled.current = true;
    if (next === wanted) return undefined;
    if (first) {
      setWanted(next); // primera medición: sin esperar
      return undefined;
    }
    const t = setTimeout(() => setWanted(next), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [mode, size, hasSub, subW, subH, mainDims?.width, wanted, visibleCount]);

  // Mensaje de etapa; pasados 8 s se aclara que la demora es de la cámara.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (status !== 'connecting') return undefined;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [status, cameraId]);
  const connectingText = `${message || STATUS_TEXT.connecting}${slow ? ' (la cámara tarda en responder)' : ''}`;
  // Última imagen conocida de la cámara (atenuada) mientras conecta o reintenta
  const retrying = status === 'error' && /reintentando/.test(message);
  const poster = cameraId != null && (status === 'connecting' || retrying) ? lastFrames.get(cameraId) : null;

  const resText = width && height ? `${width}×${height}` : '';
  const qText = hasSub ? (quality === 'main' ? 'HD' : 'SD') : '';
  const qLabel = [qText, resText].filter(Boolean).join(' ');

  return (
    <div
      ref={setEl}
      className={`vcell${selected ? ' sel' : ''}${over ? ' over' : ''}${camera ? '' : ' empty'}${ptzOn ? ' ptz' : ''}${drag ? ' dragging' : ''}`}
      data-status={status}
      tabIndex={ptzOn ? 0 : undefined}
      onPointerDown={onGestureDown}
      onPointerMove={onGestureMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onClickCapture={(e) => {
        if (suppressClick.current) {
          suppressClick.current = false;
          e.stopPropagation();
          e.preventDefault();
        }
      }}
      onDoubleClickCapture={(e) => {
        if (suppressClick.current) {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
      onContextMenu={(e) => {
        if (!ptzOn || !camera || e.target.closest('button, input, select, textarea')) return;
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
      onKeyDown={(e) => onPtzKey(e, true)}
      onKeyUp={(e) => onPtzKey(e, false)}
      onBlur={(e) => {
        if (ptzOn && !e.currentTarget.contains(e.relatedTarget)) {
          keysDown.current.clear();
          keyVec.current = '';
          ptz.stop();
        }
      }}
      onClick={(e) => {
        if (ptzOn && !e.target.closest('button, input, select')) e.currentTarget.focus({ preventScroll: true });
        onSelect(index);
      }}
      onDoubleClick={() => camera && onToggleFullscreen(index)}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const id = Number(e.dataTransfer.getData('text/omni-camera'));
        if (Number.isInteger(id)) onDropCamera(index, id);
      }}
    >
      <div ref={boxRef} className="vcell-video" />
      {poster && <img className="vcell-poster" src={poster} alt="" draggable={false} />}
      {camera ? (
        <>
          <div className="vcell-name"><CamIcon cam={camera} />{camera.name}</div>
          <div className="vcell-tools">
            {canPlayback && (
              <button
                className="btn flat small"
                title="Abrir las grabaciones de esta cámara (desde hace unos segundos)"
                onClick={(e) => {
                  e.stopPropagation();
                  requestPlayback(camera.id, Date.now() - 30000);
                  nav('/playback');
                }}
              >
                Ver grabación
              </button>
            )}
            <button
              className="btn flat small"
              title="Calidad de video: Auto (según el tamaño de la celda), HD (principal) o SD (liviana)"
              onClick={(e) => {
                e.stopPropagation();
                onMode?.(index, MODES[(MODES.indexOf(mode) + 1) % MODES.length]);
              }}
            >
              Calidad: {MODE_TEXT[mode] ?? 'Auto'}
            </button>
            <button className="btn flat small" title={muted ? 'Activar audio' : 'Silenciar'} onClick={(e) => { e.stopPropagation(); setMuted((m) => !m); }}>
              {muted ? 'Audio: no' : 'Audio: sí'}
            </button>
            <button className="btn flat small" title="Quitar de la celda" onClick={(e) => { e.stopPropagation(); onClear(index); }}>
              ✕
            </button>
          </div>
          {drag && (
            <svg className="vcell-joy" aria-hidden="true">
              <line x1={drag.ox} y1={drag.oy} x2={drag.cx} y2={drag.cy} />
              <circle cx={drag.ox} cy={drag.oy} r="5" />
            </svg>
          )}
          {ptzOn && ptzMsg && <div className="vcell-ptz-msg" title={ptzMsg}>{ptzMsg}</div>}
          {ptzOn && menu && <PtzContextMenu x={menu.x} y={menu.y} ptz={ptz} canWrite={can('video', 'write')} onClose={() => setMenu(null)} />}
          {(status === 'error' || status === 'unsupported') && (
            <div className={`vcell-state ${status}`} title={[STATUS_TEXT[status], message].filter(Boolean).join(' · ')}>
              <IconCameraOff className="vcell-off" width={64} height={64} aria-label="Sin video" />
              {(status === 'unsupported' || notice) && <div className="small">{message}</div>}
            </div>
          )}
          {(status === 'connecting' || status === 'idle') && (
            <div className={`vcell-state ${status}`}>
              <div>{status === 'connecting' ? connectingText : STATUS_TEXT[status]}</div>
            </div>
          )}
          {status === 'live' && (
            <div className="vcell-live">
              <span className="dot st-online" /> En vivo
              {qLabel && <span className="vcell-q" title="Calidad y resolución en reproducción">{qLabel}</span>}
              {alternative && (
                <span className="vcell-q" title={`Este equipo no puede mostrar el stream elegido: se usa «${alternative}», otro stream de la misma cámara`}>
                  Stream alternativo
                </span>
              )}
              {converted && (
                <span className="vcell-q" title={limited ? 'El servidor llegó a su límite de conversiones HD: se muestra la calidad SD convertida' : 'El servidor convierte el video a H.264 para este equipo'}>
                  {limited ? 'Convertido · SD por límite' : 'Convertido'}
                </span>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="vcell-hint">Doble clic en una cámara o arrástrela aquí</div>
      )}
    </div>
  );
});

export default VideoCell;
