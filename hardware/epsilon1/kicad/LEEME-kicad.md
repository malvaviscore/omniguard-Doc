# EPSILON 1 - proyecto KiCad 10 (generado + completado por scripts)

Estado: los dos proyectos **abren en KiCad 10.0.8** con huellas oficiales, redes asignadas a los pads (paridad esquematico-PCB sin diferencias), modelos 3D, placas centradas en la hoja y zonas rellenas. **No estan ruteados** (solo la antena NFC). Fuente de verdad: `docs/EPSILON1-diseno.md` (Rev. A1) y `docs/EPSILON1-partes.csv`.

## Contenido

```
kicad/
  lib/epsilon1.kicad_sym              simbolos propios
  lib/epsilon1.pretty/                huellas propias: ESP32-WROVER-E, Silvertel_Ag9905MT_THT, OLED_096_Panel
  lib/epsilon1.3dshapes/              modelos 3D propios (.step): los 3 anteriores + auto_*.step (cajas simples, ver mas abajo)
  principal/epsilon1-principal.{kicad_pro,kicad_sch,kicad_pcb,kicad_dru}, sym-lib-table, fp-lib-table   (4 capas, 43,0 x 128,0)
  frontal/epsilon1-frontal.{kicad_pro,kicad_sch,kicad_pcb,kicad_dru}, sym-lib-table, fp-lib-table       (2 capas, 43,0 x 108,0)
  informes/                           ERC y DRC (json) de ambas placas + resumen_automatico.md + mapeo_huellas.md
  tools/generar_kicad.py (+ kc_simbolos.py, kc_huellas.py, kc_redes.py)   paso 1: esquematicos + PCB esqueleto
  tools/completar_kicad.py (+ crear_huellas_propias.py, kc_step.py)       paso 2: huellas oficiales, redes, 3D, centrado, zonas
  tools/informes.ps1                  ERC + DRC (con paridad) de las dos placas -> informes/
  tools/verificar_b2b.py              compara la matriz de pads de J5 (principal) con la de J10 (frontal)
  tools/verificar.py                  verificacion historica por geometria (kiutils; ya no es la de referencia, ver abajo)
```

## Como regenerar (siempre en este orden, desde `kicad/`)

```powershell
python -I tools\generar_kicad.py                                   # pisa los .kicad_sch/.kicad_pcb/.kicad_pro/.kicad_dru y las tablas de librerias
& "C:\Program Files\KiCad\10.0\bin\python.exe" tools\completar_kicad.py   # Python de KiCad (usa pcbnew y kicad-cli)
powershell -File tools\informes.ps1                                # ERC + DRC -> informes\
& "C:\Program Files\KiCad\10.0\bin\python.exe" tools\verificar_b2b.py     # J5 vs J10
```

- **`completar_kicad.py` NO es idempotente**: las huellas oficiales tienen el origen fuera del centro y el script recoloca la pieza por su centro. Si se corre dos veces sobre la misma placa se niega a hacerlo (marca en el cajetin) y pide regenerar con `generar_kicad.py`.
- Regenerar **pisa cualquier edicion hecha en KiCad**. Los ajustes de posicion que sirven para siempre van en `POS_FIX`/`FIXED_POS` de `generar_kicad.py` (o en `POS_OVERRIDE` de `completar_kicad.py`).

## Que cambio respecto de la version "esqueleto" (KiCad 8, nunca abierta)

1. **Huellas oficiales** de KiCad 10 para todo salvo 3 piezas propias (tabla abajo). El script conserva referencia, valor, cara, rotacion y **centro de la pieza** del CSV, copia Description/MPN/Fabricante/LCSC del simbolo, y mueve las referencias de pasivos chicos y de piezas apretadas a la capa Fab (evita serigrafia sobre pads/borde). Se actualizaron `lib_id` en `EPSILON1-partes.csv` (U1, PS1, J2, J3, DS1) y los simbolos (pines y numeros alineados con las huellas oficiales).
2. **Redes**: las etiquetas de red ahora son **globales** (`GND`, `+3V3`, ... sin prefijo `/`, por lo que los patrones de netclass aplican). Las redes se asignan a los pads desde el netlist del esquematico (`kicad-cli sch export netlist`); los pines `no_connect` generan redes `unconnected-(...)`.
3. **Librerias propias**: `fp-lib-table` en cada proyecto apunta a `${KIPRJMOD}/../lib/epsilon1.pretty`; los 3D a `${KIPRJMOD}/../lib/epsilon1.3dshapes/...`.
4. **Placas centradas en la hoja A4 vertical** (principal desplazada (-16,5; -15,5) mm, frontal (-16,5; -5,5) mm; solo se trasladan: la antena NFC queda intacta). Origen de placa en la hoja: principal (83,5; 84,5), frontal (83,5; 94,5). El cajetin no se pisa.
5. **Zonas rellenas** con `kicad-cli pcb drc --refill-zones --save-board` (asi se aplican las reglas `.kicad_dru`, p. ej. los 2 mm del rele; el relleno por Python las ignora). Conexion de pads a GND solida (`connect_pads yes`).
6. **Reglas**: clase RELAY con separacion 1,0 mm (la regla del `.kicad_dru` fuerza 2 mm solo contra los contactos del rele); la regla de 2 mm de la antena NFC se aplica solo dentro de `KO_ANT_NFC` (0,5 mm fuera); agujero pasante minimo 0,2 mm.

