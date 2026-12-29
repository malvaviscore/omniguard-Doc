# Plan: módulo "Conectores" con integración BioStar X (Suprema)

Fecha: 2026-12-20. Fuente: documentación oficial de la API de BioStar X (docs.supremainc.com/developer/bsxapi y su colección Postman).

## Objetivo

- Un módulo nuevo, **Conectores**, para registrar sistemas externos. El primero es **BioStar X**: URL o IP, usuario y contraseña.
- Desde OmniGuard se administran los equipos Suprema a través de la API de BioStar X: dispositivos, puertas, usuarios, tarjetas, accesos, horarios, zonas y eventos.
- Las puertas y eventos de Suprema se integran con lo que OmniGuard ya tiene: Control de acceso, Mapas, Alarmas, Incidentes y Auditoría.
- El módulo es el mismo en la app de Windows, la web y el servidor Linux (página en `shared/`).

## Lo que ofrece la API de BioStar X

**Conexión y sesión**
- Solo HTTPS: `https://<servidor>[:puerto]/api`. BioStar X suele usar un certificado autofirmado.
- Login: `POST /api/login` con `{"User":{"login_id","password"}}`. Devuelve la cabecera `bs-session-id`, que se envía en cada llamada.
- Códigos de sesión: 10 = falta login, 11 = sesión vencida. Ante cualquiera de los dos, OmniGuard vuelve a iniciar sesión solo.
- Versión del servidor: `GET /js/info.json`.

**Dispositivos**
- Listado: `GET /api/devices` y `POST /api/v2/devices/search`.
- Búsqueda en la red: `POST /api/devices/udp_search` y por IP `POST /api/devices/tcp_search`.
- Cambiar la IP de un equipo nuevo: `udp_get` y `udp_put`.
- Alta `POST /api/devices`, edición `PUT /api/devices/:id`, baja `DELETE /api/devices?id=`.
- Conectar y desconectar: `/connect` y `/disconnect`.
- Sincronizar `/sync`, desbloquear `/unlock`, borrar alarma `/clear_alarm`.
- Capacidades, tipos de equipo y grupos de dispositivos.
- Esclavos RS-485 y Wiegand: `/discover`.
- Firmware: `POST /api/firmwares/update`.

**Puertas**
- Listado y búsqueda; alta y baja; grupos de puertas.
- Operación: abrir `/api/doors/open`, bloquear `/lock`, desbloquear (con tiempo) `/unlock`, liberar `/release` y borrar alarma.
- Estado: `/api/doors/status_ex`.

**Usuarios y credenciales**
- Usuarios (CRUD, búsqueda avanzada, foto, enviar a dispositivos) y grupos de usuarios.
- Tarjetas: listado, asignadas, lista negra, formatos Wiegand, escribir o borrar tarjeta desde un equipo.
- Captura de huella y rostro desde un equipo.

**Accesos**
- Grupos de acceso (`/api/v2/access_groups/search`) y niveles de acceso.
- Horarios y grupos de feriados.

**Otros**
- Zonas: antipassback, incendio, punto de reunión, bloqueo y desbloqueo forzado, intrusión, interbloqueo.
- Ascensores (abrir y bloquear) y alertas con su reconocimiento.

**Eventos**
- Búsqueda: `POST /api/events/search` con condiciones por fecha, usuario, etc.
- Tipos de evento: `/api/event_types`.
- **La documentación no muestra un canal en tiempo real (WebSocket).** OmniGuard consulta los eventos nuevos cada 2 s. Si al probar con un servidor real aparece un WebSocket, se usa en su lugar.

## Diseño en OmniGuard

**Permisos**
- Módulo nuevo `connectors` en `MODULES`. Por defecto, escritura para Administrador y ninguno para el resto.
- Abrir y bloquear puertas de Suprema usa los permisos actuales de Control de acceso, así el operador no necesita entrar a Conectores.

**Datos (migración idempotente `connectors_v1`)**
- `connectors`:
  - id, tipo (`biostarx`), nombre, URL, usuario, contraseña cifrada (`encryptSecret`);
  - huella SHA-256 del certificado aceptado, intervalo de eventos, activo;
  - estado: en línea, sin conexión o error; versión, `last_seen`, `last_error`.
- `connector_devices` y `connector_doors`: espejo local de equipos y puertas de cada conector (id externo, nombre, tipo, IP, estado, grupo). Sirven para listar, poner en mapas y vincular alarmas aunque BioStar X esté caído.
- `connector_event_cursor`: último evento leído, para no perder ni repetir eventos.

**Servidor**
- `services/connectors/biostarx/client.js`:
  - sesión, reintento de login, tiempo de espera de 10 s y cola de pedidos;
  - no escribe la contraseña ni el `bs-session-id` en logs.
- **Certificado:** al probar la conexión se muestra la huella del certificado de BioStar X y el administrador la acepta. Desde ahí OmniGuard solo confía en ese certificado. No se desactiva la verificación TLS en general.
- `services/connectors/biostarx/sync.js`:
  - sincroniza equipos y puertas cada 60 s y al instante después de cada cambio;
  - lee los eventos nuevos cada 2 s;
  - si BioStar X no responde 3 veces, el conector pasa a "sin conexión".
