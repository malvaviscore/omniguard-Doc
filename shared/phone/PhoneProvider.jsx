import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useLive } from '../components/hooks.jsx';
import { PhoneCtx, usePhone } from '../phoneCtx.js';
import { StepCallCtx } from '../components/protocol/callCtx.js';
import { startRing, stopRing, endTone } from '../components/ringtone.js';
import { platform } from '../platform.js';
import { secureUrl } from '../tls.mjs';
import { closeCallNotice, notifyCall } from '../systemNotify.js';
import { INSECURE_TEXT, MIC_DENIED, MIC_DENIED_TEXT, OTHER_TAB_TEXT, ignoresIncoming, phoneStatusAction, retryDelayMs, retryMode, shouldRetry, sipSocketUrl, webPhoneGate } from './phoneState.mjs';

// Softphone del operador (JsSIP sobre WSS hacia el Asterisk) y estado de las llamadas.
// Las INVITE entrantes se asocian a `call:incoming` (socket) por la cabecera X-OmniGuard-Call = id de la llamada.

// JsSIP se descarga solo cuando la telefonía está habilitada.
let jssip = null;
const loadJsSip = () =>
  (jssip ??= import('jssip').then((m) => {
    const JsSIP = m.default ?? m;
    JsSIP.debug.disable('JsSIP:*');
    return JsSIP;
  }));

const WEB = platform.kind === 'web';

export { usePhone };

const AUDIO = { mediaConstraints: { audio: true, video: false } };
const CLOSE_AFTER_MS = 4000;
const CLOSE_AFTER_MIC_MS = 12000; // el aviso del micrófono necesita leerse

// Devuelve 'ok' | 'none' (sin micrófono) | 'unavailable' (no se puede acceder a mediaDevices).
async function checkMicrophone() {
  if (!navigator.mediaDevices?.enumerateDevices) return 'unavailable';
  try {
    const list = await navigator.mediaDevices.enumerateDevices();
    return list.some((d) => d.kind === 'audioinput') ? 'ok' : 'none';
  } catch {
    return 'unavailable';
  }
}

const REASON_TEXT = {
  forbidden: 'No tiene permiso para realizar llamadas.',
  not_found: 'El destino no existe.',
  Busy: 'Ocupado.',
  Rejected: 'Rechazada.',
  Unavailable: 'Sin respuesta.',
  'No Answer': 'Sin respuesta.',
  'Not Found': 'El destino no existe.',
  Canceled: 'Cancelada.',
  [MIC_DENIED]: MIC_DENIED_TEXT,
};
const reasonText = (r) => REASON_TEXT[r] ?? (r ? String(r) : '');

