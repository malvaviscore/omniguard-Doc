# Publicar e instalar

Contenido: versión nueva · este PC · Raspberry · Windows Server · página web · si algo sale mal

## Versión nueva

1. **Pruebas** del servidor (y de `nvr-agent` si cambió) sin fallos.
2. **Número:** `python .claude/skills/omniguard/scripts/subir_version.py X.Y.Z`. Cambia los tres archivos que lo llevan, en
   UTF-8 sin BOM (un BOM rompe la lectura de `package.json`).
3. **Compilar**, desde `omnicontrol/desktop` y en segundo plano (unos 8 minutos):
   `powershell -ExecutionPolicy Bypass -File ../packaging/build-paletas.ps1 -Paleta ambas`
4. **Revisar el resultado** en `desktop/release`: sumas SHA-256, paleta y versión en `brand.json`, que la corrección esté dentro del
   paquete y que no haya `.ogkey`, `.pub`, `.lic`, `.db`, `.secret` ni `.env`.
5. **Copiar** a `brand/OmniGuard-<Color>/instalador/`: solo la versión vigente. Las anteriores quedan en `desktop/release`.
6. **Preguntar** dónde instalar. Un equipo por vez; primero la Raspberry, que es el servidor.
7. Actualizar el plan de la versión, la memoria y, si cambió algo visible, los manuales.

Archivos por versión: `OmniGuard-Setup-<v>-<Color>.exe`, `omnicontrol-linux-<v>-<color>.tar.gz`, `OmniGuard-NVR-Setup-<v>.exe`,
`omniguard-nvr-linux-<v>.tar.gz`. **Rojo y Azul son la misma aplicación** con otra paleta: instalar una reemplaza a la otra.

## Este PC (solo cliente)

Es cliente a propósito: el servidor del sitio es la Raspberry. No espere servicios de OmniGuard aquí.

- Cierre la aplicación y lance el instalador Azul con `/MODE=client`, con elevación normal (`-Verb RunAs`). El usuario acepta el
  permiso de Windows y termina el asistente.
- Compruebe versión del `.exe`, desinstalador y conexión con `https://192.168.1.11`.

En un PC que sí sea servidor, revise antes de instalar que OmniGuard siga instalado y la fecha de creación de
`C:\ProgramData\OmniControl`: dos veces los datos se habían borrado desde el desinstalador y "se conservan los datos" habría sido falso.

## Raspberry (192.168.1.11, usuario `server`)

Raspberry Pi 4 de 2 GB, Debian 13 arm64, paleta Azul. SSH entra con la llave de este PC; **sudo lo escribe el usuario**.
Servicios: `omnicontrol`, `mediamtx`, `asterisk`, `nftables`, `omniguard-sitio`, `omniguard-tunel`,
`omniguard-n8n`, `omniguard-cloudflare`. Grabaciones en un SSD USB montado en `server/data/recordings`; si falta el disco no se graba en la tarjeta SD, a propósito.

1. Crear `~/instalacion-<v>` y copiar el `.tar.gz` azul con su `.sha256`.
2. Preparar los guiones desde esta skill y copiarlos:
   `sed "s/__VERSION__/<v>/g; s/__PALETA__/azul/g" assets/raspberry/actualizar.sh` (igual con `ensayo.sh`).
3. **Ensayar** sin sudo: `bash ~/instalacion-<v>/ensayo.sh` instala en una carpeta aparte, con copia de los datos y otros puertos.
   Borre la carpeta `ensayo` al terminar: contiene copia de la base y del secreto.
4. Anotar cuántos usuarios, dispositivos, acreditaciones y cámaras hay.
5. Lanzar en una **pestaña de terminal** del usuario: `ssh -t server@192.168.1.11 "bash ~/instalacion-<v>/actualizar.sh"`. Él
   escribe la contraseña. Muestre la pestaña y dígale qué texto verá al terminar.
6. Comprobar `~/omnicontrol/VERSION`, los ocho servicios, integridad y conteos de la base, disco montado, respuestas 200 y la
   corrección publicada.

## n8n y avisos por correo

n8n (Podman, servicio `omniguard-n8n`) envía un correo por cada solicitud de la página web. Escucha solo en `127.0.0.1:5678`: no se
abre a la red ni a los túneles. Usa unos 600 MB de memoria. Fuentes en `sitio/despliegue/n8n/`; diseño en `docs/planes/plan-n8n-avisos.md`.

- **Entrar:** `ssh -N -L 127.0.0.1:5678:127.0.0.1:5678 server@192.168.1.11` y luego `http://localhost:5678`. La cuenta es del usuario.
- **Si no llega un correo:** `journalctl -u omniguard-sitio | grep Aviso` (solo registra fallos) y `journalctl -u omniguard-n8n`.
  `HTTP 500` con `534` o `535` es la contraseña de aplicación de Gmail; `ECONNREFUSED`, n8n apagado. El sitio reintenta cada
  5 minutos, y cada hora después de 12 intentos: nada se pierde. En el buzón, la columna «Aviso» muestra el estado.
- **Instalar o actualizar:** en el primer arranque n8n crea su clave de cifrado unos 30 segundos después de responder; antes de eso no
  acepta credenciales. El flujo tarda otros 30 segundos en activarse tras cada inicio.
- **Licencias desde el buzón** (diseño en `docs/planes/plan-buzon-licencias.md`): botón «Generar licencia» en cada solicitud. Pide el
  `.req` por correo con un enlace personal, comprueba el `.lic` cargado y lo envía al cliente. Se firma en la mini aplicación, nunca
  en el sitio. Los correos a clientes salen por `CORREO_URL` (flujo `omniguardCliente1`) y solo con un botón del buzón.
