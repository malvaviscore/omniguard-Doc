"""Sonidos y música originales: sintetiza las muestras, las codifica en ADPCM del SPU (con sus bucles),
escribe los temas del secuenciador y mezcla cada uno a WAV (con las muestras ya decodificadas) para comprobar
que no haya silencios, saturación ni desafinación."""
import math, random, struct, wave
from comun_gen import *

R = random.Random(1234)
TAU = 2 * math.pi


def seg(t, sr):
    return int(t * sr)


def ruido_blanco(n):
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


def normal(x, pico):
    m = max(abs(v) for v in x) or 1
    return [v / m * pico for v in x]


# ---------- efectos ----------
def s_paso():
    sr = 11025; n = seg(.11, sr)
    a = por(paso_bajo(ruido_blanco(n), .22), env(n, sr, .002, .022))
    b = por(tono(n, sr, lambda t: 110 - 500 * t), env(n, sr, .002, .018))
    return normal(mezclar(a, [v * .5 for v in b]), .8), sr


def s_seleccion():
    sr = 22050; n = seg(.07, sr)
    return normal(por(mezclar(tono(n, sr, 880), [v * .35 for v in tono(n, sr, 1760)]), env(n, sr, .003, .022)), .55), sr


def s_aceptar():
    sr = 22050; n = seg(.11, sr)
    a = por(tono(n, sr, 659.25, forma='tri'), env(n, sr, .003, .05))
    b = [0] * seg(.075, sr) + por(tono(seg(.2, sr), sr, 987.77, forma='tri'), env(seg(.2, sr), sr, .003, .07))
    return normal(mezclar(a, b), .65), sr


def s_error():
    sr = 11025; n = seg(.28, sr)
    a = paso_bajo(tono(n, sr, 138, forma='cua'), .35)
    b = paso_bajo(tono(n, sr, 146, forma='cua'), .35)
    e = [1 if (i / sr) % .14 < .1 else 0 for i in range(n)]
    return normal(por(por(mezclar(a, b), e), env(n, sr, .004, .4)), .6), sr


def s_alerta():
    sr = 22050
    def pitido(f):
        n = seg(.13, sr)
        return por(mezclar(tono(n, sr, f), [v * .3 for v in tono(n, sr, f * 2)]), env(n, sr, .004, .12))
    return normal(pitido(988) + [0] * seg(.04, sr) + pitido(740) + [0] * seg(.04, sr) + pitido(988), .7), sr


def s_porton():
    sr = 11025; n = seg(.75, sr)
    motor = paso_bajo(tono(n, sr, 62, forma='sie'), .25)
    traqueteo = por(paso_bajo(ruido_blanco(n), .4), [.3 + .7 * ((i / sr * 17) % 1 < .25) for i in range(n)])
    golpe = [0] * seg(.6, sr) + por(mezclar(paso_bajo(ruido_blanco(seg(.15, sr)), .3), tono(seg(.15, sr), sr, 74)), env(seg(.15, sr), sr, .001, .04))
    cuerpo = por(mezclar(motor, traqueteo), [min(1, i / 500) * (1 if i < seg(.62, sr) else .1) for i in range(n)])
    return normal(mezclar(cuerpo, [v * 1.6 for v in golpe]), .85), sr


def s_cerradura():
    sr = 22050
    def clic(f, t):
        n = seg(t, sr)
        return por(mezclar(paso_alto(ruido_blanco(n), .5), tono(n, sr, f)), env(n, sr, .001, t / 5))
    return normal(clic(1900, .035) + [0] * seg(.07, sr) + clic(900, .09), .7), sr


def s_atrapado():
    sr = 11025; n = seg(.5, sr)
    a = por(paso_bajo(ruido_blanco(n), .18), env(n, sr, .001, .06))
    b = por(tono(n, sr, lambda t: 150 - 190 * t), env(n, sr, .001, .12))
    c = por(tono(n, sr, lambda t: 420 + 500 * min(t, .2)), env(n, sr, .02, .09))
    return normal(mezclar(a, b, [v * .3 for v in c]), .9), sr


def s_objeto():
    sr = 22050; n = seg(.35, sr)
    a = por(tono(n, sr, 1320), env(n, sr, .002, .08))
    b = [0] * seg(.09, sr) + por(tono(n, sr, 990), env(n, sr, .002, .09))
    return normal(mezclar(a, b), .55), sr


# ---------- bucles (longitud múltiplo de 28 muestras) ----------
def periodico(n, parciales):
    """parciales: (ciclos en el bucle, amplitud, fase)."""
    return [sum(a * math.sin(TAU * (c * i / n + f)) for c, a, f in parciales) for i in range(n)]


