# Video en vivo: instalación de MediaMTX

OmniGuard no transcodifica ni reenvía video por sí mismo: usa **MediaMTX** (binario aparte, versión probada **v1.22.1**) como servidor de streaming. El servidor de OmniGuard crea una *path* `cam<id>` por cámara en MediaMTX (API de control, solo loopback) y la app de escritorio reproduce por **WebRTC (WHEP)** con un ticket de corta duración.

```
Cámara --RTSP/TCP--> MediaMTX (on-demand) --WebRTC/WHEP--> App de escritorio
                        ^  auth HTTP (POST /api/internal/mediamtx/auth, solo loopback)
                        |
              OmniGuard (3000) --API 127.0.0.1:9997--> crea/borra cam<id>
```

- El stream solo se abre cuando alguien mira (`sourceOnDemand`).
- Las credenciales de la cámara las descifra OmniGuard y solo viajan servidor -> MediaMTX por loopback; nunca llegan a la app.
- Solo H.264 (y los códecs que soporte WebRTC en el cliente). Las cámaras en H.265 o MJPEG se muestran como "códec no soportado": usar un perfil H.264 de la cámara.

## Instalación (Linux arm64, usuario `server`)

```bash
cd /tmp
V=v1.22.1
curl -LO https://github.com/bluenviron/mediamtx/releases/download/$V/mediamtx_${V}_linux_arm64.tar.gz
curl -LO https://github.com/bluenviron/mediamtx/releases/download/$V/checksums.sha256
sha256sum -c --ignore-missing checksums.sha256     # debe decir "OK"
# sha256 esperado: 8e87db9faa4f875a1edbae708cfc817ded30ea24a0a249a7f30ae46015d53bf7
mkdir -p ~/.local/bin
tar -xzf mediamtx_${V}_linux_arm64.tar.gz mediamtx
install -m 755 mediamtx ~/.local/bin/mediamtx
~/.local/bin/mediamtx --version
```

## Configuración

1. `deploy/mediamtx.yml` ya está listo. Ajustar:
   - `webrtcAdditionalHosts`: IP LAN del servidor (por defecto `192.168.1.11`).
   - `authHTTPAddress`: puerto de OmniGuard si no es 3000.
   - `webrtcAllowOrigins`: debe coincidir con `DESKTOP_ORIGINS` de OmniGuard (`app://omnicontrol`).
2. Servicio systemd:

```bash
sudo cp /home/server/omnicontrol/deploy/mediamtx.service /etc/systemd/system/mediamtx.service
sudo systemctl daemon-reload
sudo systemctl enable --now mediamtx
journalctl -u mediamtx -f
```

3. Reiniciar OmniGuard para que cree las paths (también las resincroniza cada 60 s, así que sobrevive a reinicios de MediaMTX).

## Puertos y firewall

| Puerto | Uso | Exposición |
|---|---|---|
| 3000/tcp | OmniGuard (API, Socket.IO) | LAN |
| 8889/tcp | WebRTC signaling (WHEP, HTTP) | LAN |
| 8189/udp y 8189/tcp | Medios WebRTC (ICE) | LAN |
| 9997/tcp | API de control de MediaMTX | **solo 127.0.0.1** (no abrir) |
| 8554/tcp | RTSP de MediaMTX | **solo 127.0.0.1** (no abrir) |

```bash
sudo ufw allow from 192.168.1.0/24 to any port 8889 proto tcp
sudo ufw allow from 192.168.1.0/24 to any port 8189
```

> El video **no** pasa por el túnel de Cloudflare (WebRTC usa UDP/TCP directo). Fuera de la LAN haría falta VPN o un TURN; no está incluido.

## Variables de entorno de OmniGuard

| Variable | Default | Descripción |
|---|---|---|
| `MEDIAMTX_API` | `http://127.0.0.1:9997` | API de control de MediaMTX |
| `MEDIAMTX_PUBLIC_URL` | `http://<host de la petición>:8889` | Base que se entrega a la app para WHEP (`<base>/cam<id>/whep`) |
| `DESKTOP_ORIGINS` | `app://omnicontrol` | Orígenes (coma) autorizados por CORS para la app de escritorio |

## Seguridad

- La lectura de video exige un **ticket HMAC** (120 s, ligado a usuario y path) obtenido en `GET /api/video/cameras/:id/live`; MediaMTX lo valida llamando a `POST /api/internal/mediamtx/auth`, que **solo acepta conexiones loopback** (y rechaza peticiones con cabeceras de proxy).
- Se vuelve a verificar que el usuario siga activo y con permiso `video` (lectura).
- `publish` solo se acepta desde 127.0.0.1 y nunca sobre paths `cam<id>`; `playback` y el resto se deniegan.
- La API (9997) está excluida de la autenticación HTTP porque escucha únicamente en loopback.

## Diagnóstico

- `curl http://127.0.0.1:9997/v3/config/paths/list` lista las paths (deben verse `cam<id>`).
- Log de OmniGuard: líneas `[mediamtx] ...`. Si MediaMTX no responde, OmniGuard sigue funcionando y reintenta cada 60 s.
- "Códec no soportado" en la app: usar un perfil H.264 y volver a **Leer perfiles (ONVIF)**.
