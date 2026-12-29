# -*- coding: utf-8 -*-
"""Conectividad (redes) por componente para ambos esquematicos.

Pasivos: tupla (red_pin1, red_pin2).  Diodos: (K, A).  ICs: dict nombre_de_pin -> red
(o '#<numero>' -> red).  None = no_connect.
"""

B2B = {1: '+3V3', 2: '+5V', 3: 'GND', 4: 'GND', 5: 'SPI_SCK', 6: 'SPI_MOSI', 7: 'SPI_MISO', 8: 'SPI_CS_PN512',
       9: 'PN512_IRQ', 10: 'RESET', 11: 'I2C_SDA', 12: 'I2C_SCL', 13: 'I2S_BCLK', 14: 'I2S_WS', 15: 'I2S_DIN',
       16: 'LED_DATA', 17: 'BTN_CALL', 18: 'BTN_FUNC', 19: 'GND', 20: 'GND'}
J_B2B = {'#%d' % k: v for k, v in B2B.items()}

NETS_P = {
    # ---- MCU
    'U1': {'GND': 'GND', '3V3': '+3V3', 'EN': 'RESET', 'SENSOR_VP': 'IN3', 'SENSOR_VN': 'TAMPER', 'IO34': 'IN1',
           'IO35': 'IN2', 'IO32': 'I2S_DIN', 'IO33': 'BTN_CALL', 'IO25': 'I2S_WS', 'IO26': 'I2S_BCLK',
           'IO27': 'I2S_DOUT', 'IO14': 'LED_DATA_3V3', 'IO12': 'RELAY', 'IO13': 'PN512_IRQ',
           'SD2': None, 'SD3': None, 'CMD': None, 'CLK': None, 'SD0': None, 'SD1': None,
           'IO15': 'SPI_CS_PN512', 'IO2': 'AMP_SD', 'IO0': 'BTN_FUNC', 'IO4': 'W5500_INT', 'IO16': None,
           'IO17': None, 'IO5': 'SPI_CS_W5500', 'IO18': 'SPI_SCK', 'IO19': 'SPI_MISO', 'NC': None,
           'IO21': 'I2C_SDA', 'RXD0': 'U0RXD', 'TXD0': 'U0TXD', 'IO22': 'I2C_SCL', 'IO23': 'SPI_MOSI'},
    'C1': ('+3V3', 'GND'), 'C2': ('+3V3', 'GND'),
    'R5': ('+3V3', 'RESET'), 'C13': ('RESET', 'GND'),
    'R21': ('+3V3', 'BTN_FUNC'), 'R22': ('AMP_SD', 'GND'), 'R23': ('+3V3', 'W5500_INT'),
    'R24': ('+3V3', 'SPI_CS_W5500'), 'R25': ('+3V3', 'PN512_IRQ'), 'R26': ('+3V3', 'SPI_CS_PN512'),
    'R27': ('+3V3', 'I2C_SDA'), 'R28': ('+3V3', 'I2C_SCL'), 'R29': ('+3V3', 'BTN_CALL'),
    'C29': ('BTN_CALL', 'GND'), 'R30': ('+3V3', 'TAMPER'), 'R31': ('I2S_DIN', 'GND'),
    'J7': {'EN': 'RESET', 'IO0': 'BTN_FUNC', 'TX': 'U0TXD', 'RX': 'U0RXD', '3V3': '+3V3', 'GND': 'GND'},
    # ---- Ethernet
    'U2': {'TXN': 'ETH_TXN', 'TXP': 'ETH_TXP', 'AGND': 'GND', 'AVDD': 'AVDD3V3', 'RXN': 'ETH_RXN', 'RXP': 'ETH_RXP',
           'DNC': None, 'VBG': None, 'EXRES1': 'ETH_EXRES', 'NC': None, 'SPDLED': None, 'LINKLED': 'ETH_LINKLED', 'DUPLED': None,
           'ACTLED': 'ETH_ACTLED', 'VDD': '+3V3', 'GND': 'GND', 'XI': 'ETH_XI', 'XO': 'ETH_XO',
           'SCSn': 'SPI_CS_W5500', 'SCLK': 'SPI_SCK', 'MISO': 'SPI_MISO', 'MOSI': 'SPI_MOSI', 'INTn': 'W5500_INT',
           'RSTn': 'RESET', 'RSVD': 'GND', 'PMODE0': '+3V3', 'PMODE1': '+3V3', 'PMODE2': '+3V3',
           '1V2O': 'ETH_1V2', 'TOCAP': 'ETH_TOCAP'},
    'Y1': {'XTAL1': 'ETH_XI', 'XTAL2': 'ETH_XO', 'GND': 'GND'},
    'C14': ('ETH_XI', 'GND'), 'C15': ('ETH_XO', 'GND'), 'R6': ('ETH_EXRES', 'GND'),
    'C16': ('+3V3', 'GND'), 'C17': ('+3V3', 'GND'), 'C18': ('AVDD3V3', 'GND'), 'C19': ('AVDD3V3', 'GND'),
    'C20': ('AVDD3V3', 'GND'), 'C21': ('ETH_1V2', 'GND'), 'C22': ('AVDD3V3', 'GND'), 'C23': ('ETH_TOCAP', 'GND'),
    'FB1': ('+3V3', 'AVDD3V3'),
    'R7': ('ETH_TXP', 'AVDD3V3'), 'R8': ('ETH_TXN', 'AVDD3V3'), 'R9': ('ETH_RXP', 'AVDD3V3'),
    'R10': ('ETH_RXN', 'AVDD3V3'), 'C24': ('AVDD3V3', 'GND'), 'C25': ('AVDD3V3', 'GND'),
    'R11': ('+3V3', 'ETH_LED1_A'), 'R12': ('+3V3', 'ETH_LED2_A'),
    'J1': {'TD+': 'ETH_TXP', 'TCT': 'AVDD3V3', 'TD-': 'ETH_TXN', 'RD+': 'ETH_RXP', 'RCT': 'AVDD3V3',
           'RD-': 'ETH_RXN', 'NC': None, 'GND': 'GND', 'LED1_A': 'ETH_LED1_A', 'LED1_K': 'ETH_LINKLED',
           'LED2_A': 'ETH_LED2_A', 'LED2_K': 'ETH_ACTLED', 'SH': 'GND'},
    # ---- Alimentacion
    'F1': ('+12V', 'VIN_F'), 'D2': ('VIN_PROT', 'VIN_F'), 'D1': ('VIN_PROT', 'GND'),
    'C4': ('VIN_PROT', 'GND'), 'C5': ('VIN_PROT', 'GND'),
    # RT flotante = 500 kHz; SS: la hoja TI pide >= 6,8 nF a GND (NO esta en el CSV: ver LEEME-kicad.md, hallazgos)
    'U3': {'GND': 'GND', 'SW': 'PWR5_SW', 'VIN': 'VIN_PROT', 'EN': 'VIN_PROT', 'RT': None, 'FB': 'PWR5_FB',
           'SS': None, 'BST': 'PWR5_BOOT'},
    'L1': ('PWR5_SW', '+5V'), 'C6': ('PWR5_BOOT', 'PWR5_SW'), 'R1': ('+5V', 'PWR5_FB'), 'R2': ('PWR5_FB', 'GND'),
    'C7': ('+5V', 'GND'), 'C8': ('+5V', 'GND'),
    'U4': {'EN': '+5V', 'GND': 'GND', 'SW': 'PWR33_SW', 'VIN': '+5V', 'FB': 'PWR33_FB'},
    'L2': ('PWR33_SW', '+3V3'), 'R3': ('+3V3', 'PWR33_FB'), 'R4': ('PWR33_FB', 'GND'),
    'C9': ('+5V', 'GND'), 'C10': ('+3V3', 'GND'), 'C11': ('+3V3', 'GND'),
    'D3': ('+5V', 'POE_5V'),
    # Ag9905MT (DNP): VIN+/VIN- vienen de dos puentes rectificadores (MB6S) + magjack con tomas centrales: NO
    # estan en el CSV (opcion PoE pendiente de Rev. B) -> no_connect. ADJ sin conexion = 5,0 V nominal.
    'PS1': {'+VDC': 'POE_5V', '-VDC': 'GND', 'ADJ': None, 'VIN+': None, 'VIN-': None},
    # ---- E/S
    'U6': {'ANODE': 'IN1_A', 'CATHODE': 'IN1_BORN', 'EMITTER': 'GND', 'COLLECTOR': 'IN1'},
    'U7': {'ANODE': 'IN2_A', 'CATHODE': 'IN2_BORN', 'EMITTER': 'GND', 'COLLECTOR': 'IN2'},
    'U8': {'ANODE': 'IN3_A', 'CATHODE': 'IN3_BORN', 'EMITTER': 'GND', 'COLLECTOR': 'IN3'},
    'R13': ('VIN_PROT', 'IN1_A'), 'R14': ('VIN_PROT', 'IN2_A'), 'R15': ('VIN_PROT', 'IN3_A'),
    'D5': ('IN1_A', 'IN1_BORN'), 'D6': ('IN2_A', 'IN2_BORN'), 'D7': ('IN3_A', 'IN3_BORN'),
    'R16': ('+3V3', 'IN1'), 'R17': ('+3V3', 'IN2'), 'R18': ('+3V3', 'IN3'),
    'C26': ('IN1', 'GND'), 'C27': ('IN2', 'GND'), 'C28': ('IN3', 'GND'),
    'K1': {'COIL+': '+5V', 'COIL-': 'RELAY_COIL', 'COM1': 'RELAY_COM', 'COM2': 'RELAY_COM', 'NO1': 'RELAY_NO',
           'NO2': 'RELAY_NO', 'NC1': 'RELAY_NC', 'NC2': 'RELAY_NC'},
    'Q1': {'B': 'RELAY_B', 'C': 'RELAY_COIL', 'E': 'GND'},
    'R19': ('RELAY', 'RELAY_B'), 'R20': ('RELAY', 'GND'), 'D4': ('+5V', 'RELAY_COIL'),
    'J2': {'#1': '+12V', '#2': 'GND', '#3': 'IN1_BORN', '#4': 'IN2_BORN', '#5': 'IN3_BORN', '#6': 'GND'},
    'J3': {'NO': 'RELAY_NO', 'COM': 'RELAY_COM', 'NC': 'RELAY_NC'},
    'SW3': ('TAMPER', 'GND'),
    'U9': {'OE': 'GND', 'A': 'LED_DATA_3V3', 'GND': 'GND', 'VCC': '+5V', 'Y': 'LED_DATA'},
    'C32': ('+5V', 'GND'),
    # ---- Audio
    'U5': {'DIN': 'I2S_DOUT', 'GAIN_SLOT': None, 'GND': 'GND', 'SD_MODE': 'AMP_SD', 'N.C.': None, 'VDD': '+5V',
           'OUTN': 'SPK_N', 'OUTP': 'SPK_P', 'BCLK': 'I2S_BCLK', 'LRCLK': 'I2S_WS', 'EP': 'GND'},
    'C30': ('+5V', 'GND'), 'C31': ('+5V', 'GND'),
    'J6': {'#1': 'SPK_P', '#2': 'SPK_N'},
    # ---- B2B
    'J5': J_B2B,
}

