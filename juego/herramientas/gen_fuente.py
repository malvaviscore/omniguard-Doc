"""Empaqueta los signos rasterizados en una página de 4 bits (256 de ancho) y su tabla de medidas."""
from comun_gen import *

ANCHO = 256
signos = {0: [], 1: []}
for linea in open(os.path.join(AQUI, 'fuente_rajdhani.txt'), encoding='ascii').read().split('\n'):
    if not linea.strip():
        continue
    tam, cp, adv, px = linea.split()
    signos[int(tam)].append((int(cp), int(adv), [int(c, 16) for c in px]))

atlas = {}
x = y = 0
alto_fila = 0
tablas = []
info = []
for tam in (0, 1):
    # alto común: de la fila más alta usada a la más baja, para alinear las líneas base
    filas = [j for _, _, p in signos[tam] for j in range(40) if any(v > 1 for v in p[j * 48:(j + 1) * 48])]
    y0, y1 = min(filas), max(filas) + 1
    alto = y1 - y0
    # fila de las mayúsculas, para centrar en vertical
    h = next(p for c, _, p in signos[tam] if c == ord('H'))
    mayus = [j - y0 for j in range(40) if any(v > 3 for v in h[j * 48:(j + 1) * 48])]
    info.append((alto, min(mayus), max(mayus) + 1 - min(mayus)))
    tabla = []
    for cp, adv, p in signos[tam]:
        cols = [i for i in range(48) if any(p[j * 48 + i] > 1 for j in range(y0, y1))]
        if cols:
            x0, x1 = min(cols), max(cols) + 1
        else:
            x0, x1 = 8, 8
        w = x1 - x0
        if 0 < w <= 16 and x // 16 != (x + w - 1) // 16:   # sin cruzar bloques de 16: hay emuladores que ahí repiten una columna
            x = (x + 15) // 16 * 16
        if x + w > ANCHO:
            x, y = 0, y + alto_fila + 1
            alto_fila = 0
        for j in range(alto):
            for i in range(w):
                atlas[(x + i, y + j)] = p[(y0 + j) * 48 + x0 + i]
        tabla.append((cp, x, y, w, x0 - 8, max(adv, w + 1 + x0 - 8) if w else adv))
        if w:
            x += w + 1
            alto_fila = max(alto_fila, alto)
    tablas.append(tabla)
    x, y = 0, y + alto_fila + 1
    alto_fila = 0

ALTO = (y + 1 + 7) // 8 * 8
assert ALTO <= 256, ALTO
idx = []
for j in range(ALTO):
    for i in range(ANCHO):
        v = atlas.get((i, j), 0)
        idx.append(0 if v < 3 else v)

h = '#pragma once\n#include <stdint.h>\n'
h += 'typedef struct { uint16_t cp; uint8_t u, v, w; int8_t dx; uint8_t avance; } Signo;\n'
h += f'#define FUENTE_ALTO_TEXTURA {ALTO}\n#define FUENTE_SIGNOS {len(tablas[0])}\n'
h += f'#define FUENTE0_ALTO {info[0][0]}\n#define FUENTE0_ARRIBA {info[0][1]}\n#define FUENTE0_MAYUS {info[0][2]}\n'
h += f'#define FUENTE1_ALTO {info[1][0]}\n#define FUENTE1_ARRIBA {info[1][1]}\n#define FUENTE1_MAYUS {info[1][2]}\n'
h += 'extern const Signo fuente_signos[2][FUENTE_SIGNOS];\nextern const uint32_t fuente_pix[];\n'
guardar('fuente.h', h)
c = '#include "fuente.h"\nconst Signo fuente_signos[2][FUENTE_SIGNOS] = {\n'
for t in tablas:
    c += '{' + ','.join('{%d,%d,%d,%d,%d,%d}' % s for s in t) + '},\n'
c += '};\n' + matriz('uint32_t', 'fuente_pix', empacar4(idx), 8, True)
guardar('fuente.c', c)
png(OBRA + '/fuente.png', ANCHO, ALTO, [(v * 17,) * 3 for v in idx])
print('fuente', ANCHO, ALTO, info)