export default function PhoneProvider({ children }) {
  const { user, hasPrivilege, moduleEnabled } = useAuth();
  const telephonyOn = moduleEnabled('telephony');
  const [reg, setReg] = useState({ state: 'connecting', message: '' }); // off | noaudio | connecting | registered | failed
  const [calls, setCalls] = useState([]);
  const [nonce, setNonce] = useState(0);
  const [leader, setLeader] = useState(null); // web: ¿esta pestaña es la que registra el teléfono?
  const [install, setInstall] = useState(null); // instalación de Asterisk en curso en el servidor: { step, since }
  const regRef = useRef(reg);
  regRef.current = reg;
  const uaRef = useRef(null);
  const cfgRef = useRef(null);
  const entries = useRef(new Map()); // key -> llamada
  const seq = useRef(0);
  const audioEl = useRef(null);
  const waiters = useRef(new Map()); // key -> { resolve, timer } (paso «Llamar» de un procedimiento)
  const meId = user?.id;
  const makeCalls = hasPrivilege('make_calls');

  const publish = useCallback(() => setCalls([...entries.current.values()]), []);
  const patch = useCallback(
    (key, p) => {
      const e = entries.current.get(key);
      if (!e) return;
      entries.current.set(key, { ...e, ...(typeof p === 'function' ? p(e) : p) });
      publish();
    },
    [publish]
  );
  const findByCallId = (callId) => [...entries.current.values()].find((e) => e.callId != null && Number(e.callId) === Number(callId));

  // Elemento de audio remoto (un único <audio> oculto).
  useEffect(() => {
    const a = document.createElement('audio');
    a.autoplay = true;
    a.style.display = 'none';
    document.body.appendChild(a);
    audioEl.current = a;
    return () => {
      a.srcObject = null;
      a.remove();
    };
  }, []);

  const finish = useCallback(
    (key, p = {}) => {
      const e = entries.current.get(key);
      if (!e || e.status === 'ended') return;
      patch(key, { status: 'ended', endedAt: Date.now(), ...p });
      const w = waiters.current.get(key);
      if (w) {
        clearTimeout(w.timer);
        waiters.current.delete(key);
        // Sin micrófono no se responde el paso como «No contestada»: se informa el motivo.
        if (p.reason === MIC_DENIED) w.reject(new Error(MIC_DENIED_TEXT));
        else w.resolve(e.answeredAt ? 'answered' : 'no_answer');
      }
      if (e.session && audioEl.current) {
        const others = [...entries.current.values()].some((x) => x.key !== key && x.status === 'connected');
        if (!others) audioEl.current.srcObject = null;
      }
      endTone();
      setTimeout(() => {
        entries.current.delete(key);
        publish();
      }, p.reason === MIC_DENIED ? CLOSE_AFTER_MIC_MS : CLOSE_AFTER_MS);
    },
    [patch, publish]
  );

  /** Engancha los eventos de una sesión JsSIP a la llamada `key`. */
  const wireSession = useCallback(
    (key, session) => {
      session.on('peerconnection', ({ peerconnection: pc }) => {
        pc.addEventListener('track', (ev) => {
          if (audioEl.current && ev.streams?.[0]) {
            audioEl.current.srcObject = ev.streams[0];
            audioEl.current.play?.().catch(() => {});
          }
        });
      });
      session.on('progress', () => patch(key, (e) => (e.direction === 'out' && e.status === 'dialing' ? { status: 'ringing-out' } : {})));
      session.on('accepted', () => patch(key, { status: 'connected', answeredAt: Date.now() }));
      session.on('confirmed', () => {
        patch(key, (e) => ({ status: 'connected', answeredAt: e.answeredAt ?? Date.now() }));
        const w = waiters.current.get(key);
        if (w) clearTimeout(w.timer);
        const e = entries.current.get(key);
        if (e && e.direction === 'out' && e.callId == null) setTimeout(() => bindOutgoing(key), 800);
      });
      session.on('muted', () => patch(key, { muted: true }));
      session.on('unmuted', () => patch(key, { muted: false }));
      session.on('ended', () => finish(key, { reason: '' }));
      session.on('failed', (ev) => {
        const cause = ev?.cause ?? '';
        finish(key, { reason: cause === 'Terminated' || cause === 'Canceled' ? '' : cause });
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [patch, finish]
  );

  /** Asocia una llamada saliente con su fila del servidor (necesaria para «Abrir puerta»). */
  const bindOutgoing = useCallback(
    async (key) => {
      try {
        const list = await api.get('/api/calls/active', { silent: true });
        const bound = new Set([...entries.current.values()].map((e) => e.callId).filter((x) => x != null).map(Number));
        const mine = (Array.isArray(list) ? list : [])
          .filter((c) => !bound.has(Number(c.id ?? c.callId)) && Number(c.fromUserId ?? c.from_user_id) === Number(meId) && ['out', 'internal'].includes(c.direction))
          .sort((a, b) => String(b.startedAt ?? b.started_at ?? '').localeCompare(String(a.startedAt ?? a.started_at ?? '')));
        const c = mine[0];
        if (c && entries.current.get(key)) patch(key, { callId: Number(c.id ?? c.callId), alarmEventId: c.alarmEventId ?? c.alarm_event_id ?? null });
      } catch {
        /* sin vínculo: se podrá colgar igual por SIP */
      }
    },
    [meId, patch]
  );

  // Web con varias pestañas: solo la que tiene el candado registra; las demás esperan y toman el relevo al cerrarse.
  useEffect(() => {
    if (!WEB || !window.isSecureContext || !meId) return undefined;
    if (!navigator.locks) {
      setLeader(true);
      return undefined;
    }
    let off = false;
    let release;
    const held = new Promise((resolve) => (release = resolve));
    const abort = new AbortController();
    const name = `omniguard-phone-${meId}`;
    const take = () => {
      if (!off) setLeader(true);
      return held;
    };
    navigator.locks
      .request(name, { ifAvailable: true }, (lock) => (lock ? take() : 'busy'))
      .then((r) => {
        if (r !== 'busy' || off) return undefined;
        setLeader(false);
        return navigator.locks.request(name, { signal: abort.signal }, take);
      })
      .catch(() => {});
    return () => {
      off = true;
      abort.abort();
      release();
      setLeader(null);
    };
  }, [meId]);

  // ---- Registro SIP ----
  useEffect(() => {
    if (!meId) return undefined;
    if (!telephonyOn) {
      setReg({ state: 'off', message: '' });
      return undefined;
    }
    if (WEB && window.isSecureContext && leader == null) return undefined;
    let cancelled = false;
    let ua = null;
    (async () => {
      setReg({ state: 'connecting', message: '' });
      let cfg;
      try {
        cfg = await api.get('/api/me/sip', { silent: true });
      } catch (e) {
        if (!cancelled) setReg({ state: 'failed', message: e.message });
        return;
      }
      if (cancelled) return;
      cfgRef.current = cfg;
      if (!cfg?.enabled) return setReg({ state: 'off', message: '' });
      if (WEB) {
        const gate = webPhoneGate({ secure: window.isSecureContext, leader });
        if (gate === 'insecure') {
          const info = await api.get('/api/tls/info', { silent: true }).catch(() => null);
          if (cancelled) return;
          const { hostname, pathname, hash } = window.location;
          return setReg({ state: 'insecure', message: INSECURE_TEXT, link: secureUrl(hostname, info?.httpsPort, `${pathname}${hash}`) });
        }
        if (gate === 'othertab') return setReg({ state: 'othertab', message: OTHER_TAB_TEXT });
      }
      const mic = await checkMicrophone();
      if (mic === 'unavailable') return setReg({ state: 'noaudio', message: WEB ? 'Este navegador no permite acceder al micrófono.' : 'No se puede acceder al micrófono desde la app.' });
      if (mic === 'none') return setReg({ state: 'noaudio', message: 'No se detectó un micrófono: no se puede registrar el teléfono.' });
      let wsUrl = cfg.wsUrl;
      if (WEB) wsUrl = sipSocketUrl(window.location, cfg.proxyPath);
      else {
        let url;
        try {
          url = new URL(cfg.wsUrl);
        } catch {
          return setReg({ state: 'failed', message: 'La dirección de telefonía no es válida.' });
        }
        try {
          const r = await window.omni.sip.trust({ host: url.hostname, port: Number(url.port || 443), fingerprint: cfg.certFingerprint });
          if (!r?.ok) return setReg({ state: 'failed', message: 'El servidor no informó la huella del certificado de telefonía.' });
          if (r.reload) {
            // La política de seguridad (CSP) ahora admite el WSS del Asterisk: se recarga la ventana una sola vez.
            const k = `${url.hostname}:${url.port}`;
            if (sessionStorage.getItem('omni-sip-csp') !== k) {
              sessionStorage.setItem('omni-sip-csp', k);
              window.location.reload();
              return;
            }
          }
        } catch {
          return setReg({ state: 'failed', message: 'No se pudo fijar el certificado de telefonía.' });
        }
      }
      if (cancelled) return;
      let JsSIP;
      try {
        JsSIP = await loadJsSip();
      } catch {
        jssip = null;
        return !cancelled && setReg({ state: 'failed', message: 'No se pudo cargar el teléfono. Recargue la página.' });
      }
      if (cancelled) return;
      try {
        ua = new JsSIP.UA({
          sockets: [new JsSIP.WebSocketInterface(wsUrl)],
          uri: cfg.sipUri,
          authorization_user: cfg.authUser,
          password: cfg.password,
          display_name: cfg.displayName || undefined,
          register: true,
          register_expires: 300,
          session_timers: false,
          connection_recovery_min_interval: 2,
          connection_recovery_max_interval: 20,
          user_agent: 'OmniGuard',
        });
      } catch (e) {
        return setReg({ state: 'failed', message: e.message });
      }
      uaRef.current = ua;
      ua.on('connected', () => !cancelled && setReg((r) => (r.state === 'registered' ? r : { state: 'connecting', message: '' })));
      ua.on('disconnected', () => !cancelled && setReg({ state: 'connecting', message: 'Reconectando con la central…' }));
      ua.on('registered', () => !cancelled && setReg({ state: 'registered', message: '' }));
      ua.on('unregistered', () => !cancelled && setReg((r) => (r.state === 'off' ? r : { state: 'failed', message: 'Teléfono sin registrar.' })));
      ua.on('registrationFailed', (e) => !cancelled && setReg({ state: 'failed', message: `No se pudo registrar el teléfono (${e?.cause ?? 'error'}).` }));
      ua.on('newRTCSession', ({ session, request }) => {
        if (session.direction !== 'incoming') return;
        const raw = request?.getHeader?.('X-OmniGuard-Call');
        const callId = raw != null && /^\d+$/.test(String(raw).trim()) ? Number(String(raw).trim()) : null;
        const id = session.remote_identity;
        let e = callId != null ? findByCallId(callId) : null;
        const key = e?.key ?? (callId != null ? `c${callId}` : `i${++seq.current}`);
        if (!e) {
          entries.current.set(key, {
            key, callId, direction: 'in', status: 'ringing', startedAt: Date.now(),
            from: { type: 'unknown', name: id?.display_name || id?.uri?.user || 'Llamada entrante', extension: id?.uri?.user ?? '' },
          });
        }
        entries.current.set(key, { ...entries.current.get(key), session, hasSession: true });
        publish();
        wireSession(key, session);
      });
      ua.start();
    })();
    return () => {
      cancelled = true;
      try {
        ua?.stop();
      } catch {
        /* ignorar */
      }
      uaRef.current = null;
      for (const e of entries.current.values()) {
        try {
          e.session?.terminate();
        } catch {
          /* ignorar */
        }
      }
      entries.current.clear();
      publish();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meId, nonce, leader, telephonyOn]);

  // Cambios de micrófono: reintenta el registro si estaba sin audio.
  useEffect(() => {
    const md = navigator.mediaDevices;
    if (!md?.addEventListener) return undefined;
    const fn = () => regRef.current.state === 'noaudio' && setNonce((n) => n + 1);
    md.addEventListener('devicechange', fn);
    return () => md.removeEventListener('devicechange', fn);
  }, []);

  // Registro fallido (p. ej. Asterisk recién reiniciado y sin la extensión todavía): reintentos con espera creciente.
  const retries = useRef(0);
  const retryPhone = useCallback(() => {
    if (retryMode(entries.current.size) === 'restart') return setNonce((n) => n + 1); // pide credenciales de nuevo
    if (!uaRef.current) return setReg((r) => ({ ...r })); // se vuelve a programar
    try {
      uaRef.current.register();
    } catch {
      /* ignorar */
    }
  }, []);
  useEffect(() => {
    if (reg.state === 'registered') retries.current = 0;
    if (!shouldRetry(reg.state)) return undefined;
    const t = setTimeout(() => {
      retries.current += 1;
      retryPhone();
    }, retryDelayMs(retries.current));
    return () => clearTimeout(t);
  }, [reg, retryPhone]);

  // Estado de la central: habilitar/deshabilitar telefonía, o Asterisk que vuelve -> volver a registrar.
  const wasConnected = useRef(null);
  useLive(['telephony:status'], (st) => {
    if (!st || typeof st !== 'object') return;
    setInstall(st.install ?? null);
    const state = regRef.current.state;
    const action = phoneStatusAction({ state, connected: !!st.connected, wasConnected: wasConnected.current });
    wasConnected.current = !!st.connected;
    if (st.enabled === false && state !== 'off') return setNonce((n) => n + 1);
    if (st.enabled && state === 'off') return setNonce((n) => n + 1);
    if (action === 'retry') retryPhone();
    else if (action === 'register') {
      try {
        uaRef.current?.register();
      } catch {
        /* ignorar */
      }
    }
  });

  // Avance de la instalación al abrir y al reconectar; los cambios llegan por telephony:status.
  const loadInstall = useCallback(() => {
    if (telephonyOn && meId) api.get('/api/telephony/status', { silent: true }).then((st) => setInstall(st?.install ?? null)).catch(() => {});
  }, [telephonyOn, meId]);
  useEffect(loadInstall, [loadInstall]);

  // Reconexión del socket con el servidor: vuelve a registrar si hace falta.
  useLive([], () => {
    loadInstall();
    const st = regRef.current.state;
    if (shouldRetry(st)) retryPhone();
    else if (st === 'registered') {
      try {
        uaRef.current?.register();
      } catch {
        /* ignorar */
      }
    }
  });

  // ---- Eventos del servidor ----
  useLive(['call:incoming'], (m) => {
    if (!m || m.callId == null) return;
    if (WEB && ignoresIncoming(regRef.current.state)) return;
    let e = findByCallId(m.callId);
    const base = {
      callId: Number(m.callId), direction: 'in', from: m.from ?? e?.from ?? {}, cameraId: m.cameraId ?? null, alarmEventId: m.alarmEventId ?? null,
      doorAvailable: !!m.doorAvailable, startedAt: m.startedAt ? Date.parse(m.startedAt) || Date.now() : Date.now(),
    };
    if (!e) {
      const key = `c${m.callId}`;
      entries.current.set(key, { key, status: 'ringing', hasSession: false, ...base });
    } else {
      entries.current.set(e.key, { ...e, ...base, startedAt: e.startedAt ?? base.startedAt });
    }
    publish();
  });
  useLive(['call:update'], (m) => {
    if (!m || m.callId == null) return;
    const e = findByCallId(m.callId);
    if (!e) return;
    if (m.status === 'answered') {
      if (m.answeredBy != null && Number(m.answeredBy) !== Number(meId)) {
        // Atendida por otro operador: se cierra el popup (Asterisk cancela la INVITE).
        if (e.status === 'ringing') {
          try {
            e.session?.terminate();
          } catch {
            /* ignorar */
          }
          finish(e.key, { answeredByOther: m.answeredByName || 'otro operador' });
        }
      }
    } else if (['missed', 'failed', 'ended'].includes(m.status)) {
      if (e.status !== 'ended') finish(e.key, { reason: m.reason ?? '', missed: m.status === 'missed' });
    }
  });
  useLive(['call:ended'], (m) => {
    if (!m || m.callId == null) return;
    const e = findByCallId(m.callId);
    if (e && e.status !== 'ended') finish(e.key, { reason: '', durationS: m.durationS });
  });

  // Timbre mientras haya una llamada entrante sin contestar.
  const ringing = calls.some((c) => c.direction === 'in' && c.status === 'ringing');
  useEffect(() => {
    if (ringing) startRing();
    else stopRing();
    return () => stopRing();
  }, [ringing]);

  // Aviso del sistema por cada llamada entrante (solo con la ventana oculta o sin foco).
  const noticed = useRef(new Set());
  useEffect(() => {
    for (const c of calls) {
      if (c.direction !== 'in') continue;
      if (c.status !== 'ringing') closeCallNotice(c.key);
      else if (!noticed.current.has(c.key)) {
        noticed.current.add(c.key);
        notifyCall(c.key, c.from?.name ?? 'Llamada entrante');
      }
    }
    for (const k of noticed.current) {
      if (!calls.some((c) => c.key === k)) {
        closeCallNotice(k);
        noticed.current.delete(k);
      }
    }
  }, [calls]);

  // ---- Acciones ----
  const answer = useCallback(
    (key) => {
      const e = entries.current.get(key);
      if (!e?.session) return;
      const busy = [...entries.current.values()].some((x) => x.key !== key && x.status === 'connected');
      if (busy) return;
      try {
        e.session.answer({ ...AUDIO, pcConfig: { iceServers: cfgRef.current?.iceServers ?? [] } });
        patch(key, { status: 'connecting' });
      } catch (err) {
        finish(key, { reason: err.message });
      }
    },
    [patch, finish]
  );
  const reject = useCallback(
    (key) => {
      const e = entries.current.get(key);
      try {
        if (e?.session) e.session.terminate({ status_code: 486, reason_phrase: 'Busy Here' });
      } catch {
        /* ignorar */
      }
      finish(key, { reason: '', rejected: true });
    },
    [finish]
  );
  const hangup = useCallback(
    (key) => {
      const e = entries.current.get(key);
      try {
        e?.session?.terminate();
      } catch {
        /* ignorar */
      }
      if (e && e.status !== 'ended' && !e.session) finish(key, {});
    },
    [finish]
  );
  const toggleMute = useCallback(
    (key) => {
      const e = entries.current.get(key);
      if (!e?.session) return;
      try {
        if (e.muted) e.session.unmute({ audio: true });
        else e.session.mute({ audio: true });
      } catch {
        /* ignorar */
      }
    },
    []
  );
  const sendDtmf = useCallback((key, tone) => {
    const e = entries.current.get(key);
    try {
      e?.session?.sendDTMF(tone, { duration: 160, interToneGap: 80 });
    } catch {
      /* ignorar */
    }
  }, []);
  const openDoor = useCallback(
    async (key) => {
      let e = entries.current.get(key);
      if (e && e.callId == null) {
        await bindOutgoing(key);
        e = entries.current.get(key);
      }
      if (!e || e.callId == null) throw new Error('La llamada todavía no está registrada en el servidor. Reintente en un momento.');
      await api.post(`/api/calls/${e.callId}/open-door`, {});
    },
    [bindOutgoing]
  );

  /** Llama a una extensión. `meta`: { name, location, deviceId, userId, cameraId, door, isIntercom }. Devuelve la clave de la llamada. */
  const dial = useCallback(
    (number, meta = {}) => {
      const ua = uaRef.current;
      const cfg = cfgRef.current;
      const n = String(number ?? '').replace(/\s+/g, '');
      if (!ua || regRef.current.state !== 'registered' || !cfg) throw new Error('El teléfono no está registrado.');
      if (!/^[0-9*#+]{2,32}$/.test(n)) throw new Error('Número inválido.');
      if ([...entries.current.values()].some((x) => x.status === 'connected' || x.status === 'dialing' || x.status === 'ringing-out')) throw new Error('Ya hay una llamada en curso.');
      const host = String(cfg.sipUri).replace(/^sip:/, '').split('@')[1] ?? '';
      const key = `o${++seq.current}`;
      entries.current.set(key, {
        key, callId: null, direction: 'out', status: 'dialing', startedAt: Date.now(), number: n,
        from: { type: meta.isIntercom ? 'device' : meta.userId != null ? 'user' : 'number', id: meta.deviceId ?? meta.userId ?? null, name: meta.name || `Extensión ${n}`, extension: n, location: meta.location ?? '' },
        cameraId: meta.cameraId ?? null, doorAvailable: !!meta.door, alarmEventId: null,
      });
      publish();
      try {
        const session = ua.call(`sip:${n}@${host}`, { ...AUDIO, pcConfig: { iceServers: cfg.iceServers ?? [] } });
        entries.current.set(key, { ...entries.current.get(key), session, hasSession: true });
        publish();
        wireSession(key, session);
      } catch (err) {
        finish(key, { reason: err.message });
        throw err;
      }
      return key;
    },
    [publish, wireSession, finish]
  );

  // ---- Paso «Llamar» de un procedimiento ----
  const dialStep = useCallback(
    async (target, timeoutSec = 30) => {
      let number = '';
      let meta = {};
      if (target?.type === 'extension') number = String(target.number ?? '');
      else {
        const dir = await api.get('/api/calls/directory');
        if (target?.type === 'user') {
          const u = (dir.users ?? []).find((x) => Number(x.userId) === Number(target.id));
          number = u?.extension ?? '';
          meta = { name: u?.fullName, userId: u?.userId };
        } else {
          const d = (dir.intercoms ?? []).find((x) => Number(x.deviceId) === Number(target?.id));
          number = d?.extension ?? '';
          meta = { name: d?.name, location: d?.location, deviceId: d?.deviceId, cameraId: d?.cameraId, isIntercom: true, door: true };
        }
      }
      if (!number) throw new Error('No se encontró la extensión del destino.');
      const key = dial(number, meta);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => hangup(key), Math.max(5, Number(timeoutSec) || 30) * 1000);
        waiters.current.set(key, { resolve, reject, timer });
      });
    },
    [dial, hangup]
  );

  const busy = calls.some((c) => c.status === 'connected' || c.status === 'dialing' || c.status === 'ringing-out' || c.status === 'connecting');
  const canCall = reg.state === 'registered' && makeCalls;
  const stepCall = useMemo(() => ({ available: canCall, busy, dial: dialStep }), [canCall, busy, dialStep]);

  const value = useMemo(
    () => ({
      reg, install, calls, canCall, makeCalls, busy,
      extension: cfgRef.current?.authUser ?? '', answer, reject, hangup, toggleMute, sendDtmf, openDoor, dial, reasonText,
    }),
    [reg, install, calls, canCall, makeCalls, busy, answer, reject, hangup, toggleMute, sendDtmf, openDoor, dial]
  );

  return (
    <PhoneCtx.Provider value={value}>
      <StepCallCtx.Provider value={stepCall}>{children}</StepCallCtx.Provider>
    </PhoneCtx.Provider>
  );
}