def b_sirena():
    sr = 11025; n = 28 * 472   # ~1.2 s: sube y baja
    out, p = [], 0.0
    ciclos = 0.0
    fs = [640 - 260 * math.cos(TAU * i / n) for i in range(n)]
    k = round(sum(fs) / sr) / (sum(fs) / sr)
    for f in fs:
        ciclos += f * k / sr
        out.append(math.sin(TAU * ciclos) + .3 * math.sin(TAU * 2 * ciclos))
    return normal(out, .6), sr


def b_motor():
    sr = 11025; n = 28 * 196
    base = periodico(n, [(30, 1.0, 0), (60, .6, .13), (90, .4, .4), (15, .35, .2), (120, .2, .7), (150, .12, .1)])
    r = paso_bajo(ruido_blanco(n), .15)
    pul = [1 + .25 * math.sin(TAU * 15 * i / n) for i in range(n)]
    return normal(por(mezclar(base, [v * .5 for v in r]), pul), .7), sr


def b_fuego():
    sr = 11025; n = 28 * 790
    r = paso_bajo(ruido_blanco(n + 600), .09)
    x = r[:n]
    for i in range(600):       # fundido para que el bucle no haga clic
        w = i / 600
        x[i] = r[i] * w + r[n + i] * (1 - w)
    x = [v * (1 + .4 * math.sin(TAU * 7 * i / n) * math.sin(TAU * 3 * i / n)) for i, v in enumerate(x)]
    for _ in range(46):        # chasquidos
        p, a = R.randrange(n - 200), R.uniform(.25, 1.0)
        for i in range(90):
            x[p + i] += R.uniform(-1, 1) * a * math.exp(-i / 14)
    return normal(x, .75), sr


def i_colchon():
    sr = 22050; n = 28 * 512
    m = round(220 * n / sr)
    par = []
    for h, a in ((1, 1.0), (2, .42), (3, .2), (4, .09)):
        par += [(m * h, a, .11 * h), (m * h + h, a * .6, .57 * h)]
    return normal(periodico(n, par), .55), sr, m * sr / n


def i_bajo():
    sr = 22050; n = 28 * 8
    m = 1
    return normal(periodico(n, [(m, 1.0, 0), (2 * m, .45, .2), (3 * m, .2, .1), (4 * m, .1, .3)]), .75), sr, m * sr / n


def i_campana():
    sr = 22050; n = seg(.9, sr); f = 523.25
    x = mezclar(por(tono(n, sr, f), env(n, sr, .002, .30)), [v * .45 for v in por(tono(n, sr, f * 2.001), env(n, sr, .002, .16))],
                [v * .2 for v in por(tono(n, sr, f * 3.01), env(n, sr, .002, .09))])
    return normal(x, .7), sr, f


def i_solista():
    sr = 22050; n = 28 * 16
    m = 4
    return normal(periodico(n, [(m, 1.0, 0), (3 * m, .33, 0), (5 * m, .18, 0), (7 * m, .09, 0), (2 * m, .12, .25)]), .5), sr, m * sr / n


def i_bombo():
    sr = 11025; n = seg(.22, sr)
    x = por(tono(n, sr, lambda t: 48 + 110 * math.exp(-t / .025)), env(n, sr, .001, .07))
    return normal(x, .95), sr, 261.63


def i_caja():
    sr = 22050; n = seg(.18, sr)
    x = mezclar(por(paso_alto(ruido_blanco(n), .25), env(n, sr, .001, .045)), [v * .5 for v in por(tono(n, sr, 185), env(n, sr, .001, .03))])
    return normal(x, .7), sr, 261.63


def i_plato():
    sr = 22050; n = seg(.07, sr)
    return normal(por(paso_alto(ruido_blanco(n), .75), env(n, sr, .001, .016)), .45), sr, 261.63


EFECTOS = [('PASO', s_paso), ('SELECCION', s_seleccion), ('ACEPTAR', s_aceptar), ('ERROR', s_error), ('ALERTA', s_alerta),
           ('PORTON', s_porton), ('CERRADURA', s_cerradura), ('ATRAPADO', s_atrapado), ('OBJETO', s_objeto)]
BUCLES = [('SIRENA', b_sirena), ('MOTOR', b_motor), ('FUEGO', b_fuego)]
# instrumento: (nombre, generador, en bucle, ataque SPU, liberación SPU)
INSTRUMENTOS = [('COLCHON', i_colchon, True, 0x34, 0x2e), ('BAJO', i_bajo, True, 0x00, 0x08), ('CAMPANA', i_campana, False, 0x00, 0x0c),
                ('SOLISTA', i_solista, True, 0x18, 0x0a), ('BOMBO', i_bombo, False, 0x00, 0x0a), ('CAJA', i_caja, False, 0x00, 0x0a),
                ('PLATO', i_plato, False, 0x00, 0x08)]

