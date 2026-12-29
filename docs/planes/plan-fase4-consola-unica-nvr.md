# Plan Fase 4: consola única y nodos NVR

Fecha: 2026-12-20 · Base: OmniGuard 1.19.1

## Objetivo

1. **Consola única:** la web y la aplicación de escritorio hacen exactamente lo mismo (operación, video, alarmas, protocolos, llamadas y configuración). Ninguna tarea depende de un PC concreto.
2. **Grabación y nodos NVR:** OmniGuard graba las cámaras. Cada cámara se asigna a un nodo NVR (el servidor de video local o un servidor aparte), que la graba en sus discos con la retención configurada y entrega en vivo y reproducción.

La escala del núcleo (PostgreSQL, MQTT externo, varios núcleos) queda para una fase posterior y no forma parte de este plan.

## Situación actual (1.19.1)

| Tema | Hoy |
|---|---|
| Páginas compartidas | Configuración: dispositivos, usuarios, auditoría, video, alarmas, protocolos, automatizaciones, mapas (editor), acreditaciones, lector, informes, licencia. |
| Solo escritorio | Inicio de operación, Monitor, Alarmas activas, vista de alarma, Protocolos en curso, Video en vivo (cuadrícula), Control de acceso, Mapas en vivo, Llamadas, Operadores, Contraseñas de operadores, avisos globales (sonidos, solicitudes de propiedad, escalamientos), softphone, barra superior de operador. |
| Solo web | Telefonía (configuración), Control de acceso antiguo (`client/src/pages/AccessTask.jsx`). |
| Navegación | Escritorio: pestañas. Web: rutas con página de inicio de mosaicos. Ambas usan `useNav()`. |
| Autenticación | Web: cookie `omnicontrol.sid` (8 h). Escritorio: token Bearer (30 días). `shared/apiClient.js` ya soporta las dos. |
| Video en la web | Bloqueado: MediaMTX solo acepta el origen `app://omnicontrol` (CORS), el WHEP es `http://:8889` (contenido mixto si la web va por HTTPS) y el reproductor (`VideoCell`, `whep.js`) vive en `desktop/`. |
| Softphone en la web | Bloqueado: el micrófono exige HTTPS, y el WSS de Asterisk usa un certificado autofirmado que hoy acepta Electron fijando la huella. |
| Grabación | No existe. Las cámaras se abren bajo demanda (`sourceOnDemand: true`); `playback: no`. |
| Validación de video | `/api/internal/mediamtx/auth` solo acepta llamadas desde el mismo equipo. Un MediaMTX en otro servidor no puede validar tickets. |
| Encoder DESFire | Solo escritorio (PC/SC con `winscard.dll`). Un navegador no puede acceder a PC/SC. |

## Decisiones de diseño (recomendadas)

1. **Un solo shell con pestañas en ambos.** La web adopta el shell del escritorio (barra superior de operador, pestañas, inicio por permisos). En la web la pestaña activa se refleja en la URL (`/#/alarma/12`, `/#/video`) para poder recargar y compartir enlaces.
2. **Un solo código de interfaz.** Las páginas y componentes del escritorio pasan a `shared/`. `client/` y `desktop/` quedan como "anfitriones" finos: cada uno aporta su cliente de API, su login y un adaptador de plataforma (`shared/platform.js`) que indica qué hay disponible (`nfcPcsc`, `printPdf`, `sipPinning`, `openExternal`).
3. **El servidor hace de intermediario para la señalización** (pequeño volumen, mismo origen):
   - WHEP en vivo: `POST /api/video/whep/:path` reenvía la oferta SDP al MediaMTX del nodo de la cámara. El video sigue yendo directo del nodo al puesto por UDP 8189. Esto elimina el CORS y el contenido mixto.
   - SIP del softphone: `wss://<servidor>/sip` reenvía al WSS de Asterisk, fijando la huella en el servidor. El navegador solo necesita confiar en el certificado de OmniGuard.
4. **HTTPS integrado en el servidor** (necesario para micrófono, notificaciones y uso fuera de la LAN): el instalador genera una CA local de OmniGuard y un certificado para el nombre y las IP del servidor. HTTPS en el puerto 3443 y HTTP 3000 se mantiene para compatibilidad. La CA se distribuye a los puestos (instalador del cliente, o GPO). También se puede cargar un certificado propio de la empresa.
5. **El encoder DESFire sigue siendo exclusivo del escritorio.** En la web la grabación de tarjetas se hace con los lectores en línea (ya soportado por `nfc:op`). Es la única diferencia aceptada, junto con el PDF directo (la web usa imprimir del navegador).
6. **El NVR local es un nodo más.** La migración crea el nodo "NVR local" con el MediaMTX actual y le asigna todas las cámaras: las instalaciones existentes siguen funcionando igual.
7. **Grabación con MediaMTX** (`record: yes`, formato fMP4, segmentos de 10 min, `recordDeleteAfter` según la retención). Reproducción con el servidor de playback de MediaMTX (`/list` y `/get`), validado con el mismo ticket HMAC (acción `playback`).

