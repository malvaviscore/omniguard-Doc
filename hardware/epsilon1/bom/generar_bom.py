# -*- coding: utf-8 -*-
"""Genera EPSILON1-BOM.xlsx (hojas Prototipo, Fabricación, Notas).
Re-ejecutable:  python -I generar_bom.py
"""
import csv
import os
import re
import sys
from urllib.parse import quote

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

AQUI = os.path.dirname(os.path.abspath(__file__))
CSV = os.path.normpath(os.path.join(AQUI, "..", "docs", "EPSILON1-partes.csv"))
OUT = os.path.join(AQUI, "EPSILON1-BOM.xlsx")
FECHA = "2026-12-08"

HDR_FONT = Font(bold=True, color="FFFFFF")
HDR_FILL = PatternFill("solid", fgColor="305496")
BOLD = Font(bold=True)
TOT_FILL = PatternFill("solid", fgColor="DDEBF7")
LINK_FONT = Font(color="0563C1", underline="single")
USD2 = '"$"#,##0.00'
USD3 = '"$"#,##0.000'

# ---------------------------------------------------------------- Prototipo
PROTO = [
    # (descripcion, cantidad, USD unit., proveedor, notas) -- SOLO THT y modulos, placa perforada 9x15 cm
    ("ESP32 DevKit V1 30 pines (ESP-WROOM-32) con pines soldados", 1, 8, "Ya lo tenés", "U1. GPIO0 no sale al header: FUNCIÓN = botón BOOT. Va en zócalos hembra 1x15"),
    ("Módulo NFC PN532 V3 rojo (DIP en SPI: 1=OFF 2=ON)", 1, 8, "Ya lo tenés", "U10. Alimentar a 3,3 V. Mismo chip que la placa final (Rev. A2)"),
    ("Módulo OLED 0,96\" 128x64 SSD1306 I²C 4 pines", 1, 3, "Ya lo tenés", "DS1. Dirección 0x3C"),
    ("Módulo Ethernet W5500 con RJ45 (header 2x5)", 1, 5, "AliExpress / MercadoLibre", "U2. Alimentar por el pin 3,3 V"),
    ("Amplificador I²S MAX98357A breakout (Adafruit 3006 o clon)", 1, 3, "AliExpress / Adafruit", "U5"),
    ("Micrófono I²S INMP441 (módulo)", 1, 3, "AliExpress / MercadoLibre", "MK1. Necesario para hablar por SIP"),
    ("Parlante chico 8 Ω 1 W, 28 mm (tipo 2836) con cables", 1, 1.5, "AliExpress / MercadoLibre", "LS1. A la bornera +/- del MAX98357A"),
    ("Módulo relé 1 canal 5 V con jumper H/L (usar en H)", 1, 1.5, "AliExpress / MercadoLibre", "K1. Contactos NO/COM/NC en la bornera del módulo"),
    ("Optoacoplador PC817 DIP-4", 3, 0.10, "AliExpress / MercadoLibre", "U6-U8"),
    ("Zócalo DIP-4 (opcional)", 3, 0.05, "AliExpress / MercadoLibre", ""),
    ("Regulador conmutado Recom R-78E5.0-1.0 (SIP-3, 12 V -> 5 V, 1 A)", 1, 4.0, "Mouser / DigiKey / LCSC", "PS1. Patas como 7805: Vin-GND-Vout"),
    ("Regulador conmutado Recom R-78E3.3-1.0 (SIP-3, 12 V -> 3,3 V, 1 A)", 1, 4.0, "Mouser / DigiKey / LCSC", "PS2. Alimenta W5500, PN532, OLED y micrófono"),
    ("Electrolítico 10 µF 35 V radial", 2, 0.05, "AliExpress / MercadoLibre", "C1, C3"),
    ("Electrolítico 22 µF 16 V radial", 2, 0.05, "AliExpress / MercadoLibre", "C2, C4"),
    ("Cerámico 100 nF THT", 2, 0.02, "AliExpress / MercadoLibre", "C29, C50"),
    ("Cerámico 10 nF THT", 3, 0.02, "AliExpress / MercadoLibre", "C26-C28"),
    ("Resistencia 10 kΩ 1/4 W", 10, 0.01, "AliExpress / MercadoLibre", "R16-R18, R20, R23-R26, R30 (+1 de repuesto)"),
    ("Resistencia 2,2 kΩ 1/4 W", 3, 0.01, "AliExpress / MercadoLibre", "R13-R15"),
    ("Resistencia 100 kΩ 1/4 W", 1, 0.01, "AliExpress / MercadoLibre", "R22"),
    ("Resistencia 330 Ω 1/4 W", 1, 0.01, "AliExpress / MercadoLibre", "R50"),
    ("Diodo 1N4148 (DO-35)", 4, 0.02, "AliExpress / MercadoLibre", "D5-D7, D11"),
    ("Diodo Schottky 1N5819 (DO-41)", 1, 0.05, "AliExpress / MercadoLibre", "D2, polaridad"),
    ("TVS P6KE18A (DO-15)", 1, 0.20, "AliExpress / MercadoLibre", "D1"),
    ("Fusible PTC radial 0,5 A (RXEF050)", 1, 0.20, "AliExpress / MercadoLibre", "F1"),
    ("LED RGB direccionable 5 mm THT WS2812D-F5 (o PL9823-F5)", 1, 0.30, "AliExpress / LCSC C190565", "D10. Verificá el orden de patas con el datasheet de tu lote"),
    ("Pulsador táctil 12x12 mm THT con capuchón", 1, 0.30, "AliExpress / MercadoLibre", "SW1 LLAMADA"),
    ("Pulsador táctil 6x6 mm THT", 1, 0.05, "AliExpress / MercadoLibre", "SW3 tamper"),
    ("Jack DC 5,5x2,1 mm THT", 1, 0.30, "AliExpress / MercadoLibre", "J1"),
    ("Bornera a tornillo paso 5,08 mm 2 polos", 1, 0.15, "AliExpress / MercadoLibre", "J2 (+12 V, GND)"),
    ("Bornera a tornillo paso 5,08 mm 4 polos (o 2 de 2 polos)", 1, 0.25, "AliExpress / MercadoLibre", "J3 (IN1, IN2, IN3, GND)"),
    ("Tira de pines hembra 1x40 paso 2,54 (cortable)", 3, 0.40, "AliExpress / MercadoLibre", "Zócalos: DevKit 2x15, PN532 8, OLED 4, MAX98357A 7, W5500 2x5, INMP441 2x3, relé 3"),
    ("Placa perforada 9x15 cm, paso 2,54 (FR4, pads individuales)", 1, 2, "AliExpress / MercadoLibre", "Se corta a lo largo en 2 tiras de 17 agujeros (43 mm): principal 17x59 y frontal 17x46"),
    ("Tira de pines macho 1x40 paso 2,54 (para 2 headers 2x10)", 1, 0.20, "AliExpress / MercadoLibre", "J4 (principal) y J5 (frontal)"),
    ("Cable plano 20 hilos con 2 conectores IDC 2x10 hembra, 15-20 cm (o 20 dupont H-H)", 1, 1.0, "AliExpress / MercadoLibre", "Une las dos tiras, pin n con pin n. Máx. 20 cm"),
    ("Cable unifilar 24 AWG (juego de colores) + estaño", 1, 3, "AliExpress / MercadoLibre", "Rojo +5 V, naranja +3,3 V, negro GND"),
    ("Separadores M3 + tornillos (PN532 y esquinas de la placa)", 1, 0.5, "AliExpress / MercadoLibre", "Opcional"),
    ("Fuente 12 V 1 A con plug 5,5x2,1", 1, 5, "AliExpress / MercadoLibre", ""),
    ("Cable de red patch 1 m", 1, 2, "AliExpress / MercadoLibre", ""),
]


