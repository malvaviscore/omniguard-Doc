# EPSILON 1 — Lista de conexiones de las placas perforadas (generada)

Generada por `tools/generar_perforada.py` (no editar a mano). Coordenadas (columna, fila) del plano `EPSILON1-perforada.svg`, vistas desde el lado componentes de cada tira. Cada fila es una red: uní todos los puntos con cable o puentes de estaño. Para GND, +5V y +3V3 conviene tender un bus (cable desnudo) a lo largo de la tira y derivar de ahí.

## Cable plano 2×10 (J4 en la principal ↔ J5 en la frontal, pin n con pin n)

| Pin | Red | Pin | Red |
|---|---|---|---|
| 1 | `+5V` | 2 | `GND` |
| 3 | `+3V3` | 4 | `GND` |
| 5 | `SPI_SCK` | 6 | `SPI_MISO` |
| 7 | `SPI_MOSI` | 8 | `SPI_CS_NFC` |
| 9 | `NFC_IRQ` | 10 | `GND` |
| 11 | `I2C_SDA` | 12 | `I2C_SCL` |
| 13 | `I2S_WS` | 14 | `I2S_BCLK` |
| 15 | `I2S_DOUT` | 16 | `I2S_DIN` |
| 17 | `AMP_SD` | 18 | `LED_DATA` |
| 19 | `BTN_CALL` | 20 | `TAMPER` |

## Placa PRINCIPAL (17 × 59 agujeros)

| Red | Puntos a unir | Cant. |
|---|---|---|
| `+12V_IN` | F1.1 (12,50); J2.+12V (10,57); J1.+ (14,58) | 3 |
| `VIN_P` | R13.1 (1,27); R14.1 (1,32); R15.1 (1,40); PS1.Vin (2,51); PS2.Vin (7,51); C1.+ (1,53); C3.+ (6,53); D2.K (16,52); D1.K (12,54) | 9 |
| `+5V` | U1.VIN (14,3); J4.1 (4,23); K1.DC+ (16,42); PS1.Vout (4,51); C2.+ (4,53) | 5 |
| `+3V3` | R26.1 (6,5); R24.1 (8,5); R23.1 (10,5); J4.3 (5,23); U2.3V3 (16,30); R16.1 (6,27); R17.1 (6,32); R18.1 (6,40); PS2.Vout (9,51); C4.+ (9,53) | 10 |
| `GND` | U1.GND (4,4); U1.GND (14,4); R20.2 (12,12); J4.2 (4,24); J4.4 (5,24); J4.10 (8,24); U2.GND (16,31); K1.DC- (16,43); U6.3 E (9,29); C26.2 (10,30); U7.3 E (9,34); C27.2 (10,35); U8.3 E (9,42); C28.2 (10,43); PS1.GND (3,51); PS2.GND (8,51); C1.- (2,53); C2.- (5,53); C3.- (7,53); C4.- (10,53); D1.A (16,54); J3.GND (7,57); J2.GND (12,57); J1.- (16,58) | 24 |
| `AMP_SD` | U1.D2 (4,6); J4.17 (12,23) | 2 |
| `BTN_CALL` | U1.D33 (14,11); J4.19 (13,23) | 2 |
| `F1_OUT` | F1.2 (14,50); D2.A (12,52) | 2 |
| `I2C_SCL` | U1.D22 (4,16); J4.12 (9,24) | 2 |
| `I2C_SDA` | U1.D21 (4,13); J4.11 (9,23) | 2 |
| `I2S_BCLK` | U1.D26 (14,9); J4.14 (10,24) | 2 |
| `I2S_DIN` | U1.D32 (14,12); J4.16 (11,24) | 2 |
| `I2S_DOUT` | U1.D27 (14,8); J4.15 (11,23) | 2 |
| `I2S_WS` | U1.D25 (14,10); J4.13 (10,23) | 2 |
| `IN1` | U1.D34 (14,14); U6.4 C (9,28); R16.2 (10,27); C26.1 (10,29) | 4 |
| `IN2` | U1.D35 (14,13); U7.4 C (9,33); R17.2 (10,32); C27.1 (10,34) | 4 |
| `IN3` | U1.VP (14,16); U8.4 C (9,41); R18.2 (10,40); C28.1 (10,42) | 4 |
| `LED_DATA` | U1.D14 (14,7); J4.18 (12,24) | 2 |
| `NFC_IRQ` | U1.D13 (14,5); J4.9 (8,23) | 2 |
| `OPTO1_A` | R13.2 (4,27); D5.K (4,29); U6.1 A (6,28) | 3 |
| `OPTO2_A` | R14.2 (4,32); D6.K (4,34); U7.1 A (6,33) | 3 |
| `OPTO3_A` | R15.2 (4,40); D7.K (4,42); U8.1 A (6,41) | 3 |
| `RELAY` | U1.D12 (14,6); R20.1 (12,8); K1.IN (16,44) | 3 |
| `RESET` | U1.EN (14,17); U2.RST (16,29) | 2 |
| `SPI_CS_NFC` | U1.D15 (4,5); R26.2 (6,9); J4.8 (7,24) | 3 |
| `SPI_CS_W5500` | U1.D5 (4,10); R24.2 (8,9); U2.SCS (15,32) | 3 |
| `SPI_MISO` | U1.D19 (4,12); J4.6 (6,24); U2.MISO (15,30) | 3 |
| `SPI_MOSI` | U1.D23 (4,17); J4.7 (7,23); U2.MOSI (15,29) | 3 |
| `SPI_SCK` | U1.D18 (4,11); J4.5 (6,23); U2.SCLK (15,31) | 3 |
| `TAMPER` | U1.VN (14,15); J4.20 (13,24) | 2 |
| `TB_IN1` | D5.A (1,29); U6.2 K (6,29); J3.IN1 (1,57) | 3 |
| `TB_IN2` | D6.A (1,34); U7.2 K (6,34); J3.IN2 (3,57) | 3 |
| `TB_IN3` | D7.A (1,42); U8.2 K (6,42); J3.IN3 (5,57) | 3 |
| `W5500_INT` | U1.D4 (4,7); R23.2 (10,9); U2.INT (15,33) | 3 |

