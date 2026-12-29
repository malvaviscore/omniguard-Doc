# -*- coding: utf-8 -*-
"""Utilidades s-expression y definicion de simbolos EPSILON 1 (libreria epsilon1).

Convencion de simbolos: en la libreria Y crece hacia arriba; en la hoja hacia abajo.
Un pin en (px,py) de un simbolo sin rotar ubicado en (sx,sy) conecta en (sx+px, sy-py).
"""
import math
import uuid

NS = uuid.UUID('6f1c1e0e-5a3b-4c8e-9b1d-2f0e51a10001')
G = 1.27


def uid(*parts):
    return str(uuid.uuid5(NS, '|'.join(str(p) for p in parts)))


def n(x):
    x = round(float(x), 4)
    if x == 0:
        return '0'
    s = ('%.4f' % x).rstrip('0').rstrip('.')
    return s


def q(s):
    return '"' + str(s).replace('\\', '\\\\').replace('"', '\\"').replace('\n', '\\n') + '"'


def snap(v, g=G):
    return round(round(v / g) * g, 4)


FONT = '(effects (font (size 1.27 1.27)))'
FONT_H = '(effects (font (size 1.27 1.27)) hide)'


class Sym:
    """Simbolo: pins = lista de dict(number,name,x,y,angle,length)."""

    def __init__(self, name, ref, pins, gfx, desc='', hide_names=False, w=0.0, h=0.0):
        self.name = name
        self.ref = ref
        self.pins = pins
        self.gfx = gfx          # lista de strings s-expr (unidad _0_1)
        self.desc = desc
        self.hide_names = hide_names
        self.w = w              # semiancho cuerpo
        self.h = h              # semialto cuerpo

    def pin_by_num(self, num):
        for p in self.pins:
            if p['number'] == str(num):
                return p
        raise KeyError(num)

    def emit(self, libprefix='epsilon1:', indent='\t\t'):
        i = indent
        full = libprefix + self.name
        L = []
        L.append('%s(symbol %s' % (i, q(full)))
        if self.hide_names:
            L.append('%s\t(pin_numbers hide)' % i)
            L.append('%s\t(pin_names (offset 0) hide)' % i)
        else:
            L.append('%s\t(pin_names (offset 1.016))' % i)
        L.append('%s\t(exclude_from_sim no)' % i)
        L.append('%s\t(in_bom yes)' % i)
        L.append('%s\t(on_board yes)' % i)
        L.append('%s\t(property "Reference" %s (at 0 %s 0) %s)' % (i, q(self.ref), n(self.h + 2.54), FONT))
        L.append('%s\t(property "Value" %s (at 0 %s 0) %s)' % (i, q(self.name), n(-self.h - 2.54), FONT))
        L.append('%s\t(property "Footprint" "" (at 0 0 0) %s)' % (i, FONT_H))
        L.append('%s\t(property "Datasheet" "" (at 0 0 0) %s)' % (i, FONT_H))
        L.append('%s\t(property "Description" %s (at 0 0 0) %s)' % (i, q(self.desc), FONT_H))
        L.append('%s\t(symbol %s' % (i, q(self.name + '_0_1')))
        for g in self.gfx:
            L.append('%s\t\t%s' % (i, g))
        L.append('%s\t)' % i)
        if self.pins:
            L.append('%s\t(symbol %s' % (i, q(self.name + '_1_1')))
            for p in self.pins:
                L.append('%s\t\t(pin passive line (at %s %s %s) (length %s) (name %s %s) (number %s %s))' % (
                    i, n(p['x']), n(p['y']), n(p['angle']), n(p['length']),
                    q(p['name']), FONT, q(p['number']), FONT))
            L.append('%s\t)' % i)
        L.append('%s)' % i)
        return '\n'.join(L)


def rect(x0, y0, x1, y1, fill='background', w=0.254):
    return '(rectangle (start %s %s) (end %s %s) (stroke (width %s) (type default)) (fill (type %s)))' % (
        n(x0), n(y0), n(x1), n(y1), n(w), fill)


def poly(pts, fill='none', w=0.254):
    return '(polyline (pts %s) (stroke (width %s) (type default)) (fill (type %s)))' % (
        ' '.join('(xy %s %s)' % (n(a), n(b)) for a, b in pts), n(w), fill)


def circle(cx, cy, r, fill='none', w=0.254):
    return '(circle (center %s %s) (radius %s) (stroke (width %s) (type default)) (fill (type %s)))' % (
        n(cx), n(cy), n(r), n(w), fill)