# ---------- ADPCM ----------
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


# ---------- temas ----------
NOMBRES = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}


def nota(s):
    base = NOMBRES[s[0]]
    i = 1
    if s[i] == '#':
        base += 1; i += 1
    elif s[i] == 'b':
        base -= 1; i += 1
    return 12 * (int(s[i:]) + 1) + base


I = {n: k for k, (n, *_) in enumerate(INSTRUMENTOS)}


def tema_consola():
    ev = []
    acordes = [('A2', ('A3', 'C4', 'E4')), ('F2', ('A3', 'C4', 'F4')), ('C3', ('G3', 'C4', 'E4')), ('G2', ('G3', 'B3', 'D4'))]
    for vuelta in range(2):
        for c, (bajo, ac) in enumerate(acordes):
            p = (vuelta * 4 + c) * 16
            ev.append((p, 'BAJO', bajo, 34, 14))
            for n in ac:
                ev.append((p, 'COLCHON', n, 20, 15))
            alto = [ac[0][:-1] + str(int(ac[0][-1]) + 1), ac[2][:-1] + str(int(ac[2][-1]) + 1), ac[1][:-1] + str(int(ac[1][-1]) + 1)]
            patron = [(2, 0), (6, 1), (10, 2), (13, 1)] if vuelta == 0 else [(0, 2), (4, 1), (7, 0), (10, 1), (13, 2)]
            for d, k in patron:
                ev.append((p + d, 'CAMPANA', alto[k], 24, 3))
    return ev, 128, 10.0


def tema_tension():
    ev = []
    for compas in range(8):
        p = compas * 16
        raiz = ('D2', 'D2', 'D2', 'D#2', 'D2', 'D2', 'F2', 'D#2')[compas]
        for k in range(0, 16, 4):
            ev.append((p + k, 'BAJO', raiz, 46 if k == 0 else 32, 2))
        ev.append((p + 3, 'BAJO', raiz, 22, 1))
        if compas % 2 == 0:
            ev.append((p, 'COLCHON', 'D3', 16, 30))
            ev.append((p, 'COLCHON', 'A3', 12, 30))
        for k in range(2, 16, 4):
            ev.append((p + k, 'PLATO', 'C4', 14, 1))
        if compas in (1, 5):
            for d, n in ((4, 'A4'), (7, 'A#4'), (10, 'A4')):
                ev.append((p + d, 'CAMPANA', n, 22, 3))
        if compas in (3, 7):
            for d, n in ((8, 'F4'), (11, 'E4'), (14, 'D#4')):
                ev.append((p + d, 'CAMPANA', n, 20, 3))
    return ev, 128, 9.0


def tema_persecucion():
    ev = []
    lineas = ['D2', 'D2', 'A#1', 'C2', 'D2', 'D2', 'F2', 'E2']
    melodia = {1: [(0, 'D4', 3), (3, 'F4', 3), (6, 'A4', 4), (12, 'G4', 4)], 3: [(0, 'G4', 4), (4, 'F4', 2), (6, 'E4', 6)],
               5: [(0, 'A4', 3), (3, 'C5', 3), (6, 'D5', 6), (12, 'C5', 4)], 7: [(0, 'A#4', 4), (4, 'A4', 4), (8, 'G#4', 8)]}
    for compas, raiz in enumerate(lineas):
        p = compas * 16
        octava = raiz[:-1] + str(int(raiz[-1]) + 1)
        for k in range(0, 16, 2):
            ev.append((p + k, 'BAJO', octava if k in (6, 14) else raiz, 44, 1))
        for k in (0, 6, 8):
            ev.append((p + k, 'BOMBO', 'C4', 52, 2))
        for k in (4, 12):
            ev.append((p + k, 'CAJA', 'C4', 34, 2))
        for k in range(0, 16, 2):
            ev.append((p + k + 1, 'PLATO', 'C4', 14, 1))
        for d, n, l in melodia.get(compas, []):
            ev.append((p + d, 'SOLISTA', n, 22, l))
    return ev, 128, 6.5


