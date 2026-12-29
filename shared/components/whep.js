// Cliente WHEP (WebRTC-HTTP Egress Protocol) mínimo para MediaMTX.
//  - Oferta recvonly (video + audio), ICE completo antes de enviar (sin trickle: el answer de MediaMTX
//    ya trae sus candidatos, así que no hace falta PATCH).
//  - Autorización con el ticket de OmniGuard: Authorization: Bearer <ticket>.
//  - Al cerrar: DELETE del recurso devuelto en Location (mejor esfuerzo) y cierre del RTCPeerConnection.

export class WhepError extends Error {
  constructor(message, { status = 0, unsupported = false } = {}) {
    super(message);
    this.status = status;
    this.unsupported = unsupported;
  }
}

function gatherComplete(pc, timeoutMs = 2500) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', onChange);
      clearTimeout(t);
      resolve();
    };
    const onChange = () => pc.iceGatheringState === 'complete' && done();
    const t = setTimeout(done, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

/** True si el navegador puede decodificar el códec de video indicado (p. ej. 'H264', 'H265'). */
export function codecSupported(codec) {
  if (!codec) return true;
  const name = String(codec).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const mime = { H264: 'video/h264', H265: 'video/h265', HEVC: 'video/h265', VP8: 'video/vp8', VP9: 'video/vp9', AV1: 'video/av1' }[name];
  if (!mime) return false; // JPEG/MJPEG, MPEG4, etc. no viajan por WebRTC
  try {
    const caps = RTCRtpReceiver.getCapabilities('video')?.codecs ?? [];
    return caps.some((c) => c.mimeType.toLowerCase() === mime);
  } catch {
    return name === 'H264';
  }
}

/** True si el servidor de video rechazó la sesión porque el video de la cámara no se puede enviar por WebRTC. */
export const noWebrtcCodec = (status, text) => status === 400 && /doesn't contain any supported codec/i.test(String(text ?? ''));

/** Explicación para el usuario cuando el equipo no puede mostrar el video. `codec` = el informado por el servidor. */
export function unsupportedMessage(codec) {
  const name = String(codec ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const known = { H265: 'H.265', HEVC: 'H.265', JPEG: 'MJPEG', MJPEG: 'MJPEG', MPEG4: 'MPEG-4', AV1: 'AV1' }[name];
  return `La cámara envía ${known ? `video ${known}` : 'un formato de video (suele ser H.265 o MJPEG)'} que este equipo no puede mostrar. Configúrela en H.264.`;
}

/**
 * Inicia la reproducción. onState('connected'|'failed'|'closed') informa el estado del PeerConnection.
 * Devuelve { pc, stop }.
 */
export async function startWhep({ proxyPath, rawFetch, whepUrl, ticket, video, onState }) {
  // Con proxyPath + rawFetch la señalización pasa por el servidor de OmniGuard (api.rawFetch aplica cookie o Bearer de la app);
  // sin ellos (servidor antiguo) se habla directo con MediaMTX usando el ticket.
  const viaProxy = !!(proxyPath && rawFetch);
  const doFetch = viaProxy ? rawFetch : fetch;
  const authHeader = viaProxy ? {} : { Authorization: `Bearer ${ticket}` };
  const postUrl = viaProxy ? proxyPath : whepUrl;
  const pc = new RTCPeerConnection({ iceServers: [] });
  const stream = new MediaStream();
  const tv = pc.addTransceiver('video', { direction: 'recvonly' });
  const ta = pc.addTransceiver('audio', { direction: 'recvonly' });
  // Mínima latencia: sin colchón extra en el jitter buffer (la grilla con varias cámaras tendía a atrasarse).
  for (const t of [tv, ta]) {
    try {
      if ('jitterBufferTarget' in t.receiver) t.receiver.jitterBufferTarget = 0;
    } catch {
      /* no soportado */
    }
    try {
      if ('playoutDelayHint' in t.receiver) t.receiver.playoutDelayHint = 0;
    } catch {
      /* no soportado */
    }
  }
  pc.ontrack = (e) => {
    stream.addTrack(e.track);
    if (video && video.srcObject !== stream) video.srcObject = stream;
  };
  pc.onconnectionstatechange = () => onState?.(pc.connectionState);

  let resource = null;
  let stopped = false;
  let deleted = false;
  // DELETE del recurso WHEP (una sola vez). Si stop() se llamó antes de recibir el Location, se hace al recibirlo.
  const release = () => {
    if (!resource || deleted) return;
    deleted = true;
    doFetch(resource, { method: 'DELETE', headers: authHeader }).catch(() => {});
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    release();
    pc.onconnectionstatechange = null;
    try {
      pc.close();
    } catch {
      /* ya cerrado */
    }
    if (video && video.srcObject === stream) video.srcObject = null;
  };

  try {
    await pc.setLocalDescription(await pc.createOffer());
    await gatherComplete(pc);
    const res = await doFetch(postUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/sdp', ...authHeader },
      body: pc.localDescription.sdp,
    });
    if (res.status !== 201) {
      const text = await res.text().catch(() => '');
      // MediaMTX responde 400 cuando ningún códec de la cámara viaja por WebRTC (MJPEG, MPEG-4…): se pide convertido.
      if (noWebrtcCodec(res.status, text)) throw new WhepError('Códec no soportado', { status: res.status, unsupported: true });
      const msg = res.status === 401 ? 'Sin autorización de video' : res.status === 403 ? 'Sin permiso de video' : res.status === 404 ? 'Cámara no disponible' : res.status === 502 ? 'Servidor de video no disponible' : `Error de video (${res.status}) ${text.slice(0, 80)}`;
      throw new WhepError(msg, { status: res.status });
    }
    const loc = res.headers.get('Location');
    // Proxy: Location relativo a la base de la API (rawFetch lo resuelve); directo: relativo a la URL de MediaMTX.
    if (loc) resource = viaProxy ? loc : new URL(loc, whepUrl).toString();
    if (stopped) {
      release(); // cancelado mientras negociaba: no dejar la sesión colgada en MediaMTX
      throw new WhepError('Cancelado');
    }
    const answer = await res.text();
    // m=video con puerto 0: el servidor rechazó el video (códec no soportado)
    if (/^m=video 0 /m.test(answer)) throw new WhepError('Códec no soportado', { unsupported: true });
    await pc.setRemoteDescription({ type: 'answer', sdp: answer });
    if (stopped) throw new WhepError('Cancelado');
    return { pc, stop };
  } catch (e) {
    stop();
    throw e;
  }
}
