# Plan: paquete "OmniGuard NVR" y NVR en el listado de dispositivos (1.21.0)

Fecha: 2026-12-20. Adelanta la parte F4.4 del plan de Fase 4 (nodos NVR remotos) e incluye la grabación básica de F4.3.

## Objetivo

1. Un **paquete aparte** para convertir cualquier servidor Windows o Linux en un NVR de OmniGuard: graba las cámaras que le asigna el servidor central y entrega su video en vivo.
2. En **Dispositivos**, un botón **Agregar NVR**, igual en la app de Windows, la web y el servidor Linux. La página `shared/pages/DevicesTask.jsx` ya es la misma para todas, así que se hace una sola vez.

## Cómo funciona

```
Puesto (web / escritorio) ──señalización WHEP──▶ Servidor central ──▶ Agente NVR ──▶ MediaMTX del NVR
        ▲                                                                              │
        └──────────────────────── video WebRTC directo (8889/8189) ◀───────────────────┘
```

- El **servidor central** sigue guardando la configuración. Decide qué cámara va a qué NVR y le envía la configuración al NVR.
- El **NVR** tiene dos servicios:
  - **MediaMTX** graba y sirve el video.
  - El **agente NVR** es un programa Node pequeño. Recibe órdenes del central, informa estado y disco, y valida quién puede ver cada cámara.
- **Clave del nodo.** El agente la genera la primera vez que arranca y se usa para emparejar. El central firma con ella sus pedidos y los tickets de video. Así el NVR valida a los puestos sin preguntarle al central, y el video en vivo sigue funcionando aunque el central se caiga un momento.
- El **servidor actual** sigue siendo el "NVR local". Las cámaras sin NVR asignado funcionan exactamente como hoy, así que las instalaciones existentes no cambian.

## 1. Paquete "OmniGuard NVR"

**Agente NVR (`nvr-agent/`)**

Es un servidor Node, en un solo proceso y sin base de datos. Usa el puerto **9810** (configurable). Funciones:

| Método | Ruta | Qué hace |
|---|---|---|
| `GET` | `/status` | Devuelve versión, CPU, RAM, disco total y libre de la carpeta de grabación, si MediaMTX responde y cuántas cámaras graba. |
| `PUT` | `/cameras/:path` | Crea o actualiza una cámara en el MediaMTX local: fuente RTSP, grabación continua y retención. |
| `DELETE` | `/cameras/:path` | Quita una cámara. |
| `GET` | `/cameras` | Lista las cámaras con su estado, para reconciliar con el central. |
| `POST` | `/auth` | Lo llama MediaMTX para validar el ticket de lectura firmado con la clave del nodo. |
| — | `/whep/*` | Intermediario de señalización hacia el WebRTC de MediaMTX. |

- **Seguridad del agente:**
  - Cada pedido del central lleva una firma HMAC con la clave del nodo y la hora. Un pedido con más de 60 s de antigüedad se rechaza.
  - Las contraseñas de las cámaras viajan solo dentro del pedido firmado. El agente no las escribe en logs.
- **MediaMTX del nodo:**
  - La API (9997) queda solo en 127.0.0.1.
  - Grabación en fMP4, segmentos de 10 min y `recordDeleteAfter` según la retención.
  - Abre a la red solo los puertos 8889/8189 (WebRTC) y 9810 (agente).
- **Windows:** instalador `OmniGuard-NVR-Setup-<ver>.exe` (NSIS, sin Electron).
  - Servicios `OmniGuardNVRAgent` y `OmniGuardNVRMediaMTX` (WinSW, como el servidor actual).
  - Datos en `C:\ProgramData\OmniGuardNVR`.
  - La carpeta de grabación se elige al instalar; se recomienda un disco aparte.
  - Reglas de firewall para 9810, 8889 y 8189.
  - Al terminar, muestra la **clave de emparejamiento**. También queda en un acceso directo "Ver clave del NVR".
- **Linux:** `omniguard-nvr-linux-<ver>.tar.gz` con `instalar-nvr-linux.sh`.
  - Instala unidades systemd `omniguard-nvr-agent` y `omniguard-nvr-mediamtx`.
  - Opción `--grabaciones /ruta`.
  - Muestra la clave al final y se puede volver a ver con `omniguard-nvr-clave`.
