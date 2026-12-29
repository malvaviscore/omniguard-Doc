# Archivos editables de la marca OmniGuard

Versiones editables del manual de marca y de las piezas principales, en Word, PowerPoint y Photoshop. La fuente de verdad del contenido, los colores y las reglas sigue siendo `../manual/OmniGuard-Manual-de-Marca.html` (y su PDF). Todos los datos de contacto son ficticios (Nombre Apellido, +56 9 0000 0000, nombre@omniguard.cl, omniguard.cl).

## Índice de archivos

```
editables/
  LEEME.md
  word/
    OmniGuard-Plantilla.dotx            Plantilla de documento (portada mosaico, índice, control de documento, estilos)
    OmniGuard-Manual-de-Marca.docx      El manual completo en Word, hecho con esa plantilla (20 páginas)
    OmniGuard-Hoja-Membretada.dotx      Membrete A4 para cartas
  powerpoint/
    OmniGuard-Plantilla.potx            Plantilla 16:9 con 7 diseños, tema de marca y patrón propio
    OmniGuard-Manual-de-Marca.pptx      El manual como presentación (25 diapositivas, usa los 7 diseños)
  photoshop/
    tarjeta-90x50-frente.psd / -dorso.psd     Con sangrado: 96 x 56 mm, 300 ppp
    tarjeta-85x55-frente.psd / -dorso.psd     Con sangrado: 91 x 61 mm, 300 ppp
    post-1080x1080.psd, story-1080x1920.psd, portada-16x9.psd (1920 x 1080)
    vista-previa/                             PNG compuestos de cada PSD
    fuentes/                                  Rajdhani (TTF), licencia OFL y LEEME-fuentes.md
  _generador/                                 Scripts para regenerar todo (ver abajo)
```

## Fuentes necesarias

- **Rajdhani** (títulos y marca, pesos 700 y 500): copia en `photoshop/fuentes/`; instalación en `photoshop/fuentes/LEEME-fuentes.md`. Los archivos de Word la llevan incrustada, pero conviene instalarla para editar. Para PowerPoint y Photoshop hay que instalarla.
- **Segoe UI** (texto): viene con Windows. Alternativa libre: Inter; último recurso: Arial.

## Word

- **Nuevo documento desde la plantilla:** doble clic en `OmniGuard-Plantilla.dotx` (Word crea un documento nuevo sin tocar la plantilla). Para tenerla en la galería de Word, copiala a la carpeta de plantillas personales (`%APPDATA%\Microsoft\Templates`) y usá Archivo > Nuevo > Personal.
- **Portada:** imagen mosaico a página completa (A4, 300 ppp, sin fotografías) y un bloque blanco con el título como texto real. El título está enlazado a la propiedad *Título* del documento (Archivo > Información > Propiedades), igual que el nombre en encabezado y pie, así que se actualiza solo (F9 si no se refresca).
- **Índice:** clic derecho sobre el índice > Actualizar campo > Actualizar toda la tabla, o seleccioná todo y presioná **F9**. Se alimenta de Título 1, 2 y 3 (numerados automáticamente).
- **Control de documento:** completá fecha, autor, descripción y versión. Los campos grises son controles de contenido (se escriben encima). Fecha y código del encabezado se editan a mano (Insertar > Encabezado > Editar).
- **Estilos:** Título, Subtítulo, Sobretítulo, Título 1 a 3, Normal, Lista (viñetas y numerada), Cita, Nota, Pie de figura, Texto de tabla y tabla **Tabla OmniGuard**. Usá siempre los estilos en lugar de formatear a mano. El tema de Office tiene los colores de la marca (acentos: rojo neón, rojo marca, rojo oscuro y grises) y las fuentes Rajdhani/Segoe UI.
- **Hoja membretada:** doble clic en el `.dotx`, escribí la carta; el logo va en el encabezado y los datos de contacto (ficticios) en el pie.
- Los `.dotx` y el `.docx` no tienen macros.

## PowerPoint