- **Cambiar los flujos:** `sitio/despliegue/n8n/3-actualizar-flujos.sh` respalda n8n, carga los dos flujos, publica el sitio y vuelve
  atrás si algo falla. Conserva la credencial de Gmail y el destino. Pide al lado los dos `.json`, `remitente`, `publicar.sh` y `sitio/`.
- **Si cambia la clave pública** en `server/src/license-keys.json`, copiarla a `sitio/servidor/claves-licencia.json` (hay prueba).
- **Publicar el sitio no toca los avisos:** su ajuste está aparte, en `omniguard-sitio.service.d/30-avisos.conf`.

## Windows Server (segundo sitio, 10.9.2.112)

Windows Server 2022 en máquina virtual, paleta **Rojo**, con un Asterisk aparte. No se accede desde aquí: el usuario copia
`OmniGuard-Setup-<v>-Rojo.exe`, respalda y elige **Servidor + Cliente**. Puede saltar versiones. Los comandos para ese equipo van
en un bloque `text`, no `powershell`, porque el botón de ejecutar los correría en este PC.

## Página web

Vive en `/opt/omniguard-sitio`; los datos, en `/var/lib/omniguard-sitio`; el puerto 3842 se publica en
**https://omniguard.cl** con un túnel de Cloudflare (`omniguard-cloudflare`, desde el 2026-12-29). La dirección anterior de ngrok
(`omniguard-tunel`) sigue activa hasta que el usuario pida retirarla. La dirección de los correos está en `SITIO_URL`.

- **Instalador:** `sitio/despliegue/instalar-cloudflare.sh`; se puede repetir y conserva el token. Las rutas (dominio → servicio) se
  editan en Cloudflare: Networking > Tunnels > túnel > Routes, siempre con `http://127.0.0.1:3842`.
- **Límite de salida:** `/etc/omniguard-cloudflare/salida.nft`, incluido desde `/etc/nftables.conf`, impide que el túnel llegue a otro
  puerto o equipo. Si se reemplaza `nftables.conf`, conserve la línea `include`.
- **DNS:** los registros MX, SPF, `autodiscover`, `enterprise…` y `MS=` son del correo de Microsoft 365 del usuario: no borrarlos.
- **Bandeja desde fuera:** Tailscale (`sitio/despliegue/instalar-tailscale.sh`; confirme con `systemctl is-active tailscaled`). El
  cortafuegos solo acepta por `tailscale0` el 8081. Va con `netfilter-mode=off`: esas dos reglas están en `nftables.conf`, no las quite.
  Tailscale SSH está activo desde el 2026-12-29: lo atiende tailscaled antes del cortafuegos, con la cuenta de Tailscale del usuario.
- **Al publicar estilos o scripts,** Cloudflare puede servir los antiguos hasta una hora: Caching > Purge Everything.

1. `node --test` en `sitio/` y revisión en pantalla: computador, tableta y celular. Los estáticos se guardan una hora en el navegador.
2. Comparar `/opt/omniguard-sitio` con la versión anterior, por si hubo cambios hechos allí.
3. Copiar el sitio sin `datos/` ni `test/` a `~/sitio-<fecha>/sitio` y `assets/raspberry/publicar-sitio.sh` a `~/sitio-<fecha>/`.
4. Ensayar allí con otros puertos y datos temporales. No envíe solicitudes falsas a producción.
5. En la terminal del usuario: `ssh -t server@192.168.1.11 "sudo bash /home/server/sitio-<fecha>/publicar.sh"`. Respalda y vuelve
   atrás solo si alguna página no responde.
6. Comprobar https://omniguard.cl (y ngrok, con la cabecera `ngrok-skip-browser-warning: 1` para saltar el aviso). En este PC el archivo
   `hosts` puede desviar el dominio: use `curl --doh-url https://cloudflare-dns.com/dns-query`.

Contraseña del buzón, la escribe el usuario:
`ssh -t server@192.168.1.11 "sudo -u omniguard-sitio env SITIO_DATOS=/var/lib/omniguard-sitio /usr/local/bin/node /opt/omniguard-sitio/servidor/clave.js"`

## Si algo sale mal

- **Volver atrás en la Raspberry:** `~/omnicontrol-backup-<fecha>` (instalación) y `~/instalacion-<v>/base-antes-de-<v>.db`.
- **Sin conexión con el servidor:** `systemctl status omnicontrol`, `journalctl -u omnicontrol -n 80` y si otro programa tomó el
  80 o el 443. Un servicio detenido puede estarlo a propósito: pregunte antes de iniciarlo.
- **"No me aparece nada en la terminal":** muestre la pestaña correcta en la aplicación; sudo no muestra lo que se escribe.
- En Git Bash, `tar` interpreta `C:` como otro equipo: use `--force-local`. Una ruta como `/tmp/x` no es la misma para los programas
  de Windows.

## Copia en GitHub

El proyecto de trabajo no es un repositorio. La copia está en `C:\Users\fabia\GitHub\omniguard` (fuera de OneDrive, cuenta `malvaviscore`, privada).
`python omnicontrol/tools/github/exportar.py` la actualiza y falla si encuentra claves; después: revisar `git status`, commit y push si el
usuario lo pide. Se omiten a propósito `.ogkey`, `.pub`, bases, instaladores, datos de simuladores y `docs/seguridad`. La portada se edita en
`tools/github/README-repositorio.md`. No la haga pública sin que el usuario lo pida: hay direcciones internas y planes con fallas conocidas.
