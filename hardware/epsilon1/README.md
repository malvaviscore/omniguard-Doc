# EPSILON 1 — Lector NFC + interfonía SIP para OmniControl

Hardware del lector propio de OmniControl: NFC 13,56 MHz (PN532, el mismo chip del prototipo), intercomunicador SIP full-duplex (micrófono I²S + amplificador I²S), OLED 0,96", 3 entradas optoacopladas, 1 relé de contacto seco, Ethernet (W5500) con PoE opcional. Se conecta a OmniControl por MQTT (`omnicontrol/devices/{id}/…`, categoría *lector*).

**Estado: Rev. A2 (PN532 en la placa final, 2026-12-15) — diseño preliminar. Nada fue fabricado ni medido.**

## Medidas logradas vs. límite (Suprema BioEntry Plus)

| | Ancho | Alto | Profundidad |
|---|---|---|---|
| Límite BioEntry Plus | 50 | 160 | 37 mm |
| **EPSILON 1 (carcasa completa con placa de pared)** | **48** | **150** | **32 mm** |
| Diferencia | −2 | −10 | −5 mm |

Placas: principal 43 × 128 mm (4 capas) y frontal 43 × 108 mm (2 capas), apiladas a 7 mm con conector 2×10 de paso 1,27 mm. El apilado en Z completo y todas las cotas están en [docs/EPSILON1-diseno.md](docs/EPSILON1-diseno.md) §6 y en el plano [docs/EPSILON1-plano.svg](docs/EPSILON1-plano.svg).

## Decisiones principales
- **ESP32-WROVER-E-N8R8** (8 MB de PSRAM para SIP/AEC/TLS). El prototipo usa el **ESP32 DevKit V1 de 30 pines + PN532 V3 + OLED 0,96" I²C + parlante chico** con el **mismo mapa de pines** (GPIO16/17 no se usan). Se arma **solo con módulos y THT en dos tiras de placa perforada de 43 mm de ancho** (principal 43×150 y frontal 43×117 mm, cortadas de una de 9×15 cm y unidas por cable plano 2×10): guía en [docs/EPSILON1-prototipo.md](docs/EPSILON1-prototipo.md), plano en `prototipo/EPSILON1-perforada.svg`, lista de cables en `prototipo/EPSILON1-conexiones.md` y sketch de prueba en `prototipo/prueba_prototipo/`.
- **NFC PN532 (Rev. A2)**: el mismo chip del módulo del prototipo, así que el firmware de NFC (incluido DESFire) pasa sin cambios. Algunos distribuidores lo listan como NRND: conviene asegurar el stock para producción.
- **W5500 por SPI** en lugar del “Ethernet I2C” del diagrama original, porque Ethernet por I²C no existe. Comparte el bus SPI con el PN532.
- **Audio**: ICS-43434 (captura a 32 kHz y re-muestreo a 8/16 kHz) y MAX98357A a 5 V con parlante de 20 mm.
- **OLED de 0,96" 128×64** en lugar del de 0,91": el ancho es la cota crítica y el de 0,96" es más angosto y muestra el doble de líneas.
- **12 V → buck 5 V (TPS62933) → buck 3,3 V (TLV62569)**, con PTC, Schottky de polaridad y TVS. PoE con Ag9905MT opcional (no montado).
- **Consumo** a 12 V: ≈95 mA típico (1,1 W) y ≈240 mA pico (2,9 W).

## Contenido

| Carpeta | Qué hay |
|---|---|
| `docs/` | `EPSILON1-diseno.md` es la fuente de verdad: bloques, pines, consumo, mecánica, fuentes y riesgos. También están su versión `.html`/`.pdf`, el plano `EPSILON1-plano.svg` y `EPSILON1-partes.csv` (lista maestra de partes, de la que salen KiCad y el BOM). |
| `bom/` | `EPSILON1-BOM.xlsx` con las hojas *Prototipo*, *Fabricación* y *Notas*. `generar_bom.py` lo regenera desde el CSV. |
| `kicad/` | Proyectos KiCad 8 `principal/` y `frontal/` (esquemático, PCB con contorno, agujeros, ubicación y reglas), librería `lib/epsilon1.kicad_sym` y generador/verificador en `tools/`. Ver `kicad/LEEME-kicad.md`. |
| `prototipo/` | Prototipo en dos tiras de placa perforada de 43 mm (solo THT + módulos): plano SVG, modelo 3D interactivo (`EPSILON1-prototipo-3d.html`), lista de conexiones, generadores y sketch de prueba por bloques. |
| `carcasa/` | `epsilon1_carcasa.scad` paramétrico (cuerpo, tapa trasera, placa de pared y vista explotada), `exportar_stl.ps1` y `LEEME-carcasa.md`. |

