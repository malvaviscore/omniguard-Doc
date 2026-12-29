# OmniGuard Desktop

Cliente de escritorio para Windows (Electron + React + Vite) de OmniGuard. Es la aplicación de **operación**: video en vivo y control de acceso. La web sigue siendo la consola de configuración.

Comparte con la web el código de `../shared` (estilos, marca, tema, iconos, layout y cliente API) mediante el alias Vite `@shared`.

## Requisitos

Node.js 20+ y npm. Para generar el instalador: Windows x64 (no se compilan módulos nativos; no hace falta Visual Studio).

## Comandos

```powershell
cd desktop
npm install
npm run dev     # recompila el renderer al guardar (vite build --watch) y abre Electron. Ctrl+R recarga.
npm run build   # solo compila el renderer en dist-renderer/
npm start       # abre Electron con lo ya compilado
npm run dist    # compila y genera el instalador NSIS x64: release/OmniGuard-Setup-<version>.exe
```

Variable de entorno opcional `OMNICONTROL_USER_DATA=<carpeta>` para aislar los datos de usuario (pruebas). Con `--remote-debugging-port=9333` se puede inspeccionar con CDP.

## Uso

1. **Primer arranque - Servidor**: URL del servidor (por defecto `http://192.168.1.11:3000`) y, opcional, URL de video si MediaMTX no está en el mismo host (por defecto `http://<host del servidor>:8889`). *Probar conexión* consulta `/api/auth/me` desde el proceso principal.
2. **Login** (usuario/contraseña). La app obtiene un **token Bearer** (`POST /api/auth/desktop/login`), válido 30 días y renovable por uso. Si el usuario debe cambiar la contraseña, se muestra el cambio obligatorio.
3. **Inicio**: tiles según permisos (Video en vivo: `video` lectura; Control de Acceso: `access` lectura). Barra superior con usuario, roles, tema, cerrar sesión e indicador de conexión con el servidor.
4. **Video en vivo**: árbol de cámaras (con estado), grilla 1/4/9/16. Doble clic en una cámara la asigna a la celda seleccionada; también se puede arrastrar a una celda. Doble clic en una celda = pantalla completa; botón *Pantalla completa* para toda la grilla. La disposición se recuerda (localStorage). Cada celda muestra conectando / en vivo / error (con reintento automático y backoff, pidiendo ticket nuevo) / códec no soportado.
5. **Control de Acceso**: dispositivos agrupados (Controladores, Lectores, Expansores E/S, Sin identificar) con estado en vivo. Pestañas Identidad y alta/edición/eliminación (permiso `write`), Información, **Salidas** (activar / desactivar / pulso por salida; permiso de operar: Administrador, Supervisor, Operador o `write`) y **Eventos** (entradas en vivo + historial reciente).

## Seguridad

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. El preload solo expone: leer/guardar configuración del servidor, probar el servidor, leer/guardar/borrar el token y abrir enlaces externos (solo `https:`).
- El token se guarda cifrado con `safeStorage` (DPAPI de Windows) en `%APPDATA%/OmniControl/token.bin`. Si el cifrado no está disponible, el token no se persiste.
- La UI se carga por el protocolo `app://omnicontrol` (no `file://` ni remoto) con una CSP estricta: `connect-src` solo permite el servidor configurado (http/ws) y MediaMTX (`:8889` del mismo host o la URL de video configurada).
- Se bloquean la navegación fuera de `app://omnicontrol`, `window.open` y `<webview>`; solo se concede el permiso de pantalla completa.
- El servidor habilita CORS **solo** para `app://omnicontrol` (variable `DESKTOP_ORIGINS`), con `Authorization` permitido y sin credenciales (cookies).

## Video (WHEP)

`src/components/whep.js` implementa el cliente WHEP: `RTCPeerConnection` recvonly (video + audio), espera ICE completo y hace `POST` del SDP a `whepUrl` con `Authorization: Bearer <ticket>`; al cerrar hace `DELETE` del recurso. No usa trickle ICE (el answer de MediaMTX ya incluye sus candidatos). El ticket (120 s) se pide en cada conexión a `GET /api/video/cameras/:id/live`. Requiere MediaMTX en el servidor: ver `../deploy/README-video.md`.

## Endpoints que usa

`POST /api/auth/desktop/login|logout`, `GET /api/auth/me`, `POST /api/auth/change-password`, `GET /api/video/cameras`, `GET /api/video/cameras/:id/live`, `GET/POST/PUT/DELETE /api/devices` (categoría `access`), `POST /api/devices/:id/command` (`{output, action}`), `GET /api/access/events`, `GET /api/access/devices/:id/events?limit=50`, y Socket.IO (`auth: {token}`) con los eventos `device:update`, `device:removed` y `access:event`.

## Instalador

`npm run dist` genera `release/OmniGuard-Setup-<version>.exe` (NSIS, x64, instalación por usuario, directorio elegible). Al actualizar desde una instalación "OmniControl" (<=1.6.x) se conserva la carpeta de instalación, los datos (`C:\ProgramData\OmniControl`), `%APPDATA%\OmniControl` y los servicios (`OmniControlServer`, `OmniControlMediaMTX`, que pasan a mostrarse como "OmniGuard ..."). El instalador no está firmado (Windows SmartScreen mostrará una advertencia). El icono se generó a partir de `../client/public/favicon.svg` (`build/icon.ico`, `build/icon.png`).
