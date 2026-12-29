"""Sonidos y música originales: sintetiza las muestras, las codifica en ADPCM del SPU (con sus bucles) y escribe
los temas del secuenciador (los temas están en musica.py).

  python gen_sonidos.py            genera src/generado/sonidos.c/.h
  python gen_sonidos.py --audio    además mezcla a WAV (con las muestras ya decodificadas) cada tema, cada capa y una
                                   hoja de efectos en <obra>/audio/, y comprueba saturación, silencios, bucles y capas
"""
import math, random, struct, sys, wave
from comun_gen import *
import musica

R = random.Random(1234)
TAU = 2 * math.pi
SPU_BUDGET = 480 * 1024
VOCES_MUSICA = 12
VOL_DIVISOR = 150             # el mismo de sonido.c: la música queda por debajo de los efectos


def seg(t, sr):
    return int(t * sr)


def ruido(n):
    return [R.uniform(-1, 1) for _ in range(n)]


def paso_bajo(x, a):
    y, out = 0.0, []
    for v in x:
        y += a * (v - y)
        out.append(y)
    return out


def paso_alto(x, a):
    return [v - w for v, w in zip(x, paso_bajo(x, a))]


def env(n, sr, ataque, caida):
    return [min(1, i / max(1, ataque * sr)) * math.exp(-max(0, i / sr - ataque) / caida) * min(1, (n - i) / (sr * .006)) for i in range(n)]


def tono(n, sr, f, fase=0.0, forma='sin'):
    out, p = [], fase
    for i in range(n):
        fr = f(i / sr) if callable(f) else f
        p += fr / sr
        x = p % 1
        if forma == 'sin':
            out.append(math.sin(TAU * x))
        elif forma == 'cua':
            out.append(1.0 if x < .5 else -1.0)
        elif forma == 'tri':
            out.append(4 * abs(x - .5) - 1)
        else:
            out.append(2 * x - 1)
    return out


def mezclar(*partes):
    n = max(len(p) for p in partes)
    return [sum(p[i] for p in partes if i < len(p)) for i in range(n)]


def por(a, b):
    return [x * y for x, y in zip(a, b)]


def g(x, k):
    return [v * k for v in x]


def en(t, x, sr):
    return [0.0] * seg(t, sr) + x


def normal(x, pico):
    m = max(abs(v) for v in x) or 1
    return [v / m * pico for v in x]


def fin_suave(x, sr, t=.008):
    n, k = len(x), seg(t, sr)
    return [v * min(1, (n - i) / k) for i, v in enumerate(x)]


# ------------------------------------------------------------------ efectos (11025 Hz salvo que hagan falta agudos)
BAJA, ALTA = 11025, 22050


def golpecito(dur, filtro, caida, f0=0, peso=.5, sr=BAJA):
    n = seg(dur, sr)
    a = por(paso_bajo(ruido(n), filtro), env(n, sr, .002, caida))
    if not f0:
        return a
    return mezclar(a, g(por(tono(n, sr, lambda t: f0 - f0 * 3 * t), env(n, sr, .002, caida * .8)), peso))


def s_paso():
    return normal(golpecito(.10, .22, .022, 110), .75), BAJA


def s_paso_pasto():
    n = seg(.13, BAJA)
    return normal(por(paso_bajo(paso_alto(ruido(n), .25), .5), env(n, BAJA, .02, .03)), .5), BAJA


def s_paso_grava():
    n = seg(.16, BAJA)
    x = por(paso_alto(ruido(n), .5), env(n, BAJA, .003, .06))
    return normal([v * (1 if R.random() < .55 else .1) for v in x], .8), BAJA


def s_paso_lamina():
    n = seg(.22, BAJA)
    a = mezclar(tono(n, BAJA, 523), g(tono(n, BAJA, 1187), .7), g(tono(n, BAJA, 2011), .4))
    return normal(mezclar(por(a, env(n, BAJA, .001, .05)), golpecito(.08, .5, .012)), .85), BAJA


def s_paso_madera():
    n = seg(.11, BAJA)
    a = mezclar(tono(n, BAJA, 196), g(tono(n, BAJA, 470), .4))
    return normal(mezclar(por(a, env(n, BAJA, .001, .025)), g(golpecito(.05, .4, .008), .5)), .8), BAJA


def s_paso_goma():
    return normal(golpecito(.09, .08, .025, 90, .7), .45), BAJA


def s_salto():
    n = seg(.17, BAJA)
    return normal(por(tono(n, BAJA, lambda t: 220 + 1900 * t, forma='tri'), env(n, BAJA, .01, .09)), .55), BAJA


def s_aterriza():
    return normal(golpecito(.18, .15, .045, 130, 1.2), .85), BAJA


def s_trepa():
    x = golpecito(.09, .3, .03)
    return normal(mezclar(x, en(.11, golpecito(.09, .35, .03), BAJA), en(.02, g(por(tono(seg(.2, BAJA), BAJA, lambda t: 260 + 700 * t), env(seg(.2, BAJA), BAJA, .02, .08)), .25), BAJA)), .65), BAJA


def s_cajon():
    n = seg(.42, BAJA)
    a = paso_bajo(ruido(n), .12)
    a = [v * (.55 + .45 * math.sin(TAU * 23 * i / BAJA)) for i, v in enumerate(a)]
    b = g(tono(n, BAJA, 68, forma='sie'), .12)
    return normal(por(mezclar(a, b), [min(1, i / 400, (n - i) / 900) for i in range(n)]), .8), BAJA


def s_galleta():
    x = golpecito(.07, .7, .012)
    return normal(mezclar(x, en(.05, golpecito(.06, .6, .01), BAJA), en(.11, g(golpecito(.09, .2, .02, 320), .8), BAJA)), .65), BAJA


def s_mordisco():
    x = []
    for k, t in enumerate((0, .07, .13)):
        x = mezclar(x or [0], en(t, g(golpecito(.06, .75, .013), 1 - k * .2), BAJA))
    return normal(x, .7), BAJA


def s_chillido():
    n = seg(.42, ALTA)
    f = lambda t: 1250 + 900 * min(t, .1) * 6 + 260 * math.sin(TAU * 27 * t)
    a = mezclar(tono(n, ALTA, f), g(tono(n, ALTA, lambda t: f(t) * 2), .35))
    return normal(por(a, env(n, ALTA, .01, .2)), .8), ALTA


