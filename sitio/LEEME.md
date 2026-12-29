# Sitio web de OmniGuard

Sitio público y bandeja privada de solicitudes de licencia y de demo. Node 22, sin dependencias. No lee nada de OmniGuard.

## Arrancar en esta PC

```
cd sitio
node servidor/index.js
```

- Web: http://localhost:3842
- Bandeja: http://localhost:8081 (solo red local)

Otros puertos: variables `SITIO_PORT` y `BANDEJA_PORT`. Datos: `SITIO_DATOS` (por defecto `sitio/datos/`).
Pruebas: `node --test` (usa los puertos 8190 a 8199).

## Contraseña de la bandeja

```
node servidor/clave.js
```

Mínimo 10 caracteres. Se escribe cuando el comando la pide. Para cambiarla, repita el comando.
Sin contraseña, la bandeja solo muestra esta instrucción.

La bandeja usa HTTP dentro de la red local: úsela solo en una red de confianza. No la publique ni abra su puerto en el router.
Se abre con la IP del equipo, `localhost` o un nombre local (`.local`, `.lan`, `.home`).

## Atender la bandeja desde fuera (Tailscale)

`sudo bash despliegue/instalar-tailscale.sh` instala Tailscale, una red privada entre equipos propios. La bandeja no se publica en internet.
El instalador muestra un enlace para autorizar el equipo y, al final, la dirección: `http://100.x.y.z:8081`.

- El celular o notebook necesita la aplicación Tailscale, con la misma cuenta y activa.
- El cortafuegos acepta por Tailscale solo el puerto 8081: ni la consola ni las cámaras.
- SSH desde fuera, opcional: `sudo tailscale set --ssh` (se apaga con `--ssh=false`). Lo atiende Tailscale, no el cortafuegos, y entra con la cuenta de Tailscale, sin la contraseña del equipo. En Access controls, sección `ssh`, deje solo `autogroup:nonroot`.
- En el panel de Tailscale, desactive el vencimiento de clave del equipo (Machines > omniguard > Disable key expiry); si no, habrá que autorizarlo de nuevo cuando venza.
- El instalador también cambia el enlace de los avisos por correo a esa dirección (`40-enlace-bandeja.conf`): abre en cualquier lugar, solo con Tailscale activo.
- Para quitarlo: `sudo tailscale down && sudo systemctl disable --now tailscaled`.

## Aviso por correo con n8n

Cada solicitud nueva se puede avisar a un flujo de n8n en el mismo equipo, que envía el correo. La solicitud se guarda siempre
en la bandeja: el aviso no puede hacer que se pierda. Sin `AVISO_URL` no hace nada.

| Variable | Uso |
|---|---|
| `AVISO_URL` | Dirección del flujo. Solo `http://127.0.0.1:<puerto>/...` o `http://localhost:<puerto>/...` |
| `AVISO_CLAVE_ARCHIVO` | Archivo con la clave compartida (mínimo 32 caracteres). Si falta, se usa `$CREDENTIALS_DIRECTORY/aviso-clave` |
| `BANDEJA_URL` | Opcional, ej. `http://192.168.1.11:8081`: agrega al aviso el enlace a la solicitud |

El sitio envía un POST JSON con la cabecera `X-OmniGuard-Clave`. El flujo debe responder 2xx con `{"ok":true,"numero":"SOL-..."}`
solo después de enviar el correo. Si no, el aviso queda pendiente y se reintenta cada 5 minutos y al reiniciar; tras 12 fallos,
una vez por hora. La bandeja muestra «Enviado» o «Pendiente». El archivo .req no se envía. Las solicitudes guardadas sin la
función activa no se avisan.

## Emitir y enviar licencias desde la bandeja

La licencia **no se firma en el sitio**: la clave privada queda en OmniGuard Licencias, en el PC. La bandeja guía, comprueba y envía.

1. En la solicitud, sección Licencia, botón **Generar licencia**.
2. Sin `.req`: se muestra el correo que va a salir y se confirma. Trae un enlace personal (30 días) para adjuntar el archivo;
   también se puede adjuntar a mano si el cliente responde el correo. Cuando el cliente lo sube, llega un aviso.
3. Con `.req`: descargarlo, abrirlo en OmniGuard Licencias, generar el `.lic` y **Cargar .lic**. Se comprueba la firma, que sea
   de ese `.req` y de ese equipo y que no esté vencido.
4. **Enviar licencia al cliente**. Al confirmarse el envío queda «Licencia enviada» y atendida.

| Variable | Uso |
|---|---|
| `CORREO_URL` | Flujo de correos a clientes (`despliegue/n8n/flujo-cliente.json`, webhook `omniguard-cliente`). Misma forma que `AVISO_URL` y misma clave |
| `SITIO_URL` | Dirección pública: base del enlace personal. Sin ella, el correo pide responder con el archivo adjunto |

