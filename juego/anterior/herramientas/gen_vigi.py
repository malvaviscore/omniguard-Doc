"""Malla de Vigi derivada de sitio/publico/js/vigi.js: mismas medidas, con la luz ya calculada en cada vértice.
Unidades: 1.0 del modelo = 1024. En la consola el eje Y apunta hacia abajo. Deja una vista en la carpeta de obra."""
import math
from comun_gen import *

U = 1024
AZUL = (0.047, 0.147, 1.0)
AZUL_BRAZO = (0.032, 0.11, 0.9)
AZUL_CARA = (0.038, 0.12, 0.82)
BLANCO = (0.88, 0.89, 0.93)
NEGRO = (0.015, 0.017, 0.025)
CE = (0.0, 0.2, 0.2)
RE = 0.34
GRUPOS = ['CUERPO', 'BRAZO_IZQ', 'BRAZO_DER', 'ANTENA', 'BOLA', 'OJO', 'IRIS', 'BRILLO', 'ARO', 'ARCO', 'PARPADO']


def smax(a, b, k):
    h = max(0, min(1, .5 - .5 * (b - a) / k))
    return b + (a - b) * h + k * h * (1 - h)


def sd_escudo(x, y):
    d1 = math.hypot(x - .55, y - .3) - 1.3
    d2 = math.hypot(x + .55, y - .3) - 1.3
    return smax(smax(d1, d2, .25), y - .78, .12)


def norm(v):
    l = math.sqrt(sum(c * c for c in v)) or 1
    return tuple(c / l for c in v)


L1 = norm((-.5, .8, .75))
L2 = norm((.9, .1, .4))
L3 = norm((.2, .5, -1))


def color(alb, n, ks=.45, sh=40, emi=0.0):
    v = (0, 0, 1)
    dif = max(0, sum(a * b for a, b in zip(n, L1)))
    fil = max(0, sum(a * b for a, b in zip(n, L2)))
    bk = max(0, sum(a * b for a, b in zip(n, L3)))
    fr = (1 - max(0, n[2])) ** 3
    h = norm(tuple(a + b for a, b in zip(L1, v)))
    spc = max(0, sum(a * b for a, b in zip(n, h))) ** sh * ks
    out = []
    for k in range(3):
        c = alb[k] * (.13 + .9 * dif * (1, .97, .92)[k] + .35 * fil * (.6, .75, 1)[k]) + spc + bk * .4 * (.5, .7, 1)[k] + fr * .35 * (.45, .6, 1)[k] + alb[k] * emi
        out.append(int(255 * max(0, min(1, c)) ** .4545))
    return tuple(out)


verts, cols, tris = [], [], []


def vert(p, c):
    verts.append(p)
    cols.append(c)
    return len(verts) - 1


def tri(a, b, c, g):
    if len({verts[a], verts[b], verts[c]}) == 3:
        tris.append((a, b, c, GRUPOS.index(g)))


def superficie(filas, alb, grupo, cerrar=True, **kw):
    """filas: lista de anillos (listas de puntos). Calcula normales promediando caras y orienta hacia afuera (+z o radial)."""
    n = len(filas[0])
    normales = [[[0, 0, 0] for _ in range(n)] for _ in filas]
    caras = []
    for i in range(len(filas) - 1):
        for j in range(n if cerrar else n - 1):
            k = (j + 1) % n
            caras.append(((i, j), (i, k), (i + 1, k)))
            caras.append(((i, j), (i + 1, k), (i + 1, j)))
    for cara in caras:
        p = [filas[i][j] for i, j in cara]
        a = [p[1][k] - p[0][k] for k in range(3)]
        b = [p[2][k] - p[0][k] for k in range(3)]
        nn = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
        for i, j in cara:
            for k in range(3):
                normales[i][j][k] += nn[k]
    # signo global: la mayoría de las normales deben apuntar lejos del centro
    centro = [sum(p[k] for f in filas for p in f) / (n * len(filas)) for k in range(3)]
    centro[2] -= .5
    s = sum(sum(normales[i][j][k] * (filas[i][j][k] - centro[k]) for k in range(3)) for i in range(len(filas)) for j in range(n))
    signo = 1 if s >= 0 else -1
    ids = []
    for i, f in enumerate(filas):
        fila = []
        for j, p in enumerate(f):
            nn = normales[i][j]
            if not any(abs(c) > 1e-9 for c in nn):   # punto repetido (centro de la tapa)
                nn = [sum(normales[i][m][k] for m in range(n)) for k in range(3)]
                if not any(abs(c) > 1e-9 for c in nn):
                    nn = [0, 0, signo]
            al = alb(i) if callable(alb) else alb
            fila.append(vert(p, color(al, norm([signo * c for c in nn]), **kw)))
        ids.append(fila)
    for a, b, c in caras:
        tri(ids[a[0]][a[1]], ids[b[0]][b[1]], ids[c[0]][c[1]], grupo)
    return ids


