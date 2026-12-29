# Plan de mejora: OmniGuard frente a Genetec Security Center

Fecha: 2026-12-21 · Base: OmniGuard 1.21.0 · Estado: **1.21.1, 1.22.0 y 1.23.0 implementadas ([detalle de 1.23.0](plan-1.23.0.md)); 1.23.1 (Yoosee) instalada; la fase 1.22.1 (salud de cámaras y auditoría) implementada y en publicación como **1.23.2**; 1.24.0 y 1.25.x instaladas; 1.26.0 pasó a ser [licencias](plan-1.26.0-licencias.md), implementada y armada; las reglas de acceso y lo siguiente se corrieron un número y están pendientes**

> Numeración corrida el 2026-12-23: la 1.24.0 pasó a ser [el servidor como NVR](plan-1.24.0.md) y la 1.25.0, [módulos y telefonía en el instalador](plan-1.25.0.md). Las etapas siguientes se movieron dos números.

## 1. Resumen

- **OmniGuard ya está bien cubierto** en incidentes, protocolos, automatizaciones, mapas, telefonía y credenciales DESFire.
- **Las mayores diferencias** están en reglas de acceso (horarios, feriados, visitantes, antipassback), continuidad (respaldo, salud de cámaras), seguridad de cuentas y evidencia de video.
- **Antes de sumar funciones** hay que corregir un fallo de grabación (1.21.1) y cerrar la base de seguridad y respaldo (1.22.0).
- Si hay que parar en algún punto, **hasta la 1.28.0 queda un producto coherente**.

Genetec se usa solo como inspiración funcional: no se copian textos, pantallas ni marca.

## 2. Corrección urgente: grabaciones que se borran

**Fallo comprobado en 1.21.0.** Al apagar la grabación de una cámara del servidor central, se borran sus grabaciones de más de un día, aunque tenga 15 días de retención.

- **Causa:** `confOf` (`server/src/services/mediamtx.js`) no envía `recordDeleteAfter` cuando la cámara no graba, y MediaMTX aplica su valor por defecto (`1d`).
- **Prueba:** MediaMTX 1.22.1 aislado con archivos falsos. Borró el de 3 días de una cámara apagada sin retención y conservó el de una cámara apagada con `360h`.
- **Efecto contrario:** los archivos de una cámara eliminada no se borran nunca. En la prueba, los de una cámara que ya no estaba configurada quedaron en disco.
- **Nodos NVR:** tienen el mismo defecto. `confFromDesc` (`nvr-agent/src/mediamtx.js`) solo fija la retención mientras la cámara graba, y la plantilla no define otra.

**Mientras no se corrija:** no apagar la grabación de una cámara, esté en el servidor central o en un nodo, si se necesita su historial.

## 3. Comparación

Fuente de Genetec: **D** = documentación oficial leída · **B** = solo resultado de búsqueda, sin poder abrir la página. Los estados de OmniGuard salen de leer el código, no de probar cada función.

| Tema | Genetec | Fuente | OmniGuard 1.21.0 | Versión propuesta |
|---|---|---|---|---|
| Horarios de apertura de puertas con excepciones | Sí | D [1] | No | 1.27.0 |
| Dos personas y escolta de visitantes | Sí | D [1] | No | 1.30.0 (sin escolta) |
| Antipassback suave, estricto y con perdón | Sí | D [2] | No | 1.30.0 |
| Gestión de visitantes | Sí | B | No | 1.30.0 |
| Niveles de amenaza | Sí | D [3] | No; solo prioridad 1 a 5 | 1.28.0 |
| Alarma confirmada por un segundo evento | Sí | D [4] | No | 1.28.0 |
| Automatizaciones con horario | Sí | D [5] | **Sí**, con condiciones y bloques si/entonces | Se agregan plantillas |
| Informe periódico por correo y aviso de equipo caído | Sí | D [6] | Informes solo a pedido; sin correo | 1.28.0 |
| Incidentes y procedimientos guiados | Sí (Mission Control) | B | **Sí**, con editor de flujo y transferencia | — |
| Monitor de salud | Sí | D [7] | Parcial: equipos y nodos NVR, no cámaras ni disco central | 1.22.0 y 1.22.1 |
| Puntaje de seguridad | Sí | D [8] | No | 1.22.1, como lista de comprobación |
| Respaldo de la base | Sí | D [9] | No | 1.22.0 |
| Alta disponibilidad del servidor | Sí | D [9] | No | Fuera de este plan |
| Grabación por evento con pre-evento | Sí | D [10] | Solo continua | 1.31.0, versión simple |
| Grabación redundante | Sí | D [11] | No | A demanda |
| Protección de grabaciones de alarma | El operador no puede detenerlas | D [10] | No hay tramos protegidos | 1.29.0 |
| Marcadores y reproducción sincronizada | Sí | B | No | 1.29.0 |
| Exportación firmada | Sí | B | MP4 sin firma | 1.29.0 |
| Cifrado del archivo de video | Sí | D [12] | No | Fuera de este plan |
| Permisos por grupo de entidades | Sí (particiones) | B | Por módulo; quien ve video ve todas las cámaras | 1.31.0 |
| Federación de sitios | Sí | D [13] | No | Fuera de este plan |
| Directorio corporativo | Sí | B | No | A demanda |
| API pública y webhooks | Sí | B (no se confirmó el soporte de webhooks) | No | Webhooks en 1.28.0; API a demanda |
| App móvil | Sí | D [14] | No | F4.2 mejora la web; app aparte |