def s_risita():
    x = [0]
    for k, f in enumerate((1180, 1320, 1050, 1240)):
        n = seg(.06, ALTA)
        x = mezclar(x, en(k * .085, por(tono(n, ALTA, lambda t: f + 2200 * t, forma='tri'), env(n, ALTA, .006, .03)), ALTA))
    return normal(x, .55), ALTA


def s_ronquido():
    n = seg(.75, BAJA)
    a = paso_bajo(ruido(n), .09)
    a = [v * (.4 + .6 * ((i / BAJA * 31) % 1 < .5)) * math.sin(math.pi * i / n) for i, v in enumerate(a)]
    b = g(por(paso_bajo(tono(n, BAJA, 58, forma='sie'), .2), [math.sin(math.pi * i / n) for i in range(n)]), .35)
    m = seg(.45, BAJA)
    c = g(por(tono(m, BAJA, lambda t: 980 - 700 * t), [math.sin(math.pi * i / m) ** 2 for i in range(m)]), .1)
    return normal(mezclar(a, b, en(.8, c, BAJA)), .75), BAJA


def s_grunido():
    n = seg(.45, BAJA)
    f = lambda t: 92 + (20 if t < .18 else 20 + 260 * (t - .18))
    a = paso_bajo(tono(n, BAJA, f, forma='sie'), .22)
    a = [v * (1 + .3 * math.sin(TAU * 29 * i / BAJA)) for i, v in enumerate(a)]
    return normal(por(a, env(n, BAJA, .03, .3)), .85), BAJA


def s_silbido_vuelo():
    n = seg(.55, BAJA)
    a = tono(n, BAJA, lambda t: 2100 - 2700 * t + 70 * math.sin(TAU * 17 * t))
    return normal(por(a, env(n, BAJA, .02, .35)), .5), BAJA


def s_golpe():
    n = seg(.35, BAJA)
    a = por(paso_bajo(ruido(n), .2), env(n, BAJA, .001, .05))
    b = por(tono(n, BAJA, lambda t: 170 - 300 * min(t, .4)), env(n, BAJA, .001, .11))
    return normal(mezclar(a, g(b, 1.2)), .92), BAJA


def s_resorte():
    n = seg(.55, BAJA)
    f = lambda t: 190 + 430 * t + 130 * math.sin(TAU * 21 * t) * math.exp(-t / .2)
    a = mezclar(tono(n, BAJA, f, forma='tri'), g(tono(n, BAJA, lambda t: f(t) * 2), .25))
    return normal(por(a, env(n, BAJA, .003, .22)), .8), BAJA


def s_placa():
    n = seg(.16, BAJA)
    a = mezclar(tono(n, BAJA, lambda t: 240 - 500 * t, forma='tri'), g(golpecito(.16, .3, .01), .8))
    return normal(por(a, env(n, BAJA, .001, .05)), .75), BAJA


def s_puerta():
    n = seg(.6, BAJA)
    a = paso_bajo(ruido(n), .06)
    b = g(tono(n, BAJA, lambda t: 130 + 90 * t, forma='tri'), .25)
    x = por(mezclar(a, b), [min(1, i / 600, (n - i) / 700) for i in range(n)])
    return normal(mezclar(x, en(.52, golpecito(.14, .2, .03, 90, 1), BAJA)), .75), BAJA


def s_palanca():
    x = golpecito(.05, .6, .008, 700)
    return normal(mezclar(x, en(.09, golpecito(.1, .25, .03, 210, 1.2), BAJA)), .75), BAJA


def arpegio(notas, sep, largo, sr=ALTA, forma='tri', arm=.3):
    x = [0]
    for k, f in enumerate(notas):
        n = seg(largo, sr)
        a = mezclar(tono(n, sr, f, forma=forma), g(tono(n, sr, f * 2), arm))
        x = mezclar(x, en(k * sep, por(a, env(n, sr, .003, largo / 3)), sr))
    return x


def s_credencial():
    return normal(arpegio((784, 988, 1175, 1568), .07, .32), .65), ALTA


def s_punto():
    return normal(arpegio((523, 784, 1047), .09, .28, forma='sin'), .6), ALTA


def s_despertador():
    n = seg(.9, ALTA)
    a = [0.0] * n
    for i in range(n):
        t = i / ALTA
        f = 1760 if int(t * 26) % 2 == 0 else 2093
        a[i] = (math.sin(TAU * f * t) + .45 * math.sin(TAU * f * 2.7 * t)) * math.exp(-((t * 26) % 1) * 2.2)
    return normal(fin_suave(a, ALTA, .03), .7), ALTA


def s_vapor():
    n = seg(.85, BAJA)
    a = paso_alto(ruido(n), .35)
    return normal(por(a, [min(1, i / (BAJA * .08)) * math.exp(-max(0, i / BAJA - .3) / .25) * min(1, (n - i) / 200) for i in range(n)]), .65), BAJA


def s_globo():
    n = seg(.45, BAJA)
    a = tono(n, BAJA, lambda t: 300 + 1100 * t * t * 4 + 40 * math.sin(TAU * 33 * t), forma='tri')
    b = g(paso_bajo(ruido(n), .2), .5)
    return normal(por(mezclar(a, b), [min(1, i / 300, (n - i) / 200) * (.6 + .4 * math.sin(TAU * 9 * i / BAJA)) for i in range(n)]), .6), BAJA


def s_choque():
    n = seg(.6, BAJA)
    a = por(paso_bajo(ruido(n), .45), env(n, BAJA, .001, .09))
    b = por(mezclar(tono(n, BAJA, 207), g(tono(n, BAJA, 333), .8), g(tono(n, BAJA, 871), .5)), env(n, BAJA, .001, .14))
    c = por(tono(n, BAJA, lambda t: 90 - 80 * t), env(n, BAJA, .001, .08))
    return normal(mezclar(a, g(b, .6), c, en(.2, g(golpecito(.1, .5, .02), .4), BAJA)), .93), BAJA


def s_grua():
    n = seg(.8, BAJA)
    a = paso_bajo(tono(n, BAJA, lambda t: 118 + 30 * math.sin(TAU * 1.3 * t), forma='sie'), .25)
    b = [R.uniform(-1, 1) * .9 if (i % seg(.09, BAJA)) < 60 else 0 for i in range(n)]
    return normal(por(mezclar(a, b), [min(1, i / 500, (n - i) / 700) for i in range(n)]), .7), BAJA