NETS_F = {
    'U10': {'I2C': 'GND', 'PVDD': '+3V3', 'DVDD': '+3V3', 'DVSS': 'GND', 'PVSS': 'GND', 'NRSTPD': 'RESET',
            'MFIN': None, 'MFOUT': None, 'SVDD': '+3V3', 'TVSS': 'GND', 'TX1': 'NFC_TX1', 'TVDD': '+3V3',
            'TX2': 'NFC_TX2', 'AVDD': '+3V3', 'VMID': 'NFC_VMID', 'RX': 'NFC_RX', 'AVSS': 'GND', 'AUX1': None,
            'AUX2': None, 'OSCIN': 'NFC_XI', 'OSCOUT': 'NFC_XO', 'IRQ': 'PN512_IRQ', 'MISO': 'SPI_MISO',
            'MOSI': 'SPI_MOSI', 'SCK': 'SPI_SCK', 'NSS': 'SPI_CS_PN512', 'D4': None, 'D5': None, 'D6': None,
            'D7': None, 'EA': 'NFC_EA', 'EP': 'GND'},
    'Y10': {'XTAL1': 'NFC_XI', 'XTAL2': 'NFC_XO', 'GND': 'GND'},
    'C40': ('NFC_XI', 'GND'), 'C41': ('NFC_XO', 'GND'),
    'C42': ('+3V3', 'GND'), 'C43': ('+3V3', 'GND'), 'C44': ('+3V3', 'GND'), 'C45': ('+3V3', 'GND'),
    'C46': ('+3V3', 'GND'),
    'L10': ('NFC_TX1', 'NFC_E1'), 'L11': ('NFC_TX2', 'NFC_E2'),
    'C47': ('NFC_E1', 'GND'), 'C48': ('NFC_E2', 'GND'),
    'C49': ('NFC_E1', 'NFC_M1'), 'C50': ('NFC_E2', 'NFC_M2'),
    'C51': ('NFC_M1', 'GND'), 'C52': ('NFC_M2', 'GND'),
    'R40': ('NFC_M1', 'ANT_A'), 'R41': ('NFC_M2', 'ANT_B'),
    'R42': ('NFC_M1', 'NFC_RX'), 'C53': ('NFC_RX', 'GND'), 'C54': ('NFC_VMID', 'GND'),
    'R44': ('+3V3', 'NFC_EA'),
    'ANT1': {'ANT+': 'ANT_A', 'ANT-': 'ANT_B'},
    'J11': {'#1': None, '#2': 'OLED_C2N', '#3': 'OLED_C2P', '#4': 'OLED_C1P', '#5': 'OLED_C1N', '#6': '+3V3',
            '#7': None, '#8': 'GND', '#9': '+3V3', '#10': 'GND', '#11': '+3V3', '#12': 'GND', '#13': 'GND',
            '#14': 'OLED_RES', '#15': 'GND', '#16': 'GND', '#17': 'GND', '#18': 'I2C_SCL', '#19': 'I2C_SDA',
            '#20': 'I2C_SDA', '#21': 'GND', '#22': 'GND', '#23': 'GND', '#24': 'GND', '#25': 'GND',
            '#26': 'OLED_IREF', '#27': 'OLED_VCOMH', '#28': 'OLED_VCC', '#29': 'GND', '#30': None},
    'C55': ('OLED_C1P', 'OLED_C1N'), 'C56': ('OLED_C2P', 'OLED_C2N'), 'C57': ('OLED_VCOMH', 'GND'),
    'C58': ('+3V3', 'GND'), 'C59': ('+3V3', 'GND'), 'R46': ('OLED_IREF', 'GND'),
    'R47': ('+3V3', 'OLED_RES'), 'C62': ('OLED_RES', 'GND'),
    'MK1': {'SCK': 'I2S_BCLK', 'WS': 'I2S_WS', 'SD': 'I2S_DIN', 'L/R': 'GND', 'VDD': '+3V3', 'GND': 'GND'},
    'C63': ('+3V3', 'GND'), 'C65': ('OLED_VCC', 'GND'),
    'D10': {'VDD': '+5V', 'DIN': 'LED_DATA', 'DOUT': None, 'GND': 'GND'},
    'C64': ('+5V', 'GND'),
    'SW1': ('BTN_CALL', 'GND'), 'SW2': ('BTN_FUNC', 'GND'),
    'J10': J_B2B,
}