## Fases

Cada fase es una versión instalable, con pruebas y los dos instaladores (Rojo y Azul).

### F4.1 Consola única: shell y operación en la web (1.20.0)

**Interfaz**
- Mover a `shared/`: `VideoCell`, `whep.js`, `PtzContextMenu`, `hooks.jsx` (dispositivos en vivo), `ManualTrigger`, `OperatorControl`, `ConnectionIndicator`, `AlarmNotifier`, `OperatorSignals`, `ProtocolToasts`/`AlarmAutoOpen` y las páginas Monitor, Alarms, AlarmView, Incidents, VideoLive, AccessControl, MapsLive, Operators, OperatorPasswords y Home.
- Shell compartido `shared/shell/` (topbar, pestañas, inicio). `client/src/App.jsx` y `desktop/src/App.jsx` pasan a montar ese shell.
- Contrato común de `useAuth` (usuario, permisos, cerrar sesión, expiración) implementado por cada anfitrión.
- Telefonía (configuración) también en el escritorio. Se retira `client/src/pages/AccessTask.jsx` (lo reemplaza AccessControl).
- Botón "Cambiar contraseña" en la web.
- Sonidos de alarma en la web: al iniciar sesión se activa el audio (requisito de los navegadores) y se avisa si quedó bloqueado.

**Servidor**
- `POST /api/video/whep/:path` y `DELETE /api/video/whep/:path/:session`: validan sesión o token y permiso `video:read`, y reenvían a MediaMTX. `GET /api/video/cameras/:id/live` devuelve la URL del intermediario.
- `webrtcAdditionalHosts` ya incluye las IP de la LAN; sin cambios en ICE.

**Criterio de aceptación:** un operador abre `http://<servidor>:3000` en cualquier PC y puede atender alarmas, ver la cuadrícula de video, abrir puertas en el mapa y ejecutar protocolos igual que en el escritorio. El escritorio sigue funcionando sin cambios visibles.

### F4.2 HTTPS integrado, softphone y avisos en la web (1.21.0)

- Generación de CA y certificado al instalar (Windows y Linux), renovación y carga de certificado propio desde **Licencia/Sistema**.
- Servidor HTTPS 3443; cookie `secure`; redirección opcional de 3000 a 3443 (desactivada por defecto para no romper puestos existentes).
- Intermediario `wss://<servidor>/sip` hacia Asterisk con la huella fijada en el servidor; `/api/me/sip` devuelve esa URL a la web. El escritorio puede seguir con su conexión directa.
- `PhoneProvider` y `CallPopups` en `shared/` con el adaptador de plataforma (pinning solo en escritorio).
- Notificaciones del sistema (API Notification) para alarmas cuando la pestaña no está visible, en web y escritorio.
- Instalador del cliente: importa la CA de OmniGuard en el almacén de Windows del puesto.

**Criterio de aceptación:** desde un navegador en `https://<servidor>:3443`, sin avisos de certificado en un puesto con la CA instalada, el operador recibe y contesta llamadas de intercomunicadores, abre la puerta y recibe notificaciones de alarma.

### F4.3 Grabación y reproducción en el NVR local (1.22.0)

**Datos**
- Tabla `nvr_nodes` (id, nombre, `api_url`, `media_url`, `playback_url`, credenciales cifradas, clave de nodo, ruta de grabación, capacidad máxima, estado, disco total/libre, versión, `is_local`).
- `cameras`: `nvr_id`, `record_mode` (`off` | `continuous`), `retention_days`, `record_quality` (`main` | `sub`).
- `camera_nvr_history` (cámara, nodo, desde, hasta) para saber a qué nodo pedir la reproducción de cada tramo.
- Migración: nodo "NVR local" con la configuración actual; todas las cámaras asignadas a él con grabación desactivada.

**Servidor**
- `mediamtx.js` por nodo: cliente con URL y credenciales del nodo; la configuración de cada path agrega `record`, `recordPath` (`<ruta del nodo>/%path/%Y-%m-%d_%H-%M-%S-%f`), `recordFormat: fmp4`, `recordSegmentDuration: 10m`, `recordDeleteAfter: <días×24>h`, y `sourceOnDemand: false` cuando graba (la cámara queda conectada siempre).
- Plantilla MediaMTX: `playback: yes`, `playbackAddress: 127.0.0.1:9996` en el NVR local (el servidor hace de intermediario para la reproducción local).
- Auth interna: acción `playback` con ticket y permiso nuevo `video:playback` (privilegio *Ver grabaciones*, por defecto Administrador y Supervisor).
- API: `GET /api/video/cameras/:id/recordings?from&to` (tramos disponibles, consultando el `/list` del nodo según el historial), `GET /api/video/cameras/:id/playback?start&duration` (devuelve URL firmada), `GET .../clip?start&duration` (descarga MP4 auditada).
- Salud: espacio en disco de la ruta de grabación (local: `fs.statfs`), alarma técnica "Disco de grabación casi lleno" (90 %) y "Cámara sin grabar" (path con grabación activa y sin datos).
- Auditoría: ver grabación y descargar clip.