def hoja_prototipo(ws):
    ws.title = "Prototipo"
    hdr = ["Ítem", "Descripción", "Cantidad", "Precio unit. USD (aprox.)",
           "Total USD", "Proveedor sugerido", "Notas"]
    ws.append(hdr)
    for i, (d, q, p, prov, n) in enumerate(PROTO, 1):
        r = i + 1
        ws.append([i, d, q, p, f"=C{r}*D{r}", prov, n])
        ws.cell(r, 4).number_format = USD2
        ws.cell(r, 5).number_format = USD2
    last = len(PROTO) + 1
    tr = last + 1
    ws.cell(tr, 2, "TOTAL PROTOTIPO")
    ws.cell(tr, 5, f"=SUM(E2:E{last})")
    ws.cell(tr, 5).number_format = USD2
    for c in range(1, 8):
        ws.cell(tr, c).font = BOLD
        ws.cell(tr, c).fill = TOT_FILL
    ws.cell(tr + 2, 2, f"Precios aproximados (AliExpress/MercadoLibre/Adafruit), sin envío ni impuestos. Fecha: {FECHA}.")
    estilo_hdr(ws, 7)
    ws.auto_filter.ref = f"A1:G{last}"
    ws.freeze_panes = "A2"
    for col, w in zip("ABCDEFG", [6, 70, 10, 16, 12, 28, 45]):
        ws.column_dimensions[col].width = w
    return sum(q * p for _, q, p, _, _ in PROTO)


