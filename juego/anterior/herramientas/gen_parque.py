"""El parque industrial de la ronda perimetral: 40x40 celdas, con sus faroles, objetos y charcos.
Escribe src/generado/parque.c. La primera fila es el norte."""
from comun_gen import *

N = 40
m = [[':'] * N for _ in range(N)]

def rect(c0, f0, c1, f1, ch):
    for f in range(f0, f1 + 1):
        for c in range(c0, c1 + 1):
            m[f][c] = ch

# calles
for a in (3, 18, 33):
    rect(3, a, 35, a + 2, ';')
    rect(a, 3, a + 2, 35, ';')
# playas de asfalto alrededor de los galpones
rect(8, 8, 15, 15, ';'); rect(24, 8, 31, 15, ';'); rect(8, 23, 15, 30, ';'); rect(24, 24, 31, 30, ';')
# galpones
rect(9, 9, 14, 13, 'M'); rect(25, 9, 30, 12, 'B'); rect(9, 25, 13, 29, 'B'); rect(26, 26, 30, 29, 'M')
# cierre perimetral
for i in range(N):
    m[0][i] = m[N - 1][i] = m[i][0] = m[i][N - 1] = 'V'

objetos = []
def obj(tipo, c, f, dx=0, dz=0):
    objetos.append((tipo, c * 512 + 256 + dx, (N - 1 - f) * 512 + 256 + dz))

for c, f in ((25, 14), (29, 14), (11, 15), (26, 24), (8, 31), (14, 23)):
    obj('OBJ_CONTENEDOR', c, f)
for c, f in ((16, 10), (23, 27), (32, 12), (7, 27)):
    obj('OBJ_CONTENEDOR_NS', c, f)
for c, f in ((15, 8), (24, 15), (10, 30), (30, 24)):
    obj('OBJ_TAMBOR', c, f, 100, -80)
for c, f in ((8, 9), (31, 9), (15, 26), (25, 30)):
    obj('OBJ_CAJON', c, f)
arboles = [(1, 1), (2, 9), (1, 15), (2, 24), (1, 31), (2, 38), (9, 1), (15, 2), (24, 1), (31, 2), (38, 1), (37, 8), (38, 16), (37, 25),
           (38, 33), (31, 38), (23, 37), (16, 38), (9, 37), (7, 7), (16, 16), (23, 16), (32, 17), (16, 23), (23, 23), (7, 17), (17, 31), (32, 31)]
for c, f in arboles:
    obj('OBJ_ARBOL', c, f)
faroles = [(6, 6), (17, 6), (27, 2), (32, 6), (6, 17), (17, 17), (22, 17), (32, 21), (6, 27), (17, 27), (22, 32), (32, 32),
           (12, 17), (28, 21), (11, 32), (28, 36), (12, 6), (21, 10)]
for c, f in faroles:
    obj('OBJ_POSTE', c, f)
charcos = [(12, 4), (27, 19), (19, 28), (6, 34), (34, 12)]

h = '// Generado por herramientas/. No editar a mano.\n#include "parque.h"\n'
h += 'const char *const parque_filas[%d] = {\n' % N + ''.join('    "%s",\n' % ''.join(r) for r in m) + '};\n'
h += 'const Objeto parque_objetos[] = {\n' + ''.join('    { %s, %d, %d },\n' % o for o in objetos) + '};\n'
h += 'const int parque_n_objetos = %d;\n' % len(objetos)
h += 'const Lampara parque_lamparas[] = {\n' + ''.join('    { %d, %d, %s, 22 },\n' % (c * 512 + 256, (N - 1 - f) * 512 + 256,
      '150, 130, 90' if i % 3 else '100, 130, 190') for i, (c, f) in enumerate(faroles)) + '};\n'
h += 'const int parque_n_lamparas = %d;\n' % len(faroles)
h += 'const int16_t parque_charcos[][2] = {\n' + ''.join('    { %d, %d },\n' % (c * 512 + 256, (N - 1 - f) * 512 + 256) for c, f in charcos) + '};\n'
open(os.path.join(GEN, 'parque.c'), 'w', encoding='utf-8', newline='\n').write(h)
open(os.path.join(GEN, 'parque.h'), 'w', encoding='utf-8', newline='\n').write(
    '#pragma once\n#include "../mundo.h"\n#define PARQUE_N %d\n#define PARQUE_CHARCOS %d\n' % (N, len(charcos)) +
    'extern const char *const parque_filas[];\nextern const Objeto parque_objetos[];\nextern const int parque_n_objetos;\n'
    'extern const Lampara parque_lamparas[];\nextern const int parque_n_lamparas;\nextern const int16_t parque_charcos[][2];\n')
print('parque', len(objetos), 'objetos', len(faroles), 'faroles')
