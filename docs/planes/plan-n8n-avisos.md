# Plan: n8n en la Raspberry y aviso por correo de cada solicitud

Fecha: 2026-12-26. Estado: **implementado e instalado en la Raspberry el 2026-12-26; Gmail conectado y correo de prueba recibido**. No cambia la aplicación OmniGuard ni requiere versión nueva.

## Objetivo
Cuando alguien envíe el formulario de licencia o de demo, el usuario recibe un correo en su Hotmail. La solicitud sigue
guardándose en el buzón: el correo es solo un aviso y no puede hacer que se pierda.

## Situación medida (2026-12-26)
- Raspberry 192.168.1.11 (Pi 4, 2 GB): 1,48 GB de memoria disponible, 48 GB libres en la SD, carga baja, 55 °C.
- Es también el servidor real del sitio (consola, telefonía, página web). El ensayo se hace antes de tocar nada en uso.
- El núcleo arranca con el control de memoria por servicio desactivado (`cgroup_disable=memory`): un tope de memoria
  de systemd o del contenedor no se aplica. Se limita desde Node (`--max-old-space-size`).

## Decisiones propuestas
| Tema | Propuesta | Motivo |
|---|---|---|
| Instalación | Imagen oficial `n8nio/n8n:3.7.6` (arm64, fijada por su suma) con Podman de Debian | n8n 3 ya no se instala con npm. Podman no deja un servicio propio ni cambia el cortafuegos, a diferencia de Docker. La documentación de n8n solo cubre Docker: con Podman hay que ensayarlo |
| Red | n8n escucha solo en 127.0.0.1:5678 | No se abre ningún puerto ni se publica por ngrok |
| Entrar a n8n | Túnel SSH desde este PC y `http://localhost:5678` | Su contraseña no viaja sin cifrar |
| Remitente | Gmail con contraseña de aplicación | Hotmail ya no acepta usuario y contraseña para enviar desde programas |
| Contenido | Tipo, número, fecha, nombre, empresa, correo, teléfono, comentario y enlace al buzón | Permite responder sin entrar al buzón. El `.req` no se adjunta: lleva identificadores del servidor del cliente |

## Cambios
1. **Sitio** (`servidor/avisos.js` nuevo, `almacen.js`, `publico.js`, `config.js`): después de guardar, marca la solicitud como
   aviso pendiente y la envía a n8n por la dirección local, con una clave compartida en una cabecera. Responde al cliente sin
   esperar. Si n8n no contesta, reintenta cada 5 minutos y también al reiniciar. Sin `AVISO_URL` configurada no hace nada.
2. **Buzón**: columna «Aviso» (enviado o pendiente).
3. **Flujo de n8n**: recibe, comprueba la clave, envía el correo y recién entonces responde bien; si el correo falla, el sitio
   reintenta. Los datos se tratan como texto, nunca como HTML ni como fórmulas. «Responder a» lleva el correo del cliente.
   Las ejecuciones correctas no se guardan, para no duplicar datos personales.
4. **Servicio** `omniguard-n8n`: usuario propio sin privilegios, datos en `/var/lib/omniguard-n8n`, hora de Chile, telemetría
   desactivada, tope de memoria de Node.
5. **Privacidad** (`privacidad.html`): agregar que el aviso se envía por un proveedor de correo.

## Quién hace qué
- El usuario: contraseña de la Raspberry, cuenta de n8n, contraseña de aplicación de Gmail (en n8n, nunca por chat).
- Claude: guiones, flujo, cambios del sitio, ensayo, instalación y comprobaciones.
- La clave compartida se genera en la Raspberry y no se muestra.

## Resultado
- Pruebas del sitio: 37 correctas. Ensayo en la Raspberry con correo falso: envío, clave incorrecta, correo caído, n8n apagado y reinicio.
- Memoria: unos 600 MB para n8n; quedan 1,0 a 1,1 GB disponibles.
- El primer intento de instalación falló y se revirtió solo: n8n crea su clave de cifrado después de empezar a responder. El guion ahora la espera.

## Descargas
Podman y dependencias desde Debian (unos 34 MB) e imagen de n8n desde Docker Hub (312 MB comprimidos).

## Pruebas
- Sitio: aviso correcto, n8n apagado, n8n lento, clave incorrecta, reinicio con pendientes, sin duplicados y con texto malicioso.
- Raspberry: memoria y temperatura antes y después, consola, telefonía y página web iguales, puerto 5678 cerrado desde la red.
- Final: una solicitud de prueba real que llegue al Hotmail (revisar también correo no deseado).

## Volver atrás
Quitar `AVISO_URL` y detener `omniguard-n8n`; el buzón sigue igual. El sitio se publica con el respaldo automático de siempre.

## Riesgos
- Con 2 GB, si se suman cámaras o conversiones de video puede faltar memoria. Si pasa, n8n es lo primero que se mueve a otro equipo.
- El primer correo desde una cuenta nueva puede caer en no deseado.
- n8n se actualiza seguido: conviene revisar versiones cada uno o dos meses.
