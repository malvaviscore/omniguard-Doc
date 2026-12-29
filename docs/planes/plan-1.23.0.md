# OmniGuard 1.23.0: HTTPS, llamadas y avisos en la web, segundo factor

Base: 1.22.0. Desarrolla F4.2 de [plan-fase4-consola-unica-nvr.md](plan-fase4-consola-unica-nvr.md) y el apartado 1.23.0 de [plan-mejora-genetec.md](plan-mejora-genetec.md).

Reglas generales
- El puerto 3000 (HTTP) sigue igual: escritorios anteriores, nodos NVR y MediaMTX no notan cambios.
- Nunca se envía HSTS: afecta a todo el host y rompería `http://<servidor>:3000`.
- Ningún secreto (clave privada, contraseña de PFX, clave TOTP, código, reto, contraseña SIP) va a logs, auditoría ni respuestas, salvo la clave TOTP al propio usuario durante el alta.
- Textos de interfaz en español, mismo estilo que el resto. Un fallo de HTTPS o telefonía nunca impide arrancar.

## Puertos (cambio pedido por el usuario el 2026-12-22; manda sobre cualquier mención a 3000 o 3443 en este documento)
- La aplicación usa **80 para HTTP y 443 para HTTPS**. Las direcciones que se muestran son `http://<servidor>` y `https://<servidor>`, sin puerto cuando es el estándar.
- **El 3000 sigue escuchando** como puerto de compatibilidad (`PORT`): escritorios ya instalados, nodos NVR, MediaMTX (`authHTTPAddress`) y scripts lo usan. Nuevas variables: `HTTP_PORT` (80; 0 = no abrir) y `HTTPS_PORT` (443; 0 = desactivar). En las pruebas y al ejecutar sin instalador no se abren salvo que se definan; las fijan el instalador de Windows y el servicio de Linux.
- **Puerto ocupado** (caso real: BioStar 2 usa el 443 en el PC del usuario): nunca se detiene ni se modifica el otro programa. HTTPS prueba 443 y, si está ocupado o sin permiso, usa **3443** (`HTTPS_FALLBACK_PORT`); HTTP 80 ocupado: se sigue solo con el 3000. En ambos casos el servidor arranca, lo registra en el log y lo informa en `/api/system/tls`, en `/api/system/health` y en la página «Seguridad». Se vuelve a intentar el puerto estándar al reiniciar. Comprobar en Windows la detección cuando el otro programa escucha solo en IPv4 o solo en IPv6.
- Los tres puertos HTTP/HTTPS entregan sus eventos al mismo servidor. La redirección opcional se aplica en 80 y 3000 y usa el puerto HTTPS real, omitido si es 443.
- Firewall de Windows: reglas para 80, 443 y 3443 con los perfiles de siempre; el 3000 se conserva. Linux: `AmbientCapabilities=CAP_NET_BIND_SERVICE` y `CapabilityBoundingSet` en el servicio (compatible con `NoNewPrivileges`), sin ejecutar como root.
- Contrato: `GET /api/system/tls` y `health.https` agregan `requestedPort`; se agrega `http: { port, requestedPort, compatPort, error }` en las dos. `port` es el real. `GET /api/tls/info` devuelve el puerto HTTPS real.
- Escritorio: una dirección sin puerto es válida (`http://<servidor>` = 80, `https://<servidor>` = 443). La configuración guardada con `:3000` no se cambia. El ejemplo y el valor por defecto pasan a no llevar puerto y, si se escribe solo un nombre o IP, la prueba intenta 80 y luego 3000, y guarda la que respondió. El `default-config.json` del equipo servidor sigue en `http://localhost:3000`, que siempre está disponible.
- `Origin` y `Host` se comparan normalizando los puertos por defecto.

## A. Servidor e instalación

