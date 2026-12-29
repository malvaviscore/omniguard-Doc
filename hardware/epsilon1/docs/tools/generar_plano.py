# -*- coding: utf-8 -*-
"""Genera docs/EPSILON1-plano.svg (hoja A3 420x297 mm, 1 unidad = 1 mm)."""
import math
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "EPSILON1-plano.svg"   # docs/EPSILON1-plano.svg
o = []          # elementos


def a(s):
    o.append(s)


def f(v):
    return ("%.3f" % v).rstrip("0").rstrip(".")


def esc(t):
    return t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def line(x1, y1, x2, y2, cls="o", extra=""):
    a(f'<line x1="{f(x1)}" y1="{f(y1)}" x2="{f(x2)}" y2="{f(y2)}" class="{cls}" {extra}/>')


def rect(x, y, w, h, cls="o", rx=0, extra=""):
    r = f' rx="{f(rx)}"' if rx else ""
    a(f'<rect x="{f(x)}" y="{f(y)}" width="{f(w)}" height="{f(h)}"{r} class="{cls}" {extra}/>')


def circ(x, y, r, cls="o", extra=""):
    a(f'<circle cx="{f(x)}" cy="{f(y)}" r="{f(r)}" class="{cls}" {extra}/>')


def text(x, y, t, cls="t", anchor="start", rot=None, extra=""):
    tr = f' transform="rotate({rot} {f(x)} {f(y)})"' if rot is not None else ""
    a(f'<text x="{f(x)}" y="{f(y)}" class="{cls}" text-anchor="{anchor}"{tr} {extra}>{esc(t)}</text>')


def path(d, cls="o", extra=""):
    a(f'<path d="{d}" class="{cls}" {extra}/>')


def ext(x1, y1, x2, y2):
    line(x1, y1, x2, y2, "e")


def dimh(x1, x2, y, t, above=True, cls="t2"):
    """Cota horizontal con flechas; texto sobre/bajo la linea."""
    line(x1, y, x2, y, "d", 'marker-start="url(#as)" marker-end="url(#ae)"')
    text((x1 + x2) / 2, y - 0.8 if above else y + 2.6, t, cls, "middle")


def dimv(y1, y2, x, t, left=True, cls="t2"):
    line(x, y1, x, y2, "d", 'marker-start="url(#as)" marker-end="url(#ae)"')
    text(x - 0.8 if left else x + 2.6, (y1 + y2) / 2, t, cls, "middle", rot=-90)


def centro_h(x1, x2, y):
    line(x1, y, x2, y, "c")


def centro_v(x, y1, y2):
    line(x, y1, x, y2, "c")


def leader(x1, y1, x2, y2):
    line(x1, y1, x2, y2, "l", 'marker-start="url(#dot)"')


# ------------------------------------------------------------------ cabecera
a('<?xml version="1.0" encoding="UTF-8"?>')
a('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 297" width="1680" height="1188" '
  'font-family="Arial, Helvetica, sans-serif">')
a('<title>EPSILON 1 - Plano de carcasa y placas - Rev. A1</title>')
a("""<defs>
<style>
 .o{fill:none;stroke:#000;stroke-width:.35}
 .of{fill:#fff;stroke:#000;stroke-width:.35}
 .m{fill:none;stroke:#000;stroke-width:.2}
 .d{stroke:#000;stroke-width:.15;fill:none}
 .e{stroke:#000;stroke-width:.1;fill:none}
 .l{stroke:#000;stroke-width:.12;fill:none}
 .c{stroke:#555;stroke-width:.12;stroke-dasharray:3 .8 .6 .8;fill:none}
 .hid{fill:none;stroke:#000;stroke-width:.2;stroke-dasharray:1.2 .8}
 .lim{fill:none;stroke:#000;stroke-width:.4;stroke-dasharray:1.4 1.2}
 .top{fill:#dbe8ff;stroke:#0044aa;stroke-width:.2}
 .bot{fill:#ffe0e0;stroke:#cc0000;stroke-width:.2;stroke-dasharray:.9 .5}
 .ant{fill:none;stroke:#e08000;stroke-width:.3}
 .pcb{fill:#f4fff4;stroke:#000;stroke-width:.35}
 .hole{fill:#fff;stroke:#000;stroke-width:.25}
 .warn{fill:none;stroke:#e00000;stroke-width:.3}
 .t{font-size:2.8px;fill:#000}
 .t2{font-size:2.4px;fill:#000}
 .ts{font-size:1.8px;fill:#000}
 .tb{font-size:3.4px;font-weight:bold;fill:#000}
 .th{font-size:3.6px;font-weight:bold;fill:#000}
 .tr{font-size:1.8px;fill:#0044aa}
 .tw{font-size:2.2px;fill:#d00000}
</style>
<marker id="ae" markerUnits="userSpaceOnUse" markerWidth="1.6" markerHeight=".8" refX="1.6" refY=".4" orient="auto"><path d="M0,0 L1.6,.4 L0,.8 z" fill="#000"/></marker>
<marker id="as" markerUnits="userSpaceOnUse" markerWidth="1.6" markerHeight=".8" refX="0" refY=".4" orient="auto"><path d="M1.6,0 L0,.4 L1.6,.8 z" fill="#000"/></marker>
<marker id="dot" markerUnits="userSpaceOnUse" markerWidth="1" markerHeight="1" refX=".5" refY=".5"><circle cx=".5" cy=".5" r=".35" fill="#000"/></marker>
<pattern id="hk" width="1.2" height="1.2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="1.2" stroke="#000" stroke-width=".13"/></pattern>
<pattern id="hb" width="1.2" height="1.2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="1.2" stroke="#0050b0" stroke-width=".13"/></pattern>
<pattern id="hr" width="1.2" height="1.2" patternUnits="userSpaceOnUse" patternTransform="rotate(135)"><line x1="0" y1="0" x2="0" y2="1.2" stroke="#b00000" stroke-width=".13"/></pattern>
</defs>""")
a('<rect x="0" y="0" width="420" height="297" fill="#fff"/>')
rect(5, 5, 410, 287, "o")

