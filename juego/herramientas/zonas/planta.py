"""Zona Alarmas · Planta (niveles 7 a 9). Su código en C: src/zona_planta.c."""
import math

TIPOS = ['vapor', 'caldera', 'pulsador', 'tablero', 'luzona', 'foco', 'tanque', 'tubos', 'baliza_giro', 'maquina', 'banco', 'tuberia']
PARAMETROS = {
    'vapor': {'ciclo': 1, 'dura': 2, 'fase': 3, 'tope': 4},     # cuadros a 30 por segundo; tope en pasos de altura
    'pulsador': {'dura': 1},
    'tablero': {'circuito': 1, 'apagado': 2},
    'luzona': {'circuito': 1, 'largo': 2, 'ancho': 3},          # rectángulo en celdas desde su esquina suroeste
    'foco': {'circuito': 1},
}
APARATOS = ['despertador', 'resorte', 'sombrilla']
SOLIDOS = {'caldera': (250, 250, 440), 'tanque': (124, 124, 360), 'pulsador': (40, 40, 100), 'tablero': (84, 44, 220),
           'maquina': (124, 124, 390), 'banco': (208, 88, 134), 'tuberia': (400, 52, 110)}
MATERIALES = {
    't': ('CONCRETO', (72, 162, 156), (48, 108, 116)),      # piso turquesa
    'o': ('CONCRETO', (84, 76, 92), (62, 56, 70)),          # alfombra de goma (en «Ni un ruido» es lo único callado)
    'q': ('LAMINA', (222, 152, 88), (150, 92, 60)),         # chapa naranja
    'n': ('CONCRETO', (232, 156, 70), (180, 100, 52)),      # plataforma naranja
    'w': ('MURO', (250, 188, 92), (58, 134, 140)),          # pared turquesa con remate naranja
    'y': ('CONCRETO', (240, 196, 60), (168, 128, 44)),      # aviso amarillo
}
BALDOSAS_ANCHAS = {'q': True}
PALETAS = {
    'alarmas': ((30, 80, 92), (104, 166, 162), (58, 66, 74), (48, 108, 114), (190, 108, 62), (240, 168, 72), 1),
    'apagon': ((5, 7, 14), (10, 13, 26), (5, 5, 10), (9, 12, 22), (14, 16, 26), (20, 20, 32), 1),
}


