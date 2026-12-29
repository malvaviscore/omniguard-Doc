# OmniControl

Aplicación web de seguridad electrónica con control de acceso basado en roles, monitoreo en vivo de dispositivos por MQTT y auditoría.

- **Servidor**: Node.js (ESM) + Express + SQLite (`better-sqlite3`) + Socket.IO + broker MQTT embebido (`aedes`).
- **Cliente**: React + Vite (CSS propio, tema oscuro).

## Requisitos

Node.js 20 o superior (probado con 22) y npm.

## Instalación

```powershell
npm run install:all
```

## Uso

| Comando | Descripción |
|---|---|
| `npm run dev` | Servidor (http://localhost:3000) y Vite (http://localhost:5173) en paralelo. Abrir el puerto 5173. |
| `npm run build` | Compila el cliente en `client/dist`. |
| `npm start` | Inicia el servidor, que sirve `client/dist` en http://localhost:3000. |
| `npm run simulate -- --username cam01 --password secreto123 --deviceId 1` | Simulador de dispositivo MQTT. |

Para producción: `npm run build` y luego `npm start`.

## Primer ingreso

Existe el usuario `admin` **sin contraseña**. Ingresá con usuario `admin` y contraseña vacía; el sistema obliga a definir una nueva (mínimo 8 caracteres) antes de poder usar cualquier otra función. Mientras no se cambie, toda la API responde `403 PASSWORD_CHANGE_REQUIRED`.

## Roles

- **Administrador**: todo (usuarios, dispositivos, auditoría, reconocer alarmas).
- **Operador**: ver dispositivos y monitoreo, reconocer alarmas.
- **Visor**: solo lectura de dispositivos y monitoreo.

No se puede eliminar ni desactivar al último Administrador.

## Dispositivos y MQTT

1. Como administrador, crear el dispositivo en la tarea **Dispositivos** definiendo usuario y contraseña MQTT (el ID del dispositivo se muestra en la pestaña "Conexión MQTT").
2. El dispositivo se conecta al broker con esas credenciales:
   - MQTT TCP: puerto `1883`
   - MQTT sobre WebSocket: puerto `8883`
3. Solo puede publicar en `omnicontrol/devices/{id}/health` y suscribirse a `omnicontrol/devices/{id}/#` (donde `{id}` es su propio ID).
4. Payload JSON de ejemplo: `{"status":"online","uptime":120,"temp":31.5,"rssi":-60}`. `status` puede ser `online`, `alarm` o `fault` (por defecto `online`).
5. Si no hay health por más de `HEALTH_TIMEOUT_SEC` segundos (30 por defecto), o el cliente se desconecta, el dispositivo pasa a `offline`.

Simulador (ejemplo):

```powershell
npm run simulate -- --host localhost --port 1883 --username cam01 --password secreto123 --deviceId 1 --interval 5
```

También por variables de entorno: `MQTT_HOST`, `MQTT_PORT`, `MQTT_USERNAME`, `MQTT_PASSWORD`, `DEVICE_ID`, `INTERVAL`, `ALARM_RATE`.

## Variables de entorno del servidor

| Variable | Default | Descripción |
|---|---|---|
| `PORT` | 3000 | Puerto HTTP |
| `MQTT_PORT` | 1883 | Puerto MQTT TCP |
| `MQTT_WS_PORT` | 8883 | Puerto MQTT sobre WebSocket |
| `HEALTH_TIMEOUT_SEC` | 30 | Segundos sin health para marcar offline |
| `SESSION_SECRET` | generado en `server/data/.secret` | Secreto de sesión |
| `LOGIN_RATE_MAX` | 10 | Intentos de login fallidos por IP cada 15 min |
| `DB_FILE` | `server/data/omnicontrol.db` | Archivo SQLite |

## Notas de seguridad

- Contraseñas de usuarios y de dispositivos con hash bcrypt (costo 12, librería `bcryptjs`); nunca se devuelven hashes por la API.
- Cookie de sesión `httpOnly`, `sameSite=lax`. Las sesiones se guardan en memoria (se pierden al reiniciar el servidor).
- El broker MQTT y la cookie no usan TLS; para exponer a Internet colocar un proxy inverso con HTTPS/TLS.