# =================================================================== 1. VISTA FRONTAL
FX, FY = 42, 58


def fx(x): return FX + x
def fy(y): return FY + y


text(FX - 30, 15, "1. VISTA FRONTAL", "th")
text(FX - 30, 20, "Carcasa 48 × 150 × 32 mm — coordenadas X desde la izquierda, Y desde ARRIBA", "t2")

# contorno, chaflan, eje
rect(fx(0), fy(0), 48, 150, "o", rx=4)
rect(fx(1), fy(1), 46, 148, "hid", rx=3)
centro_v(fx(24), fy(-4), fy(154))
text(fx(24) + 1, fy(-4.8), "eje X=24", "ts")

# OLED
rect(fx(24 - 11.85), fy(18.6 - 6.45), 23.7, 12.9, "o")
rect(fx(24 - 12.85), fy(18.6 - 7.45), 25.7, 14.9, "hid")
# LED
circ(fx(24), fy(33.5), 1.5, "o")
# NFC
rect(fx(7), fy(56 - 17), 34, 34, "m", rx=3)
rect(fx(7.8), fy(56 - 16.2), 32.4, 32.4, "m", rx=2.2)
cx0, cy0 = fx(24 - 6.5), fy(56)
circ(cx0, cy0, 1.4, "o", 'style="fill:#000"')
for r in (4, 8, 12):
    ca, sa = math.cos(math.radians(40)), math.sin(math.radians(40))
    path(f"M{f(cx0 + r*ca)},{f(cy0 - r*sa)} A{r},{r} 0 0 1 {f(cx0 + r*ca)},{f(cy0 + r*sa)}", "o",
         'style="stroke-width:.7"')
# teclas
for (yy, d) in ((88, 14), (102, 8)):
    circ(fx(24), fy(yy), d / 2, "o")
    circ(fx(24), fy(yy), d / 2 + 1.5, "hid")
    centro_h(fx(24) - d / 2 - 3, fx(24) + d / 2 + 3, fy(yy))
# microfono
circ(fx(6.5), fy(18), 0.5, "o")
circ(fx(6.5), fy(18), 3.2, "hid")
# parlante: ranuras recortadas por el circulo de Ø18
a(f'<clipPath id="clipspk"><circle cx="{f(fx(24))}" cy="{f(fy(129))}" r="9"/></clipPath>')
a('<g clip-path="url(#clipspk)">')
for i in range(-3, 4):
    rect(fx(24 + i * 2.4 - 0.6), fy(129 - 7), 1.2, 14, "o")
a('</g>')
circ(fx(24), fy(129), 9, "hid")
circ(fx(24), fy(129), 10.2, "m")
centro_h(fx(24) - 13, fx(24) + 13, fy(129))

# cotas ordenadas (Y) a la izquierda
bx = fx(-9)
line(bx, fy(0), bx, fy(150), "d")
for yy in (0, 18.6, 33.5, 56, 88, 102, 129, 150):
    line(bx - 1.2, fy(yy), bx + 1.2, fy(yy), "d")
    text(bx - 2, fy(yy) + 0.9, "18/18,6" if yy == 18.6 else ("%g" % yy).replace(".", ","), "t2", "end")
    ext(bx + 1.2, fy(yy), fx(0) - 0.5, fy(yy))
for yy, xx in ((18, 6.5), (18.6, 12.15), (33.5, 22.5), (56, 7), (88, 17), (102, 20), (129, 14.8)):
    line(fx(0), fy(yy), fx(xx), fy(yy), "e", 'stroke-dasharray=".8 .8"')