def remate_victoria():
    ev = []
    for p, n in enumerate(('C4', 'E4', 'G4', 'C5')):
        ev.append((p * 2, 'CAMPANA', n, 44, 3))
        ev.append((p * 2, 'SOLISTA', n, 16, 2))
    for n in ('C4', 'E4', 'G4', 'C5'):
        ev.append((9, 'COLCHON', n, 24, 14))
    ev += [(9, 'BAJO', 'C2', 46, 12), (9, 'CAMPANA', 'E5', 36, 6), (12, 'CAMPANA', 'G5', 30, 6)]
    return ev, 30, 7.0


def remate_derrota():
    ev = [(0, 'SOLISTA', 'G4', 22, 4), (4, 'SOLISTA', 'F#4', 22, 4), (8, 'SOLISTA', 'F4', 22, 4), (12, 'SOLISTA', 'E4', 22, 12),
          (12, 'BAJO', 'A1', 46, 12)]
    for n in ('A3', 'C4', 'E4'):
        ev.append((12, 'COLCHON', n, 20, 14))
    return ev, 32, 8.0


TEMAS = [('CONSOLA', tema_consola, True), ('TENSION', tema_tension, True), ('PERSECUCION', tema_persecucion, True),
         ('VICTORIA', remate_victoria, False), ('DERROTA', remate_derrota, False)]


def decodificar_mezcla(muestras, bases, eventos, pasos, cpp, bucle):
    """Mezcla aproximada de lo que hace el secuenciador: misma altura, volumen y eco."""
    SR = 44100
    spf = SR / 60
    n = int(pasos * cpp * spf) + SR
    mez = [0.0] * n
    for p, inst, nom, vol, dur in eventos:
        nombre, _, en_bucle, ataque, _ = INSTRUMENTOS[I[inst]]
        dec, sr = muestras[nombre]
        f = 440 * 2 ** ((nota(nom) - 69) / 12)
        pitch = round(f / bases[nombre] * sr / 44100 * 4096)
        paso = pitch / 4096
        ecos = [(0, 1.0)] + ([(int(3 * cpp * spf), .35)] if inst in ('CAMPANA', 'SOLISTA') else [])
        for retardo, g in ecos:
            ini = int(p * cpp * spf) + retardo
            largo = int(dur * cpp * spf)
            rel = int(.06 * SR)
            pos = 0.0
            atq = int((.25 if ataque > 0x20 else .01) * SR)
            for i in range(largo + rel):
                j = int(pos)
                if j >= len(dec):
                    if not en_bucle:
                        break
                    pos -= len(dec); j = int(pos)
                e = min(1, i / atq) * (1 if i < largo else 1 - (i - largo) / rel)
                if ini + i >= n:
                    break
                mez[ini + i] += dec[j] / 32768 * e * g * vol / 128
                pos += paso
    return mez


