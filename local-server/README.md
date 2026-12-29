# OmniGuard - servidor local para Windows

Corre OmniGuard completo en esta PC: el mismo código de `..\server` y la interfaz compilada de `..\client\dist` (no se copia nada), más MediaMTX para el video. Sirve para probar, desarrollar o usar OmniGuard sin la Raspberry.

## Requisitos

- Windows 10/11 x64 con Windows PowerShell 5.1 (viene con el sistema).
- Node.js 22 LTS (https://nodejs.org o `winget install OpenJS.NodeJS --version 22.14.0`). Otra versión mayor no se acepta.
- Dependencias del server instaladas (`server\node_modules`). Si faltan, `iniciar` ejecuta `npm ci --omit=dev` solo.
- `client\dist` compilado (`cd client; npm ci; npm run build`). Si falta, la API funciona igual pero no hay interfaz web.
- MediaMTX v1.22.1: se descarga solo la primera vez a `bin\mediamtx\` (verifica SHA-256 contra `checksums.sha256` de la release y contra un hash fijado en el script).

## Primer uso

1. Doble clic en `iniciar-servidor-local.cmd` (o desde una consola: `.\iniciar-servidor-local.cmd`).
2. Al terminar muestra un resumen con las URLs. Abrí `http://localhost:3000`.
3. Ingresá con usuario `admin` y contraseña vacía. La app te obliga a elegir una contraseña nueva.
4. Para apagar: `detener-servidor-local.cmd`. Para ver el estado: `estado-servidor-local.cmd`.

Los `.cmd` hacen `pause` al final (para que se vea la salida con doble clic). Para evitarlo, definí antes `set NOPAUSE=1`. Todos aceptan parámetros, por ejemplo `iniciar-servidor-local.cmd -Port 3100`.

La base de datos local es independiente de la Raspberry: usuarios, cámaras y dispositivos se cargan de nuevo.

## Parámetros de `iniciar`

| Parámetro | Por defecto | Uso |
|---|---|---|
| `-Port` | 3000 | Web y API |
| `-MqttPort` | 1883 | MQTT TCP (ESP32) |
| `-MqttWsPort` | 8883 | MQTT por WebSocket |
| `-ApiPort` | 9997 | API de control de MediaMTX (solo loopback) |
| `-RtspPort` | 8554 | RTSP de MediaMTX (solo loopback) |
| `-WebrtcPort` | 8889 | WebRTC/WHEP (video) |
| `-IcePort` | 8189 | Medios WebRTC, TCP y UDP |
| `-DataDir` | `local-server\data` | Datos, secreto, logs |
| `-LanIp` | automática | IP LAN que se anuncia |
| `-SinMediamtx` | - | No inicia MediaMTX (sin video) |

Si cambiás `-WebrtcPort` a algo distinto de 8889, el servidor anuncia el video en `http://<IP LAN>:<puerto>`, y el video se pide a esa IP. Antes de arrancar se comprueba que los puertos estén libres; si alguno está ocupado dice cuál y qué proceso lo usa. Al detener con otro `-DataDir`, pasá el mismo `-DataDir` a `detener` y `estado`.

## App de escritorio

La app de escritorio (`..\desktop`) guarda la URL del servidor en su pantalla de primer arranque ("Servidor"): poné `http://localhost:3000` (o la IP LAN de esta PC si la app corre en otra) y usá "Probar conexión". La URL de video se puede dejar vacía: por defecto usa `http://<host del servidor>:8889`. Si cambiaste `-WebrtcPort`, completala con `http://<host>:<WebrtcPort>`. Si cambiás la URL del servidor, la app descarta la sesión guardada y pide ingresar de nuevo.

## Datos y logs

Todo queda en `local-server\data\` (o el `-DataDir` elegido):

- `omnicontrol.db`: base de datos. `.secret`: secreto de sesión propio.
- `mediamtx-local.generated.yml`: configuración generada desde `mediamtx-local.yml` (no editar el generado; editá la plantilla).
- `logs\server.log`, `server.err.log`, `mediamtx.log`, `mediamtx.err.log`.
- `run\*.pid`: procesos en ejecución.

Nota: `server\src\config.js` siempre crea una carpeta `server\data` vacía (o con el `.secret` si ya existía de antes). Con este servidor local no se usa para nada: la base y el secreto se pasan por variables de entorno a `data\`.

Para reiniciar desde cero: detené el servidor y borrá la carpeta `data\`.

## Usarlo con el simulador ONVIF

1. Iniciá el simulador (`..\tools\onvif-sim`) siguiendo su README.
2. En OmniGuard local: Video, agregar cámara, host `127.0.0.1` (o la IP LAN), puerto ONVIF, usuario y clave que muestra el simulador, y "Leer perfiles". También se puede usar "Descubrir".

No hay choque de puertos con el simulador (usa 8099 UI, 8201+ ONVIF, 8654 RTSP, 9897 API y 3702/udp; este servidor usa por defecto 3000, 1883, 8883, 9997, 8554, 8889 y 8189).

## Firewall de Windows

Solo hace falta si otros equipos de la red (ESP32 por MQTT, otra PC con la app o el navegador) se conectan a esta PC. Ejecutá en una consola de PowerShell **como administrador** (el proyecto no lo hace por vos):

```powershell
New-NetFirewallRule -DisplayName "OmniGuard web" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private
New-NetFirewallRule -DisplayName "OmniGuard MQTT" -Direction Inbound -Protocol TCP -LocalPort 1883,8883 -Action Allow -Profile Private
New-NetFirewallRule -DisplayName "OmniGuard video WebRTC" -Direction Inbound -Protocol TCP -LocalPort 8889,8189 -Action Allow -Profile Private
New-NetFirewallRule -DisplayName "OmniGuard video ICE UDP" -Direction Inbound -Protocol UDP -LocalPort 8189 -Action Allow -Profile Private
```

Para quitarlas: `Remove-NetFirewallRule -DisplayName "OmniGuard*"` (y `"OmniControl*"` si las creaste con una version anterior). Si usás otros puertos, ajustalos.

## Advertencia

No corras a la vez el servidor local y el de la Raspberry apuntando a los mismos ESP32: ambos publicarían y escucharían los mismos tópicos MQTT y los dispositivos recibirían órdenes duplicadas o contradictorias.
