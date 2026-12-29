# EPSILON 1 - modelos 3D, visor y renders

Todo esto se **genera** desde los proyectos KiCad y el `.scad`; si cambian, regenerar (comandos abajo). Origen de cada placa en los STEP/GLB: esquina superior izquierda del contorno (X hacia la derecha, Y hacia abajo en la placa; Z = altura sobre la cara inferior de la PCB).

## Que archivo con que programa

| Archivo | Que es | Con que abrirlo |
|---|---|---|
| `principal.glb`, `frontal.glb` | Placas con componentes, pistas, mascara y serigrafia (glTF binario, unidades en metros, Y arriba) | Visor 3D de Windows ("Visualizador 3D"/3D Viewer), Blender, el visor HTML |
| `principal.step`, `frontal.step` | Las mismas placas en STEP (mm) | FreeCAD, Fusion 360, SolidWorks, KiCad (importar) |
| `carcasa/cuerpo.stl`, `tapa.stl`, `placa_pared.stl` | Carcasa en posicion de ensamblado (frente = +Z), mm | Cualquier slicer o visor STL; **no** estan orientadas para imprimir (ver abajo) |
| `visor/index.html` | Visor interactivo del ensamblado completo (placas + carcasa) | Navegador, servido con `python -m http.server` |
| `renders/*.png` | Imagenes (ver tabla) | Cualquier visor de imagenes |

STL para **imprimir** (cuerpo con el frente en la cama): `..\carcasa\exportar_stl.ps1` -> `..\carcasa\stl\`.

## Visor interactivo

```powershell
cd ...\epsilon1\3d
python -m http.server 8765
# abrir http://localhost:8765/visor/index.html
```

(Abrirlo con doble clic sobre `index.html` no funciona: el navegador bloquea la carga de los GLB/STL desde `file://`.) El visor es autocontenido: three.js 0.160.0 esta en `visor/vendor/three/` (no usa internet). Controles: arrastrar = orbitar, rueda = zoom, boton derecho = desplazar. Panel: carcasa solida/transparente/oculta, corte medio, tapa y placa de pared, deslizador de **despiece** (separa en Z placa de pared, tapa, principal, frontal y cuerpo, y estira los separadores), botones Frente/Atras/Iso/Lado/Arriba, y casillas para ocultar cada placa o los separadores. Parametros de URL para capturas: `?vista=iso|frente|atras|lado|arriba&caja=solida|transparente|oculta&explosion=24&corte=1&panel=0`.

Posiciones (coordenadas de carcasa, X ancho 0-48, Y desde arriba 0-150, Z 0 = pared a 32 = frente), tomadas del diseno (seccion 6 y `epsilon1_carcasa.scad`): ambas PCB con la esquina superior izquierda en (2,5; 6,0); principal Z 17,5-19,1; frontal Z 26,1-27,7; separadores M2,5 x 14 (tapa -> principal) en los agujeros A-D y M2,5 x 7 (principal -> frontal) en A-C; los conectores J5/J10 quedan alineados en el mismo (x, y).

## Renders (`renders/`)

| Archivo | Como se hizo |
|---|---|
| `principal_top.png`, `principal_bottom.png`, `frontal_top.png`, `frontal_bottom.png` | `kicad-cli pcb render --side top|bottom --perspective --quality high -w 1400 -h 2400 --zoom 0.85` |
| Capturas del ensamblado (frente, iso, despiece) | **No incluidas**: la captura con Edge headless (WebGL por software) se colgo y se descarto. Abrir el visor en un navegador normal y usar las vistas / el deslizador de despiece (o los parametros de URL). El visor se verifico una vez con una captura que mostro las placas y la carcasa en su sitio. |

## Regenerar

```powershell
$k = "C:\Program Files\KiCad\10.0\bin\kicad-cli.exe"
foreach ($b in @(@("principal","83.5x84.5mm"), @("frontal","83.5x94.5mm"))) {
  foreach ($t in "step","glb") {
    & $k pcb export $t --force --subst-models --include-tracks --include-pads --include-zones --include-silkscreen --include-soldermask `
      --user-origin $b[1] -o "$($b[0]).$t" "..\kicad\$($b[0])\epsilon1-$($b[0]).kicad_pcb"
  }
}
```

(`--user-origin` = esquina del contorno en la hoja: principal (83,5; 84,5), frontal (83,5; 94,5). Si se cambia el centrado de la hoja en `completar_kicad.py`, cambiar estos valores.) Carcasa: `openscad -o carcasa\cuerpo.stl -D 'pieza="cuerpo"' ..\carcasa\epsilon1_carcasa.scad` (idem `tapa`, `placa_pared`). OpenSCAD 2021.01 portable esta en `%LOCALAPPDATA%\Programs\OpenSCAD\openscad-2021.01\` (zip oficial de files.openscad.org, SHA-256 verificado contra el publicado `fb0caabf...7ba7`).

## Modelos 3D

- Oficiales de KiCad 10 donde existen (resueltos con `--subst-models`).
- Propios (`..\kicad\lib\epsilon1.3dshapes\`): ESP32-WROVER-E, Ag9905MT, OLED 0,96" y cajas simples `auto_*.step` para RJ45 HR911105A, fusible 1812, WS2812B-2020, HVQFN-32 y TQFN-16 (el KiCad instalado no trae esos modelos). Son aproximaciones de volumen, no del detalle del fabricante.
- Los agujeros de montaje no tienen modelo (son solo agujeros).

## Hallazgos mecanicos (de este ensamblado)

Ver el informe final del trabajo y la seccion "Hallazgos" de `..\kicad\LEEME-kicad.md`. Lo mas relevante: PS1 (Ag9905MT, DNP) llega a Z 3,51 contra la tapa en 3,5 (holgura 0,01 mm); J1 (RJ45) deja 0,4 mm contra la tapa y su cuerpo asoma ~1,1 mm del contorno inferior; K1 sobre la principal sube 5,6 mm (hay 7,0 hasta la frontal); la altura de apareamiento real de J5/J10 debe ser 7,0 mm (verificar con el par elegido).
