# EPSILON 1 - Carcasa (OpenSCAD) - Rev. A1

Fuente de verdad de todas las cotas: `../docs/EPSILON1-diseno.md` (seccion 6). Este directorio contiene:

| Archivo | Para que sirve |
|---|---|
| `epsilon1_carcasa.scad` | Modelo parametrico (OpenSCAD 2021.01 o superior). Todas las cotas son variables al principio. |
| `exportar_stl.ps1` | Exporta `stl/cuerpo.stl`, `stl/tapa.stl`, `stl/placa_pared.stl` si encuentra OpenSCAD. |
| `verificar_scad.py` | Chequeo de sintaxis basico (balance de `() [] {}`, modulos definidos, `;`). |
| `stl/` | Se crea al exportar. |

## Estado de verificacion

El `.scad` **fue compilado y exportado** con OpenSCAD 2021.01 (zip portable oficial de files.openscad.org, SHA-256 verificado contra el publicado, instalado en `%LOCALAPPDATA%\Programs\OpenSCAD\openscad-2021.01\`, sin permisos de administrador). Las 3 piezas exportan sin errores y como solidos "Simple: yes" (2-manifold). Se corrigieron dos cosas: el manguito de la tecla de funcion era **tangente** al de la tecla de llamada (Y = 96,5), lo que daba un STL no-manifold (ahora +0,4 mm de diametro), y los nervios dejaban una rendija de 0,01 mm contra el techo del bolsillo (ahora llegan al techo). Los STL de ensamblado (frente = +Z, sin girar) estan en `../3d/carcasa/` para el visor 3D; los STL para imprimir se generan con `exportar_stl.ps1` en `stl/`. Antes de imprimir: revisar interferencias con `pieza="explosion"` y `explosion_sep=0`, o con el visor `../3d/visor/index.html`.

Hallazgos mecanicos del ensamblado con las PCB reales (ver `../3d/LEEME-3d.md`): PS1 (Ag9905MT, DNP) llega a Z 3,51 contra la cara superior de la tapa (3,5): holgura 0,01 mm (la altura del cuerpo es 13,35 +-0,5 mm -> puede apoyar en la tapa; rebajar la tapa o subir las placas 1 mm si se puebla el PoE); J1 (RJ45) deja 0,4 mm contra la tapa; los agujeros A-D y los separadores no chocan con ningun componente; bosses de la tapa (5; 75) y (43; 75) sin interferencia.

## Uso

```powershell
# exportar las 3 piezas (busca OpenSCAD en el PATH, en %LOCALAPPDATA%\Programs\OpenSCAD\openscad-2021.01 y en C:\Program Files\OpenSCAD)
.\exportar_stl.ps1
# solo ver los comandos que ejecutaria
.\exportar_stl.ps1 -SoloMostrar
# chequeo de sintaxis
python verificar_scad.py
```

A mano: `openscad -o stl/cuerpo.stl -D 'pieza="cuerpo"' -D orientar_impresion=true epsilon1_carcasa.scad`

Variable `pieza`: `"todo"` (ensamblado de las 3 piezas), `"cuerpo"`, `"tapa"`, `"placa_pared"`, `"explosion"`.

Otras variables utiles: `orientar_impresion` (frente en la cama), `mostrar_pcb` (en `"todo"` agrega PCB y componentes), `corte_medio` (corta la mitad X<24), `explosion_sep` (separacion en Z; con `0` se ve el ensamblado real con las PCB).

Colores de la vista de explosion/ensamblado: verde = PCB, azul = ESP32/W5500/OLED, rojo = RJ45, rojo claro = PoE (opcional, DNP), verde claro = borneras, amarillo = tamper y pulsadores, dorado = conector 2x10, naranja = rele, gris oscuro = parlante, plata = separadores.

## Coordenadas

X = ancho (0-48), **Y = alto medido desde ARRIBA** (0-150), Z = profundidad (0 = pared, 32 = frente). En el `.scad` los helpers `caja_c`, `cil_z`, `en2` reciben Y "de documento" (hacia abajo) y convierten a la convencion de OpenSCAD (`y = H - Y`).

## Piezas

- **Cuerpo** (PC/ABS V-0 UV): frente de 2 mm + laterales de 2 mm, abierto atras. Incluye ventana OLED con rebaje para acrilico de 0,8 mm, guia de luz del LED, bajorrelieve NFC 0,3 mm, guias de las teclas (Ø14 y Ø8), micro Ø1,0 en (6,5; 18,0) con anillo para junta, rejilla del parlante (7 ranuras en Ø18) con anillo Ø20,4, boss del tornillo anti-vandalico (Ø3,4 en X=24, Z=9), 2 bosses para los M2,5 de union con la tapa, 4 apoyos para la tapa y 2 nervios.
- **Tapa trasera** (2 mm, Z 1,5-3,5): 4 anillos para separadores hexagonales M2,5 x 14 en los agujeros A (42; 9,5), B (6; 91), C (42,5; 106), D (17; 130,5) de la principal, ventana de cables 38 x 44 (X 5-43, Y 98-142) con orejetas/brazos que sostienen los separadores C y D dentro de la ventana, agujero Ø8 del tamper, 2 ranuras de ganchos, paso de la pestana inferior, 2 accesos Ø10 a las cabezas de los tornillos de pared.
- **Placa de pared** (acero inox 1,5 mm, corte laser + plegado): modelada plana con las pestanas ya levantadas. 2 agujeros Ø4,2 (X=24, Y=30 y 90), ventana 38 x 44, 2 ganchos superiores, una pestana de tamper plegada 3,5 mm hacia adentro en (36,5; 66) (pasa por el Ø8 de la tapa y aprieta el pulsador) y una pestana inferior con agujero para tuerca PEM M3 (X=24, Z=9). Para corte laser conviene proyectar el contorno 2D (`projection()` o copiar `placa_2d()`); los radios de plegado no estan modelados.

El "rebaje" de la placa de pared lo forma el propio cuerpo: sus paredes bajan hasta Z=0 y la tapa queda dentro, 1,5 mm mas arriba, dejando la placa encastrada entre Z 0 y 1,5.

## Material y fabricacion

- Serie: inyeccion PC/ABS V-0 estabilizado UV. Preserie/prototipo: impresion 3D en **PC-ABS, ASA o PETG** (para exterior preferir ASA). Para uso en interior vale PETG.
- Placa de pared: acero inoxidable 1,5 mm, corte laser y plegado.
- Perimetro 3-4 paredes, relleno 25-40 %, altura de capa 0,15-0,2 mm. Tolerancias del modelo: holgura 0,2 mm tapa/placa; ajustar `holgura`, diametros de agujeros y `piloto_d` segun la impresora.

## Orientacion de impresion

- **Cuerpo**: con el **frente apoyado en la cama** (`orientar_impresion=true` ya lo gira). El frente queda con la mejor superficie, la zona NFC grabada se imprime sin soportes y el interior abierto queda hacia arriba. Soportes solo para el boss del tornillo anti-vandalico (agujero horizontal Ø3,4) o imprimirlo con puente. Tecla/rejilla: ranuras de 1,2 mm, usar boquilla 0,4 o menor.
- **Tapa**: plana, cara trasera (la del avellanado) sobre la cama; los anillos para separadores quedan hacia arriba.
- **Placa de pared**: no se imprime (acero). El STL es solo de referencia.

## Tornilleria (segun el CSV de partes)

| Cant. | Item | Uso |
|---|---|---|
| 4 | Separador hexagonal M2,5 x 14 H-H | tapa -> placa principal (a los agujeros de la PCB) |
| 3 | Separador M2,5 x 7 macho-hembra | placa principal -> placa frontal (solo A, B, C) |
| 18 | Tornillo M2,5 x 5 | segun CSV Rev. A1 (4 tapa-separador + 4 separador-principal + 3 + 3 en la frontal + 2 tapa-cuerpo + resto) |
| 2 | Tornillo M2,5 (de cabeza **avellanada**, ver nota) | tapa -> bosses del cuerpo, quedan ocultos bajo la placa de pared |
| 1 | Tornillo anti-vandalico M3 x 10 Torx con pin, inox | cuerpo + pestana inferior de la placa de pared (cara inferior, X=24, Z=9) |
| 1 | Tuerca PEM M3 (autoclinchante) | en la pestana de la placa de pared |
| 2 | Tornillos de pared (a elegir, cabeza <= Ø9, <= 3 mm de alto) | placa de pared a la caja de embutir, Ø4,2 a 60 mm entre centros |

Nota: las cabezas de los tornillos de la tapa quedan en la cara trasera de la tapa, contra la placa de pared, por eso los agujeros llevan avellanado de Ø5,4 x 1,2 mm: usar cabeza avellanada/plana (DIN 965) o cabeza baja. 

## Montaje

1. Atornillar la placa de pared a la caja de embutir (2 x Ø4,2, centros a 60 mm), pasando los cables por la ventana.
2. Armar tapa + 4 separadores M2,5 x 14 + placa principal + 4 separadores M2,5 x 7 + placa frontal.
3. Conectar el parlante; presentar el cuerpo y cerrar con los 2 tornillos M2,5 de la tapa.
4. Colgar el equipo de los 2 ganchos superiores (el labio de cada gancho abraza el borde superior de la tapa), abatirlo contra la pared y fijar con el tornillo anti-vandalico desde abajo.

La geometria de los ganchos (labio de 3,1 mm que toma 1,4 mm de tapa) es una aproximacion para colgar "por inclinacion"; validar con una impresion de prueba.

## Supuestos del modelo (no estan en el documento de diseno)

Ficha RJ45 acodada 90 grados (solo en la explosion/`mostrar_pcb`, modulo `patch_acodado`), alto de las borneras con ficha (12,5 mm), orientacion del modulo PoE (14 en X x 21 en Y), tamanos de los pulsadores/conector/JST, ubicacion de ganchos (X=16 y 32), de los bosses M2,5 al cuerpo (X=5 y 43, Y=75), de los apoyos y nervios, y la existencia de accesos Ø10 en la tapa para las cabezas de los tornillos de pared. Todos son variables al principio del `.scad`.
