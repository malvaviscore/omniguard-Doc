# Plan 1.24.0 — El servidor central como NVR por defecto + retención automática por almacenamiento

Fecha: 2026-12-23. Estado: **compilada e instalada (Azul) el 2026-12-23; falta probar con una cámara real**.

## Objetivo

Que el servidor central (instalado en modo *Servidor + Cliente*) grabe por sí mismo las cámaras
que **no** tienen un nodo NVR dedicado, sin configuración manual por cámara, y que la **retención
(días de grabación) se calcule automáticamente** según el almacenamiento disponible y el consumo
real de cada cámara (que ya refleja calidad y compresión).

Hoy el central **ya es capaz** de grabar cámaras sin NVR (`nvr_id IS NULL` + `record_mode='continuous'`
→ graba el MediaMTX local), pero el valor por defecto es `off`, así que hay que prenderlo a mano por
cámara. Falta la **regla automática** y la **retención por almacenamiento**.

Decisiones del usuario (2026-12-23):
- Grabación **activa por defecto**.
- Las cámaras **actuales** que hoy no graban **deben empezar a grabar**.
- Los días de grabación **se calculan** según almacenamiento + calidad + compresión.
- Presupuesto de espacio: **todo el disco libre, con margen de seguridad**.

---

## Parte A — Grabación automática en el central (server como NVR)

### A.1 Nuevo modo de grabación por cámara: `auto`
`cameras.record_mode` pasa a aceptar tres valores; el nuevo por defecto es `auto`:
- **`auto`** (default): se graba la cámara en el recorder que le corresponde — si tiene nodo NVR, graba
  el nodo; si no tiene NVR, la graba el central (sujeto al interruptor global, A.2).
- **`off`**: nunca se graba (exclusión explícita).
- **`continuous`**: se graba siempre (en el nodo si tiene, o en el central), aunque el interruptor global esté apagado.

Decisión efectiva de grabar en el central:
`nvr_id IS NULL AND (record_mode='continuous' OR (record_mode='auto' AND centralNvr))`.
Para un nodo NVR, `auto` y `continuous` se tratan igual (graba el nodo); `off` no graba.

### A.2 Interruptor global `centralNvr`
Nuevo ajuste en `meta` clave `video_settings` (junto a `quickStart`): `centralNvr` (boolean, **default `true`**).
Texto UI: «El servidor graba las cámaras sin nodo NVR». Es el interruptor maestro para apagar todo el
comportamiento sin tocar cámara por cámara.

### A.3 Migración de cámaras existentes
Migración única (guardada por clave `meta` nueva, p. ej. `central_nvr_v1`):
- `UPDATE cameras SET record_mode='auto' WHERE record_mode='off' AND nvr_id IS NULL` → las cámaras **sin NVR**
  que hoy no graban pasan a `auto` y, con `centralNvr=true`, empiezan a grabar. `continuous` se conserva y las
  de un nodo NVR en `off` quedan en `off`.
- La columna se rehace para que su default sea `auto` (SQLite no permite cambiarlo en el lugar).
- Dejar `centralNvr=true` en `video_settings` si no existe.

### A.4 Archivos a tocar (servidor)
- `server/src/db.js`: cambiar el default de la columna `record_mode` a `'auto'` (migrateNvr, ~línea 1066);
  agregar la migración A.3. No romper columnas/tablas existentes.
- `server/src/services/mediamtx.js`: `isRecording`/`confsFor` (~153, ~183, ~363) y `nodeDescsFor`
  (~216-227) deben reconocer `auto` según A.1; leer `centralNvr` del ajuste de video.
- `server/src/routes/video.js`: `recordingFields` (~145-147) acepta `'auto'`; `GET/PUT /video/settings`
  (~183-195) expone y guarda `centralNvr`.
- `server/src/services/nvr.js`: `moveCamera` (~205-223) — al **volver al central** dejar la cámara en
  `auto` si estaba en `continuous` (o ya en `auto`), para que siga la regla. Una cámara en `off` («Nunca») **no
  se toca**. Aplica a quitarla del NVR, borrar el NVR y `assignCameras`.