dimv(fy(0), fy(150), fx(-26), "150", left=True)
ext(fx(-26) - 1, fy(0), fx(0) - 0.5, fy(0))
ext(fx(-26) - 1, fy(150), fx(0) - 0.5, fy(150))
text(fx(-9) - 1, fy(-3.5), "Y (mm)", "ts", "end")

# cotas ordenadas (X) arriba
by = fy(-12)
line(fx(0), by, fx(48), by, "d")
for xx in (0, 6.5, 24, 48):
    line(fx(xx), by - 1.2, fx(xx), by + 1.2, "d")
    text(fx(xx), by - 2, ("%g" % xx).replace(".", ","), "t2", "middle")
ext(fx(0), by + 1.2, fx(0), fy(-0.5))
ext(fx(48), by + 1.2, fx(48), fy(-0.5))
ext(fx(24), by + 1.2, fx(24), fy(-5))
ext(fx(6.5), by + 1.2, fx(6.5), fy(16.2))
text(fx(-9) - 1, by + 0.9, "X (mm)", "ts", "end")
# ancho total abajo
dimh(fx(0), fx(48), fy(150) + 8, "48", above=False)
ext(fx(0), fy(150) + 0.5, fx(0), fy(150) + 9)
ext(fx(48), fy(150) + 0.5, fx(48), fy(150) + 9)
# dimensiones de tamano con flechas
dimh(fx(24 - 11.85), fx(24 + 11.85), fy(18.6) - 9.5, "23,7")
ext(fx(24 - 11.85), fy(18.6) - 6.45, fx(24 - 11.85), fy(18.6) - 10)
ext(fx(24 + 11.85), fy(18.6) - 6.45, fx(24 + 11.85), fy(18.6) - 10)
dimh(fx(7), fx(41), fy(56) + 19.5, "34", above=False)
ext(fx(7), fy(56) + 17, fx(7), fy(56) + 20.5)
ext(fx(41), fy(56) + 17, fx(41), fy(56) + 20.5)

# llamadas a la derecha
TX = fx(48) + 9
calls = [
    (18.6, 36, 6.45, 17, ["Ventana OLED 23,7 × 12,9 en (24; 18,6)", "rebaje acrílico 0,8: 25,7 × 14,9"]),
    (33.5, 25.5, 0, 31, ["Guía de luz LED Ø3 en (24; 33,5)"]),
    (56, 41, 0, 52, ["Zona NFC 34 × 34 R3, bajorrelieve 0,3", "centro (24; 56) + ícono de ondas"]),
    (88, 31, 0, 84, ["Tecla LLAMADA Ø14 en (24; 88)", "(manguito guía interior)"]),
    (102, 28, 0, 99, ["Tecla FUNCIÓN Ø8 en (24; 102)"]),
    (129, 33, 0, 124, ["Parlante: 7 ranuras 1,2 × 14 en Ø18", "centro (24; 129), anillo Ø20,4 (Z 25-30)"]),
]
for (yy, xx, _, ty, lines_) in calls:
    leader(fx(xx), fy(yy), TX - 1, fy(ty) - 0.8)
    for i, ln in enumerate(lines_):
        text(TX, fy(ty) + 3.1 * i, ln, "t2")
line(fx(6.5), fy(18) - 3.2, fx(6.5), fy(-8), "l")
line(fx(6.5), fy(-8), TX - 1, fy(-8), "l", 'marker-start="url(#dot)"')
text(TX, fy(-9), "Micrófono Ø1,0 en (6,5; 18,0)", "t2")
text(TX, fy(-6), "izq. del OLED · anillo junta Ø6,4 / Ø3,2", "t2")
text(TX, fy(143.5), "Cara inferior: agujero Ø3,4 (tornillo anti-vandálico)", "t2")
text(TX, fy(146.7), "en X=24, Z=9 — ver corte A-A", "t2")
text(TX, fy(138.5), "R esquinas 4 · chaflán frontal 1 · pared 2", "t2")

# =================================================================== 2. CORTE LATERAL
SX, SY = 168, 72


def sx(z): return SX + z
def sy(y): return SY + y


text(SX - 4, 15, "2. CORTE A-A (X=24)", "th")
text(SX - 4, 20, "Apilado en Z. Z=0 pared (izq.), Z=32 frente (der.)", "t2")


def hat(z0, z1, y0, y1, pat="hk", stroke="#000"):
    a(f'<rect x="{f(sx(z0))}" y="{f(sy(y0))}" width="{f(z1 - z0)}" height="{f(y1 - y0)}" '
      f'fill="url(#{pat})" stroke="{stroke}" stroke-width=".2"/>')


def blank(z0, z1, y0, y1):
    a(f'<rect x="{f(sx(z0))}" y="{f(sy(y0))}" width="{f(z1 - z0)}" height="{f(y1 - y0)}" fill="#fff"/>')


