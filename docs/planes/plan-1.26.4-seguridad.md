# Plan 1.26.4: correcciones de seguridad

Fecha: 2026-12-25. Estado: **implementado, probado y compilado (Rojo y Azul) el 2026-12-25. Instalado en la Raspberry y en este PC (Solo Cliente) el 2026-12-25; pendiente en Windows Server**. Origen: `docs/seguridad/auditoria-2026-12-25.md`.

## Objetivo

Corregir en el programa A2, A4, M1, M2, M3, M5, M6, M7, M12, B2, B5 y B15. No cambia la forma en que se conectan cámaras, dispositivos, NVR ni intercomunicadores. No hay cambios en la base de datos: se puede volver a la 1.26.3 instalándola encima.

Fuera de esta versión:
- **A1, M4, M13 y el cifrado de MQTT:** obligan a reconfigurar equipos y clientes. Van en una versión propia.
- **M11:** requiere comprar un certificado.
- **A3:** mover el `.ogkey` lo hace el usuario.
- **Resto de las bajas:** B1, B3, B4, B6 a B14 y B16.

## Lo que notará el usuario

| Cambio | Efecto |
|---|---|
| Cambiar la dirección de una cámara | Pide de nuevo la contraseña de esa cámara |
| Cambiar la dirección de Asterisk o probar otra | Pide de nuevo la contraseña de ARI |
| Contraseñas nuevas | 12 caracteres para Administradores, 8 para los demás; se rechazan las comunes y las que contienen el nombre de usuario |
| Contraseñas actuales | Siguen sirviendo; la regla se aplica solo al cambiarlas |
| Primer ingreso de `admin` en blanco y 2FA oculto | Sin cambios |
| Usuarios con permiso sobre Usuarios que no son Administradores | Ya no pueden tocar a quien tenga más permisos que ellos |

## Parte 1. Servidor: ingreso y permisos

### 1.1 Contraseñas (M7)
- Nuevo `server/src/services/passwordPolicy.js`: `checkPassword(password, { username, isAdmin })` devuelve `null` o un mensaje.
- Reglas: largo 12 u 8, máximo 72 bytes (límite de bcrypt), no contener el usuario (si tiene 4 letras o más), no estar en una lista local de contraseñas comunes, no ser un solo carácter repetido ni una secuencia (`12345678`, `abcdefgh`).
- Usarla en `auth.js:315` (cambio), `users.js:57` (alta y restablecimiento, según los roles del destino) y `devices.js:192` (MQTT: mínimo 8 y sin comunes; solo si se cambia).
- Interfaz: `ChangePassword.jsx`, `OperatorPasswords.jsx` y `UsersTask.jsx` muestran la regla y el mensaje del servidor.

### 1.2 Jerarquía de usuarios (M1)
- En `perms.js`, `canManageUser(actor, destino)`: un Administrador puede con todos; los demás, solo si los permisos y privilegios del destino están contenidos en los propios.
- Aplicarla en modificar, restablecer contraseña, quitar segundo factor y eliminar. Se conserva la regla actual del Supervisor sobre Operadores.
- Asignar roles: quien no es Administrador solo asigna roles contenidos en sus propios permisos, y nadie que no sea Administrador cambia sus propios roles.
- Al leer el código apareció un caso más grave que el probado: quien tiene escritura en Usuarios puede restablecer la contraseña de un Supervisor y entrar como él. Esta regla también lo cierra.
- Interfaz: ocultar esas acciones cuando no corresponden; el servidor decide siempre.

### 1.3 Verificación de contraseñas fuera del hilo principal (A2)
- Nuevo `services/passwordHash.js`: un hilo auxiliar (`worker_threads`) ejecuta bcrypt; cola máxima de 50 y, si se llena, responde «ocupado» (503 en la web, rechazo en MQTT).
- Reemplaza todas las llamadas a `bcrypt.compare`, `compareSync` y `hash`. Así, un pico de ingresos no congela puertas, alarmas ni la consola.

## Parte 2. Servidor: MQTT (A2 y B2)

En `mqtt.js` y un nuevo `services/mqttGuard.js`:
- Freno por usuario e IP, reutilizando `createLoginThrottle`, consultado antes de verificar la contraseña. Instancia propia, separada de la web.
- Un dispositivo que ya ingresó bien desde su IP no queda bloqueado por fallos de otras IP.
- Usuario inexistente: se compara con una clave ficticia, para igualar el tiempo.
- Topes: 10 segundos para identificarse, 20 conexiones por IP y 100 en total sin identificar, 256 KB por mensaje. El tamaño se revisa al leer la cabecera del mensaje, antes de guardarlo en memoria.
- En WebSocket: `maxPayload` de 256 KB y los mismos topes.
- Registro resumido, como máximo una línea por minuto e IP.
- Reinicio del servidor con muchos dispositivos: se prueba que 200 vuelvan a entrar. Los que comparten una misma IP reintentan.

## Parte 3. Servidor: contraseñas guardadas (M2 y M3)

- **Cámaras** (`PUT /cameras/:id`): si cambia el host o el puerto de la dirección principal o secundaria, hay una contraseña guardada y no se envía otra, responde 409 `PASSWORD_REQUIRED`. Cambiar solo la ruta, el nombre o la grabación no la pide.
- **Telefonía** (`POST /telephony/test` y `PUT /telephony/settings`): si cambia el protocolo, host o puerto de ARI sin contraseña nueva, responde lo mismo. No se envía ninguna petición.
- Interfaz: el campo se marca obligatorio en cuanto cambia la dirección, con el texto «Cambió la dirección: escriba de nuevo la contraseña».

