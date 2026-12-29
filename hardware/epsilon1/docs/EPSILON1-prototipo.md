# EPSILON 1 — Prototipo en placa perforada (solo THT y módulos) — Rev. A2

Objetivo: probar todo el circuito **antes de fabricar**, sin componentes SMD, en **dos tiras angostas de placa perforada de 17 agujeros (≈ 43 mm, el mismo ancho que la placa final)**. Las dos salen de **una placa de 9 × 15 cm cortada a lo largo** por la columna 18 (17 + 1 + 17 agujeros):

| Tira | Agujeros | Medida | Qué lleva (igual que la placa final) |
|---|---|---|---|
| **Principal** | 17 × 59 | ≈ 43 × 150 mm | DevKit, W5500, relé, 3 entradas optoacopladas, alimentación, borneras |
| **Frontal** | 17 × 46 | ≈ 43 × 117 mm | PN532, OLED, LED, LLAMADA, tamper, micrófono, amplificador (parlante con cables) |

Se unen con un **cable plano 2×10** (header macho 2×10 en cada tira: J4 en la principal y J5 en la frontal, pin n con pin n, ≤ 20 cm). Se pueden probar una al lado de la otra y después apilar con separadores. Para que entren en 43 mm, el W5500 y el relé van **cruzados y elevados en sus zócalos**: el RJ45 y la bornera NO/COM/NC sobresalen por el borde izquierdo, y debajo de cada módulo van los componentes bajos (optos, resistencias). Los módulos van en zócalos hembra, así se pueden sacar y reutilizar.

| Archivo | Para qué sirve |
|---|---|
| [prototipo/EPSILON1-perforada.svg](../prototipo/EPSILON1-perforada.svg) | Plano de las dos tiras (lado componentes): ubicación de cada pieza por columna y fila, y la red de cada pin |
| [prototipo/EPSILON1-prototipo-3d.html](../prototipo/EPSILON1-prototipo-3d.html) | **Modelo 3D interactivo** con los módulos reales (DevKit, PN532 V3, OLED, W5500, relé, MAX98357A, INMP441, parlante) y los THT. Se abre con doble clic; se pueden ocultar los módulos para ver lo que va debajo |
| [prototipo/EPSILON1-conexiones.md](../prototipo/EPSILON1-conexiones.md) | Lista de cables por red: qué puntos unir |
| [prototipo/prueba_prototipo/prueba_prototipo.ino](../prototipo/prueba_prototipo/prueba_prototipo.ino) | Sketch de prueba por bloques (OLED, NFC, Ethernet, relé, LED, parlante, micrófono, entradas) |
| `prototipo/tools/generar_perforada.py` + `generar_3d.py` | Regeneran el plano, la lista de conexiones y el 3D si movés algo (el 3D toma las posiciones del plano) |
| [bom/EPSILON1-BOM.xlsx](../bom/EPSILON1-BOM.xlsx), hoja *Prototipo* | Lista de compras completa del prototipo |

## 1. Qué lleva

**Módulos que ya tenés:**
- ESP32 DevKit V1 de 30 pines
- PN532 V3 (el rojo)
- OLED 0,96" I²C de 4 pines

**Módulos a comprar:**
- W5500 (Ethernet con RJ45)
- MAX98357A (amplificador I²S)
- INMP441 (micrófono I²S)
- Relé de 1 canal a 5 V con jumper H/L
- **Parlante chico de 8 Ω y 1 W, de 28 mm**

**Componentes THT:**
- 3 optoacopladores PC817 (DIP-4).
- 2 reguladores conmutados **Recom R-78E5.0-1.0 y R-78E3.3-1.0**. Son SIP-3 con las mismas patas que un 7805, 1 A cada uno y entrada de 7–28 V; no calientan como un 7805.
- Protección de entrada: PTC radial de 0,5 A, 1N5819 para la polaridad y TVS P6KE18A.
- LED RGB direccionable de 5 mm (WS2812D-F5).
- Pulsador de 12 mm (LLAMADA) y pulsador de 6 mm (tamper).
- Header macho 2×10 en cada tira y cable plano de 20 hilos para unirlas.
- Resistencias de 1/4 W, capacitores, jack DC y borneras de paso 5,08 mm (entran justo en la rejilla de 2,54).

Total ≈ USD 58,68, de los cuales ≈ USD 19 son los módulos que ya tenés.

## 2. Diferencias con la placa final (y por qué no importan para probar)

