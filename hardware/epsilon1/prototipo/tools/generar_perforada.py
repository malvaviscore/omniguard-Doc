# -*- coding: utf-8 -*-
"""Genera el plano de las placas perforadas del prototipo EPSILON 1 (solo THT + modulos).

Dos tiras angostas de 17 agujeros (~43 mm, el ancho de la placa final), cortadas a lo largo
de UNA placa perforada de 9 x 15 cm (35 x 59 agujeros: 17 + 1 de corte + 17):
  P  Principal  17 x 59 agujeros (~43 x 150 mm): DevKit, W5500, rele, entradas, alimentacion
  F  Frontal    17 x 46 agujeros (~43 x 117 mm): PN532, OLED, LED, LLAMADA, tamper, mic, amplificador
Unidas por un cable plano 2x10 (J4 en P <-> J5 en F, pin n con pin n), como el B2B de la placa final.

Salidas (en epsilon1/prototipo/):
  EPSILON1-perforada.svg   vista lado componentes, rejilla 2,54 mm, cada pin con su red
  EPSILON1-conexiones.md   lista de cables por red y por placa

Coordenadas: (columna, fila) del agujero, 1-based, origen arriba a la izquierda de cada tira,
vista desde el LADO COMPONENTES.
Ejecutar:  python -I generar_perforada.py
"""
import os
from collections import OrderedDict, defaultdict

PLACAS = OrderedDict([
    ("P", dict(nombre="PRINCIPAL", cols=17, rows=59)),
    ("F", dict(nombre="FRONTAL", cols=17, rows=46)),
])
P = 20            # px por agujero en el SVG
MX, MY = 150, 130  # margenes
GAP = 230         # separacion entre tiras en el dibujo

AQUI = os.path.dirname(os.path.abspath(__file__))
SALIDA = os.path.dirname(AQUI)

C = OrderedDict()


def comp(ref, placa, desc, caja, pines, color="#f4f4f4", elevado=False, etiquetas=None):
    """caja=(c1,r1,c2,r2); pin=(col, fila, etiqueta, red). elevado = modulo sobre zocalo
    (debajo pueden ir componentes bajos)."""
    if etiquetas is None:
        etiquetas = len(pines) >= 3
    C[ref] = dict(placa=placa, desc=desc, caja=caja, pines=pines, color=color, elevado=elevado,
                  etiquetas=etiquetas)


# ---- Cable plano 2x10 entre placas (pin n -> pin n) -----------------------
CINTA = ["+5V", "GND", "+3V3", "GND", "SPI_SCK", "SPI_MISO", "SPI_MOSI", "SPI_CS_NFC", "NFC_IRQ", "GND",
         "I2C_SDA", "I2C_SCL", "I2S_WS", "I2S_BCLK", "I2S_DOUT", "I2S_DIN", "AMP_SD", "LED_DATA",
         "BTN_CALL", "TAMPER"]