# cuerpo: polilinea en C con chaflan
pts = [(0, 0), (31, 0), (32, 1), (32, 149), (31, 150), (0, 150), (0, 148), (30, 148), (30, 2), (0, 2)]
a('<polygon points="' + " ".join(f"{f(sx(z))},{f(sy(y))}" for z, y in pts) +
  '" fill="url(#hk)" stroke="#000" stroke-width=".35"/>')
# aberturas del frente en el plano X=24 (blanco + lineas de borde)
for (y0, y1) in ((12.15, 25.05), (32, 35), (81, 95), (98, 106), (122, 136)):
    blank(29.9, 32.1, y0, y1)
    line(sx(30), sy(y0), sx(32), sy(y0), "o")
    line(sx(30), sy(y1), sx(32), sy(y1), "o")
# rebaje OLED
blank(29.9, 30.9, 11.15, 26.05)
line(sx(30), sy(11.15), sx(30.9), sy(11.15), "o")
line(sx(30), sy(26.05), sx(30.9), sy(26.05), "o")
line(sx(30.9), sy(11.15), sx(30.9), sy(12.15), "o")
line(sx(30.9), sy(26.05), sx(30.9), sy(25.05), "o")
# bajorrelieve NFC 0,3 mm (Y 39-73)
blank(31.7, 32.05, 39, 73)
line(sx(31.7), sy(39), sx(31.7), sy(73), "o")
# agujero anti-vandalico Z=9 en la pared inferior
blank(7.3, 10.7, 147.9, 150.1)
line(sx(7.3), sy(148), sx(7.3), sy(150), "o")
line(sx(10.7), sy(148), sx(10.7), sy(150), "o")
# boss del tornillo anti-vandalico
hat(5, 7.3, 146.5, 148)
hat(10.7, 13, 146.5, 148)
# manguitos, tubos, anillos, nervios
for (y0, y1) in ((79.5, 81), (95, 96.5), (96.5, 98), (106, 107.5)):
    hat(28, 30, y0, y1)
hat(28.2, 30, 30.8, 32)
hat(28.2, 30, 35, 36.2)
hat(25, 30, 116.8, 119)
hat(25, 30, 139, 141.2)
hat(28.6, 30, 75.4, 76.6)
hat(28.6, 30, 111.4, 112.6)

# tapa (azul)
for (y0, y1) in ((2.2, 25), (35, 85), (95, 98), (142, 144.3)):
    hat(1.5, 3.5, y0, y1, "hb", "#0050b0")
# anillos de separadores (no estan en X=24 -> no se muestran)
# placa de pared (rojo)
for (y0, y1) in ((6.5, 27.9), (32.1, 87.9), (92.1, 98), (142, 145)):
    hat(0, 1.5, y0, y1, "hr", "#b00000")
hat(0, 13, 145, 146.5, "hr", "#b00000")   # pestana inferior
blank(7.4, 10.6, 145, 146.5)
line(sx(7.4), sy(145), sx(7.4), sy(146.5), "o")
line(sx(10.6), sy(145), sx(10.6), sy(146.5), "o")

# PCB (verde)
a(f'<rect x="{f(sx(17.5))}" y="{f(sy(6))}" width="1.6" height="128" fill="#8fd18f" stroke="#000" stroke-width=".2"/>')
a(f'<rect x="{f(sx(26.1))}" y="{f(sy(6))}" width="1.6" height="108" fill="#8fd18f" stroke="#000" stroke-width=".2"/>')


def comp(z0, z1, y0, y1, cls, lbl=None):
    rect(sx(z0), sy(y0), z1 - z0, y1 - y0, cls)
    if lbl:
        text(sx((z0 + z1) / 2), sy((y0 + y1) / 2) + 0.7, lbl, "ts", "middle")


