"""Los temas del juego, todos originales. Cada uno es una forma de frase y respuesta con variaciones, en capas.

Notación de melodía: un compás por texto, fichas «nota/duración» («-» es silencio). La duración va en pasos: 16 por
compás (semicorcheas) o 12 en los temas con «swing» (tresillos). Cada compás tiene que sumar justo.

Capas: máscara de tres bits, uno por tensión (1 calma, 2 sospecha, 4 persecución). Una nota suena en las tensiones de
su máscara, así las capas entran y salen sin cortar el compás.
"""
TODO, TRANQUILO, SOLO_CALMA, ALERTA, SOSPECHA, CAZA = 7, 3, 1, 6, 2, 4

NOMBRES = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}


def nota(s):
    base, i = NOMBRES[s[0]], 1
    if s[i] == '#':
        base, i = base + 1, i + 1
    elif s[i] == 'b':
        base, i = base - 1, i + 1
    return 12 * (int(s[i:]) + 1) + base


CUALIDAD = {'': (0, 4, 7, 12), 'm': (0, 3, 7, 12), '7': (0, 4, 7, 10), 'm7': (0, 3, 7, 10), 'maj7': (0, 4, 7, 11),
            'm6': (0, 3, 7, 9), 'dim': (0, 3, 6, 9)}


def acorde(s):
    """«Bbm6» -> (nota grave en la octava 2, intervalos)."""
    i = 2 if len(s) > 1 and s[1] in '#b' else 1
    raiz = nota(s[:i] + '2')
    if raiz < 40:          # por debajo de E2 no se oye en un televisor
        raiz += 12
    return raiz, CUALIDAD[s[i:]]


def voces(s, desde=55):
    """Las notas del acorde apretadas a partir de «desde», para colchón y acompañamiento."""
    raiz, iv = acorde(s)
    return sorted(desde + (raiz + i - desde) % 12 for i in iv[:4])