def borde(ang, nivel):
    cx, cy = 0.0, 0.12
    lo, hi = 0.0, 2.0
    for _ in range(40):
        m = (lo + hi) / 2
        if sd_escudo(cx + m * math.cos(ang), cy + m * math.sin(ang)) < nivel:
            lo = m
        else:
            hi = m
    return cx + lo * math.cos(ang), cy + lo * math.sin(ang)


def angulos_escudo(n):
    """Más puntos en las esquinas y en la punta."""
    muestras = [borde(i / 720 * 2 * math.pi, 0) for i in range(721)]
    peso = [0.0]
    for i in range(1, 721):
        a, b, c = muestras[i - 1], muestras[i], muestras[(i + 1) % 720]
        l = math.hypot(b[0] - a[0], b[1] - a[1])
        g = abs(math.atan2(c[1] - b[1], c[0] - b[0]) - math.atan2(b[1] - a[1], b[0] - a[0]))
        g = min(g, 2 * math.pi - g)
        peso.append(peso[-1] + l + .34 * g)
    out = []
    for k in range(n):
        obj = peso[-1] * k / n
        i = next(i for i in range(721) if peso[i] >= obj)
        out.append(i / 720 * 2 * math.pi)
    return out


def frente(x, y):
    d2 = sd_escudo(x, y) + .12
    return .10 + .22 * math.sqrt(max(0, min(1, -d2 / .6))) + .12


def cuerpo():
    angs = angulos_escudo(16)

    def anillo(nivel, z):
        out = []
        for a in angs:
            x, y = borde(a, nivel)
            out.append((x, y, frente(x, y) if z is None else z))
        return out
    atras = anillo(-.02, -.14)
    lado = anillo(0, .03)
    bisel = anillo(-.035, .165)
    orilla = anillo(-.115, .225)
    superficie([atras, lado, bisel, orilla], AZUL, 'CUERPO', sh=30)
    surco = anillo(-.15, .205)
    cara = anillo(-.20, None)
    cara = [(x, y, z + .005) for x, y, z in cara]
    superficie([orilla, surco, cara], lambda i: AZUL_CARA if i == 1 else AZUL, 'CUERPO', ks=.5)
    medio = [(x, y, frente(x, y)) for x, y in (borde(a, -.42) for a in angs)]
    centro = [(0, .12, frente(0, .12))] * len(angs)
    superficie([cara, medio, centro], AZUL_CARA, 'CUERPO', ks=.3)


def capsula(a, b, r, grupo, alb, lados=5):
    d = norm([b[k] - a[k] for k in range(3)])
    ref = (0, 0, 1)
    u = norm((d[1] * ref[2] - d[2] * ref[1], d[2] * ref[0] - d[0] * ref[2], d[0] * ref[1] - d[1] * ref[0]))
    w = (d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0])

    def anillo(c, rad):
        return [tuple(c[k] + rad * (math.cos(t) * u[k] + math.sin(t) * w[k]) for k in range(3))
                for t in (i / lados * 2 * math.pi for i in range(lados))]
    punta = [tuple(b[k] + d[k] * r for k in range(3))] * lados
    ante = tuple(b[k] + d[k] * r * .65 for k in range(3))
    superficie([anillo(a, r), anillo(b, r), anillo(ante, r * .72), punta], alb, grupo, ks=.5)