def s_agua():
    n = seg(.6, BAJA)
    a = por(paso_bajo(ruido(n), .35), env(n, BAJA, .004, .14))
    x = a
    for k in range(5):
        m = seg(.06, BAJA)
        f = R.uniform(300, 700)
        x = mezclar(x, en(.1 + k * .08 + R.uniform(0, .02), g(por(tono(m, BAJA, lambda t: f + 4000 * t), env(m, BAJA, .004, .02)), .3), BAJA))
    return normal(x, .8), BAJA


def s_chapa():
    n = seg(.7, BAJA)
    a = mezclar(*[g(tono(n, BAJA, lambda t, f=f: f * (1 + .02 * math.sin(TAU * 11 * t))), k) for f, k in ((311, 1), (727, .7), (1153, .5), (1777, .35))])
    return normal(mezclar(por(a, env(n, BAJA, .002, .18)), golpecito(.1, .6, .015)), .8), BAJA


def s_risa_banda():
    x = [0]
    for voz, (f0, t0) in enumerate(((760, 0), (980, .05), (640, .11))):
        for k in range(4):
            n = seg(.075, BAJA)
            f = f0 * (1.12 if k % 2 else 1) * (1 - k * .03)
            x = mezclar(x, en(t0 + k * .12 + voz * .006, por(tono(n, BAJA, lambda t: f + 1500 * t, forma='tri'), env(n, BAJA, .008, .035)), BAJA))
    return normal(x, .75), BAJA


def s_olfateo():
    def sniff(d):
        n = seg(d, BAJA)
        return por(paso_bajo(paso_alto(ruido(n), .2), .35), [math.sin(math.pi * i / n) ** 2 for i in range(n)])
    return normal(mezclar(sniff(.14), en(.2, sniff(.11), BAJA), en(.36, sniff(.2), BAJA)), .7), BAJA


def s_apagon():
    n = seg(.8, BAJA)
    a = tono(n, BAJA, lambda t: 40 + 640 * math.exp(-t / .22), forma='tri')
    a = por(a, [min(1, (n - i) / 900) * math.exp(-i / BAJA / .5) for i in range(n)])
    return normal(mezclar(golpecito(.08, .6, .01), en(.03, a, BAJA)), .8), BAJA


def s_silbato():
    n = seg(1.2, BAJA)
    a = mezclar(tono(n, BAJA, lambda t: 880 * (1 + .006 * math.sin(TAU * 6 * t))), g(tono(n, BAJA, 1109), .8), g(paso_alto(ruido(n), .5), .35))
    return normal(por(a, [min(1, i / (BAJA * .09), (n - i) / (BAJA * .15)) for i in range(n)]), .75), BAJA


def s_seleccion():
    n = seg(.07, ALTA)
    return normal(por(mezclar(tono(n, ALTA, 880), g(tono(n, ALTA, 1760), .35)), env(n, ALTA, .003, .022)), .5), ALTA


def s_aceptar():
    return normal(arpegio((659.25, 987.77), .075, .16), .6), ALTA


def s_error():
    n = seg(.28, BAJA)
    a = paso_bajo(tono(n, BAJA, 138, forma='cua'), .35)
    b = paso_bajo(tono(n, BAJA, 146, forma='cua'), .35)
    e = [1 if (i / BAJA) % .14 < .1 else 0 for i in range(n)]
    return normal(por(por(mezclar(a, b), e), env(n, BAJA, .004, .4)), .55), BAJA


def s_alerta():
    def pitido(f):
        n = seg(.11, ALTA)
        return por(mezclar(tono(n, ALTA, f), g(tono(n, ALTA, f * 2), .3)), env(n, ALTA, .004, .12))
    return normal(pitido(988) + [0] * seg(.03, ALTA) + pitido(1319) + [0] * seg(.03, ALTA) + pitido(1568), .7), ALTA


def s_porton():
    n = seg(.75, BAJA)
    motor = paso_bajo(tono(n, BAJA, 62, forma='sie'), .25)
    traqueteo = por(paso_bajo(ruido(n), .4), [.3 + .7 * ((i / BAJA * 17) % 1 < .25) for i in range(n)])
    golpe = [0] * seg(.6, BAJA) + por(mezclar(paso_bajo(ruido(seg(.15, BAJA)), .3), tono(seg(.15, BAJA), BAJA, 74)), env(seg(.15, BAJA), BAJA, .001, .04))
    cuerpo = por(mezclar(motor, traqueteo), [min(1, i / 500) * (1 if i < seg(.62, BAJA) else .1) for i in range(n)])
    return normal(mezclar(cuerpo, g(golpe, 1.6)), .85), BAJA


def s_cerradura():
    def clic(f, t):
        n = seg(t, BAJA)
        return por(mezclar(paso_alto(ruido(n), .5), tono(n, BAJA, f)), env(n, BAJA, .001, t / 5))
    return normal(clic(1900, .035) + [0] * seg(.07, BAJA) + clic(900, .09), .7), BAJA


def s_atrapado():
    # el remate de caricatura: zas, resorte hacia arriba y trombón que se desinfla
    n = seg(.5, BAJA)
    a = por(paso_bajo(ruido(n), .18), env(n, BAJA, .001, .06))
    b = por(tono(n, BAJA, lambda t: 150 - 190 * t), env(n, BAJA, .001, .12))
    c = por(tono(n, BAJA, lambda t: 300 + 1300 * t, forma='tri'), env(n, BAJA, .02, .14))
    m = seg(.55, BAJA)
    d = paso_bajo(tono(m, BAJA, lambda t: 233 - 150 * t + 8 * math.sin(TAU * 7 * t), forma='sie'), .2)
    d = por(d, [min(1, i / 300, (m - i) / 900) for i in range(m)])
    return normal(mezclar(a, b, g(c, .35), en(.34, g(d, 1.1), BAJA)), .9), BAJA


def s_objeto():
    n = seg(.3, ALTA)
    a = por(tono(n, ALTA, 1320), env(n, ALTA, .002, .07))
    b = [0] * seg(.08, ALTA) + por(tono(n, ALTA, 990), env(n, ALTA, .002, .08))
    return normal(mezclar(a, b), .5), ALTA


def s_sirena():
    # bocina «a-u-ga» del Tejón de cartón: un solo toque
    n = seg(.8, BAJA)
    f = lambda t: (230 + 1300 * t) if t < .14 else 410 if t < .4 else 410 - 520 * (t - .4)
    a = paso_bajo(tono(n, BAJA, f, forma='sie'), .45)
    a = [v * (1 + .5 * math.sin(TAU * 47 * i / BAJA)) for i, v in enumerate(a)]
    return normal(por(a, [min(1, i / 200, (n - i) / 1000) for i in range(n)]), .75), BAJA