class Tema:
    def __init__(self, bpm, swing=False, bucle=True, acelera=1.0):
        self.tiempo = 3 if swing else 4          # pasos por pulso
        self.compas = 4 * self.tiempo
        self.cpp = 3600 / (bpm * self.tiempo)    # cuadros de 60 Hz por paso
        self.bpm, self.bucle, self.acelera = bpm, bucle, acelera
        self.ev, self.pasos = [], 0

    def n(self, paso, inst, altura, vol, dur, capa=TODO):
        if isinstance(altura, str):
            altura = nota(altura)
        self.ev.append((paso, inst, altura, vol, max(1, min(255, dur)), capa))

    def melodia(self, compas0, compases, inst, vol, capa=TODO, octava=0):
        for k, texto in enumerate(compases):
            p = 0
            for ficha in texto.split():
                alt, dur = ficha.split('/')
                dur = int(dur)
                if alt != '-':
                    self.n((compas0 + k) * self.compas + p, inst, nota(alt) + 12 * octava, vol, max(1, dur - (dur > 2)), capa)
                p += dur
            assert p == self.compas, f'compás {compas0 + k}: «{texto}» suma {p} y son {self.compas}'

    def golpes(self, compas, inst, pasos, vol, capa=TODO, altura=60, dur=1):
        for p in pasos:
            self.n(compas * self.compas + p, inst, altura, vol, dur, capa)

    def bajo(self, compas, ac, siguiente, estilo, inst='BAJO', vol=40, capa=TODO):
        raiz, iv = acorde(ac)
        p, t = compas * self.compas, self.tiempo
        if estilo == 'caminante':            # un paso por pulso, con nota de paso hacia el acorde que viene
            sig = acorde(siguiente)[0]
            paso = sig - 1 if sig > raiz else sig + 1
            for k, al in enumerate((raiz, raiz + iv[1], raiz + iv[2], paso)):
                self.n(p + k * t, inst, al, vol if k == 0 else vol - 8, t, capa)
        elif estilo == 'dos':                # raíz y quinta
            self.n(p, inst, raiz, vol, t * 2 - 1, capa)
            self.n(p + 2 * t, inst, raiz + iv[2] - (12 if raiz > 45 else 0), vol - 6, t * 2 - 1, capa)
        elif estilo == 'corcheas':
            for k in range(8):
                al = raiz + (12 if k in (3, 7) else iv[2] if k == 5 else 0)
                self.n(p + k * t // 2 if t % 2 == 0 else p + (k // 2) * t + (k % 2) * 2, inst, al, vol if k % 2 == 0 else vol - 10, 1, capa)
        elif estilo == 'bossa':
            for d, al, v in ((0, raiz, vol), (6, raiz, vol - 14), (8, raiz + iv[2] - 12, vol - 6), (14, raiz, vol - 14)):
                self.n(p + d, inst, al, v, 3, capa)
        elif estilo == 'largo':
            self.n(p, inst, raiz, vol, self.compas - 1, capa)

    def colchon(self, compas, ac, vol, capa=TODO, inst='COLCHON'):
        for al in voces(ac, 55)[:3]:
            self.n(compas * self.compas, inst, al, vol, self.compas - 1, capa)

    def rasgueo(self, compas, ac, pasos, inst, vol, dur=2, capa=TODO, desde=57):
        for p in pasos:
            for al in voces(ac, desde)[1:4]:
                self.n(compas * self.compas + p, inst, al, vol, dur, capa)


def sospecha_y_caza(t, compas, ac, sig, i, bateria='normal'):
    """Las dos capas de tensión, comunes a los temas de zona pero con los timbres de cada uno."""
    raiz, _ = acorde(ac)
    c, p = t.tiempo, compas * t.compas
    # sospecha: reloj de madera y un bajo que serpentea un semitono
    for k in range(4):
        t.n(p + k * c, 'MADERA', 72 if k % 2 == 0 else 67, 17, 1, SOSPECHA)
    for k, al in enumerate((raiz + 12, raiz + 13, raiz + 12, raiz + 11)):
        t.n(p + k * c + c // 2, 'PIZZ', al, 26, 2, SOSPECHA)
    if compas % 2 == 0:
        t.n(p, 'COLCHON', raiz + 24, 13, t.compas * 2 - 1, SOSPECHA)
        t.n(p, 'COLCHON', raiz + 30, 9, t.compas * 2 - 1, SOSPECHA)
    # persecución: batería, bajo en corcheas y golpes de metales
    for k in range(4):
        t.n(p + k * c, 'BOMBO', 60, 44 if k % 2 == 0 else 32, 2, CAZA)
    for k in (1, 3):
        t.n(p + k * c, 'CAJA', 60, 28, 2, CAZA)
    for k in range(4):
        t.n(p + k * c + c * 2 // 3, 'PLATO', 60, 13, 1, CAZA)
    t.bajo(compas, ac, sig, 'corcheas', 'BAJO', 34, CAZA)
    for d in (c * 2 - c // 2, c * 4 - c // 2):
        for al in voces(ac, 60)[1:3]:
            t.n(p + d, 'TROMPETA', al, 13, 1, CAZA)
    if compas % 8 == 7:
        for k in range(c):
            t.n(p + 3 * c + k, 'CAJA', 60, 18 + 3 * k, 1, CAZA)


def formar(a, fin1, b, fin2=None):
    """Frase A (8), variación A' (6 de A y otro final), B (8) y vuelta a A con el final de la primera variación."""
    return a, a[:6] + fin1, b, a[:6] + (fin2 or a[6:])


# ------------------------------------------------------------------ zonas
def tema_patio():
    t = Tema(112, acelera=.88)
    A = ['C C', 'F C', 'Dm G7', 'C G7']
    A = ['C', 'C', 'F', 'C', 'Dm', 'G7', 'C', 'G7']
    B = ['F', 'F', 'C', 'C', 'D7', 'D7', 'G7', 'G7']
    a = ['G4/2 C5/2 E5/2 C5/2 G5/3 -/1 E5/4', 'D5/2 E5/2 C5/4 -/4 G4/2 A4/2', 'A4/2 C5/2 F5/4 E5/2 D5/2 C5/4',
         'E5/3 -/1 C5/3 -/1 G4/8', 'D5/2 F5/2 A5/4 G5/2 F5/2 D5/4', 'B4/2 D5/2 G5/4 F5/2 D5/2 B4/4',
         'C5/2 E5/2 D5/2 F5/2 E5/4 G5/4', 'D5/2 -/2 B4/2 -/2 G4/4 -/4']
    b = ['A5/6 G5/2 F5/4 A5/4', 'C6/4 A5/4 F5/8', 'G5/6 F5/2 E5/4 G5/4', 'C5/8 -/4 E5/4', 'F#5/4 D5/2 A4/2 F#5/4 A5/4',
         'C6/2 -/2 A5/2 -/2 F#5/8', 'G5/2 F5/2 E5/2 D5/2 C5/2 D5/2 E5/2 F5/2', 'G5/4 -/4 G4/2 A4/2 B4/4']
    frases = formar(a, ['C5/2 G4/2 E5/2 C5/2 G5/4 E5/4', 'C5/4 -/4 G4/2 B4/2 D5/4'], b,
                    ['C5/2 E5/2 G5/2 E5/2 D5/2 F5/2 B4/2 D5/2', 'C5/4 -/4 C6/2 -/6'])
    prog = A + A + B + A
    for k, ac in enumerate(prog):
        sig = prog[(k + 1) % len(prog)]
        t.bajo(k, ac, sig, 'dos', vol=36, capa=TRANQUILO)
        t.rasgueo(k, ac, (4, 12), 'PIZZ', 12, 2, TRANQUILO)
        t.golpes(k, 'BOMBO', (0, 8), 22, TRANQUILO)
        t.golpes(k, 'ESCOBILLA', (4, 12), 16, TRANQUILO)
        t.golpes(k, 'ESCOBILLA', (6, 14), 9, SOLO_CALMA)
        sospecha_y_caza(t, k, ac, sig, k)
    for i, (f, inst, vol) in enumerate(zip(frases, ('CLARINETE', 'CLARINETE', 'PIZZ', 'CLARINETE'), (20, 20, 34, 20))):
        if i in (0, 1, 3):
            t.melodia(i * 8, f[:4], inst, vol, TRANQUILO)
            t.melodia(i * 8 + 4, f[4:], 'PIZZ', 30, TRANQUILO)
        else:
            t.melodia(i * 8, f, 'VIBRA', 24, TRANQUILO)
        t.melodia(i * 8, f, 'TROMPETA', 17, CAZA)
    t.melodia(24, frases[3], 'VIBRA', 12, SOLO_CALMA, 1)
    t.pasos = 32 * t.compas
    return t


def tema_bodega():
    t = Tema(104, swing=True, acelera=.86)
    A = ['Am', 'Am', 'Dm', 'Am', 'F', 'E7', 'Am', 'E7']
    B = ['Dm', 'Dm', 'Am', 'Am', 'Bdim', 'E7', 'Am', 'E7']
    a = ['A4/2 -/1 C5/2 -/1 E5/2 -/1 D#5/1 -/2', 'E5/3 -/3 C5/2 B4/1 A4/3', 'D4/2 -/1 F4/2 -/1 A4/2 -/1 G#4/1 -/2',
         'A4/3 -/6 E4/2 G#4/1', 'C5/3 A4/2 C5/1 F5/4 -/2', 'E5/2 D5/1 B4/3 G#4/2 B4/1 D5/3',
         'C5/2 B4/1 C5/2 A4/1 E4/3 -/3', 'G#4/1 -/2 G#4/1 -/2 E4/2 -/1 B4/3']
    b = ['F5/6 E5/2 D5/1 F5/3', 'A5/4 -/2 F5/3 D5/3', 'E5/6 C5/2 B4/1 A4/3', 'C5/3 E5/3 A4/6',
         'D5/2 F5/1 D5/2 B4/1 F4/6', 'E4/2 G#4/1 B4/2 D5/1 F5/3 E5/3', 'C5/2 A4/1 -/3 E5/2 C5/1 -/3',
         'B4/2 -/1 D5/2 -/1 G#4/3 E4/3']
    frases = formar(a, ['A4/2 C5/1 E5/2 A5/1 -/3 G5/2 F5/1', 'E5/2 -/1 D5/2 -/1 B4/2 -/1 G#4/3'], b,
                    ['C5/2 B4/1 C5/2 E5/1 A5/3 -/3', 'E4/2 -/1 A4/1 -/8'])
    prog = A + A + B + A
    for k, ac in enumerate(prog):
        sig = prog[(k + 1) % len(prog)]
        t.bajo(k, ac, sig, 'caminante', vol=42, capa=TRANQUILO)
        t.golpes(k, 'ESCOBILLA', (3, 9), 17, TRANQUILO)
        t.golpes(k, 'PLATO', (0, 3, 5, 6, 9, 11), 7, SOLO_CALMA)
        if k >= 8:
            t.rasgueo(k, ac, (5, 11), 'PIZZ', 9, 1, SOLO_CALMA)
        sospecha_y_caza(t, k, ac, sig, k)
    for i, f in enumerate(frases):
        if i == 2:
            t.melodia(i * 8, f, 'CLARINETE', 21, TRANQUILO)
        else:
            t.melodia(i * 8, f[:4], 'PIZZ', 34, TRANQUILO)
            t.melodia(i * 8 + 4, f[4:], 'CLARINETE', 20, TRANQUILO)
        t.melodia(i * 8, f, 'TROMPETA', 17, CAZA)
    t.melodia(24, frases[3][:4], 'CLARINETE', 9, SOLO_CALMA, 1)
    t.pasos = 32 * t.compas
    return t


def tema_oficinas():
    t = Tema(92, swing=True, acelera=.70)          # el ascensor se apura cuando lo corren
    A = ['Fmaj7', 'Dm7', 'Gm7', 'C7', 'Am7', 'D7', 'Gm7', 'C7']
    B = ['Bbmaj7', 'Bbm6', 'Am7', 'D7', 'Gm7', 'C7', 'Fmaj7', 'C7']
    a = ['A4/2 C5/1 E5/5 -/1 D5/2 C5/1', 'F5/4 -/2 A4/2 C5/1 D5/3', 'Bb4/2 D5/1 F5/5 -/1 E5/2 D5/1', 'E5/6 -/3 G4/2 Bb4/1',
         'C5/3 E5/2 G5/1 E5/3 C5/3', 'D5/2 F#5/1 A5/5 -/4', 'G5/2 F5/1 D5/2 Bb4/1 -/3 A4/2 Bb4/1', 'C5/2 -/1 E5/2 -/1 G4/6']
    b = ['D5/5 C5/1 A4/3 F4/3', 'C#5/5 C5/1 A#4/3 G4/3', 'C5/3 E5/3 A5/6', 'F#5/2 E5/1 D5/3 C5/2 A4/1 -/3',
         'Bb4/2 D5/1 F5/2 A5/1 G5/6', 'E5/2 -/1 C5/2 -/1 Bb4/2 -/1 G4/3', 'A4/3 C5/3 F5/6', '-/6 E5/2 F5/1 G5/3']
    frases = formar(a, ['G5/2 A5/1 Bb5/2 A5/1 G5/2 F5/1 D5/3', 'E5/3 C5/3 A4/2 -/1 G4/3'], b,
                    ['G5/2 F5/1 D5/2 E5/1 F5/3 A5/3', 'F5/6 -/6'])
    prog = A + A + B + A
    for k, ac in enumerate(prog):
        sig = prog[(k + 1) % len(prog)]
        t.bajo(k, ac, sig, 'caminante' if k >= 16 else 'dos', vol=34, capa=TRANQUILO)
        t.rasgueo(k, ac, (0, 8), 'PIANO', 11, 3, TRANQUILO)
        t.golpes(k, 'ESCOBILLA', (0, 3, 5, 6, 9, 11), 9, TRANQUILO)
        t.golpes(k, 'MADERA', (9,), 10, SOLO_CALMA, 70)
        sospecha_y_caza(t, k, ac, sig, k)
    for i, f in enumerate(frases):
        t.melodia(i * 8, f, 'CLARINETE' if i == 2 else 'VIBRA', 17 if i == 2 else 27, TRANQUILO)
        t.melodia(i * 8, f, 'TROMPETA', 16, CAZA)
        if i == 3:
            t.melodia(i * 8, f, 'CLARINETE', 9, SOLO_CALMA, -1)
    t.pasos = 32 * t.compas
    return t


def tema_planta():
    t = Tema(116, acelera=.88)
    A = ['Dm', 'Dm', 'Bb', 'C', 'Dm', 'Dm', 'Gm', 'A7']
    B = ['F', 'C', 'Gm', 'Dm', 'Bb', 'F', 'Gm', 'A7']
    a = ['D4/2 D4/2 -/2 A4/2 -/2 G4/2 F4/4', 'D4/2 D4/2 -/2 C5/2 -/2 A4/6', 'Bb4/2 Bb4/2 -/2 F5/2 -/2 D5/6',
         'C5/2 E5/2 G5/4 E5/2 C5/2 -/4', 'D5/3 A4/3 D5/2 F5/4 E5/4', 'D5/3 C5/3 A4/2 F4/4 -/4',
         'G4/2 Bb4/2 D5/2 G5/2 F5/4 D5/4', 'E5/2 -/2 C#5/2 -/2 A4/4 -/4']
    b = ['A5/4 F5/2 C5/2 F5/8', 'G5/4 E5/2 C5/2 E5/8', 'Bb4/2 D5/2 G5/4 A5/2 Bb5/2 G5/4', 'A5/8 -/2 D5/2 F5/4',
         'D5/4 F5/4 Bb5/6 A5/2', 'C6/4 A5/4 F5/8', 'D5/2 E5/2 F5/2 G5/2 A5/2 Bb5/2 G5/4', 'C#5/4 E5/4 A5/4 -/4']
    frases = formar(a, ['G5/2 F5/2 D5/2 Bb4/2 A4/4 G4/4', 'A4/2 C#5/2 E5/2 G5/2 A5/4 -/4'], b,
                    ['G4/2 Bb4/2 D5/2 G5/2 E5/2 C#5/2 A4/4', 'D5/4 -/4 D4/2 -/6'])
    prog = A + A + B + A
    for k, ac in enumerate(prog):
        sig = prog[(k + 1) % len(prog)]
        raiz = acorde(ac)[0]
        t.bajo(k, ac, sig, 'dos', 'TUBA', 26, TRANQUILO)
        # la planta: yunque y caños que marcan el ritmo
        t.golpes(k, 'YUNQUE', (4, 12), 15, TRANQUILO, 69)
        t.golpes(k, 'YUNQUE', (7, 10), 7, TRANQUILO, 76)
        t.golpes(k, 'TUBO', (0, 6), 13, TODO, raiz + 24)
        t.golpes(k, 'TUBO', (10, 14), 9, SOLO_CALMA, raiz + 31)
        t.golpes(k, 'BOMBO', (0, 10), 26, TRANQUILO)
        t.golpes(k, 'ESCOBILLA', (2, 6, 10, 14), 8, TRANQUILO)
        sospecha_y_caza(t, k, ac, sig, k)
        t.golpes(k, 'YUNQUE', (2, 6, 10, 14), 11, CAZA, 81)
    for i, f in enumerate(frases):
        if i == 2:
            t.melodia(i * 8, f, 'CLARINETE', 19, TRANQUILO)
        else:
            t.melodia(i * 8, f[:4], 'TUBO', 30, TRANQUILO)
            t.melodia(i * 8 + 4, f[4:], 'CLARINETE', 18, TRANQUILO)
        t.melodia(i * 8, f, 'TROMPETA', 17, CAZA)
    t.melodia(24, frases[3], 'TUBO', 10, SOLO_CALMA, 1)
    t.pasos = 32 * t.compas
    return t


def tema_perimetro():
    t = Tema(100, acelera=.84)
    A = ['G', 'G', 'C', 'G', 'Em', 'C', 'D7', 'G']
    B = ['C', 'C', 'G', 'G', 'A7', 'A7', 'D7', 'D7']
    a = ['D5/4 B4/2 D5/2 G5/6 -/2', 'E5/2 D5/2 B4/4 -/4 G4/4', 'C5/4 E5/2 G5/2 A5/4 G5/4', 'D5/8 -/8',
         'E5/4 G5/2 B5/2 A5/4 G5/4', 'E5/4 C5/2 E5/2 G5/8', 'F#5/4 A5/4 C6/4 A5/4', 'G5/8 -/8']
    b = ['E5/6 F5/2 G5/8', 'A5/4 G5/4 E5/4 C5/4', 'D5/6 E5/2 D5/4 B4/4', 'G4/12 -/4', 'C#5/4 E5/4 A5/4 G5/4', 'E5/8 -/4 A4/4',
         'F#5/4 E5/4 D5/4 C5/4', 'A4/4 B4/4 C5/4 D5/4']
    frases = formar(a, ['A5/4 F#5/4 D5/4 A4/4', 'B4/4 D5/4 G5/4 -/4'], b, ['C6/4 A5/4 F#5/4 D5/4', 'G5/4 -/4 G4/4 -/4'])
    prog = A + A + B + A
    for k, ac in enumerate(prog):
        sig = prog[(k + 1) % len(prog)]
        t.bajo(k, ac, sig, 'dos', vol=36, capa=TRANQUILO)
        v = voces(ac, 55)
        for j, i in enumerate((0, 2, 3, 1, 3, 2, 3, 1)):          # rasgueo en rollo
            t.n(k * t.compas + j * 2, 'BANJO', v[i] + (12 if j in (2, 6) else 0), 17 if j % 4 == 0 else 12, 3, TRANQUILO)
        t.golpes(k, 'ESCOBILLA', (4, 12), 14, TRANQUILO)
        t.golpes(k, 'BOMBO', (0, 8), 16, TRANQUILO)
        sospecha_y_caza(t, k, ac, sig, k)
        for j in range(16):                                       # en la carrera, el banjo se desboca
            t.n(k * t.compas + j, 'BANJO', v[(0, 2, 3, 1)[j % 4]] + (12 if j % 8 >= 4 else 0), 11, 1, CAZA)
    for i, f in enumerate(frases):
        t.melodia(i * 8, f, 'CLARINETE' if i == 2 else 'SILBIDO', 17 if i == 2 else 16, TRANQUILO)
        t.melodia(i * 8, f, 'TROMPETA', 16, CAZA)
    t.melodia(24, frases[3], 'BANJO', 11, SOLO_CALMA)
    t.pasos = 32 * t.compas
    return t


def tema_final():
    t = Tema(126, acelera=.90)
    A = ['Em', 'Em', 'C', 'D', 'Em', 'Em', 'Am', 'B7']
    B = ['G', 'D', 'C', 'B7', 'Am', 'Em', 'F#7', 'B7']
    a = ['E4/2 -/2 E4/2 G4/2 B4/4 A4/2 G4/2', 'E5/6 D5/2 B4/8', 'C5/2 -/2 C5/2 E5/2 G5/4 E5/4', 'F#5/6 E5/2 D5/4 A4/4',
         'E5/2 -/2 E5/2 G5/2 B5/4 A5/2 G5/2', 'E5/12 -/4', 'A4/2 C5/2 E5/2 A5/2 G5/4 E5/4', 'D#5/4 F#5/4 B5/4 -/4']
    b = ['D5/4 G5/4 B5/8', 'A5/4 F#5/4 D5/8', 'G5/4 E5/4 C5/4 E5/4', 'D#5/4 F#5/4 A5/8', 'C6/4 A5/4 E5/8', 'B5/4 G5/4 E5/8',
         'C#5/4 E5/4 F#5/4 A#5/4', 'B5/4 A5/4 F#5/4 D#5/4']
    frases = formar(a, ['C6/4 B5/4 A5/4 E5/4', 'F#5/2 G5/2 A5/2 B5/2 D#5/4 B4/4'], b,
                    ['A5/2 G5/2 F#5/2 E5/2 D#5/4 F#5/4', 'E5/4 -/4 E4/2 -/6'])
    prog = A + A + B + A
    for k, ac in enumerate(prog):
        sig = prog[(k + 1) % len(prog)]
        t.bajo(k, ac, sig, 'dos', 'TUBA', 30, TRANQUILO)
        t.rasgueo(k, ac, (4, 12), 'PIZZ', 11, 2, TRANQUILO)
        t.golpes(k, 'BOMBO', (0, 6, 8), 30, TRANQUILO)
        t.golpes(k, 'CAJA', (4, 12, 14, 15), 15, TRANQUILO)
        t.colchon(k, ac, 8, SOLO_CALMA)
        sospecha_y_caza(t, k, ac, sig, k)
    for i, f in enumerate(frases):
        t.melodia(i * 8, f, 'CLARINETE' if i == 2 else 'TROMPETA', 19, TRANQUILO)
        t.melodia(i * 8, f, 'TROMPETA', 19, CAZA)
        t.melodia(i * 8, f, 'CAMPANA', 9, CAZA, 0)
    t.pasos = 32 * t.compas
    return t


# ------------------------------------------------------------------ menús y remates
def tema_titulo():
    t = Tema(106)
    A = ['Am', 'F', 'C', 'G', 'Am', 'F', 'Dm', 'E7']
    B = ['C', 'G', 'Am', 'Em', 'F', 'C', 'Dm', 'G']
    a = ['A4/3 C5/1 E5/4 -/2 A5/2 G5/4', 'F5/6 E5/2 F5/4 C5/4', 'G5/3 E5/1 C5/4 -/2 C5/2 E5/4', 'D5/6 B4/2 G4/8',
         'A4/3 C5/1 E5/4 -/2 A5/2 B5/4', 'C6/6 B5/2 A5/4 F5/4', 'D5/4 F5/4 A5/4 G5/2 F5/2', 'E5/8 -/4 E4/2 G#4/2']
    b = ['E5/4 G5/4 C6/6 B5/2', 'D6/4 B5/4 G5/8', 'C6/4 A5/4 E5/6 G5/2', 'B5/4 G5/4 E5/8', 'A5/4 G5/2 F5/2 A5/4 C6/4',
         'G5/8 E5/4 C5/4', 'F5/4 E5/4 D5/4 A5/4', 'G5/8 -/4 G4/2 B4/2']
    prog = A + B + A
    for k, ac in enumerate(prog):
        t.bajo(k, ac, prog[(k + 1) % len(prog)], 'dos', vol=38)
        t.colchon(k, ac, 10)
        t.rasgueo(k, ac, (4, 12), 'PIZZ', 12, 2)
        t.golpes(k, 'BOMBO', (0, 8), 26)
        t.golpes(k, 'CAJA', (4, 12), 11)
        t.golpes(k, 'PLATO', (2, 6, 10, 14), 7)
    t.melodia(0, a, 'TROMPETA', 17)
    t.melodia(8, b, 'CLARINETE', 20)
    t.melodia(16, a[:7] + ['E5/4 -/4 A5/2 -/6'], 'TROMPETA', 17)
    t.melodia(16, a[:4], 'VIBRA', 12, TODO, 0)
    t.pasos = 24 * t.compas
    return t


def tema_consola():
    t = Tema(90)
    A = ['Am7', 'Fmaj7', 'Cmaj7', 'G', 'Am7', 'Fmaj7', 'Dm7', 'E7']
    B = ['Fmaj7', 'Em7', 'Dm7', 'Cmaj7', 'Fmaj7', 'Em7', 'Dm7', 'E7']
    a = ['E5/6 C5/2 -/8', '-/4 A4/4 C5/4 E5/4', 'G5/6 E5/2 -/8', '-/4 D5/4 B4/8',
         'C5/4 E5/4 A5/6 G5/2', 'F5/8 -/4 C5/4', 'D5/4 F5/4 A5/4 C6/4', 'B5/6 G#5/2 -/8']
    b = ['A5/8 G5/4 E5/4', 'G5/8 -/4 B4/4', 'F5/8 E5/4 C5/4', 'E5/8 -/8',
         'C6/8 A5/4 F5/4', 'B5/8 G5/4 E5/4', 'A5/4 F5/4 D5/4 F5/4', 'E5/8 -/4 G#4/4']
    prog = A + B + A
    for k, ac in enumerate(prog):
        t.bajo(k, ac, prog[(k + 1) % len(prog)], 'bossa', vol=30)
        t.colchon(k, ac, 11)
        t.golpes(k, 'ESCOBILLA', (4, 12), 9)
        t.golpes(k, 'PLATO', (2, 6, 10, 14, 15), 5)
        t.golpes(k, 'MADERA', (6,), 8, TODO, 76)
    t.melodia(0, a, 'VIBRA', 22)
    t.melodia(8, b, 'CLARINETE', 13)
    t.melodia(16, a, 'VIBRA', 22)
    t.melodia(20, a[4:], 'PIANO', 8, TODO, -1)
    t.pasos = 24 * t.compas
    return t


def tema_creditos():
    t = Tema(100)
    A = ['Cmaj7', 'Am7', 'Dm7', 'G7', 'Em7', 'A7', 'Dm7', 'G7']
    B = ['Fmaj7', 'Fm6', 'Em7', 'A7', 'Dm7', 'G7', 'Cmaj7', 'G7']
    a = ['E5/6 G5/2 B5/4 G5/4', 'C5/6 E5/2 A5/8', 'F5/6 D5/2 A4/4 C5/4', 'B4/6 D5/2 F5/4 G5/4',
         'G5/4 E5/4 B4/4 D5/4', 'C#5/6 E5/2 G5/8', 'F5/4 A5/4 C6/4 A5/4', 'G5/8 -/4 D5/4']
    b = ['A5/8 E5/4 C5/4', 'G#5/8 D5/4 C5/4', 'G5/8 E5/4 B4/4', 'C#5/4 E5/4 A4/8', 'D5/4 F5/4 A5/6 C6/2',
         'B5/4 G5/4 D5/4 F5/4', 'E5/12 -/4', '-/4 G4/4 B4/4 D5/4']
    prog = A + B + A
    for k, ac in enumerate(prog):
        t.bajo(k, ac, prog[(k + 1) % len(prog)], 'bossa', vol=34)
        t.rasgueo(k, ac, (0, 3, 6, 10, 12), 'PIANO', 8, 2)
        t.golpes(k, 'ESCOBILLA', (2, 4, 6, 10, 12, 14), 8)
        t.golpes(k, 'MADERA', (0, 3, 6, 10, 12), 8, TODO, 72)
        t.golpes(k, 'BOMBO', (0, 8), 16)
    t.melodia(0, a, 'VIBRA', 23)
    t.melodia(8, b, 'SILBIDO', 14)
    t.melodia(16, a[:7] + ['C6/12 -/4'], 'CLARINETE', 18)
    t.melodia(16, a[:4], 'VIBRA', 11)
    t.pasos = 24 * t.compas
    return t


def tema_victoria():
    t = Tema(150, bucle=False)
    for k, al in enumerate(('C5', 'E5', 'G5', 'E5')):
        t.n(k * 2, 'TROMPETA', al, 22, 2)
        t.n(k * 2, 'PIZZ', nota(al) - 12, 24, 2)
    t.n(8, 'TROMPETA', 'C6', 22, 10)
    for al in ('C4', 'E4', 'G4'):
        t.n(8, 'COLCHON', al, 16, 16)
        t.n(8, 'PIANO', al, 16, 10)
    t.n(8, 'BAJO', 'C3', 40, 12)
    t.n(8, 'BOMBO', 60, 40, 2)
    for k, al in enumerate(('E6', 'G6', 'C7')):
        t.n(12 + 3 * k, 'CAMPANA', al, 18, 6)
    t.n(22, 'PIZZ', 'G4', 28, 2)
    t.n(25, 'PIZZ', 'C5', 34, 4)
    t.n(25, 'BOMBO', 60, 34, 2)
    t.pasos = 32
    return t


def tema_atrapado():
    t = Tema(112, bucle=False)
    for k, (al, d) in enumerate((('G3', 4), ('F#3', 4), ('F3', 4))):
        t.n(k * 4, 'TUBA', al, 34, d - 1)
        t.n(k * 4, 'CLARINETE', nota(al) + 12, 14, d - 1)
    t.n(12, 'TUBA', 'E3', 36, 10)
    t.n(12, 'CLARINETE', 'E4', 16, 10)
    t.n(12, 'BOMBO', 60, 40, 2)
    for k, al in enumerate(('B5', 'G5', 'E5', 'B4')):
        t.n(20 + k * 2, 'PIZZ', al, 20, 2)
    t.pasos = 32
    return t


# (nombre en el programa, función, tiene capas)
TEMAS = [('TITULO', tema_titulo, False), ('CONSOLA', tema_consola, False), ('PATIO', tema_patio, True),
         ('BODEGA', tema_bodega, True), ('OFICINAS', tema_oficinas, True), ('PLANTA', tema_planta, True),
         ('PERIMETRO', tema_perimetro, True), ('FINAL', tema_final, True), ('VICTORIA', tema_victoria, False),
         ('ATRAPADO', tema_atrapado, False), ('CREDITOS', tema_creditos, False)]