def pines_cinta(c0, fila_impar):
    return [(c0 + (n - 1) // 2, fila_impar + (0 if n % 2 else 1), str(n), CINTA[n - 1]) for n in range(1, 21)]


# ===========================================================================
# PLACA PRINCIPAL (P) 17 x 59
# ===========================================================================
# DevKit con el USB hacia el borde superior (sobresale de la placa) y la antena hacia abajo.
col_izq = ["3V3", "GND", "D15", "D2", "D4", "RX2", "TX2", "D5", "D18", "D19", "D21", "RX0", "TX0", "D22", "D23"]
red_izq = ["NC(no conectar)", "GND", "SPI_CS_NFC", "AMP_SD", "W5500_INT", "NC(PSRAM)", "NC(PSRAM)",
           "SPI_CS_W5500", "SPI_SCK", "SPI_MISO", "I2C_SDA", "NC", "NC", "I2C_SCL", "SPI_MOSI"]
col_der = ["VIN", "GND", "D13", "D12", "D14", "D27", "D26", "D25", "D33", "D32", "D35", "D34", "VN", "VP", "EN"]
red_der = ["+5V", "GND", "NFC_IRQ", "RELAY", "LED_DATA", "I2S_DOUT", "I2S_BCLK", "I2S_WS", "BTN_CALL",
           "I2S_DIN", "IN2", "IN1", "TAMPER", "IN3", "RESET"]
pines_u1 = [(4, 3 + k, col_izq[k], red_izq[k]) for k in range(15)]
pines_u1 += [(14, 3 + k, col_der[k], red_der[k]) for k in range(15)]
comp("U1", "P", "ESP32 DevKit V1 30p en zocalos 1x15 (USB arriba, sobresale)", (3, 1, 15, 21), pines_u1,
     "#e3e3f7", elevado=True)
# Debajo del DevKit (soldar ANTES que los zocalos)
comp("R26", "P", "10k pull-up CS NFC", (6, 5, 6, 9), [(6, 5, "1", "+3V3"), (6, 9, "2", "SPI_CS_NFC")])
comp("R24", "P", "10k pull-up CS W5500", (8, 5, 8, 9), [(8, 5, "1", "+3V3"), (8, 9, "2", "SPI_CS_W5500")])
comp("R23", "P", "10k pull-up W5500_INT", (10, 5, 10, 9), [(10, 5, "1", "+3V3"), (10, 9, "2", "W5500_INT")])
comp("R20", "P", "10k pull-down RELAY (GPIO12)", (12, 8, 12, 12), [(12, 8, "1", "RELAY"), (12, 12, "2", "GND")])

comp("J4", "P", "Header macho 2x10 -> cable plano a la FRONTAL", (4, 23, 13, 24), pines_cinta(4, 23), "#d9e8ff")

comp("U2", "P", "Modulo W5500 (header 2x5 a la derecha, RJ45 sale por el borde izq.)", (1, 26, 16, 37),
     [(15, 29, "MOSI", "SPI_MOSI"), (15, 30, "MISO", "SPI_MISO"), (15, 31, "SCLK", "SPI_SCK"),
      (15, 32, "SCS", "SPI_CS_W5500"), (15, 33, "INT", "W5500_INT"),
      (16, 29, "RST", "RESET"), (16, 30, "3V3", "+3V3"), (16, 31, "GND", "GND"),
      (16, 32, "5V", "NC"), (16, 33, "NC", "NC")], "#dff2f2", elevado=True)

comp("K1", "P", "Modulo rele 1 canal 5 V, jumper en H (bornera NO/COM/NC sale por el borde izq.)", (1, 39, 16, 48),
     [(16, 42, "DC+", "+5V"), (16, 43, "DC-", "GND"), (16, 44, "IN", "RELAY")], "#fde2c8", elevado=True)

# ---- Entradas optoacopladas (debajo del W5500 y del rele: componentes bajos) ----
for n, R in [(1, 27), (2, 32), (3, 40)]:
    nin = f"IN{n}"
    comp(f"R{12 + n}", "P", f"2k2 serie LED opto {n}", (1, R, 4, R),
         [(1, R, "1", "VIN_P"), (4, R, "2", f"OPTO{n}_A")])
    comp(f"D{4 + n}", "P", f"1N4148 antiparalelo opto {n}", (1, R + 2, 4, R + 2),
         [(1, R + 2, "A", f"TB_IN{n}"), (4, R + 2, "K", f"OPTO{n}_A")])
    comp(f"U{5 + n}", "P", f"PC817 DIP-4 entrada {n}", (6, R + 1, 9, R + 2),
         [(6, R + 1, "1 A", f"OPTO{n}_A"), (6, R + 2, "2 K", f"TB_IN{n}"),
          (9, R + 2, "3 E", "GND"), (9, R + 1, "4 C", nin)], "#f7f7e0", etiquetas=False)
    comp(f"R{15 + n}", "P", f"10k pull-up {nin}", (6, R, 10, R),
         [(6, R, "1", "+3V3"), (10, R, "2", nin)])
    comp(f"C{25 + n}", "P", f"10nF filtro {nin}", (10, R + 2, 10, R + 3),
         [(10, R + 2, "1", nin), (10, R + 3, "2", "GND")])

# ---- Alimentacion -----------------------------------------------------------
comp("PS1", "P", "R-78E5.0-1.0", (2, 50, 4, 51),
     [(2, 51, "Vin", "VIN_P"), (3, 51, "GND", "GND"), (4, 51, "Vout", "+5V")], "#ffe4e4", etiquetas=False)
comp("PS2", "P", "R-78E3.3-1.0", (7, 50, 9, 51),
     [(7, 51, "Vin", "VIN_P"), (8, 51, "GND", "GND"), (9, 51, "Vout", "+3V3")], "#ffe4e4", etiquetas=False)
comp("C1", "P", "10uF 35V entrada PS1", (1, 53, 2, 53), [(1, 53, "+", "VIN_P"), (2, 53, "-", "GND")])
comp("C2", "P", "22uF 16V salida 5V", (4, 53, 5, 53), [(4, 53, "+", "+5V"), (5, 53, "-", "GND")])
comp("C3", "P", "10uF 35V entrada PS2", (6, 53, 7, 53), [(6, 53, "+", "VIN_P"), (7, 53, "-", "GND")])
comp("C4", "P", "22uF 16V salida 3,3V", (9, 53, 10, 53), [(9, 53, "+", "+3V3"), (10, 53, "-", "GND")])
comp("F1", "P", "PTC 0,5 A", (12, 50, 14, 50), [(12, 50, "1", "+12V_IN"), (14, 50, "2", "F1_OUT")])
comp("D2", "P", "1N5819 polaridad", (12, 52, 16, 52), [(12, 52, "A", "F1_OUT"), (16, 52, "K", "VIN_P")])
comp("D1", "P", "TVS P6KE18A", (12, 54, 16, 54), [(12, 54, "K", "VIN_P"), (16, 54, "A", "GND")])
comp("J3", "P", "Bornera 4P 5,08 entradas", (1, 56, 8, 59),
     [(1, 57, "IN1", "TB_IN1"), (3, 57, "IN2", "TB_IN2"), (5, 57, "IN3", "TB_IN3"), (7, 57, "GND", "GND")],
     "#cfe8cf", etiquetas=False)
comp("J2", "P", "Bornera 2P 5,08 (+12V, GND)", (9, 56, 12, 59),
     [(10, 57, "+12V", "+12V_IN"), (12, 57, "GND", "GND")], "#cfe8cf")
comp("J1", "P", "Jack DC 5,5x2,1 (12 V)", (13, 56, 17, 59),
     [(14, 58, "+", "+12V_IN"), (16, 58, "-", "GND")], "#dddddd")

# ===========================================================================
# PLACA FRONTAL (F) 17 x 46
# ===========================================================================
comp("U10", "F", "Modulo NFC PN532 V3 (DIP 1=OFF 2=ON: SPI). Nada metalico debajo", (1, 1, 17, 16),
     [(5, 3, "SCK", "SPI_SCK"), (6, 3, "MISO", "SPI_MISO"), (7, 3, "MOSI", "SPI_MOSI"),
      (8, 3, "SS", "SPI_CS_NFC"), (9, 3, "VCC", "+3V3"), (10, 3, "GND", "GND"),
      (11, 3, "IRQ", "NFC_IRQ"), (12, 3, "RSTO", "NC")], "#ffd9d9", elevado=True)
comp("R25", "F", "10k pull-up NFC_IRQ", (2, 18, 6, 18), [(2, 18, "1", "+3V3"), (6, 18, "2", "NFC_IRQ")])
comp("DS1", "F", "OLED 0,96\" I2C (4 pines)", (1, 19, 11, 30),
     [(4, 20, "VCC", "+3V3"), (5, 20, "GND", "GND"), (6, 20, "SCL", "I2C_SCL"), (7, 20, "SDA", "I2C_SDA")],
     "#dfe9f7", elevado=True)
comp("D10", "F", "LED WS2812D-F5 (DIN-VDD-GND-DOUT)", (12, 19, 17, 21),
     [(13, 20, "DIN", "LED_DIN"), (14, 20, "VDD", "LED_VDD"), (15, 20, "GND", "GND"), (16, 20, "DOUT", "NC")],
     "#fff3d6", etiquetas=False)
comp("R50", "F", "330R datos LED", (12, 22, 12, 26), [(12, 22, "1", "LED_DATA"), (12, 26, "2", "LED_DIN")])
comp("D11", "F", "1N4148 (LED a 5V-0,7V)", (14, 22, 14, 26), [(14, 22, "K", "LED_VDD"), (14, 26, "A", "+5V")])
comp("C50", "F", "100nF LED", (15, 22, 16, 22), [(15, 22, "1", "LED_VDD"), (16, 22, "2", "GND")])
comp("SW1", "F", "LLAMADA 12x12", (13, 27, 17, 31),
     [(13, 28, "1", "BTN_CALL"), (17, 28, "2", "BTN_CALL"), (13, 30, "3", "GND"), (17, 30, "4", "GND")],
     "#eeeeee", etiquetas=False)
comp("C29", "F", "100nF LLAMADA", (13, 32, 14, 32), [(13, 32, "1", "BTN_CALL"), (14, 32, "2", "GND")])
comp("R30", "F", "10k pull-up TAMPER", (11, 32, 11, 36), [(11, 32, "1", "+3V3"), (11, 36, "2", "TAMPER")])
comp("MK1", "F", "INMP441 (medi: filas a 4 agujeros)", (1, 32, 5, 37),
     [(2, 33, "L/R", "GND"), (3, 33, "WS", "I2S_WS"), (4, 33, "SCK", "I2S_BCLK"),
      (2, 37, "SD", "I2S_DIN"), (3, 37, "VDD", "+3V3"), (4, 37, "GND", "GND")], "#e6f4e6", elevado=True)
comp("SW3", "F", "Tamper 6x6", (7, 34, 9, 36),
     [(7, 34, "1", "TAMPER"), (9, 34, "2", "TAMPER"), (7, 36, "3", "GND"), (9, 36, "4", "GND")],
     "#eeeeee", etiquetas=False)
comp("U5", "F", "MAX98357A (parlante a su bornera +/-)", (1, 38, 7, 45),
     [(1, 39, "LRC", "I2S_WS"), (2, 39, "BCLK", "I2S_BCLK"), (3, 39, "DIN", "I2S_DOUT"), (4, 39, "GAIN", "NC"),
      (5, 39, "SD", "AMP_SD"), (6, 39, "GND", "GND"), (7, 39, "Vin", "+5V")], "#e6f4e6", elevado=True)
comp("R22", "F", "100k pull-down AMP_SD", (9, 38, 13, 38), [(9, 38, "1", "AMP_SD"), (13, 38, "2", "GND")])
comp("J5", "F", "Header macho 2x10 <- cable plano de la PRINCIPAL", (8, 45, 17, 46), pines_cinta(8, 45),
     "#d9e8ff")

# --------------------------------------------------------------------------
COL_RED = {"GND": "#000000", "+3V3": "#d97706", "+5V": "#dc2626", "VIN_P": "#9b1c1c", "+12V_IN": "#9b1c1c"}


def color_red(n):
    if n in COL_RED:
        return COL_RED[n]
    if n.startswith("NC"):
        return "#9ca3af"
    if n.startswith("SPI") or n in ("NFC_IRQ", "W5500_INT", "RESET"):
        return "#1d4ed8"
    if n.startswith("I2S") or n == "AMP_SD":
        return "#15803d"
    if n.startswith("I2C"):
        return "#7e22ce"
    return "#92400e"


def origen(placa):
    ox = MX
    for k, d in PLACAS.items():
        if k == placa:
            return ox
        ox += d["cols"] * P + GAP
    raise KeyError(placa)


def xy(placa, c, r):
    return origen(placa) + (c - 0.5) * P, MY + (r - 0.5) * P


def esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def texto_rot(x, y, s, col, ancla, ang, peso="bold"):
    return (f'<text x="{x:.1f}" y="{y:.1f}" font-size="6.5" fill="{col}" font-weight="{peso}" '
            f'text-anchor="{ancla}" dominant-baseline="middle" transform="rotate({ang} {x:.1f} {y:.1f})">'
            f'{esc(s)}</text>')


def etiquetas_pines(ref, d):
    """Texto 'PIN·RED' por pin. Headers horizontales -> texto vertical; columnas de pines -> horizontal.
    Varias filas/columnas -> hacia afuera; una sola -> hacia el interior de la caja."""
    o = []
    pl = d["placa"]
    c1, r1, c2, r2 = d["caja"]
    pins = d["pines"]
    cols = {p[0] for p in pins}
    rows = {p[1] for p in pins}
    horizontal = len(cols) >= len(rows)
    for (c, r, lab, net) in pins:
        x, y = xy(pl, c, r)
        col = color_red(net)
        s = f"{lab}·{net}"
        if horizontal:
            if len(rows) > 1:
                arriba = r <= sum(rows) / len(rows)
            else:
                arriba = r > (r1 + r2) / 2
            if arriba:
                o.append(texto_rot(x, y - 7, s, col, "start", -90))
            else:
                o.append(texto_rot(x, y + 7, s, col, "end", -90))
        else:
            if len(cols) > 1:
                izq = c <= sum(cols) / len(cols)
            else:
                izq = c > (c1 + c2) / 2
            if izq:
                o.append(texto_rot(x - 7, y, s, col, "end", 0))
            else:
                o.append(texto_rot(x + 7, y, s, col, "start", 0))
    return o


def svg():
    ancho_placas = sum(d["cols"] * P for d in PLACAS.values()) + GAP * (len(PLACAS) - 1)
    rows_max = max(d["rows"] for d in PLACAS.values())
    W = MX * 2 + ancho_placas + 420
    H = MY + rows_max * P + 90
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" '
         f'font-family="Segoe UI, Arial, sans-serif">',
         f'<rect width="{W}" height="{H}" fill="#ffffff"/>',
         f'<text x="{MX}" y="30" font-size="20" font-weight="bold">EPSILON 1 — Prototipo en dos tiras de placa '
         f'perforada de 43 mm de ancho (17 agujeros, paso 2,54) — solo THT y modulos</text>',
         f'<text x="{MX}" y="52" font-size="13">Vista LADO COMPONENTES. Coordenadas (columna, fila) desde arriba a la '
         f'izquierda de cada tira. Cajas punteadas = modulos sobre zocalo (debajo van componentes bajos). '
         f'Rev. A2 — 2026-12-15</text>',
         f'<text x="{MX}" y="72" font-size="13">Las dos tiras salen de UNA placa de 9 × 15 cm cortada a lo largo '
         f'(17 + 1 + 17 agujeros). Se unen con cable plano 2×10: J4 pin n ↔ J5 pin n.</text>']
    for k, pd in PLACAS.items():
        ox = origen(k)
        o.append(f'<text x="{ox}" y="{MY - 30}" font-size="15" font-weight="bold">Placa {pd["nombre"]} — '
                 f'{pd["cols"]} × {pd["rows"]} agujeros (≈ {pd["cols"] * 2.54:.0f} × {pd["rows"] * 2.54:.0f} mm)'
                 f'</text>')
        o.append(f'<rect x="{ox - 6}" y="{MY - 6}" width="{pd["cols"] * P + 12}" height="{pd["rows"] * P + 12}" '
                 f'fill="#f6efd9" stroke="#8a6d3b" stroke-width="2" rx="6"/>')
        for c in range(1, pd["cols"] + 1):
            for r in range(1, pd["rows"] + 1):
                x, y = xy(k, c, r)
                o.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="1.6" fill="#c9b98f"/>')
        for c in range(1, pd["cols"] + 1, 2):
            x, _ = xy(k, c, 1)
            o.append(f'<text x="{x:.1f}" y="{MY - 10}" font-size="8" text-anchor="middle" fill="#555">{c}</text>')
        for r in range(1, pd["rows"] + 1, 2):
            _, y = xy(k, 1, r)
            o.append(f'<text x="{ox - 10}" y="{y + 3:.1f}" font-size="8" text-anchor="end" fill="#555">{r}</text>')
    # cajas: primero los modulos elevados (translucidos), despues los componentes bajos
    orden = [r for r in C if C[r]["elevado"]] + [r for r in C if not C[r]["elevado"]]
    for ref in orden:
        d = C[ref]
        pl = d["placa"]
        c1, r1, c2, r2 = d["caja"]
        x1, y1 = xy(pl, c1, r1)
        x2, y2 = xy(pl, c2, r2)
        if d["elevado"]:
            estilo = 'fill-opacity="0.35" stroke-dasharray="6 3" stroke="#333" stroke-width="1.4"'
        else:
            estilo = 'fill-opacity="0.9" stroke="#333" stroke-width="1"'
        o.append(f'<rect x="{x1 - P / 2 + 1:.1f}" y="{y1 - P / 2 + 1:.1f}" width="{x2 - x1 + P - 2:.1f}" '
                 f'height="{y2 - y1 + P - 2:.1f}" fill="{d["color"]}" {estilo} rx="3"/>')
        if d["elevado"]:
            o.append(f'<text x="{x1 - P / 2 + 4:.1f}" y="{y2 + P / 2 - 5:.1f}" font-size="10" font-weight="bold">'
                     f'{ref} <tspan font-size="7.5" font-weight="normal" fill="#333">{esc(d["desc"][:78])}</tspan>'
                     f'</text>')
        else:
            vertical = (r2 - r1) > (c2 - c1)
            cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
            rot = f' transform="rotate(-90 {cx:.1f} {cy:.1f})"' if vertical and (r2 - r1) >= 2 else ""
            o.append(f'<text x="{cx:.1f}" y="{cy + 3:.1f}" font-size="7" font-weight="bold" '
                     f'text-anchor="middle" fill="#111"{rot}>{ref}</text>')
    for ref in orden:
        d = C[ref]
        for (c, r, lab, net) in d["pines"]:
            x, y = xy(d["placa"], c, r)
            o.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="4.2" fill="#ffffff" stroke="{color_red(net)}" '
                     f'stroke-width="2"/>')
        if d["etiquetas"]:
            o += etiquetas_pines(ref, d)
    # leyenda
    lx = MX + ancho_placas + 120
    ly = MY
    o.append(f'<text x="{lx}" y="{ly}" font-size="13" font-weight="bold">Colores de red</text>')
    for i, (nom, col) in enumerate([("GND", "#000000"), ("+3V3 (R-78E3.3)", "#d97706"), ("+5V (R-78E5.0)", "#dc2626"),
                                    ("12 V / VIN_P", "#9b1c1c"), ("SPI + IRQ + RESET", "#1d4ed8"),
                                    ("I2S + AMP_SD", "#15803d"), ("I2C (OLED)", "#7e22ce"), ("E/S y otras", "#92400e"),
                                    ("NC (no conectar)", "#9ca3af")]):
        y = ly + 22 + i * 18
        o.append(f'<circle cx="{lx + 6}" cy="{y - 4}" r="5" fill="#fff" stroke="{col}" stroke-width="2.5"/>')
        o.append(f'<text x="{lx + 18}" y="{y}" font-size="11">{esc(nom)}</text>')
    o.append(f'<text x="{lx}" y="{ly + 210}" font-size="13" font-weight="bold">Cable plano 2×10 (J4 ↔ J5)</text>')
    for i in range(10):
        a, b = 2 * i + 1, 2 * i + 2
        y = ly + 230 + i * 15
        o.append(f'<text x="{lx}" y="{y}" font-size="10.5"><tspan fill="{color_red(CINTA[a - 1])}">{a:>2} '
                 f'{CINTA[a - 1]}</tspan><tspan x="{lx + 150}" fill="{color_red(CINTA[b - 1])}">{b:>2} '
                 f'{CINTA[b - 1]}</tspan></text>')
    notas = [
        "Notas de armado:",
        "1. Corta la placa de 9x15 a lo largo por la columna 18:",
        "   quedan dos tiras de 17 agujeros. La frontal se corta",
        "   a 46 filas (sobran 13).",
        "2. Medi la separacion entre filas del DevKit: el plano usa",
        "   25,4 mm (cols 4 y 14). Si tu clon usa 22,86 mm, usa 4 y 13.",
        "3. Solda primero lo que va DEBAJO de los modulos (R20-R26",
        "   bajo el DevKit, optos bajo el W5500 y el rele), despues",
        "   los zocalos hembra.",
        "4. El pin 3V3 del DevKit NO se conecta: el 3,3 V sale del",
        "   R-78E3.3; el ESP32 se alimenta por VIN (5 V).",
        "5. FUNCION = boton BOOT del DevKit (GPIO0 no sale).",
        "6. NO usar TX2/RX2 (GPIO16/17): PSRAM en la placa final.",
        "7. PN532: DIP 1=OFF 2=ON (SPI); nada metalico debajo de",
        "   la antena. Sujetalo con separadores M3.",
        "8. Parlante con cables a la bornera +/- del MAX98357A,",
        "   nunca a GND. Va pegado al frente, fuera de la tira.",
        "9. Rele con jumper en H. W5500 y rele cruzados: el RJ45 y",
        "   la bornera NO/COM/NC sobresalen por el borde izquierdo.",
        "10. Cable plano <= 20 cm (lleva SPI a 5 MHz).",
        "11. Lista completa de cables: EPSILON1-conexiones.md",
    ]
    for i, t in enumerate(notas):
        o.append(f'<text x="{lx}" y="{ly + 400 + i * 16}" font-size="11" '
                 f'{"font-weight=\"bold\"" if i == 0 else ""}>{esc(t)}</text>')
    o.append("</svg>")
    return "\n".join(o)


