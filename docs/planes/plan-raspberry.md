# Plan — Raspberry con OmniGuard completo y la página web

Fecha: 2026-12-24. Estado: **instalación pedida por el usuario el 2026-12-24; revisada y ensayada, falta ejecutarla con su contraseña de sudo**.

## Situación
- Dirección anterior: 192.168.1.11, usuario `server`, carpeta `~/omnicontrol`. El 2026-12-24 no se vio ninguna Raspberry en la red.
- Falta saber qué tiene la tarjeta. Otro proyecto del usuario (Android TV) usa una Pi 4 de 4 GB: si es la misma, **no se graba encima sin confirmarlo**.

## Lo encontrado (2026-12-24, por SSH)
- 192.168.1.11 por Wi-Fi, Raspberry Pi 4 Model B de 2 GB, Debian 13 de 64 bits, tarjeta SD de 58 GB con 50 GB libres, 43 °C.
- OmniControl 1.0.0 en `~/omnicontrol`: 2 usuarios, 32 registros de auditoría, sin cámaras ni dispositivos. MediaMTX 1.22.1. Node 22.23.5 solo del usuario `server`.
- Debian 13 no ofrece Asterisk: se compila la 20.22.0 oficial, con suma fijada en `install-asterisk-linux.sh`.
- Ensayo con copia de la base en puertos aparte: arranca en 3 s, migra bien, 150 MB de memoria, la huella obtiene placa, disco, sistema y red.
- Corregido en los instaladores: permiso de grabación en `mediamtx.service` anterior, `brand.json` que no se copiaba, y `telephony.json` ilegible para el servicio.

## Paso 1. Revisar sin cambiar nada
Modelo, memoria, sistema (debe ser de 64 bits), espacio, tipo de disco, versión de OmniGuard instalada, datos existentes y servicios en marcha.

| Lo que se encuentre | Qué se hace |
|---|---|
| OmniGuard anterior | Copia de la base y actualización; se conservan cámaras y usuarios |
| Raspberry Pi OS sin OmniGuard | Instalación nueva |
| Otro sistema | Se propone otra tarjeta SD; no se borra nada |

## Paso 2. Qué se instala

| Pieza | Puerto | Se publica en Internet |
|---|---|---|
| OmniGuard (consola, API) | 80, 443, 3000 | No |
| MediaMTX (video y grabación) | 8889, 8189 | No |
| FFmpeg (cámaras H.265) | — | No |
| Asterisk (intercomunicadores) | 8089, 5060/5061 | No |
| Página web | 3842 | **Sí, por ngrok** |
| Bandeja de solicitudes | 8081, solo red local | No |
| ngrok | — | — |

- Node.js 22 o superior, desde su origen oficial con suma verificada.
- `install-asterisk-linux.sh` instala el paquete `asterisk` del sistema. Hay que comprobar que la versión de Raspberry Pi OS lo ofrezca; si no, se decide aparte.
- El paquete para Linux ya incluye los scripts de Asterisk (`tools/asterisk`); se ejecutan desde la carpeta extraída.

## Paso 3. Licencia de la Raspberry
Es otro equipo y necesita su propio `.lic`: se genera el `.req` allí y se emite con la mini aplicación. Será la primera prueba real de la huella en Linux (serie de la placa, identificador del sistema, placa de red y tarjeta SD).

## Paso 4. Comprobar
Servicios después de reiniciar, consola desde esta PC, una cámara en vivo y grabando, un intercomunicador si hay, web en la red local y, por último, el túnel. Temperatura y carga durante 30 minutos.

## Límites a tener presentes
- **Grabar en la tarjeta SD la desgasta**: para grabar hace falta un disco USB.
- Una Pi convierte pocas cámaras H.265 a la vez; conviene que las cámaras entreguen H.264. Se mide en el equipo real antes de dar un número.
- La aplicación de escritorio es solo de Windows. En la Raspberry se usa la consola web y el servidor.
- ESP32: no pueden atender los mismos equipos la Raspberry y esta PC a la vez, o recibirían órdenes duplicadas.

## Qué hace falta del usuario
- Encender la Raspberry conectada a la red y decir su dirección si la conoce.
- Aprobar cada instalación en el equipo y escribir allí la contraseña de administrador y la clave de ngrok.