SPECIAL_SYM = {
    'U1': 'ESP32_WROVER_E', 'U2': 'W5500', 'U3': 'TPS62933', 'U4': 'TLV62569', 'U5': 'MAX98357A',
    'U6': 'LTV357T', 'U7': 'LTV357T', 'U8': 'LTV357T', 'U9': '74AHCT1G125', 'U10': 'PN512',
    'MK1': 'ICS43434', 'D10': 'WS2812B_2020', 'K1': 'G6K_2F_Y', 'J1': 'HR911105A', 'J2': 'TerminalBlock_6',
    'J3': 'TerminalBlock_3', 'J5': 'Conn_2x10_B2B', 'J10': 'Conn_2x10_B2B', 'J6': 'JST_SH_2',
    'J7': 'Conn_UART_1x6', 'J11': 'FPC_30', 'PS1': 'Ag9905MT', 'ANT1': 'ANT_NFC', 'DS1': 'OLED_Panel',
    'Q1': 'Q_NPN',
}


def sym_name(ref):
    if ref in SPECIAL_SYM:
        return SPECIAL_SYM[ref]
    p = ''.join(c for c in ref if c.isalpha())
    return {'R': 'R', 'C': 'C', 'L': 'L', 'FB': 'L', 'F': 'Fuse', 'D': 'D', 'SW': 'SW_Push',
            'Y': 'Crystal_4P', 'H': 'MountingHole'}[p]


