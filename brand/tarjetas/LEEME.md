# Tarjetas de presentación OmniGuard

Dos formatos, cada uno con frente (negro con detalle rojo) y dorso (blanco con los datos de contacto):

| Formato | Corte final | Con sangrado (3 mm) |
|---|---|---|
| Estándar internacional | 90 × 50 mm | 96 × 56 mm |
| Estándar tarjeta de crédito | 85 × 55 mm | 91 × 61 mm |

> Los datos del dorso (Nombre Apellido, +56 9 0000 0000, nombre@omniguard.cl, etc.) son **de ejemplo y ficticios**. Reemplazalos con `tarjeta-editable.html` antes de mandar a imprimir.

## Archivos

- `tarjeta-90x50.pdf` y `tarjeta-85x55.pdf`: 2 páginas (1 = frente, 2 = dorso), del tamaño del corte más 3 mm de sangrado por lado. Llevan pequeñas marcas de corte dentro del sangrado (en el borde de la zona que se refila).
- `tarjeta-90x50-con-marcas.pdf` y `tarjeta-85x55-con-marcas.pdf`: igual, pero con la página más grande y marcas de corte estándar fuera del sangrado. **Es la versión recomendada para enviar a la imprenta.**
- `tarjeta-90x50-frente.svg`, `-dorso.svg` (y los equivalentes 85x55): vectores con sangrado y marcas de corte; todo el texto está convertido a trazos (no hace falta instalar fuentes).
- `tarjeta-editable.html`: abrilo en el navegador, cambiá nombre, cargo, teléfono, correo, web y dirección, elegí tamaño y salida, y tocá **Imprimir / guardar PDF** (destino “Guardar como PDF”, márgenes “Ninguno”, “Gráficos de fondo” activado). También podés editar el bloque `DATOS` al comienzo del script del archivo.
  - **Exportar PNG** (para Illustrator, Photoshop, InDesign, Corel, Canva…): botones **PNG frente**, **PNG dorso** y **PNG ambos**. Elegí el área (solo corte final, con sangrado 3 mm, o con sangrado y marcas de corte) y la resolución (150, 300 o 600 dpi). El PNG lleva los dpi grabados, así que al colocarlo entra a tamaño real (p. ej. 90 × 50 mm a 300 dpi = 1063 × 591 px). Para imprenta usá 300 dpi; los PDF/SVG siguen siendo la mejor opción porque son vectoriales.

Nota técnica: los PDF se generan con el navegador, por lo que la medida de página puede diferir unas décimas de milímetro (±0,15 mm) del valor nominal por redondeo del motor de impresión; la imprenta refila contra las marcas, no contra el borde del PDF.

## Cómo pedirla a la imprenta

1. **Formato**: elegí 90 × 50 mm o 85 × 55 mm (una sola medida por pedido).
2. **Archivo**: enviá el PDF “con marcas” (o el SVG, si la imprenta trabaja con vectores). Pedí que lo abran en Illustrator/Acrobat y lo conviertan a **CMYK**; los archivos nacen en RGB.
3. **Color**: modo **CMYK**. Los negros grandes conviene imprimirlos como negro enriquecido (aprox. C60 M40 Y40 K100) para que no se vean grisáceos. El rojo de marca (#ff1f3d) es un rojo neón fuera del rango CMYK: en impresión saldrá algo más apagado; pedí **prueba de color (prueba de imprenta / proof)** antes de la tirada completa. Valores aproximados en el manual de marca.
4. **Resolución**: 300 dpi para cualquier imagen; el logo, el texto y las líneas ya son vectoriales.
5. **Sangrado**: 3 mm por lado (ya incluido). El texto queda a más de 3 mm del corte final (zona segura).
6. **Papel sugerido**: couché mate de 350 g.
7. **Terminación**: laminado mate en ambas caras. Opcional: **barniz UV sectorizado (brillante)** sobre el escudo del logo del frente, para contraste mate/brillo; consultá con la imprenta cómo prefieren recibir la máscara de barniz (normalmente una capa aparte en 100 % de un color directo).
8. **Cantidad habitual**: 100 o 500 unidades; pedí siempre la prueba antes de la tirada.

## Zona segura

Todo el contenido importante está a 4 mm o más del corte final. No acerques texto nuevo a menos de 3 mm del borde.