# ------------------------------------------------------------------ bucles (longitud múltiplo de 28 muestras)
def periodico(n, parciales):
    """parciales: (ciclos en el bucle, amplitud, fase)."""
    return [sum(a * math.sin(TAU * (c * i / n + f)) for c, a, f in parciales) for i in range(n)]


def ruido_en_bucle(n, a, cola=600):
    r = paso_bajo(ruido(n + cola), a)
    x = r[:n]
    for i in range(cola):       # fundido para que el bucle no haga clic
        w = i / cola
        x[i] = r[i] * w + r[n + i] * (1 - w)
    return x


def b_motor():
    n = 28 * 196
    base = periodico(n, [(30, 1.0, 0), (60, .6, .13), (90, .4, .4), (15, .35, .2), (120, .2, .7), (150, .12, .1)])
    r = ruido_en_bucle(n, .15)
    pul = [1 + .25 * math.sin(TAU * 15 * i / n) for i in range(n)]
    return normal(por(mezclar(base, g(r, .5)), pul), .7), BAJA


def b_fuego():
    n = 28 * 395
    x = ruido_en_bucle(n, .09)
    x = [v * (1 + .4 * math.sin(TAU * 4 * i / n) * math.sin(TAU * 2 * i / n)) for i, v in enumerate(x)]
    for _ in range(26):        # chasquidos
        p, a = R.randrange(n - 200), R.uniform(.25, 1.0)
        for i in range(90):
            x[p + i] += R.uniform(-1, 1) * a * math.exp(-i / 14)
    return normal(x, .75), BAJA


def b_ventilador():
    n = 28 * 392
    x = ruido_en_bucle(n, .16)
    x = [v * (.7 + .3 * math.sin(TAU * 13 * i / n)) for i, v in enumerate(x)]
    return normal(mezclar(x, periodico(n, [(94, .09, 0), (188, .04, .3)])), .6), BAJA


def b_cinta():
    n = 28 * 392
    base = periodico(n, [(58, .5, 0), (116, .2, .2)])
    r = ruido_en_bucle(n, .3)
    rod = [r[i] * (.15 + .85 * (((i * 8 / n) % 1) < .18)) for i in range(n)]
    return normal(mezclar(base, rod), .55), BAJA


def b_iman():
    n = 28 * 196
    x = periodico(n, [(30, 1, 0), (60, .5, .1), (240, .18, .2), (241, .18, .6), (90, .25, .4)])
    return normal(por(x, [.75 + .25 * math.sin(TAU * 6 * i / n) for i in range(n)]), .6), BAJA


def b_cohete():
    n = 28 * 395
    x = mezclar(ruido_en_bucle(n, .5), g(ruido_en_bucle(n, .05), 3))
    x = [v * (1 + .25 * math.sin(TAU * 31 * i / n)) for i, v in enumerate(x)]
    return normal(x, .8), BAJA


# ------------------------------------------------------------------ instrumentos
# cada uno: (muestras, frecuencia de muestreo, frecuencia de la nota grabada)
def bucle_de(n, ciclos, parciales, pico, sr=ALTA):
    return normal(periodico(n, [(ciclos * h, a, f) for h, a, f in parciales]), pico), sr, ciclos * sr / n


def cuerda(f, dur, sr, brillo, caida, semilla):
    """Cuerda pulsada (Karplus-Strong) con el periodo afinado por interpolación."""
    r = random.Random(semilla)
    periodo = sr / f - .5
    L = int(periodo)
    frac = periodo - L
    buf = paso_bajo([r.uniform(-1, 1) for _ in range(L + 2)], brillo)
    media = sum(buf) / len(buf)
    buf = [v - media for v in buf]
    out = list(buf)
    for i in range(len(buf), seg(dur, sr)):
        a = out[i - L] * (1 - frac) + out[i - L - 1] * frac
        b = out[i - L - 1] * (1 - frac) + out[i - L - 2] * frac
        out.append((a + b) * .5 * caida)
    return fin_suave(out, sr, .03)


def i_colchon():
    n = 28 * 512
    m = round(220 * n / ALTA)
    par = []
    for h, a in ((1, 1.0), (2, .42), (3, .2), (4, .09)):
        par += [(m * h, a, .11 * h), (m * h + h, a * .6, .57 * h)]
    return normal(periodico(n, par), .5), ALTA, m * ALTA / n


def i_bajo():
    sr, f = BAJA, 110.0
    n = seg(.75, sr)
    cuerpo = por(mezclar(tono(n, sr, f), g(tono(n, sr, 2 * f), .5), g(tono(n, sr, 3 * f), .18)), env(n, sr, .004, .28))
    dedo = por(paso_bajo(ruido(n), .25), env(n, sr, .001, .012))
    return normal(mezclar(cuerpo, g(dedo, .8)), .9), sr, f


def i_pizz():
    f = 330.0
    x = cuerda(f, .42, ALTA, .55, .985, 7)
    n = len(x)
    return normal(por(x, env(n, ALTA, .002, .11)), .85), ALTA, f


def i_clarinete():
    n = 28 * 150                   # un ciclo de vibrato por vuelta: 5,25 Hz
    ciclos = round(330 * n / ALTA)
    out = []
    for i in range(n):
        fase = TAU * (ciclos * i / n + .12 * math.sin(TAU * i / n))
        out.append(math.sin(fase) + .42 * math.sin(3 * fase) + .2 * math.sin(5 * fase) + .09 * math.sin(7 * fase) + .05 * math.sin(2 * fase))
    return normal(out, .6), ALTA, ciclos * ALTA / n


def i_vibra():
    f = 523.25
    n = seg(.95, ALTA)
    x = mezclar(por(tono(n, ALTA, f), env(n, ALTA, .002, .36)), g(por(tono(n, ALTA, f * 3.99), env(n, ALTA, .002, .06)), .25))
    x = [v * (.82 + .18 * math.sin(TAU * 5.6 * i / ALTA)) for i, v in enumerate(x)]
    return normal(fin_suave(x, ALTA, .1), .75), ALTA, f


