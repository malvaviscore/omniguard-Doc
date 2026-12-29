# Instalación manual en Linux

Probado en Raspberry Pi OS 64 bits; sirve para Debian/Ubuntu (arm64, amd64 o armv7).

## Requisitos
- Node.js 22 o superior y npm (`node -v`).
- `curl`, `tar`, `sha256sum` (vienen en el sistema).
- Usuario con `sudo` (solo para instalar los servicios).
- Recomendado: `ffmpeg` (`sudo apt install ffmpeg`). Convierte a H.264 el video H.265 para los equipos que no lo admiten; sin él, esos equipos no ven esas cámaras. Si se instala después, reinicie el servicio `omnicontrol`.

## Instalar o actualizar

```bash
cd /tmp
tar -xzf omnicontrol-linux-<version>.tar.gz
cd omnicontrol-<version>
bash deploy/instalar-linux.sh
```

Opciones:
- `--dir <carpeta>`: destino (por defecto `~/omnicontrol`).
- `--sin-mediamtx`: no descarga ni instala MediaMTX (sin video en vivo).
- `--sin-servicios`: solo copia archivos y dependencias; no toca systemd.

Qué hace:
1. Si ya hay una instalación, la copia a `~/omnicontrol-backup-<fecha>` (sin grabaciones, respaldos ni copias previas) y **conserva** `server/data` (base de datos, `.secret`, licencia) y `deploy/mediamtx.yml`.
2. Copia servidor y web, y corre `npm ci --omit=dev`.
3. En una instalación nueva pone las IP LAN del equipo en `webrtcAdditionalHosts` de `mediamtx.yml`.
4. Si no existe `~/.local/bin/mediamtx`, descarga MediaMTX v1.22.1 desde GitHub y verifica su SHA-256.
5. Instala `omnicontrol.service` y `mediamtx.service` **solo si no existen** (las unidades existentes se respetan) y reinicia ambos. Si una unidad anterior no define `HTTPS_PORT`, agrega `omnicontrol.service.d/10-puertos.conf` con los puertos 80 y 443; si `mediamtx.service` no permite escribir grabaciones, agrega `mediamtx.service.d/10-grabaciones.conf`.

## Después
- Licencia: al entrar por primera vez se pide cargarla. Genere allí la solicitud (.req) y cargue el archivo .lic recibido.
- Telefonía: `sudo bash tools/asterisk/install-asterisk-linux.sh` desde la carpeta extraída y reinicie `omnicontrol`.
- Consola web: `http://<ip>` y, con certificado, `https://<ip>` (el puerto 3000 sigue abierto para escritorios anteriores, nodos NVR y MediaMTX). Instalación nueva: usuario `admin` con la **contraseña en blanco** (vacía); se pide cambiarla al entrar.
- Logs: `journalctl -u omnicontrol -f` y `journalctl -u mediamtx -f`.
- Firewall (si usa ufw): abrir 80/tcp, 443/tcp, 3443/tcp (alternativa de HTTPS), 3000/tcp, 1883/tcp, 8883/tcp, 8889/tcp y 8189 tcp/udp a la LAN. Ver `README-video.md`.

## Puertos y dirección segura (HTTPS)
El servicio define `HTTP_PORT=80`, `HTTPS_PORT=443`, `HTTPS_FALLBACK_PORT=3443` y `PORT=3000`, y abre los puertos bajos con `CAP_NET_BIND_SERVICE` (no se ejecuta como root). Si otro programa ocupa el 443, HTTPS usa el 3443; si ocupa el 80, queda solo el 3000. No se toca al otro programa; el aviso aparece en el log y en la página **Seguridad**. `0` desactiva un puerto.

OmniGuard crea su propia autoridad certificadora (CA). Para que un puesto confíe en `https://<ip>`, descargue la CA desde la página **Seguridad** (o `http://<ip>/api/tls/ca.crt`, o `server/data/tls/ca.crt`) e instálela:

- Windows: `certutil -addstore -f Root OmniGuard-CA.crt` (consola de administrador).
- Debian/Ubuntu: `sudo cp OmniGuard-CA.crt /usr/local/share/ca-certificates/ && sudo update-ca-certificates`. Chrome y Firefox en Linux usan su propio almacén: importarla en la configuración de certificados del navegador.

Compruebe la huella con la que muestra la página Seguridad. También se puede cargar allí un certificado propio.

## Segundo factor
Si el único administrador pierde el teléfono y los códigos de recuperación:

```bash
cd ~/omnicontrol/server && node src/cli/segundo-factor.js <usuario>
```

## Respaldo y restauración
El respaldo cifrado se configura en la pantalla **Respaldo** (solo Administrador). Para restaurar un archivo `.ogbak` (o una copia de `server/data/pre-actualizacion/`):

```bash
bash ~/omnicontrol/deploy/restaurar-linux.sh /ruta/omniguard-respaldo-....ogbak
```

Detiene el servicio, pide la contraseña del respaldo, restaura y lo vuelve a arrancar. Lo anterior queda en `server/data/antes-de-restaurar-<fecha>/`. Opciones: `--dir <instalación>`, `--port <puerto>`, `--si` (sin preguntar).

## Volver a la versión anterior
```bash
sudo systemctl stop omnicontrol
mv ~/omnicontrol ~/omnicontrol-fallida && mv ~/omnicontrol-backup-<fecha> ~/omnicontrol
sudo systemctl start omnicontrol
```
