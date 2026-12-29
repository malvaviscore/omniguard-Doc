# Simulador de cámaras ONVIF para OmniGuard

Simula una o varias cámaras IP ONVIF (perfil S, solo video H.264) que reproducen en bucle un archivo de video. Sirve para probar el alta de cámaras, el discovery y la grabación de OmniGuard sin hardware real. No usa dependencias npm: solo Node 22, MediaMTX y ffmpeg.

## Requisitos

- Windows con Node.js 22 o superior.
- MediaMTX v1.22.1: se descarga solo con `scripts\descargar-mediamtx.ps1` (verifica el SHA-256 contra `checksums.sha256` de la release y contra el hash fijado en el script).
- ffmpeg y ffprobe, de una de estas formas:
  - `powershell -ExecutionPolicy Bypass -File scripts\descargar-ffmpeg.ps1` (build "essentials" de gyan.dev, verifica el SHA-256 y extrae en `bin\ffmpeg\`).
  - `winget install --id Gyan.FFmpeg -e` (queda en el PATH).
  - Variable `FFMPEG_PATH` apuntando a la carpeta (o al `ffmpeg.exe`).
  El simulador busca en este orden: `FFMPEG_PATH`, `bin\ffmpeg\**\ffmpeg.exe`, PATH.

Sin ffmpeg las cámaras responden ONVIF pero no transmiten video.

## Uso

1. Ejecute `iniciar-simulador.cmd`. Descarga MediaMTX si falta, ofrece descargar ffmpeg y abre `http://localhost:8099`.
2. Opcional: `scripts\generar-video-prueba.ps1` crea `data\videos\prueba-testsrc.mp4`.
3. En la web: "Nueva cámara", elija un video (subirlo, uno ya subido o una ruta absoluta) y guarde. Luego "Iniciar".
4. Copie los datos de la tarjeta (host, puerto ONVIF, usuario, contraseña) en OmniGuard.
5. Para cerrar: Ctrl+C o cerrar la ventana. `detener-simulador.cmd` mata lo que haya quedado vivo.

Si el video es H.264 (perfil Baseline/Main/High, yuv420p, sin B-frames) se publica sin recodificar (modo `copy`). En otro caso, o con "Forzar recodificación", se usa el modo `transcode` (H.264 Main, máx. 1920 de ancho, 2500 kbps).

### Conversión previa y caché (poco CPU)

Recodificar en vivo consumía ≈ 15-25 % de CPU por cámara. Ahora el simulador convierte el video UNA sola vez y después publica con `-c copy`:

- La primera vez que se inicia una cámara (modo `transcode`, o el SubStream en modo `copy`) la tarjeta muestra "Preparando video… NN %" y la cámara empieza a transmitir sola al terminar. La conversión corre con prioridad baja y de a una por vez.
- Los archivos quedan en `data\cache\` (`<clave>.main.mkv` y `<clave>.sub.mkv`). La clave es un hash de ruta + tamaño + fecha del video + versión de ajustes: si el video cambia se vuelve a convertir; si no, el inicio es inmediato.
- Principal: H.264 Main, sin B-frames, GOP de 1 s (keyint = fps), máx. 1920 de ancho, ~2500 kbps. Sub: máx. 640 px de ancho, 15 fps, ~600 kbps, GOP de 1 s, sin B-frames. Audio en Opus. El GOP de 1 s hace que el primer fotograma llegue antes. En modo `copy` el principal conserva el GOP del original.
- Al arrancar el simulador se borra de `data\cache\` lo que ninguna cámara usa. Se puede borrar la carpeta a mano sin riesgo (se regenera).
- Si la conversión falla (o la cámara tiene PTZ simulado, que dibuja la posición en vivo) se recodifica en vivo como antes, y la tarjeta lo indica.
- Medido (1 cámara 1080p con B-frames en `transcode` + 1 en `copy`): ≈ 2-4 % de un núcleo por proceso ffmpeg con caché, contra ≈ 100 % de un núcleo recodificando en vivo.

Cada cámara publica DOS streams desde un único proceso ffmpeg (dos entradas en bucle, todo en `copy`):

| Perfil ONVIF | Ruta RTSP | Contenido |
|---|---|---|
| `profile_1` MainStream (`vec_1`) | `sim<id>` | resolución real (copy o archivo convertido) |
| `profile_2` SubStream (`vec_2`) | `sim<id>_sub` | máx. 640 px de ancho (aspecto conservado), H.264 Main, 15 fps, ~600 kbps, GOP 1 s, sin B-frames (archivo cacheado) |

El audio (si hay) va en Opus en ambas. Con dos perfiles OmniGuard usa el SubStream para las celdas chicas de la grilla y el MainStream para celdas grandes / pantalla completa. Las credenciales de lectura son las mismas para las dos rutas.

Las cámaras que estaban iniciadas al cerrar arrancan solas la próxima vez. Una cámara detenida no responde ONVIF.

## Cómo agregarla en OmniGuard

- Servidor en la Raspberry (192.168.1.11): host = IP LAN de esta PC (la que muestra la tarjeta), puerto = puerto ONVIF de la cámara (8201 en adelante), usuario y contraseña de la tarjeta.
- Servidor local en la misma PC: host `127.0.0.1` o la IP LAN, mismo puerto y credenciales.
- Discovery: "Buscar cámaras" debería encontrarla por WS-Discovery si están en la misma subred; si no, agréguela a mano.

La URL RTSP que se anuncia no lleva credenciales: OmniGuard las inserta al armar la URL.

## Modo Yoosee (independiente)

`scripts/yoosee.mjs` imita una cámara Yoosee y no toca el simulador principal ni `data\`: corta la conexión en `GetSystemDateAndTime`, `GetNodes` y `GetPresets`; anuncia direcciones de servicio cruzadas y una con otra IP; responde sin contraseña por ONVIF (perfiles `IPCProfilesToken0/1`); y sirve `/onvif1` (2304x1296) y `/onvif2` (640x360), H.264 Baseline + G.711 A-law, con usuario y contraseña (Digest). `ContinuousMove` y `Stop` se imprimen en la consola. Usa el MediaMTX de `bin\` y, si hay ffmpeg, publica un patrón de prueba (sin ffmpeg no hay video).

```powershell
$env:YOOSEE_SIM_CLAVE = 'una-clave-de-prueba'
node scripts\yoosee.mjs --transporte udp
```

| Opción | Por defecto |
|---|---|
| `--host` | `127.0.0.1` |
| `--puerto-onvif` | `5000` |
| `--puerto-rtsp` | `554` (RTP/RTCP UDP en los dos puertos pares siguientes a partir de RTSP+10) |
| `--usuario` | `admin` |
| `--transporte` | `ambos` (`udp`, `tcp` o `ambos`) |

La contraseña solo se toma de `YOOSEE_SIM_CLAVE`. No responde WS-Discovery: agréguela por IP. Se cierra con Ctrl+C.

## Puertos

| Servicio | Puerto | Alcance |
|---|---|---|
| UI web (`SIM_UI_PORT` para cambiarlo) | 8099 TCP | solo localhost |
| ONVIF (una cámara por puerto) | 8201 en adelante TCP | red |
| RTSP (MediaMTX propio) | 8654 TCP | red |
| WS-Discovery | 3702 UDP (multicast 239.255.255.250) | red local |
| API de MediaMTX | 9897 TCP | solo localhost |

No usa los puertos del servidor de OmniGuard (3000, 3100, 1883, 8883, 8554, 8889, 8189, 9997).

## Firewall de Windows

Para que la Raspberry llegue a la PC hay que abrir estos puertos. El simulador NO toca el firewall: ejecute esto usted, en PowerShell como administrador (ajuste el rango ONVIF a la cantidad de cámaras):

```powershell
New-NetFirewallRule -DisplayName "OmniGuard Sim ONVIF" -Direction Inbound -Protocol TCP -LocalPort 8201-8230 -Action Allow -Profile Private
New-NetFirewallRule -DisplayName "OmniGuard Sim RTSP" -Direction Inbound -Protocol TCP -LocalPort 8654 -Action Allow -Profile Private
New-NetFirewallRule -DisplayName "OmniGuard Sim WS-Discovery" -Direction Inbound -Protocol UDP -LocalPort 3702 -Action Allow -Profile Private
```

Si la red de la PC está marcada como "Pública", cambie `-Profile Private` por `-Profile Any` o cambie el perfil de la red. Para quitar las reglas: `Remove-NetFirewallRule -DisplayName "OmniGuard Sim*"`.

## Datos

Todo lo generado queda en `data\` (configuración, videos subidos, miniaturas, caché de conversión `cache\`, logs, `pids.json`, `sim.pid`). El anuncio usa la IP LAN con la ruta por defecto; se puede fijar editando `settings.advertiseIp` en `data\config.json`.

## Limitaciones

- Video H.264 y, si el archivo tiene audio, la primera pista de audio recodificada a Opus 48 kHz (compatible con WebRTC). Sin PTZ ni eventos.
- Las cámaras reales suelen enviar G.711 (compatible) o AAC; AAC no se escucha por WebRTC porque MediaMTX no transcodifica.
- Dos perfiles fijos por cámara (`profile_1` y `profile_2`); el SubStream siempre sale de una conversión previa (la primera vez hay que esperar a que termine).
- Autenticación ONVIF por WS-Security UsernameToken (digest o texto); el snapshot usa HTTP Basic. Las credenciales inválidas devuelven un Fault `ter:NotAuthorized` (HTTP 400), no HTTP 401.
- No envía mensajes Hello/Bye de WS-Discovery: solo responde a los Probe. El multicast puede fallar entre subredes distintas o con aislamiento de clientes en el access point; en ese caso agregue la cámara manualmente.
- Si el puerto UDP 3702 está ocupado por otro servicio, el discovery se desactiva (se avisa en la UI) y el resto sigue funcionando.