def generar():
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
        informe.append(f'{nombre:11s} {len(datos):6d} B  relación señal/error {snr:4.1f} dB  pico {max(abs(v) for v in dec) / 32768:.2f}')
    for nombre, f in EFECTOS:
        x, sr = f()
        agregar(nombre, x, sr, False)
    for nombre, f in BUCLES:
        x, sr = f()
        agregar(nombre, x, sr, True)
    for nombre, f, bucle, _, _ in INSTRUMENTOS:
        x, sr, base = f()
        bases[nombre] = base
        agregar(nombre, x, sr, bucle, base)
    while len(blob) % 64:
        blob.append(0)

    h = '#pragma once\n#include <stdint.h>\n'
    h += 'enum {' + ','.join('SFX_' + t[0] for t in tabla[:len(EFECTOS) + len(BUCLES)]) + ',' + \
         ','.join('INS_' + i[0] for i in INSTRUMENTOS) + ',MUESTRAS_TOTAL};\n'
    h += f'#define INS_PRIMERO INS_{INSTRUMENTOS[0][0]}\n#define INSTRUMENTOS_TOTAL {len(INSTRUMENTOS)}\n'
    h += 'typedef struct { uint32_t desplazamiento; uint16_t paso_spu; } Muestra;\n'
    h += 'typedef struct { uint16_t adsr1, adsr2; uint32_t paso_por_hz; } Instrumento;\n'
    h += 'typedef struct { uint16_t paso; uint8_t instrumento, nota, volumen, duracion; } Nota;\n'
    h += 'typedef struct { const Nota *notas; uint16_t cantidad, pasos, cuadros_x256; uint8_t bucle; } Tema;\n'
    h += 'enum {' + ','.join('TEMA_' + t[0] for t in TEMAS) + ',TEMAS_TOTAL};\n'
    h += f'#define SONIDO_BYTES {len(blob)}\n'
    h += 'extern const uint32_t sonido_datos[];\nextern const Muestra muestras[MUESTRAS_TOTAL];\n'
    h += 'extern const Instrumento instrumentos[INSTRUMENTOS_TOTAL];\nextern const Tema temas[TEMAS_TOTAL];\n'
    h += 'extern const uint32_t paso_nota[128];\n'
    guardar('sonidos.h', h)
    c = '#include "sonidos.h"\n'
    c += matriz('uint32_t', 'sonido_datos', list(struct.unpack(f'<{len(blob) // 4}I', bytes(blob))), 8, True)
    c += 'const Muestra muestras[MUESTRAS_TOTAL] = {\n' + ''.join('{%d,%d},\n' % (off, round(sr / 44100 * 4096)) for _, off, _, sr, _ in tabla) + '};\n'
    c += 'const Instrumento instrumentos[INSTRUMENTOS_TOTAL] = {\n'
    for nombre, _, _, atq, rel in INSTRUMENTOS:
        sr = muestras[nombre][1]
        # paso_spu = hz * paso_por_hz >> 16
        c += '{0x%04x,0x%04x,%d},\n' % (atq << 8 | 0x0f, 0x1fc0 | rel, round(sr / 44100 * 4096 / bases[nombre] * 65536))
    c += '};\n'
    c += matriz('uint32_t', 'paso_nota', [round(440 * 2 ** ((m - 69) / 12) * 16) for m in range(128)])   # Hz*16
    for nombre, f, bucle in TEMAS:
        ev, pasos, cpp = f()
        ev.sort(key=lambda e: e[0])
        c += f'static const Nota notas_{nombre.lower()}[] = {{\n'
        c += ''.join('{%d,%d,%d,%d,%d},\n' % (p, I[i], nota(n), v, d) for p, i, n, v, d in ev) + '};\n'
    c += 'const Tema temas[TEMAS_TOTAL] = {\n'
    for nombre, f, bucle in TEMAS:
        ev, pasos, cpp = f()
        c += '{notas_%s,%d,%d,%d,%d},\n' % (nombre.lower(), len(ev), pasos, round(cpp * 256), int(bucle))
    c += '};\n'
    guardar('sonidos.c', c)

    carpeta = OBRA + '/wav'
    os.makedirs(carpeta, exist_ok=True)

    def wav(nombre, x, sr):
        with wave.open(f'{carpeta}/{nombre}.wav', 'wb') as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
            w.writeframes(struct.pack(f'<{len(x)}h', *(max(-32768, min(32767, int(v))) for v in x)))
    for nombre, (dec, sr) in muestras.items():
        wav(nombre.lower(), dec, sr)
    for nombre, f, bucle in TEMAS:
        ev, pasos, cpp = f()
        mez = decodificar_mezcla(muestras, bases, ev, pasos, cpp, bucle)
        wav('tema_' + nombre.lower(), [v * 32767 for v in mez], 44100)
        util = mez[:int(pasos * cpp * 735)]
        pico = max(abs(v) for v in mez)
        rms = math.sqrt(sum(v * v for v in util) / len(util))
        mudo = max((sum(1 for v in util[i:i + 22050] if abs(v) < .002) / 22050) for i in range(0, len(util) - 22050, 22050))
        informe.append(f'tema {nombre:11s} {len(ev):4d} notas  {len(util) / 44100:5.1f} s  pico {pico:.2f}  eficaz {rms:.3f}  peor medio segundo mudo {mudo:.0%}')
    # afinación: frecuencia real de cada instrumento con altura al pedir un la de 440 Hz
    for nombre in ('COLCHON', 'BAJO', 'CAMPANA', 'SOLISTA'):
        dec, sr = muestras[nombre]
        pitch = round(440 / bases[nombre] * sr / 44100 * 4096)
        real = bases[nombre] * pitch / 4096 * 44100 / sr
        # comprobación sobre la señal: autocorrelación alrededor del periodo esperado
        x = (dec * 60)[:8000]
        esperado = sr / bases[nombre]
        lags = range(int(esperado * .9), int(esperado * 1.1) + 2)
        mejor = max(lags, key=lambda L: sum(x[i] * x[i + L] for i in range(2000, 5000)))
        informe.append(f'afinación {nombre:9s} pedido 440 Hz, el SPU dará {real:.2f} Hz; periodo medido {mejor} muestras (teórico {esperado:.1f})')
    informe.append(f'datos de sonido: {len(blob)} bytes (SPU: 524288)')
    open(OBRA + '/sonidos_informe.txt', 'w', encoding='utf-8').write('\n'.join(informe))
    print('\n'.join(informe))


if __name__ == '__main__':
    generar()
