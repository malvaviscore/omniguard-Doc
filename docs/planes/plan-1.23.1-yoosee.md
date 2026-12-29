# Plan 1.23.1: cámaras Yoosee

Fecha: 2026-12-22. Estado: **implementado en la 1.23.1**. Va antes de la 1.24.0.

## Alcance

OmniGuard se conecta **directamente a la cámara por la red local** (ONVIF + RTSP). La cámara sigue funcionando en la app Yoosee.

No incluye:

- Iniciar sesión con la cuenta Yoosee ni usar su nube: no se encontró una API pública documentada.
- Cámaras 4G (no están en la red local) y modelos sin ONVIF/RTSP.
- Cámaras de batería o solares: suelen dormirse entre eventos, así que no sirven para grabación continua.
- Reproducir la tarjeta SD de la cámara. OmniGuard graba en su propio disco o en un NVR.

## Lo comprobado en la cámara 192.168.1.2 (sin contraseña, sin moverla)

Se vende como "Jortan", pero usa el mismo esquema que Yoosee: ONVIF en 5000, `/onvif1`, perfiles `IPCProfilesToken0/1`.

| Consulta | Resultado | Efecto en OmniGuard 1.23.0 |
|---|---|---|
| WS-Discovery | Responde, puerto 5000 | "Buscar" ya la encuentra |
| `GetSystemDateAndTime` | Cierra la conexión (4 de 4) | `findOnvifPort` cree que no hay ONVIF |
| `connect()` de la librería `onvif` | "socket hang up" | Ni detección ONVIF ni PTZ |
| `GetDeviceInformation`, `GetCapabilities`, `GetProfiles`, `GetStreamUri` | Responden, sin pedir contraseña | Se pueden usar |
| `GetCapabilities` / `GetServices` | Direcciones de servicio cruzadas; una con otra IP (192.168.1.33) | No se debe confiar en ellas |
| `GetNodes`, `GetPresets` | Cierra la conexión | Sin posiciones guardadas (presets) por ONVIF |
| Perfiles | H.264 2304×1296 y 640×360, audio G.711, con PTZ | |
| RTSP 554 | Digest, realm `HIipCamera` | La detección por rutas funciona con la clave correcta |

**No comprobado:** video y PTZ reales (hacen falta la contraseña y mover la cámara) y si acepta video por TCP. Hay reportes de cámaras Yoosee que solo entregan video por UDP, y OmniGuard fija siempre TCP.

## Cambios

### 1. Detección ONVIF tolerante (`cameraDetect.js`, `video.js`)

- `onvifAnswers`: si `GetSystemDateAndTime` corta la conexión, probar `GetDeviceInformation` y luego `GetCapabilities`. Un 401 o un Fault SOAP también cuenta como ONVIF.
- Nuevo `services/onvifLite.js`: cliente SOAP mínimo para cuando falla `connect()`. Usa `GetDeviceInformation`, `GetProfiles`, `GetStreamUri`, `ContinuousMove` y `Stop`.
  - Primero sin autenticación; si la cámara la pide, WS-Security UsernameToken Digest con la hora del servidor.
  - Usa siempre el host y puerto indicados por el usuario; ignora los XAddr. Rutas: `media_service`, `ptz_service`, `device_service`.
  - Una petición a la vez por cámara, `Connection: close`, límite de tamaño y de tiempo, texto XML escapado.
- La URI de video se reescribe con el host del usuario si la cámara anuncia otra IP.
- Como ONVIF responde sin contraseña, **detectar no prueba que la clave sea correcta**: después de ONVIF se hace un `DESCRIBE` RTSP con las credenciales. Si falla: "La cámara respondió, pero la contraseña no es correcta".

### 2. Transporte de video por cámara

- Columna `cameras.rtsp_transport` (`tcp` | `udp`), por defecto `tcp`: las cámaras actuales no cambian.
- La detección prueba el transporte de verdad: `SETUP` + `PLAY` por TCP, máximo 4 s, esperando paquetes RTP. Si responde 461, con un transporte distinto o sin paquetes, prueba UDP. Guarda el que funcione.
- `mediamtx.js`: `confOf`, `sameConf` y `nodeDescsFor` usan el valor de la cámara. Con UDP, revisar `udpReadBufferSize` para evitar pérdidas.
- `rtspAnyPort` solo si la cámara no informa sus puertos; MediaMTX advierte que reduce la seguridad.
- En modo manual y en la ficha: "Transporte: Automático / TCP / UDP".
- Agente NVR: acepta `transport` en la descripción; sin ese campo, TCP. Un nodo anterior a 1.23.1 muestra "Actualice este NVR para usar cámaras por UDP" y no se le asigna la cámara.

### 3. PTZ

- Si `connect()` falla, `ptz.js` usa `onvifLite` con el token `IPCProfilesToken0` leído de los perfiles. Se conserva la parada automática de 700 ms.
- Si la cámara no admite presets ni inicio, esos controles se ocultan con una nota, en lugar de dar error.

### 4. Interfaz (Video → agregar cámara)

- Selector "Marca": **Automática** / **Yoosee**.
- Yoosee completa usuario `admin`, ONVIF 5000 y RTSP 554, y muestra una guía breve:
  1. En la app Yoosee, abra la configuración de la cámara y busque "Conexión NVR", "Contraseña del dispositivo" o similar (el nombre cambia según la versión).
  2. Active ONVIF/RTSP si aparece y cree una contraseña de letras y números.
  3. Escriba esa contraseña aquí. No es la de su cuenta Yoosee.
  4. Reserve la IP de la cámara en el router.
- "Buscar" marca las cámaras probables como "Posible Yoosee" (puerto 5000 y perfiles `IPCProfilesToken*`).
- Mensajes específicos: puerto 554 cerrado, contraseña incorrecta, sin ONVIF/RTSP.

### 5. Simulador y pruebas

- Modo "Yoosee" en `tools/onvif-sim`: corta `GetSystemDateAndTime`, `GetNodes` y `GetPresets`, cruza los XAddr, ofrece `/onvif1` y `/onvif2`, y permite solo UDP.
- Pruebas automáticas: detección, clave mala, TCP→UDP, PTZ con parada automática, NVR antiguo y nuevo, y que las cámaras existentes no se reconfiguren al actualizar (reconfigurar corta la grabación).

## Seguridad

- La contraseña se guarda cifrada y no sale en respuestas ni registros, como hoy.
- La cámara contesta datos por ONVIF sin contraseña a cualquiera de la red. Se recomienda ponerla en una red separada y no abrir sus puertos a Internet.

## Aceptación

1. La cámara 192.168.1.2 se detecta como ONVIF en el puerto 5000, con principal, secundario y PTZ.
2. Con la contraseña puesta por el usuario: imagen en vivo, grabación y reproducción.
3. PTZ mueve y se detiene al soltar (con el usuario mirando).
4. Todas las pruebas existentes pasan y las cámaras actuales siguen igual.