## Parte 4. Servidor: navegador (M5, M6 y B5)

### 4.1 Cabeceras
Nuevo `services/securityHeaders.js`, antes de las rutas:
- `Content-Security-Policy`: `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob: mediastream:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`.
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, `Permissions-Policy: camera=(), geolocation=(), microphone=(self)`.
- `unsafe-inline` solo para estilos: React y la impresión de credenciales los usan. Mapas y fotos conservan su política propia, más estricta.
- Sin HSTS, porque HTTP sigue activo hasta corregir A1.

### 4.2 Origen de los pedidos
- En `/api`, todo método que no sea GET, HEAD u OPTIONS y use cookie exige que `Origin` coincida con el host. Sin `Origin`, se mira `Sec-Fetch-Site`. Si no coincide: 403 `BAD_ORIGIN`.
- Quedan fuera los pedidos con `Authorization` (escritorio) y `/api/internal`.
- Socket.IO: `allowRequest` con la misma regla más `config.desktopOrigins`.
- Se reutiliza `sameOrigin` de `services/urls.js`.

### 4.3 Nombre de audio
`telephony.js:155`: un nombre mal codificado responde 400.

## Parte 5. Aplicación de escritorio (A4, M12 y B15)

- Electron **45.8.2**, versión exacta. Un reporte de terceros menciona un cierre inesperado de la ventana en 45.8.1 y 45.8.2: se revisa el caso y se prueba la aplicación compilada antes de entregar. Si se reproduce, se detiene la entrega y se informa.
- `electronFuses` en `package.json`: `runAsNode`, `enableNodeOptionsEnvironmentVariable` y `enableNodeCliInspectArguments` en falso; `enableEmbeddedAsarIntegrityValidation` y `onlyLoadAppFromAsar` en verdadero. El proyecto no usa las opciones que se apagan.
- Actualizar `ws` a 8.23 o superior y las herramientas de compilación que tengan corrección compatible. Lo que no la tenga se anota en la auditoría.
- Borrar `desktop/auto.key` y `desktop/auto.crt`.

## Parte 6. Pruebas

**Nuevas**, en `server/test/`:
- `password-policy.test.js`, `user-hierarchy.test.js`, `mqtt-guard.test.js`, `stored-credentials.test.js`, `browser-security.test.js`.
- Repiten los ataques de la auditoría: M1, M2, M3, M6, M7, B2 y B5 deben fallar.
- MQTT: con 40 ingresos simultáneos, la web debe responder en menos de 300 ms (antes, 4 segundos en este PC). Un mensaje de 20 MB corta la conexión.
- Escritorio con `Bearer` y origen `app://omnicontrol` sigue funcionando en API y tiempo real.

**Existentes:** las 520 del servidor, 21 del NVR y 24 del sitio. Las que usan contraseñas cortas se ajustan a la regla nueva, sin relajarla.

**En navegador, sobre una copia:** todas las secciones sin avisos de CSP en la consola del navegador; en particular mapas, fotos, impresión de credenciales, descargas, reproducción, video en vivo y teléfono web.

**Aplicación compilada:** abrir, iniciar sesión, exportar PDF, leer los fuses del `.exe` y comprobar que un `app.asar` alterado no abre.

## Parte 7. Entrega

1. Versión 1.26.4 en `desktop` y `nvr-agent`. El NVR no cambia por dentro; se compila para mantener la misma versión.
2. Compilar Rojo y Azul, y hacer las revisiones habituales de contenido y firmas SHA-256.
3. Copiar a `brand/OmniGuard-<Color>/instalador/`, y actualizar auditoría, planes y memoria.
4. Instalar solo con permiso, en este orden: Raspberry (con ensayo sobre una copia), este PC y Windows Server.

La Raspberry y los clientes 1.26.2 y 1.26.3 siguen siendo compatibles entre sí. Un cliente viejo que cambie la dirección de una cámara verá el mensaje del servidor y podrá escribir la contraseña en su campo actual.

## Riesgos

| Riesgo | Cómo se controla |
|---|---|
| La CSP bloquea algo de la consola web | Recorrido completo en navegador antes de compilar |
| Acceso a través de un proxy que cambia el host | Se prueba con proxy local; el mensaje indica el origen rechazado |
| El freno de MQTT deja afuera un dispositivo mal configurado | Espera máxima de 5 minutos, nunca bloqueo permanente |
| Electron 45.8.2 inestable | Prueba de la aplicación compilada; no se entrega si falla |

## Resultado

- Pruebas: servidor 554 de 554, NVR 21 de 21, sitio 24 de 24. Los ataques de la auditoría, repetidos contra una copia, quedaron bloqueados.
- Consola web: 27 secciones, mapas, fotos, impresión, descargas, audio, video y reproducción, sin avisos de CSP.
- Aplicación Azul compilada con Electron 45.8.2: 25 secciones, video y PDF, sin cierres. El fallo conocido de esa versión (electron/electron#56405) necesita una combinación de CSS que OmniGuard no usa.
- Agregado al plan: filas separadas para verificar contraseñas de la web y de MQTT, con prioridad para la web.
- Sin probar: los instaladores en un equipo real, cámaras, intercomunicadores y dispositivos MQTT reales, y el teléfono web con una llamada.

## Reparto para implementar

El implementer trabaja en tres tandas, una después de la otra porque comparten archivos: Partes 1 y 2; Partes 3 y 4; Parte 5 y ajustes de interfaz. Entre tandas se corren las pruebas y reviso los cambios. Solo puertos alternativos, sin tocar servicios reales, `server/data`, WSL ni la Raspberry.
