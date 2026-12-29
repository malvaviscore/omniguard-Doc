"""Pruebas de la tarjeta de memoria en el emulador, con imágenes preparadas. Compara los bytes antes y después.

  python pruebas/tarjeta.py carpeta_de_salida juego.elf
"""
import concurrent.futures, functools, operator, os, random, re, shutil, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.dirname(AQUI)
SALIDA, ELF = sys.argv[1], sys.argv[2]


def cuadro(datos):
    c = bytearray(128)
    c[:len(datos)] = datos
    c[127] = functools.reduce(operator.xor, c[:127])
    return c


def formateada(archivos=()):
    """archivos: (nombre, contenido de un bloque). Cada uno ocupa un bloque."""
    m = bytearray(131072)
    m[0:128] = cuadro(b'MC')
    for i in range(15):
        d = bytearray(127)
        if i < len(archivos):
            d[0] = 0x51
            d[4:8] = (8192).to_bytes(4, 'little')
            d[8:10] = b'\xff\xff'
            d[10:10 + len(archivos[i][0])] = archivos[i][0].encode()
            m[8192 * (i + 1):8192 * (i + 2)] = archivos[i][1]
        else:
            d[0] = 0xa0
            d[8:10] = b'\xff\xff'
        m[128 * (i + 1):128 * (i + 2)] = cuadro(d)
    for i in range(16, 36):
        m[128 * i:128 * (i + 1)] = cuadro(b'\xff\xff\xff\xff\0\0\0\0\xff\xff')
    m[63 * 128:64 * 128] = m[0:128]
    return bytes(m)


def ajeno(semilla):
    r = random.Random(semilla)
    b = bytearray(r.randrange(256) for _ in range(8192))
    b[0:2] = b'SC'
    return bytes(b)


def correr(caso, arg, imagen=None, extra=(), limpiar=True):
    d = f'{SALIDA}/{caso}'
    if limpiar:
        shutil.rmtree(d, ignore_errors=True)
    os.makedirs(d, exist_ok=True)
    if imagen is not None:
        open(d + '/memcard1.mcd', 'wb').write(imagen)
    r = subprocess.run([sys.executable, RAIZ + '/herramientas/probar.py', RAIZ + '/disco/OmniGuard-Operacion-Mapache.cue',
                        AQUI + '/tarjeta.lua', d, '--arg', arg, '--elf', ELF, '--limite', '45', *extra],
                       capture_output=True, text=True, encoding='utf-8', errors='replace', env={**os.environ, 'PYTHONUTF8': '1'})
    lineas = [l.split() for l in r.stdout.splitlines() if l.startswith('TARJETA')]
    estados = [dict(zip(l[::2], map(int, l[1::2]))) for l in lineas]
    final = open(d + '/memcard1.mcd', 'rb').read() if os.path.exists(d + '/memcard1.mcd') else None
    return estados, final, 'fin: 0,' in r.stdout


def sin_63(m):
    return m[:63 * 128] + m[64 * 128:]


fallos = []


def comprobar(c, texto):
    print(('BIEN  ' if c else 'MAL   ') + texto)
    if not c:
        fallos.append(texto)


def caso_nueva():
    e, f, ok = correr('nueva', 'escribir', formateada())
    r = [ok and len(e) >= 3 and e[0]['TARJETA'] == 0 and e[-1]['TARJETA'] == 0 and e[-1]['salto'] == 1 and e[-1]['ayuda'] == 1
         and e[-1]['invertir'] == 0, ]
    e2, f2, ok2 = correr('nueva', 'leer', None, limpiar=False)
    return [(r[0], f'tarjeta nueva: guarda ({e[-1] if e else "sin datos"})'),
            (b'BASLUS-OMNIMAPA' in f, 'el archivo propio queda en el directorio'),
            (ok2 and e2 and e2[-1]['salto'] == 1 and e2[-1]['ayuda'] == 1 and e2[-1]['TARJETA'] == 0 and e2[-1]['escenas'] == e[-1]['escenas']
             and e2[-1]['sonido'] == e[-1]['sonido'], f'reiniciar y leer: {e2[-1] if e2 else "sin datos"}'),
            (f2 is not None and sin_63(f2) == sin_63(f), 'leer no cambia la tarjeta')]


def caso_sin():
    e, f, ok = correr('sin', 'escribir', None, ['--sin-tarjeta'])
    return [(ok and e and e[-1]['TARJETA'] == 1 and e[-1]['salto'] == 1, f'sin tarjeta: avisa y deja jugar ({e[-1] if e else "-"})')]


def caso_llena():
    antes = formateada([(f'BESLES-JUEGO{i:02d}', ajeno(i)) for i in range(15)])
    e, f, ok = correr('llena', 'escribir', antes)
    return [(ok and e and e[-1]['TARJETA'] == 3, f'tarjeta llena: avisa ({e[-1] if e else "-"})'),
            (f is not None and sin_63(f) == sin_63(antes), 'tarjeta llena: ni un byte cambiado')]


def caso_formato():
    antes = bytes(131072)
    e, f, ok = correr('formato', 'escribir', antes)
    return [(ok and e and e[-1]['TARJETA'] == 2, f'sin formato: avisa ({e[-1] if e else "-"})'),
            (f is not None and sin_63(f) == sin_63(antes), 'sin formato: no se formatea (solo puede cambiar el sector de prueba 63)')]


def caso_otro():
    antes = formateada([('BAHB-OMNITURNO', ajeno(100)), ('BASCUS-94163FF7-S01', ajeno(200))])
    e, f, ok = correr('otro', 'escribir', antes)
    return [(ok and e and e[-1]['TARJETA'] == 0, 'con partidas de otros juegos: guarda'),
            (f[8192:8192 * 3] == antes[8192:8192 * 3], 'los dos bloques ajenos, idénticos byte por byte'),
            (f[128:128 * 3] == antes[128:128 * 3], 'sus entradas de directorio, idénticas'),
            (f[:128] == antes[:128] and f[8192 * 4:] == antes[8192 * 4:], 'cabecera y bloques libres sin tocar'),
            (b'BASLUS-OMNIMAPA' in f[128 * 3:128 * 4], 'el archivo propio ocupa el primer bloque libre')]


with concurrent.futures.ThreadPoolExecutor(5) as ex:
    for res in ex.map(lambda f: f(), [caso_nueva, caso_sin, caso_llena, caso_formato, caso_otro]):
        for c, t in res:
            comprobar(c, t)
print('FALLOS', len(fallos))