## Costos estimados (USD, aproximados, 2026-12-08)
- **Prototipo** (DevKit + módulos + componentes THT + placa perforada + fuente): **≈ 58,68** (≈ USD 19 son los módulos que ya tenés).
- **Fabricación por unidad** (componentes + PCB + mecánica, lote de 100, sin ensamblado ni envío): **≈ 38,32**. Con el módulo PoE: **≈ 50,32**.

## Qué está validado y qué no
- **Sin validar en herramientas reales:** KiCad y OpenSCAD **no están instalados** en esta PC.
  - No se corrió ERC/DRC con `kicad-cli` ni se exportó el PDF del esquemático.
  - No se renderizó la carcasa ni se exportaron los STL.
  - Los archivos KiCad se validaron con `kiutils` (parseo) y con un verificador propio de conectividad y solapes (`kicad/tools/verificar.py`).
  - El `.scad` se revisó con un chequeo de sintaxis (`carcasa/verificar_scad.py`).
- **Sin rutear:** las PCB tienen todo ubicado y las reglas cargadas. Cómo rutear con Freerouting está en `kicad/LEEME-kicad.md`.
- **Medidas verificadas en fuentes** (citadas en el diseño §8): BioEntry Plus, módulos ESP32, ICS-43434, OLED, G6K y familia Ag99xx.
- **Medidas a confirmar en el plano del fabricante:** alto del RJ45 HR911105A y del Ag9905MT,  paso de la FPC del OLED.

Para validar, instalá KiCad 8/9 y OpenSCAD y corré:

```powershell
kicad-cli sch erc kicad\principal\epsilon1-principal.kicad_sch
```

```powershell
kicad-cli pcb drc kicad\principal\epsilon1-principal.kicad_pcb
```

```powershell
kicad-cli sch export pdf kicad\principal\epsilon1-principal.kicad_sch
```

```powershell
.\carcasa\exportar_stl.ps1
```

## Pendientes y riesgos
1. **Sintonía de la antena NFC**: hay que medirla con VNA con todo montado. La placa principal queda a 7 mm de la antena, por eso se agrega una lámina de ferrita. Riesgo de que el alcance quede por debajo de 3 cm.
2. **Cable Ethernet**: con un patch cord recto no hay lugar. Hace falta una ficha acodada a 90°, o pasar en la Rev. B a un magjack vertical.
3. **Alturas de la cara trasera** (RJ45, PoE y borneras) dentro de una zona de 14 mm.
4. **Strapping de GPIO12**: quemar el eFuse de la tensión de flash en producción.
5. **Entradas**: están optoacopladas, pero sin aislamiento galvánico real (comparten GND).
6. **PoE**: necesita un magjack con tomas centrales.
7. **Térmico y eco acústico**: medir el calentamiento y ajustar el AEC.
8. **Mecánica Rev. A1 a probar con impresión 3D**: los separadores C y D quedan dentro de la ventana de cables. El separador C queda a menos de 1 mm de la pared lateral. La carrera del tamper es de solo 0,5 mm (depende de la tolerancia del plegado). El acodado de la ficha RJ45 es un supuesto.
9. **Pinouts tomados de memoria** (TPS62933, MAX98357A, W5500, G6K, HR911105A, Ag9905MT, FPC del OLED): verificarlos contra las hojas de datos antes de rutear. La lista está en `kicad/LEEME-kicad.md`.
10. **Certificaciones**: CE/FCC, IP (si va en exterior), IK (antivandálico) y aislamiento PoE.