# ---- tabla de pines del ESP32 para el bloque de texto del esquematico
ESP_TABLE = [
    ('0', 'BTN_FUNC', 'In', 'STRAP BOOT. Pull-up 10k (R21). Bajo al encender = descarga'),
    ('1', 'U0TXD', 'Out', 'UART programacion/log (J7)'),
    ('2', 'AMP_SD', 'Out', 'STRAP: bajo/flotante p/ descarga. Pull-down 100k (R22)'),
    ('3', 'U0RXD', 'In', 'UART programacion (J7)'),
    ('4', 'W5500_INT', 'In', 'Pull-up 10k (R23)'),
    ('5', 'SPI_CS_W5500', 'Out', 'STRAP (alto en boot). Pull-up 10k (R24)'),
    ('6-11', '-', '-', 'Flash SPI: NO USAR'),
    ('12', 'RELAY', 'Out', 'STRAP MTDI: BAJO en boot. Pull-down 10k (R20); espefuse 3.3V'),
    ('13', 'PN512_IRQ', 'In', 'Pull-up 10k (R25)'),
    ('14', 'LED_DATA_3V3', 'Out', 'a U9 (74AHCT1G125) -> LED_DATA 5V'),
    ('15', 'SPI_CS_PN512', 'Out', 'STRAP MTDO (alto=log). Pull-up 10k (R26)'),
    ('16,17', '-', '-', 'RESERVADOS PSRAM (WROVER-E): no usar'),
    ('18', 'SPI_SCK', 'Out', 'VSPI'),
    ('19', 'SPI_MISO', 'In', 'VSPI'),
    ('21', 'I2C_SDA', 'I/O', 'Pull-up 4k7 (R27)'),
    ('22', 'I2C_SCL', 'Out', 'Pull-up 4k7 (R28)'),
    ('23', 'SPI_MOSI', 'Out', 'VSPI'),
    ('25', 'I2S_WS', 'Out', 'LRCLK compartido mic + amp'),
    ('26', 'I2S_BCLK', 'Out', 'compartido mic + amp'),
    ('27', 'I2S_DOUT', 'Out', 'a MAX98357A DIN'),
    ('32', 'I2S_DIN', 'In', 'desde ICS-43434 SD. Pull-down 100k (R31)'),
    ('33', 'BTN_CALL', 'In', 'Pull-up 10k (R29) + 100nF (C29)'),
    ('34', 'IN1', 'In', 'solo entrada; pull-up 10k externo (R16)'),
    ('35', 'IN2', 'In', 'idem (R17)'),
    ('36 VP', 'IN3', 'In', 'idem (R18)'),
    ('39 VN', 'TAMPER', 'In', 'pull-up 10k (R30); debounce por software (errata 3.11)'),
    ('EN', 'RESET', '-', 'RC 10k/1uF (R5/C13). W5500 RSTn y PN512 NRSTPD a EN'),
]