- **Eventos hacia OmniGuard:**
  - Acceso concedido o denegado va al historial de Control de acceso.
  - Puerta forzada, puerta abierta demasiado tiempo, alarma de equipo y equipo desconectado generan un evento en el bus. Las alarmas y automatizaciones existentes pueden usarlos con un disparador nuevo "Evento de conector".
- **API `/api/connectors`:**
  - CRUD del conector, `POST /test` (versión y certificado), `GET /:id/status`.
  - Reenvío controlado por recurso: `/:id/devices`, `/:id/doors`, `/:id/users`, `/:id/cards`, `/:id/access-groups`, `/:id/access-levels`, `/:id/schedules`, `/:id/zones`, `/:id/elevators`, `/:id/events`.
  - Se usa una lista de operaciones permitidas, no un túnel libre a BioStar X.
  - Cada cambio queda en la auditoría de OmniGuard con el usuario que lo hizo.

**Interfaz (Configuración → Conectores)**
- **Listado:** conectores con su estado, versión de BioStar X, cantidad de equipos y puertas, y el botón **Agregar conector**.
- **Alta:** tipo BioStar X, nombre, URL o IP (`https://` y el puerto se completan solos), usuario y contraseña. **Probar conexión** muestra versión y certificado; luego **Aceptar certificado y guardar**.
- **Pestañas dentro de cada conector:**

  | Pestaña | Qué se hace |
  |---|---|
  | Dispositivos | Buscar en la red (UDP) o por IP, cambiar la IP de un equipo nuevo, agregar, editar (nombre, grupo, red, modo de autenticación), conectar o desconectar, sincronizar, desbloquear, borrar alarma, esclavos RS-485 y Wiegand, actualizar firmware, eliminar. Grupos de dispositivos. |
  | Puertas | Crear y editar (equipo, relé, sensor, tiempo de apertura), grupos, abrir, bloquear, desbloquear temporalmente, liberar, borrar alarma, estado en vivo. |
  | Usuarios | Alta, edición y baja, grupos, foto, tarjetas, capturar huella o rostro desde un equipo, enviar a dispositivos, búsqueda. |
  | Tarjetas | Listado, asignadas y libres, lista negra, formatos Wiegand. |
  | Accesos | Grupos y niveles de acceso, horarios y feriados. |
  | Zonas y ascensores | Alta, edición y operación (abrir, bloquear, liberar). |
  | Eventos | Búsqueda por fecha, equipo y usuario; exportar CSV. |

- **Integración con el resto de OmniGuard:**
  - Las puertas de Suprema aparecen en **Control de acceso** (abrir, bloquear) y en **Mapas** (ícono de puerta con estado en vivo).
  - Los equipos de Suprema aparecen en **Dispositivos** con la etiqueta "Suprema (BioStar X)". Se administran desde Conectores; en Dispositivos son de solo lectura.
  - En **Alarmas**, disparador nuevo "Evento de conector" (tipo de evento, puerta o equipo).

## Fases

| Fase | Contenido |
|---|---|
| 1 | Conector, prueba de conexión y certificado, Dispositivos, Puertas, Eventos, integración con Control de acceso, Mapas, Alarmas y Dispositivos. |
| 2 | Usuarios, Tarjetas, Accesos (grupos, niveles, horarios, feriados). |
| 3 | Zonas, Ascensores, Alertas, firmware y respaldo. |

Cada fase sale en su propia versión, con instaladores.

## Pruebas

- **Simulador BioStar X** (`tools/biostarx-sim`, como los simuladores ONVIF y de acceso). Es un servidor HTTPS con certificado autofirmado que reproduce los endpoints usados, con equipos y puertas de ejemplo, y genera eventos y alarmas. Con él se prueba todo sin hardware.
- **Pruebas del servidor:**
  - login y renovación de sesión (códigos 10 y 11);
  - rechazo de un certificado distinto al aceptado;
  - lista de operaciones permitidas;
  - eventos sin pérdidas ni repetidos al reconectar;
  - que la contraseña y la sesión nunca salgan en respuestas ni logs.
- **Interfaz:** flujo completo en la web (preview) y en el escritorio, contra el simulador, en la copia de prueba de OmniGuard.
- **Servidor real:** si el usuario tiene un BioStar X, prueba final contra él. El usuario ingresa sus credenciales en la app; yo no las escribo.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| La documentación no confirma eventos en tiempo real | Consulta cada 2 s con cursor; si existe WebSocket, se usa. |
| Diferencias entre versiones de BioStar X | Se guarda la versión del servidor; las operaciones que no estén disponibles se ocultan según `GET /js/info.json` y las capacidades del equipo. |
| Certificado autofirmado | Huella aceptada por el administrador; cambio de certificado = aviso y nueva aceptación. |
| Licencias de BioStar X (algunas API piden licencia, p. ej. importación de eventos) | Se muestra el error de licencia de BioStar X tal cual. |
