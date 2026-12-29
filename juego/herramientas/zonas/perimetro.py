"""Zona Mapas · Perímetro (niveles 10 a 12). Su código en C: src/zona_perimetro.c y src/perimetro_*.c."""
import math

TIPOS = ['balsa', 'mojon', 'cajonmetal', 'grua', 'jaula', 'torre', 'bateria', 'rondin', 'carrito', 'manga', 'roca',
         'borde', 'caseta', 'molino', 'globocred', 'carpa']
# grúa: los otros dos puntos (celdas) donde deja su carga
PARAMETROS = {'grua': {'bx': 1, 'bz': 2, 'cx': 3, 'cz': 4},
              # lo que va al costado del camino y en las orillas: 0 juncos, 1 farol, 2 valla, 3 charco, 4 letrero
              'borde': {'clase': 1}}
APARATOS = ['iman', 'patines', 'globos']
SOLIDOS = {'mojon': (48, 48, 400), 'torre': (100, 100, 900), 'roca': (112, 112, 220), 'caseta': (256, 192, 520),
           'molino': (100, 100, 700), 'carpa': (240, 200, 160)}
PALETAS = {
    'perimetro': ((104, 70, 150), (255, 196, 118), (206, 152, 114), (146, 100, 146), (104, 78, 134), (214, 112, 82), 0),
    # nivel 10: más allá del alcance de dibujo se ve agua y no tierra
    'perimetro_rio': ((104, 70, 150), (255, 196, 118), (84, 116, 172), (146, 100, 146), (104, 78, 134), (214, 112, 82), 0),
}
MATERIALES = {
    'R': ('MURO', (206, 150, 108), (150, 96, 92)),                    # piedra de la loma
    'j': ('CONCRETO', (158, 164, 70), (156, 104, 72)),                # pasto dorado liso (sin adornos: barato)
    'c': ('CONCRETO', (112, 100, 122), (120, 92, 88)),                # camino
    'n': ('CONCRETO', (238, 190, 66), (120, 92, 88)),                 # raya del camino
    't': ('CONCRETO', (192, 142, 92), (150, 104, 76)),                # tierra
    'z': ('AGUA', (66, 116, 188), (130, 98, 98)),                     # agua del atardecer
}


def revisar(n, piso):
    """Lo que la zona vuelve transitable, para revisar_nivel.py: balsa, cajones-puente y globos."""
    def zona(x0, z0, x1, z1, alt):
        for z in range(z0, z1 + 1):
            for x in range(x0, x1 + 1):
                piso[(x, z)] = alt
    if n.num == 10:
        zona(17, 7, 17, 10, 12)         # cajones de metal en el canal
        zona(6, 15, 15, 16, 11)         # recorrido de la balsa
        zona(10, 17, 12, 21, 11)
        zona(13, 20, 15, 21, 11)
        zona(6, 17, 7, 20, 11)          # bajo el muelle
    if n.num == 12:
        zona(13, 8, 13, 9, 16)          # cajón llevado con globos como escalón de la meseta A
        zona(19, 31, 28, 33, 27)        # planeo con la sombrilla de la meseta oeste a la del este
    if n.num == 11:
        zona(38, 37, 43, 43, 14)        # salto con los patines a la credencial