def ojo():
    seg = 12
    filas = []
    for pol in (.93, .52, 0.001):
        filas.append([(CE[0] + RE * math.sin(pol) * math.cos(t), CE[1] + RE * math.sin(pol) * math.sin(t), CE[2] + RE * math.cos(pol) + .02)
                      for t in (i / seg * 2 * math.pi for i in range(seg))])
    superficie(filas, BLANCO, 'OJO', ks=.6, sh=90, emi=.12)


def disco(grupo, radios, colores, seg, extra, ox=0.0, oy=0.0):
    """Casquete sobre la esfera del ojo (mirando al frente), con anillos de color plano."""
    R = RE + extra

    def punto(pol, t):
        x = math.sin(pol) * math.cos(t) + ox
        y = math.sin(pol) * math.sin(t) + oy
        z = math.sqrt(max(0, 1 - x * x - y * y))
        return (CE[0] + R * x, CE[1] + R * y, CE[2] + R * z + .02)
    for i in range(len(radios) - 1):
        r0, r1 = radios[i], radios[i + 1]
        c = colores[i]
        a = [vert(punto(r0, k / seg * 2 * math.pi), c[0]) for k in range(seg)]
        if r1 == 0:
            m = vert(punto(0, 0), c[1])
            for k in range(seg):
                tri(a[k], a[(k + 1) % seg], m, grupo)
        else:
            b = [vert(punto(r1, k / seg * 2 * math.pi), c[1]) for k in range(seg)]
            for k in range(seg):
                tri(a[k], a[(k + 1) % seg], b[(k + 1) % seg], grupo)
                tri(a[k], b[(k + 1) % seg], b[k], grupo)


def aro():
    seg, R, r = 14, .39, .05
    perfil = [(R + r * math.cos(a), .39 + r * math.sin(a)) for a in (0.0, .95, 2.2, math.pi)]
    filas = []
    for rad, z in perfil:
        filas.append([(rad * math.cos(t), .2 + rad * math.sin(t), z + .06) for t in (i / seg * 2 * math.pi for i in range(seg))])
    superficie(filas, BLANCO, 'ARO', ks=.8, sh=60, emi=.05)


def arco():
    n = 8
    blanco = (240, 244, 250)
    arriba, abajo = [], []
    for i in range(n + 1):
        x = -.25 + .5 * i / n
        y = .2 + .11 - 2.2 * x * x
        arriba.append(vert((x, y + .045, .56), blanco))
        abajo.append(vert((x, y - .045, .56), blanco))
    for i in range(n):
        tri(arriba[i], arriba[i + 1], abajo[i + 1], 'ARCO')
        tri(arriba[i], abajo[i + 1], abajo[i], 'ARCO')


def parpado():
    """Ceja caída para la cara de preocupación: tapa la parte alta del ojo."""
    c = color(AZUL, norm((0, .5, .85)))
    c2 = color(AZUL, norm((0, -.1, 1)))
    a = vert((-.30, .53, .57), c)
    b = vert((.30, .53, .57), c)
    d = vert((.30, .345, .60), c2)
    e = vert((-.30, .415, .60), c2)
    tri(a, b, d, 'PARPADO')
    tri(a, d, e, 'PARPADO')


def antena():
    capsula((0, .72, 0), (0, 1.0, 0), .035, 'ANTENA', NEGRO, lados=4)
    seg = 6
    filas = []
    for pol in (math.pi - .001, 2.0, 1.1, .001):
        filas.append([(0.095 * math.sin(pol) * math.cos(t), 1.08 + .095 * math.cos(pol), .095 * math.sin(pol) * math.sin(t))
                      for t in (i / seg * 2 * math.pi for i in range(seg))])
    ids = superficie(filas, (.8, .8, .8), 'BOLA', ks=1.0, sh=14, emi=.65)
    for f in ids:
        for i in f:
            g = max(cols[i])
            cols[i] = (g, g, g)


