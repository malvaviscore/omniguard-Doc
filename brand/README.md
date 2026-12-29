# Marca OmniGuard

Kit de identidad visual: logos, manual de marca, tarjetas de presentación y plantillas de marketing. Todo está pensado para usarse sin instalar nada: los textos del logo están convertidos a trazos y los HTML llevan la tipografía Rajdhani embebida.

## Estructura

```
brand/
  logos/
    svg/                       Vectores (20 archivos)
    png/                       Fondo transparente, 512 y 2048 px de ancho (40 archivos)
  manual/
    OmniGuard-Manual-de-Marca.html   Manual autocontenido (abrir en el navegador)
    OmniGuard-Manual-de-Marca.pdf    Manual en PDF, A4 horizontal, 16 páginas
  tarjetas/
    tarjeta-90x50.pdf / tarjeta-85x55.pdf                    Frente y dorso con sangrado (96x56 / 91x61 mm)
    tarjeta-90x50-con-marcas.pdf / tarjeta-85x55-con-marcas.pdf   Con marcas de corte fuera del sangrado
    tarjeta-90x50-frente.svg / -dorso.svg (y 85x55)           Vectores con sangrado y marcas
    tarjeta-editable.html                                    Editar textos e imprimir a PDF
    LEEME.md                                                 Cómo pedirla a la imprenta
  plantillas/
    firma-correo.html          Firma de correo (tabla compatible con Gmail/Outlook)
    hoja-membretada.html/.pdf  Hoja A4
    portada-16x9.html/.png     Diapositiva 1920x1080
    post-1080x1080.html/.png   Post cuadrado
    story-1080x1920.html/.png  Story vertical
```

## Logos

Nombre de archivo: `{versión}-{variante}`.

- Versiones: `escudo`, `wordmark`, `horizontal` (principal), `vertical`.
- Variantes: `oscuro` (para fondo oscuro), `claro` (para fondo claro), `blanco` (monocromo), `negro` (monocromo), `rojo` (1 tinta, #b3001b).
- Ejemplos: `logos/svg/horizontal-oscuro.svg`, `logos/png/vertical-claro-2048.png`.

Para web e impresos usá el SVG siempre que se pueda; el PNG de 2048 px sirve para Word, PowerPoint y redes. Detalles de uso, zona de protección y tamaños mínimos en el manual.

## Cómo usar cada cosa

- **Manual**: abrí el HTML o el PDF. Para regenerar el PDF desde el HTML: `msedge --headless --print-to-pdf=salida.pdf --no-pdf-header-footer archivo.html`.
- **Tarjetas**: abrí `tarjetas/tarjeta-editable.html`, cambiá los datos (los que trae son de ejemplo y ficticios) y guardá como PDF. Lo que hay que mandar a la imprenta y con qué especificaciones está en `tarjetas/LEEME.md`.
- **Firma de correo**: abrí `plantillas/firma-correo.html`, reemplazá los datos, copiá la firma y pegala en Gmail u Outlook. Para que el logo se vea en los destinatarios, alojá `logos/png/horizontal-claro-512.png` en un servidor propio y poné la URL completa en el `src` de la imagen.
- **Hoja membretada**: `plantillas/hoja-membretada.html` (imprimir/guardar como PDF con márgenes “Ninguno” y gráficos de fondo activados) o el PDF listo.
- **Portada 16:9, post y story**: editá el texto en el HTML y exportá de nuevo a PNG (captura del navegador al tamaño indicado) o usá el PNG de ejemplo como referencia de diseño.

## Datos de ejemplo

Todos los nombres, teléfonos, correos y direcciones de las piezas (Nombre Apellido, +56 9 0000 0000, nombre@omniguard.cl, omniguard.cl) son ficticios. Reemplazalos antes de usarlos.

## Fuente de la identidad

Los colores, el escudo y el wordmark salen del código de la aplicación: `shared/Brand.jsx`, `shared/styles.css`, `shared/theme.js`, `shared/icons.jsx` y `client/scripts/gen-brand.mjs`. Si la identidad cambia ahí, hay que actualizar esta carpeta.

Los logos (SVG y PNG) se regeneran con `editables/_generador/gen_logos.mjs` (OMNI en Rajdhani Bold + GUARD en Rajdhani Medium, texto a trazos) y los vectores/PDF de las tarjetas con `editables/_generador/gen_tarjetas.mjs`. Ver `editables/LEEME.md`.

## Carpetas de entrega por paleta

- `OmniGuard-Rojo/` : kit con la marca roja (#FF1F3D) + carpeta `instalador/` para el instalador rojo de prueba.
- `OmniGuard-Azul/` : kit con la marca azul (#3D6BFF sobre negro #050505) + carpeta `instalador/` para el instalador azul de prueba.

Son copias de `logos`, `manual`, `plantillas`, `tarjetas`, `editables` y `variante-azul`; las carpetas originales no cambian. Los instaladores se generan con `packaging\build-paletas.ps1`.