**Sin conectar (NC):** U1.RX0 (4,14); U1.TX0 (4,15); U2.5V (16,32); U2.NC (16,33); U1.RX2 (4,8); U1.TX2 (4,9); U1.3V3 (4,3)

## Placa FRONTAL (17 × 46 agujeros)

| Red | Puntos a unir | Cant. |
|---|---|---|
| `+5V` | D11.A (14,26); U5.Vin (7,39); J5.1 (8,45) | 3 |
| `+3V3` | U10.VCC (9,3); R25.1 (2,18); DS1.VCC (4,20); R30.1 (11,32); MK1.VDD (3,37); J5.3 (9,45) | 6 |
| `GND` | U10.GND (10,3); DS1.GND (5,20); D10.GND (15,20); C50.2 (16,22); SW1.3 (13,30); SW1.4 (17,30); C29.2 (14,32); MK1.L/R (2,33); MK1.GND (4,37); SW3.3 (7,36); SW3.4 (9,36); U5.GND (6,39); R22.2 (13,38); J5.2 (8,46); J5.4 (9,46); J5.10 (12,46) | 16 |
| `AMP_SD` | U5.SD (5,39); R22.1 (9,38); J5.17 (16,45) | 3 |
| `BTN_CALL` | SW1.1 (13,28); SW1.2 (17,28); C29.1 (13,32); J5.19 (17,45) | 4 |
| `I2C_SCL` | DS1.SCL (6,20); J5.12 (13,46) | 2 |
| `I2C_SDA` | DS1.SDA (7,20); J5.11 (13,45) | 2 |
| `I2S_BCLK` | MK1.SCK (4,33); U5.BCLK (2,39); J5.14 (14,46) | 3 |
| `I2S_DIN` | MK1.SD (2,37); J5.16 (15,46) | 2 |
| `I2S_DOUT` | U5.DIN (3,39); J5.15 (15,45) | 2 |
| `I2S_WS` | MK1.WS (3,33); U5.LRC (1,39); J5.13 (14,45) | 3 |
| `LED_DATA` | R50.1 (12,22); J5.18 (16,46) | 2 |
| `LED_DIN` | D10.DIN (13,20); R50.2 (12,26) | 2 |
| `LED_VDD` | D10.VDD (14,20); D11.K (14,22); C50.1 (15,22) | 3 |
| `NFC_IRQ` | U10.IRQ (11,3); R25.2 (6,18); J5.9 (12,45) | 3 |
| `SPI_CS_NFC` | U10.SS (8,3); J5.8 (11,46) | 2 |
| `SPI_MISO` | U10.MISO (6,3); J5.6 (10,46) | 2 |
| `SPI_MOSI` | U10.MOSI (7,3); J5.7 (11,45) | 2 |
| `SPI_SCK` | U10.SCK (5,3); J5.5 (10,45) | 2 |
| `TAMPER` | R30.2 (11,36); SW3.1 (7,34); SW3.2 (9,34); J5.20 (17,46) | 4 |

**Sin conectar (NC):** U10.RSTO (12,3); D10.DOUT (16,20); U5.GAIN (4,39)
