# Plan 1.26.1 — Licencia obligatoria, sin demostración

Fecha: 2026-12-24. Estado: **implementado y probado el 2026-12-24 (513 pruebas)**. Va antes de la 1.27.0 (reglas de acceso).

## Pedido
Quitar la licencia demo. En el primer uso no se puede abrir ningún módulo hasta cargar una licencia.

## Recorrido
1. Instalación nueva: `admin` entra con la contraseña en blanco y la cambia, como hoy.
2. En lugar del Inicio aparece la pantalla **Active OmniGuard**, sin menú, pestañas ni módulos. Tiene dos pasos: generar la solicitud (`.req`) y cargar la licencia (`.lic`).
3. Al cargar una licencia válida se abre el Inicio en el momento, sin reiniciar.
4. Un usuario que no es administrador ve: «OmniGuard no tiene una licencia activa. Avise al administrador.»

Rige igual en la web y en la aplicación de escritorio (comparten `shared/shell/AppShell.jsx`).

## Estados

| Situación | Resultado |
|---|---|
| Sin licencia, o archivo guardado no válido | **Bloqueado**: solo Licencia, cambiar contraseña y cerrar sesión |
| Licencia válida | Todo lo licenciado |
| Licencia vencida | Solo lectura, como en la 1.26.0 |
| Licencia de otro equipo ya cargada | 15 días de gracia y después solo lectura, como en la 1.26.0 |
| Se quita la licencia | Bloqueado al instante; se pide confirmación |

## Equipos que ya funcionan
- **Esta PC:** ya tiene la OG-2026-0001. No cambia nada.
- **Un equipo que estaba en demo (Windows Server):** al actualizar queda bloqueado hasta cargar su licencia. No se borra nada.
- Mientras está bloqueado, **las cámaras ya configuradas siguen grabando**, para no perder evidencia, pero no se pueden ver ni reproducir. Los módulos opcionales (alarmas, automatizaciones, acceso, credenciales, informes, telefonía) se detienen.
- La licencia sobrevive a actualizar. Si se borran los datos hay que cargarla otra vez: sirve el mismo `.lic` en el mismo equipo. Conviene guardarlo.

## Cambios

### Servidor
- `license.js`: se quitan la creación y las fechas de la demo; `type` pasa a ser `none` o `full`; nuevo campo `locked`. Las columnas `demo_*` quedan en la base sin uso (no se migra ni se borra nada).
- Sin licencia, `setLicensedModules([])`: ningún opcional activo.
- Nuevo guard `licenseRequired`, después de sesión, contraseña y segundo factor: responde `403 LICENSE_REQUIRED` a todo salvo `/api/license/*`. Las rutas de autenticación y el certificado HTTPS ya van antes.
- También se cierran las vías que no pasan por ese guard: avisos en vivo (Socket.IO), telefonía SIP por WebSocket y boletos de reproducción ya emitidos.
- Los nodos NVR y MediaMTX conservan su comunicación interna: es lo que mantiene la grabación.
- Informes y textos de auditoría: «Sin licencia» en lugar de «Demostración». Los registros viejos se siguen leyendo.

### Interfaz
- Pantalla de activación que reutiliza `LicenseTask.jsx`; `AppShell` la muestra antes de montar pestañas, avisos y teléfono.
- Se quitan la barra de 90 días y los textos de demo.
- Si la licencia se quita o deja de ser válida con usuarios conectados, su pantalla cambia sola.

### Documentos
README y manual de instalación. El instalador no cambia sus pasos.

## Pruebas
- La base de pruebas arranca hoy en demo. El servidor de pruebas se iniciará desde un archivo propio de `server/test` que registra una clave desechable y carga una licencia; **el producto no lleva ninguna variable para saltarse el bloqueo**.
- Instalación nueva: recorrido de los routers montados en `index.js` comprobando que sin licencia todos responden 403, para que una ruta futura no quede abierta por olvido.
- Actualización desde la 1.26.0: con licencia (sigue igual) y en demo (bloqueada, con datos y grabación).
- Quitar y volver a cargar la licencia con sesiones abiertas; usuario no administrador; archivo alterado o de otro equipo.
- Suite completa, recorrido visual en web y escritorio, instaladores Azul y Rojo.

## Límite
Impide usar el producto sin licencia desde la aplicación y la API. No impide que alguien con permisos de administrador y conocimientos altere el programa instalado.