def i_piano():
    f = 261.63
    n = seg(.7, ALTA)
    a = [math.sin(TAU * f * i / ALTA + 1.4 * math.exp(-i / ALTA / .12) * math.sin(TAU * f * i / ALTA)) for i in range(n)]
    return normal(fin_suave(por(a, env(n, ALTA, .003, .28)), ALTA, .08), .7), ALTA, f


def i_tuba():
    n = 28 * 150
    ciclos = round(110 * n / ALTA)
    return normal(periodico(n, [(ciclos, 1, 0), (ciclos * 2, .62, .05), (ciclos * 3, .34, .1), (ciclos * 4, .18, .2), (ciclos * 5, .09, .3)]), .7), ALTA, ciclos * ALTA / n


def i_banjo():
    f = 293.66
    x = cuerda(f, .55, ALTA, .95, .993, 11)
    n = len(x)
    x = paso_alto(x, .12)
    return normal(por(x, env(n, ALTA, .001, .2)), .8), ALTA, f


def i_silbido():
    n = 28 * 150
    ciclos = round(880 * n / ALTA)
    aire = paso_alto(ruido_en_bucle(n, .4, 200), .3)
    out = []
    for i in range(n):
        fase = TAU * (ciclos * i / n + .55 * math.sin(TAU * i / n))
        out.append(math.sin(fase) + .08 * math.sin(2 * fase) + .07 * aire[i])
    return normal(out, .55), ALTA, ciclos * ALTA / n


def metal(f, dur, parciales, caida, ataque_ruido):
    n = seg(dur, ALTA)
    x = mezclar(*[g(por(tono(n, ALTA, f * m), env(n, ALTA, .001, caida * d)), a) for m, a, d in parciales])
    x = mezclar(x, g(por(paso_alto(ruido(n), .4), env(n, ALTA, .001, .006)), ataque_ruido))
    return normal(fin_suave(x, ALTA, .03), .75), ALTA, f


def i_yunque():
    return metal(440.0, .3, ((1, .5, .6), (2.76, 1, 1), (5.4, .6, .5), (8.9, .3, .3)), .09, .8)


def i_tubo():
    return metal(392.0, .45, ((1, 1, 1), (2.32, .35, .5), (3.9, .2, .3)), .14, .5)


def i_trompeta():
    n = 28 * 150
    ciclos = round(392 * n / ALTA)
    out = []
    for i in range(n):
        fase = TAU * (ciclos * i / n + .09 * math.sin(TAU * i / n))
        out.append(sum(a * math.sin(h * fase) for h, a in ((1, .55), (2, .8), (3, 1.0), (4, .62), (5, .36), (6, .2), (7, .11))))
    return normal(out, .6), ALTA, ciclos * ALTA / n


def i_campana():
    f = 523.25
    n = seg(.9, ALTA)
    x = mezclar(por(tono(n, ALTA, f), env(n, ALTA, .002, .30)), g(por(tono(n, ALTA, f * 2.001), env(n, ALTA, .002, .16)), .45),
                g(por(tono(n, ALTA, f * 3.01), env(n, ALTA, .002, .09)), .2))
    return normal(x, .7), ALTA, f


def i_bombo():
    n = seg(.2, BAJA)
    x = por(tono(n, BAJA, lambda t: 48 + 110 * math.exp(-t / .025)), env(n, BAJA, .001, .065))
    return normal(x, .95), BAJA, 261.63


def i_caja():
    n = seg(.16, ALTA)
    x = mezclar(por(paso_alto(ruido(n), .25), env(n, ALTA, .001, .04)), g(por(tono(n, ALTA, 185), env(n, ALTA, .001, .03)), .5))
    return normal(x, .7), ALTA, 261.63


def i_plato():
    n = seg(.07, ALTA)
    return normal(por(paso_alto(ruido(n), .75), env(n, ALTA, .001, .016)), .45), ALTA, 261.63


def i_madera():
    n = seg(.09, ALTA)
    x = mezclar(tono(n, ALTA, 523.25), g(tono(n, ALTA, 1420), .5))
    return normal(por(x, env(n, ALTA, .001, .016)), .7), ALTA, 523.25


def i_escobilla():
    n = seg(.13, ALTA)
    return normal(por(paso_bajo(paso_alto(ruido(n), .4), .6), env(n, ALTA, .025, .035)), .5), ALTA, 261.63


EFECTOS = [(n[2:].upper(), globals()[n]) for n in (
    's_paso s_seleccion s_aceptar s_error s_alerta s_porton s_cerradura s_atrapado s_objeto s_sirena '
    's_paso_pasto s_paso_grava s_paso_lamina s_paso_madera s_paso_goma s_salto s_aterriza s_trepa s_cajon s_galleta '
    's_mordisco s_chillido s_risita s_ronquido s_grunido s_silbido_vuelo s_golpe s_resorte s_placa s_puerta s_palanca '
    's_credencial s_punto s_despertador s_vapor s_globo s_choque s_grua s_agua s_chapa s_risa_banda s_olfateo '
    's_apagon s_silbato').split()]
BUCLES = [('MOTOR', b_motor), ('FUEGO', b_fuego), ('VENTILADOR', b_ventilador), ('CINTA', b_cinta), ('IMAN', b_iman),
          ('COHETE', b_cohete)]
# instrumento: (nombre, generador, en bucle, ataque SPU, liberación SPU, con eco)
INSTRUMENTOS = [('COLCHON', i_colchon, True, 0x34, 0x0d, 0), ('BAJO', i_bajo, False, 0x00, 0x09, 0), ('PIZZ', i_pizz, False, 0x00, 0x09, 0),
                ('CLARINETE', i_clarinete, True, 0x1c, 0x08, 0), ('VIBRA', i_vibra, False, 0x00, 0x0c, 1), ('PIANO', i_piano, False, 0x00, 0x0a, 0),
                ('TUBA', i_tuba, True, 0x14, 0x08, 0), ('BANJO', i_banjo, False, 0x00, 0x09, 0), ('SILBIDO', i_silbido, True, 0x20, 0x08, 1),
                ('YUNQUE', i_yunque, False, 0x00, 0x0a, 0), ('TUBO', i_tubo, False, 0x00, 0x0a, 0), ('TROMPETA', i_trompeta, True, 0x14, 0x07, 0),
                ('CAMPANA', i_campana, False, 0x00, 0x0c, 1), ('BOMBO', i_bombo, False, 0x00, 0x0a, 0), ('CAJA', i_caja, False, 0x00, 0x0a, 0),
                ('PLATO', i_plato, False, 0x00, 0x08, 0), ('MADERA', i_madera, False, 0x00, 0x08, 0), ('ESCOBILLA', i_escobilla, False, 0x00, 0x08, 0)]