**Sin confirmar en Genetec:** límite de aforo, conteo de evacuación, segundo factor, webhooks y precios.

## 4. Las diez mejores ideas

1. Aviso cuando una cámara se cae o debería grabar y no graba.
2. Respaldo cifrado, con restauración probada.
3. Lista de comprobación de seguridad con enlace a cada ajuste.
4. Horarios y feriados para personas y puertas.
5. Niveles de amenaza que restauran el estado anterior al terminar.
6. Alarma confirmada por un segundo evento, para reducir falsas alarmas.
7. Informes programados por correo y plantillas de automatización.
8. Evidencia protegida, con motivo, huella y firma verificable.
9. Antipassback y visitantes, con modo suave por defecto.
10. Permisos de cámara por grupo de dispositivos.

## 5. Fases

Cada fase es una versión instalable, con pruebas y los instaladores Rojo y Azul. Tamaños: S pequeño, M medio, L grande.

### 1.21.1 Correcciones (S)

- Enviar siempre la retención de la cámara, grabe o no.
- Limpiar los archivos de cámaras eliminadas al cumplirse su retención, no de inmediato.
- Permitir abrir, liberar y bloquear puertas con la licencia vencida. Hoy `/api/devices/:id/door` no figura entre las rutas permitidas (`server/src/license.js`).
- **Llamadas rápidas** (pedido del 2026-12-21): al pulsar el usuario en la barra superior se abre la lista de contactos para llamar, sin salir del mapa.
- El actualizador de Linux no debe copiar las grabaciones. Hoy copia toda la carpeta (`deploy/instalar-linux.sh`) y puede llenar el disco.

**Aceptación:** al apagar una cámara, los archivos dentro de su retención se conservan; los vencidos se borran. Comprobado con un MediaMTX aislado, en central y en nodo.

### 1.22.0 Cuentas, respaldo y disco (M)

- **Cuenta `admin` inicial:** código de un solo uso mostrado por el instalador. Hoy acepta la contraseña vacía desde cualquier equipo hasta el primer cambio. Las instalaciones que ya la cambiaron no notan nada.
- **Intentos fallidos:** espera creciente por cuenta e IP, además del límite actual por IP. Nunca bloqueo permanente, para que nadie pueda dejar fuera al administrador.
- **Sesiones:** cambiar la contraseña cierra también las sesiones web y sus conexiones en vivo. Hoy solo cierra las del escritorio.
- **Respaldo** diario y manual, cifrado con contraseña: base, secreto de cifrado, fotos, mapas, audios, licencia y configuración. Sin grabaciones. El secreto es indispensable: sin él no se recuperan las claves de cámaras, NVR, SIP ni DESFire.
- **Restauración** por comando, con el servicio detenido. Respaldo automático antes de cada actualización.
- **Disco central:** aviso por porcentaje y por GB libres. La base y las grabaciones comparten disco por defecto.

**Aceptación:** `admin` sin contraseña se rechaza desde otro equipo; restaurado en un equipo limpio, se ve una cámara guardada y se lee una tarjeta existente; una contraseña errónea o un archivo dañado no alteran nada.

### 1.22.1 Salud de cámaras y auditoría (M)