### A1. Certificados (`server/src/services/tls/`)
- Dependencia nueva: `node-forge` (solo para X.509 y PFX). Claves con `node:crypto` (RSA 2048; generación asíncrona).
- Carpeta `<datos>/tls`: `ca.crt` (PEM, público), `ca.key.enc`, `server.crt`, `server.key.enc`, y para el certificado propio `custom.crt` y `custom.key.enc`. Las claves van cifradas con `encryptSecret`; escritura atómica (tmp + rename).
- `<datos>` se toma de la carpeta de la base, igual que `dataDir()` en `services/backup/settings.js`, para que las pruebas no toquen `server/data`.
- CA «OmniGuard CA <equipo>»: 10 años, `basicConstraints` crítico CA:TRUE pathlen 0, `keyUsage` keyCertSign+cRLSign, SKI. Lleva **`nameConstraints` crítico** (OID 2.5.29.30, valor ASN.1 propio) para que una clave robada no sirva contra sitios de Internet: IP 10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, 100.64/10, ::1/128, fc00::/7, fe80::/10; DNS: nombre del equipo, `localhost`, `local`, `lan`, `internal`, `home.arpa`.
- Certificado del servidor: 397 días, SAN con nombre del equipo, `<equipo>.local`, `localhost`, 127.0.0.1, ::1 y las IP propias que permita la CA; EKU serverAuth, SKI/AKI, número de serie aleatorio positivo, `notBefore` un día antes. Las IP o nombres no permitidos se omiten.
- Revisión al arrancar y cada hora: se renueva si faltan menos de 30 días o si falta en el SAN alguna IP o nombre actual, y se aplica en caliente con `setSecureContext`. Si no se puede leer la clave de la CA (cambió el secreto), se crea una CA nueva y se audita `tls_ca_created`.
- Certificado propio: PEM (certificado con cadena + clave, con frase opcional) o PFX + contraseña (se convierte a PEM; si forge no lo admite, mensaje que pide PEM). Validar: se lee, la clave corresponde, no está vencido, construye un contexto TLS. Avisar (sin impedir) si no cubre la dirección usada. Se puede volver al de OmniGuard. Si el propio falla al arrancar, se usa el de OmniGuard y se informa.

### A2. Servidor HTTPS
- `HTTPS_PORT` (3443 por defecto; 0 lo desactiva). TLS 1.2 mínimo. El servidor HTTPS reenvía sus eventos `request` y `upgrade` al servidor HTTP existente (`httpServer.emit`), así Express, Socket.IO y `/sip` son únicos. Tratar `clientError`/`tlsClientError` sin ruido. Puerto ocupado: aviso y estado de error, sin salir.
- **Cookies:** no distinguen el puerto y una cookie `Secure` bloquearía el ingreso por 3000. Con TLS directo (`req.socket.encrypted`) se usa el nombre `omnicontrol.tls`; en lo demás, `omnicontrol.sid` como hoy. Dos `session()` con el mismo almacén y secreto, elegidas por conexión, también en Socket.IO. `clearCookie` según el caso.
- `req.secure` debe ser verdadero en las peticiones TLS directas.
- Redirección opcional (`redirectHttp`, desactivada): solo GET/HEAD que aceptan `text/html`, fuera de `/api` y `/socket.io`, no `req.secure`, no localhost, y solo si HTTPS está escuchando. 302, conserva ruta y consulta; el destino usa el host de la petición validado.
- `GET /api/tls/ca.crt` público (sin sesión), `application/x-x509-ca-cert`, descarga `OmniGuard-CA.crt`; 404 si hay certificado propio activo.

### A3. Intermediario SIP (`server/src/services/telephony/sipProxy.js`)
- WebSocket en `/sip`, subprotocolo `sip`, en HTTP y HTTPS (`http://localhost` también es contexto seguro). `ws` con `noServer`. Con Socket.IO en `destroyUpgrade: false`, un único manejador cierra los `upgrade` desconocidos (engine.io cortaría a 1 s una conexión lenta a Asterisk).
- Autenticación por la cookie de sesión con las mismas reglas que la API: usuario activo, versión de sesión, contraseña ya cambiada, segundo factor al día, telefonía habilitada. `Origin` obligatorio y con el mismo host y puerto que `Host`. Rechazos con 401/403/503 antes de aceptar.
- Hacia Asterisk: `wss://<127.0.0.1 o publicHost>:<wssPort>/ws`; se compara la huella SHA-256 en `secureConnect`, antes de enviar nada, y si no coincide se corta. Reutilizar `certFingerprint()`.
- Límites: 5 por usuario, mensajes de 64 KB, cola acotada mientras conecta (10 s), latido, control de `bufferedAmount`. Cierre mutuo. Se cierran al revocar las sesiones del usuario, cerrar sesión, desactivarlo o deshabilitar la telefonía.
- `/api/me/sip` agrega `proxyPath: '/sip'` sin cambiar los campos actuales.

