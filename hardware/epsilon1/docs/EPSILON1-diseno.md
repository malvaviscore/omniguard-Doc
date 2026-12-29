# EPSILON 1 — Lector RFID/NFC + interfonía SIP para OmniControl

**Documento de diseño de hardware — Rev. A2 (2026-12-15; Rev. A 2026-12-08)**
Estado: diseño preliminar (no fabricado, no validado eléctricamente). Este documento es la **fuente única de verdad** de medidas, pines y componentes: el esquemático KiCad, la carcasa OpenSCAD, el plano SVG y el BOM se generan a partir de lo que dice acá.

---

## 1. Objetivo y restricciones

| Ítem | Valor |
|---|---|
| Función | Lector NFC 13,56 MHz (MIFARE/ISO14443A/B, FeliCa, NFC) + interfonía SIP full-duplex + 3 entradas + 1 relé |
| Integración | OmniControl vía Ethernet/MQTT (`omnicontrol/devices/{id}/info|events|commands`, categoría *lector*) |
| Límite mecánico | No superar Suprema BioEntry Plus: **50 (ancho) × 160 (alto) × 37 (prof.) mm** [S1][S2] (BioEntry R2 ≈ 50×164×38 mm) |
| **Logrado (carcasa completa, incluye placa de pared)** | **48 × 150 × 32 mm** (−2 / −10 / −5 mm respecto del límite) |
| Alimentación | 12 V DC (rango 9–15 V) por bornera; opción PoE 802.3af (módulo Silvertel Ag9905MT, 5 V) |

## 2. Diagrama de bloques

