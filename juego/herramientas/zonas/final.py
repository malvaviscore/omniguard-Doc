"""Zona final (nivel 13 «Don Tejón»; el 14 lo completa otro). Su código en C: src/zona_final.c y src/final_*.c."""
import math

TIPOS = ['trampilla', 'relojg', 'gatera', 'cama', 'muneco', 'pilar', 'turbina', 'cojines', 'farol',
         'hueco', 'sandwich', 'madriguera', 'mirador']
SOLIDOS = {'muneco': (232, 232, 560), 'pilar': (104, 104, 640), 'turbina': (80, 80, 380)}
MATERIALES = {
    'Z': ('CONCRETO', (150, 112, 160), (120, 84, 118)),     # piso de la guarida
    'X': ('CONCRETO', (206, 108, 96), (150, 76, 80)),       # alfombra del dormitorio
    'H': ('CONCRETO', (226, 172, 96), (148, 100, 74)),      # tarimas
    'W': ('MURO', (206, 164, 120), (112, 74, 104)),         # paredes de la guarida
}
PALETAS = {   # cueva acolchada a la luz de los faroles
    'guarida': ((40, 28, 66), (96, 70, 112), (48, 36, 58), (70, 50, 90), (110, 76, 120), (170, 110, 100), 1),
}


def modelos(g):
    b, t, e, P = g.bloque, g.tubo, g.esferoide, g.placa
    ne = (34, 28, 44)
    madera, clara = (168, 108, 66), (214, 156, 96)
    blanco = (242, 240, 232)
    rojo, azul, am = (214, 72, 76), (80, 116, 206), (250, 200, 60)
    gris, acero = (136, 138, 160), (184, 194, 214)

    # muñeco gigante: un tejón de felpa sentado, con gorro de dormir y un almohadón en la falda
    felpa, raya = (132, 126, 156), (58, 48, 72)
    muneco = [e(0, (0, 190, 0), (210, 200, 190), 7, 3, felpa, 12),
              e(0, (0, 455, 20), (150, 122, 134), 7, 3, felpa, 12, sesgo=-10),
              e(0, (0, 410, 130), (84, 56, 66), 5, 2, blanco, 9, sesgo=-24),
              e(0, (0, 432, 196), (32, 24, 22), 4, 2, ne, 6, sesgo=-36),
              b((0, 150, 196), (130, 66, 36), (250, 180, 196), 10, sesgo=-20)]
    for s in (-1, 1):
        muneco.append(P(0, [(s * 40, 548, 138), (s * 96, 520, 120), (s * 78, 440, 150), (s * 44, 456, 160)], raya, sesgo=-30))
        muneco.append(P(0, [(s * 42, 486, 164), (s * 88, 486, 148), (s * 84, 470, 152), (s * 46, 470, 166)], ne, sesgo=-44))
        muneco.append(e(0, (s * 118, 546, 0), (46, 46, 30), 4, 2, raya, 8))
        muneco.append(e(0, (s * 170, 70, 90), (90, 70, 110), 5, 2, raya, 10, sesgo=-10))
    muneco.append(t(0, (20, 548, -10), (130, 660, -30), 100, 14, 6, azul, 9, tapa1=True, sesgo=-14))
    muneco.append(e(0, (140, 668, -30), (32, 32, 32), 4, 2, blanco, 7, sesgo=-30))

    # pilar acolchado: base de piedra, fuste a rayas y capitel
    pilar = [t(0, (0, 0, 0), (0, 70, 0), 128, 112, 6, gris, 10, tapa1=True),
             t(0, (0, 70, 0), (0, 560, 0), 94, 90, 6, (232, 196, 120), 10),
             t(0, (0, 220, 0), (0, 320, 0), 100, 99, 6, rojo, 0, sesgo=-16),
             t(0, (0, 560, 0), (0, 640, 0), 112, 128, 6, gris, 10, tapa1=True)]

    cama = [b((0, 30, 0), (210, 30, 120), madera, 9, sesgo=30), b((0, 70, 0), (196, 16, 110), azul, 8, sesgo=24),
            b((-214, 90, 0), (14, 90, 124), clara, 8, sesgo=10), b((150, 96, 0), (40, 14, 80), blanco, 7, sesgo=16)]

    # despertador de la guarida: campana de bronce con dos platillos, sobre dos patas
    bronce = (236, 164, 52)
    relojg = [e(0, (0, 84, 0), (70, 70, 44), 9, 3, bronce, 9, fase=0.0),
              g.disco(0, (0, 84, 47), 50, 50, 8, blanco, sesgo=-40),
              P(0, [(-5, 84, 50), (5, 84, 50), (3, 126, 50), (-3, 126, 50)], ne, sesgo=-50),
              P(0, [(0, 90, 50), (0, 79, 50), (32, 79, 50), (32, 87, 50)], ne, sesgo=-50),
              t(0, (0, 150, 0), (0, 178, 0), 8, 8, 4, acero, 4)]
    for s in (-1, 1):
        relojg.append(e(0, (s * 56, 152, 0), (32, 26, 30), 5, 2, rojo, 7, fase=0.0, sesgo=-16))
        relojg.append(t(0, (s * 40, 34, 0), (s * 62, 0, 0), 12, 12, 4, ne, 5))

    mesita = [t(0, (0, 0, 0), (0, 90, 0), 20, 16, 5, madera, 7), t(0, (0, 90, 0), (0, 116, 0), 96, 96, 6, clara, 8, tapa1=True)]

    gatera = [b((s * 134, 150, 0), (14, 150, 40), clara, 7) for s in (-1, 1)]
    gatera += [b((0, 318, 0), (162, 26, 44), rojo, 8, sesgo=-10), b((0, 318, 46), (60, 12, 2), am, 0, sesgo=-30),
               b((0, 318, -46), (60, 12, 2), am, 0, sesgo=-30)]

    # turbina: un ventilador grande de pie; el rotor va aparte para poder girarlo
    base = [t(0, (0, 0, -30), (0, 40, -30), 96, 80, 6, gris, 9, tapa1=True),
            t(0, (0, 40, -30), (0, 250, -30), 30, 24, 5, acero, 8),
            t(0, (0, 250, -70), (0, 250, 6), 60, 54, 6, (90, 104, 140), 9, tapa0=True, sesgo=10)]
    for k in range(4):
        a = math.pi / 4 + k * math.pi / 2
        c, s = math.cos(a), math.sin(a)
        base.append(t(0, (c * 56, 250 + s * 56, 0), (c * 150, 250 + s * 150, 20), 7, 7, 3, acero, 4))
    aspas = [t(0, (0, 0, 14), (0, 0, 40), 26, 20, 6, ne, 6, tapa1=True, sesgo=-20)]
    for k, col in enumerate((rojo, am, azul, (96, 190, 100))):
        a = k * math.pi / 2
        c, s = math.cos(a), math.sin(a)
        pts = [(c * r - s * l, s * r + c * l, 24) for r, l in ((20, -18), (136, -46), (146, 36), (22, 16))]
        aspas.append(P(0, pts, col, sesgo=-10))

    cojines = [b((0, 34, 0), (100, 34, 90), rojo, 10), b((20, 96, -10), (78, 28, 70), azul, 9, sesgo=-8),
               e(0, (-30, 140, 10), (56, 30, 50), 5, 2, am, 8, sesgo=-12)]
    farol = [t(0, (0, 0, 0), (0, 300, 0), 14, 12, 4, (90, 70, 90), 7),
             e(0, (0, 350, 0), (52, 60, 52), 6, 3, (255, 206, 90), 8, sesgo=-10),
             t(0, (0, 406, 0), (0, 440, 0), 40, 8, 5, rojo, 7, tapa1=True, sesgo=-20)]
    # turno al revés: agujero en la reja, sándwich, madriguera y el poste con la cámara de Vigi
    hueco = [P(0, [(-84, 4, s * 140), (84, 4, s * 140), (58, 140, s * 140), (-58, 140, s * 140)], ne, sesgo=-60) for s in (-1, 1)]
    hueco += [t(0, (s * 92, 0, k * 142), (0, 172, k * 142), 12, 10, 3, acero, 6, sesgo=-70) for s in (-1, 1) for k in (-1, 1)]
    pan, miga = (232, 184, 110), (250, 226, 170)
    sandwich = [b((0, 16, 0), (130, 30, 110), pan, 7), b((0, 42, 0), (140, 18, 120), (110, 190, 80), 6),
                b((0, 58, 0), (136, 14, 116), rojo, 6), b((0, 82, 0), (130, 30, 110), miga, 7)]
    madriguera = [e(0, (0, 0, 0), (170, 26, 150), 8, 2, (150, 100, 70), 8), e(0, (0, 20, 0), (128, 18, 108), 8, 2, (96, 62, 50), 0, sesgo=-10),
                  t(0, (-150, 0, 120), (-150, 230, 120), 9, 9, 4, madera, 6),
                  P(0, [(-150, 230, 120), (-40, 196, 120), (-150, 162, 120)], rojo, sesgo=-4)]
    mirador = [t(0, (0, 0, 0), (0, 420, 0), 22, 16, 5, gris, 8), e(0, (0, 450, 0), (54, 42, 54), 6, 3, blanco, 9),
               e(0, (0, 450, 50), (22, 22, 16), 4, 2, azul, 5, sesgo=-30), e(0, (0, 504, 0), (12, 12, 12), 4, 2, (60, 235, 100), 4)]
    return [('hueco', hueco), ('sandwich', sandwich), ('madriguera', madriguera), ('mirador', mirador),
            ('muneco', muneco), ('pilar', pilar), ('cama', cama), ('relojg', relojg), ('mesita', mesita),
            ('gatera', gatera), ('turbina', base), ('aspas', aspas), ('cojines', cojines), ('farol', farol)]


