"""Compila src/**/*.c (en paralelo y solo lo que cambió), enlaza y arma la imagen de disco.

  python construir.py [--datos] [--limpio]

--datos vuelve a generar texturas, letras, Vigi, personajes y sonidos antes de compilar. Los niveles se
convierten siempre.
Los objetos y el .elf quedan fuera de OneDrive; el disco queda en juego/disco/.
"""
import argparse, concurrent.futures, glob, hashlib, os, re, shutil, struct, subprocess, sys, time

AQUI = os.path.dirname(os.path.abspath(__file__))
JUEGO = os.path.dirname(AQUI)
BASE = os.environ.get('PS1_HERRAMIENTAS', 'C:/Users/fabia/tools/ps1')
SDK = BASE + '/sdk/PSn00bSDK-0.24-win32'
OBRA = os.environ.get('PS1_OBRA', BASE + '/obra')     # cada copia de trabajo compila en su propia carpeta
BIN = SDK + '/bin/'
LIB = SDK + '/lib/libpsn00b/'
NOMBRE = 'OmniGuard-Operacion-Mapache'
EXE = 'OMNIGRD.EXE'
MARCAS = ('-ffreestanding -fno-builtin -nostdlib -fdata-sections -ffunction-sections -fsigned-char -fno-strict-overflow '
          '-msoft-float -march=r3000 -mtune=r3000 -mabi=32 -mno-mt -mno-llsc -O2 -G8 -fno-pic -mno-abicalls -mgpopt '
          '-mno-extern-sdata -fno-strict-aliasing -DPSN00BSDK=1 -DNDEBUG=1 -Wall -std=gnu11').split()


def correr(orden, **kw):
    r = subprocess.run(orden, capture_output=True, text=True, errors='replace', **kw)
    if r.returncode:
        sys.exit(f'falló: {" ".join(orden[:3])} ...\n{r.stdout}{r.stderr}')
    return r.stdout + r.stderr


def compilar(fuente, cabeceras):
    rel = os.path.relpath(fuente, JUEGO + '/src').replace('\\', '/')
    obj = f'{OBRA}/obj/{rel.replace("/", "_")[:-2]}.o'
    firma = hashlib.sha1(open(fuente, 'rb').read() + cabeceras + ' '.join(MARCAS).encode()).hexdigest()
    if os.path.exists(obj) and os.path.exists(obj + '.firma') and open(obj + '.firma').read() == firma:
        return obj, '', False
    salida = correr([BIN + 'mipsel-none-elf-gcc', *MARCAS, '-I' + SDK + '/include/libpsn00b', '-I' + JUEGO + '/src', '-c', fuente, '-o', obj])
    open(obj + '.firma', 'w').write(firma)
    return obj, salida, True