- `server/src/services/cameraHealth.js`: la condición de alarma «camera_not_recording» (~105, ~124,
  ~217-218) debe usar la **decisión efectiva** de A.1 (auto+centralNvr), no solo `continuous`. Una cámara en
  `auto` sin streams configurados (sin `live_uri` ni `record_uri`) no la dispara; `continuous` queda como antes.
- `server/src/services/videoSettings.js`: agregar `centralNvr` (default true) al esquema del ajuste.

### A.5 Interfaz
- Selector de grabación por cámara (en `shared/pages/` de video/cámaras): opciones Automático / Siempre /
  Nunca, con ayuda «Automático: el servidor graba si la cámara no tiene NVR».
- Ajustes de Video: interruptor «El servidor graba las cámaras sin nodo NVR».
- Reflejar en `client/` y `desktop/` (comparten `shared`).

---

## Parte B — Retención automática por almacenamiento

### B.1 Medición de consumo real por cámara
MediaMTX expone `bytesReceived` por path en `GET /v3/paths/list` (API 127.0.0.1:9997). Se toman muestras
periódicas y se calcula el bitrate real (Δbytes/Δt) de cada cámara que graba. Esto **ya incluye calidad y
compresión** (resolución, H.264 vs H.265), así que el cálculo es empírico y no requiere que el usuario
cargue parámetros.
- Para una cámara recién agregada sin historial de medición, usar una **estimación a priori** por
  resolución/códec si están disponibles; si no, un bitrate por defecto conservador (configurable, p. ej.
  4 Mbps).
- El bitrate cambia entre día y noche: se usa un promedio de largo plazo (media ponderada por tiempo hasta
  24 h medidas y después media móvil con constante de 24 h). Se guardan en `meta` el promedio y los segundos
  medidos por cámara. Una cámara cuenta como medida recién con 1 h acumulada.

### B.2 Presupuesto de almacenamiento
Sobre el volumen de `recordings` (`ProgramData\OmniControl\recordings` en Windows):
- `margen` = `max(10 GB, 10% de la capacidad del volumen)` (coherente con `diskMonitor.js`).
- `presupuesto` = `espacioLibre + tamañoActualDeGrabaciones − margen` (solo reclama espacio libre; no
  desaloja otros datos del disco).

### B.3 Cálculo y aplicación de días
- `bytesPorDía` = Σ(bitrate medido o estimado de cada cámara que graba en el central) × 86400.
- `días = (presupuesto − reservado) / bytesPorDía`, acotado a `[mínimo 1, máximo 365]`; `reservado` es el
  espacio proyectado de las cámaras con retención manual.
- Si `presupuesto − reservado <= 0` **no se baja a 1 día**: se conservan los días vigentes, se guarda
  `insufficient: true` (expuesto en `GET /api/video/retention`) y la interfaz avisa «Espacio insuficiente».
- Los días solo **bajan** respecto del vigente (15 si no hay cálculo) si el espacio libre es menor que
  `margen × 1,2` **y** pasaron 75 min desde el arranque del proceso: si hay lugar no se borra. Subirlos se
  permite tras 3 minutos de calentamiento.
- El estado guarda `estimate` (lo que cabe hoy; `null` sin reparto o sin espacio), expuesto en
  `GET /api/video/retention` y mostrado en la interfaz («≈ N días»). `days` es lo aplicado en MediaMTX.
- Se aplica como `recordDeleteAfter = días×24h` en los paths del central (vía la config por path de
  MediaMTX, `recordConf`). Un único valor de días para las cámaras en retención **automática**.
- `cameras.retention_days`: `NULL` = **automático** (nuevo default); un número = manual (respeta ese valor
  y no entra en el reparto automático). Hoy el fallback era 15 días fijos; pasa a ser el valor calculado.

### B.4 Recálculo
- Tarea periódica (reutilizar el ciclo de `diskMonitor` cada minuto o un timer propio cada ~15 min) que
  recalcula `días` y actualiza `recordDeleteAfter` **solo si cambió de forma relevante** (p. ej. ±1 día o
  ±10%), para no reconfigurar MediaMTX en cada vuelta. Implementado: al menos 1 día y 10 %; para **subir** por
  simple variación de consumo o disco (mismas cámaras) se exige 25 %, así el ciclo día/noche no hace oscilar.