def conexiones():
    L = ["# EPSILON 1 — Lista de conexiones de las placas perforadas (generada)", "",
         "Generada por `tools/generar_perforada.py` (no editar a mano). Coordenadas (columna, fila) del plano "
         "`EPSILON1-perforada.svg`, vistas desde el lado componentes de cada tira. Cada fila es una red: uní todos "
         "los puntos con cable o puentes de estaño. Para GND, +5V y +3V3 conviene tender un bus (cable desnudo) a lo "
         "largo de la tira y derivar de ahí.", "",
         "## Cable plano 2×10 (J4 en la principal ↔ J5 en la frontal, pin n con pin n)", "",
         "| Pin | Red | Pin | Red |", "|---|---|---|---|"]
    for i in range(10):
        L.append(f"| {2 * i + 1} | `{CINTA[2 * i]}` | {2 * i + 2} | `{CINTA[2 * i + 1]}` |")
    errores = []
    orden = ["+12V_IN", "VIN_P", "+5V", "+3V3", "GND"]
    for k, pd in PLACAS.items():
        redes = defaultdict(list)
        for ref, d in C.items():
            if d["placa"] != k:
                continue
            for (c, r, lab, net) in d["pines"]:
                redes[net].append(f"{ref}.{lab} ({c},{r})")
        nombres = [n for n in orden if n in redes] + sorted(n for n in redes if n not in orden)
        L += ["", f"## Placa {pd['nombre']} ({pd['cols']} × {pd['rows']} agujeros)", "",
              "| Red | Puntos a unir | Cant. |", "|---|---|---|"]
        for n in nombres:
            if n.startswith("NC"):
                continue
            pts = redes[n]
            if len(pts) < 2:
                errores.append(f"{pd['nombre']} {n}: un solo punto ({pts[0]})")
            L.append(f"| `{n}` | {'; '.join(pts)} | {len(pts)} |")
        nc = [p for n in nombres if n.startswith("NC") for p in redes[n]]
        L += ["", "**Sin conectar (NC):** " + "; ".join(nc)]
    return "\n".join(L) + "\n", errores


