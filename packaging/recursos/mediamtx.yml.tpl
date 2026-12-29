# Plantilla de MediaMTX (v1.22.1) para el servicio OmniControlMediaMTX.
# omnicontrol-servidor.ps1 reemplaza los marcadores __X__ y escribe el resultado en
# C:\ProgramData\OmniControl\config\mediamtx.yml. No editar el generado: se regenera al instalar/actualizar.

logLevel: info

# --- Autenticacion: delegada en OmniGuard (loopback) ---
authMethod: http
authHTTPAddress: http://127.0.0.1:__HTTP_PORT__/api/internal/mediamtx/auth
authHTTPExclude:
  - action: api
  - action: metrics
  - action: pprof

# --- API de control (solo loopback) ---
api: yes
apiAddress: 127.0.0.1:9997
metrics: no
pprof: no
playback: yes
playbackAddress: 127.0.0.1:9996

# --- RTSP: solo local ---
rtsp: yes
rtspAddress: 127.0.0.1:8554
rtspTransports: [tcp]

# --- Protocolos desactivados ---
rtmp: no
hls: no
srt: no
moq: no

# --- WebRTC (WHEP) ---
webrtc: yes
webrtcAddress: :8889
webrtcAllowOrigins: ["app://omnicontrol"]
webrtcLocalUDPAddress: :8189
webrtcLocalTCPAddress: :8189
webrtcAdditionalHosts: [__LAN_HOSTS__]

# --- Grabacion: cada camara activa la suya por la API (record + retencion). fMP4 en segmentos de 10 min. ---
pathDefaults:
  recordPath: __RECORD_DIR__/%path/%Y-%m-%d_%H-%M-%S-%f
  recordFormat: fmp4
  recordPartDuration: 1s
  recordSegmentDuration: 10m
  # Retención por defecto 0 = no borrar (MediaMTX usaría 1d y eliminaría el historial de las paths sin grabación).
  # Cada cámara recibe su retención por la API.
  recordDeleteAfter: 0s
