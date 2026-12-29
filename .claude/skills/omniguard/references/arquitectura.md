# Arquitectura

Contenido: carpetas · piezas en marcha · puertos · API · base de datos · interfaz · video · MQTT · telefonía · datos en disco · pruebas y simuladores

## Carpetas (`omnicontrol/`)

| Carpeta | Qué es |
|---|---|
| `server/` | Servidor Node 22 (ESM), Express 5, better-sqlite3, Socket.IO, Aedes (MQTT). Arranque en `src/index.js` |
| `client/` | Consola web (React + Vite). Es una envoltura fina: casi todo viene de `shared/` |
| `shared/` | Interfaz común de web y escritorio, alias Vite `@shared` |
| `desktop/` | Electron. `main/*.cjs` proceso principal (servidor, NFC, impresión, Asterisk); `src/` ingreso y configuración del servidor |
| `nvr-agent/` | Agente de los nodos NVR (puerto 9810, pedidos firmados) |
| `packaging/` | Compilación de instaladores; `recursos/omnicontrol-servidor.ps1` instala y mantiene los servicios de Windows |
| `deploy/`, `deploy-nvr/` | Instalación en Linux, servicios systemd, endurecimiento de la Raspberry (`deploy/seguridad/`) |
| `sitio/` | Página web pública y buzón privado. Independiente del producto, sin dependencias npm |
| `tools/` | Simuladores, Asterisk, mini aplicación de licencias, datos de prueba |
| `brand/`, `docs/` | Marca, manuales, planes, auditoría, formato de licencias |
| `_pendiente/` | Trabajo pausado (BioStar X). Fuera de instaladores y pruebas |

## Piezas en marcha

- **Servidor OmniGuard**: API, consola web, broker MQTT, intermediarios de video (`/api/video/whep`) y SIP (`/sip`).
- **MediaMTX 1.22.1**: recibe RTSP de las cámaras, entrega WebRTC (WHEP) y graba.
- **FFmpeg**: convierte H.265 o MJPEG cuando el visor no los admite.
- **Asterisk**: telefonía. En Windows vive en una distribución WSL (`OmniGuard-Asterisk`); en Linux, en el mismo equipo o en otro.

## Puertos

| Puerto | Uso |
|---|---|
| 80 / 443 | Consola instalada. Alternativa HTTPS: 3443 |
| 3000 | Compatibilidad: escritorios anteriores, nodos NVR, MediaMTX y desarrollo. Debe seguir abierto |
| 1883 / 8883 | MQTT TCP / WebSocket (sin TLS) |
| 8889, 8189 TCP y UDP | WebRTC de MediaMTX |
| 9997, 9996, 8554 | API, reproducción y RTSP de MediaMTX, solo locales |
| 5060 UDP, 8089, RTP | Asterisk |
| 9810 | Agente NVR |
| 3842 / 8081 | Página web / buzón privado (solo red local) |

En la Raspberry un puerto nuevo o una subred de cámaras nueva se agrega también en `/etc/nftables.conf`.

## API

Orden en `server/src/index.js`: control de origen → rutas internas, reproducción con boleto, certificado y `auth` → sesión →
cambio de contraseña obligatorio → segundo factor → licencia requerida → licencia de solo lectura → módulo activo → routers.

- Dos formas de autenticar: cookie (web) y token Bearer (escritorio). Con cabecera `Authorization` solo cuenta el token.
- Códigos útiles al diagnosticar: `PASSWORD_CHANGE_REQUIRED`, `LICENSE_REQUIRED`, `LICENSE_EXPIRED`, `MODULE_DISABLED`.
- Socket.IO con salas `read:<módulo>`; `config:changed` refresca las pantallas mediante `useConfigSync`.
- Un servicio que necesite rutas o el broker usa importación dinámica o `bus.js`, para no crear ciclos.

## Base de datos

SQLite, un archivo (`omnicontrol.db`). `migrate()` corre en cada arranque y es repetible. `meta` guarda ajustes y marcas de
migraciones. Antes de una actualización el servidor deja una copia en `<datos>/pre-actualizacion/` (las 3 últimas).

El secreto (`.secret`) descifra contraseñas de cámaras, claves NVR, SIP y DESFire: **sin él la base sola no sirve**.
El respaldo `.ogbak` lo incluye, junto con fotos, planos, audios, licencia y certificados; no incluye grabaciones.

## Interfaz

- `shared/shell/`: marco, pestañas (`tabs.mjs`), inicio, registro de pantallas (`views.jsx`) y bloqueo por licencia.
- `shared/pages/*Task.jsx` configuración; `shared/pages/ops/` operación; `shared/phone/` teléfono.
- `shared/styles.css` y `ops.css`: estilos con variables. Los fondos de diálogos usan `var(--solid)`; un fondo translúcido ya
  dejó textos ilegibles.
- Lógica probable sin navegador en archivos `.mjs`, que las pruebas del servidor importan directamente.
- La paleta es fija por compilación: `OMNIGUARD_PALETTE=red|blue`.
- Exclusivo del escritorio: lector PC/SC (`desktop/main/nfc-helper.ps1`), impresión y asistente de Asterisk en el PC servidor.

## Video

- Cada cámara es una ruta `cam<id>` en MediaMTX; el servidor la sincroniza al guardar, al arrancar y cada 60 s.
- Orden al reproducir: calidad pedida → la otra calidad → otro perfil H.264 de la cámara (`altStream.js`) → conversión con FFmpeg.
- La cámara puede mentir sobre su códec por ONVIF: se confirma con RTSP DESCRIBE.
- Que ONVIF responda no prueba la contraseña; la valida RTSP.
- **Siempre se envía la retención** (`recordDeleteAfter`), grabe o no la cámara: sin ella MediaMTX aplica 1 día y borra el
  historial. Fue un fallo real de la 1.21.0.

## MQTT

`omnicontrol/devices/{id}/` + `health`, `info`, `events`, `nfc/resp` (publica el dispositivo) y `commands`, `nfc/cmd` (publica el
servidor). Cada dispositivo solo accede a lo suyo. Sin `health` durante 30 s pasa a sin conexión. Formatos completos en
`README.md`, sección «Dispositivos y MQTT». Es el contrato con el firmware: un cambio incompatible deja equipos fuera.

## Telefonía

ARI (`services/telephony/ariClient.js`), alta de extensiones SIP (`provisioning.js`), megafonía solo WAV, softphone web con JsSIP
a través de `/sip`. Requiere HTTPS en la web por el micrófono. La huella del certificado puede venir como `AB:CD…` o en
hexadecimal corrido: hay que normalizar antes de comparar.

## Datos en disco

| Instalación | Datos |
|---|---|
| Windows | `C:\ProgramData\OmniControl` (protegida; servicios con LocalService) |
| Linux | `~/omnicontrol/server/data` |
| Escritorio | `%APPDATA%\OmniControl` (token cifrado con DPAPI). Para probar: `OMNICONTROL_USER_DATA=<carpeta>` o abrirá el perfil real |

## Pruebas y simuladores

- `server/test/`: `_servidor-con-licencia.mjs` arranca un servidor real con licencia de prueba; los puertos se piden libres.
- `tools/access-sim` (interfaz en 8098): lectores, controladoras y tarjetas DESFire virtuales.
- `tools/onvif-sim` (8099): cámaras ONVIF con video; `scripts/yoosee.mjs` imita las cámaras Yoosee.
- Si el usuario tiene sus simuladores abiertos, use otra copia con otros puertos y otra carpeta de datos.
