# Plan — Página web de OmniGuard

Fecha: 2026-12-24. Estado: **implementado y probado el 2026-12-24 (24 pruebas)**. Decidido por el usuario: color **azul**; primero en la red local y luego publicada con **ngrok**.

## Qué se toma de cada sitio
Se adoptan estructuras y soluciones, no textos, imágenes ni código ajenos.

| Sitio revisado | Qué se adopta |
|---|---|
| Genetec | Portada con una sola promesa y dos botones; pestañas «ver, controlar, responder» que explican la plataforma por tarea |
| Verkada | Una plataforma y sus módulos en tarjetas; bloque de privacidad en lenguaje claro |
| Axis (Chile) | Cada solución con descripción corta y tres beneficios |
| Avigilon | Un botón fijo de compra en el encabezado, en todas las páginas |
| Milestone | Página de licencia que explica los pasos y responde las preguntas de quien compra |
| Suprema | Accesos rápidos a soporte y contacto antes del pie |
| ZKTeco, Gallagher | Qué evitar: menús enormes y una portada que no explica qué se vende |

Casi todos usan cifras, logos de clientes y certificaciones. **No se incluyen**: OmniGuard no tiene esos datos todavía y no se inventan. El lugar de esa confianza lo ocupan capturas reales del producto y hechos comprobables (datos en servidores del cliente, HTTPS, registro de auditoría, respaldo cifrado).

## Páginas

**Encabezado común:** logo, Inicio, Productos, Quiénes somos y el botón «Adquiere una licencia».

1. **Inicio.** «Todo bajo control» con una captura real de la consola; qué reúne (video, accesos, alarmas, automatización); tres situaciones de uso; cómo se instala (Windows, Linux, varios servidores de grabación); llamada a la licencia.
2. **Productos.** Lo siempre incluido (video en vivo, grabación, mapas, dispositivos, usuarios, auditoría, respaldo) y los seis módulos opcionales, cada uno con tres beneficios y su captura. Requisitos y compatibilidad: ONVIF, RTSP, H.264 y H.265.
3. **Quiénes somos.** Qué es OmniGuard, cómo se trabaja y en qué se cree, con el tono del manual. Los datos de empresa (nombre, historia, ciudad, correo, teléfono) **los entrega el usuario**; mientras falten, esa parte no se muestra.
4. **Adquiere una licencia.** Los pasos (instalar, generar la solicitud, enviarla, recibir el `.lic`), el selector de módulos, el formulario y preguntas frecuentes. Sin precios: «se cotiza según los módulos».

Más: aviso de privacidad y página de error.

## Formulario de licencia
- Campos: nombre, empresa, correo, teléfono (opcional), módulos, comentario y archivo `.req` (opcional: quien todavía no instaló puede pedir cotización).
- El `.req` se comprueba al enviarlo (formato y suma) y se avisa si está dañado.
- Las solicitudes se guardan en la Raspberry. Se leen en una **bandeja privada**, en otro puerto y solo desde la red local, con una contraseña que crea el usuario. Desde ahí se descarga el `.req` para la mini aplicación.
- La web nunca emite licencias ni tiene la clave privada.
- Contra abuso: límite de envíos, de tamaño (64 KB) y campo trampa. Consentimiento explícito, porque se guardan datos personales.

## Marca
Negro con acentos azules, regla 70 / 20 / 10, Rajdhani en títulos (incluida en el sitio) y Segoe UI / Inter en texto, logos originales, un solo elemento con brillo por pantalla y sin fotos de archivo. Trato de «usted» y sin signos de exclamación. Contraste y navegación por teclado comprobados; versión para celular.

## Técnica
- Carpeta nueva `omnicontrol/sitio/`: HTML, CSS y JavaScript propios, más un servicio pequeño en Node que entrega las páginas y recibe el formulario.
- **Separada de OmniGuard**: otro servicio, otro usuario del sistema y otra carpeta. No lee su base de datos ni sus claves.
- Sin rastreadores, sin cookies y sin recursos de terceros.
- Páginas livianas (menos de 600 KB la primera visita), por el límite de ngrok.

## Publicación con ngrok
Datos de la documentación de ngrok, vistos el 2026-12-24. Plan gratuito:

- Una dirección fija del tipo `nombre-asignado.ngrok-free.app`.
- **Muestra a cada visitante una página de advertencia de ngrok antes de la web**, una vez cada 7 días. Se quita con cualquier plan pago (desde 10 USD al mes).
- 1 GB de salida y 20.000 solicitudes al mes: alcanza para mostrarla, no para distribuir los instaladores de 200 MB.
- Dominio propio: desde el plan Pay-as-you-go (20 USD al mes).

El túnel apunta **solo al puerto de la web**. La consola de OmniGuard, las cámaras y la bandeja de solicitudes no se publican. La clave de ngrok la escribe el usuario en la Raspberry.

## Pruebas
Vista en computador y celular, formulario completo y con errores, `.req` real y dañado, bandeja inaccesible desde el puerto público, intentos de leer archivos fuera del sitio y peso de cada página.
