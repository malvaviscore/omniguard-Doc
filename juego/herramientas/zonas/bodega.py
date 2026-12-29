"""Zona Video · Bodega (niveles 1 a 3). Su código en C: src/zona_bodega.c."""

TIPOS = ['tablon', 'camion', 'contenedor', 'barrera']
PARAMETROS = {'tablon': {'largo': 1, 'eje': 2, 'arriba': 3}}
PALETAS = {
    'bodega': ((74, 82, 110), (176, 168, 172), (104, 94, 94), (120, 116, 140), (150, 110, 90), (214, 170, 90), 1),
}
SOLIDOS = {'camion': (150, 330, 420), 'contenedor': (256, 128, 512), 'barrera': (128, 56, 176)}
# pisos pintados: franjas de advertencia, muelle de carga y concreto de bodega
MATERIALES = {
    'h': ('CONCRETO', (236, 188, 52), (184, 122, 86), (70, 66, 74)),
    'k': ('CONCRETO', (150, 156, 168), (120, 110, 112)),
    'b': ('CONCRETO', (214, 208, 196), (164, 120, 96)),
}


def modelos(g):
    rojo, blanco, gris, ne = (214, 70, 60), (240, 240, 244), (130, 134, 146), (34, 30, 42)
    camion = [g.bloque((0, 190, -90), (140, 130, 230), blanco, 10), g.bloque((0, 140, 230), (130, 100, 90), rojo, 10),
              g.bloque((0, 205, 236), (133, 36, 84), (130, 200, 236), 0, sesgo=-20),
              g.bloque((0, 56, 0), (110, 14, 330), gris, 0)]
    for x in (-132, 132):
        for z in (-220, -100, 220):
            camion.append(g.tubo(0, (x - 20, 54, z), (x + 20, 54, z), 54, 54, 6, ne, 8, tapa0=True, tapa1=True, sesgo=-24))
    az = (52, 128, 150)
    contenedor = [g.bloque((0, 256, 0), (256, 254, 128), az, 10)]
    contenedor += [g.bloque((x, 256, z), (14, 236, 2), (38, 96, 116), 0, sesgo=-24) for x in (-170, -60, 60, 170) for z in (-131, 131)]
    am = (244, 190, 44)
    barrera = [g.bloque((0, 40, 0), (128, 40, 56), gris, 7), g.bloque((0, 128, 0), (128, 48, 34), gris, 7)]
    barrera += [g.bloque((x, 128, z), (30, 30, 2), am, 0, sesgo=-24) for x in (-64, 64) for z in (-37, 37)]
    tablon = [g.bloque((0, -14, 0), (128, 12, 70), (206, 146, 80), 6), g.bloque((0, -1, 0), (6, 2, 70), (120, 76, 46), 0, sesgo=-30)]
    return [('camion', camion), ('contenedor', contenedor), ('barrera', barrera), ('tablon', tablon)]