def main():
    a = argparse.ArgumentParser()
    a.add_argument('--datos', action='store_true')
    a.add_argument('--limpio', action='store_true')
    a = a.parse_args()
    t = time.time()
    if a.limpio:
        shutil.rmtree(OBRA + '/obj', ignore_errors=True)
    os.makedirs(OBRA + '/obj', exist_ok=True)
    os.makedirs(JUEGO + '/disco', exist_ok=True)
    utf8 = {**os.environ, 'PYTHONUTF8': '1'}
    todo = a.datos or not os.path.exists(JUEGO + '/src/generado/sonidos.c')
    generadores = ['gen_texturas.py', 'gen_fuente.py', 'gen_vigi.py', 'gen_sonidos.py'] if todo else []
    malla = JUEGO + '/src/generado/personajes_malla.c'
    zonas = glob.glob(AQUI + '/zonas/*.py') + [AQUI + '/gen_personajes.py', AQUI + '/zonas_carga.py']
    if todo or not os.path.exists(malla) or max(map(os.path.getmtime, zonas)) > os.path.getmtime(malla):
        generadores.append('gen_personajes.py')
    for g in generadores + ['gen_niveles.py']:
        print(correr([sys.executable, AQUI + '/' + g], env=utf8).strip())
    fuentes = sorted(glob.glob(JUEGO + '/src/**/*.c', recursive=True))
    cabeceras = b''.join(open(f, 'rb').read() for f in sorted(glob.glob(JUEGO + '/src/**/*.h', recursive=True)))
    with concurrent.futures.ThreadPoolExecutor(os.cpu_count()) as ex:
        hechos = list(ex.map(lambda f: compilar(f, cabeceras), fuentes))
    for _, salida, _ in hechos:
        if salida.strip():
            print(salida.strip())
    objetos = [o for o, _, _ in hechos]
    libs = [LIB + f'release/lib{n}_exe_gprel.a' for n in 'psxgpu psxgte psxspu psxcd psxpress psxsio psxetc psxapi smd lzp c'.split()]
    elf, exe = OBRA + '/juego.elf', OBRA + '/' + EXE
    correr([BIN + 'mipsel-none-elf-gcc', *MARCAS, *objetos, '-o', elf, '-static', '-Wl,-gc-sections', '-Wl,-Map=' + OBRA + '/juego.map',
            '-T' + LIB + 'ldscripts/exe.ld', '-Wl,--start-group', *libs, '-lgcc', '-Wl,--end-group'])
    correr([BIN + 'elf2x', '-q', elf, exe])
    open(OBRA + '/SYSTEM.CNF', 'w', newline='').write(f'BOOT=cdrom:\\{EXE};1\r\nTCB=4\r\nEVENT=16\r\nSTACK=801FFFF0\r\n')
    disco = os.path.abspath(JUEGO + '/disco').replace('\\', '/')
    open(OBRA + '/iso.xml', 'w', encoding='utf-8').write(
        f'<?xml version="1.0" encoding="UTF-8"?><iso_project image_name="{disco}/{NOMBRE}.bin" cue_sheet="{disco}/{NOMBRE}.cue">'
        '<track type="data"><identifiers system="PLAYSTATION" application="PLAYSTATION" volume="OMNIGUARD"/>'
        f'<directory_tree><file name="SYSTEM.CNF" type="data" source="SYSTEM.CNF"/><file name="{EXE}" type="data" source="{EXE}"/>'
        '<dummy sectors="1024"/></directory_tree></track></iso_project>')
    correr([BIN + 'mkpsxiso', '-y', '-q', 'iso.xml'], cwd=OBRA)
    # la hoja .cue debe nombrar solo el archivo, para poder copiar la carpeta a la tarjeta SD
    cue = f'{disco}/{NOMBRE}.cue'
    texto = open(cue, encoding='utf-8').read()
    texto = re.sub(r'FILE ".*?"', f'FILE "{NOMBRE}.bin"', texto)
    open(cue, 'w', encoding='utf-8', newline='\r\n').write(texto)

    cab = open(exe, 'rb').read(2048)
    carga, tam = struct.unpack_from('<II', cab, 0x18)
    s = correr([BIN + 'mipsel-none-elf-size', '-A', elf])
    nm = correr([BIN + 'mipsel-none-elf-nm', elf])
    fin = max(int(l.split()[0][-8:], 16) for l in nm.splitlines() if len(l.split()) == 3 and l.split()[0][-8:].startswith('80')
              and l.split()[1] in 'bBdD')
    bss = sum(int(l.split()[1]) for l in s.splitlines() if l.split() and l.split()[0] in ('.bss', '.sbss'))
    print(f'compilados {sum(1 for h in hechos if h[2])} de {len(fuentes)} archivos en {time.time() - t:.1f} s')
    print(f'EXE {os.path.getsize(exe)} bytes (se carga en 0x{carga:08x}, {tam} bytes); variables sin inicializar {bss} bytes')
    print(f'RAM ocupada hasta 0x{fin:08x}: {(fin - 0x80000000) // 1024} KB de 2048; libre para pila y montón {(0x801ffff0 - fin) // 1024} KB')
    print(f'disco: {disco}/{NOMBRE}.bin ({os.path.getsize(disco + "/" + NOMBRE + ".bin")} bytes) y .cue')
    open(OBRA + '/memoria.txt', 'w').write(s)


if __name__ == '__main__':
    main()