def estilo_hdr(ws, n):
    for c in range(1, n + 1):
        cell = ws.cell(1, c)
        cell.font = HDR_FONT
        cell.fill = HDR_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    ws.row_dimensions[1].height = 32


# --------------------------------------------------------------- Fabricación
def leer_csv():
    with open(CSV, encoding="utf-8-sig", newline="") as f:
        rd = csv.reader(f, delimiter=";")
        head = next(rd)
        n = len(head)
        rows, avisos = [], []
        for ln, r in enumerate(rd, 2):
            if not r or not any(r):
                continue
            if len(r) > n:
                k = len(r) - n
                if r[8].strip().isdigit():  # ';' dentro de notas (última columna)
                    campo = "notas"
                    r = r[:n - 1] + [";".join(r[n - 1:])]
                else:  # ';' dentro de la descripción (índice 3)
                    campo = "descripcion"
                    r = r[:3] + [";".join(r[3:4 + k])] + r[4 + k:]
                avisos.append(f"Línea {ln} ({r[1]}): ';' sin entrecomillar en '{campo}' "
                              f"desplaza las columnas; se unió el excedente al campo.")
            elif len(r) < n:
                r = r + [""] * (n - len(r))
            rows.append(dict(zip(head, r)))
    return rows, avisos


def expandir(ref, nota, cant):
    """Expande 'C16-C21' en notas a 'C16, ..., C21'. Devuelve (refs, nota_limpia, aviso)."""
    m = re.match(r"^([A-Za-z]+)(\d+)-([A-Za-z]+)(\d+)\b(.*)$", nota.strip())
    if not m or m.group(1) != m.group(3):
        return ref, nota, None
    a, b = int(m.group(2)), int(m.group(4))
    refs = [f"{m.group(1)}{i}" for i in range(a, b + 1)]
    resto = m.group(5).strip()
    if re.fullmatch(r"\(\d+ unidades\)", resto):
        resto = ""
    aviso = None
    if len(refs) != cant:
        aviso = f"{ref}: rango {m.group(1)}{a}-{m.group(1)}{b} = {len(refs)} refs pero cant={cant}"
    if refs[0] != ref:
        aviso = (aviso or "") + f" | {ref}: la ref no coincide con el inicio del rango"
    return ", ".join(refs), resto, aviso


def limpia(v):
    v = (v or "").strip()
    return "" if v == "-" else v


PLACAS = {"P": "Principal", "F": "Frontal", "M": "Mecánica"}


