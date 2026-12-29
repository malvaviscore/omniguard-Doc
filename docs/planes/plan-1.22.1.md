# Plan 1.22.1 — Salud de cámaras y auditoría (M)

Fecha: 2026-12-22 · Base: OmniGuard 1.23.1 (instalada) · Estado: **implementada; se publica como 1.23.2** (la instalada era 1.23.1, así que la fase 1.22.1 del roadmap sale con ese número)

Va antes de la 1.24.0. Corresponde a la fase 1.22.1 de [plan-mejora-genetec.md](plan-mejora-genetec.md); se salteó en su momento y se retoma ahora con número propio.

## 1. Qué entrega

1. Vigilancia escalonada del estado de las cámaras (hoy no hay ningún sondeo).
2. Alarmas "Cámara sin conexión" y "Cámara sin grabar", con un solo aviso cuando cae un nodo NVR.
3. Corrección: una alarma ya activa ignora en silencio la activación desde otro origen.
4. Auditoría con filtros (fecha, usuario, acción y texto libre) y exportación CSV.
5. Lista de comprobación de seguridad.

Cada punto es independiente y se puede probar solo.

## 2. Estado actual (resumen del código)

- **Cámaras:** `cameras.status` solo cambia al probar/detectar/fallar (`services/cameraApply.js:91,132,178`, `routes/video.js:515,534`). No existe el valor `offline`. Historial en `camera_status_log` (`db.js:573`, escritura `db.js:1131`). **No hay ningún watcher de salud.**
- **MediaMTX:** solo se usan endpoints de *configuración* (`services/mediamtx.js`). Nunca se consulta el estado en vivo (`/v3/paths/list`: ready, bytesReceived, readers). `syncAll` cada 60 s.
- **Nodos NVR:** sondeo cada 15 s con 3 fallos para marcar offline (`services/nvr.js:15,16,72-113`); al caer solo emite `device:status` sobre el dispositivo espejo (`services/nvr.js:67`). **No hay alarma propia de nodo caído.** Al caer el nodo, `cameras.status` no cambia.
- **Alarmas:** tipos de disparo `manual, device_status, mqtt_input` (`services/alarms.js:10`). La deduplicación (`alarms.js:246-251`) filtra solo por `alarm_id` + estado abierto; **no mira `source` ni `device_id`**, y los llamadores de `device_status`/`mqtt_input` ignoran el resultado (`alarms.js:419,423,431`). `alarm_events` ya tiene `device_id` (`db.js:257`) y bitácora `alarm_event_log` (`alarms.js:206`).
- **Auditoría:** tabla `audit_log` (`db.js:105`), escritura `audit()` (`db.js:1137`). Lectura `routes/misc.js:80-94` solo con `page`/`pageSize`, sin filtros. UI `shared/pages/AuditTask.jsx` sin filtros. Ya existe un informe de auditoría con filtros (desde/hasta/usuario/acción) y CSV reutilizable: `services/reports/definitions.js:664`, `routes/reports.js:33,49`, `services/reports/format.js:103` (toCsv con `;`, BOM, CRLF).
- **Seguridad:** `shared/pages/SecurityTask.jsx` (HTTPS, certificado, segundo factor) y avisos en `shared/components/SystemBanner.jsx`.
- **Tareas periódicas:** patrón `setInterval(...).unref()` expuesto como `startX()` y arrancado desde `index.js` (ej. `services/nvr.js:120`, `services/mediamtx.js:375`).

## 3. Diseño propuesto

### 3.1 Watcher de salud de cámaras — `services/cameraHealth.js` (nuevo)

Timer propio cada **60 s** (`unref`, arrancado en `index.js`, env `CAMERA_HEALTH_MS`). En cada ciclo clasifica cada cámara y decide su estado real:

- **Cámaras de nodo NVR (`nvr_id` no nulo):** su salud la da el nodo. Si el nodo está offline, la cámara se considera "depende del nodo" y **no** se sondea ni se le levanta alarma propia (lo cubre la alarma de nodo, §3.3). Si el nodo está online, se toma el estado que reporta el agente.
- **Cámaras centrales que graban (`record_mode='continuous'`) o con inicio rápido activo:** se consulta **una** vez por ciclo `GET /v3/paths/list` de MediaMTX (`mediamtx.js`, cliente `mtx()`); se busca `cam<id>` / `cam<id>s`. `ready=true` con `bytesReceived` creciente ⇒ en línea. Para las que deberían grabar (`continuous`), si el path no existe o no recibe datos ⇒ "sin grabar".
- **Cámaras centrales restantes (bajo demanda, nadie las ve):** sonda RTSP ligera con `describeRtsp` (`services/rtsp.js:386`), **escalonada** (unas pocas por ciclo, en rotación, para no abrir ráfagas). Estar sin viewers es normal; solo se marca offline si la sonda directa a la cámara falla.

Confirmación para evitar falsos positivos: una cámara pasa a `offline` tras **2 ciclos** fallidos seguidos (~2 min); vuelve a `online` al primer éxito. Se escribe `cameras.status` + `camera_status_log` con el patrón existente (`db.js:1131`) y se registra la recuperación.

Lectura en vivo de MediaMTX: se agrega un helper `runtimePaths()` en `services/mediamtx.js` que consulta `/v3/paths/list` (hoy no se usa ningún endpoint de runtime).

### 3.2 Corrección de la deduplicación de alarmas (`services/alarms.js:246-251`)

- La consulta de duplicado pasa a mirar también `source` y el sujeto. Se agrega columna `alarm_events.camera_id` (nullable, análoga a `device_id`, migración en `db.js`) para el sujeto cámara/nodo.
- Clave de duplicado: `(alarm_id, source, device_id, camera_id)` entre eventos abiertos. Así una segunda cámara (u otro nodo) que dispara el mismo tipo de alarma **crea su propio evento**, en vez de perderse.
- Cuando el origen coincide y ya hay evento abierto, se mantiene el comportamiento actual (no duplica) pero se **registra** la reactivación en `alarm_event_log` (`alarms.js:206`), para que no quede en silencio.
- Los llamadores de `device_status`/`mqtt_input` (`alarms.js:419-433`) dejan de descartar el resultado sin registrarlo.

Riesgo controlado: las alarmas colaborativas/manuales existentes no cambian de clave (source y sujeto iguales a hoy), así que su deduplicación sigue igual. Se cubre con las pruebas actuales de alarmas.

### 3.3 Alarmas de cámara y de nodo

- Dos definiciones de alarma de sistema, autocreadas si faltan (como las ya sembradas): **"Cámara sin conexión"** y **"Cámara sin grabar"**. Una tercera, **"Nodo NVR sin conexión"**, para la caída de nodo.
- El watcher (§3.1) y el monitor de NVR (`services/nvr.js:applyStatus`) llaman a `activateAlarm` con `source='camera'|'nvr'` y el sujeto (`camera_id` o `device_id` del espejo). Al recuperarse, se cierra/auto-resuelve el evento y se registra.
- **Un solo aviso por nodo caído:** si el nodo está offline, se levanta solo "Nodo NVR sin conexión" (un evento) y se **suprimen** las alarmas "Cámara sin conexión" de sus cámaras. Al volver el nodo, se reconcilia (ya existe reconciliación de cámaras en `services/nvr.js:98`).
- "Cámara sin grabar" en esta versión cubre **cámaras centrales** (`continuous`), donde el servidor ve el runtime de MediaMTX. En cámaras de nodo la grabación ocurre en el agente y hoy solo llega un **conteo** (`nvr_nodes.recording_cameras`, `services/nvr.js:91`), no el detalle por cámara → queda fuera por ahora (ver §5, decisión D3).

### 3.4 Auditoría con filtros y CSV

- `routes/misc.js` (auditRouter): aceptar `from`, `to`, `userId`, `action` y `q` (texto libre). `q` busca en acción, en el detalle JSON y en el nombre de usuario. Mantener paginado.
- Exportación CSV: `format=csv` reutilizando `services/reports/format.js:toCsv` y el encabezado `Content-Disposition` de `routes/reports.js:49`. Alternativa descartada: mandar al informe de `reports`, que no tiene filtro de texto.
- UI `shared/pages/AuditTask.jsx`: barra de filtros (rango de fechas, usuario, acción, texto) y botón **Exportar CSV**, copiando el patrón de `shared/pages/ReportsTask.jsx:199,224`.
- El filtro de texto libre también se agrega al informe de auditoría de `reports` para que coincidan (`services/reports/definitions.js:664`).