def modelos(g):
    b, t, e, P = g.bloque, g.tubo, g.esferoide, g.placa
    ne, gr, cl = (38, 34, 48), (148, 156, 172), (240, 240, 232)
    rojo, nar, tur, am = (226, 70, 58), (240, 144, 54), (60, 160, 160), (250, 204, 56)

    despertador = [e(0, (0, 62, 0), (54, 54, 34), 10, 3, rojo, 8, fase=0.0),
                   g.disco(0, (0, 62, 36), 38, 38, 8, cl, sesgo=-40),
                   P(0, [(-4, 62, 38), (4, 62, 38), (3, 94, 38), (-3, 94, 38)], ne, sesgo=-50),
                   P(0, [(0, 66, 38), (0, 58, 38), (24, 58, 38), (24, 64, 38)], ne, sesgo=-50)]
    for s in (-1, 1):
        despertador.append(e(0, (s * 40, 116, 0), (24, 19, 22), 6, 3, am, 6, fase=0.0, sesgo=-16))
        despertador.append(t(0, (s * 30, 4, 0), (s * 22, 28, 0), 9, 9, 3, ne, 4))
    despertador.append(e(0, (0, 134, 0), (12, 12, 12), 4, 2, gr, 4, sesgo=-24))

    resorte = [t(0, (0, 0, 0), (0, 14, 0), 92, 92, 8, ne, 7, tapa1=True, sesgo=20)]
    for k in range(3):
        resorte.append(t(0, (0, 16 + k * 17, 0), (0, 25 + k * 17, 0), 66, 66, 8, gr, 5, tapa1=True, sesgo=10 - k * 8))
    resorte.append(t(0, (0, 66, 0), (0, 86, 0), 88, 88, 8, rojo, 7, tapa1=True, sesgo=-24))
    resorte.append(t(0, (0, 87, 0), (0, 89, 0), 40, 40, 8, am, 0, tapa1=True, sesgo=-40))

    sombrilla = [t(0, (0, -120, 0), (0, 110, 0), 8, 8, 4, (120, 92, 70), 5, sesgo=12),
                 e(0, (0, 110, 0), (12, 16, 12), 5, 2, am, 4)]
    pts = [(176 * math.cos(i / 10 * 2 * math.pi), 34, 176 * math.sin(i / 10 * 2 * math.pi)) for i in range(10)]
    for i in range(10):
        sombrilla.append(g.Pieza(0, [(0, 104, 0), pts[i], pts[(i + 1) % 10]], [(0, 1, 2)], nar if i % 2 else tur, 0,
                                 centro=(0, -60, 0), sesgo=-20))

    rejilla = [t(0, (0, 0, 0), (0, 16, 0), 118, 110, 8, gr, 7, tapa1=True, sesgo=40),
               t(0, (0, 17, 0), (0, 19, 0), 82, 82, 8, ne, 0, tapa1=True, sesgo=10)]
    rejilla += [b((0, 22, z), (78, 3, 8), gr, 0, sesgo=-12) for z in (-42, 0, 42)]

    caldera = [b((0, 30, 0), (246, 30, 246), (96, 92, 104), 9),
               t(0, (0, 60, 0), (0, 370, 0), 210, 210, 8, nar, 14, tapa1=True),
               t(0, (0, 120, 0), (0, 148, 0), 218, 218, 8, tur, 0, sesgo=-20),
               t(0, (0, 310, 0), (0, 338, 0), 218, 218, 8, tur, 0, sesgo=-20),
               e(0, (0, 380, 0), (180, 58, 180), 8, 3, nar, 10, sesgo=-20, fase=0.0),
               t(0, (90, 390, 0), (90, 520, 0), 36, 36, 6, gr, 8, tapa1=True, sesgo=-30),
               t(0, (90, 505, 0), (90, 540, 0), 52, 52, 6, rojo, 7, tapa1=True, sesgo=-34),
               g.disco(0, (0, 240, 214), 62, 62, 10, cl, sesgo=-80),
               P(0, [(-5, 236, 217), (5, 236, 217), (34, 274, 217), (26, 280, 217)], rojo, sesgo=-90)]

    pulsador = [t(0, (0, 0, 0), (0, 14, 0), 52, 46, 6, ne, 6, tapa1=True),
                t(0, (0, 12, 0), (0, 92, 0), 16, 16, 4, gr, 6),
                b((0, 108, 0), (40, 24, 40), am, 7),
                e(0, (0, 140, 0), (30, 22, 30), 8, 3, rojo, 6, mascara=g.NEUTRA, sesgo=-20, fase=0.0),
                e(0, (0, 133, 0), (30, 12, 30), 8, 3, (90, 214, 104), 6, mascara=g.CONTENTA, sesgo=-20, fase=0.0)]

    tablero = [b((0, 130, 0), (80, 90, 38), gr, 9), b((0, 24, 0), (16, 24, 16), ne, 5),
               b((0, 196, 40), (58, 16, 3), am, 0, sesgo=-30),
               P(0, [(-6, 212, 45), (10, 196, 45), (0, 196, 45), (8, 178, 45), (-12, 198, 45), (-2, 198, 45)], ne, sesgo=-50)]
    for masc, y, col, luz in ((g.NEUTRA, 92, rojo, (130, 40, 40)), (g.CONTENTA, 150, (90, 214, 104), (170, 255, 170))):
        tablero.append(b((0, y, 54), (14, 34, 12), col, 6, mascara=masc, sesgo=-40))
        tablero.append(g.disco(0, (48, 124, 41), 15, 15, 6, luz, mascara=masc, sesgo=-50))

    foco = [t(0, (0, 0, 0), (0, 18, 0), 62, 54, 7, ne, 7, tapa1=True, sesgo=20),
            t(0, (0, 16, 0), (0, 350, 0), 14, 12, 4, gr, 7, sesgo=4),
            t(0, (0, 330, 0), (0, 392, 0), 74, 34, 8, tur, 8, tapa1=True, sesgo=-20),
            e(0, (0, 318, 0), (38, 34, 38), 8, 3, (82, 84, 100), 6, mascara=g.NEUTRA, sesgo=-10, fase=0.0),
            e(0, (0, 314, 0), (48, 42, 48), 8, 3, (255, 244, 150), 6, mascara=g.CONTENTA, sesgo=-10, fase=0.0)]

    tanque = [t(0, (0, 0, 0), (0, 320, 0), 120, 120, 6, tur, 10, tapa1=True),
              t(0, (0, 70, 0), (0, 92, 0), 126, 126, 6, am, 0, sesgo=-16),
              t(0, (0, 240, 0), (0, 262, 0), 126, 126, 6, am, 0, sesgo=-16),
              t(0, (0, 320, 0), (0, 362, 0), 40, 40, 6, gr, 7, tapa1=True, sesgo=-24)]

    tubos = [t(0, (-70, 0, 0), (-70, 300, 0), 34, 34, 6, nar, 8), t(0, (-70, 290, 0), (110, 290, 0), 34, 34, 6, nar, 8),
             t(0, (110, 0, 0), (110, 300, 0), 34, 34, 6, nar, 8), t(0, (-70, 130, 0), (-70, 160, 0), 46, 46, 6, gr, 6, sesgo=-12),
             t(0, (110, 180, 0), (110, 210, 0), 46, 46, 6, gr, 6, sesgo=-12),
             g.disco(0, (20, 292, 40), 30, 30, 8, rojo, sesgo=-60)]

    baliza_giro = [t(0, (0, 0, 0), (0, 230, 0), 14, 12, 4, gr, 7), b((0, 8, 0), (46, 8, 46), ne, 6),
                   t(0, (0, 228, 0), (0, 252, 0), 44, 44, 8, ne, 6, tapa1=True, sesgo=-10),
                   e(0, (0, 272, 0), (36, 34, 36), 8, 3, nar, 7, sesgo=-20, fase=0.0),
                   b((0, 270, 40), (10, 20, 3), (255, 248, 190), 0, sesgo=-50)]

    # muebles de la planta: pocas piezas, tapan de verdad
    maquina = [b((0, 176, 0), (120, 176, 120), (84, 132, 144), 9),
               b((0, 372, 0), (84, 20, 84), nar, 8, sesgo=-10),
               P(0, [(-76, 270, 124), (76, 270, 124), (76, 160, 124), (-76, 160, 124)], ne, sesgo=-40),
               P(0, [(-50, 240, 128), (-6, 240, 128), (-6, 190, 128), (-50, 190, 128)], am, sesgo=-60)]
    banco = [b((0, 118, 0), (210, 16, 90), (168, 124, 80), 8),
             b((-170, 51, 0), (18, 51, 70), ne, 5), b((170, 51, 0), (18, 51, 70), ne, 5),
             b((-90, 156, 0), (44, 22, 34), rojo, 6, sesgo=-20)]
    tuberia = [t(0, (-390, 70, 0), (390, 70, 0), 46, 46, 6, nar, 9, tapa1=True),
               t(0, (-60, 70, 0), (60, 70, 0), 56, 56, 6, gr, 6, sesgo=-14)]

    diez = [t(0, (0, -110, 0), (0, 0, 0), 9, 9, 4, (150, 100, 60), 5), b((0, 66, 0), (96, 70, 6), cl, 10),
            P(0, [(34, 106, 9), (54, 106, 9), (54, 26, 9), (34, 26, 9)], rojo, sesgo=-50)]
    for x0, y0, x1, y1 in ((-60, 26, 4, 44), (-60, 88, 4, 106), (-14, 44, 4, 88), (-60, 44, -42, 88)):
        diez.append(P(0, [(x0, y1, 9), (x1, y1, 9), (x1, y0, 9), (x0, y0, 9)], rojo, sesgo=-50))

    return [('despertador', despertador), ('resorte', resorte), ('sombrilla', sombrilla), ('rejilla_vapor', rejilla),
            ('caldera', caldera), ('pulsador', pulsador), ('tablero', tablero), ('foco', foco), ('tanque', tanque),
            ('tubos', tubos), ('baliza_giro', baliza_giro), ('cartel_diez', diez),
            ('maquina', maquina), ('banco', banco), ('tuberia', tuberia)]