**Interfaz**
- Cámara: pestaña **Grabación** (modo, retención en días, calidad).
- Video: nueva vista **Reproducción** con línea de tiempo por cámara (tramos grabados), selector de fecha y hora, velocidad 1x/2x/4x, descarga de clip. También desde la vista de alarma ("ver lo ocurrido 30 s antes").
- Exportación de incidentes: opción de adjuntar el clip de la cámara asociada.

**Instalador:** carpeta de grabaciones configurable (por defecto `C:\ProgramData\OmniControl\recordings`; se recomienda otro disco). Permiso de escritura para el servicio.

**Criterio de aceptación:** con 32 cámaras grabando en un SSD, se reproduce cualquier momento de los últimos N días desde web y escritorio, se descarga un clip MP4 y los segmentos más antiguos se borran solos al vencer la retención.

### F4.4 Nodos NVR remotos (1.23.0)

**Paquete "Nodo NVR"**
- Windows: nuevo modo del instalador **Solo NVR** (MediaMTX + agente como servicios, firewall 8889/8189/9996 + puerto del agente). Linux: `deploy/instalar-nvr-linux.sh` con systemd.
- Agente NVR (Node, muy pequeño): informa versión, CPU, disco y estado; aplica la configuración base de MediaMTX; autentica al núcleo con la clave del nodo.
- MediaMTX del nodo: API y playback en la LAN con autenticación; `authHTTPAddress` apunta al núcleo (`http(s)://<núcleo>/api/internal/mediamtx/auth?node=<id>&key=<clave>`).

**Núcleo**
- Alta de nodo en **Video → Nodos NVR** (URL, clave de emparejamiento generada en el nodo), prueba de conexión, capacidad máxima, ruta de grabación.
- `internal/mediamtx/auth` acepta llamadas de nodos registrados (IP y clave del nodo), además del equipo local.
- Asignación de cámaras a nodos (individual o masiva por grupo), aviso al superar la capacidad, reasignación (cierra el tramo en `camera_nvr_history`; las grabaciones anteriores quedan en el nodo viejo y se siguen pudiendo ver).
- En vivo: el intermediario WHEP reenvía al nodo de la cámara; el video va directo del nodo al puesto.
- Reproducción: el puesto pide al núcleo una URL firmada del playback del nodo (con CORS y, si hay HTTPS, certificado emitido por la CA de OmniGuard para el nodo).
- Alarmas técnicas: nodo desconectado, disco casi lleno, nodo sobre capacidad, cámaras del nodo caídas.
- Sincronización por nodo en paralelo (hoy es secuencial cada 60 s) y paginada para miles de paths.

**Criterio de aceptación:** un núcleo y dos nodos NVR (uno Windows y uno Linux) con cámaras repartidas; en vivo y reproducción funcionan igual desde web y escritorio; al apagar un nodo se genera la alarma técnica y sus cámaras aparecen como no disponibles.

## Pruebas

- Servidor: pruebas unitarias con MediaMTX simulado (como `phase3b.test.js` con el ARI falso): sincronización por nodo, configuración de grabación, auth `read`/`playback`/nodo, historial de asignaciones, intermediario WHEP.
- Integración real en este PC: MediaMTX en puertos alternativos con cámaras simuladas (ffmpeg, como la prueba de capacidad) grabando en el scratchpad; reproducción y descarga de clip.
- Interfaz: web en el preview y escritorio con Edge por CDP, ambos con el mismo flujo (alarma → vista de alarma → video → reproducción).
- Carga: 100 cámaras grabando en un nodo, medición de CPU, disco y memoria.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Mover muchas páginas a `shared/` rompe el escritorio | Se hace por bloques, con el escritorio compilando y probado en cada bloque. |
| Autoplay de sonidos bloqueado en navegadores | Activación al iniciar sesión y aviso visible si el audio está bloqueado. |
| Certificados en los puestos | CA importada por el instalador del cliente; opción de certificado propio de la empresa. |
| Grabar exige cámaras conectadas siempre | Cifras de capacidad medidas (≈150 cámaras por equipo de gama media); aviso de capacidad por nodo. |
| Disco del sistema lleno por grabaciones | Ruta de grabación configurable, alarma al 90 % y retención obligatoria. |
| Códec H.265 en navegadores | Se mantiene H.264 recomendado; la grabación guarda el códec original. |

## Decisiones del usuario (2026-12-20)

1. Pestañas en web y escritorio. ✔
2. El encoder DESFire queda solo en el escritorio. ✔
3. HTTPS con CA propia de OmniGuard, con opción de cargar el certificado de la empresa. ✔
4. Orden F4.1 → F4.2 → F4.3 → F4.4. ✔
5. Pendiente para F4.3: retención por defecto (propuesta 15 días) y quién ve grabaciones (propuesta Administrador y Supervisor).