I = {n: k for k, (n, *_) in enumerate(INSTRUMENTOS)}

# ------------------------------------------------------------------ ADPCM
FILTROS = [(0, 0), (60, 0), (115, -52), (98, -55), (122, -60)]


def codificar_bloque(m, h1, h2, filtros):
    mejor = None
    for f in filtros:
        k0, k1 = FILTROS[f]
        # cuánto hace falta corregir con este filtro, usando la señal original como historia
        a, b, pico = h1, h2, 1
        for v in m:
            d = abs(v - ((a * k0 + b * k1 + 32) >> 6))
            pico = max(pico, d)
            a, b = v, a
        s = 12
        while s > 0 and pico > (7 << (12 - s)):
            s -= 1
        for desp in {s, max(0, s - 1)}:
            a, b, err, nib, dec = h1, h2, 0, [], []
            paso = 1 << (12 - desp)
            for v in m:
                pred = (a * k0 + b * k1 + 32) >> 6
                q = max(-8, min(7, (v - pred + paso // 2) // paso))
                r = max(-32768, min(32767, pred + q * paso))
                err += (v - r) ** 2
                nib.append(q & 15); dec.append(r)
                a, b = r, a
            if mejor is None or err < mejor[0]:
                mejor = (err, f, desp, nib, dec, a, b)
    return mejor


def codificar(x, bucle):
    pcm = [max(-32767, min(32767, int(v * 32000))) for v in x]
    if len(pcm) % 28:
        assert not bucle, 'un bucle debe medir múltiplo de 28'
        pcm += [0] * (28 - len(pcm) % 28)
    n = len(pcm) // 28
    out = bytearray()
    dec, h1, h2, err = [], 0, 0, 0
    for i in range(n):
        e, f, s, nib, d, h1, h2 = codificar_bloque(pcm[i * 28:(i + 1) * 28], h1, h2, (0,) if i == 0 else range(5))
        flags = 0
        if bucle:
            flags = (4 if i == 0 else 0) | (3 if i == n - 1 else 0)
            if i != 0 and i != n - 1:
                flags = 2
        elif i == n - 1:
            flags = 1
        out += bytes([f << 4 | s, flags]) + bytes(nib[k] | nib[k + 1] << 4 for k in range(0, 28, 2))
        dec += d
        err += e
    senal = sum(v * v for v in pcm) or 1
    return bytes(out), dec, 10 * math.log10(senal / max(1, err))


# ------------------------------------------------------------------ mezcla en el PC: imita al secuenciador
MZ = 22050


def mezcla_tema(t, muestras, bases, tension, vueltas_pasos):
    """tension(paso) -> 0..2. Devuelve la señal a 22050 Hz y los comienzos de cada paso."""
    total = vueltas_pasos
    inicios, pos = [], 0.0
    for p in range(total):
        inicios.append(int(pos))
        c = t.cpp * (t.acelera if tension(p) == 2 else 1)
        pos += c * MZ / 60
    largo = int(pos)
    mez = [0.0] * largo
    cache = {}
    por_paso = {}
    for e in t.ev:
        por_paso.setdefault(e[0], []).append(e)

    def trozo(inst, altura, dur_m):
        k = (inst, altura, dur_m)
        if k not in cache:
            nombre, _, en_bucle, ataque, _, _ = INSTRUMENTOS[I[inst]]
            dec, sr = muestras[nombre]
            f = 440 * 2 ** ((altura - 69) / 12)
            paso = min(0x3fff, round(f / bases[nombre] * sr / 44100 * 4096)) / 4096 * 44100 / MZ
            rel = int(.05 * MZ)
            atq = int((.18 if ataque > 0x20 else .06 if ataque > 0x10 else .004) * MZ)
            out, x, n = [], 0.0, len(dec)
            for i in range(dur_m + rel):
                if x >= n:
                    if not en_bucle:
                        break
                    x -= n
                ev = i / atq if i < atq else 1.0
                if i >= dur_m:
                    ev *= 1 - (i - dur_m) / rel
                out.append(dec[int(x)] / 32768 * ev)
                x += paso
            cache[k] = out
        return cache[k]

    def poner(ini, seg_, gan):
        if ini >= largo:
            ini -= largo          # la cola del final suena sobre el principio: así cierra el bucle
        fin = ini + len(seg_)
        if fin <= largo:
            mez[ini:fin] = [a + b * gan for a, b in zip(mez[ini:fin], seg_)]
        else:
            k = largo - ini
            mez[ini:] = [a + b * gan for a, b in zip(mez[ini:], seg_)]
            if t.bucle:
                m = min(len(seg_) - k, largo)
                mez[:m] = [a + b * gan for a, b in zip(mez[:m], seg_[k:k + m])]

    gan = [256 if m >> tension(0) & 1 else 0 for m in range(8)]
    for p in range(total):
        te = tension(p)
        for m in range(8):
            obj = 256 if m >> te & 1 else 0
            gan[m] += max(-64, min(64, obj - gan[m]))
        for _, inst, altura, vol, dur, capa in por_paso.get(p % t.pasos, ()):
            v = vol * gan[capa] / 256
            if v < 1:
                continue
            fin = min(p + dur + 1, total - 1)
            dur_m = max(1, inicios[fin] - inicios[p]) if fin > p else int((dur + 1) * t.cpp * MZ / 60)
            s = trozo(inst, altura, dur_m)
            poner(inicios[p], s, v / VOL_DIVISOR)
            if INSTRUMENTOS[I[inst]][5] and p + 3 < total:
                poner(inicios[p + 3], trozo(inst, altura, int(3 * t.cpp * MZ / 60)), v * 9 / 32 / VOL_DIVISOR)
    return mez, inicios


def voces_maximas(t):
    """Cuántas voces de música pide el tema como mucho, por tensión (las notas quedan un paso de más)."""
    peor = []
    for te in range(3):
        n = [0] * t.pasos
        for p, _, _, _, dur, capa in t.ev:
            if capa >> te & 1:
                for k in range(p, p + dur):
                    n[k % t.pasos] += 1
        peor.append(max(n))
    return peor


def wav(ruta, x, sr):
    with wave.open(ruta, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes(struct.pack(f'<{len(x)}h', *(max(-32768, min(32767, int(v * 32767))) for v in x)))


def revisar(x, bucle, sr=MZ):
    pico = max(abs(v) for v in x)
    rms = math.sqrt(sum(v * v for v in x) / len(x))
    # silencio más largo (ventanas de 50 ms por debajo de -48 dB)
    v = sr // 20
    mudo = peor = 0
    for i in range(0, len(x) - v, v):
        quieto = math.sqrt(sum(a * a for a in x[i:i + v]) / v) < .004
        mudo = mudo + 1 if quieto else 0
        peor = max(peor, mudo)
    salto = abs(x[0] - x[-1]) if bucle else 0
    saltos = sorted(abs(x[i + 1] - x[i]) for i in range(0, len(x) - 1, 7))
    return pico, rms, peor * .05, salto, saltos[int(len(saltos) * .999)], sum(1 for a in x if abs(a) >= .999)


def render(tarea):
    nombre, cual, muestras, bases = tarea
    t = dict((n, f) for n, f, _ in musica.TEMAS)[nombre]()
    carpeta = OBRA + '/audio'
    if cual == 'recorrido':        # calma, sospecha, persecución y calma, 8 compases cada una
        orden = (0, 1, 2, 0)
        tension = lambda p: orden[(p // (8 * t.compas)) % 4]
    else:
        te = {'calma': 0, 'sospecha': 1, 'persecucion': 2, '': 0}[cual]
        tension = lambda p: te
    x, _ = mezcla_tema(t, muestras, bases, tension, t.pasos)
    wav(f'{carpeta}/tema_{nombre.lower()}{"_" + cual if cual else ""}.wav', x, MZ)
    return nombre, cual, len(x) / MZ, revisar(x, t.bucle)


def audio(muestras, bases, orden_efectos):
    import concurrent.futures
    carpeta = OBRA + '/audio'
    os.makedirs(carpeta, exist_ok=True)
    informe, malas = [], []
    tareas = []
    for nombre, f, capas in musica.TEMAS:
        for cual in (('calma', 'sospecha', 'persecucion', 'recorrido') if capas else ('',)):
            tareas.append((nombre, cual, muestras, bases))
    with concurrent.futures.ProcessPoolExecutor() as ex:
        hechos = list(ex.map(render, tareas))
    for nombre, cual, dur, (pico, rms, mudo, salto, tipico, clip) in hechos:
        t = dict((n, f) for n, f, _ in musica.TEMAS)[nombre]()
        informe.append(f'tema {nombre:10s} {cual:12s} {dur:5.1f} s  pico {pico:.2f}  eficaz {rms:.3f}  silencio más largo {mudo:.2f} s'
                       f'  salto del bucle {salto:.3f} (típico fuerte {tipico:.3f})  muestras saturadas {clip}')
        if clip or pico > .98:
            malas.append(f'{nombre} {cual}: satura')
        if rms < .03:
            malas.append(f'{nombre} {cual}: casi no suena')
        if t.bucle and (mudo > .6 or salto > max(.08, tipico * 2)):
            malas.append(f'{nombre} {cual}: silencio {mudo:.2f} s o bucle con salto {salto:.3f}')
        if t.bucle and cual != 'persecucion' and dur < 45:
            malas.append(f'{nombre} {cual}: el bucle dura {dur:.1f} s')
    # cada capa suena: notas propias de cada tensión y diferencia real entre las mezclas
    for nombre, f, capas in musica.TEMAS:
        t = f()
        v = voces_maximas(t)
        cuenta = {c: sum(1 for e in t.ev if e[5] == c) for c in sorted({e[5] for e in t.ev})}
        informe.append(f'notas {nombre:10s} {len(t.ev):5d}  por máscara {cuenta}  voces a la vez (calma, sospecha, persecución) {v}')
        if max(v if capas else v[:1]) > VOCES_MUSICA:
            malas.append(f'{nombre}: pide {max(v)} voces y hay {VOCES_MUSICA}')
        if capas:
            for bit, quien in ((1, 'calma'), (2, 'sospecha'), (4, 'persecución')):
                propias = sum(1 for e in t.ev if e[5] & bit and e[5] != 7)
                if propias < 40:
                    malas.append(f'{nombre}: la capa {quien} tiene solo {propias} notas')
    # hoja de efectos: todos seguidos, con su minuto:segundo
    hoja, lista, pos = [], [], 0.0
    for nombre in orden_efectos:
        dec, sr = muestras[nombre]
        x = [v / 32768 for v in dec]
        if nombre in dict(BUCLES):
            x = x * max(1, int(1.5 * sr / len(x)))
        if sr != MZ:
            x = [x[int(i * sr / MZ)] for i in range(int(len(x) * MZ / sr))]
        pico, rms = max(abs(v) for v in x), math.sqrt(sum(v * v for v in x) / len(x))
        lista.append(f'{int(pos) // 60}:{pos % 60:04.1f}  {nombre:14s} {len(x) / MZ:4.2f} s  pico {pico:.2f}  eficaz {rms:.3f}')
        if pico > .99 or rms < .02:
            malas.append(f'efecto {nombre}: pico {pico:.2f} eficaz {rms:.3f}')
        if nombre in dict(BUCLES):
            d = [abs(dec[i + 1] - dec[i]) for i in range(len(dec) - 1)]
            salto = abs(dec[0] - dec[-1])
            informe.append(f'bucle {nombre:10s} salto al cerrar {salto} (mayor entre muestras vecinas {max(d)})')
            if salto > max(d) * 1.2:
                malas.append(f'bucle {nombre}: salto {salto}')
        hoja += x + [0.0] * int(.45 * MZ)
        pos = len(hoja) / MZ
    wav(carpeta + '/efectos.wav', hoja, MZ)
    open(carpeta + '/efectos.txt', 'w', encoding='utf-8').write('\n'.join(lista) + '\n')
    informe.append('PROBLEMAS: ' + ('; '.join(malas) if malas else 'ninguno'))
    open(carpeta + '/informe.txt', 'w', encoding='utf-8').write('\n'.join(informe) + '\n')
    print('\n'.join(informe))


def generar(con_audio):
    blob = bytearray()
    tabla = []
    muestras, bases = {}, {}
    informe = []

    def agregar(nombre, x, sr, bucle, base=0):
        datos, dec, snr = codificar(x, bucle)
        tabla.append((nombre, len(blob), len(datos), sr, base))
        blob.extend(datos)
        if not bucle:
            blob.extend(bytes([0, 7]) + bytes(14))   # bloque mudo en bucle: el canal queda quieto al terminar
        muestras[nombre] = (dec, sr)
        informe.append(f'{nombre:14s} {len(datos):6d} B  relación señal/error {snr:4.1f} dB  pico {max(abs(v) for v in dec) / 32768:.2f}')
    for nombre, f in EFECTOS:
        x, sr = f()
        agregar(nombre, x, sr, False)
    for nombre, f in BUCLES:
        x, sr = f()
        agregar(nombre, x, sr, True)
    for nombre, f, bucle, _, _, _ in INSTRUMENTOS:
        x, sr, base = f()
        bases[nombre] = base
        agregar(nombre, x, sr, bucle, base)
    while len(blob) % 64:
        blob.append(0)
    assert len(blob) <= SPU_BUDGET, f'el sonido ocupa {len(blob)} bytes y el presupuesto es {SPU_BUDGET}'

    assert len(INSTRUMENTOS) <= 32
    temas = [(n, f(), c) for n, f, c in musica.TEMAS]
    h = '#pragma once\n#include <stdint.h>\n'
    h += 'enum {' + ','.join('SFX_' + t[0] for t in tabla[:len(EFECTOS) + len(BUCLES)]) + ',' + \
         ','.join('INS_' + i[0] for i in INSTRUMENTOS) + ',MUESTRAS_TOTAL};\n'
    h += f'#define INS_PRIMERO INS_{INSTRUMENTOS[0][0]}\n#define INSTRUMENTOS_TOTAL {len(INSTRUMENTOS)}\n'
    h += 'typedef struct { uint32_t desplazamiento; uint16_t paso_spu; } Muestra;\n'
    h += 'typedef struct { uint16_t adsr1, adsr2; uint32_t paso_por_hz; uint8_t eco; } Instrumento;\n'
    h += 'typedef struct { uint16_t paso; uint8_t timbre, nota, volumen, duracion; } Nota;   // timbre: instrumento | capa << 5\n'
    h += 'typedef struct { const Nota *notas; uint16_t cantidad, pasos, cuadros_x256, acelera_x256; uint8_t bucle; } Tema;\n'
    h += 'enum {' + ','.join('TEMA_' + t[0] for t in temas) + ',TEMAS_TOTAL};\n'
    h += f'#define SONIDO_BYTES {len(blob)}\n'
    h += '// Sin const: ya cargados en el SPU, su memoria pasa a ser el búfer de dibujo (video.c).\nextern uint32_t sonido_datos[];\nextern const Muestra muestras[MUESTRAS_TOTAL];\n'
    h += 'extern const Instrumento instrumentos[INSTRUMENTOS_TOTAL];\nextern const Tema temas[TEMAS_TOTAL];\n'
    h += 'extern const uint32_t paso_nota[128];\n'
    guardar('sonidos.h', h)
    c = '#include "sonidos.h"\n'
    c += matriz('uint32_t', 'sonido_datos', list(struct.unpack(f'<{len(blob) // 4}I', bytes(blob))), 8, True).replace('const uint32_t', 'uint32_t', 1)
    c += 'const Muestra muestras[MUESTRAS_TOTAL] = {\n' + ''.join('{%d,%d},\n' % (off, round(sr / 44100 * 4096)) for _, off, _, sr, _ in tabla) + '};\n'
    c += 'const Instrumento instrumentos[INSTRUMENTOS_TOTAL] = {\n'
    for nombre, _, _, atq, rel, eco in INSTRUMENTOS:
        sr = muestras[nombre][1]
        # paso_spu = hz * paso_por_hz >> 16
        c += '{0x%04x,0x%04x,%d,%d},\n' % (atq << 8 | 0x0f, 0x1fc0 | rel, round(sr / 44100 * 4096 / bases[nombre] * 65536), eco)
    c += '};\n'
    c += matriz('uint32_t', 'paso_nota', [round(440 * 2 ** ((m - 69) / 12) * 16) for m in range(128)])   # Hz*16
    for nombre, t, _ in temas:
        ev = sorted(t.ev, key=lambda e: e[0])
        for e in ev:
            assert e[0] < t.pasos and 0 <= e[3] < 128, (nombre, e)
        c += f'static const Nota notas_{nombre.lower()}[] = {{\n'
        c += ''.join('{%d,%d,%d,%d,%d},\n' % (p, I[i] | m << 5, a, v, d) for p, i, a, v, d, m in ev) + '};\n'
    c += 'const Tema temas[TEMAS_TOTAL] = {\n'
    for nombre, t, _ in temas:
        c += '{notas_%s,%d,%d,%d,%d,%d},\n' % (nombre.lower(), len(t.ev), t.pasos, round(t.cpp * 256), round(t.acelera * 256), int(t.bucle))
    c += '};\n'
    guardar('sonidos.c', c)

    # afinación: lo que dará el SPU al pedir un la de 440 Hz
    for nombre in ('COLCHON', 'BAJO', 'PIZZ', 'CLARINETE', 'VIBRA', 'PIANO', 'TUBA', 'BANJO', 'SILBIDO', 'TUBO', 'TROMPETA', 'CAMPANA'):
        dec, sr = muestras[nombre]
        pitch = round(440 / bases[nombre] * sr / 44100 * 4096)
        real = bases[nombre] * pitch / 4096 * 44100 / sr
        x = (dec * 60)[:8000]
        esperado = sr / bases[nombre]
        lags = range(int(esperado * .9), int(esperado * 1.1) + 2)
        mejor = max(lags, key=lambda L: sum(x[i] * x[i + L] for i in range(1000, 3000)))
        informe.append(f'afinación {nombre:10s} pedido 440 Hz, el SPU dará {real:.2f} Hz; periodo medido {mejor} muestras (teórico {esperado:.1f})')
    notas = sum(len(t.ev) for _, t, _ in temas)
    informe.append(f'datos de sonido: {len(blob)} bytes (presupuesto {SPU_BUDGET}); {notas} notas de música ({notas * 6 // 1024} KB)')
    open(OBRA + '/sonidos_informe.txt', 'w', encoding='utf-8').write('\n'.join(informe))
    print('\n'.join(informe if con_audio else informe[-1:]))
    if con_audio:
        audio(muestras, bases, [n for n, _ in EFECTOS + BUCLES])


if __name__ == '__main__':
    generar('--audio' in sys.argv[1:])