def hoja_fab(ws, rows, avisos):
    ws.title = "Fabricación"
    hdr = ["Placa", "Referencia(s)", "Valor", "Descripción", "Encapsulado / Footprint",
           "Fabricante", "Número de parte (MPN)", "Proveedor sugerido", "Link de búsqueda",
           "Cantidad", "Precio unit. USD (aprox.)", "Total USD", "DNP", "Notas"]
    ws.append(hdr)
    datos = []
    for d in rows:
        if d["placa"] not in PLACAS:
            continue
        cant = int(d["cant"])
        precio = float(d["usd_unit"])
        refs, nota, av = expandir(d["ref"], d["notas"], cant)
        if av:
            avisos.append(av)
        mpn = limpia(d["mpn"])
        lcsc = d["lcsc"].strip()
        es_scad = mpn.lower().endswith(".scad")
        if lcsc:
            prov = f"LCSC {lcsc}"
            url = f"https://www.lcsc.com/product-detail/{lcsc}.html"
        elif d["ref"].startswith("PCB"):
            prov, url = "JLCPCB", ""
        elif d["placa"] == "M" and (not mpn or es_scad):
            prov, url = "Proveedor local / fabricación a medida", ""
        else:
            prov = "LCSC/Mouser/DigiKey"
            url = f"https://www.lcsc.com/search?q={quote(mpn, safe='')}" if mpn else ""
        datos.append(dict(placa=PLACAS[d["placa"]], refs=refs, valor=d["valor"],
                          desc=d["descripcion"], fp=limpia(d["footprint_kicad"]),
                          fab=limpia(d["fabricante"]), mpn=mpn, prov=prov, url=url,
                          cant=cant, precio=precio, dnp="Sí" if d["dnp"].strip() else "",
                          nota=nota))
    for i, x in enumerate(datos, 2):
        ws.append([x["placa"], x["refs"], x["valor"], x["desc"], x["fp"], x["fab"], x["mpn"],
                   x["prov"], x["url"] or None, x["cant"], x["precio"], f"=J{i}*K{i}",
                   x["dnp"], x["nota"]])
        if x["url"]:
            c = ws.cell(i, 9)
            c.hyperlink = x["url"]
            c.font = LINK_FONT
        fmt = USD3 if x["precio"] < 0.1 else USD2
        ws.cell(i, 11).number_format = fmt
        ws.cell(i, 12).number_format = fmt
    last = len(datos) + 1
    rng = lambda c: f"${c}$2:${c}${last}"
    r = last + 2
    filas = []
    for nombre in PLACAS.values():
        filas.append((f"Subtotal {nombre}", f'=SUMIFS({rng("L")},{rng("A")},"{nombre}")'))
    filas.append(("Total sin DNP", f'=SUMIFS({rng("L")},{rng("M")},"<>Sí")'))
    filas.append(("Total con PoE", f"=SUM({rng('L')})"))
    pos = {}
    for k, (t, f) in enumerate(filas):
        ws.cell(r + k, 4, t)
        ws.cell(r + k, 12, f)
        ws.cell(r + k, 12).number_format = USD2
        for c in range(1, 15):
            ws.cell(r + k, c).font = BOLD
            ws.cell(r + k, c).fill = TOT_FILL
        pos[t] = r + k
    nr = r + len(filas) + 1
    ws.cell(nr, 1, (f"Nota: precios aproximados para lote de 100 unidades, sin ensamblado (PCBA), "
                    f"sin envío ni impuestos. Fecha: {FECHA}. Cantidades y precios son por 1 unidad de lector."))
    ws.cell(nr, 1).font = Font(italic=True)
    estilo_hdr(ws, 14)
    ws.auto_filter.ref = f"A1:N{last}"
    ws.freeze_panes = "A2"
    for i, w in enumerate([11, 22, 22, 42, 44, 18, 30, 26, 40, 10, 14, 12, 6, 40], 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    # totales en Python
    tot = {n: 0.0 for n in PLACAS.values()}
    sin = con = 0.0
    for x in datos:
        t = x["cant"] * x["precio"]
        tot[x["placa"]] += t
        con += t
        if x["dnp"] != "Sí":
            sin += t
    return datos, last, pos, tot, sin, con


def hoja_notas(ws):
    ws.title = "Notas"
    lineas = [
        "Supuestos del BOM EPSILON 1",
        f"Fecha de los precios: {FECHA}.",
        "Fabricación: precios aproximados para lote de 100 unidades, sin ensamblado (PCBA), sin envío ni impuestos.",
        "Prototipo: precios aproximados de AliExpress/MercadoLibre/Adafruit, sin envío ni impuestos.",
        "Fabricación: 'Total sin DNP' excluye las filas marcadas DNP (módulo PoE Ag9905MT; J7 cuesta 0).",
        "Fabricación: 'Total con PoE' suma todas las filas.",
        "Referencias en rango (p. ej. C16-C21) expandidas a texto; la cantidad proviene del CSV.",
        "Fuente: epsilon1/docs/EPSILON1-partes.csv. Regenerar con generar_bom.py.",
        "Mecánicos sin MPN real: proveedor local / fabricación a medida, sin link.",
    ]
    for l in lineas:
        ws.append([l])
    ws["A1"].font = BOLD
    ws.column_dimensions["A"].width = 120


def main():
    rows, avisos = leer_csv()
    wb = Workbook()
    p_total = hoja_prototipo(wb.active)
    datos, last, pos, tot, sin, con = hoja_fab(wb.create_sheet(), rows, avisos)
    hoja_notas(wb.create_sheet())
    wb.save(OUT)
    n_csv = sum(1 for d in rows if d["placa"] in PLACAS)
    print(f"Archivo: {OUT}")
    print(f"Filas CSV P/F/M: {n_csv} | filas Fabricación: {len(datos)} | última fila datos: {last}")
    print(f"Total prototipo:      {p_total:.2f} USD")
    for n, v in tot.items():
        print(f"Subtotal {n:<10}: {v:.3f} USD")
    print(f"Total sin DNP:        {sin:.3f} USD")
    print(f"Total con PoE:        {con:.3f} USD")
    for a in avisos:
        print("AVISO:", a)


if __name__ == "__main__":
    sys.exit(main())
