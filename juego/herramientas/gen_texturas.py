"""Texturas 64x64 de 4 bits (16 colores propios cada una), dibujadas por programa. También la tabla de seno
y el escudo de OmniGuard. Deja una hoja de muestra en la carpeta de obra."""
import math, random
from comun_gen import *

N = 64


def ruido(semilla, escala):
    """Ruido de valor repetible en 64x64."""
    r = random.Random(semilla)
    g = [[r.random() for _ in range(64 // escala)] for _ in range(64 // escala)]
    n = 64 // escala
    out = []
    for y in range(64):
        for x in range(64):
            fx, fy = x / escala, y / escala
            x0, y0 = int(fx) % n, int(fy) % n
            tx, ty = fx - int(fx), fy - int(fy)
            tx, ty = tx * tx * (3 - 2 * tx), ty * ty * (3 - 2 * ty)
            a = g[y0][x0] * (1 - tx) + g[y0][(x0 + 1) % n] * tx
            b = g[(y0 + 1) % n][x0] * (1 - tx) + g[(y0 + 1) % n][(x0 + 1) % n] * tx
            out.append(a * (1 - ty) + b * ty)
    return out


class T:
    def __init__(self, color, semilla, grano=10, manchas=16):
        self.r = random.Random(semilla)
        a, b, c = ruido(semilla, 16), ruido(semilla + 1, 4), ruido(semilla + 2, 2)
        self.p = []
        for i in range(N * N):
            d = (a[i] - .5) * manchas * 2 + (b[i] - .5) * grano * 2 + (c[i] - .5) * grano + (self.r.random() - .5) * grano * .6
            self.p.append([color[0] + d, color[1] + d, color[2] + d * 1.05])

    def px(self, x, y, c, a=1.0):
        q = self.p[(y % 64) * 64 + (x % 64)]
        for k in range(3):
            q[k] = q[k] * (1 - a) + c[k] * a

    def luz(self, x, y, d):
        q = self.p[(y % 64) * 64 + (x % 64)]
        for k in range(3):
            q[k] += d

    def rect(self, x, y, w, h, c, a=1.0):
        for j in range(y, y + h):
            for i in range(x, x + w):
                self.px(i, j, c, a)

    def somb(self, x, y, w, h, d):
        for j in range(y, y + h):
            for i in range(x, x + w):
                self.luz(i, j, d)

    def bisel(self, x, y, w, h, d=28):
        self.somb(x, y, w, 1, d)
        self.somb(x, y + 1, 1, h - 1, d * .7)
        self.somb(x, y + h - 1, w, 1, -d)
        self.somb(x + w - 1, y, 1, h - 1, -d * .7)

    def remache(self, x, y):
        self.px(x, y, (190, 200, 215), .8)
        self.px(x + 1, y, (120, 130, 150), .8)
        self.px(x, y + 1, (90, 95, 110), .8)
        self.px(x + 1, y + 1, (20, 22, 30), .8)

    def grietas(self, n, d=-30):
        for _ in range(n):
            x, y = self.r.randrange(64), self.r.randrange(64)
            for _ in range(self.r.randrange(6, 18)):
                self.luz(x, y, d)
                x += self.r.choice((-1, 0, 1))
                y += self.r.choice((0, 1))

    def suciedad(self, n, c, a=.35, rad=5):
        for _ in range(n):
            cx, cy, r = self.r.randrange(64), self.r.randrange(64), self.r.randrange(2, rad + 1)
            for j in range(-r, r + 1):
                for i in range(-r, r + 1):
                    d = math.hypot(i, j) / r
                    if d < 1 and self.r.random() > d * .6:
                        self.px(cx + i, cy + j, c, a * (1 - d * .5))


def concreto():
    t = T((104, 108, 120), 1, 9, 14)
    t.suciedad(8, (60, 62, 74)); t.grietas(3)
    t.somb(0, 0, 64, 1, -30); t.somb(0, 0, 1, 64, -30); t.somb(0, 1, 64, 1, 14); t.somb(1, 0, 1, 64, 10)
    return t


def piso_franja():
    t = concreto()
    for x in range(4, 14):
        for y in range(64):
            if t.r.random() > .12:
                t.px(x, y, (214, 168, 52), .85)
    t.somb(3, 0, 1, 64, -25); t.somb(14, 0, 1, 64, -25)
    return t


def muro():
    t = T((112, 118, 136), 7, 8, 12)
    for y in (0, 32):
        t.bisel(0, y, 32, 32, 20); t.bisel(32, y, 32, 32, 20)
    for x in (5, 25, 37, 57):
        for y in (5, 25, 37):
            t.px(x, y, (40, 44, 56)); t.px(x, y + 1, (170, 178, 196), .6)
    t.rect(0, 50, 64, 3, (61, 107, 255), .75)
    t.somb(0, 53, 64, 11, -34); t.somb(0, 53, 64, 1, -20)
    t.suciedad(10, (38, 36, 40), .4, 6)
    t.grietas(2)
    return t


def ladrillo():
    t = T((108, 74, 70), 11, 12, 16)
    r = random.Random(3)
    for f in range(8):
        off = 0 if f % 2 else 8
        for b in range(5):
            x = b * 16 + off - 8
            d = r.uniform(-18, 18)
            t.somb(x % 64 if x >= 0 else 0, f * 8, 0, 0, 0)
            for i in range(x + 1, x + 15):
                for j in range(f * 8 + 1, f * 8 + 7):
                    t.luz(i, j, d)
            for i in range(x, x + 16):
                t.px(i, f * 8, (80, 80, 92), .8); t.luz(i, f * 8 + 1, 18); t.luz(i, f * 8 + 7, -22)
            for j in range(f * 8, f * 8 + 8):
                t.px(x, j, (80, 80, 92), .8)
    t.suciedad(10, (30, 28, 34), .45, 7)
    return t


def metal():
    t = T((96, 108, 134), 13, 5, 10)
    for x in range(64):
        d = math.sin(x / 64 * 2 * math.pi * 8) * 24
        t.somb(x, 0, 1, 64, d)
    t.somb(0, 0, 64, 2, -35); t.somb(0, 2, 64, 1, 30); t.somb(0, 62, 64, 2, -35)
    for x in range(3, 64, 8):
        t.remache(x, 6); t.remache(x, 56)
    t.suciedad(14, (86, 60, 46), .45, 4)
    return t


def caja_en(t, x, y, w, h, tono):
    for j in range(y, y + h):
        for i in range(x, x + w):
            t.px(i, j, (tono[0] + t.r.uniform(-7, 7), tono[1] + t.r.uniform(-7, 7), tono[2] + t.r.uniform(-7, 7)))
    t.bisel(x, y, w, h, 26)
    cx = x + w // 2
    t.rect(cx - 1, y + 1, 3, h // 3 + 1, (196, 172, 126), .85)
    t.rect(x + 2, y + h - 6, min(8, w - 4), 4, (222, 226, 232), .9)
    for i in range(min(7, w - 4)):
        if i % 2 == 0:
            t.rect(x + 2 + i, y + h - 5, 1, 2, (30, 30, 40))


def estanteria():
    t = T((24, 28, 40), 17, 6, 8)
    for fila, y0 in enumerate((0, 21, 42)):
        x = 4
        r = random.Random(40 + fila)
        while x < 58:
            w = r.choice((11, 13, 16, 18))
            w = min(w, 60 - x)
            h = r.choice((12, 14, 16, 17))
            if w >= 7:
                caja_en(t, x, y0 + 18 - h, w - 1, h, r.choice(((156, 120, 84), (134, 104, 76), (170, 138, 96), (88, 108, 150))))
            x += w
        t.rect(0, y0 + 18, 64, 3, (61, 92, 190))
        t.somb(0, y0 + 18, 64, 1, 45); t.somb(0, y0 + 20, 64, 1, -40)
        for i in range(8, 64, 12):
            t.px(i, y0 + 19, (232, 196, 90))
    for x in (0, 61):
        t.rect(x, 0, 3, 64, (214, 140, 40))
        t.somb(x, 0, 1, 64, 40); t.somb(x + 2, 0, 1, 64, -45)
        for y in range(3, 64, 5):
            t.px(x + 1, y, (40, 30, 20))
    return t


def carton():
    t = T((150, 116, 80), 19, 8, 10)
    for x in range(0, 64, 3):
        t.somb(x, 0, 1, 64, -6)
    t.bisel(0, 0, 64, 64, 36); t.bisel(1, 1, 62, 62, 22)
    t.rect(27, 0, 10, 64, (190, 164, 112), .8); t.somb(27, 0, 1, 64, 20); t.somb(36, 0, 1, 64, -25)
    t.rect(6, 40, 17, 14, (224, 228, 236))
    for i in range(14):
        if (i * 7) % 3:
            t.rect(8 + i, 46, 1, 6, (20, 22, 30))
    t.rect(8, 42, 13, 2, (61, 107, 255))
    for x in (44, 52):
        for k in range(5):
            t.rect(x + 2 - k, 40 + k, 1 + 2 * k, 1, (70, 40, 30))
        t.rect(x + 1, 45, 3, 7, (70, 40, 30))
    return t


def porton():
    t = T((104, 112, 132), 23, 5, 8)
    for y in range(0, 56, 7):
        t.somb(0, y, 64, 1, 38); t.somb(0, y + 1, 64, 1, 16); t.somb(0, y + 5, 64, 1, -20); t.somb(0, y + 6, 64, 1, -44)
    for y in range(56, 64):
        for x in range(64):
            t.px(x, y, (232, 176, 48) if ((x + y) // 6) % 2 else (22, 22, 28))
    t.somb(0, 56, 64, 1, 40)
    t.rect(26, 45, 12, 4, (30, 32, 42)); t.bisel(26, 45, 12, 4, 30)
    t.suciedad(8, (60, 50, 44), .35, 5)
    t.rect(0, 0, 3, 64, (44, 48, 62)); t.rect(61, 0, 3, 64, (44, 48, 62))
    for y in range(4, 56, 10):
        t.remache(0, y); t.remache(62, y)
    return t


FUENTE35 = {'S': '111100111001111', 'A': '010101111101101', 'L': '100100100100111', 'I': '111010010010111', 'D': '110101101101110'}


def puerta_salida():
    t = T((64, 74, 92), 29, 5, 8)
    t.bisel(2, 2, 60, 62, 30); t.bisel(8, 22, 48, 18, -20); t.bisel(8, 44, 48, 16, -20)
    t.rect(8, 6, 48, 13, (24, 132, 78)); t.bisel(8, 6, 48, 13, 45)
    x = 13
    for c in 'SALIDA':
        for i, b in enumerate(FUENTE35[c]):
            if b == '1':
                t.rect(x + (i % 3) * 2, 8 + (i // 3) * 2 - 1 + 1, 2, 2, (220, 255, 232))
        x += 7
    t.rect(10, 38, 44, 4, (190, 196, 208)); t.somb(10, 38, 44, 1, 45); t.somb(10, 41, 44, 1, -60)
    return t


def pantallas():
    t = T((14, 18, 30), 31, 3, 5)
    r = random.Random(5)
    for j in range(2):
        for i in range(2):
            x, y = 2 + i * 31, 3 + j * 30
            t.rect(x, y, 29, 27, (44, 50, 66)); t.bisel(x, y, 29, 27, 26)
            t.rect(x + 2, y + 2, 25, 21, (26, 52, 110))
            if (i + j) % 2 == 0:
                for k in range(3, 22, 3):
                    t.rect(x + 4, y + k, r.randrange(6, 21), 1, (120, 170, 255), .85)
            else:
                t.rect(x + 3, y + 3, 11, 9, (70, 88, 130)); t.rect(x + 15, y + 3, 11, 9, (96, 112, 150))
                t.rect(x + 3, y + 13, 11, 9, (84, 100, 140)); t.rect(x + 15, y + 13, 11, 9, (50, 66, 110))
                t.rect(x + 19, y + 7, 2, 4, (230, 236, 255))
            t.px(x + 25, y + 25, (60, 230, 130)); t.px(x + 3, y + 25, (232, 176, 48))
    return t


def asfalto():
    t = T((66, 68, 78), 37, 17, 10)
    for _ in range(140):
        t.luz(t.r.randrange(64), t.r.randrange(64), t.r.choice((30, -22)))
    t.grietas(4, -24); t.suciedad(5, (30, 30, 36), .5, 7)
    return t


def pasto():
    t = T((52, 92, 66), 41, 14, 18)
    for _ in range(420):
        x, y = t.r.randrange(64), t.r.randrange(64)
        d = t.r.uniform(-28, 36)
        t.luz(x, y, d); t.luz(x, y + 1, d * .6)
    return t


def baldosa():
    t = T((118, 122, 138), 43, 4, 6)
    for y in range(0, 64, 32):
        for x in range(0, 64, 32):
            if (x + y) // 32 % 2:
                t.somb(x, y, 32, 32, -16)
            t.bisel(x, y, 32, 32, 18)
    t.suciedad(4, (70, 74, 90), .3, 4)
    return t


def reja():
    t = T((10, 10, 14), 47, 0, 0)
    huecos = [True] * 4096
    def pon(x, y, c):
        t.p[y * 64 + x] = list(c); huecos[y * 64 + x] = False
    for y in range(64):
        for x in range(64):
            if (x + y) % 9 == 0 or (x - y) % 9 == 0:
                pon(x, y, (132, 142, 162))
    for x in range(64):
        for y in range(4):
            pon(x, y, (168, 178, 196) if y < 2 else (80, 86, 104))
    for y in range(64):
        for x in (0, 1, 2, 3):
            pon(x, y, (150, 160, 180) if x < 2 else (70, 76, 94))
    t.huecos = huecos
    return t


def madera():
    t = T((122, 88, 60), 53, 6, 8)
    for x in range(64):
        t.somb(x, 0, 1, 64, math.sin(x * .9) * 6 + math.sin(x * .37) * 8)
    for x in range(0, 64, 16):
        t.somb(x, 0, 1, 64, -40); t.somb(x + 1, 0, 1, 64, 18)
        t.remache(x + 7, 4); t.remache(x + 7, 58)
    t.bisel(0, 0, 64, 64, 30)
    return t


def tablero():
    t = T((132, 138, 150), 59, 4, 6)
    t.bisel(1, 1, 62, 62, 34); t.bisel(5, 5, 54, 54, -24)
    for i in range(4):
        x = 10 + i * 12
        t.rect(x, 12, 9, 16, (34, 38, 50)); t.bisel(x, 12, 9, 16, 24)
        t.rect(x + 3, 14 + (i % 2) * 6, 3, 7, (222, 226, 232))
        t.rect(x + 3, 31, 3, 3, (60, 230, 130) if i != 2 else (230, 70, 70))
    for k in range(10):
        t.rect(32 - k, 38 + k * 2, 1 + 2 * k, 2, (238, 190, 40))
    t.rect(31, 43, 3, 9, (20, 20, 24)); t.rect(31, 54, 3, 3, (20, 20, 24))
    return t


def techo():
    t = T((52, 58, 76), 61, 4, 8)
    t.bisel(0, 0, 64, 64, 30)
    for x in range(0, 64, 16):
        t.somb(x, 0, 2, 64, -20)
    return t


LISTA = [('CONCRETO', concreto), ('PISO_FRANJA', piso_franja), ('MURO', muro), ('LADRILLO', ladrillo), ('METAL', metal),
         ('ESTANTERIA', estanteria), ('CARTON', carton), ('PORTON', porton), ('SALIDA', puerta_salida), ('PANTALLAS', pantallas),
         ('ASFALTO', asfalto), ('PASTO', pasto), ('BALDOSA', baldosa), ('REJA', reja), ('MADERA', madera), ('TABLERO', tablero),
         ('TECHO', techo)]


def cuantizar(pix, huecos):
    r = random.Random(9)
    libres = 15 if huecos else 16
    muestra = [p for i, p in enumerate(pix) if not (huecos and huecos[i])]
    lum = sorted(muestra, key=lambda p: p[0] * 3 + p[1] * 6 + p[2])
    centros = [list(lum[int((k + .5) * len(lum) / libres)]) for k in range(libres)]

    def cerca(p):
        return min(range(libres), key=lambda k: 3 * (p[0] - centros[k][0]) ** 2 + 4 * (p[1] - centros[k][1]) ** 2 + 2 * (p[2] - centros[k][2]) ** 2)
    for _ in range(8):
        suma = [[0, 0, 0, 0] for _ in range(libres)]
        for p in muestra:
            s = suma[cerca(p)]
            s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3] += 1
        for k, s in enumerate(suma):
            centros[k] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]] if s[3] else list(r.choice(muestra))
    base = 1 if huecos else 0
    idx = [0 if huecos and huecos[i] else cerca(p) + base for i, p in enumerate(pix)]
    pal = ([[0, 0, 0]] if huecos else []) + centros
    return idx, pal


def texturas():
    pix, clut, hoja = [], [], []
    nombres = []
    for k, (nombre, f) in enumerate(LISTA):
        t = f()
        huecos = getattr(t, 'huecos', None)
        p = [[max(0, min(255, v)) for v in q] for q in t.p]
        idx, pal = cuantizar(p, huecos)
        pix += empacar4(idx)
        for i, c in enumerate(pal):
            clut.append(rgb15(c, bool(huecos) and i == 0))
        hoja.append([tuple(int(v) for v in pal[i]) for i in idx])
        nombres.append(nombre)
    w, h = 6 * 66, 3 * 66
    img = [(255, 0, 255)] * (w * h)
    for k, t in enumerate(hoja):
        ox, oy = (k % 6) * 66, (k // 6) * 66
        for y in range(64):
            img[(oy + y) * w + ox:(oy + y) * w + ox + 64] = t[y * 64:y * 64 + 64]
    png(OBRA + '/texturas.png', w, h, img)
    h_ = '#pragma once\n#include <stdint.h>\nenum {' + ','.join('TEX_' + n for n in nombres) + ',TEX_TOTAL};\n'
    h_ += 'extern const uint32_t tex_pix[TEX_TOTAL*512];\nextern const uint16_t tex_clut[TEX_TOTAL*16];\n'
    guardar('texturas.h', h_)
    guardar('texturas.c', '#include "texturas.h"\n' + matriz('uint32_t', 'tex_pix', pix, 8, True) +
            matriz('uint16_t', 'tex_clut', clut, 16, True, ' __attribute__((aligned(4)))'))


def escudo():
    """Escudo de shared/Brand.jsx (100x110) rasterizado a 96x106, 4 niveles de cobertura en 15 tonos."""
    def bez(p0, p1, p2, p3):
        return [tuple((1 - t) ** 3 * p0[k] + 3 * (1 - t) ** 2 * t * p1[k] + 3 * (1 - t) * t ** 2 * p2[k] + t ** 3 * p3[k]
                      for k in (0, 1)) for t in [i / 24 for i in range(25)]]
    cont = [(50, 6), (90, 21), (90, 54)] + bez((90, 54), (90, 81), (72, 98), (50, 107)) + bez((50, 107), (28, 98), (10, 81), (10, 54)) + [(10, 21), (50, 6)]

    def dist(x, y):
        m = 1e9
        for (ax, ay), (bx, by) in zip(cont, cont[1:]):
            dx, dy = bx - ax, by - ay
            l = dx * dx + dy * dy
            t = 0 if l == 0 else max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / l))
            m = min(m, math.hypot(x - ax - t * dx, y - ay - t * dy))
        return m

    def cubierto(x, y):
        if dist(x, y) <= 4:
            return True
        r = math.hypot(x - 50, y - 55)
        return r <= 7.5 or 18 <= r <= 22
    W, H = 96, 106
    S = 100 / 96
    idx = []
    for y in range(H):
        for x in range(W):
            n = sum(cubierto((x + (i + .5) / 3) * S, (y + (j + .5) / 3) * 110 / 106) for i in range(3) for j in range(3))
            idx.append(0 if n == 0 else max(1, round(n * 15 / 9)))
    clut = [0] + [rgb15((61 * min(1, k / 12) + max(0, k - 12) * 12, 107 * min(1, k / 12) + max(0, k - 12) * 10,
                         255 * min(1, .25 + k / 14))) for k in range(1, 16)]
    png(OBRA + '/escudo.png', W, H, [(i * 17, i * 17, i * 17) for i in idx])
    guardar('escudo.c', '#include <stdint.h>\n' + matriz('uint32_t', 'escudo_pix', empacar4(idx), 8, True) +
            matriz('uint16_t', 'escudo_clut', clut, 16, True, ' __attribute__((aligned(4)))'))


def seno():
    guardar('seno.c', '#include <stdint.h>\n' + matriz('int16_t', 'tabla_seno', [round(math.sin(i * math.pi / 2048) * 4096) for i in range(1025)]))


if __name__ == '__main__':
    texturas(); escudo(); seno()
    print('texturas listas')