# componentes en el plano de corte (relleno) y proyectados (trazos)
comp(4.5, 17.5, 94, 115, "top", "PS1")            # PoE (DNP)
comp(19.1, 26.1, 104.9, 109.1, "top", "")         # J5/J10
comp(27.7, 29.15, 8.97, 28.23, "top", "")         # OLED
comp(29.15, 29.65, 8.97, 28.23, "bot", "")        # espuma
comp(27.7, 29.2, 85.45, 90.55, "top", "")         # SW1
comp(27.7, 29.2, 99.45, 104.55, "top", "")        # SW2
comp(25, 30, 119, 139, "top", "")                 # parlante
comp(4, 17.5, 113.75, 135.05, "hid", "J1")         # RJ45 (X 29-45, proyectado)
comp(5, 17.5, 95.5, 118.5, "hid", "J2")            # bornera 6p
comp(5, 17.5, 118.75, 131.25, "hid", "J3")         # bornera 3p
comp(4.5, 17.5, 63, 69, "hid", "SW3")              # tamper
comp(19.1, 22.4, 6.9, 38.3, "hid", "U1")           # ESP32
comp(19.1, 24.3, 85.25, 91.75, "hid", "K1")        # rele
comp(0, 5, 65, 66.5, "hid", "")                    # pestana tamper de la placa de pared (3,5 hacia adentro)
text(sx(5.6), sy(66) + 0.7, "tamper", "ts")
comp(6.75, 14.75, 135.05, 141, "hid", "ficha")     # ficha RJ45 acodada 90 grados
comp(0, 6.75, 136, 141, "hid", "")                 # cable hacia la pared por la ventana
# textos pequenos de componentes del plano de corte
text(sx(2.5) - 0.3, sy(104.5), "PoE PS1", "ts", "end", rot=-90) if False else None
# espacio de tapas y zonas
for (zz, yy, t) in ((10.5, 40, "zona trasera"), ):
    pass

# cotas verticales (Y) a la izquierda del corte
dimv(sy(0), sy(150), sx(-9), "150")
ext(sx(-9) - 1, sy(0), sx(0) - 0.5, sy(0))
ext(sx(-9) - 1, sy(150), sx(0) - 0.5, sy(150))
dimv(sy(98), sy(142), sx(-3), "44", cls="ts")
ext(sx(-3) - 1, sy(98), sx(0), sy(98))
ext(sx(-3) - 1, sy(142), sx(0), sy(142))
# profundidad total abajo
dimh(sx(0), sx(32), sy(150) + 8, "32", above=False)
ext(sx(0), sy(150) + 0.5, sx(0), sy(150) + 9)
ext(sx(32), sy(150) + 0.5, sx(32), sy(150) + 9)
text(sx(16), sy(150) + 15, "Profundidad total 32 (límite BioEntry 37)", "t2", "middle")
# agujero anti-vandalico
leader(sx(9), sy(150), sx(18), sy(154.5))
text(sx(18.5), sy(155.3), "Ø3,4 · Z=9 (tornillo M3", "ts")
text(sx(18.5), sy(157.5), "anti-vandálico, pestaña M3)", "ts")

# etiquetas de capas (arriba, escalonadas)
capas = [
    (0, 1.5, "Z 0–1,5   Placa de pared inox 1,5 (encastrada en el cuerpo)"),
    (1.5, 3.5, "Z 1,5–3,5   Tapa trasera 2,0 (ventana de cables 38×44)"),
    (3.5, 17.5, "Z 3,5–17,5   Zona trasera 14,0 (RJ45, PoE, borneras, tamper)"),
    (17.5, 19.1, "Z 17,5–19,1   PLACA PRINCIPAL 1,6 (4 capas)"),
    (19.1, 26.1, "Z 19,1–26,1   Entre placas 7,0 (comp. ≤6) + J5/J10"),
    (26.1, 27.7, "Z 26,1–27,7   PLACA FRONTAL 1,6 (2 capas)"),
    (27.7, 30, "Z 27,7–30,0   Zona frontal 2,3 (OLED, teclas)"),
    (30, 32, "Z 30–32   Frente 2,0"),
]
n = len(capas)
for k, (z0, z1, t) in enumerate(capas):
    xm = sx((z0 + z1) / 2)
    yk = SY - 5 - 4.4 * (n - 1 - k)
    line(xm, SY, xm, yk, "l", 'marker-start="url(#dot)"')
    text(xm + 0.8, yk - 0.5, t, "t2")
# cotas de apilado a la derecha del corte (cadena)
cz = [0, 1.5, 3.5, 17.5, 19.1, 26.1, 27.7, 30, 32]
for i in range(len(cz)):
    pass

# =================================================================== 3. PLACA PRINCIPAL
PX, PY = 250, 62


def px(x): return PX + x
def py(y): return PY + y


text(PX - 4, 15, "3. PLACA PRINCIPAL", "th")
text(PX - 4, 20, "43 × 128 × 1,6 (4 capas)", "t2"); text(PX - 4, 24, "Azul: cara superior · Rojo: cara inferior", "t2")
text(PX - 4, 28, "Origen: esq. sup.-izq. = X 2,5 · Y 6 carcasa", "t2")


def parts(px_, py_, lst):
    for (ref, x, y, w, h, cara, lbl_dy) in lst:
        cls = "top" if cara == "t" else "bot"
        rect(px_(x - w / 2), py_(y - h / 2), w, h, cls)
        sz = "tr" if cara == "t" else "tw"
        if w >= 4 and h >= 2.4:
            text(px_(x), py_(y) + 0.7, ref, "ts", "middle")
        else:
            text(px_(x), py_(y) + lbl_dy, ref, "ts", "middle")