- Vigilancia escalonada de cámaras. Las que graban o usan inicio rápido se miran en MediaMTX; las demás, con una consulta RTSP ligera, porque estar desconectadas es normal si nadie las ve.
- Alarmas "Cámara sin conexión" y "Cámara sin grabar". Si cae un nodo, un solo aviso, no uno por cámara.
- Cambio previo necesario: hoy una alarma ya activa ignora la siguiente activación (`server/src/services/alarms.js`), así que una segunda cámara caída no avisaría. Se distinguirá por origen.
- Auditoría con filtros (fecha, usuario, acción, texto) y exportación CSV.
- Lista de comprobación de seguridad.
- **Sincronización de video:** MediaMTX oculta las claves en su API y el servidor reenvía cada minuto la configuración de las cámaras con contraseña. No corta la grabación, pero conviene evitarlo.

**Aceptación:** al apagar una cámara simulada hay una sola alarma en menos de 3 minutos y se registra la recuperación; dos cámaras caídas generan dos avisos.

### 1.23.0 HTTPS, llamadas y avisos en la web (L)

- Lo ya aprobado en [F4.2](plan-fase4-consola-unica-nvr.md), con nuevo número de versión.
- Segundo factor con aplicación de códigos (TOTP), exigible por rol, con códigos de recuperación.

**Aceptación:** la de F4.2; un código no sirve dos veces; un escritorio anterior sigue entrando por el puerto 3000.

### 1.27.0 Reglas de acceso: horarios y feriados (L)

- Horarios semanales con varios tramos, cruce de medianoche y feriados, por persona y zona. Lo existente queda como "Siempre".
- Apertura programada de puertas, opcionalmente tras el primer ingreso válido.
- Un solo modo efectivo por puerta, con prioridad: amenaza, operador, horario, normal.
- Una sola zona horaria configurable. Hoy la vigencia usa la hora del servidor y las automatizaciones, la de Chile.
- Retención del historial de accesos configurable. Hoy se borra a los 30 días.
- Simulador: "¿podría entrar esta persona, aquí, a esta hora?".

**Aceptación:** pruebas de minuto límite, medianoche, feriado y cambio de hora; las pruebas actuales de acceso pasan sin cambios; un reinicio durante una apertura recupera el modo correcto.

### 1.28.0 Respuesta coordinada (L)

- Niveles de amenaza con privilegio propio, motivo y confirmación. Nunca bloquean la salida y restauran lo anterior al terminar, incluso tras un reinicio.
- Alarma confirmada por un segundo evento dentro de un plazo.
- Correo con cola persistente, informes programados y plantillas de automatización.
- Webhooks firmados. Se bloquean los destinos del propio servidor y la red local exige lista explícita.

**Aceptación:** subir, reiniciar y bajar la amenaza deja cada puerta como estaba; con el correo caído, el mensaje sale una sola vez al volver; un webhook no puede apuntar al propio servidor.

### 1.29.0 Evidencia de video (M/L)

- Marcadores con nota, también desde la alarma.
- Tramos protegidos: se copian a una carpeta de evidencia con cupo, vencimiento y motivo, fuera del alcance de la retención.
- Exportación con motivo, huella SHA-256 y firma, más un verificador.
- Reproducción sincronizada de hasta 4 cámaras.

**Aceptación:** un tramo protegido se reproduce después de borrarse el original; cambiar un byte hace fallar el verificador; desfase entre cámaras medido y menor a 1 segundo.

### 1.30.0 Visitantes, antipassback y dos personas (L)

- Visitantes con anfitrión, vigencia corta, entrada, salida y lista de presentes.
- Antipassback suave (registra) y estricto (deniega), con perdón y reinicio diario. Siempre permite salir.
- Dos personas: segunda tarjeta distinta dentro de un plazo.
- Exige definir el sentido de cada lector. Hoy el servidor recibe el número de lector y lo ignora.

**Aceptación:** una segunda entrada sin salida se registra o deniega según el modo; el perdón actúa de inmediato y queda auditado.

### 1.31.0 Eventos de cámara y permisos por cámara (L)

- Eventos ONVIF (movimiento, cruce de línea, manipulación) como disparadores, con marcadores automáticos sobre la grabación continua.
- Permisos de cámara por grupo de dispositivos, con una única función de autorización.

**Aceptación:** una prueba automática recorre todas las rutas de video, reproducción, mapas, alarmas, informes y PTZ con un usuario sin acceso; eventos probados con al menos dos marcas reales.

## 6. Fuera de este plan

| Idea | Motivo |
|---|---|
| Decisión de acceso sin servidor, PIN, esclusas | Requieren firmware en los controladores |
| Aforo | Depende de que la presencia de 1.30.0 sea confiable |
| NVR de respaldo | Posible, pero duplica conexiones y disco. Primero, avisar bien de la caída |
| Directorio corporativo, API pública | Cuando un cliente lo pida |
| Alta disponibilidad, federación, sitios | Exigen cambiar la base de datos y casi todas las consultas |
| Marca de agua y cifrado de grabaciones | La marca obliga a recodificar; el cifrado complica la recuperación |
| MQTT con TLS | Depende del firmware de cada equipo; iría aparte y opcional |