### 3.5 Lista de comprobación de seguridad

En `shared/pages/SecurityTask.jsx`, una lista con estado (ok / atención) y enlace directo a cada ajuste:

- Contraseña de `admin` cambiada (no vacía).
- Segundo factor activo para administradores.
- HTTPS y certificado en regla (ya presentes en la página).
- Respaldo configurado y con al menos una ejecución correcta.
- Espacio en disco por encima del umbral de aviso.
- Cámaras con contraseña (no en blanco) cuando el protocolo la requiere.

Endpoint de solo lectura que arma el estado en el servidor (nuevo, bajo permiso `security:read` o el que ya use la página). Los avisos siguen apareciendo también en `SystemBanner.jsx`.

### 3.6 Nota: sincronización de video (menor)

`syncAll` reenvía cada 60 s la configuración de las cámaras con contraseña porque MediaMTX oculta las claves en su API; no corta la grabación, pero conviene reducirlo. Optimización opcional de bajo riesgo: comparar sin el campo oculto para no reescribir si solo difiere la clave enmascarada. Se incluye solo si no agrega riesgo; si lo agrega, se deja para otra versión.

## 4. Aceptación (pruebas con simulador, sin tocar las cámaras reales)

- Al apagar una cámara simulada hay **una sola** alarma "Cámara sin conexión" en **menos de 3 minutos**, y al volver se registra la recuperación.
- **Dos** cámaras caídas generan **dos** avisos (verifica la corrección de §3.2).
- Al caer un nodo NVR: **un solo** aviso "Nodo NVR sin conexión", sin una alarma por cada cámara del nodo; al volver, se reconcilia.
- Una cámara central marcada `continuous` que no recibe datos genera "Cámara sin grabar"; al reanudar, se resuelve.
- Auditoría: filtrar por fecha/usuario/acción/texto devuelve lo esperado; el CSV abre en Excel con acentos correctos (BOM) y separador `;`.
- Lista de comprobación: refleja el estado real (p. ej. respaldo sin ejecutar aparece en atención) y cada enlace lleva al ajuste.
- Las pruebas actuales de alarmas, auditoría y video siguen pasando sin cambios.

## 5. Decisiones necesarias

| # | Tema | Propuesta |
|---|---|---|
| D1 | Ritmo del watcher | Cada 60 s; offline tras 2 ciclos fallidos (~2 min, dentro del límite de 3). |
| D2 | Sonda RTSP de cámaras bajo demanda | Escalonada, unas pocas por ciclo; ¿cuántas como máximo por minuto? Propuesta: 10. |
| D3 | "Cámara sin grabar" en nodos NVR | Fuera de 1.22.1 (el agente solo da un conteo). ¿Se acepta dejarlo para cuando el agente informe por cámara? |
| D4 | Auto-resolución de alarmas de cámara | Al recuperarse, cerrar el evento automáticamente y registrarlo (sin intervención del operador). |
| D5 | Alcance de la lista de comprobación | Los 6 puntos de §3.5. ¿Agregar o quitar alguno? |

## 6. Archivos que se tocan (previsto)

- Nuevo: `server/src/services/cameraHealth.js`; arranque en `server/src/index.js`.
- `server/src/services/mediamtx.js` (helper `runtimePaths()`), `server/src/services/alarms.js` (dedup + registro), `server/src/services/nvr.js` (alarma de nodo + supresión), `server/src/db.js` (migración `alarm_events.camera_id`; definiciones de alarma sembradas).
- `server/src/routes/misc.js` (filtros + CSV de auditoría), `server/src/services/reports/definitions.js` (texto libre), posible endpoint de la lista de comprobación.
- `shared/pages/AuditTask.jsx`, `shared/pages/SecurityTask.jsx`, `shared/pages/ReportsTask.jsx` (patrón CSV), y textos de alarma/auditoría (`services/auditDescribe.js`).
- Pruebas: `server/test/` (salud de cámaras, dedup de alarmas, filtros/CSV de auditoría, lista de comprobación) y, si aplica, el simulador en `tools/onvif-sim`.

Sin cambios en el protocolo del agente NVR.