def figuras(g):
    """El mapache que se maneja en «Turno al revés»: la malla del mapache con pañuelo rojo y todas sus poses."""
    piezas, juntas = g.mapache()
    rojo, claro = (224, 62, 70), (255, 214, 214)
    piezas.append(g.placa(g.TORSO, [(-34, 66, 36), (34, 66, 36), (0, 26, 56)], rojo, sesgo=-50))
    piezas.append(g.placa(g.TORSO, [(-6, 56, 50), (6, 56, 50), (0, 47, 53)], claro, sesgo=-58))
    pose = g.pose
    A = g.poses_mapache(g.humanoide())
    P = dict(A)

    def b(x, z=10, c=20):
        return dict(bi=(x, 0, z), bd=(x, 0, z), ai=c, ad=c)
    P['SIGILO_QUIETO'] = (True, [pose(20, dy=-14, torso=34, cabeza=(-20, -14), mi=58, pi=-70, md=58, pd=-70, **b(56, 8, 50)),
                                 pose(20, dy=-15, torso=36, cabeza=(-20, 14), mi=58, pi=-70, md=58, pd=-70, **b(60, 8, 54))])
    P['SIGILO'] = (True, [pose(5, dy=-14, torso=36, cabeza=-22, mi=70, pi=-60, md=24, pd=-60, **b(50, 14, 60), cola=(0, -10)),
                          pose(5, dy=-10, torso=34, cabeza=-20, mi=24, pi=-60, md=70, pd=-60, **b(62, 14, 40), cola=(0, 10))])
    P['CORRER'] = (True, [pose(2, dy=4, sy=272, torso=30, cabeza=-18, mi=60, pi=-20, md=-44, pd=-60, **b(-44, 20, 40), cola=(20, -10)),
                          pose(2, dy=-4, sy=244, torso=34, cabeza=-22, mi=8, pi=-70, md=10, pd=-70, **b(10, 24, 50), cola=(34, 0)),
                          pose(2, dy=4, sy=272, torso=30, cabeza=-18, mi=-44, pi=-60, md=60, pd=-20, **b(-44, 20, 40), cola=(20, 10)),
                          pose(2, dy=-4, sy=244, torso=34, cabeza=-22, mi=10, pi=-70, md=8, pd=-70, **b(10, 24, 50), cola=(34, 0))])
    P['SALTAR'] = (False, [pose(3, dy=-10, sy=230, torso=24, mi=50, pi=-80, md=50, pd=-80, **b(-30)),
                           pose(6, sy=284, torso=8, mi=40, pi=-30, md=10, pd=-10, **b(140, 26, 20), cola=(-20, 0))])
    P['CAER'] = (True, [pose(4, torso=-4, mi=46, pi=-40, md=20, pd=-30, **b(110, 40, 30), cola=(30, -10)),
                        pose(4, torso=-4, mi=20, pi=-30, md=46, pd=-40, **b(120, 34, 24), cola=(30, 10))])
    P['ATERRIZAR'] = (False, [pose(3, dy=-22, sy=226, torso=34, mi=70, pi=-90, md=70, pd=-90, **b(30, 20, 40)),
                              pose(5, torso=10, **b(20))])
    P['TREPAR'] = (True, [pose(3, torso=20, cabeza=-16, mi=80, pi=-70, md=10, pd=-30, bi=(150, 0, 14), bd=(80, 0, 14), ai=20, ad=60, cola=(0, -18)),
                          pose(3, torso=20, cabeza=-16, mi=10, pi=-30, md=80, pd=-70, bi=(80, 0, 14), bd=(150, 0, 14), ai=60, ad=20, cola=(0, 18))])
    P['COLGADO'] = (True, [pose(20, torso=4, mi=10, pi=-20, md=4, pd=-10, **b(165, 8, 6))])
    P['CELEBRAR'] = (True, [pose(5, dy=20, sy=270, cabeza=-10, mi=30, pi=-50, md=30, pd=-50, **b(150, 30, 20), cola=(0, -30, 0)),
                            pose(5, dy=-12, sy=240, cabeza=6, mi=40, pi=-60, md=40, pd=-60, **b(130, 30, 40), cola=(0, 30, 0))])
    P['SENTADO'] = P['ESCONDIDO']
    return [('ladron', (piezas, juntas), P)]


def alcance(mapa, c, h, sig):
    """Para revisar_nivel.py: en «Turno al revés» el mapache pasa por encima de una reja de una casilla."""
    if not any(o['tipo'] == 'madriguera' for o in mapa.n.obj):
        return
    for dx, dz in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        k, e = (c[0] + dx, c[1] + dz), (c[0] + 2 * dx, c[1] + 2 * dz)
        if mapa.n.dentro(*k) and mapa.n.mat(*k) == 'REJA' and e in mapa.piso and mapa.piso[e] - h <= 1:
            sig.append(e)
