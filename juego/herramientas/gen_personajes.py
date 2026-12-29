"""Personajes y objetos redondos hechos por programa: piezas rígidas (esferoides, tubos y discos) con la luz ya
calculada en cada vértice, su copia agrandada para el contorno negro y las poses clave de la animación.
Espacio del modelo: x a la derecha del personaje, y hacia arriba, z al frente (256 = 1 m).
Deja una vista de control en la carpeta de obra."""
import math
import sys
from comun_gen import *

# articulaciones (las mismas para los tres personajes)
RAIZ, TORSO, CABEZA, BRAZO_I, ANTE_I, BRAZO_D, ANTE_D, MUSLO_I, PIERNA_I, MUSLO_D, PIERNA_D, COLA = range(12)
NJ = 12
PADRE = [0, RAIZ, TORSO, TORSO, BRAZO_I, TORSO, BRAZO_D, RAIZ, MUSLO_I, RAIZ, MUSLO_D, RAIZ]

# expresiones y ojos (máscara de pieza)
NEUTRA, CONTENTA, ASUSTADA, ENOJADA = 1, 2, 4, 8
ABIERTOS, CERRADOS = 16, 32

SIN_CONTORNO = 1


def norm(v):
    l = math.sqrt(sum(c * c for c in v)) or 1.0
    return tuple(c / l for c in v)