rect(px(0), py(0), 43, 128, "pcb")
principal = [
    # ref, x, y, w, h, cara, dy etiqueta (si no cabe)
    ("U1", 11, 16.6, 18, 31.4, "t", 0),
    ("U2", 31, 20, 7, 7, "t", 0),
    ("Y1", 38.5, 12, 3.2, 2.5, "t", -2.2),
    ("U3", 28, 42, 2.1, 1.6, "t", -2.2),
    ("L1", 36, 42, 4, 4, "t", 0),
    ("U4", 28, 52, 2.9, 1.6, "t", -2.2),
    ("L2", 34, 52, 2.5, 2, "t", -2.2),
    ("F1", 8, 42, 4.5, 3.2, "t", 0),
    ("D1", 8, 50, 4.6, 3.6, "t", 0),
    ("D2", 16, 50, 4.3, 2.6, "t", 0),
    ("D3", 16, 58, 4.3, 2.6, "t", 0),
    ("U6", 6, 80, 4.4, 3.6, "t", 0),
    ("U7", 13, 80, 4.4, 3.6, "t", 0),
    ("U8", 20, 80, 4.4, 3.6, "t", 0),
    ("K1", 33, 82, 10, 6.5, "t", 0),
    ("Q1", 33, 72, 2.9, 1.3, "t", -2),
    ("D4", 38, 72, 2.7, 1.6, "t", -2),
    ("J5", 21.5, 101, 14.5, 4.2, "t", 0),
    ("U5", 33, 116, 3, 3, "t", -2.4),
    ("J6", 39, 122, 5, 3.5, "t", 0),
    ("U9", 12, 112, 2.9, 1.6, "t", -2.2),
    ("J1", 34.5, 118.4, 15.9, 21.3, "b", 0),
    ("PS1", 17.5, 98.5, 14, 21, "b", 0),
    ("J2", 5.5, 101, 7.6, 23, "b", 0),
    ("J3", 5.5, 119, 7.6, 12.5, "b", 0),
    ("SW3", 34, 60, 6, 6, "b", 0),
    ("J7", 30, 40, 2, 8, "b", 0),
]
# primero los de la cara inferior (debajo), luego los superiores
parts(px, py, [p for p in principal if p[5] == "b"])
parts(px, py, [p for p in principal if p[5] == "t"])
# agujeros de montaje
holes1 = [("A", 39.5, 3.5), ("B", 3.5, 85), ("C", 40, 100), ("D", 14.5, 124.5)]
for (nm, hx, hy) in holes1:
    circ(px(hx), py(hy), 1.35, "hole")
    text(px(hx) + (-2.2 if hx > 30 else 2.2), py(hy) + 0.7, nm, "tb", "end" if hx > 30 else "start")
# avisos de conflicto agujero/componente
# ficha RJ45 acodada 90 grados (patch cord): cuerpo fuera del jack y cable hacia la pared
rect(px(34.5 - 5.85), py(129.05), 11.7, 6, "hid")
circ(px(34.5), py(132.05), 2.5, "hid")
text(px(34.5), py(134.4), "ficha 90°", "ts", "middle")
rect(px(34 - 2.5), py(59), 5, 1.5, "o")   # pestana tamper
# cotas
dimh(px(0), px(43), py(128) + 8, "43", above=False)
ext(px(0), py(128) + .5, px(0), py(128) + 9)
ext(px(43), py(128) + .5, px(43), py(128) + 9)
dimv(py(0), py(128), px(-7), "128")
ext(px(-7) - 1, py(0), px(0) - .5, py(0))
ext(px(-7) - 1, py(128), px(0) - .5, py(128))
text(px(21.5), py(143), "4 agujeros Ø2,7 (M2,5): A (39,5; 3,5) B (3,5; 85)", "t2", "middle")
text(px(21.5), py(146.5), "C (40; 100) D (14,5; 124,5) · sep. M2,5×14 (A-D)", "t2", "middle")
text(px(21.5), py(150), "Carcasa = placa + (2,5; 6) · Tamper (34; 60)", "t2", "middle")

# =================================================================== 4. PLACA FRONTAL
QX, QY = 306, 62


def qx(x): return QX + x
def qy(y): return QY + y


