# 1.25.6 — Stream compatible automático y cámaras MJPEG (error 400 «the stream doesn't contain any supported codec»)

Estado: implementada, probada (492 pruebas) y armada en Azul y Rojo el 2026-12-24. Azul instalada en la PC principal el mismo día; Rojo pendiente en el Windows Server.

## Error 400
- Causa: LA SERENA entrega un formato que WebRTC no transporta (reproducido con MJPEG guardado como H.264). MediaMTX responde 400 y la celda lo trataba como falla pasajera, sin pedir la versión convertida.
- Corrección: `noWebrtcCodec` en `shared/components/whep.js`; ese 400 cuenta como códec no soportado.

## Búsqueda de un stream compatible
Orden en la celda: calidad pedida → la otra calidad → **otro perfil de la misma cámara en H.264** → convertido con FFmpeg.
- `server/src/services/altStream.js`: revisa los perfiles guardados que no son los elegidos (hasta 6), comprueba el códec real contra la cámara (RTSP DESCRIBE; por ONVIF muchas dicen H.264 aunque envíen otro), elige la resolución más cercana y crea la ruta `cam<id>a` / `cam<id>sa` a demanda. Recuerda el resultado 10 min (2 min si no encontró).
- `/live?compat=1&alt=1`: devuelve `alternative: <nombre>`. Si se pidió HD y el alternativo tiene menos de la mitad de los píxeles, se convierte la HD y el alternativo queda de respaldo.
- Si el alternativo tampoco se ve, la celda pide directamente el convertido. La celda muestra «Stream alternativo».
- No cambia los perfiles elegidos ni lo que se graba. Al detectar una cámara no se asignan MJPEG/MPEG-4 si hay otro stream (una elección expresa se respeta).
- Cámaras de un nodo NVR: no buscan alternativo (el agente solo publica las dos calidades); pasan a la conversión.

## Prioridad de FFmpeg
- Las conversiones en vivo corrían con prioridad baja; con el procesador al 100 % no arrancaban nunca («La conversión del video no arrancó a tiempo»). Ahora usan prioridad normal; protege el cupo de conversiones.

## Probado con video simulado
- HD H.265 + SD MJPEG + perfil que miente + tercer perfil H.264, visor sin H.265: usa el tercero sin convertir. HD a pedido: convertida en 4,9 s, y vuelve al alternativo al pedir SD.
- MJPEG sin alternativa: convertida en 2,8 s; grabación convertida reproducida.
- Sin verificar: qué formatos entrega de verdad la Bosch y si tiene un perfil H.264.