def ic(name, ref, left, right, w=12.7, desc=''):
    """Simbolo rectangular. left/right: lista de (numero, nombre) de arriba hacia abajo."""
    rows = max(len(left), len(right), 1)
    hh = rows * G
    pins = []
    px = w / 2 + 2.54
    for i, (num, nm) in enumerate(left):
        pins.append(dict(number=str(num), name=nm, x=-px, y=(rows - 1) * G - 2.54 * i, angle=0, length=2.54))
    for i, (num, nm) in enumerate(right):
        pins.append(dict(number=str(num), name=nm, x=px, y=(rows - 1) * G - 2.54 * i, angle=180, length=2.54))
    return Sym(name, ref, pins, [rect(-w / 2, hh, w / 2, -hh)], desc, False, w / 2, hh)


def two_pin(name, ref, gfx, nm1='1', nm2='2', desc=''):
    pins = [dict(number='1', name=nm1, x=0, y=3.81, angle=270, length=1.27 if False else 1.27),
            dict(number='2', name=nm2, x=0, y=-3.81, angle=90, length=1.27)]
    return Sym(name, ref, pins, gfx, desc, True, 1.27, 2.54)


SYMS = {}


def add(s):
    SYMS[s.name] = s
    return s


# ---------------------------------------------------------------- genericos
add(two_pin('R', 'R', [rect(-1.27, 2.54, 1.27, -2.54, 'none')], desc='Resistencia'))
add(Sym('C', 'C', [dict(number='1', name='1', x=0, y=3.81, angle=270, length=3.175),
                   dict(number='2', name='2', x=0, y=-3.81, angle=90, length=3.175)],
        [poly([(-2.54, 0.635), (2.54, 0.635)], 'none', 0.508), poly([(-2.54, -0.635), (2.54, -0.635)], 'none', 0.508)],
        'Capacitor', True, 2.54, 2.54))
add(two_pin('L', 'L', [rect(-1.27, 2.54, 1.27, -2.54, 'none'),
                       poly([(-1.27, 1.27), (1.27, 1.27)], 'none'), poly([(-1.27, -1.27), (1.27, -1.27)], 'none')],
            desc='Inductor / ferrita'))
add(two_pin('Fuse', 'F', [rect(-1.27, 2.54, 1.27, -2.54, 'none'), poly([(0, 2.54), (0, -2.54)], 'none')],
            desc='Fusible reseteable PTC'))
# Diodo: pin 1 = K (arriba), pin 2 = A (abajo)
add(Sym('D', 'D', [dict(number='1', name='K', x=0, y=3.81, angle=270, length=2.54),
                   dict(number='2', name='A', x=0, y=-3.81, angle=90, length=2.54)],
        [poly([(-1.27, -1.27), (1.27, -1.27), (0, 1.27), (-1.27, -1.27)], 'outline'),
         poly([(-1.27, 1.27), (1.27, 1.27)], 'none')], 'Diodo (1=K, 2=A)', True, 1.27, 2.54))
add(two_pin('SW_Push', 'SW', [circle(0, 1.27, 0.254, 'outline'), circle(0, -1.27, 0.254, 'outline'),
                              poly([(-1.27, 0.0), (1.27, 0.0)], 'none'), poly([(0, 1.27), (0, 2.54)], 'none')],
            desc='Pulsador'))
SYMS['SW_Push'].pins[0]['length'] = 1.27
# NPN: B izquierda, C arriba, E abajo
add(Sym('Q_NPN', 'Q', [dict(number='1', name='B', x=-5.08, y=0, angle=0, length=2.54),
                       dict(number='3', name='C', x=2.54, y=5.08, angle=270, length=2.54),
                       dict(number='2', name='E', x=2.54, y=-5.08, angle=90, length=2.54)],
        [poly([(-2.54, 0), (0, 0)], 'none'), poly([(0, 1.27), (0, -1.27)], 'none', 0.508),
         poly([(0, 0.635), (2.54, 2.54)], 'none'), poly([(0, -0.635), (2.54, -2.54)], 'none'),
         circle(1.27, 0, 3.0, 'none', 0.254)], 'Transistor NPN (1=B 2=E 3=C)', False, 3.5, 5.08))
SYMS['Q_NPN'].hide_names = False