### A4. Segundo factor (`server/src/services/totp.js`, `server/src/routes/`)
- TOTP RFC 6238: SHA-1, 6 dígitos, 30 s, ventana ±1, clave de 160 bits cifrada con `encryptSecret`. Comparación en tiempo constante. **Un código no sirve dos veces:** se guarda el último paso usado con un `UPDATE … WHERE last_step < ?` atómico.
- 10 códigos de recuperación de un solo uso (≥ 60 bits, formato legible con guiones), guardados con HMAC; se muestran una sola vez.
- QR generado en el servidor con `qrcode-generator` como SVG (`data:image/svg+xml;base64,…`).
- Exigencia por rol (tabla o ajuste): por defecto, Administrador. Un usuario exigido y sin alta tiene **7 días** desde su primer ingreso con 1.23.0 (`totp_deadline`, se fija una vez); durante el plazo la interfaz permite «Más tarde». Pasado el plazo el servidor responde 403 `TOTP_SETUP_REQUIRED` a todo salvo me, cerrar sesión, cambio de contraseña y alta. Excepción: tokens creados por escritorios anteriores (`tokens` con marca de cliente antiguo) siguen funcionando sin alta. Un usuario **con** alta nunca entra sin código.
- Freno propio para códigos (`createLoginThrottle()` aparte): acertar la contraseña no lo reinicia; solo un código correcto. Reto en memoria: aleatorio, 5 min, 5 intentos, ligado a usuario, versión de sesión, IP y tipo (web/escritorio).
- Al completar el alta o al restablecer se revocan las demás sesiones (se conserva la actual en el alta).
- Auditoría con texto en `auditText.js`: `totp_enabled`, `totp_disabled`, `totp_reset`, `totp_failed`, `totp_recovery_used`, `totp_codes_regenerated`, `totp_policy_changed`, `tls_ca_created`, `tls_cert_renewed`, `tls_custom_installed`, `tls_custom_removed`, `tls_redirect_changed`.
- Recuperación local si el único administrador pierde el teléfono y los códigos: `src/cli/segundo-factor.js <usuario>`, expuesto en `omnicontrol-servidor.ps1 -Accion RestablecerSegundoFactor -Usuario <u>` y documentado para Linux.

### A5. Respaldo, instalación y documentos
- El respaldo y la restauración incluyen `tls/` (así los puestos siguen confiando). Los respaldos de 1.22.0 se restauran igual.
- `omnicontrol-servidor.ps1`: regla de firewall TCP 3443 (mismos perfiles), `HTTPS_PORT` como los demás puertos, y tras arrancar importa `<datos>\tls\ca.crt` en `LocalMachine\Root` quitando las CA anteriores de OmniGuard de **este** equipo (huella guardada en `install-info` o archivo propio, nunca por coincidencia de nombre). Al desinstalar se quita por esa huella. Un fallo aquí solo avisa.
- `installer.nsh`: textos con el puerto 3443 y la dirección `https://<ip>:3443`; en «Solo Cliente», si junto al instalador existe `OmniGuard-CA.crt` (o `/CA=<ruta>`), se importa con `certutil -addstore -f Root`, tras preguntar cuando no es silencioso. Mantener UTF-8 con BOM.
- `deploy/instalar-linux.sh`, servicio, `restaurar-linux.sh` e `INSTALAR-LINUX.md`: puerto 3443, dirección HTTPS, cómo confiar en la CA.
- Corregir de paso: `instalar-nvr-linux.sh --desinstalar --borrar-datos` borra la carpeta de grabaciones predeterminada aunque diga lo contrario (debe conservarla, salvo una opción explícita `--borrar-grabaciones`); y `tools/asterisk/README.md` indica mal la carpeta de `telephony.json` (va en `data`).
- Versión 1.23.0 en `desktop/package.json` y `nvr-agent/package.json` (UTF-8 sin BOM). `packaging/preparar-servidor.ps1` debe incluir las dependencias nuevas.

## B. Interfaz (`shared/`, `client/`, `desktop/`)
- **Teléfono:** `PhoneProvider`, `CallPopups` y `PhoneIndicator` pasan a `shared/phone/` y se montan en las dos aplicaciones. `jssip` se agrega a `client` y se carga con `import()` solo si la telefonía está habilitada. Escritorio: conexión directa con huella fijada, como hoy. Web: `ws(s)://<location.host><proxyPath>`.
  - Web sin contexto seguro: estado nuevo `insecure` con «Las llamadas en la web necesitan la dirección segura» y enlace a `https://<host>:<puerto>` si HTTPS está activo. No intenta registrar.
  - Web con varias pestañas del navegador: `navigator.locks` para que registre solo una; las demás muestran «El teléfono está activo en otra pestaña» y toman el relevo si se cierra.
  - Permiso de micrófono denegado: mensaje claro al llamar o contestar. Revisar `QuickCall`, `Calls`, `MapsLive`, `AlarmView` y los pasos «Llamar» para que funcionen en la web.