text(QX - 4, 15, "4. PLACA FRONTAL", "th")
text(QX - 4, 20, "43 × 108 × 1,6 (2 capas)", "t2"); text(QX - 4, 24, "Azul: cara frontal · Rojo: cara trasera", "t2")
text(QX - 4, 28, "Naranja: antena NFC impresa", "t2")
rect(qx(0), qy(0), 43, 108, "pcb")
# ferrita 40x40 (trasera) y antena
rect(qx(21.5 - 20), qy(50 - 20), 40, 40, "hid")
rect(qx(3.5), qy(32), 36, 36, "ant")
rect(qx(5), qy(33.5), 33, 33, "ant")
rect(qx(6.5), qy(35), 30, 30, "ant")
text(qx(21.5), qy(50) + 1, "ANT 36×36", "ts", "middle")
text(qx(21.5), qy(50) + 4, "(ferrita 40×40 detrás)", "ts", "middle")
frontal = [
    ("J11", 21.5, 27.5, 18, 4, "b", 0),
    ("U10", 14, 76, 5, 5, "b", 0),
    ("Y10", 6, 76, 3.2, 2.5, "b", -2.2),
    ("MK1", 4, 12, 3.5, 2.65, "b", 3.6),
    ("J10", 21.5, 101, 14.5, 4.2, "b", 0),
    ("DS1", 21.5, 12.6, 26.7, 19.26, "t", 0),
    ("D10", 21.5, 27.5, 2, 2, "t", 3.2),
    ("SW1", 21.5, 82, 5.1, 5.1, "t", 0),
    ("SW2", 21.5, 96, 5.1, 5.1, "t", 0),
]
parts(qx, qy, [p for p in frontal if p[5] == "b"])
rect(qx(20), qy(70), 20, 4, "bot")
text(qx(30), qy(72) + 0.7, "L10-L11 C10-C17", "ts", "middle")
parts(qx, qy, [p for p in frontal if p[5] == "t"])
rect(qx(21.5 - 8.5), qy(23.8 - .6), 17, 1.2, "o")   # ranura FPC
text(qx(21.5 + 9.5), qy(23.8) + 0.6, "ranura FPC 17×1,2", "ts")
circ(qx(4), qy(12), 0.4, "hole")
circ(qx(21.5), qy(82), 7, "hid")
circ(qx(21.5), qy(96), 4, "hid")
text(qx(21.5 + 7.6), qy(82) + 0.7, "tecla Ø14", "ts")
text(qx(21.5 + 4.6), qy(96) + 0.7, "tecla Ø8", "ts")
holes2 = [("A", 39.5, 3.5), ("B", 3.5, 85), ("C", 40, 100)]
for (nm, hx, hy) in holes2:
    circ(qx(hx), qy(hy), 1.35, "hole")
    text(qx(hx) + (-2.2 if hx > 30 else 2.2), qy(hy) + 0.7, nm, "tb", "end" if hx > 30 else "start")
dimh(qx(0), qx(43), qy(108) + 8, "43", above=False)
ext(qx(0), qy(108) + .5, qx(0), qy(108) + 9)
ext(qx(43), qy(108) + .5, qx(43), qy(108) + 9)
dimv(qy(0), qy(108), qx(-7), "108")
ext(qx(-7) - 1, qy(0), qx(0) - .5, qy(0))
ext(qx(-7) - 1, qy(108), qx(0) - .5, qy(108))
text(qx(21.5), qy(123), "3 agujeros Ø2,7: A (39,5; 3,5) B (3,5; 85)", "t2", "middle")
text(qx(21.5), qy(126.5), "C (40; 100) — mismos puntos que la principal", "t2", "middle")
text(qx(21.5), qy(130), "Separadores M2,5×7 (A, B, C) a la principal", "t2", "middle")

# =================================================================== 5. COMPARATIVA
CX, CY = 363, 58
text(CX - 8, 15, "5. LÍMITE BioEntry", "th")
text(CX - 8, 20, "Punteado 50×160×37", "t2"); text(CX - 8, 24, "Trazo 48×150×32", "t2")
rect(CX, CY, 50, 160, "lim")
rect(CX + 1, CY + 5, 48, 150, "o", rx=4)
text(CX + 25, CY + 80, "EPSILON 1", "tb", "middle")
text(CX + 25, CY + 85, "48 × 150 × 32", "t", "middle")
text(CX + 25, CY + 12, "BioEntry Plus", "t2", "middle")
text(CX + 25, CY + 15.5, "50 × 160 × 37", "t2", "middle")
dimh(CX, CX + 50, CY + 160 + 6, "50", above=False)
dimh(CX + 1, CX + 49, CY + 160 + 12, "48", above=False)
ext(CX, CY + 160 + .5, CX, CY + 160 + 7)
ext(CX + 50, CY + 160 + .5, CX + 50, CY + 160 + 7)
ext(CX + 1, CY + 155 + .5, CX + 1, CY + 160 + 13)
ext(CX + 49, CY + 155 + .5, CX + 49, CY + 160 + 13)
dimv(CY, CY + 160, CX - 5, "160")
dimv(CY + 5, CY + 155, CX - 10, "150")
ext(CX - 11, CY, CX - .5, CY)
ext(CX - 11, CY + 5, CX + .5, CY + 5)
ext(CX - 11, CY + 155, CX + .5, CY + 155)
ext(CX - 11, CY + 160, CX - .5, CY + 160)
# profundidad
DY = CY + 160 + 22
text(CX, DY - 1.5, "Profundidad:", "t2")
rect(CX, DY, 37, 4, "lim")
rect(CX, DY + 6, 32, 4, "o")
text(CX + 38.5, DY + 3, "37", "t2")
text(CX + 33.5, DY + 9, "32", "t2")
text(CX, DY + 15, "Margen: −2 / −10 / −5 mm (ancho/alto/prof.)", "t2")