| Placa final | Prototipo | Comentario |
|---|---|---|
| ESP32-WROVER-E (PSRAM) | DevKit V1 (WROOM-32, sin PSRAM) | **Mismo mapa de pines.** Sin PSRAM se prueba todo menos la llamada SIP completa con cancelación de eco, que necesita más RAM. Se puede probar audio, RTP simple y MQTT. |
| Chip PN532 + antena impresa | Módulo PN532 V3 | **Mismo chip y mismo driver.** El alcance va a ser distinto (otra antena). |
| W5500 + magjack en placa | Módulo W5500 | Mismo chip y mismo driver |
| TPS62933 + TLV62569 (SMD) | R-78E5.0 + R-78E3.3 (THT) | Mismos rieles de 5 V y 3,3 V |
| Relé G6K + transistor | Módulo de relé (jumper en H) | Misma lógica: GPIO12 en alto = relé activado, con pull-down de 10 k para el arranque |
| Optos LTV-357T (SMD) | PC817 DIP-4 | Mismo circuito y mismos valores |
| ICS-43434 | INMP441 | Mismo formato I²S (24 bits en palabra de 32) |
| WS2812B-2020 + buffer 74AHCT1G125 | WS2812D-F5 alimentado a 5 V − 0,7 V con un 1N4148 | El diodo baja la tensión del LED a ~4,3 V para que acepte los datos a 3,3 V sin buffer |
| Pulsador FUNCIÓN | **Botón BOOT del DevKit** (GPIO0) | GPIO0 no sale al header del DevKit V1 de 30 pines |
| Borneras enchufables de 3,5 mm | Borneras a tornillo de 5,08 mm | Por la rejilla de la perforada |

## 3. Orden de armado y prueba (por etapas)

Armá y probá **una etapa por vez**. Si algo falla, el problema está en lo último que soldaste.

0. **Cortar.** Marcá la columna 18 de la placa de 9×15 y cortala con trincheta (varias pasadas de ambos lados) y quebrala sobre el borde de la mesa. Lijá los bordes. La tira frontal se corta a 46 filas.
1. **Alimentación (tira principal).** Soldá J1/J2, F1, D2, D1, los dos R-78E y C1–C4, en las filas 50–59. Todavía sin zócalos de módulos.
   - Con 12 V tenés que medir **5,0 V** en +5V y **3,3 V** en +3V3, sin calentamiento.
   - Invertí la polaridad un instante: no debe pasar nada (D2 bloquea).
2. **Buses.** En cada tira, tendé a lo largo un bus de GND (negro), uno de +5V (rojo) y uno de +3V3 (naranja), por el lado de soldadura.
3. **DevKit.** Primero R20, R23, R24 y R26, que van **debajo** del DevKit. Después los zócalos 1×15 (columnas 4 y 14) y la conexión de VIN a +5V. **El pin 3V3 del DevKit queda sin conectar.** Enchufá el DevKit con el USB hacia el borde superior y cargá el sketch por USB (con o sin 12 V; el DevKit tiene un diodo entre el USB y VIN).
4. **Cable plano.** Soldá J4 en la principal y J5 en la frontal (header macho 2×10) con sus cables a cada pin. Uní las tiras con el cable plano 2×10 (o 20 cables dupont hembra-hembra, pin n con pin n). Con 12 V medí +5V y +3V3 en la frontal.
5. **OLED** (frontal, zócalo de 4 pines) → en el monitor serie tiene que salir `[OLED] OK en 0x3C`.
6. **PN532** (frontal, zócalo de 8 pines en la fila 3, DIP en SPI) y R25 → `[NFC] PN532 firmware 1.6 OK`. Con la tecla `n` acercás una tarjeta y aparece su UID. El módulo tapa las filas 1–16: sujetalo con separadores M3.
7. **Entradas** (principal): PC817, R13–R18, D5–D7, C26–C28 y J3. Van **antes** que el W5500 y el relé, porque quedan debajo de ellos.
8. **W5500** (zócalo 2×5 en las columnas 15–16, módulo cruzado con el RJ45 hacia el borde izquierdo) con un cable de red a tu router → tecla `e`: `[ETH] OK, IP 192.168.x.x`.
9. **Relé** (zócalo de 3 pines en la columna 16, jumper en **H**, bornera hacia el borde izquierdo) → tecla `r`: click y continuidad entre NO y COM durante 1 s. Al encender o resetear, **el relé no tiene que activarse**.
10. **LED, LLAMADA y tamper** (frontal: D10, R50, D11, C50, SW1, C29, SW3, R30) → tecla `l`: rojo, verde, azul y blanco.
11. **Audio** (frontal): MAX98357A, R22 y el parlante en su bornera +/− → tecla `t`: tono de 1 kHz. Después el INMP441 → tecla `m`: el nivel tiene que subir cuando hablás.
12. **Todo junto** → tecla `i` y después `a`. Al cerrar IN1..IN3 contra el GND de la bornera, el bit correspondiente pasa a 1.