# ---------------------------------------------------------------- ICs
add(ic('ESP32_WROVER_E', 'U',
       [(1, 'GND'), (2, '3V3'), (3, 'EN'), (4, 'SENSOR_VP'), (5, 'SENSOR_VN'), (6, 'IO34'), (7, 'IO35'),
        (8, 'IO32'), (9, 'IO33'), (10, 'IO25'), (11, 'IO26'), (12, 'IO27'), (13, 'IO14'), (14, 'IO12'),
        (15, 'GND'), (16, 'IO13'), (17, 'SD2'), (18, 'SD3'), (19, 'CMD')],
       [(20, 'CLK'), (21, 'SD0'), (22, 'SD1'), (23, 'IO15'), (24, 'IO2'), (25, 'IO0'), (26, 'IO4'), (27, 'IO16'),
        (28, 'IO17'), (29, 'IO5'), (30, 'IO18'), (31, 'IO19'), (32, 'NC'), (33, 'IO21'), (34, 'RXD0'),
        (35, 'TXD0'), (36, 'IO22'), (37, 'IO23'), (38, 'GND'), (39, 'GND')],
       w=20.32, desc='Modulo ESP32-WROVER-E (39 pads)'))
# Pinouts alineados con los simbolos oficiales de KiCad 10 (y con los pads de las huellas oficiales):
# W5500 (Interface_Ethernet), MAX98357A (Audio), TPS62933 (Regulator_Switching, hoja TI SLUSEA4D),
# PN5120A0HN1 (RF_RFID), ICS-43434 (Sensor_Audio, DS-000069), WS2812B-2020 (LED), OLED-128O064D (Display_Graphic),
# Ag9905LP/Ag9900M (hoja Silvertel V2.4), RJ45_Hanrun_HR911105A (Connector), G6K-2F-Y (pads A1/11/12/14/21/22/24/A2).
add(ic('W5500', 'U',
       [(1, 'TXN'), (2, 'TXP'), (3, 'AGND'), (4, 'AVDD'), (5, 'RXN'), (6, 'RXP'), (7, 'DNC'), (8, 'AVDD'),
        (9, 'AGND'), (10, 'EXRES1'), (11, 'AVDD'), (12, 'NC'), (13, 'NC'), (14, 'AGND'), (15, 'AVDD'),
        (16, 'AGND'), (17, 'AVDD'), (18, 'VBG'), (19, 'AGND'), (20, 'TOCAP'), (21, 'AVDD'), (22, '1V2O'),
        (23, 'RSVD'), (24, 'SPDLED')],
       [(25, 'LINKLED'), (26, 'DUPLED'), (27, 'ACTLED'), (28, 'VDD'), (29, 'GND'), (30, 'XI'), (31, 'XO'),
        (32, 'SCSn'), (33, 'SCLK'), (34, 'MISO'), (35, 'MOSI'), (36, 'INTn'), (37, 'RSTn'), (38, 'RSVD'),
        (39, 'RSVD'), (40, 'RSVD'), (41, 'RSVD'), (42, 'RSVD'), (43, 'PMODE2'), (44, 'PMODE1'), (45, 'PMODE0'),
        (46, 'NC'), (47, 'NC'), (48, 'AGND')],
       w=15.24, desc='WIZnet W5500 LQFP-48 (pinout oficial KiCad)'))
add(ic('MAX98357A', 'U',
       [(1, 'DIN'), (2, 'GAIN_SLOT'), (3, 'GND'), (4, 'SD_MODE'), (5, 'N.C.'), (6, 'N.C.'), (7, 'VDD'), (8, 'VDD')],
       [(9, 'OUTP'), (10, 'OUTN'), (11, 'GND'), (12, 'N.C.'), (13, 'N.C.'), (14, 'LRCLK'), (15, 'GND'),
        (16, 'BCLK'), (17, 'EP')],
       w=12.7, desc='Amplificador I2S clase D TQFN-16 3x3 (pinout oficial KiCad)'))
add(ic('TPS62933', 'U',
       [(1, 'RT'), (2, 'EN'), (3, 'VIN'), (4, 'GND')],
       [(5, 'SW'), (6, 'BST'), (7, 'SS'), (8, 'FB')], w=10.16,
       desc='Buck 3.8-30V 3A SOT-583-8 (pinout TI SLUSEA4D; SS necesita cap >= 6.8 nF, ver LEEME)'))
add(ic('TLV62569', 'U',
       [(1, 'EN'), (2, 'GND'), (3, 'SW')], [(4, 'VIN'), (5, 'FB')], w=10.16, desc='Buck 2A SOT-23-5'))