def modelos(g):
    ne = (34, 30, 42)
    mad, mad2 = (196, 132, 76), (146, 94, 58)
    gris, acero = (128, 138, 160), (182, 196, 214)
    rojo, blanco, am = (220, 72, 62), (244, 240, 232), (246, 188, 46)
    B, T, P = g.bloque, g.tubo, g.placa

    def rueda(x, y, z, r, ancho=26):
        return T(0, (x - ancho, y, z), (x + ancho, y, z), r, r, 6, ne, 8, tapa0=True, tapa1=True, sesgo=-24)

    balsa = [B((0, -40, 0), (246, 24, 246), mad, 8)]
    balsa += [B((0, -15, z), (246, 3, 5), mad2, 0, sesgo=-30) for z in (-164, -82, 0, 82, 164)]
    balsa += [T(0, (x, -52, -236), (x, -52, 236), 34, 34, 6, (64, 120, 160), 7, tapa0=True, tapa1=True, sesgo=10) for x in (-206, 206)]
    balsa += [B((x, 8, z), (20, 28, 20), acero, 6) for x in (-224, 224) for z in (-224, 224)]
    mojon = [T(0, (0, 0, 0), (0, 380, 0), 34, 28, 6, acero, 8, tapa1=True),
             T(0, (0, 280, 0), (0, 330, 0), 44, 44, 6, rojo, 7, sesgo=-12),
             g.esferoide(0, (0, 408, 0), (46, 40, 46), 7, 3, am, 7)]
    electro = [T(0, (0, 0, 0), (0, 60, 0), 118, 96, 8, (90, 98, 122), 9, tapa0=True, tapa1=True),
               T(0, (0, 22, 0), (0, 42, 0), 122, 118, 8, am, 0, sesgo=-14),
               T(0, (0, 60, 0), (0, 110, 0), 20, 20, 4, acero, 6)]
    jaula = [B((0, 8, 0), (128, 8, 128), gris, 7, sesgo=16)]
    jaula += [B((x, 80, z), (9, 70, 9), acero, 6) for x in (-118, 118) for z in (-118, 118)]
    jaula += [B((0, 150, z), (126, 8, 8), acero, 5) for z in (-118, 118)]
    jaula += [B((x, 150, 0), (8, 8, 126), acero, 5) for x in (-118, 118)]
    torre = [T(0, (x, 0, z), (x * 0.45, 900, z * 0.45), 22, 16, 4, am, 7) for x in (-100, 100) for z in (-100, 100)]
    torre += [B((0, 930, 0), (80, 44, 80), am, 9), B((0, 930, 82), (48, 24, 3), (130, 200, 236), 0, sesgo=-30),
              B((0, 420, 0), (82, 10, 82), mad2, 6)]
    brazo = [B((0, 0, 256), (26, 30, 256), am, 8), B((0, 32, 256), (8, 3, 256), ne, 0, sesgo=-30)]
    bateria = [B((0, 50, 0), (62, 50, 40), (58, 66, 92), 8), B((0, 58, 42), (48, 18, 2), am, 0, sesgo=-30),
               B((-34, 112, 0), (12, 12, 12), rojo, 6), B((34, 112, 0), (12, 12, 12), acero, 6)]
    azul = (61, 107, 255)
    rondin = [B((0, 96, 0), (112, 34, 190), blanco, 10), B((0, 100, 0), (116, 10, 192), azul, 0, sesgo=-24),
              B((0, 150, 150), (100, 28, 46), blanco, 9), B((0, 150, -178), (108, 40, 14), azul, 8),
              B((-44, 186, 162), (24, 12, 14), (255, 236, 150), 6), B((44, 186, 162), (24, 12, 14), (255, 236, 150), 6),
              B((0, 190, -178), (30, 12, 14), rojo, 6)]
    rondin += [T(0, (x, 130, -40), (x, 330, -40), 10, 10, 4, gris, 5) for x in (-100, 100)]
    rondin += [B((0, 334, -40), (110, 8, 60), azul, 7)]
    rondin += [T(0, (x - 24, 54, z), (x + 24, 54, z), 54, 54, 5, ne, 8, tapa0=x < 0, tapa1=x > 0, sesgo=-24) for x in (-126, 126) for z in (-130, 130)]
    verde = (110, 186, 120)
    carrito = [B((0, 88, 0), (96, 28, 160), blanco, 10), B((0, 140, 130), (86, 26, 34), verde, 8),
               B((0, 140, -130), (86, 34, 30), verde, 8), B((0, 360, -16), (112, 10, 130), verde, 9),
               B((0, 372, -16), (60, 4, 70), blanco, 0, sesgo=-30)]
    carrito += [T(0, (x, 112, z), (x, 355, z), 8, 8, 4, gris, 4) for x in (-92, 92) for z in (-130, 100)]
    carrito += [rueda(x, 44, z, 44, 22) for x in (-108, 108) for z in (-108, 108)]
    barril = [T(0, (-70, 62, 0), (70, 62, 0), 62, 62, 7, (206, 92, 54), 9, tapa0=True, tapa1=True),
              T(0, (-30, 62, 0), (-10, 62, 0), 66, 66, 7, am, 0, sesgo=-14),
              T(0, (20, 62, 0), (40, 62, 0), 66, 66, 7, am, 0, sesgo=-14)]
    iman = [B((0, 0, -26), (40, 18, 14), rojo, 8), B((-28, 0, 10), (13, 18, 30), rojo, 7), B((28, 0, 10), (13, 18, 30), rojo, 7),
            B((-28, 0, 48), (13, 18, 10), acero, 6), B((28, 0, 48), (13, 18, 10), acero, 6)]
    patin = [B((x, 14, 8), (30, 14, 56), am, 7, sesgo=-30) for x in (-52, 52)]
    patin += [T(0, (x, 30, -40), (x, 30, -96), 20, 28, 5, gris, 6, tapa0=True) for x in (-52, 52)]
    mastil = [T(0, (0, 0, 0), (0, 420, 0), 14, 12, 4, gris, 7), g.esferoide(0, (0, 430, 0), (22, 22, 22), 5, 3, am, 6)]
    # la tela de la manga de viento, hacia +z
    tela = [T(0, (0, 0, 10), (0, -6, 100), 54, 42, 6, rojo, 7), T(0, (0, -6, 100), (0, -14, 190), 42, 30, 6, blanco, 7),
            T(0, (0, -14, 190), (0, -24, 275), 30, 18, 6, rojo, 7)]
    racimo = []
    for x, y, z, c in ((-96, 300, 0, rojo), (90, 330, 40, azul), (6, 420, -30, am)):
        racimo.append(g.esferoide(0, (x, y, z), (82, 100, 82), 8, 4, c, 8))
        racimo.append(T(0, (x * 0.8, y - 100, z * 0.8), (0, 0, 0), 4, 4, 3, blanco, 0))
    roca = [g.esferoide(0, (0, 80, 0), (130, 120, 116), 7, 4, (168, 134, 128), 10, ry_abajo=84),
            g.esferoide(0, (84, 40, 60), (68, 62, 62), 6, 3, (146, 112, 116), 8, ry_abajo=44)]
    juncos = []
    for x, z, h in ((-60, 10, 190), (0, -40, 250), (50, 30, 210), (80, -20, 160), (-30, 60, 150)):
        juncos.append(T(0, (x, 0, z), (x + 10, h, z), 9, 4, 3, (110, 150, 62), 4))
        juncos.append(T(0, (x + 9, h - 56, z), (x + 10, h - 6, z), 15, 13, 4, (128, 76, 46), 4))
    caseta = [B((0, 180, 0), (246, 180, 180), (230, 196, 150), 12), B((0, 120, 184), (60, 118, 4), mad2, 0, sesgo=-30),
              B((-150, 220, 184), (54, 44, 4), (255, 214, 120), 0, sesgo=-30), B((150, 220, 184), (54, 44, 4), (255, 214, 120), 0, sesgo=-30),
              B((0, 392, -90), (270, 30, 110), rojo, 10), B((0, 392, 90), (270, 30, 110), (196, 60, 62), 10),
              B((0, 446, 0), (270, 28, 80), rojo, 9)]
    molino = [T(0, (x, 0, z), (x * 0.2, 700, z * 0.2), 16, 10, 4, mad, 7) for x in (-90, 90) for z in (-90, 90)]
    molino += [B((0, 720, 0), (40, 34, 50), rojo, 8)]
    pez = [g.esferoide(0, (0, 0, 0), (50, 62, 130), 8, 4, (110, 190, 210), 9),
           P(0, [(0, 0, -110), (0, 74, -196), (0, -74, -196)], (246, 150, 60)),
           g.esferoide(0, (40, 18, 74), (16, 18, 18), 5, 3, blanco, 0, sesgo=-30)]
    carpa = [B((0, 60, 0), (230, 60, 190), (100, 150, 110), 9), B((0, 138, 0), (170, 24, 130), (86, 130, 96), 8),
             B((0, 70, 194), (50, 66, 3), ne, 0, sesgo=-30)]
    credg = racimo[:4] + [B((0, -40, 0), (54, 70, 7), (240, 244, 250), 9), B((0, -4, 9), (40, 16, 1), azul, 0, sesgo=-20)]
    farol = [T(0, (0, 0, 0), (0, 520, 0), 16, 11, 4, gris, 6), B((0, 522, 44), (14, 10, 56), gris, 5),
             B((0, 500, 84), (26, 14, 30), (255, 224, 130), 6)]
    valla = [B((x, 70, 0), (12, 70, 12), mad2, 5) for x in (-200, 0, 200)]
    valla += [B((0, y, 0), (236, 14, 7), blanco, 6, sesgo=-12) for y in (64, 118)]
    charco = [B((0, 3, 0), (168, 2, 118), (108, 158, 214), 0, sesgo=-20), B((36, 6, -18), (62, 1, 40), (188, 218, 244), 0, sesgo=-30)]
    letrero = [B((0, 70, 0), (12, 70, 12), mad2, 5), B((0, 186, 0), (104, 66, 9), am, 8),
               B((0, 186, 11), (58, 14, 2), ne, 0, sesgo=-30), P(0, [(58, 224, 12), (98, 186, 12), (58, 148, 12)], ne, sesgo=-30)]
    return [('poste_luz', farol), ('valla', valla), ('charco', charco), ('letrero', letrero), ('balsa', balsa), ('mojon', mojon), ('electro', electro), ('jaula', jaula), ('torre', torre), ('brazo', brazo),
            ('bateria', bateria), ('rondin', rondin), ('carrito', carrito), ('barril', barril), ('iman_mano', iman),
            ('patin', patin), ('mastil', mastil), ('tela', tela), ('globos', racimo), ('roca', roca),
            ('juncos', juncos), ('caseta', caseta), ('molino', molino), ('pez', pez), ('carpa', carpa), ('globocred', credg)]