## 4. Puntos a cuidar

- **INMP441:** el plano pone sus dos filas de 3 pines a 4 agujeros (10,16 mm), porque el módulo es redondo de ≈ 14 mm. Medí el tuyo: si la separación es otra, corré la fila 37.
- **Separación entre filas del DevKit:** el plano usa 25,4 mm (columnas 4 y 14). Algunos clones usan 22,86 mm: en ese caso usá las columnas 4 y 13. **Medí tu placa** antes de soldar los zócalos.
- **Cableado del PN532** (DIP: llave 1 = OFF, llave 2 = ON):
  - SCK → D18, MISO → D19, MOSI → D23, SS → D15, IRQ → D13.
  - VCC a **3,3 V**. RSTO sin conectar.
  - Comparte el bus SPI con el W5500. El sketch pone los dos CS en alto **antes** de iniciar cualquiera de los dos.
- **Ubicación del PN532:** dejalo **lejos de los reguladores** y apoyado sobre separadores. Los planos de cobre o metal debajo de la antena reducen el alcance.
- **GPIO16/17 (TX2/RX2):** no los uses. En la placa final son de la PSRAM.
- **Relé:** con el jumper en **L** (activo en bajo), la puerta se abriría al arrancar. Usalo en **H**.
- **Parlante:** va solo a la bornera +/− del MAX98357A. No conectes ninguna de sus patas a GND (la salida es en puente).
- **WS2812D-F5:** el orden de las patas varía según el fabricante. Confirmalo con la hoja de datos de tu lote; la pata más larga suele ser GND.
- **Componentes debajo de módulos:** R20, R23, R24 y R26 van debajo del DevKit; las tres entradas (optos, resistencias, diodos) debajo del W5500 y del relé. Los zócalos hembra dejan ≈ 11 mm de altura: usá solo componentes bajos ahí y soldalos **antes** de enchufar los módulos.
- **Cable plano:** máximo 20 cm, porque lleva el SPI del PN532. Si usás cables dupont sueltos, atalos juntos.
- **Altura:** los R-78E y el jack DC son los más altos (≈ 11 mm); por eso quedan fuera de los módulos, en las filas 50–59.

## 5. Sketch de prueba

El sketch es `prototipo/prueba_prototipo/prueba_prototipo.ino`.
- **Placa a elegir en el IDE:** "ESP32 Dev Module", con el core Arduino-ESP32 3.x.
- **Librerías:** Adafruit PN532, Adafruit SSD1306, Adafruit GFX, Adafruit NeoPixel y Ethernet (2.x).
- **Menú** por el monitor serie a 115200: `o`, `n`, `e`, `r`, `l`, `t`, `m`, `i`, `a` (todo) y `?`.
- **En reposo:** el OLED muestra IP, entradas, botones, tamper y el UID de la última tarjeta. Apretar LLAMADA prende el LED en azul.
- **Sin compilar:** el sketch no se compiló en esta PC porque no tiene Arduino IDE ni arduino-cli.

## 6. Mapa de pines (igual al de la placa final)

| GPIO | DevKit | Señal | | GPIO | DevKit | Señal |
|---|---|---|---|---|---|---|
| 0 | botón BOOT | FUNCIÓN | | 21 | D21 | I2C_SDA (OLED) |
| 2 | D2 | AMP_SD | | 22 | D22 | I2C_SCL (OLED) |
| 4 | D4 | W5500_INT | | 23 | D23 | SPI_MOSI |
| 5 | D5 | SPI_CS_W5500 | | 25 | D25 | I2S_WS |
| 12 | D12 | RELAY | | 26 | D26 | I2S_BCLK |
| 13 | D13 | NFC_IRQ | | 27 | D27 | I2S_DOUT (al MAX98357A) |
| 14 | D14 | LED_DATA | | 32 | D32 | I2S_DIN (del INMP441) |
| 15 | D15 | SPI_CS_NFC (PN532 SS) | | 33 | D33 | BTN_CALL |
| 18 | D18 | SPI_SCK | | 34 / 35 / 36 | D34 / D35 / VP | IN1 / IN2 / IN3 |
| 19 | D19 | SPI_MISO | | 39 | VN | TAMPER |
| EN | EN | RST del W5500 | | VIN | VIN | +5 V (del R-78E5.0) |