add(ic('PN512', 'U',
       [(1, 'I2C'), (2, 'PVDD'), (3, 'DVDD'), (4, 'DVSS'), (5, 'PVSS'), (6, 'NRSTPD'), (7, 'MFIN'), (8, 'MFOUT'),
        (9, 'SVDD'), (10, 'TVSS'), (11, 'TX1'), (12, 'TVDD'), (13, 'TX2'), (14, 'TVSS'), (15, 'AVDD'),
        (16, 'VMID')],
       [(17, 'RX'), (18, 'AVSS'), (19, 'AUX1'), (20, 'AUX2'), (21, 'OSCIN'), (22, 'OSCOUT'), (23, 'IRQ'),
        (24, 'NSS'), (25, 'MISO'), (26, 'MOSI'), (27, 'SCK'), (28, 'D4'), (29, 'D5'), (30, 'D6'), (31, 'D7'),
        (32, 'EA'), (33, 'EP')],
       w=12.7, desc='NXP PN512 HVQFN-32 (numeracion KiCad PN5120A0HN1: 24 ALE=NSS, 25..27 D1..D3=MISO/MOSI/SCK; VERIFICAR modo SPI en datasheet NXP)'))
add(ic('ICS43434', 'MK',
       [(1, 'WS'), (2, 'L/R'), (3, 'GND')], [(4, 'SCK'), (5, 'VDD'), (6, 'SD')], w=10.16,
       desc='Microfono MEMS I2S ICS-43434 (pinout hoja DS-000069: 1 WS, 2 L/R, 3 GND, 4 SCK, 5 VDD, 6 SD)'))
add(ic('WS2812B_2020', 'D',
       [(4, 'VDD'), (3, 'DIN')], [(1, 'DOUT'), (2, 'GND')], w=10.16, desc='LED RGB direccionable 2020 (1 DOUT, 2 VSS, 3 DIN, 4 VDD)'))
add(ic('74AHCT1G125', 'U',
       [(1, 'OE'), (2, 'A'), (3, 'GND')], [(5, 'VCC'), (4, 'Y')], w=10.16, desc='Buffer con OE activo bajo'))
add(ic('LTV357T', 'U',
       [(1, 'ANODE'), (2, 'CATHODE')], [(4, 'COLLECTOR'), (3, 'EMITTER')], w=10.16, desc='Optoacoplador SOP-4'))
add(ic('G6K_2F_Y', 'K',
       [('A1', 'COIL+'), ('11', 'COM1'), ('12', 'NC1'), ('14', 'NO1')],
       [('A2', 'COIL-'), ('21', 'COM2'), ('22', 'NC2'), ('24', 'NO2')], w=10.16,
       desc='Rele Omron G6K-2F-Y DPDT (numeracion de pads de la huella oficial: A1/A2 bobina, 11-12-14 y 21-22-24 contactos COM-NC-NO)'))
add(ic('HR911105A', 'J',
       [(1, 'TD+'), (2, 'TD-'), (3, 'RD+'), (4, 'TCT'), (5, 'RCT'), (6, 'RD-'), (7, 'NC'), (8, 'GND')],
       [(9, 'LED1_A'), (10, 'LED1_K'), (11, 'LED2_A'), (12, 'LED2_K'), ('SH', 'SH')], w=12.7,
       desc='RJ45 con magneticos HanRun HR911105A (pinout simbolo oficial KiCad: 1 TD+, 2 TD-, 3 RD+, 4 TCT, 5 RCT, 6 RD-, 7 NC, 8 GND, 9-12 LEDs, SH blindaje)'))
_b2b = {1: '+3V3', 2: '+5V', 3: 'GND', 4: 'GND', 5: 'SPI_SCK', 6: 'SPI_MOSI', 7: 'SPI_MISO', 8: 'SPI_CS_PN512',
        9: 'PN512_IRQ', 10: 'RESET', 11: 'I2C_SDA', 12: 'I2C_SCL', 13: 'I2S_BCLK', 14: 'I2S_WS', 15: 'I2S_DIN',
        16: 'LED_DATA', 17: 'BTN_CALL', 18: 'BTN_FUNC', 19: 'GND', 20: 'GND'}
add(ic('Conn_2x10_B2B', 'J',
       [(k, '%d %s' % (k, _b2b[k])) for k in range(1, 20, 2)],
       [(k, '%d %s' % (k, _b2b[k])) for k in range(2, 21, 2)], w=17.78,
       desc='Conector placa-a-placa 2x10 1.27 mm (pin1 +3V3 ... pin20 GND)'))