- **Build:** `build-paletas.ps1` también genera los dos paquetes NVR. Se copian a `brand\OmniGuard-<Color>\instalador\` como los demás.

## 2. Servidor central

**Datos (migración idempotente, marca `nvr_nodes_v1`)**

- Tabla nueva `nvr_nodes` con estas columnas:
  - Conexión: id, nombre, host, `agent_port` (9810), `webrtc_port` (8889), clave cifrada (como las contraseñas de cámaras).
  - Configuración: capacidad máxima de cámaras, retención por defecto (15 días), ubicación, `group_id`.
  - Estado informado por el agente: status, versión, CPU, disco total y libre, `last_seen`, `last_error`.
- Tabla `cameras`, columnas nuevas:
  - `nvr_id`: vacío = servidor local, como hoy.
  - `record_mode`: `off` | `continuous`.
  - `retention_days`.
- Tabla `camera_nvr_history` (cámara, nodo, desde, hasta). Prepara la reproducción de grabaciones antiguas tras mover una cámara de NVR.

**Lógica**

- `services/nvr.js`:
  - Cliente firmado para el agente.
  - Consulta de estado cada 15 s. Tras 3 fallos el nodo pasa a `offline`; con el disco al 90 % o más pasa a `fault`.
  - Emite el mismo evento `device:status`, así que las alarmas técnicas y las automatizaciones existentes funcionan sin cambios.
- `services/mediamtx.js` sincroniza por nodo y en paralelo:
  - Las cámaras locales siguen yendo al MediaMTX local, sin cambios.
  - Las cámaras de un NVR van a su agente.
  - Al reasignar una cámara, se quita del nodo viejo y se cierra el tramo en el historial.
- Video en vivo:
  - `GET /api/video/cameras/:id/live` devuelve el ticket firmado con la clave del nodo de esa cámara.
  - El intermediario WHEP del central reenvía la señalización al agente del nodo.
  - El video va directo del NVR al puesto.

**API `/api/nvr`** (permiso del módulo `devices`; crear, editar y borrar solo Administrador)

| Método | Ruta | Qué hace |
|---|---|---|
| `GET` / `POST` / `PUT` / `DELETE` | `/api/nvr` | Lista, crea, edita y borra NVR. |
| `POST` | `/api/nvr/test` | Prueba la conexión con host, puerto y clave antes de guardar. |
| `PUT` | `/api/nvr/:id/cameras` | Asignación masiva de cámaras, con aviso si supera la capacidad. |

- Ninguna respuesta incluye la clave ni las contraseñas de las cámaras.
- La auditoría registra alta, baja, edición y asignación.

## 3. Interfaz (Dispositivos, compartida web y escritorio)

- Botón **Agregar NVR** junto a "Agregar" y "Agregar intercomunicador". El formulario pide:
  - nombre, IP o nombre del servidor, puerto (9810), clave de emparejamiento;
  - capacidad máxima, retención por defecto, ubicación y grupo.
  - El botón **Probar conexión** muestra la versión, el disco y la CPU del NVR.
- En el listado, el NVR aparece con su ícono "NVR / grabador" (ya existe). Muestra:
  - estado en línea / sin conexión;
  - cámaras asignadas sobre la capacidad (por ejemplo 42/150);
  - disco libre.
- Detalle del NVR:
  - estado, versión, CPU y barra de disco;
  - lista de cámaras asignadas;
  - **Asignar cámaras** con selección múltiple, filtro por grupo y aviso de capacidad.
- Formulario de cámara:
  - selector **Grabador**: "Servidor local" o uno de los NVR;
  - **Grabación**: desactivada o continua;
  - **Retención**: en días.
- Si un NVR está sin conexión, sus cámaras se muestran como "No disponible (NVR sin conexión)".

## 4. Reproducción de grabaciones (incluida por decisión del usuario, 2026-12-20)

**Grabación en el servidor local**
- Las cámaras sin NVR también pueden grabar.
- Plantilla `mediamtx.yml.tpl` (Windows y Linux):
  - `playback: yes` y `playbackAddress: 127.0.0.1:9996`;
  - `pathDefaults` con `recordPath` en `<datos>/recordings/%path/%Y-%m-%d_%H-%M-%S-%f`.
- `recordPath` se configura por instalación. El servicio necesita permiso de escritura en esa carpeta.

**NVR remoto**
- MediaMTX del nodo con `playback: yes` en `127.0.0.1:9996`; solo el agente lo usa.
- Agente: `GET /playback/list?path&start&end` y `GET /playback/get?path&start&duration&format=mp4`, que reenvían al playback local.
- El agente valida la firma del central. El acceso de MediaMTX a playback lo autoriza `/auth` con la acción `playback`.

**Servidor central**
- Permiso nuevo `video:playback` (privilegio *Ver grabaciones*): por defecto Administrador y Supervisor.
- Rutas:

  | Método | Ruta | Qué hace |
  |---|---|---|
  | `GET` | `/api/video/cameras/:id/recordings?from&to` | Lista los tramos grabados. Une el historial de asignaciones: pregunta a cada nodo por su tramo de tiempo. |
  | `GET` | `/api/video/cameras/:id/playback?start&duration` | Devuelve una URL del central con un ticket corto (5 min). |
  | `GET` | `/api/video/playback/:ticket` | Hace streaming del MP4 desde el nodo correspondiente, con soporte de Range para adelantar. Así el puesto no necesita llegar al NVR ni configurar CORS o certificados. |
  | `GET` | `/api/video/cameras/:id/clip?start&duration` | Descarga el MP4. Máximo 30 min. Queda auditada. |

- Auditoría: "Vio grabación" y "Descargó clip".

**Interfaz (compartida web y escritorio)**
- Vista nueva **Video → Reproducción**:
  - selector de cámara, fecha y hora;
  - línea de tiempo de 24 h con los tramos grabados en color;
  - clic para saltar a un momento;
  - reproducir y pausar, velocidad 1x/2x/4x;
  - ±10 s;
  - **Descargar clip** con inicio y duración.
- Accesos directos:
  - en el menú de la cámara (mosaico y mapa), **Ver grabación**;
  - en la vista de alarma, **Ver lo ocurrido** (30 s antes del evento).
- Sin el permiso, la vista y los botones no aparecen.

## 5. Fuera de esta versión

- HTTPS en el agente.
- Exportar incidentes con el clip adjunto.

## Pruebas

- **Unitarias:** agente falso (como el ARI falso de `phase3b.test.js`). Cubren:
  - firma y rechazo de pedidos viejos;
  - alta y prueba de NVR;
  - sincronización por nodo;
  - reasignación con historial;
  - nodo caído → alarma técnica;
  - que la clave y las contraseñas nunca salgan en respuestas.
- **Integración en este PC:**
  - central en el puerto 3917 con la base en el scratchpad;
  - agente NVR y MediaMTX en puertos alternativos (9811/18889/18189), grabando en el scratchpad;
  - 4 cámaras simuladas con ffmpeg (no se tocan los simuladores del usuario).
  - Se comprueba que se crean los segmentos, que la retención borra los viejos, que el video en vivo pasa por el nodo y que al apagar el agente salta la alarma.
- **Interfaz:**
  - alta del NVR desde Dispositivos en la web (preview);
  - lo mismo en el escritorio, en una copia de prueba.
- **Linux:** el instalador se prueba en una distribución WSL **temporal nueva** (no en "Ubuntu" ni en "OmniGuard-Asterisk"), si el usuario lo aprueba.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Grabar obliga a mantener la cámara conectada siempre | Capacidad máxima por NVR con aviso; cifras medidas: ~150 cámaras por equipo de gama media. |
| Disco lleno | Retención obligatoria, carpeta en otro disco y alarma al 90 %. |
| Firewall entre puestos y NVR | El instalador abre los puertos; Probar conexión indica cuál falla. |
| Mover una cámara de NVR | Historial de asignaciones; lo grabado queda en el nodo viejo hasta que vence. |
