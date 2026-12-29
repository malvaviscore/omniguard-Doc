<p align="center"><img src="client/public/brand/logo-light.svg" alt="OmniGuard" height="72"></p>

# OmniGuard

Aplicación web de seguridad electrónica con roles y permisos por módulo, monitoreo en vivo de dispositivos por MQTT, video (ONVIF), control de acceso, alarmas, incidencias con protocolos, automatizaciones y auditoría.

- **Servidor**: Node.js (ESM) + Express + SQLite (`better-sqlite3`) + Socket.IO + broker MQTT embebido (`aedes`) + `onvif`.
- **Cliente**: React + Vite (CSS propio, tema oscuro/claro).

## Requisitos

Node.js 20 o superior (probado con 22) y npm.

## Instalación

```powershell
npm run install:all
```

(Dentro de `server/` se puede usar `npm install` directamente. No uses `--prefix` desde la raíz para instalar.)

## Uso

| Comando | Descripción |
|---|---|
| `npm run dev` | Servidor (http://localhost:3000) y Vite (http://localhost:5173) en paralelo. Abrir el puerto 5173. |
| `npm run build` | Compila el cliente en `client/dist`. |
| `npm start` | Inicia el servidor, que sirve `client/dist` en http://localhost:3000. |
| `npm run simulate -- --username cam01 --password secreto123 --deviceId 1` | Simulador de dispositivo MQTT. |

Para producción: `npm run build` y luego `npm start`.

## Puertos y dirección segura (HTTPS)

Instalado (Windows o servicio Linux), OmniGuard responde en `http://<servidor>` (80) y `https://<servidor>` (443). El **3000 sigue abierto** por compatibilidad (escritorios anteriores, nodos NVR, MediaMTX y scripts). Si otro programa ocupa el 443, HTTPS usa el 3443; si ocupa el 80, queda el 3000. Nunca se toca al otro programa; el aviso aparece en el log y en **Seguridad**. Al ejecutar a mano (`npm start`) solo se abre el 3000, salvo que se definan `HTTP_PORT` y `HTTPS_PORT`. Nunca se envía HSTS.

El certificado lo firma una CA propia (restringida a direcciones privadas y nombres locales) que hay que instalar en cada puesto: se descarga desde **Seguridad** o `GET /api/tls/ca.crt`. El instalador de Windows la instala en el propio servidor; en un puesto «Solo Cliente», dejando `OmniGuard-CA.crt` junto al instalador (o con `/CA=<ruta>`). También se puede cargar un certificado propio (PEM o PFX). Las llamadas en la web necesitan la dirección segura; el servidor reenvía el SIP por `/sip`.

## Segundo factor

TOTP (aplicación de códigos) con 10 códigos de recuperación de un solo uso. Está disponible pero no se exige por defecto: se activa por rol en la página **Seguridad** y, cuando se activa para un rol, sus usuarios tienen 7 días de plazo para darlo de alta. Los escritorios anteriores siguen entrando solo si el usuario no lo ha activado. Si el único administrador pierde el teléfono y los códigos: `omnicontrol-servidor.ps1 -Accion RestablecerSegundoFactor -Usuario <u>` (Windows) o `node src/cli/segundo-factor.js <u>` desde `server/` (Linux).

## Primer ingreso

Existe el usuario `admin`, al principio sin contraseña. En una instalación nueva ingresá con usuario `admin` y la contraseña **en blanco** (vacía); el sistema obliga a definir una nueva (mínimo 8 caracteres) antes de usar cualquier otra función. Mientras no se cambie la contraseña, la API responde `403 PASSWORD_CHANGE_REQUIRED`.

## Respaldo y restauración

Pantalla **Respaldo** (solo Administrador; funciona también con la licencia vencida).

- Definí la **contraseña de respaldo** (mínimo 10 caracteres). No se puede recuperar: sin ella los archivos no se abren. Sin contraseña no se hace ningún respaldo.
- Cada respaldo (`omniguard-respaldo-<fecha>-<diario|manual>.ogbak`) va cifrado (AES-256-GCM, clave derivada con scrypt) y se verifica completo al terminar. Contiene la base de datos, el secreto del servidor, fotos de acreditaciones, planos, audios, `telephony.json`, la licencia y los certificados (`tls/`, para que los puestos sigan confiando). **No** contiene grabaciones ni exportaciones de incidentes.
- Diario a la hora elegida (por defecto 03:00; si el servidor estaba apagado, 5 minutos después de arrancar) o con «Respaldar ahora». Destino por defecto: `<datos>/backups`; conviene usar otro disco. En Windows el servicio corre como LocalService y no puede entrar en carpetas de red que pidan usuario.
- Se conservan los diarios de los últimos 7 días y 4 semanas; los manuales no se borran solos.

Restaurar (con el servicio detenido; los envoltorios lo detienen y lo vuelven a arrancar):

```
# Windows (consola de administrador, en la carpeta resources\server de la instalación)
powershell -ExecutionPolicy Bypass -File omnicontrol-servidor.ps1 -Accion Restaurar -Archivo D:\respaldos\omniguard-respaldo-....ogbak
# Linux
bash deploy/restaurar-linux.sh /ruta/omniguard-respaldo-....ogbak
# Directo (desde server/)
node src/cli/restaurar.js <archivo> [--data-dir <carpeta>] [--port 3000] [--si]
```

La contraseña se pide por consola (o `OMNIGUARD_BACKUP_PASSWORD`). Lo que había se mueve a `antes-de-restaurar-<fecha>/`; si algo falla se deja todo como estaba. Las aplicaciones de escritorio deberán volver a iniciar sesión.

Antes de cada **actualización** el servidor guarda una copia de la base (sin cifrar) en `<datos>/pre-actualizacion/` (3 últimas); el mismo comando la restaura (solo reemplaza la base).

## Disco casi lleno

Cada minuto se revisa el disco de la base y el de las grabaciones. Aviso con 90 % usado o menos de 10 GB libres; crítico con menos del 3 % libre (entre 2 y 10 GB). En crítico, y si base y grabaciones comparten disco, se detiene la grabación local (sin tocar la configuración ni la retención) y se reanuda sola al recuperar espacio. Los nodos NVR no se ven afectados.

## Arquitectura: consola web de configuración vs app de escritorio

La aplicación **web es solo una consola de configuración**. La **operación en vivo** se hace en la **app de escritorio Windows** (`desktop/`, ver su README) que usa la API del backend con un token Bearer. Código compartido web/escritorio en `shared/` (alias Vite `@shared`): estilos, marca, tema, iconos, `ManageLayout` y cliente API (`createApi`: baseUrl + token opcional).

**Ya implementado en la app de escritorio:** video en vivo (WebRTC/WHEP vía MediaMTX, ver `deploy/README-video.md`) y control de acceso (estado, salidas, eventos). Alarmas, incidencias y automatizaciones de operación quedan para fases siguientes.

### Autenticación de la app de escritorio

- `POST /api/auth/desktop/login {username, password, deviceName}` -> `{token, user}` (misma validación, límite de intentos por IP y auditoría que el login web; si `must_change_password` el token se entrega con `mustChangePassword:true` y el resto de la API responde `403 PASSWORD_CHANGE_REQUIRED` hasta cambiarla). El token (32 bytes, base64url) solo se guarda como hash SHA-256 en `api_tokens`; expira a los 30 días y se renueva por uso.
- `Authorization: Bearer <token>` se acepta en toda la API además de la cookie (si hay cabecera Authorization se usa solo el token). `POST /api/auth/desktop/logout` lo revoca. Restablecer/cambiar contraseña o desactivar/eliminar un usuario revoca sus tokens (en el cambio de contraseña se conserva el token que hizo el cambio).
- Socket.IO: `io(url, {auth: {token}})`, con las mismas salas `read:<módulo>`.
- CORS solo para los orígenes de `DESKTOP_ORIGINS` (por defecto `app://omnicontrol`), con `Authorization` permitido y sin credenciales.
- Operar salidas: `POST /api/devices/:id/command {output, action}` requiere poder **operar** el módulo del dispositivo (Administrador/Supervisor/Operador con lectura, o `write`).
- Eventos de entradas de acceso: se guardan en `access_events` (retención 30 días). `GET /api/access/events?limit=` y `GET /api/access/devices/:id/events?limit=50` (permiso `access` lectura); además se emiten por Socket.IO como `access:event`.

**Qué hace la consola web:** alta y configuración de dispositivos, cámaras ONVIF y dispositivos de control de acceso; definiciones de alarmas (identidad, activación, protocolo asociado); editor de protocolos (módulo `incidents`, pasos y obligatoriedad); automatizaciones; usuarios, roles y matriz de permisos; auditoría. Los árboles muestran el estado de los dispositivos (punto de color) en solo lectura, con actualización en vivo por Socket.IO. Si un rol no tiene ningún módulo de configuración visible, Inicio muestra "Tu rol opera desde la aplicación de escritorio de OmniGuard."

**Qué hará la app de escritorio:** monitoreo en vivo, reconocer/cerrar eventos de alarma, activar alarmas manualmente, gestionar incidencias (crear, marcar pasos, cerrar) y enviar comandos a salidas de acceso. Los permisos de operación (columna "Monitoreo (app de escritorio)" y rol Operador) aplican allí.

**Endpoints y eventos de operación que permanecen en el backend para la app de escritorio** (la web ya no los usa):

- Eventos de alarma: `POST /api/alarms/:id/trigger`, `GET /api/alarm-events/active`, `GET /api/alarm-events/history`, `GET /api/alarm-events/:id`, `POST /api/alarm-events/:id/ack`, `POST /api/alarm-events/:id/close`.
- Incidencias: `GET/POST /api/incidents`, `GET /api/incidents/:id`, `PUT /api/incidents/:id/steps/:stepId`, `POST /api/incidents/:id/close`.
- Salidas de acceso / dispositivos: `POST /api/devices/:id/command`, `POST /api/devices/:id/ack`, `GET /api/devices/:id/history`.
- Monitoreo/health: `GET /api/devices` (estado, `lastSeen`) y los tópicos MQTT `omnicontrol/devices/{id}/health|info|events`.
- Eventos Socket.IO: `device:update`, `access:event`, `access:output`, `alarm:event`, `incident:update`, `automation:update`.
## Roles y permisos

Un usuario puede tener **varios roles**. Cada rol tiene un nivel por módulo (`none`, `read`, `write`) y el **permiso efectivo es el nivel máximo entre los roles del usuario**. Los módulos son: `monitor`, `devices`, `users`, `audit`, `video`, `access`, `alarms`, `incidents`, `automations`, `maps`, `credentials`, `card_reader`.

La matriz roles x módulos se edita en **Usuarios > Roles y permisos** (solo usuarios con rol Administrador). Cambios en la matriz y en los roles de un usuario se aplican de inmediato.

Existen solo **tres roles**: Administrador, Supervisor y Operador. Permisos por defecto (se insertan solo si el rol no tiene filas; no pisan cambios del administrador):

| Rol | Permisos por defecto |
|---|---|
| Administrador | `write` en todo. Siempre se trata como total en el código, aunque se edite la tabla; su fila no es editable. |
| Supervisor | `read` en video, access y maps, `read` en users (restringido por código, ver abajo), `none` en el resto. **Opera** y puede restablecer contraseñas de Operadores. |
| Operador | `read` en video, access y maps, `none` en el resto. **Opera** (ver abajo). |

Las filas de Supervisor y Operador son editables por el Administrador en la matriz. Lo que ve un usuario en la web y en la app de escritorio son los módulos con permiso >= `read`.

**Operar** (decisión de diseño): enviar comandos de salida de Control de Acceso, reconocer/cerrar eventos de alarma, activar alarmas manualmente, reconocer alarmas de dispositivos en Monitoreo y operar incidencias lo pueden hacer los roles **Administrador, Supervisor y Operador** (con al menos `read` en el módulo) o cualquier usuario con `write` en ese módulo. Editar configuración requiere `write`. La capacidad de operar está fijada por nombre de rol y no se edita en la matriz.

**Supervisor y contraseñas de Operadores** (capacidad `manageOperatorPasswords`, fijada por el rol Supervisor): un Supervisor sin `users` write ve en Usuarios solo a los usuarios cuyo único rol es Operador (`GET /api/users` con campos mínimos) y puede `POST /api/users/:id/reset-password` sobre ellos (nunca sobre sí mismo, un Administrador, otro Supervisor ni usuarios con varios roles). Crear/editar/eliminar usuarios, cambiar roles y ver la matriz (`/api/roles`) exige `users` write.

**Migración `roles_v2`** (una sola vez, marca en la tabla `meta`): elimina los roles heredados Visor, Video, Control de Acceso, Incidencias, Alarmas y Automatizaciones. Los usuarios que los tenían conservan Administrador/Supervisor/Operador; si se quedan sin roles pasan a Operador. `users.role_id` apuntando a un rol eliminado se reasigna (Administrador > Supervisor > Operador). Los permisos del Operador se reinician a los nuevos valores por defecto solo esa vez, y se registra `roles_migrated_v2` en auditoría.
Reglas adicionales:

- No se puede eliminar ni desactivar al último usuario activo con rol Administrador, ni quitarle ese rol.
- Solo un Administrador puede asignar/quitar el rol Administrador, restablecer o eliminar a un Administrador y editar la matriz de permisos.
- `GET /api/auth/me` devuelve `roles[]`, `permissions {módulo: nivel}` `operator` y `capabilities {operate, manageOperatorPasswords}`. `users.role_id` se mantiene como rol "principal" (legado).
- Socket.IO: cada conexión solo recibe eventos de los módulos que puede leer (salas `read:<módulo>`).

## Módulos

### Módulos a elección

En **Configuración > Módulos** (solo Administrador) se activan o desactivan: Alarmas y protocolos, Automatizaciones (requiere Alarmas), Control de acceso y lector de tarjetas, Acreditaciones (requiere Control de acceso), Informes y Telefonía e intercomunicadores. Video, grabación, mapas, dispositivos, usuarios, auditoría, respaldo, seguridad, licencia y monitoreo están siempre incluidos. El cambio rige sin reiniciar el servicio.

- Un módulo desactivado no aparece en el inicio, el menú ni el editor de roles; nadie (tampoco el Administrador) tiene permiso sobre él y su API responde `403 MODULE_DISABLED`. No se borran sus datos ni los permisos de los roles.
- Sin Alarmas no se crean eventos ni incidentes (el estado de cámaras, nodos y disco se sigue mostrando). Sin Control de acceso el servidor no autoriza aperturas. Sin Telefonía no se conecta con Asterisk.
- La elección se guarda en la base. El instalador puede dejarla en `<datos>/modulos.json` (`{"modules":["alarms","access"]}`), que se importa al arrancar; el servidor informa los activos en `<datos>/modulos-activos.txt`. Sin elección guardada, quedan todos activos.
- Telefonía desde el instalador: `<datos>/telefonia-instalador.json` (mismos campos que `telephony.json`) se importa cada vez que existe y se borra. La carpeta local de audios por defecto es `OMNICONTROL_SIP_SOUNDS` o `<datos>/sip-sounds`.
- Contraseña ARI: en **Telefonía > Conexión**, desde la aplicación de escritorio de la PC del servidor, el asistente **Conectar con Asterisk** la cambia en la distribución `OmniGuard-Asterisk` y la guarda en OmniGuard (sin permisos de administrador; Asterisk debe estar encendido). **Preparar intercomunicadores** abre el firewall y crea la tarea de inicio (pide permiso de Windows). En la web, en otra PC o con otro Asterisk, se escribe la clave en «Configuración avanzada».
- Tras un reinicio, OmniGuard se recupera solo: el teléfono reintenta el registro y las páginas (p. ej. Telefonía y Seguridad) vuelven a consultar al reconectar. Si Asterisk está arrancando, el asistente de contraseña espera hasta 3 minutos antes de cambiar nada. «Preparar intercomunicadores» quita de Asterisk los módulos de bases de datos que no se usan (arranca mucho más rápido).

### Video (`video`)

Cámaras ONVIF: alta manual o por **Descubrir** (WS-Discovery, ~5 s), contraseña guardada con AES-256-GCM (clave derivada del secreto de sesión; **nunca** se devuelve al cliente, solo `hasPassword`). **Leer perfiles (ONVIF)** obtiene fabricante, modelo, firmware, serie, perfiles (códec, resolución, fps) y la URI RTSP de cada perfil (sin credenciales). Se eligen un perfil de visualización y uno de grabación.

**Cámaras por RTSP directo:** además de ONVIF, una cámara puede darse de alta con **Conexión: RTSP directo** (columna cameras.protocol, onvif por defecto; las existentes quedan en onvif). Se cargan nombre, URL principal (obligatoria, ej. `rtsp://192.168.1.2:554/11`), URL secundaria opcional (`/12`), usuario y contraseña. Solo se aceptan `rtsp://` y `rtsps://`; si la URL trae `usuario:clave@` se extraen (decodificados), la clave se guarda cifrada y la URL queda **sin credenciales**. Se generan perfiles sintéticos `rtsp_main` (Principal) y `rtsp_sub` (Secundario) con `role`, por lo que la calidad automática HD/SD (paths `cam<id>` y `cam<id>s`) funciona igual que con ONVIF. **Probar conexión** (`POST /api/video/cameras/:id/test`; `/probe` hace lo mismo para cámaras RTSP) abre TCP (554, o 322 con `rtsps`), envía `DESCRIBE` con autenticación Digest o Basic (timeout ~8 s), lee el SDP (códecs de video y audio y, en H.264, la resolución desde el SPS) y actualiza estado, error y códec de los perfiles. Mensajes: Usuario o clave incorrectos, No responde (tiempo agotado), Conexión rechazada, Ruta no encontrada (404); con video H.265 avisa que puede no verse en vivo.

**Cámaras Yoosee:** OmniGuard se conecta directamente a la cámara por la red local (ONVIF puerto 5000 + RTSP 554); la cámara sigue funcionando en la app Yoosee. En **Video > Agregar** elija **Marca: Yoosee** (usuario `admin`). Requisitos: activar ONVIF/RTSP en la app Yoosee si la opción aparece, crear allí la contraseña de la cámara (no es la de la cuenta Yoosee) y reservar su IP en el router. Si conecta pero no da imagen, ponga **Transporte de video: UDP**. Límites: no se usa la cuenta ni la nube de Yoosee; no sirven las cámaras 4G, los modelos sin ONVIF/RTSP ni (para grabación continua) las de batería o solares; no se reproduce la tarjeta SD de la cámara; puede no haber posiciones guardadas (presets). La cámara responde datos ONVIF sin contraseña: conviene tenerla en una red separada y no abrir sus puertos a Internet.

API: `POST /api/video/discover`, `GET/POST /api/video/cameras`, `PUT/DELETE /api/video/cameras/:id`, `POST /api/video/cameras/:id/probe`, `GET /api/video/cameras/:id/live`.

**Video en vivo (app de escritorio):** OmniGuard sincroniza cada cámara con **MediaMTX** (path `cam<id>`, `sourceOnDemand`, RTSP/TCP; credenciales descifradas solo en el servidor) al guardar/probar/eliminar, al arrancar y cada 60 s. `GET /api/video/cameras/:id/live` (permiso `video` lectura) devuelve `{whepUrl, ticket, expiresIn:120, codec}`; el ticket es un HMAC ligado a usuario y path que MediaMTX valida contra `POST /api/internal/mediamtx/auth` (solo loopback). Instalación y puertos en `deploy/README-video.md`.

**Grabación:** cada cámara tiene un modo. **Automático** (por defecto): graba su nodo NVR si tiene; si no, la graba el servidor central mientras esté activo **Video > Ajustes > El servidor graba las cámaras sin nodo NVR** (activo por defecto). **Siempre**: graba 24/7 aunque el interruptor esté apagado. **Nunca**: no graba; se respeta también al quitar la cámara de un NVR o borrar el nodo. Al actualizar a 1.24.0, las cámaras sin NVR que no grababan pasan a Automático; las de un NVR en «Nunca» siguen así.

**Retención en el servidor central:** las cámaras sin días propios usan un valor común calculado según el almacenamiento: espacio libre + grabaciones actuales − margen (el mayor entre 10 GB y 10 % del disco), repartido según el consumo de cada cámara, entre 1 y 365 días. El consumo se estima por resolución y códec hasta tener 1 hora medida y después se promedia a largo plazo (ventana de 24 h). Las cámaras con días propios los conservan y su espacio se reserva primero. Si hay lugar no se borra: los días solo bajan cuando el espacio libre cae por debajo del margen más un 20 % de holgura (y nunca en los primeros 75 minutos desde el arranque); mientras tanto la interfaz muestra los días que caben (`estimate`) y se sigue aplicando el valor vigente (`days`). Si no queda presupuesto (disco ocupado por otros datos o retenciones manuales) se conservan los vigentes y se avisa «Espacio insuficiente». Los días se recalculan cada 15 minutos (antes si cambian las cámaras) y MediaMTX solo se reconfigura ante cambios de al menos un día y 10 % (25 % para subir cuando solo varía el consumo o el disco). `GET /api/video/retention` devuelve `{ days, estimate, insufficient, ... }`. En los nodos NVR rige la retención de la cámara o la del nodo.

### Control de Acceso (`access`)

Dispositivos de acceso son filas de `devices` con `category='access'` (los de la tarea Dispositivos son `generic`). La tarea agrupa por tipo detectado (Controladores, Lectores, Expansores E/S, Sin identificar), muestra su estado en vivo e informa entradas/salidas; los comandos a salidas (API POST /api/devices/:id/command) quedan para la app de escritorio.

### Alarmas (`alarms`)

Definiciones (prioridad 1-5, protocolo opcional, habilitada) con activación `manual`, `device_status` (`{deviceId, status: offline|fault|alarm}`, al **cambiar** a ese estado) o `mqtt_input` (`{deviceId, input, state}`). Un evento (`alarm_events`) pasa por `active` > `acknowledged` > `closed`; no se duplica mientras exista uno activo o reconocido de la misma alarma. Si la alarma tiene protocolo se abre una incidencia automáticamente.

API: `/api/alarms` (CRUD), `POST /api/alarms/:id/trigger`, `GET /api/alarm-events/active`, `GET /api/alarm-events/history`, `POST /api/alarm-events/:id/ack|close`.

### Incidencias (`incidents`)

Protocolos (lista ordenada de pasos, cada uno obligatorio u opcional) e incidencias (copia de los pasos con casilla, nota y quién/cuándo). **No se puede cerrar una incidencia con pasos obligatorios pendientes** (`409 REQUIRED_STEPS_PENDING`).

API: `/api/protocols` (CRUD con pasos), `GET/POST /api/incidents`, `GET /api/incidents/:id`, `PUT /api/incidents/:id/steps/:stepId` (`{done, note}`), `POST /api/incidents/:id/close`.

### Mapas (`maps`)

Planos (imagen) con dispositivos, cámaras y enlaces a otros mapas posicionados encima (coordenadas relativas 0..1, rotación 0-359, etiqueta opcional). Permisos por defecto: Administrador `write`, Supervisor y Operador `read` (migración única `maps_perms_v1` en `meta` para bases existentes; luego el Administrador puede cambiarlos en la matriz). **Edición** (`maps` write): página Mapas de la web (`/maps`) y de la app (Configuración). **Operación en vivo**: vista "Mapas" de la app de escritorio (estado de dispositivos en tiempo real, salidas de acceso con pulso, ventana flotante de video de cámaras, navegación entre mapas).

- **Colores de marcadores de dispositivo (mapa en vivo):** alarma rojo parpadeante > falla ámbar > sin conexión/desconocido gris > **verde** > neutro (en línea en reposo). Las cámaras no cambian.
- **Regla del verde:** depende solo del estado de la salida. El marcador de un dispositivo de acceso en línea está verde exactamente mientras esté activa una salida de tipo `lock` o una salida asociada a alguna entrada (cualquier tipo salvo `tamper`/`alarm`). Las entradas no cambian el color. El tooltip dice "· salida activada". Datos: `GET /api/devices/:id/io-state` y los eventos Socket.IO `access:event` y `access:output`.
- Imagen: **solo PNG, JPG o WebP**, máximo **15 MB**. El formato se decide por los *magic bytes* (no por extensión ni tipo declarado); SVG, GIF y cualquier otro contenido se rechazan (400; 413 si supera el tamaño). El ancho y alto salen de la cabecera (PNG IHDR, JPEG SOF, WebP VP8/VP8L/VP8X; máx. 20000 px por lado). Se sube como base64 dentro de un JSON (`imageBase64`, límite de cuerpo ~21 MB solo en `/api/maps`, aplicado después de autenticar y de la licencia). Se guarda en `<carpeta de DB_FILE>/maps/<id>-<hash>.<ext>`.
- API: `GET /api/maps` (lista), `GET /api/maps/:id` (con `items`), `POST /api/maps` `{name, imageBase64}`, `PUT /api/maps/:id` `{name?, imageBase64?}`, `DELETE /api/maps/:id` (borra también el archivo y sus elementos), `PUT /api/maps/:id/items` `{items:[{kind:'device'|'camera'|'map', refId, x, y, rotation, label}]}` (reemplaza todos en una transacción; referencias inexistentes, `x`/`y` fuera de 0..1 o rotación fuera de 0..359 dan 400; máx. 500), `GET /api/maps/:id/image` (con sesión y `maps` read; `Content-Type` correcto, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-cache` con `ETag`).
- Filtrado por rol: en las respuestas se omiten los dispositivos que el usuario no puede ver (igual que `/api/devices`: quien solo lee Control de Acceso ve únicamente dispositivos `access`), las cámaras si no tiene `video` read y los elementos cuya referencia ya no existe. Quien edita sin ver ciertos elementos no los pierde al guardar. Al borrar un dispositivo, cámara o mapa se limpian sus referencias.
- Escrituras bloqueadas con licencia vencida (403 `LICENSE_EXPIRED`); lectura siempre permitida. Tiempo real: `config:changed` `{module:'maps', entity:'map', ...}` a la sala `read:maps`. Auditoría: `map_created`, `map_updated`, `map_deleted`, `map_items_updated`.

### Acreditaciones (`credentials`)

Emisión de credenciales físicas **MIFARE DESFire** (EV1/EV2/EV3) para el control de acceso: personas con empresa, departamento, vigencia y zonas de acceso, y grabación de la tarjeta desde la app de escritorio (lector PC/SC) o desde un dispositivo de acceso con lector NFC (MQTT). Permisos por defecto: Administrador `write`; Supervisor y Operador sin acceso (migración única `credentials_perms_v1`). La **configuración DESFire** (perfil y claves) es **solo para Administradores**, aunque otro rol tenga `write` en el módulo.

- **Catálogos:** empresas, departamentos (por empresa) y **zonas numeradas 1 a 256**, cada una con los dispositivos de acceso (y puerta/salida opcional) que protege. Cambiar el número de una zona o eliminarla pasa a "Requiere regrabar" las credenciales activas que la usan.
- **Estados de una credencial:** `pending` (sin grabar), `active`, `needs_reburn` (cambió algo que va en la tarjeta: RUN, empresa, zonas o la fecha «hasta») y `revoked`. "Vencida" se calcula por la fecha. Al guardar una credencial nueva o que requiere regrabar, la interfaz pregunta "¿Grabar la credencial ahora?". Un UID de tarjeta nuevo reutilizado por otra credencial revoca la anterior.
- **Regrabar** reutiliza la misma tarjeta (autentica con las claves de la revisión del perfil con la que se grabó y migra a las vigentes); el contador de emisión sube en cada grabación. **Revocar** puede además borrar la aplicación de la tarjeta (necesita la clave PICC).
- **Datos de la acreditación (1.5.1):** nombre, apellidos, **RUN** (obligatorio al crear; único entre acreditaciones no revocadas), dirección, teléfono, correo, empresa, departamento, vigencia, zonas y notas. El **RUN** se acepta con o sin puntos/guion y con K/k, se valida con el dígito verificador (módulo 11), se guarda normalizado (`12345678-5`) y se muestra `12.345.678-5`; si ya está en uso la API responde `409 DUPLICATE` ("El RUN ya está asignado a la acreditación N° 000012"). Revocar una acreditación libera su RUN (reactivarla con el RUN ya ocupado también es 409). Las acreditaciones anteriores sin RUN se pueden editar pero **no grabar** hasta ingresarlo. Teléfono: dígitos, espacios, `+ - ( )`, 8 a 15 dígitos. La búsqueda de la lista admite nombre, RUN (con o sin formato), N° (con o sin ceros) y UID.
- **N° de tarjeta correlativo:** el número visible (`000001`, 6 dígitos) es un contador persistente (`meta.credential_seq`) que sube con cada acreditación nueva y **nunca se reutiliza**, aunque se eliminen acreditaciones; los números existentes se conservan. Las **empresas** también tienen un número correlativo propio (`meta.company_seq`, 1 a 65535, solo lectura, se muestra en la pestaña Empresas); es el que se graba en la tarjeta. Al actualizar, las empresas existentes reciben su número por orden de alta.
- **Historial** por credencial (`credential_burns`): fecha, usuario, codificador, UID y resultado/paso con error.
- API (`/api/credentials`, módulo `credentials`): `companies` (cada una con su `number` correlativo), `departments`, `zones` (CRUD), `GET /encoders` (dispositivos de acceso en línea), credenciales `GET/POST/PUT/DELETE /`, `GET /:id/burns`, `POST /:id/reactivate`, `POST /:id/burn` y `POST /:id/revoke` (`{wipeCard}`) con `{encoder:{type:'pcsc',clientId,reader}|{type:'device',deviceId}}` → `202 {sid}`; el avance se consulta con `GET /burn/:sid` y se cancela con `DELETE /burn/:sid` (un codificador, una sesión a la vez). Perfiles: `/desfire-profiles` (lectura `credentials` read; el resto solo Administrador).

#### Perfil DESFire y seguridad de las claves

- Un perfil define: tarjeta objetivo, código de sitio, **PICC** (tipo de clave actual DES/2K3DES/3K3DES/AES, cambio de la clave maestra PICC, UID aleatorio, ajustes), **aplicación** (AID de 3 bytes, ISO FID/DF name opcionales, 3 a 14 claves AES, ajustes, **diversificación NXP AN10922** con identificador de sistema), y el **archivo** de datos (N°, estándar/backup, derechos; la comunicación es **siempre cifrado completo**: se rechazan `plain`/`mac`, y la migración `desfire_comm_full_v1` pasa los perfiles existentes a `full` con una revisión nueva). Claves: PICC actual, PICC nueva, maestra de la aplicación (0), lectura (1) y escritura (2), cada una con su número de versión.
- **AID:** se guarda y se muestra en orden numérico (MSB primero, p. ej. `F51234`); por el cable DESFire va en orden inverso (LSB primero) y la diversificación usa los bytes del cable. Se rechazan `000000` y `FFxxxx` (reservados). Convención sugerida: `F5xxxx` (rango MAD "Application Directory" de uso libre).
- **Las claves nunca salen del servidor.** Se guardan cifradas (`secrets.js`, AES-256-GCM) y **ninguna respuesta de la API las incluye** (los perfiles se devuelven enmascarados: "configurada" + versión). Toda la criptografía DESFire (autenticación, mensajería segura, cambio de claves, diversificación) corre en el servidor; los codificadores (PC/SC de la app, firmware del dispositivo o el simulador) solo **relevan APDU** y no ven material de claves. Nunca se registran claves ni APDU con claves (solo códigos de comando y SW).
- **Revelar una clave** (`POST /desfire-profiles/:id/reveal`) exige rol Administrador y su propia contraseña (con limitación de intentos: 5 fallos por 10 min), queda en Auditoría (`desfire_key_revealed`, sin la clave) y la interfaz la oculta a los 30 s.
- **Revisiones:** cada cambio de claves/estructura crea una revisión cifrada del perfil; cada credencial recuerda con cuál se grabó. Al regrabar se autentica con las claves de esa revisión y se rotan a las vigentes. Eliminar un perfil o perder claves deja irrecuperables las tarjetas grabadas con él.
- **Respaldo cifrado** (`POST /desfire-profiles/export` / `import`, solo Administrador): archivo `.ocbak` cifrado con una contraseña propia (scrypt N=2^15 + AES-256-GCM); la exportación exige además la contraseña del Administrador. **Haga el respaldo al crear el perfil y guárdelo fuera del servidor**: sin las claves no se pueden leer, regrabar ni borrar las tarjetas emitidas. La importación agrega perfiles (no cambia el activo).
- **Secuencia de grabación:** detectar → versión → autenticar PICC (clave objetivo, anterior o de fábrica: toda DESFire EV1/EV2/EV3 nueva trae la clave maestra DES en ceros, que se prueba siempre como respaldo) → cambiar clave maestra PICC → UID real → crear aplicación → autenticar aplicación → cambiar claves 1 y 2 y luego la 0 → crear archivo → escribir (clave de escritura) → verificar leyendo (clave de lectura) → ajustes finales (UID aleatorio, ajustes PICC). Si falla un paso se informa cuál y puede reintentarse con la misma tarjeta.
- **Autenticación DES/2K3DES (legado):** el modelo de encadenamiento se implementó según la documentación pública y es equivalente para la clave de fábrica de ceros, pero **no se validó con tarjetas reales** con claves DES/2K3DES no nulas. El camino recomendado y mejor cubierto es **AES**.

#### Formato de datos de la tarjeta (archivo de 64 bytes, little-endian, solo números, siempre cifrado)

Versión 2 (vigente). Todo son números: no se graba texto (nombres, direcciones) en la tarjeta, y el archivo se transmite en modo de comunicación **cifrado completo**.

| Offset | Tamaño | Campo |
|---|---|---|
| 0 | 1 | Versión del formato (2) |
| 1 | 2 | Código de sitio |
| 3 | 4 | N° de tarjeta (correlativo visible, `000001`...) |
| 7 | 1 | Contador de emisión (0-255, se incrementa al regrabar) |
| 8 | 4 | RUN: cuerpo numérico (uint32) |
| 12 | 1 | RUN: dígito verificador (0-9; 10 = K) |
| 13 | 2 | N° de empresa (uint16; 0 = sin empresa) |
| 15 | 4 | Caducidad como entero `AAAAMMDD` (0 = sin caducidad; vale hasta el fin de ese día, hora local del servidor) |
| 19 | 1 | Banderas (bit 0 = tiene caducidad) |
| 20 | 32 | Zonas: mapa de bits de 256 bits (bit n-1 = zona n, 1..256; se eligió un bitmap fijo en vez de una lista porque cabe siempre y se lee sin contar) |
| 52 | 8 | Reservado (ceros) |
| 60 | 4 | CRC32 (zlib estándar) de los bytes 0..59 |

La vigencia "desde" no viaja en la tarjeta (la base de datos es la autoridad). La versión 1 (anterior: vigencia en Unix UTC, sin RUN ni empresa) todavía se **decodifica**, pero se trata como `tarjeta_desactualizada` y hay que regrabar. Este diseño lo deben interpretar los lectores (firmware) con las claves de lectura (diversificadas si el perfil lo indica).

#### Codificadores

- **Lector PC/SC en la app de escritorio (Windows).** La app lanza un ayudante PowerShell (`desktop/main/nfc-helper.ps1`, P/Invoke a `winscard.dll`, desempaquetado del asar con `asarUnpack`) y lo comunica por IPC (`window.omni.nfc`: `listReaders`, `waitCard`, `transmit`, `release`). Se eligió PowerShell en vez de un módulo nativo porque **no agrega dependencias ni requiere toolchain de C++/electron-rebuild** (el equipo de build no tiene VS Build Tools con C++). El servidor envía las operaciones al socket de la app (`nfc:op`) y solo acepta el socket del mismo usuario que inició la grabación. Lectores esperados: ACR122U / ACR1252U (CCID, ISO 14443-4 con DESFire por APDU envolvente `90 xx`); **sin probar con hardware real**. Requiere el servicio "Tarjeta inteligente" de Windows (se inicia al conectar un lector).
- **Dispositivo de acceso con lector NFC (MQTT).** Tópicos `omnicontrol/devices/{id}/nfc/cmd` (servidor → dispositivo) y `.../nfc/resp` (dispositivo → servidor):
  - cmd: `{"sid":"…","seq":1,"op":"detect","timeoutMs":30000}`, `{"sid","seq","op":"apdu","apdu":"<hex>","timeoutMs"}`, `{"sid","seq","op":"end"}`.
  - resp: `{"sid","seq","ok":true,"uid":"<hex>","atqa":"…","sak":"…"}` para `detect`, `{"sid","seq","ok":true,"resp":"<hex incl. SW>"}` para `apdu`, o `{"sid","seq","ok":false,"error":"…"}`. El `seq` de la respuesta debe repetir el del comando.
  - Un dispositivo solo puede publicar en su propio `nfc/resp` y solo recibe su propio `nfc/cmd` (ACL del broker). El firmware debe implementar un relevo transparente: `detect` = esperar tarjeta ISO 14443-4 y devolver UID; `apdu` = transmitir tal cual y devolver la respuesta completa (para EPSILON1/ESP32 con PN532/PN5180 usar el modo de transmisión ISO-DEP). Las sesiones pierden el codificador si el dispositivo se desconecta.
- **Simulador:** `tools/access-sim` incluye tarjetas DESFire virtuales (ver su README) para probar todo el flujo sin hardware.

#### Decisión de acceso en línea con tarjeta

El dispositivo de acceso (lector) avisa que se presentó una tarjeta y **el servidor decide**:

1. Dispositivo → servidor, en `omnicontrol/devices/{id}/events`: `{"card":{"uid":"<hex>"},"reader":1}` (con UID aleatorio, el que haya leído el lector; el UID real se obtiene autenticado).
2. El servidor abre una sesión `nfc/cmd`/`nfc/resp` sobre **ese mismo dispositivo** (la tarjeta debe seguir en el campo), selecciona la AID del perfil DESFire activo (si la credencial se localiza por UID, primero la revisión del perfil con que se grabó; también se prueban hasta 3 revisiones previas), autentica con la **clave de lectura** (diversificada si el perfil lo indica), lee el archivo de 64 bytes y valida CRC, versión y código de sitio. Plazo total: 5 s. Las tarjetas v1 (formato anterior) se deniegan como `tarjeta_desactualizada`. Si el codificador está ocupado con una grabación, se deniega por `lector_ocupado`.
3. Reglas (la base de datos es la autoridad; la tarjeta debe coincidir): existe la credencial con ese número y el UID real coincide con `card_uid`; estado `active`; `issue_counter` de la tarjeta = el de la base; el **RUN** y el **N° de empresa** de la tarjeta coinciden con los de la base; no vencida (caducidad de la base y de la tarjeta, hasta el fin del día en hora local del servidor) y ya vigente ("desde", solo en la base); el dispositivo pertenece a alguna zona de la credencial (`zone_devices`) y el bitmap de la tarjeta (números de zona) incluye esa zona.
4. Si autoriza, publica `{"output":n,"action":"pulse"}` en `commands`: salida `n` = primera de tipo `lock` de `info.io`; si no hay, la asociada a una entrada `door`/`rex`; si no, la 1. Usa el `pulseSec` de esa salida y el estado estimado por el servidor (mapa en verde aunque el equipo no informe salidas).
5. Se registra en `access_card_events` (retención 30 días) y se emite `access:card` por Socket.IO. API: `GET /api/access/card-events?deviceId=&limit=` (módulo `access`, lectura) y `GET /api/credentials/:id/access-events` (módulo `credentials`). Se muestra en Acreditaciones > Historial > Accesos, en Monitoreo (dispositivo de acceso) y en Control de Acceso > Eventos. No se registran claves ni APDU.

| Motivo | Resultado | Significado |
|---|---|---|
| `acceso_autorizado` | autorizado | Todo correcto; se pulsa la cerradura |
| `tarjeta_desconocida` | denegado | Número inexistente, credencial pendiente, o el UID no es el de la tarjeta grabada |
| `tarjeta_no_grabada` | denegado | La tarjeta no tiene la aplicación (en blanco, borrada o no es DESFire) |
| `clave_invalida` | denegado | La aplicación existe pero no autentica con la clave de lectura (otro sistema o claves rotadas sin regrabar) |
| `datos_invalidos` | denegado | CRC/versión/código de sitio incorrectos o archivo ilegible |
| `revocada` | denegado | Credencial revocada |
| `vencida` / `aun_no_vigente` | denegado | Fuera de la vigencia |
| `fuera_de_zona` | denegado | Este dispositivo no está en una zona de la credencial |
| `requiere_regrabar` | denegado | Se cambiaron RUN, empresa, zonas o caducidad: hay que regrabar la tarjeta |
| `tarjeta_desactualizada` | denegado | El contador de emisión de la tarjeta no es el vigente (tarjeta anterior) o la tarjeta usa el formato v1 |
| `run_no_coincide` | denegado | El RUN grabado en la tarjeta no es el de la acreditación (p. ej. se corrigió el RUN en la base sin regrabar) |
| `empresa_no_coincide` | denegado | El N° de empresa de la tarjeta no es el de la acreditación |
| `lector_ocupado` | denegado | El lector está en una grabación u otra decisión |
| `error_lectura` | denegado | Tiempo agotado, lector sin respuesta o sin perfil DESFire activo |

#### Lector de tarjetas (`card_reader`)

Mini aplicación de **solo lectura** (Inicio > "Lector de tarjetas", ruta web `/card-reader` y vista de escritorio): se elige un lector (PC/SC de esta PC, solo en la app de escritorio, o un dispositivo de acceso en línea), se pulsa **Leer tarjeta** y se acerca la tarjeta. Muestra en grande el N° de tarjeta, el nombre, el RUN, el N° de empresa (y su nombre), las zonas, la caducidad, el UID, la emisión y la versión del formato, y compara con la base de datos listando **discrepancias**: `no_registrada`, `revocada`, `requiere_regrabar`, `pendiente`, `vencida`, `run_distinto`, `empresa_distinta`, `zonas_distintas`, `caducidad_distinta`, `tarjeta_distinta` (UID no vigente), `tarjeta_desactualizada` y `formato_antiguo` (v1). Usa **solo la clave de lectura** (la del perfil de la credencial por UID, la del perfil activo y hasta 3 revisiones previas); nunca muestra ni registra claves. Con UID aleatorio y diversificación, el UID real solo se obtiene autenticando el PICC (operación de solo lectura, igual que la decisión de acceso).

- Permiso: módulo `card_reader` ("Leer tarjetas"); `read` basta para leer. Por defecto Administrador `write` y el resto `none` (migración única `card_reader_perms_v1`); se otorga en Usuarios > Roles.
- API (`/api/card-reader`): `GET /encoders`, `POST /read` con `{encoder:{type:'pcsc',clientId,reader}|{type:'device',deviceId}}` → `202 {sid}`, `GET /:sid` (`status` running/done/error, `phase` waiting/reading, `result`, `error`) y `DELETE /:sid` para cancelar. Comparte el bloqueo de codificador con las grabaciones y las decisiones de acceso (409 `BUSY`). Cada lectura queda en Auditoría como `card_read` (lector, resultado, UID y N°; sin RUN ni claves).

Pruebas: `cd server && npm test` (crypto con vectores oficiales RFC 4493 / NIST SP 800-38B / AN10922, RUN/teléfono/correo, formato de tarjeta v1/v2, migraciones, reglas de decisión, motor completo contra la tarjeta virtual, y API/relés Socket.IO + MQTT, incluido el lector de tarjetas, en un servidor temporal con puertos y base propios).

### Automatizaciones (`automations`)

Disparadores: `alarm_activated` (alarma concreta o cualquiera), `device_status`, `mqtt_input`, `schedule` (`{time:"HH:MM", days:[0-6]}`, hora local del servidor, 0 = domingo; el programador corre cada 30 s y dispara una vez por minuto coincidente). Acciones: `trigger_alarm`, `mqtt_output` (`on|off|pulse`), `open_incident`. Cada ejecución se registra en Auditoría (`automation_run`) y en `last_run_at/last_result`. Anti-bucles: las alarmas activadas por una automatización llevan profundidad +1 y se cortan a profundidad 3; además una alarma ya activa no se duplica.

## Dispositivos y MQTT

1. Como usuario con `write` en Dispositivos (o Control de Acceso para dispositivos de acceso), crear el dispositivo definiendo usuario y contraseña MQTT (el ID se muestra en la pestaña "Conexión MQTT"/"Identidad").
2. El dispositivo se conecta al broker con esas credenciales:
   - MQTT TCP: puerto `1883`
   - MQTT sobre WebSocket: puerto `8883`
3. Solo puede **publicar** en sus propios `omnicontrol/devices/{id}/health`, `.../info` y `.../events`, y **suscribirse** a `omnicontrol/devices/{id}/#` (por ejemplo `.../commands`), donde `{id}` es su propio ID.
4. Si no hay health por más de `HEALTH_TIMEOUT_SEC` segundos (30 por defecto), o el cliente se desconecta, el dispositivo pasa a `offline`.. **Historial de salud:** un `health` con el mismo estado que el anterior (keep-alive) solo actualiza `last_seen`/`last_payload`; `device_health_log` guarda cambios de estado, pasos a offline y reconocimientos de alarma (`{event:'ack', by}`). La migración única `health_log_dedup_v1` (`meta`) depura las filas repetidas históricas. La app muestra el detalle como frase en español (`shared/eventDetail.js`, `describeHealth`) y el JSON solo como tooltip. El simulador de acceso incluye `reason` en el health de alarma.

### Tópicos y formatos

| Tópico | Sentido | Payload |
|---|---|---|
| `omnicontrol/devices/{id}/health` | dispositivo > servidor | `{"status":"online","uptime":120,"temp":31.5,"rssi":-60}`. `status`: `online`, `alarm` o `fault` (por defecto `online`). |
| `omnicontrol/devices/{id}/info` | dispositivo > servidor | `{"kind":"reader","model":"XR-100","firmware":"1.2.3","inputs":8,"outputs":4}`. Se guarda tipo, modelo, firmware y cantidad de E/S y se emite por Socket.IO. |
| `omnicontrol/devices/{id}/events` | dispositivo > servidor | `{"input":1,"state":"active"}` (`state`: `active` o `inactive`) más `reason` opcional (`forced`, `held_open`, `rex`, `tamper`, `alarm`). Evalúa alarmas `mqtt_input` y automatizaciones, y se emite como `access:event` (con `reason`). |
| `omnicontrol/devices/{id}/events` (salida) | dispositivo > servidor | `{"output":1,"state":"active"}` (sin `input`; `state`: `active` o `inactive`, también se aceptan `on`/`off`/`true`/`false`). Informa el estado de una salida (activa = nivel distinto del reposo): conviene publicarlo en cada cambio y, al conectar, el estado de todas las salidas. Se guarda en memoria (no en `access_events`) y se emite como `access:output` `{deviceId, output, state, ts, source:"device"}`. Si el dispositivo nunca informa salidas, el servidor estima el estado al enviar un comando (`pulse`: activa durante `pulseSec`, 3 s por defecto; `on`/`off` según el reposo) y emite `access:output` con `source:"estimated"`; un evento real cancela la estimación. Al pasar a offline o reconectar, el estado de salidas se descarta (`access:output` con `output:null`, `source:"reset"`). |
| `omnicontrol/devices/{id}/commands` | servidor > dispositivo | `{"output":2,"action":"on"}`; `action`: `on`, `off` o `pulse`. |

#### `info.io` (opcional): configuración de entradas y salidas

```json
{"kind":"controller","model":"XR-100","firmware":"1.2.3","inputs":2,"outputs":1,
 "io":{"inputs":[{"n":1,"name":"Sensor de puerta","type":"door","contact":"NC","output":1,"heldOpenSec":30},
                 {"n":2,"name":"Botón de salida","type":"rex","contact":"NO","output":1}],
       "outputs":[{"n":1,"name":"Cerradura","type":"lock","pulseSec":3,"idle":"off"}]}}
```

- Entrada: `n` (entero 1..`inputs`), `name` (hasta 40 caracteres, sin caracteres de control), `type` = `door`\|`rex`\|`tamper`\|`alarm`\|`generic`, `contact` = `NO`\|`NC`, `output` = número de salida asociada o `null`, `heldOpenSec` opcional (entero 5..3600).
- Salida: `n` (entero 1..`outputs`), `name`, `type` = `lock`\|`siren`\|`light`\|`generic`, `pulseSec` (1..600), `idle` = `off`\|`on`.
- OmniGuard valida y sanea (máx. 64 entradas y 64 salidas; `n` únicos; enums inválidos pasan a `generic`/`NO`/`off`; números fuera de rango toman el valor por defecto; `output` inexistente pasa a `null`), lo guarda y lo expone como `ioConfig` en `GET /api/devices` y `GET /api/devices/:id`. La app y la web lo muestran en solo lectura (el dispositivo es la fuente de verdad) y usan los nombres en botones, eventos e historial.
- Un `info` sin `io` (dispositivos viejos) deja `ioConfig` en `null`; la UI muestra "Entrada n / Salida n".
- `GET /api/devices/:id/io-state` devuelve `{"inputs":{"1":"inactive"},"inputsDetail":{...},"outputs":{"1":{"lastCommand":"pulse","ts":"...","state":"active","stateTs":"..."}}}`: último estado conocido de cada entrada, último comando enviado a cada salida y estado en vivo de la salida (`state`: `active`, `inactive` o `null` si se desconoce; informado por el dispositivo o estimado).

`kind` se normaliza aceptando variantes: `reader`/`lector`/`lectora`/`rfid` > `reader`; `controller`/`controlador`/`controladora`/`panel` > `controller`; `io`/`io_expander`/`expansor`/`expansor_io`/`expander`/`e/s` > `io`. Otro valor queda como "Sin identificar".

### Simulador

```powershell
npm run simulate -- --host localhost --port 1883 --username cam01 --password secreto123 --deviceId 1 --interval 5
# lector que publica info al conectar y un evento de entrada cada 3 s; imprime los comandos recibidos
npm run simulate -- --username rd1 --password secreto123 --deviceId 2 --kind reader --input-every 3
```

Opciones: `--kind reader|controller|io`, `--input-every N` (segundos), `--inputs N` / `--outputs N` (por defecto 8 / 4), `--input-state` (por defecto `active`), `--alarmRate 0..1`. También por variables de entorno: `MQTT_HOST`, `MQTT_PORT`, `MQTT_USERNAME`, `MQTT_PASSWORD`, `DEVICE_ID`, `INTERVAL`, `ALARM_RATE`, `KIND`, `INPUT_EVERY`, `INPUTS`, `OUTPUTS`, `INPUT_STATE`.

## Base de datos y migración

`migrate()` es idempotente y no destructiva: `CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ADD COLUMN` solo si falta la columna, los usuarios existentes sin filas en `user_roles` reciben su `role_id` actual, y los permisos por defecto solo se insertan si no existen.

## Variables de entorno del servidor

| Variable | Default | Descripción |
|---|---|---|
| `PORT` | 3000 | Puerto HTTP de compatibilidad |
| `HTTP_PORT` | 0 (80 instalado) | Puerto HTTP estándar; 0 = no abrir |
| `HTTPS_PORT` | 0 (443 instalado) | Puerto HTTPS; 0 = desactivado |
| `HTTPS_FALLBACK_PORT` | 3443 | Alternativa si `HTTPS_PORT` está ocupado |
| `MQTT_PORT` | 1883 | Puerto MQTT TCP |
| `MQTT_WS_PORT` | 8883 | Puerto MQTT sobre WebSocket |
| `HEALTH_TIMEOUT_SEC` | 30 | Segundos sin health para marcar offline |
| `SESSION_SECRET` | generado en `server/data/.secret` | Secreto de sesión (también deriva la clave que cifra las contraseñas de cámaras: si cambia, hay que volver a guardarlas) |
| `LOGIN_RATE_MAX` | 10 | Intentos de login fallidos por IP cada 15 min |
| `DB_FILE` | `server/data/omnicontrol.db` | Archivo SQLite |
| `OMNICONTROL_SIP_SOUNDS` | `<datos>/sip-sounds` | Carpeta local de audios de telefonía por defecto |
| `DESKTOP_ORIGINS` | `app://omnicontrol` | Orígenes (coma) autorizados por CORS para la app de escritorio |
| `MEDIAMTX_API` | `http://127.0.0.1:9997` | API de control de MediaMTX |
| `MEDIAMTX_PUBLIC_URL` | `http://<host de la petición>:8889` | Base pública de WebRTC (WHEP) entregada a la app |
| `TRUST_PROXY` | `loopback` | Valor de `trust proxy` de Express. `loopback` confía en `X-Forwarded-*` solo si la conexión viene de 127.0.0.1/::1. Acepta `false`, `true`, un número de saltos o subredes (ver docs de Express). |
| `OMNI_LICENSE_NOW` | (hora real) | **Solo para pruebas:** fecha ISO que reemplaza "ahora" en la licencia. Solo tiene efecto bajo `node --test`. |

## Licencia

- **Sin licencia válida OmniGuard queda bloqueado** (sin archivo, o con uno guardado que no vale): no hay demostración. La API posterior a la sesión responde `403 LICENSE_REQUIRED` salvo `/api/license*`; tampoco funcionan los avisos en vivo, el intermediario SIP ni los boletos de reproducción, y ningún módulo opcional está activo. Siguen disponibles el inicio de sesión, el cambio de contraseña y la carga de la licencia (pantalla «Active OmniGuard»). Las cámaras ya configuradas **siguen grabando** y la comunicación interna con MediaMTX y los nodos NVR no cambia. Las bases que venían de la demostración de la 1.26.0 quedan bloqueadas hasta cargar su licencia, sin borrar datos.
- **Solicitud (.req):** Configuración > Licencia genera un archivo con los datos físicos del servidor (`services/machineId.js`). **OmniGuard Licencias** (`tools/licencias`, aplicación aparte que nunca se distribuye) lo abre y emite el **.lic** firmado con los módulos y el vencimiento elegidos. Formatos: `docs/formato-licencias.md`.
- El servidor comprueba la firma (ECDSA P-256) con las claves públicas de `server/src/license-keys.json`, que el equipo sea el mismo y el vencimiento (`licenseFile.js`, `license.js`). Un archivo no válido se rechaza (422) y se conserva el anterior.
- Un módulo opcional está activo si lo eligió el administrador **y** lo incluye la licencia. La elección y los datos de los no licenciados se conservan.
- Estados: `active`, `expiring` (15 días o menos), `expired`. Si el equipo deja de coincidir (`mismatch`) hay 15 días de gracia; después, solo lectura. Se recuerda la última fecha vista: atrasar el reloj no alarga la vigencia.
- API (solo Administrador): `POST /api/license/request` (`{ client, note }`), `POST /api/license/preview` y `POST /api/license` (`{ fileName, fileBase64 }`, hasta 64 KB), `GET` y `DELETE /api/license`. `GET /api/license/status` (reducido) lo lee cualquier usuario autenticado. El archivo se guarda en `<carpeta de DB_FILE>/license/license.lic`.
- **Modo solo lectura** (licencia vencida, o licencia de otro equipo pasada la gracia): toda escritura (POST/PUT/PATCH/DELETE) de configuración responde `403 LICENSE_EXPIRED` ("Licencia vencida: no se pueden guardar cambios."). Siguen permitidos: lectura (GET) siempre; `/api/auth/*` (login, logout, cambio de contraseña); `/api/internal/*`; `/api/license*`; `POST /api/devices/:id/command` (salidas de acceso); `POST /api/devices/:id/ack`; `POST /api/alarms/:id/trigger` (activación manual); `POST /api/alarm-events/:id/ack` y `/close`; incidencias: `POST /api/incidents`, `PUT /api/incidents/:id/steps/:stepId`, `POST /api/incidents/:id/close`; video en vivo (`GET /api/video/cameras/:id/live`).

## Sincronización en vivo

Tras cada alta/edición/baja de configuración el servidor emite `config:changed` `{ module, entity, id, action: created|updated|deleted, by, at }` a las salas `read:<módulo>` correspondientes (los dispositivos genéricos no llegan a `read:access`; usuarios/roles solo a `read:users`; la licencia solo a la sala `role:admin`, y además `license:status` reducido a todos). Las pantallas usan el hook `useConfigSync` (`shared/components`): recargan la lista con debounce de 300 ms y, si hay un borrador con cambios propios del elemento afectado, no lo pisan y muestran un aviso con opción de recargar.

## Acceso desde Internet (Cloudflare Tunnel)

Arquitectura: `cloudflared` corre **en el mismo servidor** y publica `http://localhost:3000` en un hostname de Cloudflare (HTTPS lo termina Cloudflare). El acceso local `http://192.168.1.11:3000` sigue funcionando sin cambios.

```
Navegador --HTTPS--> Cloudflare --túnel--> cloudflared (servidor) --HTTP--> localhost:3000 (OmniGuard)
```

- **Trust proxy**: por defecto `TRUST_PROXY=loopback`, de modo que `req.secure`/`req.ip` usan `X-Forwarded-Proto/For` solo cuando la conexión viene de loopback (cloudflared). Desde la LAN esas cabeceras se ignoran.
- **IP real**: si la conexión viene de loopback y trae `CF-Connecting-IP` válida, se usa para el límite de intentos de login y para la auditoría (`ip`). Nunca se confía en esa cabecera desde conexiones no-loopback (ver `server/src/clientIp.js`).
- **Cookie de sesión**: `secure: 'auto'`, `httpOnly`, `sameSite=lax`. Es `Secure` cuando la petición llegó por HTTPS (túnel) y sin `Secure` por HTTP local.
- **Socket.IO**: funciona por el mismo origen/host del túnel (WebSocket habilitado por defecto en Cloudflare); no hay orígenes fijos.
- **MQTT no pasa por el túnel**: los puertos 1883 (TCP) y 8883 (WebSocket) no se publican; los dispositivos se conectan por la red local. No los expongas a Internet sin TLS.
- **Recomendación**: proteger el hostname con **Cloudflare Access** (SSO/OTP) delante de OmniGuard, como capa adicional al login propio. No abras el puerto 3000 en el router.

## Notas de seguridad

- Intentos de ingreso fallidos: además del límite por IP, hay una espera creciente por cuenta e IP (tras 3 fallos: 2, 4, 8… s, máximo 5 min) y, con muchos fallos sobre una cuenta desde varias IP, una espera de hasta 30 s. No hay bloqueo permanente.
- Cambiar o restablecer una contraseña, desactivar o eliminar un usuario cierra sus otras sesiones web y de escritorio y corta sus conexiones en tiempo real.
- Contraseñas de usuarios y de dispositivos con hash bcrypt (costo 12, librería `bcryptjs`); nunca se devuelven hashes por la API. Las contraseñas de cámaras se cifran de forma reversible (AES-256-GCM) porque ONVIF/RTSP las necesitan, y tampoco se devuelven.
- Cookie de sesión `httpOnly`, `sameSite=lax`, `Secure` automática bajo HTTPS. Las sesiones se guardan en memoria (se pierden al reiniciar el servidor).
- Acreditaciones DESFire: las claves se cifran en reposo, nunca se devuelven por la API (salvo "revelar", solo Administrador, con contraseña y auditado) y la criptografía de tarjeta corre solo en el servidor; ver el módulo Acreditaciones.
- El broker MQTT no usa TLS. Con HTTPS directo la cookie de sesión (`omnicontrol.tls`) es `Secure`; por HTTP (`omnicontrol.sid`) viaja sin cifrar. La CA propia sirve solo para la red local: para exponer a Internet use un proxy o túnel con certificado público.

## Marca

- **Archivos** (client/public/brand/): shield.svg (solo escudo), logo-dark.svg (para fondos oscuros), logo-light.svg (para fondos claros), avicon.svg. En client/public/: avicon.svg, avicon.ico (16/32/48) y pple-touch-icon.png (180).
- **Colores**: rojo neón #ff1f3d, rojo oscuro #b3001b, negro #050505, texto claro #f2eded, carbón #1a1416.
- **Tipografía**: Rajdhani (700 para "OMNI", 500 para "CONTROL"), instalada localmente con @fontsource/rajdhani (sin CDN). En los SVG el texto está convertido a trazos.
- **Regenerar** los SVG: desde client/, 
pm install --no-save opentype.js y luego 
ode scripts/gen-brand.mjs. El .ico y el pple-touch-icon.png se rasterizan aparte a partir de avicon.svg.
- Simulador de dispositivos de control de acceso (MQTT, UI web local): `tools/access-sim/` (ver su README).