## 7. Decisiones necesarias

Si no hay objeción, se usa la recomendación.

| Versión | Decisión | Recomendación |
|---|---|---|
| 1.22.0 | Destino del respaldo | Otro disco o carpeta de red; 7 diarios y 4 semanales |
| 1.22.0 | Contraseña de respaldo olvidada | No recuperable; se advierte al crearla |
| 1.22.0 | Disco casi lleno | Avisar al 90 % o con menos de 10 GB libres; detener la grabación local cuando quede libre menos del 3 % (entre 2 y 10 GB) |
| 1.23.0 | Segundo factor | Obligatorio para Administrador, opcional para el resto |
| 1.27.0 | Historial de accesos | 180 días, según la política de datos de cada cliente |
| 1.28.0 | Amenaza y puertas de salida | Nunca bloquear la salida |
| 1.30.0 | Antipassback | Suave por defecto; un equipo por sentido |

## 8. Riesgos

| Riesgo | Mitigación |
|---|---|
| Dejar gente encerrada o fuera | Salida mecánica independiente, modo que solo registra y pruebas con simulador |
| Si el servidor cae, ninguna tarjeta abre a través de él | Documentar la contingencia; confirmar qué hace el firmware |
| Migraciones sin vuelta atrás | Respaldo automático previo y prueba con una base antigua |
| Una ruta olvidada muestra video sin permiso | Una sola función de autorización y prueba por ruta |
| Mucho alcance para un equipo pequeño | Cada versión se instala sola y se puede parar tras 1.28.0 |

**Por confirmar durante el desarrollo:** comportamiento del firmware sin servidor, eventos ONVIF de las cámaras reales, datos de actividad que entrega MediaMTX y si la licencia está ligada al equipo.

## 9. Fuentes

Documentación de Genetec consultada el 2026-12-21. Algunas páginas son de la versión 5.12 y otras de la 5.13 o 5.14.

1. [Configuración de puertas](https://techdocs.genetec.com/r/en-US/Security-Center-Administrator-Guide-5.13/Door-configuration-tabs)
2. [Antipassback](https://techdocs.genetec.com/r/en-US/Security-Center-Administrator-Guide-5.13/Applying-antipassback-to-areas)
3. [Niveles de amenaza](https://techdocs.genetec.com/r/en-US/Security-Center-Administrator-Guide-5.13/Threat-level-actions)
4. [Alarmas por evento](https://techdocs.genetec.com/r/en-US/Security-Center-Administrator-Guide-5.13/Setting-up-alarms-using-event-to-actions)
5. [Evento a acción](https://techdocs.genetec.com/r/en-US/Security-Center-Administrator-Guide-5.13/Creating-event-to-actions)
6. [Escenarios de automatización](https://techdocs.genetec.com/r/en-US/Automation-Scenarios-for-Security-Center-5.13)
7. [Monitor de salud](https://techdocs.genetec.com/r/en-US/Security-Center-Administrator-Guide-5.12/About-the-Health-Monitor-role)
8. [Puntaje de seguridad](https://techdocs.genetec.com/r/en-US/Security-Center-Administrator-Guide-5.12/How-the-Security-score-widget-works)
9. [Alta disponibilidad y respaldo](https://techdocs.genetec.com/r/en-US/Security-Center-Administrator-Guide-5.13/About-the-high-availability-features-in-Security-Center)
10. [Grabación de cámaras](https://techdocs.genetec.com/r/en-US/Security-Center-Administrator-Guide-5.13/Configuring-recording-settings-for-cameras)
11. [Respaldo del grabador](https://techdocs.genetec.com/r/en-US/Security-Center-Administrator-Guide-5.13/Archiver-failover)
12. [Cifrado de video](https://techdocs.genetec.com/r/en-US/Security-Center-Administrator-Guide-5.13/What-is-fusion-stream-encryption)
13. [Federación](https://techdocs.genetec.com/r/en-US/Security-Center-Administrator-Guide-5.13/Creating-and-configuring-a-Security-Center-Federation-role)
14. [Aplicación móvil](https://techdocs.genetec.com/r/en-US/Security-Center-Administrator-Guide-5.12/About-Genetec-Mobile)