- Doble clic en `OmniGuard-Plantilla.potx` crea una presentación nueva. Diseños: Portada, Separador de sección, Título y contenido, Dos columnas, Imagen con texto, Solo título y Cierre / contacto. El patrón (fondo negro con degradé rojo nativo, logo y número de diapositiva) se edita en Vista > Patrón de diapositivas.
- El manual en `.pptx` usa estos diseños; tablas, muestras de color y logos son objetos editables (los logos son PNG de 2048 px).

## Photoshop

- Todos los PSD tienen capas con nombre (Fondo, Degradé, Circuito, Escudo, Wordmark, textos, etc.). Los textos son **capas de texto reales** con Rajdhani/Segoe UI y además llevan el render de píxeles para verse al abrir. Instalá Rajdhani antes de abrirlos para editar el texto.
- **Tarjetas:** 300 ppp, tamaño final más 3 mm de sangrado por lado. Guías: corte (a 3 mm del borde) y margen de seguridad (3 mm hacia adentro del corte, es decir a 6 mm del borde). Mantené el texto dentro de las guías interiores. Ver `../tarjetas/LEEME.md` para pedir a la imprenta.
- **Redes y portada:** 72 ppp. Las guías marcan márgenes de 90 px (post y story, más la zona segura de 250 px arriba y abajo en la story) y 120 px (portada).

## Limitaciones

- **Color:** los PSD están en **RGB de 8 bits**. La librería usada (ag-psd) no escribe CMYK. Para imprenta, convertir a CMYK (Edición > Convertir en perfil) o entregar el PDF "con marcas" de `../tarjetas/`; el rojo neón #FF1F3D saldrá más apagado en CMYK: pedir prueba de color. Cada tarjeta incluye una capa de texto oculta "NOTA - Conversión a CMYK".
- **Texto en Photoshop:** el tamaño y la posición de las capas de texto se calcularon fuera de Photoshop; al editarlas por primera vez pueden desplazarse algunos píxeles o cambiar levemente el interlineado respecto del render incluido.
- **Dorso de tarjeta:** no lleva los íconos de teléfono, correo, web y ubicación del manual (solo los textos); se pueden agregar desde `shared/icons.jsx`.
- **Fuentes:** Rajdhani incluida es el subconjunto latino de @fontsource (suficiente para español); la familia completa está en Google Fonts.
- **PowerPoint:** la fuente Rajdhani no puede incrustarse; sin instalarla, PowerPoint la reemplaza y los títulos se verán con otra tipografía. Las muestras de logos son PNG (no SVG).
- **Word:** los diagramas de construcción, tarjetas, maquetas e íconos del manual son imágenes PNG extraídas del manual PDF; el texto, las tablas y las muestras de color son editables. La portada es una imagen; solo el bloque del título es texto.
- Las plantillas se generaron por código y se revisaron con Word y PowerPoint de Microsoft Office (exportación a PDF por COM). No se probaron en LibreOffice, Google Slides ni Keynote.

## Regenerar (carpeta `_generador/`)

Se entrega sin `node_modules` ni entorno virtual para que pese poco. Requiere Node 18+ y Python 3.10+.

```
cd _generador
npm install                                   (ag-psd, @napi-rs/canvas, opentype.js, @fontsource/rajdhani)
python -m venv venv
venv\Scripts\pip install -r requirements.txt
node gen_logos.mjs                                    (logos SVG y PNG en ../../logos)
node gen_tarjetas.mjs <carpeta temporal>              (SVG de tarjetas; deja HTML para imprimir a PDF con el navegador)
venv\Scripts\python src_renderpages.py assets\pages   (renderiza el PDF del manual; carpeta assets\pages debe existir)
venv\Scripts\python src_crops.py                      (recortes de maquetas para Word y PowerPoint)
node gen_mosaic.mjs ; node gen_assets_misc.mjs        (portada mosaico y recursos PNG)
powershell -File make_word.ps1                        (Word; calcula el índice con Word por COM)
venv\Scripts\python build_pptx.py                     (PowerPoint)
node gen_psd.mjs                                      (Photoshop)
```

Las fuentes TTF se convierten con `conv_fonts.py <carpeta de woff2> <destino>` (desde `node_modules\@fontsource\rajdhani\files`).
