# Funcionalidades y reglas de negocio

Contenido: módulos · roles · video y grabación · acceso y tarjetas · alarmas y protocolos · automatizaciones · mapas · telefonía · informes · licencias · cuentas y respaldo · página web

Detalle de campos y rutas: `omnicontrol/README.md`. Uso paso a paso desde la pantalla: manual de usuario en `docs/manual-usuario/`.

## Módulos

- **Siempre incluidos:** video en vivo, grabación, mapas, dispositivos, usuarios, auditoría, respaldo, seguridad, licencia, monitoreo.
- **A elección:** `alarms`, `automations` (requiere alarms), `access`, `credentials` (requiere access), `reports`, `telephony`.
- Un opcional está activo si lo eligió el administrador, lo incluye la licencia y su requisito está activo.
- Desactivar no borra datos ni permisos.

## Roles

Solo Administrador, Supervisor y Operador; un usuario puede tener varios y rige el nivel más alto (`none`, `read`, `write`) por
módulo. Las acciones sobre incidentes, llamadas y grabaciones usan además privilegios sueltos (`server/src/constants.js`).
Nadie administra a quien tenga más permisos que él.

## Video y grabación

- Cámaras por ONVIF, RTSP directo o Yoosee; detección de rutas por marca, PTZ, calidad SD/HD automática por celda.
- **El servidor graba por defecto.** Al agregar un NVR dedicado, las cámaras pasan a grabar ahí solas; también se pueden arrastrar
  al NVR en Dispositivos. No hay vuelta automática al servidor si ese NVR cae.
- Modos por cámara: automático, siempre, nunca.
- Retención calculada según disco libre (con margen), calidad y compresión: 1 a 365 días.
- **No se borra video salvo por falta de espacio** o por la retención fijada. Con el disco crítico se detiene la grabación local.

## Control de acceso y tarjetas

- Lectores, controladoras y expansores por MQTT, con entradas y salidas tipificadas (puerta, botón de salida, cerradura, sirena).
- **Decide el servidor:** compara la tarjeta con la base (estado, vigencia, zonas, RUN, empresa, contador de emisión) y pulsa la
  cerradura. Cada intento queda registrado con su motivo.
- Tarjetas MIFARE DESFire EV1 a EV3, archivo de 64 bytes cifrado: número, RUN, empresa, caducidad y zonas (1 a 256). Se eligió
  llevar esos datos en la tarjeta para que un lector pueda decidir sin servidor en el futuro.
- Cambiar RUN, empresa, zonas o caducidad exige **regrabar** la tarjeta.
- Las claves DESFire no salen del servidor; el lector solo retransmite comandos. Perder el perfil deja las tarjetas irrecuperables.
- El número de tarjeta es correlativo y no se reutiliza. Se graba con lector USB PC/SC (escritorio) o con un lector por MQTT.
- Todavía **no hay** horarios, feriados, visitantes ni antipassback.

## Alarmas, incidencias y protocolos

- Prioridad 1 a 5; ícono, color y sonido por tipo; activación manual, por estado de dispositivo o por entrada.
- Estados: Nuevo, En curso, En espera, Resuelto, Cerrado, más personalizados. Tomar, liberar, transferir, reenviar, vincular.
- Los protocolos son diagramas de flujo: preguntas, ramas paralelas, esperas, acciones automáticas y llamadas.
- Una incidencia con pasos obligatorios pendientes no se cierra, salvo con privilegio y motivo.
- Exportación en XML, PDF, HTML o ZIP. Perfiles de operador y trabajo colaborativo.

## Automatizaciones

Disparan por alarma, estado, entrada u horario; admiten condiciones y bloques SI/SINO, con protección contra bucles.

## Mapas

Planos PNG, JPG o WebP (15 MB) con cámaras, dispositivos y enlaces entre planos. El marcador verde depende solo de que una salida
de cerradura esté activa.

## Telefonía

Intercomunicadores SIP con Asterisk: llamadas, abrir puerta durante la llamada, grabación, megafonía y llamadas rápidas. El
usuario puede escribir la contraseña SIP del equipo. Se usa Asterisk propio, instalado por OmniGuard, o uno existente que no sea
FreePBX.

## Informes

En pantalla, CSV o Excel y PDF con la marca y la paleta de la instalación.

## Licencias

1. En Configuración > Licencia se genera el `.req` con los datos físicos del servidor.
2. El usuario lo abre en su mini aplicación (`tools/licencias`), elige módulos y vencimiento y emite el `.lic`.
3. Se carga en la misma pantalla y OmniGuard se activa sin reiniciar.

- Sin licencia no se abre ningún módulo; no hay demostración. Las cámaras ya configuradas siguen grabando.
- Vencida: solo lectura, con la operación permitida. Otro equipo: 15 días de gracia.
- El mismo `.lic` sirve al reinstalar en el mismo equipo. Contrato de archivos: `docs/formato-licencias.md`.

## Cuentas, conexión segura y respaldo

- Contraseñas nuevas: 12 caracteres para Administradores, 8 para el resto; se rechazan las comunes.
- HTTPS con autoridad propia: cada puesto debe confiar en `OmniGuard-CA.crt`. Si se regenera, hay que instalarla otra vez.
- Respaldo cifrado diario o manual. La contraseña de respaldo no se puede recuperar.

## Página web (`sitio/`)

Inicio, Productos, Quiénes somos, Solicita una demo, Adquiere una licencia, Privacidad y 404 con Vigi en 3D. Los formularios de
demo y licencia guardan en un buzón privado con contraseña (puerto 8081). Cada solicitud nueva genera un aviso por
correo mediante n8n, sin el `.req`. Los datos de la empresa salen de
`empresa.json`; si faltan no se muestran, y **no se inventan**.

En una solicitud de licencia, **Generar licencia** pide el `.req` al cliente (correo con enlace personal de 30 días), comprueba el
`.lic` que se carga (firma, equipo, `.req` y vencimiento) y lo envía por correo. Estados: falta el `.req`, esperando, recibido, licencia
cargada y enviada. Las demos no tienen esta sección.
