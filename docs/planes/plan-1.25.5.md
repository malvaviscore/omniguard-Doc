# Plan 1.25.5 — Ver cámaras H.265 en cualquier equipo

Estado: implementada y probada el 2026-12-23; instalada (Azul) en esta PC el 2026-12-23; falta la segunda instalación.

## Situación comprobada (2026-12-23)
- Con decodificador H.265 (placa gráfica) la app ya muestra H.265 directo por WebRTC: tres celdas en vivo.
- Sin él (Windows Server virtual) el navegador no lo ofrece y MediaMTX rechaza el video. No hay decodificador H.265 por software en Chromium/Electron: hay que convertir en el servidor.
- Costo medido en un i5-1135G7, 15 fps: SD 640×360 ≈ 3-6 % de un núcleo; HD 1920×1080 ≈ 40-80 %. En la máquina virtual del cliente no está medido.

## Comportamiento
1. Primero el video original. Se convierte solo si el equipo que mira no puede mostrarlo, o si dice que puede y no llega imagen tras 2 intentos.
2. Conversión a demanda: arranca al abrir la cámara, se comparte entre todos los que la miran y se apaga 10 s después del último.
3. Se graba siempre el original (calidad y espacio intactos).
4. Límite de conversiones HD simultáneas según los núcleos (mitad, mínimo 1). Al llegar al límite se muestra SD y se avisa.
5. La celda indica «Convertido». Ajuste en Video: «Convertir H.265 para los equipos que no lo admiten» (activado).

## Diseño (comprobado con MediaMTX 1.22.1 y FFmpeg 9.1)
El servidor de OmniGuard arranca y detiene FFmpeg (no `runOnDemand`): así controla el límite y usa permisos de corta duración.

### Servidor
- `config.js`: `ffmpegPath` = `FFMPEG_PATH` o `<SERVER_ROOT>/../../ffmpeg/ffmpeg.exe` si existe, o en Linux `ffmpeg` del PATH; `mediamtxRtsp` = `MEDIAMTX_RTSP` o `rtsp://127.0.0.1:8554`.
- `services/transcode.js` (nuevo). Rutas: `cam<id>c` / `cam<id>sc` (convertido) y `cam<id>n` / `cam<id>sn` (toma de un nodo NVR por WHEP).
  - `acquire(cam, quality)`: si ya está convirtiendo, comparte. Si no: comprueba ajuste, FFmpeg y cupo; crea la ruta en MediaMTX; lanza FFmpeg; espera a que esté lista (máx. 15 s). Llamadas simultáneas comparten la misma promesa.
  - Cupo: peso = píxeles / (1920×1080), entre 0,1 y 1 (la salida se limita a 1080p de alto); total = max(1, núcleos / 2). Siempre se admite la primera. HD sin cupo → SD con `limited: true`; sin SD → 503 `TRANSCODE_BUSY`.
  - Apagado: revisa cada 3 s los lectores; sin lectores 10 s (20 s de gracia al empezar) → termina FFmpeg y borra las rutas.
  - Al arrancar el servidor borra las rutas `cam*c` y `cam*n` que hayan quedado (eso corta un FFmpeg huérfano). Al cerrar, termina todos.
  - Si FFmpeg muere, se limpia; el visor vuelve a pedirla. Registro sin credenciales ni permisos (enmascarar `rtsp://***@` y `token=`).
- Permiso de trabajo: HMAC con clave propia, atado a una ruta y una acción (`publish`/`read`), 60 s. Va como clave RTSP. `internal.js` lo acepta solo desde loopback. Nadie más publica en `cam*c` ni `cam*n`.
- Orden FFmpeg: `-nostdin -fflags nobuffer -analyzeduration 1000000 -probesize 1000000 -fpsprobesize 0 -rtsp_transport tcp -i … -map 0:v:0 -map 0:a:0? -c:v libx264 -preset ultrafast -tune zerolatency -profile:v baseline -pix_fmt yuv420p -force_key_frames expr:gte(t,n_forced*1) -c:a libopus -ac 1 -b:a 32k -max_interleave_delta 200000 -f rtsp -rtsp_transport tcp …`, prioridad de proceso por debajo de lo normal.
- `GET /cameras/:id/live?compat=1` → misma respuesta con `converted: true`, `codec: 'H264'`, `limited`. Errores 503: `TRANSCODE_OFF`, `TRANSCODE_MISSING`, `TRANSCODE_BUSY`, `TRANSCODE_FAILED`. `whep.js` acepta los sufijos `c`/`sc` (siempre MediaMTX local) y `basePath` los reduce.
- Grabaciones: `GET /cameras/:id/playback?compat=1` → ticket con `x: 1`; el tramo pasa por FFmpeg a MP4 fragmentado (H.264 + AAC), sin Range, y cuenta en el cupo. La descarga no cambia.
- Ajuste `convertVideo` (activado) y, en `GET /settings`, `convertAvailable`.

### Interfaz
- `VideoCell.jsx`: original → si no se puede, la otra calidad original → convertido. HD pedida a propósito y no mostrable → HD convertida. Si el equipo dice que puede con un códec distinto de H.264 y 2 veces no llega imagen, se convierte. Insignia «Convertido» (con «SD por límite» si `limited`). Los avisos 503 se muestran tal cual.
- `Playback.jsx`: error de formato o `videoWidth === 0` → repite con `compat=1` y lo recuerda para esa cámara.
- `VideoTask.jsx`: casilla «Convertir el video que un equipo no puede mostrar (H.265)».

### Empaquetado
- `preparar-servidor.ps1`: `ffmpeg-9.1-essentials_build.zip` (GitHub GyanD/codexffmpeg, 119 467 219 bytes, SHA-256 b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd) → `ffmpeg\ffmpeg.exe` (SHA-256 ed8f66cb877087a96f5bbb40a2944f0e764f2ad8870d5cb647360d912e62bc07), `LICENSE` (GPL v3) y `README.txt` (enlace al código fuente).
- Linux: `instalar-linux.sh` avisa si falta `ffmpeg`.

## Pruebas
- Unidad: rutas, permisos, cupo, compartir, apagado, ajuste apagado, FFmpeg ausente (FFmpeg y MediaMTX simulados).
- Real: H.265 en un navegador sin H.265, dos visores = una conversión, apagado, reinicio sin procesos huérfanos, cámara de nodo, grabación reproducida y descargada.
- Suite completa e instaladores verificados.

## Resultado (2026-12-23)
- Suite 486/486. Con video H.265 real y permisos activos: directa en 0,8 s, por nodo NVR en 2,4 s, cambio a HD en 1,3 s sin parpadeo, grabaciones local y de nodo convertidas en unos 0,6 s; apagado solo y sin procesos sueltos tras un corte brusco. Un equipo con H.265 no convierte nada.
- Agregado en la revisión: `VideoCell` convierte a los 5 s si llega video y no se decodifica, y recuerda 1 h las cámaras que no se ven en su formato original.
- Límites conocidos: H.265 con cuadros B a través de un nodo NVR no se puede convertir (WebRTC no los transporta); una grabación convertida en pausa ocupa su lugar en el cupo; una celda tarda hasta unos 25 s la primera vez si el equipo dice admitir H.265 y no recibe nada.
- Sin verificar: servidor virtual del cliente (velocidad), cámara Bosch real, Linux.