def montar():
    cuerpo()
    capsula((-.70, .02, .0), (-.98, -.30, .05), .10, 'BRAZO_IZQ', AZUL_BRAZO)
    # brazo derecho: modelado con el origen en el hombro, a lo largo de +X; el programa lo gira
    capsula((0, 0, 0), (.46, 0, 0), .10, 'BRAZO_DER', AZUL_BRAZO)
    antena()
    ojo()
    iris0 = (int(255 * .02 ** .45), int(255 * .07 ** .45), int(255 * .7 ** .45))
    disco('IRIS', [.44, .40, .24], [((5, 10, 40), (5, 10, 40)), ((110, 150, 250), iris0)], 10, .012)
    disco('IRIS', [.24, 0], [((14, 14, 22), (14, 14, 22))], 10, .022)
    disco('BRILLO', [.14, 0], [((235, 240, 255), (255, 255, 255))], 6, .045, ox=-.34, oy=.36)
    aro()
    arco()
    parpado()


def vista(ruta, w=300, h=300):
    zb = [-1e9] * (w * h)
    img = [(14, 18, 40)] * (w * h)
    orden = sorted(tris, key=lambda t: sum(verts[i][2] for i in t[:3]))
    for a, b, c, g in orden:
        if GRUPOS[g] in ('ARCO', 'PARPADO'):
            continue
        p = []
        for i in (a, b, c):
            x, y, z = verts[i]
            if GRUPOS[g] == 'BRAZO_DER':
                an = -.85
                x, y = .70 + x * math.cos(an) - y * math.sin(an), .02 + x * math.sin(an) + y * math.cos(an)
                z += .16 * verts[i][0] / .46
            p.append((w / 2 + x * w * .40, h * .58 - y * w * .40, z, cols[i]))
        (x0, y0, z0, c0), (x1, y1, z1, c1), (x2, y2, z2, c2) = p
        d = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if abs(d) < 1e-9:
            continue
        for y in range(max(0, int(min(y0, y1, y2))), min(h, int(max(y0, y1, y2)) + 2)):
            for x in range(max(0, int(min(x0, x1, x2))), min(w, int(max(x0, x1, x2)) + 2)):
                l0 = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / d
                l1 = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / d
                l2 = 1 - l0 - l1
                if l0 < -.002 or l1 < -.002 or l2 < -.002:
                    continue
                z = l0 * z0 + l1 * z1 + l2 * z2
                if z >= zb[y * w + x]:
                    zb[y * w + x] = z
                    img[y * w + x] = tuple(int(l0 * c0[k] + l1 * c1[k] + l2 * c2[k]) for k in range(3))
    png(ruta, w, h, img)


if __name__ == '__main__':
    montar()
    vista(OBRA + '/vigi.png')
    h = '#pragma once\n#include <psxgte.h>\n'
    h += 'enum {' + ','.join('VIGI_' + g for g in GRUPOS) + '};\n'
    h += f'#define VIGI_VERTICES {len(verts)}\n#define VIGI_TRIANGULOS {len(tris)}\n'
    h += 'extern const SVECTOR vigi_vertices[VIGI_VERTICES];\nextern const uint32_t vigi_colores[VIGI_VERTICES];\n'
    h += 'extern const uint16_t vigi_triangulos[VIGI_TRIANGULOS][4];\n'
    guardar('vigi_malla.h', h)
    c = '#include <stdint.h>\n#include "vigi_malla.h"\nconst SVECTOR vigi_vertices[VIGI_VERTICES] = {\n'
    c += ''.join('{%d,%d,%d,0},\n' % (round(x * U), round(-y * U), round(z * U)) for x, y, z in verts) + '};\n'
    c += matriz('uint32_t', 'vigi_colores', [r | g << 8 | b << 16 for r, g, b in cols], 8, True)
    c += 'const uint16_t vigi_triangulos[VIGI_TRIANGULOS][4] = {\n' + ''.join('{%d,%d,%d,%d},\n' % t for t in tris) + '};\n'
    guardar('vigi_malla.c', c)
    por = {g: sum(1 for t in tris if t[3] == i) for i, g in enumerate(GRUPOS)}
    print('vigi', len(verts), 'vértices', len(tris), 'triángulos', por)