Sin `CORREO_URL` no se envían correos a clientes: el `.lic` se descarga, se manda a mano y se pulsa «Marcar como enviada».
El sitio envía `{numero, tipo, para, asunto, texto, adjunto?: {nombre, contenido en base64}}` y espera `{"ok":true,"numero":...}`.
Tras 12 fallos el correo queda «No se pudo enviar», con botón «Reintentar». Un reintento después de un corte puede duplicar un
correo. Los correos a clientes solo salen desde la bandeja. Del enlace personal se guarda solo la huella SHA-256.

Para activarlo en la Raspberry, con n8n ya instalado: `despliegue/n8n/3-actualizar-flujos.sh` (ver su cabecera). Carga los dos
flujos (`__REMITENTE__` es la cuenta que envía) y define `CORREO_URL` en el servicio del sitio.

`servidor/claves-licencia.json` es copia de `server/src/license-keys.json` (claves públicas); una prueba avisa si difieren.

## Datos de la empresa

Edite `empresa.json` (`nombre`, `historia`, `ciudad`, `correo`, `telefono`). Lo que quede vacío no se muestra. No hace falta reiniciar.

## Capturas

Archivos WebP 16:10 en `publico/img/capturas/`: `consola` (portada, 1440x900), `video`, `grabacion`, `mapas`, `alarmas`,
`automatizaciones`, `acceso`, `credenciales`, `informes` y `telefonia` (1120x700). Se reemplazan sin reiniciar; la que falte se omite.
Bajo la primera captura de cada página se indica que los datos y escenas son simulados: no suba pantallas con datos reales.

## Instalar en Linux (Raspberry)

Copie la carpeta `sitio` al equipo (sin `datos/`) y ejecute:

```
sudo bash despliegue/instalar-sitio.sh
sudo -u omniguard-sitio env SITIO_DATOS=/var/lib/omniguard-sitio node /opt/omniguard-sitio/servidor/clave.js
```

Necesita Node.js 22 instalado para todo el sistema. Al repetir el instalador se conservan las solicitudes, `empresa.json` y las capturas.
Estado y registro: `systemctl status omniguard-sitio`, `journalctl -u omniguard-sitio`.

## Publicar con dominio propio (Cloudflare)

Con el sitio instalado y el dominio activo en Cloudflare:

1. En Cloudflare, Networking > Tunnels > Create a tunnel. Copie el token; no ejecute el comando que muestra.
2. En el equipo: `sudo bash despliegue/instalar-cloudflare.sh sudominio.cl`
3. Con el túnel conectado, Routes > Add route > Published application, con Service URL `http://127.0.0.1:3842` (una ruta para el dominio y otra para `www`).

Instala `cloudflared` desde su repositorio oficial, crea el servicio `omniguard-cloudflare` y cambia `SITIO_URL` cuando el dominio ya muestra la página. El token queda en `/etc/omniguard-cloudflare/token` (solo root).
El archivo `salida.nft` de esa carpeta impide que el túnel llegue a otro puerto o equipo, aunque se cambien las rutas desde Cloudflare. Si el puerto del sitio cambia, repita el instalador.

- Estado: `systemctl status omniguard-cloudflare`
- Dejar de publicar: `sudo systemctl disable --now omniguard-cloudflare`

Puede funcionar a la vez que ngrok.

## Publicar con ngrok

Con el sitio ya instalado:

```
sudo bash despliegue/instalar-ngrok.sh su-nombre.ngrok-free.app
```

Instala ngrok desde su repositorio oficial, pide el token sin mostrarlo (o usa el ya guardado) y crea el servicio `omniguard-tunel`, que arranca con el equipo y publica solo el puerto 3842.
El token queda en `/etc/omniguard-tunel/ngrok.yml` (solo root y el servicio). La dirección pública se guarda en `SITIO_URL` para las vistas previas de enlaces.

La dirección fija de su cuenta está en https://dashboard.ngrok.com/domains; sin ella ngrok puede dar una temporal, que cambia en cada reinicio.

- Estado: `systemctl status omniguard-tunel`
- Dejar de publicar: `sudo systemctl disable --now omniguard-tunel`
- Volver a publicar: `sudo systemctl enable --now omniguard-tunel`

`despliegue/ngrok.ejemplo.yml` muestra la configuración para hacerlo a mano.

No publique nunca el puerto 8081.

### Límites del plan gratuito (documentación de ngrok, vista el 2026-12-24)

- Una dirección fija del tipo `nombre-asignado.ngrok-free.app`.
- Muestra a cada visitante una página de advertencia de ngrok antes de la web, una vez cada 7 días. Se quita con cualquier plan pago (desde 10 USD al mes).
- 1 GB de salida y 20.000 solicitudes al mes: alcanza para mostrar el sitio, no para distribuir instaladores.
- Dominio propio: desde el plan Pay-as-you-go (20 USD al mes).

## Página 404

`plantillas/404.html`, `publico/css/404.css`, `publico/js/404.js` y `publico/js/vigi.js`. Vigi es el mismo modelo 3D del video de marca (`brand/video/_generador/vigi3d.js`), dibujado con WebGL y sin librerías. Sin WebGL, sin aceleración gráfica o con «reducir movimiento» se muestra `publico/img/vigi-404.webp`; si cambia el modelo, hay que volver a generar esa imagen. Deja de dibujar tras 30 segundos sin actividad.