def resta(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def mas(a, b, k=1.0):
    return (a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k)


def cruz(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def punto(a, b):
    return sum(x * y for x, y in zip(a, b))


LUZ = norm((-0.38, 0.78, 0.50))


def iluminar(c, n, plano=False):
    if plano:
        return c
    d = punto(n, LUZ)
    f = 0.74 + 0.34 * max(0.0, d) - 0.10 * max(0.0, -d)
    brillo = 26 * max(0.0, d) ** 6
    contraluz = max(0.0, -n[2]) * 0.10
    out = [c[0] * f + brillo + 10 * contraluz, c[1] * f + brillo + 30 * contraluz, c[2] * f + brillo + 90 * contraluz]
    return tuple(max(0, min(255, int(v))) for v in out)


class Pieza:
    def __init__(self, junta, verts, tris, color, grosor, sesgo=0, mascara=0, plano=False, centro=None, facetado=False):
        self.junta, self.sesgo, self.mascara = junta, sesgo, mascara
        self.verts = verts
        cen = centro or tuple(sum(v[k] for v in verts) / len(verts) for k in range(3))
        self.centro = cen
        self.flags = 0 if grosor else SIN_CONTORNO
        # orientar hacia fuera y calcular normales suaves
        normales = [[0.0, 0.0, 0.0] for _ in verts]
        orientados = []
        for a, b, c in tris:
            n = cruz(resta(verts[b], verts[a]), resta(verts[c], verts[a]))
            med = tuple((verts[a][k] + verts[b][k] + verts[c][k]) / 3 for k in range(3))
            fuera = (0, 0, 1) if plano else resta(med, cen)
            if punto(n, fuera) < 0:
                b, c = c, b
                n = tuple(-x for x in n)
            orientados.append((a, b, c))
            for i in (a, b, c):
                for k in range(3):
                    normales[i][k] += n[k]
        normales = [norm(n) for n in normales]
        self.tris = []
        for a, b, c in orientados:
            med = tuple((verts[a][k] + verts[b][k] + verts[c][k]) / 3 for k in range(3))
            base = color(med) if callable(color) else color
            nc = norm(cruz(resta(verts[b], verts[a]), resta(verts[c], verts[a]))) if facetado else None
            self.tris.append(((a, b, c), [iluminar(base, nc if facetado else normales[i], plano) for i in (a, b, c)]))
        self.contorno = [mas(mas(cen, resta(v, cen), 1.04 if grosor else 1.0), n, grosor) for v, n in zip(verts, normales)]


def esferoide(junta, c, r, seg, anillos, color, grosor, ry_abajo=None, fase=0.5, **kw):
    rx, ry, rz = r
    rya = ry if ry_abajo is None else ry_abajo
    v = [(c[0], c[1] - rya, c[2])]
    for i in range(1, anillos):
        lat = -math.pi / 2 + math.pi * i / anillos
        for j in range(seg):
            a = (j + fase) / seg * 2 * math.pi
            v.append((c[0] + rx * math.cos(lat) * math.sin(a), c[1] + (rya if lat < 0 else ry) * math.sin(lat),
                      c[2] + rz * math.cos(lat) * math.cos(a)))
    v.append((c[0], c[1] + ry, c[2]))
    t = []
    u = len(v) - 1
    for j in range(seg):
        k = (j + 1) % seg
        t.append((0, 1 + k, 1 + j))
        base = 1 + (anillos - 2) * seg
        t.append((u, base + j, base + k))
        for i in range(anillos - 2):
            a, b = 1 + i * seg, 1 + (i + 1) * seg
            t.append((a + j, a + k, b + k))
            t.append((a + j, b + k, b + j))
    return Pieza(junta, v, t, color, grosor, **kw)


def tubo(junta, p0, p1, r0, r1, lados, color, grosor, tapa0=False, tapa1=False, **kw):
    d = norm(resta(p1, p0))
    ref = (0, 0, 1) if abs(d[2]) < 0.9 else (1, 0, 0)
    u = norm(cruz(d, ref))
    w = cruz(d, u)

    def anillo(c, r):
        return [tuple(c[k] + r * (math.cos(t) * u[k] + math.sin(t) * w[k]) for k in range(3))
                for t in ((i + 0.5) / lados * 2 * math.pi for i in range(lados))]
    v = anillo(p0, r0) + anillo(p1, r1)
    t = []
    for j in range(lados):
        k = (j + 1) % lados
        t += [(j, k, lados + k), (j, lados + k, lados + j)]
    for tapa, base, p, r, s in ((tapa0, 0, p0, r0, -1), (tapa1, lados, p1, r1, 1)):
        if tapa:
            i = len(v)
            v.append(mas(p, d, s * r * 0.75))
            t += [(base + j, base + (j + 1) % lados, i) for j in range(lados)]
    return Pieza(junta, v, t, color, grosor, **kw)


def disco(junta, c, rx, ry, n, color, incl=0.0, fase=0.0, **kw):
    """Cara plana mirando al frente (ojos, pupilas, bocas): sin contorno y de un solo lado."""
    v = []
    for i in range(n):
        a = (i + fase) / n * 2 * math.pi
        x, y = rx * math.sin(a), ry * math.cos(a)
        v.append((c[0] + x * math.cos(incl) - y * math.sin(incl), c[1] + x * math.sin(incl) + y * math.cos(incl), c[2]))
    t = [(0, i, i + 1) for i in range(1, n - 1)]
    return Pieza(junta, v, t, color, 0, plano=True, **kw)


def placa(junta, pts, color, **kw):
    t = [(0, i, i + 1) for i in range(1, len(pts) - 1)]
    return Pieza(junta, pts, t, color, 0, plano=True, **kw)


def parche(junta, elip, radios, cx, cy, ax, ay, n, color, **kw):
    """Mancha de color pegada a la parte de delante de un esferoide (pecho, panza): un abanico que sigue su superficie."""
    def z(x, y):
        q = 1 - ((x - elip[0]) / radios[0]) ** 2 - ((y - elip[1]) / radios[1]) ** 2
        return elip[2] + radios[2] * math.sqrt(max(0.05, q)) + 5
    pts = [(cx, cy, z(cx, cy) + 6)]
    for i in range(n + 1):
        a = i / n * 2 * math.pi
        x, y = cx + ax * math.sin(a), cy + ay * math.cos(a)
        pts.append((x, y, z(x, y)))
    t = [(0, i, i + 1) for i in range(1, n + 1)]
    return Pieza(junta, pts, t, color, 0, plano=True, **kw)


BLANCO = (250, 250, 246)
NEGRO = (26, 22, 34)


def beto():
    piel = (246, 186, 140)
    azul = (61, 107, 255)
    camisa = (214, 226, 248)
    marino = (46, 56, 104)
    cuero = (88, 60, 50)
    cano = (172, 174, 184)          # bigote, cejas y pelo
    G = 9
    p = []
    # cabeza (junta en el cuello)
    p.append(esferoide(CABEZA, (0, 70, 0), (80, 74, 72), 8, 4, piel, G))
    # gorra de guardia: copa alta, visera corta y escudo
    p.append(esferoide(CABEZA, (0, 126, -5), (84, 62, 80), 6, 3, azul, G, ry_abajo=18, sesgo=-24))
    p.append(esferoide(CABEZA, (0, 111, 74), (50, 8, 32), 4, 2, (34, 48, 120), 7, sesgo=-34, fase=0.0))
    p.append(placa(CABEZA, [(-17, 158, 72), (17, 158, 72), (16, 140, 80), (0, 128, 84), (-16, 140, 80)], (255, 208, 60), sesgo=-44))
    for s in (-1, 1):
        p.append(disco(CABEZA, (s * 27, 84, 74), 15, 17, 6, BLANCO, mascara=ABIERTOS, sesgo=-10))
        p.append(disco(CABEZA, (s * 24, 81, 78), 8, 10, 5, NEGRO, mascara=ABIERTOS, sesgo=-22))
        p.append(placa(CABEZA, [(s * 27 - 15, 82, 77), (s * 27 + 15, 82, 77), (s * 27 + 10, 75, 77), (s * 27 - 10, 75, 77)],
                       (110, 62, 46), mascara=CERRADOS, sesgo=-10))
        # bigote de morsa: dos matas gruesas que caen
        p.append(esferoide(CABEZA, (s * 22, 45, 74), (30, 17, 16), 4, 2, cano, 5, sesgo=-26, fase=0.0))
        p.append(placa(CABEZA, [(s * 26, 48, 90), (s * 52, 42, 74), (s * 50, 12, 72), (s * 34, 26, 82)], cano, sesgo=-30))
        # pelo canoso a los costados
        p.append(placa(CABEZA, [(s * 80, 108, 8), (s * 88, 102, -40), (s * 80, 62, -34), (s * 86, 80, -4)], cano, sesgo=-12))
        p.append(esferoide(CABEZA, (s * 81, 62, 4), (12, 17, 12), 3, 2, piel, 6, fase=0.0))
        for masc, dentro, alto in ((NEUTRA, 0, 108), (CONTENTA, 3, 111), (ASUSTADA, 9, 112), (ENOJADA, -11, 105)):
            xi, xe = s * 9, s * 49
            p.append(placa(CABEZA, [(xi, alto + dentro + 6, 80), (xe, alto + 4, 72), (xe, alto - 7, 72), (xi, alto + dentro - 5, 80)],
                           cano, mascara=masc, sesgo=-28))
    p.append(esferoide(CABEZA, (0, 62, 82), (19, 18, 18), 4, 2, (236, 140, 112), 5, sesgo=-38, fase=0.0))
    p.append(placa(CABEZA, [(-18, 20, 72), (18, 20, 72), (10, 14, 72), (-10, 14, 72)], (130, 50, 50), mascara=NEUTRA, sesgo=-20))
    p.append(placa(CABEZA, [(-22, 27, 71), (22, 27, 71), (14, 9, 68), (-14, 9, 68)], (130, 40, 48), mascara=CONTENTA, sesgo=-20))
    p.append(disco(CABEZA, (0, 16, 70), 13, 14, 6, (100, 30, 40), mascara=ASUSTADA, sesgo=-20))
    p.append(placa(CABEZA, [(-9, 24, 72), (9, 24, 72), (20, 12, 70), (-20, 12, 70)], (100, 30, 40), mascara=ENOJADA, sesgo=-20))
    # tronco
    p.append(esferoide(TORSO, (0, 56, 0), (64, 66, 50), 6, 3, azul, G, fase=0.0))
    p.append(placa(TORSO, [(-24, 108, 42), (24, 108, 42), (6, 66, 56), (-6, 66, 56)], camisa, sesgo=-40))
    p.append(placa(TORSO, [(-8, 106, 52), (8, 106, 52), (12, 72, 60), (0, 62, 62), (-12, 72, 60)], (172, 40, 50), sesgo=-46))   # corbata corta
    p.append(disco(TORSO, (-32, 70, 52), 11, 13, 4, (255, 208, 60), sesgo=-40))
    p.append(esferoide(RAIZ, (0, 4, 0), (55, 26, 43), 4, 2, cuero, G, sesgo=14, fase=0.0))
    p.append(placa(RAIZ, [(50, 16, 36), (72, 14, 34), (78, -32, 40), (52, -30, 44)], (240, 204, 60), sesgo=-24))   # linterna
    # brazos: manga, antebrazo y mano
    for s, b, a in ((-1, BRAZO_I, ANTE_I), (1, BRAZO_D, ANTE_D)):
        p.append(tubo(b, (0, 4, 0), (0, -56, 0), 23, 19, 4, camisa, 8, sesgo=-6))
        p.append(tubo(a, (0, 2, 0), (0, -48, 0), 18, 16, 4, piel, 8, sesgo=-8))
        p.append(esferoide(a, (0, -62, 3), (20, 21, 22), 4, 2, piel, 7, sesgo=-12, fase=0.0))
    # piernas y botas
    for s, m, t in ((-1, MUSLO_I, PIERNA_I), (1, MUSLO_D, PIERNA_D)):
        p.append(tubo(m, (0, 4, 0), (0, -52, 0), 29, 24, 4, marino, G, sesgo=6))
        p.append(tubo(t, (0, 4, 0), (0, -38, 0), 24, 21, 3, marino, G, sesgo=2))
        p.append(esferoide(t, (0, -44, 14), (31, 17, 45), 4, 3, (38, 34, 48), 8, ry_abajo=16, fase=0.5, sesgo=-6))
    juntas = [(0, 118, 0), (0, 8, 0), (0, 108, 4), (-70, 86, 0), (0, -58, 0), (70, 86, 0), (0, -58, 0),
              (-31, -6, 0), (0, -52, 0), (31, -6, 0), (0, -52, 0), (0, 0, -40)]
    return p, juntas


def tejon():
    gris = (122, 114, 134)
    crema = (240, 224, 190)
    negro = (48, 40, 56)
    blanco = (242, 240, 234)
    rojo = (224, 70, 60)
    G = 13
    p = []
    p.append(esferoide(TORSO, (0, 118, 6), (156, 156, 130), 8, 4, gris, G, ry_abajo=136, fase=0.0))
    p.append(parche(TORSO, (0, 118, 6), (156, 148, 130), 0, 100, 96, 102, 8, crema, sesgo=-70))
    for s in (-1, 1):     # tirantes
        p.append(placa(TORSO, [(s * 62, 238, 100), (s * 94, 236, 90), (s * 92, 130, 137), (s * 62, 130, 142)], rojo, sesgo=-84))
        p.append(placa(TORSO, [(s * 62, 130, 142), (s * 92, 130, 137), (s * 82, 34, 112), (s * 56, 34, 118)], (188, 52, 52), sesgo=-84))
    p.append(esferoide(RAIZ, (0, 8, 0), (128, 66, 100), 5, 2, (78, 108, 160), G, sesgo=50, fase=0.0))

    def franjas(m):
        x = abs(m[0])
        if x < 27:
            return blanco
        if x < 76 and m[1] > 46:
            return negro
        return blanco if m[1] < 58 else gris
    p.append(esferoide(CABEZA, (0, 70, 4), (104, 84, 90), 8, 4, franjas, G, sesgo=-40, fase=0.0))
    p.append(esferoide(CABEZA, (0, 36, 80), (60, 40, 60), 6, 3, blanco, 9, sesgo=-52, fase=0.0))
    p.append(esferoide(CABEZA, (0, 58, 138), (28, 21, 19), 5, 2, (24, 18, 28), 6, sesgo=-60, fase=0.0))
    for s in (-1, 1):
        p.append(disco(CABEZA, (s * 40, 94, 112), 21, 18, 5, (255, 244, 210), mascara=ABIERTOS, sesgo=-52))
        p.append(disco(CABEZA, (s * 37, 90, 116), 9, 10, 4, NEGRO, mascara=ABIERTOS, sesgo=-64))
        # párpado a media asta: siempre medio dormido
        p.append(placa(CABEZA, [(s * 40 - 25, 118, 118), (s * 40 + 25, 118, 118), (s * 40 + 23, 99, 118), (s * 40 - 23, 99, 118)],
                       (92, 80, 108), mascara=ABIERTOS, sesgo=-76))
        p.append(placa(CABEZA, [(s * 40 - 24, 96, 114), (s * 40 + 24, 96, 114), (s * 40 + 17, 87, 114), (s * 40 - 17, 87, 114)],
                       (30, 24, 38), mascara=CERRADOS, sesgo=-52))
        p.append(esferoide(CABEZA, (s * 82, 140, -6), (31, 32, 17), 3, 2, lambda m: negro if m[2] < 4 else (236, 150, 150), 9, fase=0.0))
    for masc, pts in ((NEUTRA, [(-26, 12, 132), (26, 12, 132), (16, 4, 130), (-16, 4, 130)]),
                      (CONTENTA, [(-36, 20, 130), (36, 20, 130), (20, -4, 126), (-20, -4, 126)]),
                      (ASUSTADA, [(-18, 18, 132), (18, 18, 132), (14, -10, 126), (-14, -10, 126)]),
                      (ENOJADA, [(-20, 14, 132), (20, 14, 132), (40, -4, 126), (-40, -4, 126)])):
        p.append(placa(CABEZA, pts, (110, 34, 46), mascara=masc, sesgo=-70))
    for s, b, a in ((-1, BRAZO_I, ANTE_I), (1, BRAZO_D, ANTE_D)):
        p.append(tubo(b, (0, 8, 0), (0, -104, 0), 50, 40, 5, gris, G, tapa0=True, sesgo=-20))
        p.append(tubo(a, (0, 4, 0), (0, -80, 0), 38, 33, 5, negro, G, sesgo=-24))
        p.append(esferoide(a, (0, -102, 6), (42, 36, 44), 3, 3, negro, 10, sesgo=-28))
    for s, m, t in ((-1, MUSLO_I, PIERNA_I), (1, MUSLO_D, PIERNA_D)):
        p.append(tubo(m, (0, 6, 0), (0, -62, 0), 56, 44, 4, (78, 108, 160), G, sesgo=10))
        p.append(tubo(t, (0, 6, 0), (0, -44, 0), 42, 36, 4, negro, G, sesgo=6))
        p.append(esferoide(t, (0, -52, 26), (50, 28, 72), 4, 3, negro, 10, ry_abajo=22, sesgo=-10))
    p.append(tubo(COLA, (0, 10, -76), (0, -6, -168), 32, 8, 4, gris, G, tapa1=True, sesgo=10))
    juntas = [(0, 150, 0), (0, 0, 0), (0, 264, 24), (-160, 200, 0), (0, -108, 0), (160, 200, 0), (0, -108, 0),
              (-74, -18, 0), (0, -62, 0), (74, -18, 0), (0, -62, 0), (0, 0, -20)]
    return p, juntas


def mapache():
    gris = (146, 150, 170)
    claro = (226, 222, 216)
    oscuro = (50, 42, 62)
    G = 7
    p = []
    p.append(esferoide(TORSO, (0, 32, 0), (47, 48, 42), 6, 3, gris, G))
    p.append(parche(TORSO, (0, 32, 0), (47, 48, 42), 0, 26, 27, 30, 6, claro, sesgo=-28))
    p.append(esferoide(CABEZA, (0, 36, 0), (64, 49, 50), 8, 3, lambda m: claro if m[1] < 26 else gris, G, sesgo=-14, fase=0.0))
    for s in (-1, 1):
        p.append(disco(CABEZA, (s * 27, 40, 50), 29, 20, 6, oscuro, incl=-s * 0.35, mascara=0, sesgo=-24))
        p.append(disco(CABEZA, (s * 22, 43, 53), 13, 15, 5, BLANCO, mascara=ABIERTOS, sesgo=-32))
        p.append(disco(CABEZA, (s * 20, 41, 55), 7, 9, 4, NEGRO, mascara=ABIERTOS, sesgo=-42))
        p.append(placa(CABEZA, [(s * 22 - 12, 43, 54), (s * 22 + 12, 43, 54), (s * 22 + 8, 37, 54), (s * 22 - 8, 37, 54)],
                       claro, mascara=CERRADOS, sesgo=-34))
        p.append(tubo(CABEZA, (s * 40, 68, -4), (s * 58, 108, -6), 21, 2, 3, gris, 6, sesgo=6))
    p.append(esferoide(CABEZA, (0, 18, 45), (27, 19, 25), 3, 2, claro, 4, sesgo=-36, fase=0.0))
    p.append(esferoide(CABEZA, (0, 25, 70), (11, 9, 8), 3, 2, NEGRO, 3, sesgo=-46, fase=0.0))
    for masc, pts in ((NEUTRA, [(-10, 8, 66), (10, 8, 66), (0, 3, 64)]), (CONTENTA, [(-16, 11, 66), (16, 11, 66), (0, -3, 62)]),
                      (ASUSTADA, [(-7, 11, 66), (7, 11, 66), (0, -4, 62)]), (ENOJADA, [(0, 11, 66), (13, 2, 64), (-13, 2, 64)])):
        p.append(placa(CABEZA, pts, (120, 40, 50), mascara=masc, sesgo=-48))
    for s, b, a in ((-1, BRAZO_I, ANTE_I), (1, BRAZO_D, ANTE_D)):
        p.append(tubo(b, (0, 2, 0), (0, -28, 0), 14, 12, 3, gris, 6, sesgo=-4))
        p.append(esferoide(a, (0, -14, 3), (13, 17, 14), 4, 2, oscuro, 5, sesgo=-8, fase=0.0))
    for s, m, t in ((-1, MUSLO_I, PIERNA_I), (1, MUSLO_D, PIERNA_D)):
        p.append(tubo(m, (0, 2, 0), (0, -22, 0), 18, 14, 3, gris, 6, sesgo=6))
        p.append(esferoide(t, (0, -15, 9), (16, 10, 26), 3, 2, oscuro, 5, ry_abajo=9, fase=0.0))
    cola = [(0, 0, -6), (0, 6, -42), (0, 30, -68), (0, 64, -78), (0, 96, -70)]
    radios = [13, 25, 29, 24, 5]
    for i in range(4):
        p.append(tubo(COLA, cola[i], cola[i + 1], radios[i], radios[i + 1], 4, oscuro if i % 2 else gris, 6, tapa1=False, sesgo=4))
    p.append(esferoide(TORSO, (0, 30, -48), (30, 30, 22), 4, 2, (210, 140, 60), 6, sesgo=-6, fase=0.0))
    juntas = [(0, 48, 0), (0, -2, 0), (0, 68, 8), (-48, 54, 4), (0, -28, 0), (48, 54, 4), (0, -28, 0),
              (-24, -2, 0), (0, -22, 0), (24, -2, 0), (0, -22, 0), (0, 14, -34)]
    return p, juntas


def mapache_lejos():
    """El mismo mapache para verlo de lejos: pocas caras y sin contorno (hasta nueve a la vez)."""
    gris, claro, oscuro = (146, 150, 170), (226, 222, 216), (50, 42, 62)
    _, juntas = mapache()
    p = [esferoide(TORSO, (0, 32, 0), (50, 50, 44), 4, 2, gris, 0),
         esferoide(CABEZA, (0, 36, 0), (68, 52, 52), 4, 3, gris, 0, fase=0.0),
         disco(CABEZA, (0, 40, 56), 50, 16, 4, oscuro, sesgo=-40),
         disco(CABEZA, (0, 16, 56), 22, 18, 4, claro, sesgo=-40)]
    for s in (-1, 1):
        p.append(placa(CABEZA, [(s * 24, 70, 4), (s * 62, 66, 4), (s * 52, 110, 0)], oscuro, sesgo=-4))
    for m, t in ((MUSLO_I, PIERNA_I), (MUSLO_D, PIERNA_D)):
        p.append(tubo(m, (0, 2, 0), (0, -44, 0), 18, 16, 3, oscuro, 0))
    p.append(tubo(COLA, (0, 0, -6), (0, 30, -68), 14, 30, 3, gris, 0))
    p.append(tubo(COLA, (0, 30, -68), (0, 96, -70), 30, 6, 3, oscuro, 0, tapa1=False))
    return p, juntas


def beto_lejos():
    piel, azul, marino, cano = (246, 186, 140), (61, 107, 255), (46, 56, 104), (172, 174, 184)
    _, juntas = beto()
    p = [esferoide(CABEZA, (0, 70, 0), (80, 74, 72), 5, 3, piel, 0),
         esferoide(CABEZA, (0, 128, -5), (86, 60, 82), 4, 2, azul, 0, ry_abajo=16, sesgo=-24),
         disco(CABEZA, (0, 40, 76), 46, 20, 4, cano, sesgo=-40),
         esferoide(TORSO, (0, 56, 0), (66, 68, 52), 4, 2, azul, 0, fase=0.0)]
    for b in (BRAZO_I, BRAZO_D):
        p.append(tubo(b, (0, 4, 0), (0, -56, 0), 24, 20, 3, (214, 226, 248), 0))
    for a in (ANTE_I, ANTE_D):
        p.append(tubo(a, (0, 0, 0), (0, -70, 0), 18, 18, 3, piel, 0, tapa1=True))
    for m, t in ((MUSLO_I, PIERNA_I), (MUSLO_D, PIERNA_D)):
        p.append(tubo(m, (0, 4, 0), (0, -52, 0), 30, 26, 3, marino, 0))
        p.append(tubo(t, (0, 4, 0), (0, -58, 6), 26, 30, 3, (38, 34, 48), 0, tapa1=True))
    return p, juntas


def tejon_lejos():
    gris, negro, blanco, crema = (122, 114, 134), (48, 40, 56), (242, 240, 234), (240, 224, 190)
    _, juntas = tejon()
    p = [esferoide(TORSO, (0, 118, 6), (156, 156, 130), 6, 3, gris, 0, ry_abajo=136, fase=0.0),
         parche(TORSO, (0, 118, 6), (156, 148, 130), 0, 100, 96, 102, 6, crema, sesgo=-70),
         esferoide(CABEZA, (0, 70, 4), (104, 84, 90), 6, 3, lambda m: blanco if abs(m[0]) < 40 else negro, 0, sesgo=-40, fase=0.0),
         disco(CABEZA, (0, 46, 120), 34, 28, 4, negro, sesgo=-60)]
    for s in (-1, 1):
        p.append(placa(TORSO, [(s * 62, 238, 100), (s * 94, 236, 90), (s * 82, 34, 112), (s * 56, 34, 118)], (224, 70, 60), sesgo=-84))
        p.append(placa(CABEZA, [(s * 60, 130, 0), (s * 108, 140, -6), (s * 90, 176, -6)], negro, sesgo=-4))
    for b, a in ((BRAZO_I, ANTE_I), (BRAZO_D, ANTE_D)):
        p.append(tubo(b, (0, 8, 0), (0, -104, 0), 52, 42, 4, gris, 0))
        p.append(tubo(a, (0, 4, 0), (0, -130, 0), 40, 36, 4, negro, 0, tapa1=True))
    for m, t in ((MUSLO_I, PIERNA_I), (MUSLO_D, PIERNA_D)):
        p.append(tubo(m, (0, 6, 0), (0, -62, 0), 58, 46, 3, (78, 108, 160), 0))
        p.append(tubo(t, (0, 6, 0), (0, -66, 14), 44, 48, 3, negro, 0, tapa1=True))
    return p, juntas


# ---------------------------------------------------------------- objetos
def bloque(c, m, color, grosor=8, **kw):
    """Caja de caras planas; comparte los ocho vértices para que el contorno no se abra."""
    v = [(c[0] + (m[0] if i & 1 else -m[0]), c[1] + (m[1] if i & 2 else -m[1]), c[2] + (m[2] if i & 4 else -m[2]))
         for i in range(8)]
    t = []
    for q in ((0, 1, 3, 2), (4, 5, 7, 6), (0, 1, 5, 4), (2, 3, 7, 6), (0, 2, 6, 4), (1, 3, 7, 5)):
        t += [(q[0], q[1], q[2]), (q[0], q[2], q[3])]
    return Pieza(0, v, t, color, grosor, facetado=True, **kw)


def silla():
    """La silla de playa de Don Tejón, con su sombrilla."""
    madera, rojo, blanco = (176, 116, 64), (226, 78, 64), (246, 240, 228)
    p = [bloque((0, 70, 0), (150, 14, 120), rojo), bloque((0, 190, -135), (150, 140, 16), rojo),
         bloque((0, 190, -116), (45, 140, 4), blanco, 0, sesgo=-20)]
    for x in (-145, 145):
        for z in (-110, 110):
            p.append(bloque((x, 35, z), (13, 36, 13), madera, 6))
        p.append(bloque((x, 122, 0), (20, 10, 125), madera, 6))
    p.append(tubo(0, (215, 0, -120), (215, 540, -120), 12, 12, 4, (220, 220, 225), 6, sesgo=10))
    pts = [(215 + 260 * math.cos(i / 8 * 6.283), 520, -120 + 260 * math.sin(i / 8 * 6.283)) for i in range(8)]
    for i in range(8):
        p.append(Pieza(0, [(215, 620, -120), pts[i], pts[(i + 1) % 8]], [(0, 1, 2)], rojo if i % 2 else blanco, 0,
                       centro=(215, 420, -120), sesgo=-30))
    return p


def tambor():
    az, am = (60, 130, 190), (240, 196, 60)
    return [tubo(0, (0, 0, 0), (0, 200, 0), 92, 92, 8, az, 9, tapa1=True),
            tubo(0, (0, 70, 0), (0, 108, 0), 96, 96, 8, am, 0, sesgo=-16)]


def tarima():
    m, o = (196, 146, 86), (140, 100, 62)
    p = [bloque((0, 52, z), (120, 8, 30), m, 6, sesgo=-20) for z in (-80, 0, 80)]
    p += [bloque((x, 24, 0), (18, 22, 110), o, 6) for x in (-100, 0, 100)]
    return p


def montacargas():
    am, gr, ne = (246, 186, 40), (110, 116, 130), (36, 32, 44)
    p = [bloque((0, 110, -30), (105, 70, 130), am), bloque((0, 210, -120), (100, 34, 44), am),
         bloque((0, 195, -10), (44, 26, 36), ne, 6)]
    for x in (-95, 95):
        for z in (-120, 80):
            p.append(bloque((x, 46, z), (26, 46, 46), ne, 8, sesgo=-20))
        p.append(bloque((x, 270, 60), (10, 100, 10), gr, 5))
        p.append(bloque((x, 270, -90), (10, 100, 10), gr, 5))
    p.append(bloque((0, 378, -15), (110, 10, 90), am, 8))
    for x in (-55, 55):
        p.append(bloque((x, 210, 128), (12, 200, 12), gr, 6))
        p.append(bloque((x, 24, 190), (20, 8, 70), gr, 6))
    return p


def pila():
    """Cajas de cartón apiladas."""
    c1, c2, cinta = (206, 160, 100), (186, 138, 82), (236, 214, 160)
    p = [bloque((-58, 68, 0), (62, 68, 90), c1), bloque((64, 54, 14), (56, 54, 76), c2), bloque((-20, 188, -6), (66, 52, 66), c2)]
    p += [bloque((-58, 138, 0), (14, 2, 90), cinta, 0, sesgo=-30), bloque((-20, 242, -6), (14, 2, 66), cinta, 0, sesgo=-30)]
    return p


def patrulla():
    """La camioneta de ronda: la meta. Mira hacia +z."""
    blanco, azul, vidrio, ne = (240, 244, 250), (61, 107, 255), (130, 200, 236), (34, 30, 42)
    p = [bloque((0, 105, 0), (130, 55, 250), blanco, 10), bloque((0, 208, -40), (120, 56, 130), blanco, 10),
         bloque((0, 214, -40), (123, 34, 112), vidrio, 0, sesgo=-16), bloque((0, 104, 0), (133, 16, 252), azul, 0, sesgo=-30),
         bloque((-40, 278, -40), (36, 14, 22), (235, 70, 60), 7, sesgo=-20), bloque((40, 278, -40), (36, 14, 22), azul, 7, sesgo=-20)]
    for x in (-120, 120):
        for z in (-160, 160):
            p.append(tubo(0, (x - 22, 50, z), (x + 22, 50, z), 50, 50, 6, ne, 8, tapa0=True, tapa1=True, sesgo=-24))
    return p


def casillero():
    az, os_ = (86, 126, 176), (50, 72, 110)
    return [bloque((0, 190, 0), (110, 190, 64), az, 10), bloque((0, 200, 66), (4, 176, 2), os_, 0, sesgo=-30),
            bloque((-20, 210, 68), (9, 24, 4), (240, 204, 60), 0, sesgo=-40), bloque((20, 210, 68), (9, 24, 4), (240, 204, 60), 0, sesgo=-40),
            bloque((0, 338, 66), (60, 18, 2), (240, 240, 244), 0, sesgo=-40)]


def galleta():
    d, c = (232, 170, 86), (100, 60, 36)
    p = [esferoide(0, (0, 14, 0), (46, 14, 46), 8, 2, d, 6, fase=0.0)]
    for x, z in ((-16, 8), (14, 16), (6, -18)):
        p.append(esferoide(0, (x, 27, z), (9, 5, 9), 4, 2, c, 0, sesgo=-20, fase=0.0))
    return p


def ventilador():
    gr, ne = (150, 160, 176), (50, 52, 66)
    return [tubo(0, (0, 0, 0), (0, 26, 0), 66, 56, 6, ne, 7, tapa1=True), tubo(0, (0, 20, -10), (0, 100, -10), 14, 14, 4, gr, 6),
            tubo(0, (0, 122, -48), (0, 122, -8), 30, 38, 6, gr, 7, tapa0=True)]


def helice():
    """Aspas en el plano x-y, centradas en el origen: se giran al dibujarlas."""
    col = [(240, 90, 70), (246, 196, 60), (80, 170, 240), (110, 200, 100)]
    p = []
    for i in range(4):
        a = i * math.pi / 2
        u, w = (math.cos(a), math.sin(a)), (-math.sin(a), math.cos(a))
        pts = [(0, 0, 0), (u[0] * 86 + w[0] * 4, u[1] * 86 + w[1] * 4, 0), (u[0] * 66 + w[0] * 52, u[1] * 66 + w[1] * 52, 0)]
        p.append(placa(0, pts, col[i]))
    return p


def cajapatas():
    c, cinta, bota = (206, 160, 100), (236, 214, 160), (38, 34, 48)
    p = [bloque((0, 200, 0), (108, 138, 108), c, 10), bloque((0, 340, 0), (22, 2, 110), cinta, 0, sesgo=-30),
         bloque((-40, 240, 110), (20, 9, 2), (40, 28, 30), 0, sesgo=-30), bloque((40, 240, 110), (20, 9, 2), (40, 28, 30), 0, sesgo=-30)]
    for x in (-52, 52):
        p.append(bloque((x, 34, 0), (20, 34, 22), (46, 56, 104), 6))
        p.append(bloque((x, 8, 22), (30, 10, 46), bota, 6))
    return p


def sandia():
    return [esferoide(0, (0, 0, 0), (80, 72, 72), 8, 4, lambda m: (70, 150, 60) if int(m[0] // 30) % 2 else (130, 196, 80), 8)]


def cono_vial():
    n, b = (246, 120, 40), (244, 244, 240)
    return [bloque((0, 7, 0), (58, 7, 58), (50, 46, 56), 6), tubo(0, (0, 14, 0), (0, 160, 0), 42, 8, 6, n, 7, tapa1=True),
            tubo(0, (0, 62, 0), (0, 96, 0), 31, 23, 6, b, 0, sesgo=-14)]


def credencial():
    return [bloque((0, 0, 0), (54, 70, 7), (240, 244, 250), 9), bloque((0, 36, 9), (40, 16, 1), (61, 107, 255), 0, sesgo=-20),
            bloque((-14, -18, 9), (22, 24, 1), (240, 180, 130), 0, sesgo=-20), bloque((28, -20, 9), (14, 5, 1), (60, 60, 80), 0, sesgo=-20)]


def palanca():
    gr, ne = (150, 160, 176), (50, 52, 66)
    p = [bloque((0, 40, 0), (50, 40, 40), (246, 196, 60), 8)]
    for masc, dx in ((NEUTRA, -46), (CONTENTA, 46)):
        p.append(tubo(0, (0, 70, 0), (dx, 170, 0), 10, 10, 4, gr, 6, mascara=masc, sesgo=-10))
        p.append(esferoide(0, (dx, 180, 0), (22, 22, 22), 5, 3, (230, 70, 60) if masc == NEUTRA else (80, 200, 100), 7,
                           mascara=masc, sesgo=-16))
    return p


def placa_peso():
    marco = (70, 72, 88)
    p = [bloque((0, 6, 0), (122, 6, 122), marco, 7)]
    p.append(bloque((0, 22, 0), (98, 10, 98), (230, 80, 70), 6, mascara=NEUTRA, sesgo=-20))
    p.append(bloque((0, 12, 0), (98, 3, 98), (80, 200, 100), 0, mascara=CONTENTA, sesgo=-20))
    return p


def vigi_ficha():
    """Poste con la cabeza de Vigi: marca dónde habla y sirve de cartel."""
    return [tubo(0, (0, 0, 0), (0, 150, 0), 12, 12, 4, (150, 160, 176), 6),
            esferoide(0, (0, 214, 0), (80, 68, 64), 8, 4, (232, 238, 250), 8, sesgo=-10),
            disco(0, (-28, 222, 66), 15, 19, 6, (61, 107, 255), sesgo=-30), disco(0, (28, 222, 66), 15, 19, 6, (61, 107, 255), sesgo=-30),
            esferoide(0, (0, 300, 0), (16, 16, 16), 5, 3, (90, 220, 110), 5)]


def poste():
    return [tubo(0, (0, 0, 0), (0, 130, 0), 16, 14, 4, (176, 116, 64), 7), bloque((0, 8, 0), (70, 8, 70), (140, 92, 56), 7)]


def arbusto():
    v, c = (62, 154, 62), (112, 198, 70)
    col = lambda m: c if m[1] > 118 else v
    return [esferoide(0, (0, 70, 0), (112, 108, 104), 7, 3, col, 9, ry_abajo=72, fase=0.0),
            esferoide(0, (-86, 46, 30), (76, 76, 72), 5, 3, col, 9, ry_abajo=48),
            esferoide(0, (84, 54, -10), (82, 86, 76), 5, 3, col, 9, ry_abajo=56),
            disco(0, (-30, 110, 106), 11, 11, 4, (236, 76, 100), sesgo=-90),
            disco(0, (44, 78, 108), 11, 11, 4, (236, 76, 100), sesgo=-90)]


def arbol():
    tronco, v, c = (146, 96, 60), (54, 146, 74), (100, 190, 72)
    col = lambda m: c if m[1] > 560 else v
    return [tubo(0, (0, 0, 0), (0, 300, 0), 46, 32, 4, tronco, 10, sesgo=20),
            esferoide(0, (0, 470, 0), (210, 190, 200), 8, 4, col, 14),
            esferoide(0, (-140, 380, 40), (130, 120, 120), 6, 3, col, 14),
            esferoide(0, (150, 400, -20), (140, 130, 130), 6, 3, col, 14)]


def baliza():
    gris, azul = (168, 172, 190), (61, 107, 255)
    p = [tubo(0, (0, 0, 0), (0, 16, 0), 58, 50, 7, (86, 90, 112), 7, tapa1=True, sesgo=20),
         tubo(0, (0, 14, 0), (0, 200, 0), 12, 10, 5, (210, 214, 228), 7, sesgo=4)]
    p.append(esferoide(0, (0, 228, 0), (38, 38, 38), 7, 4, gris, 8, mascara=NEUTRA, sesgo=-20))
    p.append(esferoide(0, (0, 228, 0), (44, 44, 44), 7, 4, azul, 8, mascara=CONTENTA, sesgo=-20))
    return p


def cartel():
    madera = (196, 138, 76)
    return [tubo(0, (0, 0, 0), (0, 130, 0), 16, 14, 4, (130, 86, 54), 7, sesgo=20),
            tubo(0, (-110, 180, 0), (110, 180, 0), 66, 66, 4, madera, 9, tapa0=False, tapa1=False),
            placa(0, [(-90, 214, 52), (90, 214, 52), (90, 146, 52), (-90, 146, 52)], (252, 238, 200), sesgo=-50),
            placa(0, [(-70, 202, 54), (70, 202, 54), (70, 192, 54), (-70, 192, 54)], (90, 70, 90), sesgo=-64),
            placa(0, [(-70, 180, 54), (40, 180, 54), (40, 170, 54), (-70, 170, 54)], (90, 70, 90), sesgo=-64),
            placa(0, [(-70, 160, 54), (58, 160, 54), (58, 152, 54), (-70, 152, 54)], (90, 70, 90), sesgo=-64)]


def flores():
    p = []
    for k, (x, z, alto, c) in enumerate(((-40, -20, 60, (255, 110, 150)), (34, 6, 76, (255, 214, 60)), (-6, 44, 50, (250, 250, 250)),
                                          (58, -44, 46, (150, 130, 250)))):
        p.append(tubo(0, (x, 0, z), (x, alto, z), 5, 4, 3, (60, 140, 50), 0))
        p.append(esferoide(0, (x, alto + 8, z), (22, 11, 22), 5, 2, c, 5, fase=0.0))
    return p


# ---------------------------------------------------------------- poses
ANIMS = ['QUIETO', 'SIGILO_QUIETO', 'SIGILO', 'CAMINAR', 'CORRER', 'SALTAR', 'CAER', 'ATERRIZAR', 'COLGADO', 'TREPAR',
         'EMPUJAR', 'ARRASTRAR', 'CARGA_QUIETO', 'CARGA_CAMINAR', 'LANZAR', 'USAR', 'ESCONDIDO', 'ATRAPADO', 'CELEBRAR',
         'SENTADO', 'EMPUJAR_QUIETO']


def pose(dur, dy=0, sy=256, **j):
    """j: nombre de junta = (cabecear/adelantar, girar, abrir) en grados. Para el tronco y la cabeza el primer
    número positivo inclina hacia delante; para brazos y piernas, lleva el miembro hacia delante."""
    nombres = dict(raiz=RAIZ, torso=TORSO, cabeza=CABEZA, bi=BRAZO_I, ai=ANTE_I, bd=BRAZO_D, ad=ANTE_D, mi=MUSLO_I,
                   pi=PIERNA_I, md=MUSLO_D, pd=PIERNA_D, cola=COLA)
    a = [[0, 0, 0] for _ in range(NJ)]
    for k, v in j.items():
        i = nombres[k]
        x, y, z = (list(v) + [0, 0])[:3] if isinstance(v, (tuple, list)) else (v, 0, 0)
        if i in (RAIZ, TORSO, CABEZA):
            x = -x
        if i in (BRAZO_I,):
            z = -z                  # «abrir» positivo separa cada brazo del cuerpo
        if i in (ANTE_I,):
            z = -z
        a[i] = [int(round(q * 4096 / 360)) for q in (x, y, z)]
    return (a, int(dy), int(sy), int(dur))


def humanoide():
    A = {}

    def brazos(bi, bd, ci=15, cd=15, z=12):
        return dict(bi=(bi, 0, z), bd=(bd, 0, z), ai=ci, ad=cd)
    A['QUIETO'] = (True, [pose(20, **brazos(4, -4), cabeza=0),
                          pose(20, dy=-3, sy=250, torso=2, cabeza=(2, 6), **brazos(7, -1, z=15))])
    A['SIGILO_QUIETO'] = (True, [pose(22, dy=-30, torso=24, cabeza=-16, mi=48, pi=-80, md=34, pd=-62, **brazos(38, 30, 62, 66, 16)),
                                 pose(22, dy=-33, torso=26, cabeza=(-18, 18), mi=50, pi=-84, md=36, pd=-66, **brazos(42, 34, 66, 70, 18))])
    A['SIGILO'] = (True, [
        pose(6, dy=-26, torso=22, cabeza=-14, mi=66, pi=-60, md=8, pd=-60, **brazos(20, 52, 62, 80, 20)),
        pose(6, dy=-34, torso=26, cabeza=-18, mi=40, pi=-70, md=30, pd=-90, **brazos(36, 36, 70, 70, 24)),
        pose(6, dy=-26, torso=22, cabeza=-14, mi=8, pi=-60, md=66, pd=-60, **brazos(52, 20, 80, 62, 20)),
        pose(6, dy=-34, torso=26, cabeza=-18, mi=30, pi=-90, md=40, pd=-70, **brazos(36, 36, 70, 70, 24))])
    A['CAMINAR'] = (True, [
        pose(4, dy=-6, sy=250, torso=(5, -5), mi=36, pi=-6, md=-30, pd=-16, **brazos(-34, 34, 18, 34)),
        pose(3, dy=6, sy=262, torso=5, mi=4, pi=-4, md=8, pd=-60, **brazos(0, 0, 22, 22)),
        pose(4, dy=-6, sy=250, torso=(5, 5), mi=-30, pi=-16, md=36, pd=-6, **brazos(34, -34, 34, 18)),
        pose(3, dy=6, sy=262, torso=5, mi=8, pi=-60, md=4, pd=-4, **brazos(0, 0, 22, 22))])
    A['CORRER'] = (True, [
        pose(3, dy=-8, sy=246, torso=(20, -8), cabeza=-10, mi=64, pi=-28, md=-44, pd=-70, **brazos(-62, 66, 70, 80, 20)),
        pose(2, dy=18, sy=268, torso=18, cabeza=-10, mi=28, pi=-16, md=-10, pd=-106, **brazos(-20, 24, 76, 76, 26)),
        pose(3, dy=-8, sy=246, torso=(20, 8), cabeza=-10, mi=-44, pi=-70, md=64, pd=-28, **brazos(66, -62, 80, 70, 20)),
        pose(2, dy=18, sy=268, torso=18, cabeza=-10, mi=-10, pi=-106, md=28, pd=-16, **brazos(24, -20, 76, 76, 26))])
    A['SALTAR'] = (False, [
        pose(3, dy=-18, sy=300, torso=-4, cabeza=-10, mi=20, pi=-20, md=-10, pd=-10, **brazos(150, 160, 20, 20, 26)),
        pose(8, dy=4, sy=270, torso=6, mi=58, pi=-84, md=14, pd=-52, **brazos(130, 120, 30, 36, 34))])
    A['CAER'] = (True, [
        pose(5, sy=270, torso=2, cabeza=10, mi=30, pi=-30, md=10, pd=-44, **brazos(100, 90, 10, 14, 66)),
        pose(5, sy=266, torso=4, cabeza=12, mi=12, pi=-42, md=32, pd=-28, **brazos(80, 110, 16, 8, 74))])
    A['ATERRIZAR'] = (False, [
        pose(2, dy=-44, sy=186, torso=26, cabeza=8, mi=62, pi=-104, md=54, pd=-96, **brazos(30, 34, 36, 36, 56)),
        pose(6, dy=-8, sy=262, torso=6, mi=16, pi=-28, md=12, pd=-24, **brazos(8, 4, 20, 20, 24))])
    A['COLGADO'] = (True, [
        pose(16, dy=-6, sy=264, torso=-4, cabeza=-24, mi=14, pi=-34, md=4, pd=-18, **brazos(166, 166, 4, 4, 38)),
        pose(16, dy=-12, sy=270, torso=-2, cabeza=(-18, 14), mi=-4, pi=-18, md=18, pd=-40, **brazos(164, 168, 6, 2, 38))])
    A['TREPAR'] = (False, [
        pose(4, dy=0, torso=8, cabeza=-20, mi=34, pi=-60, md=10, pd=-30, **brazos(160, 160, 40, 40, 16)),
        pose(6, dy=10, torso=40, cabeza=-10, mi=104, pi=-112, md=0, pd=-30, **brazos(70, 80, 70, 70, 26)),
        pose(6, dy=-16, sy=240, torso=38, cabeza=-6, mi=90, pi=-90, md=60, pd=-120, **brazos(20, 24, 24, 24, 30)),
        pose(4, dy=-6, torso=8, mi=12, pi=-20, md=8, pd=-18, **brazos(4, 0, 20, 20))])
    A['EMPUJAR'] = (True, [
        pose(6, dy=-16, torso=30, cabeza=-18, mi=52, pi=-52, md=-22, pd=-24, **brazos(82, 82, 16, 16, 4)),
        pose(6, dy=-10, torso=33, cabeza=-18, mi=18, pi=-20, md=14, pd=-66, **brazos(86, 80, 12, 20, 4)),
        pose(6, dy=-16, torso=30, cabeza=-18, mi=-22, pi=-24, md=52, pd=-52, **brazos(82, 82, 16, 16, 4)),
        pose(6, dy=-10, torso=33, cabeza=-18, mi=14, pi=-66, md=18, pd=-20, **brazos(80, 86, 20, 12, 4))])
    A['EMPUJAR_QUIETO'] = (True, [
        pose(20, dy=-14, torso=24, cabeza=-14, mi=34, pi=-40, md=-14, pd=-24, **brazos(80, 80, 20, 20, 4)),
        pose(20, dy=-17, torso=26, cabeza=(-14, 8), mi=36, pi=-44, md=-14, pd=-24, **brazos(82, 82, 18, 18, 4))])
    A['ARRASTRAR'] = (True, [
        pose(6, dy=-20, torso=-6, cabeza=4, mi=60, pi=-66, md=10, pd=-30, **brazos(76, 76, 6, 6, 4)),
        pose(6, dy=-14, torso=-10, cabeza=4, mi=30, pi=-20, md=34, pd=-74, **brazos(78, 74, 6, 8, 4)),
        pose(6, dy=-20, torso=-6, cabeza=4, mi=10, pi=-30, md=60, pd=-66, **brazos(76, 76, 6, 6, 4)),
        pose(6, dy=-14, torso=-10, cabeza=4, mi=34, pi=-74, md=30, pd=-20, **brazos(74, 78, 8, 6, 4))])
    A['CARGA_QUIETO'] = (True, [
        pose(18, torso=-8, cabeza=4, mi=6, pi=-8, md=-2, pd=-4, bi=(46, 0, 4), bd=(46, 0, 4), ai=(62, 0, -18), ad=(62, 0, -18)),
        pose(18, dy=-4, sy=250, torso=-6, cabeza=(4, 10), mi=8, pi=-12, md=0, pd=-8, bi=(50, 0, 4), bd=(42, 0, 4), ai=(60, 0, -18), ad=(66, 0, -18))])
    carga = dict(bi=(48, 0, 4), bd=(48, 0, 4), ai=(62, 0, -18), ad=(62, 0, -18))
    A['CARGA_CAMINAR'] = (True, [
        pose(4, dy=-8, sy=248, torso=(-6, -4), mi=30, pi=-8, md=-24, pd=-18, **carga),
        pose(3, dy=4, torso=-4, mi=4, pi=-4, md=8, pd=-54, **carga),
        pose(4, dy=-8, sy=248, torso=(-6, 4), mi=-24, pi=-18, md=30, pd=-8, **carga),
        pose(3, dy=4, torso=-4, mi=8, pi=-54, md=4, pd=-4, **carga)])
    A['LANZAR'] = (False, [
        pose(5, dy=-22, sy=236, torso=-16, mi=30, pi=-50, md=-6, pd=-40, **brazos(196, 196, 56, 56, 14)),
        pose(3, dy=4, sy=276, torso=28, cabeza=-10, mi=36, pi=-24, md=-28, pd=-10, **brazos(78, 78, 6, 6, 8)),
        pose(8, torso=8, mi=14, pi=-18, md=-8, pd=-12, **brazos(34, 34, 14, 14, 16))])
    A['USAR'] = (False, [
        pose(5, dy=-38, torso=28, cabeza=8, mi=70, pi=-108, md=20, pd=-88, **brazos(20, 56, 40, 30, 16)),
        pose(10, dy=-42, torso=34, cabeza=12, mi=74, pi=-112, md=22, pd=-92, **brazos(24, 74, 44, 14, 16)),
        pose(5, dy=-4, torso=4, mi=8, pi=-10, md=4, pd=-8, **brazos(4, 0, 18, 18))])
    A['ESCONDIDO'] = (True, [
        pose(24, dy=-58, sy=236, torso=34, cabeza=-20, mi=92, pi=-134, md=84, pd=-126, **brazos(50, 50, 116, 116, 8)),
        pose(24, dy=-60, sy=232, torso=36, cabeza=(-22, 26), mi=94, pi=-136, md=86, pd=-128, **brazos(52, 52, 116, 116, 8))])
    A['ATRAPADO'] = (True, [
        pose(3, sy=262, torso=-10, cabeza=(14, -20, 10), mi=56, pi=-30, md=-24, pd=-86, **brazos(150, 60, 30, 70, 62)),
        pose(3, sy=250, torso=10, cabeza=(-4, 20, -10), mi=-24, pi=-86, md=56, pd=-30, **brazos(60, 150, 70, 30, 62))])
    A['CELEBRAR'] = (True, [
        pose(5, dy=-26, sy=220, torso=10, mi=40, pi=-70, md=40, pd=-70, **brazos(30, 30, 80, 80, 20)),
        pose(4, dy=34, sy=286, torso=-8, cabeza=-12, mi=8, pi=-10, md=30, pd=-60, **brazos(30, 160, 80, 16, 40)),
        pose(7, dy=26, torso=-6, cabeza=(-10, 12), mi=14, pi=-24, md=34, pd=-66, **brazos(30, 172, 90, 4, 34))])
    A['SENTADO'] = (True, [
        pose(10, dy=-96, sy=240, torso=-10, cabeza=(14, -14, 14), mi=(88, 0, 0), pi=-8, md=88, pd=-20, **brazos(-30, -30, 10, 10, 30)),
        pose(10, dy=-96, sy=244, torso=-6, cabeza=(14, 14, -14), mi=(88, 0, 0), pi=-16, md=88, pd=-10, **brazos(-28, -32, 10, 10, 30))])
    return A


def poses_tejon(A):
    B = {}
    # en su silla, despierto
    B['SENTADO'] = (True, [pose(30, dy=-52, torso=-12, cabeza=6, mi=86, pi=-82, md=86, pd=-82, bi=(34, 0, 18), bd=(34, 0, 18), ai=44, ad=44),
                           pose(30, dy=-52, sy=262, torso=-14, cabeza=(8, 8), mi=86, pi=-82, md=86, pd=-82, bi=(32, 0, 20), bd=(36, 0, 18), ai=46, ad=42)])
    # cabeceando: dormido
    B['ESCONDIDO'] = (True, [pose(34, dy=-56, torso=-6, cabeza=(36, 0, 12), mi=86, pi=-84, md=86, pd=-84, bi=(36, 0, 8), bd=(36, 0, 8), ai=(62, 0, -24), ad=(62, 0, -24)),
                             pose(34, dy=-60, sy=246, torso=-2, cabeza=(46, 0, 16), mi=86, pi=-84, md=86, pd=-84, bi=(38, 0, 8), bd=(38, 0, 8), ai=(64, 0, -24), ad=(64, 0, -24))])
    B['LANZAR'] = (False, [pose(8, dy=-10, torso=-18, mi=20, md=-16, bi=(10, 0, 20), bd=(190, 0, 10), ai=30, ad=50),
                           pose(5, torso=26, mi=-10, md=26, bi=(20, 0, 24), bd=(70, 0, 10), ai=30, ad=10),
                           pose(10, torso=6, bi=(8, 0, 20), bd=(20, 0, 20), ai=28, ad=28)])
    # levanta a Beto por encima de la cabeza
    B['ATRAPADO'] = (True, [pose(5, dy=8, sy=266, torso=-12, cabeza=-20, mi=12, md=-12, bi=(158, 0, 10), bd=(158, 0, 10), ai=20, ad=20),
                            pose(5, dy=-6, sy=250, torso=-6, cabeza=-16, mi=-12, md=12, bi=(166, 0, 6), bd=(152, 0, 14), ai=18, ad=26)])
    B['QUIETO'] = (True, [pose(34, torso=-3, cabeza=8, bi=(8, 0, 20), bd=(8, 0, 20), ai=28, ad=28, mi=(0, 0, 0)),
                          pose(34, sy=264, torso=-6, cabeza=(12, 8), bi=(6, 0, 23), bd=(6, 0, 23), ai=30, ad=30)])
    B['CAMINAR'] = (True, [
        pose(7, dy=-10, sy=250, torso=(6, -8, 6), cabeza=(0, 6, -5), mi=28, pi=-8, md=-22, pd=-12, bi=(-22, 0, 22), bd=(24, 0, 22), ai=22, ad=34),
        pose(5, dy=10, sy=262, torso=(5, 0, 0), mi=2, pi=-6, md=10, pd=-46, bi=(0, 0, 24), bd=(0, 0, 24), ai=26, ad=26),
        pose(7, dy=-10, sy=250, torso=(6, 8, -6), cabeza=(0, -6, 5), mi=-22, pi=-12, md=28, pd=-8, bi=(24, 0, 22), bd=(-22, 0, 22), ai=34, ad=22),
        pose(5, dy=10, sy=262, torso=(5, 0, 0), mi=10, pi=-46, md=2, pd=-6, bi=(0, 0, 24), bd=(0, 0, 24), ai=26, ad=26)])
    return B


def poses_mapache(A):
    B = {}
    B['QUIETO'] = (True, [pose(14, torso=8, cabeza=-4, bi=(40, 0, 8), bd=(40, 0, 8), ai=(64, 0, -20), ad=(64, 0, -20), cola=(0, -16, 0)),
                          pose(14, dy=-3, sy=248, torso=12, cabeza=(2, 10), bi=(48, 0, 8), bd=(36, 0, 8), ai=(58, 0, -20), ad=(72, 0, -20), cola=(0, 16, 0))])
    B['CAMINAR'] = (True, [
        pose(3, dy=-3, sy=248, torso=(10, -6), mi=40, pi=-6, md=-34, pd=-16, bi=(-30, 0, 14), bd=(36, 0, 14), ai=24, ad=36, cola=(0, -14)),
        pose(3, dy=6, sy=266, torso=10, mi=6, pi=-4, md=8, pd=-54, bi=(0, 0, 16), bd=(0, 0, 16), ai=30, ad=30, cola=(8, 0)),
        pose(3, dy=-3, sy=248, torso=(10, 6), mi=-34, pi=-16, md=40, pd=-6, bi=(36, 0, 14), bd=(-30, 0, 14), ai=36, ad=24, cola=(0, 14)),
        pose(3, dy=6, sy=266, torso=10, mi=8, pi=-54, md=6, pd=-4, bi=(0, 0, 16), bd=(0, 0, 16), ai=30, ad=30, cola=(8, 0))])
    # come sentado sobre los talones
    B['USAR'] = (True, [pose(4, dy=-14, torso=22, cabeza=20, mi=70, pi=-60, md=70, pd=-60, bi=(70, 0, 4), bd=(70, 0, 4), ai=(70, 0, -26), ad=(70, 0, -26), cola=(0, -20, 0)),
                        pose(4, dy=-16, sy=244, torso=26, cabeza=(30, 8), mi=70, pi=-60, md=70, pd=-60, bi=(78, 0, 4), bd=(64, 0, 4), ai=(78, 0, -26), ad=(62, 0, -26), cola=(0, 20, 0))])
    # pataleando en brazos, mirando a la cámara
    B['ATRAPADO'] = (True, [pose(3, torso=-6, cabeza=(-6, 30), mi=60, pi=-20, md=-10, pd=-60, bi=(100, 0, 30), bd=(20, 0, 30), ai=20, ad=50, cola=(0, -30, 0)),
                            pose(3, torso=-2, cabeza=(-6, -30), mi=-10, pi=-60, md=60, pd=-20, bi=(20, 0, 30), bd=(100, 0, 30), ai=50, ad=20, cola=(0, 30, 0))])
    B['ESCONDIDO'] = (True, [pose(24, dy=-24, sy=236, torso=40, cabeza=(30, 14), mi=80, pi=-100, md=80, pd=-100, bi=(60, 0, 4), bd=(60, 0, 4), ai=60, ad=60, cola=(20, -60, 0)),
                             pose(24, dy=-25, sy=244, torso=42, cabeza=(34, 14), mi=80, pi=-100, md=80, pd=-100, bi=(60, 0, 4), bd=(60, 0, 4), ai=60, ad=60, cola=(20, -60, 0))])
    return B


# ---------------------------------------------------------------- vista de control
def vista(ruta, modelos):
    W, H = 900, 320
    img = [(176, 208, 232)] * (W * H)
    zb = [-1e9] * (W * H)
    for n, (piezas, juntas) in enumerate(modelos):
        pos = []
        for j in range(NJ):
            o = juntas[j]
            pos.append(o if j == 0 else mas(pos[PADRE[j]], o))
        for p in piezas:
            if p.mascara and not p.mascara & (NEUTRA | ABIERTOS):
                continue

            def pr(v):
                q = mas(v, pos[p.junta])
                return (150 + n * 300 + q[0] * -0.42, 290 - q[1] * 0.42, q[2])
            for (a, b, c), cols in p.tris:
                q = [pr(p.verts[i]) for i in (a, b, c)]
                d = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (q[1][1] - q[0][1])
                if d <= 0:
                    if p.flags & SIN_CONTORNO:
                        continue
                    q = [pr(p.contorno[i]) for i in (a, b, c)]
                    cols = [(8, 6, 14)] * 3
                    d = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (q[1][1] - q[0][1])
                if abs(d) < 1e-6:
                    continue
                (x0, y0, z0), (x1, y1, z1), (x2, y2, z2) = q
                den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
                for y in range(max(0, int(min(y0, y1, y2))), min(H, int(max(y0, y1, y2)) + 2)):
                    for x in range(max(0, int(min(x0, x1, x2))), min(W, int(max(x0, x1, x2)) + 2)):
                        l0 = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / den
                        l1 = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / den
                        l2 = 1 - l0 - l1
                        if l0 < -.002 or l1 < -.002 or l2 < -.002:
                            continue
                        z = l0 * z0 + l1 * z1 + l2 * z2 - p.sesgo
                        if z > zb[y * W + x]:
                            zb[y * W + x] = z
                            img[y * W + x] = tuple(int(l0 * cols[0][k] + l1 * cols[1][k] + l2 * cols[2][k]) for k in range(3))
    png(ruta, W, H, img)


def main():
    humanos = humanoide()
    quienes = [('beto', beto(), humanos), ('tejon', tejon(), poses_tejon(humanos)), ('mapache', mapache(), poses_mapache(humanos))]
    objetos = [(n, globals()[n]()) for n in ('arbusto', 'arbol', 'baliza', 'cartel', 'flores', 'silla', 'tambor', 'tarima', 'montacargas', 'pila', 'patrulla', 'casillero', 'galleta', 'ventilador', 'helice', 'cajapatas', 'sandia', 'cono_vial', 'credencial', 'palanca', 'placa_peso', 'vigi_ficha', 'poste')]

    # lo que aportan las zonas
    import zonas_carga
    g = sys.modules[__name__]
    for _, z in zonas_carga.cargar():
        if hasattr(z, 'figuras'):
            quienes.extend(z.figuras(g))
        if hasattr(z, 'modelos'):
            objetos.extend(z.modelos(g))

    verts, cont, tris, piezas = [], [], [], []
    modelos = []
    resumen = []

    def agregar(nombre, lista, juntas):
        p0 = len(piezas)
        for p in lista:
            assert len(p.verts) <= 64, nombre
            v0, t0 = len(verts), len(tris)
            verts.extend(p.verts)
            cont.extend(p.contorno)
            for (a, b, c), cols in p.tris:
                tris.append((a, b, c, cols))
            piezas.append('{%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d}' % (p.junta, p.flags, p.mascara, *[int(round(q)) for q in p.centro],
                                                                p.sesgo, v0, len(p.verts), t0, len(p.tris)))
        # triángulos que se dibujan a la vez: los sin máscara más la variante más grande de cada grupo
        fijos = sum(len(p.tris) for p in lista if not p.mascara)
        abiertos = max(sum(len(p.tris) for p in lista if p.mascara == ABIERTOS), sum(len(p.tris) for p in lista if p.mascara == CERRADOS))
        expr = max(sum(len(p.tris) for p in lista if p.mascara == m) for m in (NEUTRA, CONTENTA, ASUSTADA, ENOJADA))
        total = fijos + abiertos + expr
        resumen.append(f'{nombre} {total}')
        j = [(0, 0, 0)] * NJ if juntas is None else juntas
        modelos.append('{ %d, %d, %d, {%s} }' % (p0, len(lista), total, ','.join('{%d,%d,%d}' % tuple(q) for q in j)))

    for nombre, (lista, juntas), _ in quienes:
        agregar(nombre, lista, juntas)
    for nombre, lista in objetos:
        agregar(nombre, lista, None)
    for nombre, f in (('beto_lejos', beto_lejos), ('tejon_lejos', tejon_lejos), ('mapache_lejos', mapache_lejos)):
        lejos, juntas = f()
        agregar(nombre, lejos, juntas)

    claves, anims = [], []
    for nombre, _, A in quienes:
        for a in ANIMS:
            bucle, ps = A.get(a) or A.get('CAMINAR' if a in ('SIGILO', 'CORRER', 'CARGA_CAMINAR') else 'QUIETO')
            anims.append('{%d,%d,%d}' % (len(claves), len(ps), int(bucle)))
            for ang, dy, sy, dur in ps:
                claves.append('{{%s},%d,%d,%d}' % (','.join('{%d,%d,%d}' % tuple(q) for q in ang), dy, sy, dur))

    h = '#pragma once\n#include <psxgte.h>\n#include <stdint.h>\n'
    h += f'#define NJ {NJ}\n'
    h += 'enum {' + ','.join('MODELO_' + n.upper() for n in [q[0] for q in quienes] + [o[0] for o in objetos] + ['beto_lejos', 'tejon_lejos', 'mapache_lejos']) + ', MODELOS_TOTAL};\n'
    h += f'#define PERSONAJES_TOTAL {len(quienes)}\n'
    h += 'enum {' + ','.join('ANIM_' + a for a in ANIMS) + ', ANIM_TOTAL};\n'
    h += f'#define PIEZA_SIN_CONTORNO {SIN_CONTORNO}\n'
    h += 'typedef struct { uint8_t junta, flags, mascara; int16_t cx, cy, cz, sesgo; uint16_t v0, nv, t0, nt; } Pieza;\n'
    h += 'typedef struct { uint8_t a, b, c, libre; uint32_t color[3]; } Triangulo;\n'
    h += 'typedef struct { uint16_t p0, np, triangulos; int16_t junta[NJ][3]; } Modelo;\n'
    h += 'typedef struct { int16_t ang[NJ][3]; int16_t dy, sy, dur; } Clave;\n'
    h += 'typedef struct { uint16_t c0; uint8_t n, bucle; } Animacion;\n'
    h += 'extern const uint8_t junta_padre[NJ];\nextern const SVECTOR malla_verts[];\nextern const SVECTOR malla_contorno[];\n'
    h += 'extern const Triangulo malla_tris[];\nextern const Pieza malla_piezas[];\nextern const Modelo modelos[MODELOS_TOTAL];\n'
    h += 'extern const Clave claves[];\nextern const Animacion animaciones[PERSONAJES_TOTAL][ANIM_TOTAL];\n'
    guardar('personajes_malla.h', h)

    sv = lambda v: '{%d,%d,%d,0}' % tuple(int(round(q)) for q in v)
    c = '#include "personajes_malla.h"\n'
    c += 'const uint8_t junta_padre[NJ] = {' + ','.join(map(str, PADRE)) + '};\n'
    c += f'const SVECTOR malla_verts[{len(verts)}] = {{\n' + ',\n'.join(map(sv, verts)) + '};\n'
    c += f'const SVECTOR malla_contorno[{len(cont)}] = {{\n' + ',\n'.join(map(sv, cont)) + '};\n'
    c += f'const Triangulo malla_tris[{len(tris)}] = {{\n' + ',\n'.join(
        '{%d,%d,%d,0,{%s}}' % (a, b, cc, ','.join('0x%06x' % (r | g << 8 | bb << 16) for r, g, bb in cols))
        for a, b, cc, cols in tris) + '};\n'
    c += f'const Pieza malla_piezas[{len(piezas)}] = {{\n' + ',\n'.join(piezas) + '};\n'
    c += 'const Modelo modelos[MODELOS_TOTAL] = {\n' + ',\n'.join(modelos) + '};\n'
    c += f'const Clave claves[{len(claves)}] = {{\n' + ',\n'.join(claves) + '};\n'
    c += 'const Animacion animaciones[PERSONAJES_TOTAL][ANIM_TOTAL] = {\n' + ',\n'.join(
        '{' + ','.join(anims[i * len(ANIMS):(i + 1) * len(ANIMS)]) + '}' for i in range(len(quienes))) + '};\n'
    guardar('personajes_malla.c', c)
    vista(OBRA + '/personajes.png', [q[1] for q in quienes])
    print('triángulos a la vez:', ', '.join(resumen), f'| {len(verts)} vértices, {len(tris)} triángulos, {len(claves)} poses')


if __name__ == '__main__':
    main()
