"""Zona Acceso · Oficinas (niveles 4 a 6). Su código en C: src/zona_oficinas.c y src/oficinas_escena.c."""

TIPOS = ['llave', 'cerradura', 'balanza', 'freno', 'manivela', 'bailarin', 'escritorio', 'maceta', 'sofa', 'mesa_fiesta',
         'torta', 'expendedora', 'torniquete', 'parlante', 'cuadro']
APARATOS = ['disfraz']
PARAMETROS = {
    'balanza': {'bx': 1, 'bz': 2, 'arriba': 3, 'peso': 4},
    'bailarin': {'hasta_x': 1, 'hasta_z': 2, 'fase': 3},
}
# pisos pintados: alfombras, parquet, pista de baile, archivadores, vidrieras y los muros de oficina
MATERIALES = {
    'A': ('CONCRETO', (128, 182, 214), (222, 208, 182)),
    'C': ('CONCRETO', (232, 156, 128), (222, 208, 182)),
    'D': ('CONCRETO', (226, 220, 204), (222, 208, 182)),
    'J': ('CONCRETO', (176, 130, 214), (222, 208, 182)),
    'Q': ('MADERA', (220, 164, 98), (166, 108, 64)),
    'F': ('ESTANTE', (150, 172, 196), (96, 120, 156)),
    'V': ('REJA', (184, 174, 160), (168, 132, 116)),
    'Y': ('MURO', (250, 242, 220), (86, 168, 164)),
}
PALETAS = {   # tarde en la ciudad: cielo más hondo, para que el marcador se lea
    'acceso': ((60, 84, 150), (170, 182, 214), (118, 112, 126), (128, 140, 176), (96, 112, 160), (170, 120, 130), 1),
}
VIDRIOS = 'V'       # letras de reja que se dibujan como vidriera (ver gen_niveles.rejas)
SOLIDOS = {
    'escritorio': (116, 72, 196), 'maceta': (56, 56, 190), 'sofa': (200, 84, 120), 'mesa_fiesta': (240, 100, 170),
    'expendedora': (108, 70, 390), 'torniquete': (44, 96, 200), 'parlante': (60, 56, 270),
}


def enlaces(nivel):
    """Para revisar_nivel.py: grupos de celdas (plataformas de balanza) a las que se sube desde cualquier piso."""
    r = []
    for o in nivel.obj:
        if o['tipo'] != 'balanza':
            continue
        x, z, bx, bz = int(o['x']), int(o['z']), int(float(o['p']['bx'])), int(float(o['p']['bz']))
        for cx, cz in ((x, z), (bx, bz)):
            r.append([(cx + i, cz + j) for i in range(2) for j in range(2)])
    return r