add(ic('TerminalBlock_6', 'J',
       [(1, '+12V'), (2, 'GND'), (3, 'IN1'), (4, 'IN2'), (5, 'IN3'), (6, 'GND')], [], w=7.62,
       desc='Bornera 6 polos 3.5 mm'))
add(ic('TerminalBlock_3', 'J', [(1, 'NO'), (2, 'COM'), (3, 'NC')], [], w=7.62, desc='Bornera 3 polos 3.5 mm'))
add(ic('JST_SH_2', 'J', [(1, 'SPK+'), (2, 'SPK-')], [], w=7.62, desc='JST SH 2 pines'))
add(ic('Conn_UART_1x6', 'J',
       [(1, 'EN'), (2, 'IO0'), (3, 'TX'), (4, 'RX'), (5, '3V3'), (6, 'GND')], [], w=7.62,
       desc='Pads de programacion UART'))
add(ic('Ag9905MT', 'PS',
       [(1, '+VDC'), (2, '+VDC'), (3, '-VDC'), (4, 'ADJ')], [(5, 'VIN+'), (6, 'VIN+'), (7, 'VIN-'), (8, 'VIN-')],
       w=12.7, desc='Modulo PoE Silvertel Ag9905MT (hoja Ag9900M V2.4: 1,2 +VDC; 3 -VDC; 4 ADJ; 5,6 VIN+; 7,8 VIN-; '
                    'VIN+/VIN- salen de los puentes rectificadores; A VERIFICAR)'))
add(ic('FPC_30', 'J',
       [(k, 'P%d' % k) for k in range(1, 16)], [(k, 'P%d' % k) for k in range(16, 31)], w=10.16,
       desc='FPC 30 pines 0.5 mm'))
_fpc = ['NC', 'C2N', 'C2P', 'C1P', 'C1N', 'VBAT', 'NC', 'VSS', 'VDD', 'BS0', 'BS1', 'BS2', 'CS#', 'RES#', 'D/C#',
        'R/W#', 'E/RD#', 'D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'IREF', 'VCOMH', 'VCC', 'VLSS', 'NC']
SYMS['FPC_30'] = ic('FPC_30', 'J',
                    [(k, '%d %s' % (k, _fpc[k - 1])) for k in range(1, 16)],
                    [(k, '%d %s' % (k, _fpc[k - 1])) for k in range(16, 31)], w=12.7,
                    desc='FPC 30 pines OLED SSD1306 (pinout tipico 0.96in)')
add(ic('ANT_NFC', 'ANT', [(1, 'ANT+')], [(2, 'ANT-')], w=7.62, desc='Antena NFC impresa'))
add(Sym('MountingHole', 'H', [], [circle(0, 0, 1.27, 'none')], 'Agujero de montaje M2.5', True, 1.27, 1.27))
add(Sym('OLED_Panel', 'DS', [], [rect(-10.16, 5.08, 10.16, -5.08), ], 'Panel OLED 0.96in (mecanico; FPC va a J11)',
        True, 10.16, 5.08))
SYMS['Crystal_4P'] = ic('Crystal_4P', 'Y', [(1, 'XTAL1'), (2, 'GND')], [(3, 'XTAL2'), (4, 'GND')], w=7.62,
                        desc='Cristal 4 pines')


def transform(sym_pos, rot, px, py):
    """Punto de libreria (px,py) -> coordenada de hoja. Y se invierte; rot CCW en grados."""
    sx, sy = sym_pos
    xs, ys = px, -py
    c = round(math.cos(math.radians(rot)))
    s = round(math.sin(math.radians(rot)))
    x = xs * c + ys * s
    y = -xs * s + ys * c
    return round(sx + x, 4), round(sy + y, 4)


def pin_geometry(sym, pin, pos, rot):
    """Devuelve (punto de conexion en hoja, angulo de etiqueta)."""
    p = transform(pos, rot, pin['x'], pin['y'])
    a = math.radians(pin['angle'])
    bx, by = pin['x'] + pin['length'] * math.cos(a), pin['y'] + pin['length'] * math.sin(a)
    qd = transform(pos, rot, bx, by)
    dx, dy = p[0] - qd[0], p[1] - qd[1]
    if abs(dx) >= abs(dy):
        lab = 0 if dx > 0 else 180
    else:
        lab = 90 if dy < 0 else 270
    return p, lab
