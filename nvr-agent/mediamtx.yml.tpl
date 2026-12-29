# Plantilla de MediaMTX (v1.22.1) del nodo NVR de OmniGuard.
# El instalador reemplaza los marcadores __X__ y escribe el resultado en <datos>\config\mediamtx.yml (no editar el generado).

logLevel: info

# --- Autenticacion: delegada en el agente NVR (loopback). Valida los tickets firmados con la clave del nodo. ---
authMethod: http
authHTTPAddress: http://127.0.0.1:__AGENT_PORT__/auth
authHTTPExclude:
  - action: api
  - action: metrics
  - action: pprof

# --- API de control y reproduccion: solo loopback (las usa el agente) ---
api: yes
apiAddress: 127.0.0.1:9997
metrics: no
pprof: no
playback: yes
playbackAddress: 127.0.0.1:9996

# --- Protocolos desactivados (las camaras se leen como cliente RTSP) ---
rtsp: no
rtmp: no
hls: no
srt: no
moq: no

# --- WebRTC (WHEP): 8889 senalizacion, 8189 medios (UDP y TCP) ---
webrtc: yes
webrtcAddress: :8889
webrtcAllowOrigins: ["*"]
webrtcLocalUDPAddress: :8189
webrtcLocalTCPAddress: :8189
webrtcAdditionalHosts: [__LAN_HOSTS__]

# --- Grabacion: fMP4, segmentos de 10 min. Cada camara activa la suya y su retencion por la API (agente). ---
pathDefaults:
  recordPath: __RECORDINGS_DIR__/%path/%Y-%m-%d_%H-%M-%S-%f
  recordFormat: fmp4
  recordPartDuration: 1s
  recordSegmentDuration: 10m
  # Retención por defecto 0 = no borrar (MediaMTX usaría 1d y eliminaría el historial de las paths sin grabación).
  # Cada cámara recibe su retención por la API.
  recordDeleteAfter: 0s