def modelos(g):
    ne = (34, 30, 42)
    madera, clara = (184, 122, 74), (232, 180, 118)
    acero, blanco = (150, 160, 184), (240, 240, 244)

    escritorio = [g.bloque((0, 178, 0), (118, 16, 76), clara, 8),
                  g.bloque((-98, 80, 0), (14, 80, 66), madera, 7), g.bloque((98, 80, 0), (14, 80, 66), madera, 7),
                  g.bloque((0, 262, -26), (62, 48, 10), ne, 7), g.bloque((0, 263, -13), (52, 38, 2), (96, 190, 240), 0, sesgo=-30),
                  g.bloque((0, 204, -26), (12, 12, 10), acero, 0), g.bloque((8, 200, 34), (48, 6, 18), blanco, 5, sesgo=-20),
                  g.tubo(0, (78, 194, 26), (78, 232, 26), 16, 18, 5, (224, 90, 80), 5, tapa1=True, sesgo=-20)]

    verde, verde2 = (72, 164, 84), (116, 196, 90)
    maceta = [g.tubo(0, (0, 0, 0), (0, 92, 0), 40, 56, 6, (206, 110, 74), 8, tapa1=True),
              g.esferoide(0, (0, 176, 0), (68, 92, 68), 6, 4, verde, 8),
              g.esferoide(0, (32, 242, 6), (42, 52, 42), 5, 3, verde2, 7, sesgo=-10)]

    rojo, rojo2 = (206, 80, 96), (232, 112, 120)
    sofa = [g.bloque((0, 52, 6), (196, 46, 74), rojo, 10), g.bloque((0, 140, -62), (196, 56, 22), rojo, 10, sesgo=12),
            g.bloque((-176, 110, 10), (24, 22, 72), rojo2, 8, sesgo=-8), g.bloque((176, 110, 10), (24, 22, 72), rojo2, 8, sesgo=-8),
            g.bloque((-78, 104, 14), (70, 10, 56), rojo2, 0, sesgo=-24), g.bloque((78, 104, 14), (70, 10, 56), rojo2, 0, sesgo=-24)]

    mantel = (236, 240, 250)
    mesa = [g.bloque((0, 150, 0), (240, 14, 96), mantel, 9), g.bloque((0, 100, 90), (232, 38, 3), (120, 160, 230), 0, sesgo=-24),
            g.bloque((-200, 68, 0), (16, 68, 70), madera, 7), g.bloque((200, 68, 0), (16, 68, 70), madera, 7)]
    for x, c in ((-150, (244, 196, 62)), (-40, (232, 92, 80)), (150, (110, 196, 120))):
        mesa.append(g.tubo(0, (x, 164, 30), (x, 178, 30), 34, 42, 6, blanco, 4, tapa1=True, sesgo=-20))
        mesa.append(g.esferoide(0, (x, 192, 30), (24, 16, 24), 5, 2, c, 4, sesgo=-28))

    rosa, crema = (240, 130, 170), (252, 232, 190)
    torta = [g.tubo(0, (0, 170, 0), (0, 222, 0), 84, 84, 8, crema, 7, tapa1=True),
             g.tubo(0, (0, 222, 0), (0, 268, 0), 58, 58, 8, rosa, 7, tapa1=True, sesgo=-6),
             g.tubo(0, (0, 268, 0), (0, 300, 0), 34, 34, 6, crema, 6, tapa1=True, sesgo=-12)]
    for x, z in ((-20, 0), (20, 0), (0, 20)):
        torta.append(g.tubo(0, (x, 300, z), (x, 336, z), 5, 5, 3, (96, 150, 240), 3, sesgo=-20))
        torta.append(g.esferoide(0, (x, 348, z), (8, 14, 8), 4, 2, (255, 214, 60), 0, sesgo=-24, plano=True))

    az = (64, 104, 190)
    expendedora = [g.bloque((0, 195, 0), (104, 195, 66), az, 10), g.bloque((-20, 240, 68), (66, 110, 2), (190, 226, 244), 0, sesgo=-24),
                   g.bloque((0, 368, 68), (92, 18, 2), (250, 204, 64), 0, sesgo=-28), g.bloque((76, 200, 68), (16, 56, 2), ne, 0, sesgo=-28),
                   g.bloque((-10, 62, 68), (60, 22, 2), ne, 0, sesgo=-28)]
    for j, c in enumerate(((232, 92, 80), (110, 196, 120), (244, 170, 60))):
        for x in (-52, 0):
            expendedora.append(g.bloque((x, 180 + j * 64, 71), (18, 20, 2), c, 0, sesgo=-32))

    torniquete = [g.bloque((0, 100, 0), (38, 100, 92), acero, 9), g.bloque((0, 206, 0), (40, 6, 94), (70, 80, 110), 0, sesgo=-10),
                  g.bloque((0, 190, 64), (22, 14, 2), (90, 220, 130), 0, sesgo=-28),
                  g.tubo(0, (38, 140, 0), (112, 140, 0), 10, 10, 4, (232, 196, 70), 6, tapa1=True, sesgo=-10),
                  g.tubo(0, (-38, 140, 0), (-112, 140, 0), 10, 10, 4, (232, 196, 70), 6, tapa1=True, sesgo=-10)]

    parlante = [g.bloque((0, 135, 0), (58, 135, 54), (52, 44, 66), 10),
                g.tubo(0, (0, 196, 54), (0, 196, 62), 34, 30, 8, (150, 160, 184), 4, tapa1=True, sesgo=-24),
                g.tubo(0, (0, 90, 54), (0, 90, 64), 48, 42, 8, (150, 160, 184), 4, tapa1=True, sesgo=-24),
                g.bloque((0, 90, 66), (16, 16, 2), ne, 0, sesgo=-40)]

    # cuadro colgado en la cara norte de su celda (girar para otras paredes)
    cuadro = [g.bloque((0, 380, 122), (104, 76, 6), (244, 196, 62), 7),
              g.bloque((0, 380, 114), (88, 60, 2), (120, 196, 240), 0, sesgo=-20),
              g.bloque((-24, 352, 111), (52, 30, 2), (92, 168, 100), 0, sesgo=-28),
              g.bloque((48, 418, 110), (16, 14, 2), (255, 236, 130), 0, sesgo=-32)]

    oro = (255, 204, 56)
    llave = [g.tubo(0, (0, 40, -6), (0, 40, 6), 34, 34, 8, oro, 7, tapa0=True, tapa1=True),
             g.bloque((0, 40, 8), (12, 12, 2), (150, 110, 30), 0, sesgo=-30),
             g.bloque((0, -20, 0), (9, 34, 6), oro, 6), g.bloque((18, -40, 0), (12, 6, 6), oro, 5), g.bloque((16, -18, 0), (10, 5, 6), oro, 5)]

    cerradura = [g.bloque((0, 190, 0), (44, 64, 20), (92, 100, 128), 8), g.bloque((0, 190, 22), (26, 40, 2), (244, 196, 62), 0, sesgo=-24),
                 g.bloque((0, 182, 25), (6, 18, 2), ne, 0, sesgo=-32),
                 g.bloque((0, 70, 0), (10, 70, 10), acero, 6)]

    freno = [g.bloque((0, 24, 0), (54, 24, 44), acero, 8),
             g.tubo(0, (0, 40, 0), (0, 186, 40), 12, 12, 5, (80, 88, 116), 7),
             g.esferoide(0, (0, 200, 46), (30, 30, 30), 6, 4, (232, 80, 70), 7)]
    manivela = [g.bloque((0, 60, 0), (50, 60, 40), (96, 132, 190), 8),
                g.tubo(0, (0, 96, 40), (0, 96, 58), 52, 52, 10, (232, 196, 70), 7, tapa1=True, sesgo=-20),
                g.tubo(0, (0, 96, 60), (0, 96, 70), 12, 12, 5, ne, 4, tapa1=True, sesgo=-40),
                g.tubo(0, (38, 126, 66), (38, 126, 100), 10, 10, 5, (232, 80, 70), 5, tapa1=True, sesgo=-40)]

    # bailarín de lejos: una sola junta (la fiesta entera cuesta lo mismo que dos figuras)
    gris, claro, oscuro = (146, 150, 170), (226, 222, 216), (50, 42, 62)
    baila = [g.esferoide(0, (0, 80, 0), (50, 52, 44), 4, 2, gris, 0),
             g.esferoide(0, (0, 162, 6), (66, 50, 50), 4, 2, gris, 0, fase=0.0, sesgo=-10),
             g.disco(0, (0, 168, 62), 48, 15, 4, oscuro, sesgo=-44),
             g.tubo(0, (0, 40, -36), (0, 130, -90), 16, 30, 3, oscuro, 0)]
    for s in (-1, 1):
        baila.append(g.placa(0, [(s * 22, 196, 4), (s * 58, 192, 4), (s * 50, 238, 0)], oscuro, sesgo=-4))
        baila.append(g.tubo(0, (s * 44, 104, 0), (s * 96, 172, 10), 14, 12, 3, gris, 0))

    return [('bailarin_lejos', baila), ('escritorio', escritorio), ('maceta', maceta), ('sofa', sofa), ('mesa_fiesta', mesa), ('torta', torta),
            ('expendedora', expendedora), ('torniquete', torniquete), ('parlante', parlante), ('cuadro', cuadro),
            ('llave', llave), ('cerradura', cerradura), ('freno', freno), ('manivela', manivela)]