def figuras(g):
    """Don Tejón con el antifaz puesto (para «Ni un ruido»)."""
    piezas, juntas = g.tejon()
    viola, borde, cinta = (112, 76, 168), (240, 196, 70), (64, 44, 104)
    for s in (-1, 1):
        x = s * 40
        piezas.append(g.placa(g.CABEZA, [(x - 37, 108, 134), (x - 20, 124, 134), (x + 24, 122, 134), (x + 38, 104, 130),
                                         (x + 22, 72, 134), (x - 16, 70, 134)], viola, sesgo=-130))
        piezas.append(g.placa(g.CABEZA, [(x - 20, 100, 138), (x, 90, 138), (x + 20, 100, 138), (x, 96, 138)], borde, sesgo=-150))
        piezas.append(g.placa(g.CABEZA, [(s * 74, 108, 122), (s * 106, 112, 34), (s * 106, 94, 34), (s * 74, 90, 122)],
                              cinta, sesgo=-100))
    piezas.append(g.placa(g.CABEZA, [(-12, 110, 136), (12, 110, 136), (10, 92, 136), (-10, 92, 136)], viola, sesgo=-140))
    return [('tejon_antifaz', (piezas, juntas), g.poses_tejon(g.humanoide()))]


# ---- para revisar_nivel.py: a qué celdas llevan el vapor con la sombrilla y el resorte (cota de alcance)
def alcance(mapa, c, h, sig):
    n = mapa.n
    aparatos = {o['p'].get('aparato') for o in n.obj if o['tipo'] == 'casillero'}
    vuelo = []                  # alturas desde las que se puede planear en esta celda
    if 'sombrilla' in aparatos:
        for o in n.obj:
            if o['tipo'] == 'vapor' and abs(o['x'] - c[0]) <= 1 and abs(o['z'] - c[1]) <= 1 and abs(n.alt[c[1]][c[0]] - h) <= 1:
                vuelo.append(int(o['p']['tope']))
        vuelo.append(h)
    if 'resorte' in aparatos:
        for dx in range(-3, 4):
            for dz in range(-3, 4):
                d = (c[0] + dx, c[1] + dz)
                if d in mapa.piso and mapa.piso[d] - h <= 13:
                    sig.append(d)
        # el salto grande: se pone abajo y se cae desde una celda cercana al menos 8 pasos más alta
        alta = any(mapa.piso.get((c[0] + i, c[1] + j), 0) - h >= 8 for i in range(-3, 4) for j in range(-3, 4))
        if alta:
            for dx in range(-5, 6):
                for dz in range(-5, 6):
                    d = (c[0] + dx, c[1] + dz)
                    if d in mapa.piso and mapa.piso[d] - h <= 19:
                        sig.append(d)
    for alto in vuelo:
        for d, hd in mapa.piso.items():
            baja = alto - hd
            # cae a 1,2 m/s y avanza a 2,8 m/s: cada paso de altura (0,25 m) da 0,58 celdas
            if baja >= 0 and math.hypot(d[0] - c[0], d[1] - c[1]) <= 1.5 + baja * 0.55:
                sig.append(d)
