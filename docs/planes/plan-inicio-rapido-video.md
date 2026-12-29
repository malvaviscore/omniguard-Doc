# Plan: inicio más rápido del video en vivo

Fecha: 2026-12-20.

## Mediciones

Medido en la PC del usuario (i5-1135G7) con el simulador ONVIF y una copia de prueba de OmniGuard en el puerto 3927.

| Tramo | Tiempo |
|---|---|
| Ticket de OmniGuard (`/live`) | 10–20 ms |
| Direcciones ICE del navegador | 0,15–0,2 s |
| Respuesta WHEP de MediaMTX, cámara "a demanda" (incluye conectarse a la cámara) | 1,6–3,4 s |
| Respuesta WHEP de MediaMTX, cámara ya conectada | 0,8–1,5 s |
| Espera del primer fotograma completo (GOP del simulador: 2 s) | 0,5–2 s |
| **Doble clic → "En vivo" en la grilla** | **≈ 4,2 s** |

- **CPU del equipo al 96 %.** Los 3 ffmpeg del simulador ocupan ≈ 50–60 % porque recodifican en vivo, con "Forzar recodificación" (uno de los videos es 1080p).
- Con el CPU saturado se atrasa todo: el simulador, MediaMTX, la decodificación y la app. Esta es la causa más probable de los más de 10 s que ve el usuario.
- **Causa anterior, ya corregida:** las cámaras apuntaban a la IP vieja 192.168.1.8. Cada intento esperaba los 10 s de `sourceOnDemandStartTimeout` y fallaba.

## Cambios

### A. Simulador ONVIF (`tools/onvif-sim`)

1. **Conversión previa en vez de recodificar en vivo.**
   - Si el video necesita recodificarse (o tiene "Forzar recodificación"), se convierte **una sola vez** a H.264 Main sin B-frames. Se generan dos archivos en `data/cache/`: principal y SD 640 px.
   - La clave del archivo depende del contenido del video y de los ajustes.
   - Luego ambos streams se publican con `-c copy`: el consumo de CPU pasa de ≈ 15–25 % por cámara a ≈ 0,5 %.
   - La tarjeta muestra "Preparando video… NN %" mientras convierte.
2. **GOP de 1 s** en principal y SD: el primer fotograma llega antes.
3. Si la conversión falla, sigue el modo actual (recodificar en vivo) y lo indica en la tarjeta.

### B. OmniGuard (servidor y app)

1. **SD siempre conectado.**
   - Los paths `cam<id>s` se configuran con `sourceOnDemand: false`, en el servidor local y en los NVR. La cámara queda conectada y se ahorra la conexión RTSP al abrir.
   - Se agrega el ajuste en **Video → Ajustes**: "Inicio rápido (mantener la calidad SD conectada)", activado por defecto.
   - Las cámaras que graban ya quedan conectadas.
2. **Última imagen mientras conecta.**
   - Al cerrar o cambiar una celda se guarda en memoria una captura del último fotograma (JPEG pequeño, por cámara).
   - Al volver a abrir esa cámara, se muestra al instante atenuada, con "Conectando…", hasta que llega el video.
3. **Primera conexión siempre en SD.** El cambio a HD ocurre después, sin parpadeo (ya existe). Así no se abre primero HD cuando la grilla lo pide.
4. **Direcciones ICE de MediaMTX.**
   - Plantilla con `webrtcIPsFromInterfacesExcludeList` para adaptadores virtuales y desconectados (VMware, vEthernet/WSL, Bluetooth).
   - Se anuncian menos candidatos inútiles a los puestos, que así no prueban caminos que no sirven.
5. **Mensaje con la etapa.** "Conectando con la cámara…" y "Esperando imagen…". Si pasan más de 8 s, se agrega "la cámara tarda en responder" para diferenciarlo de un problema de la app.

## Resultado esperado

- Con el CPU normal: de ≈ 4 s a **≈ 1,5–2,5 s** la primera vez, y **al instante** con la última imagen al volver a abrir.
- El simulador deja de saturar el equipo.

## Pruebas

- Repetir la medición de "doble clic → En vivo" en la copia de prueba (3927), antes y después, con las 3 cámaras.
- CPU del simulador antes y después.
- Pruebas del servidor: configuración de paths SD con y sin el ajuste; las que graban no cambian.
- Web en el preview y escritorio en la copia de prueba.

## Orden

El simulador se puede hacer ya: no toca archivos del NVR. Los cambios de la app se hacen después de que termine la implementación del NVR, para no pisar `mediamtx.js` ni `VideoCell.jsx`, y salen en la misma versión 1.21.0.