- **Avisos del sistema:** para alarmas nuevas (con el mismo criterio que hoy hace sonar o mostrar la alarma a ese usuario) y llamadas entrantes, solo si la ventana está oculta o sin foco. Se activan con un clic en el menú del usuario (el navegador pide permiso ahí, nunca al cargar) y se recuerdan por equipo. `tag` por alarma; más de 3 en 10 s se agrupan. Al pulsar: enfoca y abre la alarma. En el escritorio: `setAppUserModelId` con el `appId` del instalador, permiso `notifications` solo para la propia app, e IPC para traer la ventana al frente.
- **Ingreso:** segundo paso en los dos `Login` (código, o «Usar un código de recuperación»), con `autocomplete="one-time-code"`, foco automático, «Volver», y esperas/errores del servidor.
- **Alta y cuenta:** pantalla de alta (QR, clave manual, confirmar con un código, mostrar códigos de recuperación con copiar/descargar y casilla «Los guardé»), obligatoria o con «Más tarde» según `me`; y sección «Segundo factor» en la página de cambio de contraseña (estado, activar, regenerar códigos, desactivar si el rol no lo exige).
- **Usuarios:** columna o indicador de segundo factor y «Restablecer segundo factor» con confirmación.
- **Página nueva «Seguridad»** (solo rol Administrador, junto a «Respaldo»): dirección HTTPS, certificado (origen, nombres, vencimiento, huella), descarga de la CA con instrucciones para los puestos, cargar certificado propio (PEM o PFX) y volver al de OmniGuard, redirección, y roles con segundo factor obligatorio.
- `SystemBanner`: aviso de certificado propio por vencer (< 30 días) o vencido y de HTTPS que no pudo iniciar.
- Escritorio: el servidor puede configurarse como `https://…:3443` si el equipo confía en la CA; un certificado no confiable debe dar un mensaje comprensible en la prueba de conexión. Nunca se aceptan certificados inválidos.

## C. Contrato de API
| Ruta | Detalle |
|---|---|
| `POST /api/auth/login` y `/desktop/login` | El cliente nuevo envía `totp: true`. Con alta: `200 { totpRequired: true, challenge, expiresIn }` sin sesión ni token. Si no envía `totp` y el usuario tiene alta: `403 { error: 'TOTP_CLIENT_OUTDATED', message }` |
| `POST /api/auth/login/totp` | `{ challenge, code }` (código o de recuperación). Responde lo mismo que el login de su tipo (`{user}` o `{token,user}`), más `recoveryCodesLeft` si usó uno. Errores: `401 INVALID_CODE`, `401 CHALLENGE_EXPIRED`, `429 TOO_MANY_ATTEMPTS { retryAfterSec }` |
| `GET /api/auth/me` y `user` del login | Agregan `totp: { enabled, required, deadline, mustSetup }` (`mustSetup` = exigido, sin alta y plazo vencido) |
| `GET /api/auth/totp` | `{ enabled, required, enabledAt, recoveryCodesLeft }` |
| `POST /api/auth/totp/setup` | `{ password }` → `{ secret, otpauth, qr }` (pendiente 10 min). Con alta activa: `{ password, code }` para cambiar de teléfono |
| `POST /api/auth/totp/enable` | `{ code }` → `{ recoveryCodes }` |
| `POST /api/auth/totp/recovery-codes` | `{ password, code }` → `{ recoveryCodes }` |
| `POST /api/auth/totp/disable` | `{ password, code }`; `409 TOTP_REQUIRED_BY_ROLE` si el rol lo exige |
| `POST /api/users/:id/totp/reset` | Mismo permiso y reglas de jerarquía que restablecer la contraseña. Nunca el propio (`409 TOTP_SELF_RESET`). La lista de usuarios agrega `totpEnabled` |
| `GET/PUT /api/system/totp-policy` | `{ roles: [{ id, name, required }] }` / `{ roleIds: [] }`; solo rol Administrador |
| `GET /api/system/tls` | `{ enabled, listening, port, error, source: 'omniguard'\|'custom', names, notBefore, notAfter, fingerprint, issuer, caFingerprint, caNotAfter, redirectHttp, warnings: [] }`; solo rol Administrador |
| `PUT /api/system/tls` | `{ redirectHttp }` |
| `POST /api/system/tls/custom` | `{ format: 'pem', cert, key, passphrase? }` o `{ format: 'pfx', pfx (base64), passphrase? }`, hasta 256 KB; `400 VALIDATION { message }` |
| `DELETE /api/system/tls/custom` | Vuelve al de OmniGuard |
| `GET /api/system/health` | Agrega `https: { enabled, listening, port, notAfter, source, error }` |
| `GET /api/tls/info` | Público: `{ httpsPort: n \| null }` (para el enlace seguro desde la página HTTP) |

## Aceptación
1. En `https://<servidor>:3443`, con la CA instalada, sin avisos: el operador recibe y contesta llamadas, abre la puerta y recibe avisos de alarma.
2. Un código no sirve dos veces; los códigos de recuperación, una sola.
3. Un escritorio 1.22.0 sigue entrando por 3000 (usuario sin alta) y recibe un mensaje claro si el usuario tiene alta.
4. Sesiones abiertas a la vez en 3000 y 3443 del mismo equipo no se estorban.
5. Una CA o certificado con nombres fuera de las restricciones es rechazado por OpenSSL y Chromium.