def chequear():
    problemas = []
    ocupado = {}
    for ref, d in C.items():
        pd = PLACAS[d["placa"]]
        for (c, r, lab, net) in d["pines"]:
            if not (1 <= c <= pd["cols"] and 1 <= r <= pd["rows"]):
                problemas.append(f"{ref}.{lab} fuera de la placa ({c},{r})")
            k = (d["placa"], c, r)
            if k in ocupado:
                problemas.append(f"agujero {k} usado por {ocupado[k]} y {ref}.{lab}")
            ocupado.setdefault(k, f"{ref}.{lab}")
    # componentes bajos que se pisan entre si (los modulos elevados pueden ir encima)
    bajos = [(r, d) for r, d in C.items() if not d["elevado"]]
    for i, (ra, a) in enumerate(bajos):
        for rb, b in bajos[i + 1:]:
            if a["placa"] != b["placa"]:
                continue
            ac, bc = a["caja"], b["caja"]
            if ac[0] <= bc[2] and bc[0] <= ac[2] and ac[1] <= bc[3] and bc[1] <= ac[3]:
                problemas.append(f"{ra} y {rb} se superponen")
    # mismas redes en la cinta a ambos lados
    j4 = {lab: net for (_, _, lab, net) in C["J4"]["pines"]}
    j5 = {lab: net for (_, _, lab, net) in C["J5"]["pines"]}
    if j4 != j5:
        problemas.append("J4 y J5 no coinciden")
    return problemas


if __name__ == "__main__":
    with open(os.path.join(SALIDA, "EPSILON1-perforada.svg"), "w", encoding="utf-8") as f:
        f.write(svg())
    texto, errores = conexiones()
    with open(os.path.join(SALIDA, "EPSILON1-conexiones.md"), "w", encoding="utf-8") as f:
        f.write(texto)
    probl = chequear()
    print(f"componentes: {len(C)}  pines: {sum(len(d['pines']) for d in C.values())}")
    for e in errores + probl:
        print("AVISO:", e)
    print("OK" if not (errores or probl) else f"{len(errores) + len(probl)} avisos")