# =================================================================== NOTAS Y LEYENDA (abajo)
NY = 224
text(12, NY, "NOTAS", "tb")
notas = [
    "1. Medidas en mm. Escala 1:1 (hoja A3 420 × 297). Fuente de verdad: EPSILON1-diseno.md §6.",
    "2. Coordenadas: X ancho (izq.→der. mirando el frente), Y alto desde ARRIBA, Z profundidad (0 = pared, 32 = frente).",
    "3. Apilado Z: 1,5 + 2,0 + 14,0 + 1,6 + 7,0 + 1,6 + 2,3 + 2,0 = 32,0 mm.",
    "4. Cuerpo y tapa: PC/ABS V-0 UV. Placa de pared: acero inox 1,5 mm con 2 ganchos y pestaña M3 en X=24, Z=9.",
    "5. Ventana de cables 38 × 44 (X 5–43, Y 98–142) en tapa y placa de pared. Agujeros de pared Ø4,2 en X=24, Y=30 y 90.",
    "6. Componentes de las PCB: huellas estimadas del CSV (EPSILON1-partes.csv); verificar contra planos del fabricante.",
    "7. Líneas de trazos en el corte = componentes fuera del plano X=24 (proyectados): J1 RJ45, J2/J3 borneras, SW3 tamper, U1, K1.",
    "8. Rev. A1: agujeros A-D sin componentes; tamper = pestaña plegada 3,5 de la placa de pared por el agujero Ø8 de la tapa; RJ45 con ficha acodada 90°.",
]
for i, t in enumerate(notas):
    text(12, NY + 4.0 * (i + 1), t, "t2")

# leyenda
LX = 215
text(LX, NY, "LEYENDA", "tb")
rect(LX, NY + 2, 6, 3, "top"); text(LX + 8, NY + 4.4, "componente cara superior / frente", "t2")
rect(LX, NY + 7, 6, 3, "bot"); text(LX + 8, NY + 9.4, "componente cara inferior / trasera", "t2")
rect(LX, NY + 12, 6, 3, "hid"); text(LX + 8, NY + 14.4, "oculto / tecla / proyectado", "t2")
rect(LX, NY + 17, 6, 3, "ant"); text(LX + 8, NY + 19.4, "antena NFC impresa", "t2")
a(f'<rect x="{LX}" y="{NY + 22}" width="6" height="3" fill="url(#hk)" stroke="#000" stroke-width=".2"/>'); text(LX + 8, NY + 24.4, "cuerpo (corte)", "t2")
a(f'<rect x="{LX + 40}" y="{NY + 22}" width="6" height="3" fill="url(#hb)" stroke="#0050b0" stroke-width=".2"/>'); text(LX + 48, NY + 24.4, "tapa", "t2")
a(f'<rect x="{LX + 66}" y="{NY + 22}" width="6" height="3" fill="url(#hr)" stroke="#b00000" stroke-width=".2"/>'); text(LX + 74, NY + 24.4, "placa de pared", "t2")

# =================================================================== CAJETIN
TY = 262
rect(10, TY, 400, 25, "o")
line(10, TY + 12.5, 410, TY + 12.5, "m")
for xx in (230, 300, 345):
    line(xx, TY, xx, TY + 25, "m")
text(14, TY + 8.5, "EPSILON 1 — Lector NFC/RFID + interfonía SIP para OmniControl", "th")
text(14, TY + 20, "PLANO DE CARCASA Y PLACAS (vista frontal · corte A-A · PCB principal y frontal · límite BioEntry)", "t")
text(234, TY + 5, "REVISIÓN", "ts"); text(234, TY + 10.5, "Rev. A1", "tb")
text(234, TY + 17, "FECHA", "ts"); text(234, TY + 22.5, "2026-12-08", "tb")
text(304, TY + 5, "ESCALA", "ts"); text(304, TY + 10.5, "1:1 (A3)", "tb")
text(304, TY + 17, "UNIDADES", "ts"); text(304, TY + 22.5, "MEDIDAS EN MM", "tb")
text(349, TY + 5, "ESTADO", "ts"); text(349, TY + 10.5, "Preliminar", "tb")
text(349, TY + 17, "ARCHIVO", "ts"); text(349, TY + 22.5, "EPSILON1-plano.svg", "t2")

a('</svg>')
OUT.write_text("\n".join(o), encoding="utf-8")
print("escrito", OUT, OUT.stat().st_size)