```
                   ┌──────────────────────── PLACA FRONTAL (43×108 mm, 2 capas) ────────────────────────┐
                   │  OLED 0,96" 128×64 (SSD1306, I²C)   LED RGB WS2812B-2020   Mic I²S ICS-43434      │
                   │  Antena NFC impresa 36×36 mm ── red de adaptación ── PN532 (SPI) ── XTAL 27,12 MHz  │
                   │  SW1 LLAMADA SIP     SW2 FUNCIÓN                                                     │
                   └───────────────┬─────────────────────────────────────────────────────────────────────┘
                                   │ J5/J10 placa-a-placa 2×10, paso 1,27 mm (separación 7,0 mm)
┌──────────────────────────────────┴──────── PLACA PRINCIPAL (43×128 mm, 4 capas) ─────────────────────────┐
│  ESP32-WROVER-E (N8R8) ── SPI ──┬── W5500 ── RJ45 c/magnéticos (HR911105A) ── LAN                        │
│        │  │  │                  └── (PN532 en placa frontal)                                               │
│        │  │  └─ I²S ── MAX98357A ── parlante 20 mm 8 Ω (en carcasa)                                       │
│        │  └──── GPIO ── 3× opto LTV-357T ── bornera IN1..IN3                                                │
│        └─────── GPIO ── transistor ── relé G6K-2F-Y 5 V ── bornera NO/COM/NC                               │
│  12 V ─ PTC ─ Schottky ─ TVS ─ buck TPS62933 → 5 V ─┬─ buck TLV62569 → 3,3 V                              │
│  (opcional) PoE RJ45 → Ag9905MT → 5 V ─ Schottky ───┘                                                      │
│  Tamper (pulsador alto, cara trasera) · pads de programación UART                                          │
└──────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

## 3. Elección de componentes (y por qué)

### 3.1 MCU: **ESP32-WROVER-E-N8R8** (final) / ESP32 DevKit WROOM-32 (prototipo)
- Misma familia (ESP32 clásico, Xtensa dual core) que el DevKit que ya tenés → mismo firmware, mismo mapa de pines.
- **WROVER-E en vez de WROOM-32E**: SIP con audio full-duplex necesita buffers de jitter, cancelación de eco (AEC), pila TCP/IP, TLS (MQTT seguro) y la UI al mismo tiempo. Los 520 KB de SRAM interna se quedan cortos; los 8 MB de PSRAM del WROVER-E resuelven eso (ESP-ADF/esp-rtc y los ejemplos VoIP de Espressif están pensados para placas con PSRAM).
- Costo de la decisión: el WROVER-E usa **GPIO16/17 para la PSRAM** y es más largo (18,0 × 31,4 × 3,3 mm vs 18,0 × 25,5 × 3,1 mm del WROOM-32E) [S3][S4]. El mapa de pines de la §4 **no usa GPIO16/17** en ningún caso, así que es idéntico en prototipo (WROOM) y final (WROVER).
- Wi-Fi no se usa (Ethernet cableado). La antena del módulo queda en el borde superior con zona libre de cobre; queda disponible como respaldo/comisionamiento.

### 3.2 Ethernet: **W5500** por SPI
- No existe Ethernet por I²C (el diagrama original decía “módulo Ethernet I2C”): se reemplaza por **W5500 (LQFP-48 7×7 mm)** en SPI. Tiene pila TCP/IP por hardware (8 sockets), lo soporta ESP-IDF (`esp_eth` W5500) y Arduino.
- Alternativa descartada: PHY RMII (LAN8720) — usa ~10 GPIO incluyendo GPIO0 (reloj) y GPIO16/17, que chocan con la PSRAM del WROVER y con los strapping.
- Bus SPI compartido con el PN532 (CS separados, ambos dejan MISO en alta impedancia con CS alto). El PN532 usa LSB primero y el W5500 MSB primero; cada driver fija su configuración en su propia transacción SPI.
- RJ45 con magnéticos y LEDs integrados **HanRun HR911105A** (LCSC C12074, ángulo recto, THT) [S5]. Montado en la **cara trasera** de la placa principal, boca hacia abajo, dentro de la cámara de cables (ver §6).
- Variante PoE: requiere un magjack con tomas centrales del lado línea (familia “PoE” de HanRun/Würth/Bel, a seleccionar) — el HR911105A **no** las expone.

### 3.3 NFC: **NXP PN532** (PN5321A3HN/C106, HVQFN-40, 6×6 mm) — Rev. A2
- **Cambio Rev. A2 (decisión del usuario, 2026-12-15):** se reemplaza el PN512 por el **PN532**, el mismo chip del módulo del prototipo. Así **el firmware del prototipo pasa sin cambios** (librería `Adafruit_PN532`/`PN532` y comandos `InListPassiveTarget`/`InDataExchange`). Además, el PN532 trae resuelto ISO14443-4, que es lo que necesitan las tarjetas **MIFARE DESFire** del sistema de acreditaciones. Con el PN512, el firmware tendría que implementar esa pila (NXP NFC Reader Library).
- Lector/escritor ISO14443A/B, MIFARE, FeliCa, NFCIP-1 con microcontrolador 80C51 interno [S6].
- **Interfaz SPI modo 0, LSB primero, ≤ 5 MHz.** El host se selecciona por hardware: **I0 = GND, I1 = DVDD → SPI** (pines 16 y 17, conexión directa, sin resistencias) [S6b].
- Señales: NSS = SPI_CS_NFC (GPIO15), IRQ (P70_IRQ) = NFC_IRQ (GPIO13), RSTPD_N = RESET (EN). H_REQ no se usa: va a GND según la hoja de datos.
- Alimentación: VBAT y PVDD a 3,3 V. El LDO interno genera DVDD, AVDD y TVDD, que llevan desacople externo según la nota de aplicación PN532C106. Cristal de 27,12 MHz.
- Antena impresa rectangular **36 × 36 mm, 3 vueltas, pista 0,5 mm / separación 0,5 mm**, en la cara frontal de la placa frontal, sin plano de masa adentro ni a < 2 mm. Red de antena:
  - filtro EMC (L0 = 560 nH, C0);
  - adaptación serie/paralelo (C1, C2);
  - R de amortiguamiento (Q ≈ 20–35);
  - RX con R/C hacia VMID, según la nota de aplicación PN532C106 (AN10609).
  - Los valores del esquemático son de partida; **se sintonizan con VNA** (ver §9).
- Como la placa principal queda 7 mm detrás de la antena, se agrega una **lámina de ferrita de 40×40×0,2 mm** pegada detrás de la antena (cara trasera de la placa frontal).
- **Riesgo:** algunos distribuidores listan el PN5321A3HN/C106 como **NRND** (no recomendado para diseños nuevos). Hay stock amplio y es muy usado, pero conviene comprar el lote de producción con tiempo. La alternativa de largo plazo es el PN5180 o el PN7160, que obligan a cambiar el driver.
### 3.4 Audio SIP (faltaba en el diagrama)
- **Micrófono I²S TDK ICS-43434** (3,50 × 2,65 × 0,98 mm, puerto inferior) [S7]. Va en la cara trasera de la placa frontal con agujero de Ø0,8 mm en la PCB y Ø1,0 mm en el frente. **Atención:** el ICS-43434 solo trabaja con fs entre ~23 y 51,6 kHz → se captura a **32 kHz** (o 48 kHz) y se re-muestrea a 8 kHz (G.711) o 16 kHz (G.722) en firmware.
- **Amplificador I²S clase D MAX98357A** (TQFN-16 3×3 mm), alimentado a 5 V. Comparte BCLK/LRCLK con el micrófono (I2S0 full-duplex del ESP32: TX y RX con el mismo reloj). Pin SD_MODE manejado por GPIO2 (apagado al arrancar = sin “pop”).
- **Parlante 20 mm, 8 Ω, 1 W, 5 mm de alto** (PUI Audio AS02008MR-2-LWC30 o equivalente) [S8], alojado en el frente de la carcasa, debajo de la placa frontal. Micrófono arriba y parlante abajo: máxima distancia (~125 mm) para ayudar al AEC.

### 3.5 Pantalla: **OLED 0,96" 128×64 SSD1306, I²C**
- Panel sin placa (COG + FPC 30 pines): 26,70 × 19,26 × 1,45 mm, área activa 21,74 × 10,86 mm [S9]. El módulo de 0,91" (128×32, 30,0 × 11,5 mm) es más ancho y muestra la mitad de líneas; como el ancho es la cota crítica (43 mm de PCB) y la altura sobra, **conviene el de 0,96"**: 4–8 líneas de texto (hora, estado de puerta, nombre del usuario, “llamando…”).
- La FPC pasa por una ranura de 17 × 1,2 mm de la placa frontal y entra en un conector ZIF en la cara trasera.

### 3.6 E/S
- **3 entradas optoacopladas** LTV-357T (SOP-4). Contacto seco a GND de bornera; el LED del opto se alimenta de VIN por 2,2 kΩ (≈5 mA). Protegen la lógica de transitorios del cableado, pero **no hay aislamiento galvánico real** (el GND es común con la alimentación). Si se necesita aislamiento real: DC/DC aislado B0505S (no entra cómodo; pendiente).
- **1 relé de señal Omron G6K-2F-Y DC5** (10 × 6,5 × 5,2 mm, 1 A, SMD) [S10], contacto seco NO/COM/NC (un polo del DPDT; el otro en paralelo para repartir corriente — opcional). Driver NPN MMBT3904 + diodo 1N4148W. Para cerraduras de 12 V/>1 A usar relé externo.
- **Borneras enchufables 3,5 mm, entrada vertical** (Degson/Kefa 15EDGVC-3.5 + ficha 15EDGK-3.5): J2 6 polos (+12V, GND, IN1, IN2, IN3, GND) y J3 3 polos (NO, COM, NC). 2,54 mm no se recomienda para cables de instalación (0,5–1,0 mm²).
- **2 pulsadores** SMD de bajo perfil 5,1×5,1×1,5 mm con tecla plástica: LLAMADA (Ø14 mm) y FUNCIÓN (Ø8 mm).
- **LED de estado RGB** WS2812B-2020 (1 solo GPIO) con buffer 74AHCT1G125 a 5 V y guía de luz.
- **Tamper**: pulsador THT 6×6 mm de 13 mm de alto en la cara trasera de la placa principal (llega a Z = 4,5). La placa de pared tiene una **pestaña plegada 3,5 mm hacia adentro** en esa posición que pasa por un agujero Ø8 de la tapa trasera y aprieta el pulsador (carrera 0,5 mm). Al despegar el equipo de la pared se abre.

### 3.7 Alimentación
- Entrada 12 V (9–15 V): **PTC 1812 0,5 A** → **Schottky SS34** (polaridad) → **TVS SMBJ15A** → buck **TI TPS62933** (3,8–30 V, 3 A, SOT-583) a **5 V** → buck **TI TLV62569** (2,5–5,5 V, 2 A, SOT-23-5) a **3,3 V**.
- PoE opcional (DNP): **Silvertel Ag9905MT** (802.3af, salida 5 V/9 W, ~21 × 14 × 13 mm) [S11], cara trasera de la principal, entra en el riel de 5 V por Schottky SS34. Con PoE solo, el riel queda en ≈4,6 V (suficiente para relé, amplificador y TLV62569).
- Se eligió doble buck (y no LDO 5→3,3 V) porque a 400 mA un LDO disiparía ~0,7 W dentro de una caja cerrada de 25 cm³.

## 4. Asignación de pines del ESP32 (idéntica en prototipo y final)

| GPIO | Señal | Dir. | Notas / strapping |
|---|---|---|---|
| 0 | BTN_FUNC | In | Strap BOOT. Pull-up 10 k. Mantener apretado al encender = modo descarga (útil para servicio). En DevKit es el botón BOOT. |
| 1 | U0TXD | Out | Programación/log (pads J7) |
| 2 | AMP_SD (MAX98357A SD_MODE) | Out | Strap: debe estar bajo/flotante para descargar → pull-down 100 k (amplificador apagado al arrancar). |
| 3 | U0RXD | In | Programación (pads J7) |
| 4 | W5500_INT | In | Pull-up 10 k |
| 5 | SPI_CS_W5500 | Out | Strap (alto en boot) → pull-up 10 k, compatible con CS inactivo alto |
| 6–11 | Flash SPI | — | **No usar** |
| 12 | RELAY | Out | Strap MTDI (debe estar BAJO en boot) → pull-down 10 k (relé apagado al arrancar). Recomendado además: `espefuse.py set_flash_voltage 3.3V` para anular el strap. |
| 13 | NFC_IRQ (PN532 P70_IRQ) | In | Pull-up 10 k. Activo bajo |
| 14 | LED_DATA (WS2812) | Out | Emite PWM breve en boot: irrelevante para el LED |
| 15 | SPI_CS_NFC (PN532 NSS) | Out | Strap MTDO (alto = log de boot) → pull-up 10 k |
| 16, 17 | — | — | **Reservados PSRAM (WROVER-E)**. No usar tampoco en el prototipo. |
| 18 | SPI_SCK | Out | VSPI |
| 19 | SPI_MISO | In | VSPI |
| 21 | I2C_SDA (OLED) | I/O | Pull-up 4,7 k |
| 22 | I2C_SCL (OLED) | Out | Pull-up 4,7 k |
| 23 | SPI_MOSI | Out | VSPI |
| 25 | I2S_WS (LRCLK) | Out | Compartido mic + amp |
| 26 | I2S_BCLK | Out | Compartido mic + amp |
| 27 | I2S_DOUT → MAX98357A DIN | Out | |
| 32 | I2S_DIN ← ICS-43434 SD | In | Pull-down 100 k (recomendación TDK) |
| 33 | BTN_CALL | In | Pull-up 10 k + 100 nF |
| 34 | IN1 (opto) | In | Solo entrada, sin pull interno → pull-up 10 k externo |
| 35 | IN2 (opto) | In | idem |
| 36 (VP) | IN3 (opto) | In | idem |
| 39 (VN) | TAMPER | In | idem. Errata ESP32 3.11: posible pulso espurio si se usa ADC/Wi-Fi sleep → debounce por software |
| EN | RESET | — | RC 10 k / 1 µF. **W5500 RSTn y PN532 RSTPD_N van conectados a EN** (se resetean con el ESP32; reset por software vía SPI). Ahorra 2 GPIO. |

Pines libres: ninguno (solo 16/17 reservados). Si en el futuro hace falta un GPIO, el primer candidato es polling del W5500 (ESP-IDF ≥ 5.1 soporta `int_gpio_num = -1`) para liberar GPIO4.

### 4.1 Conector placa-a-placa J5 (principal, hembra SMD 2×10 1,27 mm) ↔ J10 (frontal, macho SMD 2×10 1,27 mm)

| Pin | Señal | Pin | Señal |
|---|---|---|---|
| 1 | +3V3 | 2 | +5V |
| 3 | GND | 4 | GND |
| 5 | SPI_SCK | 6 | SPI_MOSI |
| 7 | SPI_MISO | 8 | SPI_CS_NFC |
| 9 | NFC_IRQ | 10 | RESET (EN) |
| 11 | I2C_SDA | 12 | I2C_SCL |
| 13 | I2S_BCLK | 14 | I2S_WS |
| 15 | I2S_DIN (mic) | 16 | LED_DATA (5 V, ya bufferizado) |
| 17 | BTN_CALL | 18 | BTN_FUNC |
| 19 | GND | 20 | GND |

### 4.2 Prototipo (DevKit con pines soldados + módulos)
Hardware del prototipo: **ESP32 DevKit V1 de 30 pines** (ESP-WROOM-32), **módulo NFC PN532 V3** en SPI (DIP: 1=OFF, 2=ON; CS en GPIO15, IRQ en GPIO13), **OLED 0,96" I²C de 4 pines** (SDA D21, SCL D22) y un **parlante chico de 8 Ω** en el MAX98357A. El mapa de pines es el mismo. GPIO0 no sale al header del DevKit V1, así que FUNCIÓN es el botón BOOT de la placa. Desde la Rev. A2 la placa final también usa PN532, así que el driver NFC es el mismo. Se arma **solo con módulos y componentes THT en dos tiras de placa perforada de 43 mm de ancho** (principal 17×59 y frontal 17×46 agujeros, cortadas de una de 9×15 cm y unidas por cable plano 2×10, igual que el B2B) (reguladores Recom R-78E5.0/R-78E3.3, PC817 DIP-4, módulo de relé, LED WS2812D-F5 de 5 mm). Plano, cableado, orden de armado y sketch de prueba: **[EPSILON1-prototipo.md](EPSILON1-prototipo.md)**.

## 5. Presupuesto de consumo

| Bloque | Riel | Típico (mA) | Pico (mA) |
|---|---|---|---|
| ESP32-WROVER-E (CPU 240 MHz, sin Wi-Fi) | 3,3 V | 60 | 120 (Wi-Fi TX: 380) |
| PSRAM | 3,3 V | 5 | 25 |
| W5500 (100BASE-TX) | 3,3 V | 132 | 140 |
| PN532 (campo RF encendido, polling) | 3,3 V | 40 | 150 |
| OLED 0,96" (50 % píxeles) | 3,3 V | 12 | 25 |
| ICS-43434 | 3,3 V | 0,5 | 0,5 |
| Optos + pull-ups (lado lógico) | 3,3 V | 1 | 3 |
| **Subtotal 3,3 V** |  | **≈250** | **≈465** (≈840 con Wi-Fi) |
| → reflejado en 5 V (η ≈ 90 %) | 5 V | 183 | 341 |
| MAX98357A + parlante 8 Ω (0,5 W voz) | 5 V | 20 (mudo) | 150 |
| Relé G6K 5 V (bobina 237 Ω) | 5 V | 0 | 21 |
| LED WS2812B-2020 (blanco pleno) | 5 V | 5 | 36 |
| **Total 5 V** |  | **≈208** | **≈548** |
| → entrada 12 V (η ≈ 88 %) | 12 V | **≈100 mA (1,2 W)** | **≈260 mA (3,1 W)** |
| Entradas optoacopladas (lado campo, 3 cerradas) | 12 V | 0 | 15 |

Fuente recomendada: 12 V / 0,5 A mínimo por lector. PoE 802.3af clase 0 (12,95 W en el PD): sobra margen.

## 6. Mecánica

### 6.1 Sistema de coordenadas
X = ancho (0 a 48, desde la izquierda mirando el frente), Y = alto (0 arriba a 150 abajo), Z = profundidad (0 = pared, 32 = cara frontal).

### 6.2 Apilado en profundidad (Z)

| Z (mm) | Capa |
|---|---|
| 0,0 – 1,5 | Placa de pared, acero inox 1,5 mm (queda dentro de un faldón del cuerpo que baja hasta Z = 0; la tapa trasera va por delante) |
| 1,5 – 3,5 | Tapa trasera (2,0 mm) con ventana de cables 38 × 44 mm (X 5–43, Y 98–142), alineada con la ventana de la placa de pared |
| 3,5 – 17,5 | Zona trasera de componentes (14,0 mm): RJ45 (≈13,5), PoE Ag9905MT (≈13), borneras verticales, tamper |
| 17,5 – 19,1 | **Placa principal** 1,6 mm (4 capas) |
| 19,1 – 26,1 | Zona entre placas 7,0 mm (componentes ≤ 6,0 mm; ≤ 5,0 mm bajo el parlante) + conector 2×10 1,27 mm |
| 26,1 – 27,7 | **Placa frontal** 1,6 mm (2 capas) |
| 27,7 – 30,0 | Zona frontal 2,3 mm: OLED 1,45 + espuma 0,5; pulsadores 1,5 mm |
| 30,0 – 32,0 | Frente de la carcasa 2,0 mm |
| **32,0** | **Profundidad total** (límite 37) |

### 6.3 Carcasa (planta)
- Exterior **48,0 × 150,0 mm**, radio de esquinas verticales 4 mm, chaflán frontal 1 mm. Pared lateral 2,0 mm → interior 44,0 × 146,0 mm.
- Dos piezas plásticas (PC/ABS V-0, UV) + placa de pared metálica: **cuerpo** (frente + laterales) y **tapa trasera** atornillada al cuerpo con 2 tornillos M2,5 ocultos.
- Montaje: la placa de pared se atornilla a la pared/caja de embutir (2 × Ø4,2 mm en X = 24, Y = 30 y Y = 90: 60 mm entre centros, compatibles con caja de embutir de 60 mm; ventana de cables 38 × 44 mm en X 5–43, Y 98–142) y tiene 2 ganchos arriba. El equipo se cuelga de los ganchos y se fija con **1 tornillo anti-vandálico M3 Torx con pin** desde la cara inferior (X = 24, Z = 9), que rosca en una pestaña doblada de la placa de pared.

### 6.4 Placas (coordenadas de placa: origen en la esquina superior izquierda de cada placa)
Ambas placas miden 43,0 mm de ancho y están ubicadas en X = 2,5 – 45,5 y con su borde superior en Y = 6,0 de la carcasa.

**Placa principal 43,0 × 128,0 mm** (Y carcasa 6 – 134). Agujeros de montaje Ø2,7 (M2,5) en **A (39,5; 3,5), B (3,5; 85,0), C (40,0; 100,0), D (14,5; 124,5)** — ubicados donde no hay componentes en ninguna cara (Rev. A1: los de las esquinas caían sobre el ESP32, J3 y el RJ45). A–D llevan separador M2,5×14 a la tapa trasera; A, B y C además llevan separador M2,5×7 hacia la frontal (se usan separadores macho-hembra que atraviesan la principal).

| Ref | Componente | Cara | Centro (x; y) | Tamaño / rotación |
|---|---|---|---|---|
| U1 | ESP32-WROVER-E | Frontal (top) | (11,0; 16,6) | 18,0 × 31,4, antena hacia arriba (y=0,9). Keep-out de cobre y ≤ 7 en ambas caras bajo la antena |
| U2 | W5500 | Top | (31,0; 20,0) | LQFP-48 7×7 |
| Y1 | 25 MHz | Top | (38,5; 12,0) | 3,2 × 2,5 |
| U3 / L1 | TPS62933 / 4,7 µH 4×4 | Top | (28,0; 42,0) / (36,0; 42,0) | |
| U4 / L2 | TLV62569 / 2,2 µH 2520 | Top | (28,0; 52,0) / (34,0; 52,0) | |
| F1, D1, D2 | PTC 1812, SMBJ15A, SS34 | Top | (8; 42), (8; 50), (16; 50) | |
| D3 | SS34 (OR PoE) | Top | (16; 58) | |
| U6–U8 | LTV-357T ×3 | Top | (6; 78), (13; 78), (20; 78) | SOP-4 rot. 90° |
| K1 | G6K-2F-Y DC5 | Top | (33,0; 82,0) | 10 × 6,5 × 5,2 |
| Q1, D4 | MMBT3904, 1N4148W | Top | (33; 72), (38; 72) | |
| J5 | Conector 2×10 1,27 mm hembra SMD | Top | (21,5; 101,0) | eje largo en X |
| U5 | MAX98357A | Top | (33,0; 116,0) | TQFN-16 3×3 |
| J6 | JST SH 2 p (parlante) | Top | (39,0; 122,0) | |
| U9 | 74AHCT1G125 | Top | (12,0; 112,0) | SOT-23-5 |
| J1 | RJ45 HR911105A | **Trasera (bottom)** | (34,5; 118,4) | ≈15,9 × 21,3 × 13,5, boca hacia abajo (+y), 1 mm sobresaliente del borde |
| PS1 | Ag9905MT (DNP) | Bottom | (17,5; 98,5) | ≈14 (X) × 21 (Y) × 13: lado largo vertical, ocupa x 10,5–24,5, y 88–109 |
| J2 | Bornera 6 p 3,5 mm vertical | Bottom | (5,5; 101,0) | eje largo en Y |
| J3 | Bornera 3 p 3,5 mm vertical | Bottom | (5,5; 119,0) | eje largo en Y |
| SW3 | Tamper 6×6 h=13 | Bottom | (34,0; 60,0) | |
| J7 | Pads UART 1×6 1,27 mm | Bottom | (30,0; 40,0) | EN, IO0, TX, RX, 3V3, GND |

**Placa frontal 43,0 × 108,0 mm** (Y carcasa 6 – 114). Agujeros Ø2,7 en **A (39,5; 3,5), B (3,5; 85,0), C (40,0; 100,0)** (mismas posiciones que en la principal; apoyo en 3 puntos + conector J10). Separadores hexagonales M2,5 × 7 mm a la principal.

| Ref | Componente | Cara | Centro (x; y) | Tamaño |
|---|---|---|---|---|
| DS1 | OLED 0,96" panel | Frontal | (21,5; 12,6) | 26,70 × 19,26 × 1,45 |
| — | Ranura FPC | — | (21,5; 23,8) | 17,0 × 1,2 |
| J11 | ZIF FPC 30 p 0,5 mm | Trasera | (21,5; 27,5) | ≈18 × 4 |
| MK1 | ICS-43434 | Trasera | (4,0; 12,0) | agujero de sonido Ø0,8 pasante |
| D10 | WS2812B-2020 | Frontal | (21,5; 27,5) | 2,0 × 2,0 |
| ANT | Antena NFC impresa | Frontal | (21,5; 50,0) | 36 × 36 (x 3,5–39,5; y 32–68) |
| — | Ferrita 40×40×0,2 | Trasera | (21,5; 50,0) | sin componentes detrás de la antena |
| U10 | PN532 (PN5321A3HN/C106) | Trasera | (14,0; 76,0) | HVQFN-40 6×6 |
| Y10 | 27,12 MHz | Trasera | (6,0; 76,0) | 3,2 × 2,5 |
| L10, L11, C10–C17, R10–R11 | Filtro EMC + adaptación | Trasera | zona x 20–40, y 70–74 | 0402/0603 |
| SW1 | Pulsador LLAMADA | Frontal | (21,5; 82,0) | 5,1 × 5,1 × 1,5, tecla Ø14 |
| SW2 | Pulsador FUNCIÓN | Frontal | (21,5; 96,0) | 5,1 × 5,1 × 1,5, tecla Ø8 |
| J10 | Conector 2×10 1,27 mm macho SMD | Trasera | (21,5; 101,0) | |

### 6.5 Aberturas del frente (coordenadas de carcasa)
- Ventana OLED (área activa + 1 mm): 23,7 × 12,9 mm centrada en (24,0; 18,6), con rebaje interior para un vidrio/acrílico de 0,8 mm.
- Guía de luz LED Ø3 en (24,0; 33,5).
- Zona de lectura NFC: marca en bajorrelieve 0,3 mm, cuadrado redondeado 34 × 34 mm centrado en (24,0; 56,0) con ícono de “ondas”.
- Tecla LLAMADA Ø14 en (24,0; 88,0); tecla FUNCIÓN Ø8 en (24,0; 102,0).
- Micrófono Ø1,0 en (6,5; 18,0) (a la izquierda del OLED).
- Rejilla de parlante: 7 ranuras 1,2 × 14 mm en un círculo de Ø18 centrado en (24,0; 129,0). Parlante Ø20 × 5 alojado en un anillo de Ø20,4 del frente (Z 25 – 30).
- Cara inferior: agujero del tornillo anti-vandálico Ø3,4 en X = 24, Z = 9.

## 7. Reglas de diseño PCB (JLCPCB/PCBWay estándar)
- Principal: 4 capas (Señal / GND / PWR / Señal), 1,6 mm, cobre 1 oz. Frontal: 2 capas, 1,6 mm (antena en capa F.Cu, sin plano debajo).
- Pista/espacio mínimos 0,15/0,15 mm; vía 0,3/0,6 mm; anillo ≥ 0,15 mm; borde a cobre ≥ 0,3 mm.
- Pistas de 12 V / 5 V ≥ 0,5 mm; relé y bornera ≥ 1,0 mm; separación contacto relé–lógica ≥ 2,0 mm.
- Pares Ethernet TX±/RX± diferenciales 100 Ω, cortos, sin vías, y sin plano bajo el lado línea del magjack.
- Antena NFC: cobre exclusivo; keep-out de pour 2 mm.

## 8. Fuentes
- [S1] SecurityInformed — Suprema BioEntry Plus, ficha técnica: https://www.securityinformed.com/suprema-bioentry-plus-technical-details.html
- [S2] Suprema — BioEntry R2 product specifications: https://docs.supremainc.com/en/device/bioentry_r2/product-specifications
- [S3] Espressif — ESP32-WROOM-32E datasheet: https://www.espressif.com/sites/default/files/documentation/esp32-wroom-32e_esp32-wroom-32ue_datasheet_en.pdf
- [S4] Espressif — ESP32-WROVER-E datasheet: https://www.espressif.com/sites/default/files/documentation/esp32-wrover-e_esp32-wrover-ie_datasheet_en.pdf
- [S5] LCSC — HanRun HR911105A (C12074): https://lcsc.com/product-detail/Ethernet-Connectors-Modular-Connectors-RJ45-RJ11_HANRUN-Zhongshan-HanRun-Elec-HR911105A_C12074.html
- [S6] NXP — PN532/C1 datasheet: https://nxp.com/docs/en/nxp/data-sheets/PN532_C1.pdf ; producto PN5321A3HN: https://nxp.com/part/PN5321A3HN
- [S6b] NXP — PN532C106 Application Note (selección de interfaz I0/I1, SPI modo 0): https://community.nxp.com:443/pwmxy87654/attachments/pwmxy87654/nfc/4394/1/PN532C106_Application+Note_v1.2.pdf
- [S7] TDK InvenSense — ICS-43434 datasheet DS-000069 v1.2: https://cdn.sparkfun.com/assets/a/9/c/9/1/DS-000069-ICS-43434-v1.2.pdf ; LCSC C5656610: https://www.lcsc.com/product-detail/C5656610.html
- [S8] RS — PUI Audio 1 W 20 mm × 5 mm: https://uk.rs-online.com/web/p/miniature-speakers/0807259
- [S9] BuyDisplay — OLED 0,96" 128×64 SSD1306 FPC: https://www.buydisplay.com/128x64-oled-i2c-0-96-display-white-color-connector-fpc-ssd1306 ; Focus LCDs O12864A-GLB-YW3: https://focuslcds.com/wp-content/uploads/Specs/O12864A-GLB-YW3_Spec.pdf
- [S10] Omron — G6K: https://components.omron.com/eu-en/products/relays/G6K
- [S11] Silvertel Ag9900 datasheet (familia, 14×21×13 mm): https://cdn.sparkfun.com/assets/6/9/b/9/7/Ag9900M-datasheet-ultra-miniature-isolated-Power-over-Ethernet-POE-module.pdf ; Symmetry AG9905-MT: https://symmetryelectronics.com/products/silvertel/ag9905-mt

Tornillería: ~18 tornillos M2,5 (separadores + unión tapa-cuerpo; los de la tapa avellanados, cabeza ≤1,2 mm).

Medidas **no verificadas numéricamente** (el texto de los datasheets no estaba disponible; tomar del plano del fabricante antes de cerrar el ruteo): alto exacto del HR911105A (~13,5 mm), alto del Ag9905MT (13–14,3 mm según fuente), pinout HVQFN-40 del PN532, paso de la FPC del OLED (0,5 vs 0,7 mm según proveedor).

## 9. Pendientes y riesgos
1. **Sintonía de antena NFC**: los valores de C1/C2/C0 son de partida; hay que medir con VNA (objetivo 13,56 MHz, Q 20–35) con la carcasa y la placa principal montadas, y probar con/sin ferrita. Riesgo de alcance < 3 cm por la masa de la principal a 7 mm.
2. **Alturas críticas de la cara trasera** (RJ45 y PoE vs zona de 14 mm) — verificar en planos de fabricante.
3. **Cable Ethernet en la cámara inferior**: la ficha RJ45 entra de abajo hacia arriba con la boca del jack en Y≈134 de la carcasa; entre la boca (Y≈135) y la pared interior (Y=148) quedan solo ~13 mm: **un patch cord recto no entra**. Usar patch cord con ficha acodada a 90° (hacia atrás) que sale directo por la ventana trasera, o en Rev. B reemplazar J1 por un magjack vertical (entrada desde la pared) en la cara trasera. Verificar con una impresión de prueba.
4. **Strapping GPIO12** — quemar eFuse de tensión de flash en producción.
5. **Aislamiento real de entradas**: no lo hay (GND común).
6. **Térmico**: ~1,1 W típico en caja cerrada, sin ventilación → ΔT estimado 10–15 °C; medir.
7. **Eco acústico** en SIP: AEC por software (ESP-ADF/esp-sr); sellar el micrófono con junta para que no capte el parlante por dentro de la caja.
8. **Certificaciones**: CE/FCC (radiado 13,56 MHz y Wi-Fi; el módulo ESP32 tiene precertificación pero el producto final no), IP (si es exterior: IP65 requiere juntas y membrana acústica), IK (vandalismo), seguridad eléctrica PoE (aislamiento 1500 V).
9. **PoE**: necesita otro magjack con tomas centrales; el módulo es opcional y caro (~USD 12).