## Mapeo de huellas

Detalle automatico en `informes/mapeo_huellas.md`. Resumen:

| Pieza | Huella | Origen |
|---|---|---|
| U1 ESP32-WROVER-E | `epsilon1:ESP32-WROVER-E` | PROPIA: derivada de `RF_Module:ESP32-WROOM-32E` (KiCad 10 no trae WROVER-E): pads desplazados +2,9 mm en Y, cuerpo 18 x 31,4. **A verificar contra el plano de Espressif.** |
| PS1 Ag9905MT | `epsilon1:Silvertel_Ag9905MT_THT` | PROPIA: la oficial `Converter_DCDC_Silvertel_Ag99xxLP_THT` es del cuerpo LP; esta sale de la hoja de datos Ag9900M/MT V2.4 (cuerpo 14,00 x 21,19 x 13,35; filas a 11,38 mm; paso 2,54). |
| DS1 OLED 0,96" | `epsilon1:OLED_096_Panel` | PROPIA, solo mecanica (vidrio 26,70 x 19,26; activo 21,74 x 10,86), sin pads. |
| J2 / J3 | `Connector_Phoenix_MC:PhoenixContact_MCV_1,5_{6,3}-G-3.5_1x0N_P3.50mm_Vertical` | oficial (la libreria `TerminalBlock_Phoenix` no tiene la MCV). |
| J1 | `Connector_RJ:RJ45_Hanrun_HR911105A_Horizontal` | oficial; **sin modelo 3D en esta instalacion** -> caja `auto_*.step` (13,5 mm de alto) |
| K1 | `Relay_SMD:Relay_DPDT_Omron_G6K-2F-Y` | oficial (rotada 90 grados respecto del CSV para tener el eje largo en X) |
| J11 | `Connector_FFC-FPC:Hirose_FH12-30S-0.5SH_1x30-1MP_P0.50mm_Horizontal` | oficial |
| J5 / J10 | `Connector_PinSocket_1.27mm:PinSocket_2x10_..._SMD` / `Connector_PinHeader_1.27mm:PinHeader_2x10_..._SMD` | oficiales |
| U2 / U10 / U5 / U3 | LQFP-48 7x7 / HVQFN-32 5x5 / TQFN-16 3x3 / SOT-583-8 | oficiales (HVQFN y TQFN sin 3D -> caja simple) |
| MK1, D10, U6-U8 | `Sensor_Audio:InvenSense_ICS-43434-6_3.5x2.65mm`, `LED_SMD:LED_WS2812B-2020_PLCC4_2.0x2.0mm`, `Package_SO:SO-4_4.4x3.6mm_P2.54mm` | oficiales |
| ANT1, FER1 | sin huella | la antena son pistas; la ferrita es mecanica |

Modelos 3D oficiales ausentes en esta instalacion (se genera `lib/epsilon1.3dshapes/auto_*.step`, caja a partir del rectangulo F.Fab): RJ45 HR911105A, fusible 1812, WS2812B-2020, HVQFN-32, TQFN-16. Si se instalan los modelos oficiales, borrar el `auto_` de `ALTURA_AUTO` en `completar_kicad.py`.

## Reubicaciones respecto del CSV (minimas, por huellas oficiales mas grandes)

| Pieza | CSV | Ahora (centro, mm) | Motivo |
|---|---|---|---|
| J1 | (34,5; 118,4) rot 180 | (33,7; 118,4), rot 0 | pestanas de blindaje a +-7,75 mm tocaban el borde de 43 mm; con espejo en X la boca queda hacia +Y |
| PS1 (DNP) | (17,5; 98,5) | (16,8; 98,5) | libra el courtyard de J1 |
| J2 | (5,5; 101,0) | (5,0; 101,0) | libra PS1 |
| J3 | (5,5; 119,0) | (5,0; 119,5) | courtyards de J2 y J3 se solapaban 0,25 mm |
| J6 | (39,0; 122,0) | (21,0; 120,5) | caia sobre los pads de LED del RJ45; ahora junto al parlante |
| J11 | (21,5; 27,5) | (21,5; 28,25) | los pads del FPC oficial estan 1,85 mm detras del origen y tocaban la ranura de 1,2 mm |
| U6-U8 | y=80,0 | y=77,4 | el anillo del agujero B no toque su courtyard |
| K1 | rot segun CSV | +90 grados | eje largo del G6K en X |

## Estado de ERC / DRC (KiCad 10.0.8)

