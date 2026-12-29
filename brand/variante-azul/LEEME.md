# OmniGuard · Variante azul (negro con acentos azules)

Kit paralelo al de la marca actual (rojo y negro, carpeta `brand/`), con la misma estructura. Sirve para que marketing compare y apruebe una opción: ver `../comparativa/Comparativa-Rojo-vs-Azul.pdf`. El kit rojo no se modificó.

## Paleta

| Uso | Color |
|---|---|
| Primario de marca (GUARD, escudo, botones, acentos) | #3D6BFF |
| Primario sobre fondos claros | #2448D8 |
| Institucional y fondos oscuros | negro #050505 |
| Barra / más oscuro, paneles, más profundo | #0A0A0C / #0C0C0E / #000000 |
| Texto claro / texto suave sobre negro / texto sobre claro | #F0F1F4 / #9EA1AA / #16171A |
| Auxiliares agregados | azul profundo #1B2F9A (degradés), azul de texto pequeño sobre negro #7C9AFF |

La marca es negra con grises neutros y acentos en azul. El rojo NO es color de marca: queda reservado solo para alarmas, errores y accesos denegados (señal de peligro).

## Contraste (WCAG)

Texto claro #F0F1F4 sobre negro 18,0:1; #9EA1AA sobre negro 7,9:1; #7C9AFF sobre negro 7,7:1; #16171A sobre blanco 17,9:1; #2448D8 sobre blanco 7,0:1 (AA). El azul vivo #3D6BFF sobre negro (4,6:1) cumple AA; blanco sobre #3D6BFF (4,4:1) cumple solo para texto grande y gráficos (botones con texto en negrita grande).

## Contenido

`logos/` (svg y png; las variantes monocromo y 1 tinta se llaman `negro` y `azul`, igual que `negro` y `rojo` en el kit rojo), `manual/` (HTML y PDF), `tarjetas/` (SVG, PDF y `tarjeta-editable.html`), `plantillas/`, `editables/` (Word, PowerPoint, Photoshop). Datos de contacto ficticios.

Nota: las tablas de color de Word y PowerPoint listan la paleta principal y los neutros base; las tonalidades más oscuras (#0A0A0C, #0C0C0E, #000000) están documentadas en el manual HTML/PDF.
## Cómo se genera

Desde `../editables/_generador/` (ver `../editables/LEEME.md`), con `--palette=blue` (por defecto `red`; los valores están en `palettes.json`):

```
node gen_logos.mjs --palette=blue
node recolor.mjs --palette=blue          (manual, plantillas y tarjeta-editable.html, derivados del HTML rojo)
node gen_tarjetas.mjs <carpeta temporal> --palette=blue
node render.mjs <carpeta temporal> --palette=blue      (PDF y PNG con Edge)
node gen_mosaic.mjs --palette=blue ; node gen_assets_misc.mjs --palette=blue ; node gen_psd.mjs --palette=blue
python src_crops.py --palette=blue ; python build_pptx.py --palette=blue
OG_PALETTE=blue powershell -File make_word.ps1
node gen_comparativa.mjs <tarjetas rojo> <tarjetas azul> ; node render.mjs --only=comparativa
```