- Recalcular también al agregar/quitar cámaras, al cambiar `record_mode`/`nvr_id`, y al cambiar `centralNvr`.
- Si el disco entra en estado crítico, sigue vigente la pausa global de grabación de `diskMonitor` (no se
  cambia esa protección).

### B.5 Interfaz
- Mostrar el estimado en Ajustes de Video y/o por cámara: «≈ N días con el almacenamiento actual».
- Si el usuario fija `retention_days` manual en una cámara, se muestra ese valor y se excluye del cálculo.

### B.6 Archivos a tocar (servidor)
- Nuevo `server/src/services/retentionAuto.js`: medición de bitrate, cálculo de presupuesto y días,
  y API interna para que `mediamtx.js` obtenga los días a aplicar.
- `server/src/services/mediamtx.js`: `recordConf`/`confOf` usan los días calculados cuando
  `retention_days IS NULL`.
- `server/src/services/diskMonitor.js` o `index.js`: enganchar el recálculo periódico.
- `server/src/routes/video.js`: exponer el estimado de días (para la UI).

---

## Tests
- `server/test/` — nuevos/ampliados:
  - `record_mode='auto'`: graba en central sin NVR con `centralNvr=true`; no graba con `centralNvr=false`;
    con NVR graba el nodo; `off` nunca; `continuous` siempre.
  - Migración `central_nvr_v1`: `off`→`auto`, `continuous` intacto, `centralNvr` queda en true.
  - `moveCamera`: al volver al central queda `auto`.
  - Retención automática: cálculo de días a partir de bitrate+presupuesto (con MediaMTX simulado),
    acotado a [1,365], y que `retention_days` manual tiene prioridad.
  - `cameraHealth`: la alarma «sin grabar» usa la decisión efectiva.
- Correr toda la suite del servidor y la de UI; mantener verde.

## Versión
Publicar como **1.24.0**. Las «reglas de acceso (horarios/feriados)» pasan a **1.25.0**.

## Fuera de alcance (posible 1.24.1+)
- Cuota de disco por cámara (hoy el reparto es un único valor de días global).
- Control de capacidad del central por número de cámaras (análogo a `max_cameras` del NVR).
- Grabación por eventos/movimiento (hoy es 24 h continua).

---

## Ampliación 1.26.2 (2026-12-24): paso automático al NVR dedicado

Regla del usuario: «por defecto el servidor debe funcionar como NVR; cuando se agregue uno dedicado comienza a grabar ahí».

- NVR nuevo (`nvr_nodes.auto_assign = 1`, casilla marcada por defecto en el alta): la primera vez que responde toma las cámaras que graba el
  servidor, hasta su capacidad. No toma las de «Nunca», las que ya tienen otro NVR ni las UDP si el NVR es anterior a 1.23.1. Ocurre una sola vez.
- Mientras no responde, el servidor sigue grabando. Lo ya grabado en el servidor se sigue viendo (historial de asignaciones).
- Cámara nueva sin grabador elegido: va al NVR en línea con más lugar; si no hay, al servidor (`defaultNodeId`).
- Los NVR que ya existían al actualizar no cambian (`auto_assign = 0`).
- No hay respaldo si el NVR se cae: sus cámaras no graban en el servidor hasta que vuelva (sin cambios respecto de 1.21.0).
- Arrastrar cámaras: desde la lista de Dispositivos hasta el NVR (fila o panel abierto); varias si están marcadas. `PUT /api/nvr/:id/cameras` con `add: true` las suma
  sin quitar las que tiene, respeta «Nunca» y pide confirmar si supera la capacidad.

**1.26.3 (instalada en la Raspberry el 2026-12-24):** huella de Asterisk escrita como AB:CD:… por el instalador de Linux: se normaliza al leer (`telephony/settings.js`), para que conecte el teléfono de la consola web. Prueba en `asterisk-install.test.js`. Puerto por defecto del sitio web: 3842. `tools/datos-prueba` no va en los instaladores.