| | Antes (esqueleto) | Ahora |
|---|---|---|
| ERC principal | 8 (4 isolated_pin_label, 4 footprint_link_issues) | **0** |
| ERC frontal | 0 | **0** |
| DRC principal | 475 (199 net_conflict, 96 footprint_symbol_field_mismatch, 92 lib_footprint_mismatch, 78 silk_over_copper, 4 lib_footprint_issues, 4 footprint_symbol_mismatch, 2 silk_edge) | **252, todos `unconnected_items`** (sin rutear) |
| DRC frontal | 305 (165 net_conflict, 44 + 43 mismatch, 37 silk_over_copper, 4 clearance, 2 via_dangling, ...) | **76 = 74 `unconnected_items` + 2 `via_dangling`** |
| Paridad esquematico-PCB | 299 / 214 diferencias | **0 / 0** |

Los `unconnected_items` son esperables (no se rutea). Los 2 `via_dangling` de la frontal son las vias de los terminales de la antena NFC en (30; 71,2) y (20; 71,2): quedan colgadas hasta rutear R40/R41. Informes: `informes/erc_*.json`, `informes/drc_*.json`, `informes/resumen_automatico.md`.

- **PWR_FLAG / simbolos de alimentacion**: no se agregaron. El ERC queda limpio porque todos los pines de los simbolos son tipo `passive` y las redes de alimentacion son etiquetas globales. Si se cambian pines de alimentacion a tipo `power_in`/`power_out`, agregar PWR_FLAG.
- `tools/verificar.py` (kiutils) no se ejecuto (kiutils no instalado); solo se actualizaron sus tablas de pines. La verificacion de referencia ahora es `informes.ps1` + `verificar_b2b.py`.
- **J5/J10**: el socket y el header oficiales tienen lands de distinto ancho (+-1,80 y +-1,95 mm en la direccion transversal); los ejes de pin coinciden (maximo 0,15 mm de diferencia entre filas), `verificar_b2b.py` da 0 de 20 desalineados (tolerancia 0,2 mm).

## Hallazgos del diseno (a resolver antes de fabricar)

1. **TPS62933 (U3)**: la hoja de datos pide un capacitor de soft-start (>= 6,8 nF) en SS; no esta en el CSV, SS quedo sin conexion. RT flotante = 500 kHz.
2. **Ag9905MT (PS1)**: necesita puentes rectificadores externos (p. ej. MB6S), C1 100 uF / C2 10 uF y un magjack con tomas centrales; el HR911105A no las expone. VIN+/VIN- quedaron `no_connect`. El PoE sigue DNP.
3. **PN512 (U10)**: el mapeo de pines SPI (24 NSS, 25 MISO, 26 MOSI, 27 SCK) se tomo del simbolo oficial/practica comun; la hoja de datos de NXP no se pudo descargar -> **a verificar**.
4. **HR911105A**: no se pudo bajar la hoja de datos; los roles de los pines de LED (9-12) estan sin verificar.
5. **ESP32-WROVER-E**: huella derivada (ver tabla); contrastar con el plano de Espressif.
6. **J1**: el cuerpo sobresale ~1,1 mm del contorno inferior (previsto por el diseno, §6.4) y su courtyard ~1,6 mm. Con la huella oficial el ancho es justo: la pestana de blindaje queda a ~0,26 mm del borde derecho (43 mm).
7. RX del PN512: solo R42 + C53, sin divisor a VMID; revisar contra NXP AN11019 / AN1445.
8. Notas de diseno heredadas (C65 en OLED_VCC, C58/C59 en VBAT/VDD, W5500 TOCAP/1V2O y RSVD/PMODE, rele con polos en paralelo, PS1 con entradas POE_A/B sin destino, antena NFC con L/C/R de partida a sintonizar con VNA): siguen vigentes.

## Como abrir

1. Abrir `principal/epsilon1-principal.kicad_pro` y, por separado, `frontal/epsilon1-frontal.kicad_pro` en KiCad 10.
2. Esquematico: hoja A3, conectividad **solo por etiquetas globales** (sin cables).
3. Las redes que cruzan placas (J5 <-> J10, pinout §4.1) tienen el mismo nombre en ambos esquematicos.
4. Hoja de la PCB: A4 vertical.

## NO esta ruteado

Solo estan las pistas de la antena NFC. Para rutear: exportar Specctra DSN desde pcbnew, correr Freerouting, importar la sesion (.ses), rellenar zonas (B) y correr DRC. En la principal rutear primero a mano: antena ESP32, pares ETH, lado linea del magjack y rele; fijar la antena NFC de la frontal.

## Pendiente

- Rutear; zonas de potencia en In2.Cu; serigrafia; tooling holes; stackup/impedancias (ETH 100 ohm).
- Resolver los hallazgos de arriba.
- Contornos Edge.Cuts con esquinas r=1 mm; agujeros Rev. A1: principal A(39,5;3,5) B(3,5;85,0) C(40,0;100,0) D(14,5;124,5); frontal A, B, C.
- Modelos 3D y visor: ver `../3d/LEEME-3d.md` para STEP/GLB, visor y renders.
