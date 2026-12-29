# Plan: emitir y enviar licencias desde el buzón de solicitudes

Fecha: 2026-12-26. Estado: **implementado, ensayado y publicado en la Raspberry el 2026-12-27; falta la prueba con Gmail y una licencia real**. Cambia el sitio (`sitio/`) y el flujo de n8n. No cambia la
aplicación OmniGuard, los instaladores ni la mini aplicación de licencias.

## Objetivo
Desde una solicitud de licencia del buzón, el usuario inicia la emisión con un botón. Si falta el `.req`, el cliente recibe un
correo que se lo pide. Cuando la licencia está lista, el cliente recibe el `.lic` por correo.

## Decisión principal: dónde se firma
| Opción | Cómo queda | Riesgo |
|---|---|---|
| **A. Se firma en la mini aplicación de este PC (propuesta)** | El buzón guía, comprueba y envía. El usuario baja el `.req`, genera el `.lic` y lo carga en el buzón | La clave privada no sale del PC |
| B. Se firma dentro del buzón | Un solo botón, sin mini aplicación | La clave privada viviría en la Raspberry, que publica la página web en internet, y su contraseña viajaría por HTTP en la red local. Quien la obtenga puede emitir licencias válidas para cualquier equipo, y anularla obliga a cambiar la clave en todas las instalaciones |

Con B, además, habría dos lugares que numeran licencias (`OG-AAAA-NNNN`).

## Flujo
1. En la solicitud, sección **Licencia**, botón **Generar licencia**.
2. **Sin `.req`:** el buzón muestra el correo que va a salir y el destinatario; al confirmar se envía. El correo explica cómo
   generar el `.req` (Configuración, Licencia) y trae un enlace personal para adjuntarlo. Estado: «Esperando el .req».
3. El cliente abre el enlace y sube el archivo. Se valida al momento (dañado, otro producto, sin datos del equipo). El usuario
   recibe un aviso en su Hotmail. Estado: «.req recibido».
4. **Con `.req`:** el buzón muestra los módulos pedidos y el equipo, y los pasos: descargar `.req`, generar el `.lic` en la mini
   aplicación, **Cargar .lic**.
5. Al cargar el `.lic` se comprueba la firma, que corresponda a ese `.req` y a ese equipo, y que no esté vencido. Si los módulos
   difieren de los pedidos, lo avisa sin impedirlo. Se ven número, cliente, vencimiento y módulos.
6. **Enviar licencia al cliente**: correo con el `.lic` adjunto y los pasos para cargarlo. Al confirmarse el envío, la solicitud
   queda «Licencia enviada» y atendida.

También: **Adjuntar .req** a mano, si el cliente lo manda respondiendo el correo; **Reenviar** ambos correos; reemplazar el `.lic`.

## Cambios
1. **Almacén**: `licencia.lic` junto a `solicitud.req`; campo `emision` en `solicitud.json` (estado, enlace, envíos, datos de la
   licencia). Las solicitudes actuales siguen sirviendo sin conversión. Los topes de espacio cuentan el archivo nuevo.
2. **Sitio público**: `/licencia/archivo/<código>`, página propia con el formato del sitio. Código aleatorio de 32 bytes, del que
   solo se guarda su huella SHA-256; vence a los 30 días o al enviarse la licencia. Muestra solo el número de solicitud. Abrir el
   enlace no cambia nada (los filtros de correo lo visitan). Mismos límites de tamaño y de intentos que el formulario.
3. **Buzón**: sección Licencia, carga de archivos, vista previa y confirmación, columna de estado. Nada de esto en las demos.
4. **Comprobación del `.lic`** (`sitio/servidor/licencia.js`): misma regla que `server/src/licenseFile.js`, con las claves
   públicas de `server/src/license-keys.json`. Una prueba automática vigila que ambas copias sigan iguales.
5. **Envíos** (`avisos.js`): además del aviso actual, `req-recibido` (al usuario), `pedir-req` y `enviar-licencia` (al cliente),
   con los mismos reintentos. Los correos a clientes **solo salen por un botón del buzón**, nunca por el formulario público: así
   nadie puede usar el sitio para mandar correos a terceros.
6. **n8n**: flujo nuevo «correo al cliente», con la misma clave compartida y la credencial de Gmail ya creada. El correo es texto
   simple. Las respuestas del cliente llegan a `omniguard.cl@gmail.com`, sin mostrar el Hotmail del usuario.
7. **Textos**: aviso de privacidad y paso 3 de «Adquiere una licencia». `LEEME.md` y skill `omniguard`.

## Pruebas
- Automáticas: los dos recorridos completos, enlace vencido, usado o inventado, `.req` dañado, `.lic` de otro equipo, de otra
  clave, alterado o vencido, doble clic, n8n apagado, texto malicioso, solicitudes antiguas. Claves de prueba, nunca la real.
- Ensayo en la Raspberry con correo falso en puertos alternativos, y revisión visual del buzón y de la página nueva, también en teléfono.
- Final, con el usuario: una solicitud suya de principio a fin, con un `.lic` generado por él.

## Quién hace qué
- Claude: código, flujo, ensayo, publicación (se pide permiso aparte) y comprobaciones.
- El usuario: contraseña de la Raspberry y generar el `.lic` en la mini aplicación. La clave privada y su contraseña no se tocan.

## Riesgos
- ngrok gratuito muestra una página de advertencia antes del sitio: el cliente debe pulsar «Visit Site». El correo lo explica y
  ofrece responder con el archivo adjunto.
- El primer correo puede caer en no deseado. Un reintento tras un corte puede duplicar un correo, pero no perderlo.
- Volver atrás: publicar el respaldo anterior del sitio; los archivos nuevos no le estorban.

## Más adelante (no incluido)
Que la mini aplicación lea las solicitudes del buzón y cargue sola el `.lic`, para evitar la descarga y la carga manual sin
sacar la clave del PC.