def figuras(g):
    """Beto con el disfraz de mapache: el mismo cuerpo y poses, con capucha, antifaz, mameluco gris y cola."""
    piezas, juntas = g.beto()
    gris, claro, oscuro = (146, 150, 170), (228, 224, 218), (50, 42, 62)
    T, C, COLA = g.TORSO, g.CABEZA, g.COLA
    # capucha que tapa la gorra, con orejas y antifaz
    piezas.append(g.esferoide(C, (0, 112, -14), (96, 78, 92), 8, 4, gris, 8, ry_abajo=30, sesgo=-40, fase=0.0))
    for s in (-1, 1):
        piezas.append(g.tubo(C, (s * 52, 164, -10), (s * 82, 222, -14), 30, 3, 4, gris, 7, sesgo=-44))
        piezas.append(g.disco(C, (s * 29, 85, 82), 27, 20, 6, oscuro, incl=-s * 0.3, mascara=0, sesgo=-30))
        piezas.append(g.disco(C, (s * 27, 86, 85), 12, 13, 5, (250, 250, 246), sesgo=-44))
        piezas.append(g.disco(C, (s * 25, 84, 87), 6, 8, 4, (26, 22, 34), sesgo=-52))
    piezas.append(g.esferoide(C, (0, 54, 90), (20, 16, 18), 4, 2, oscuro, 4, sesgo=-60, fase=0.0))
    # mameluco
    piezas.append(g.esferoide(T, (0, 54, 0), (70, 72, 57), 6, 3, gris, 8, sesgo=-52, fase=0.0))
    piezas.append(g.parche(T, (0, 54, 0), (70, 72, 57), 0, 46, 38, 46, 6, claro, sesgo=-70))
    cola = [(0, 0, -6), (0, 2, -62), (0, 34, -106), (0, 80, -124), (0, 126, -112)]
    radios = [18, 36, 42, 34, 6]
    for i in range(4):
        piezas.append(g.tubo(COLA, cola[i], cola[i + 1], radios[i], radios[i + 1], 4, oscuro if i % 2 else gris, 7, sesgo=2))
    return [('disfrazado', (piezas, juntas), g.humanoide())]
