"""Utilidades comunes de los generadores: escribir matrices en C y guardar PNG de control."""
import os, struct, zlib

AQUI = os.path.dirname(os.path.abspath(__file__))
GEN = os.path.join(AQUI, '..', 'src', 'generado')
OBRA = os.environ.get('PS1_OBRA', 'C:/Users/fabia/tools/ps1/obra')
os.makedirs(GEN, exist_ok=True)
os.makedirs(OBRA, exist_ok=True)


def matriz(tipo, nombre, valores, por_linea=16, hexa=False, extra=''):
    f = (lambda v: f'0x{v:x}') if hexa else str
    lineas = [','.join(f(v) for v in valores[i:i + por_linea]) for i in range(0, len(valores), por_linea)]
    return f'const {tipo} {nombre}[{len(valores)}]{extra} = {{\n' + ',\n'.join(lineas) + '\n};\n'


def guardar(nombre, texto):
    with open(os.path.join(GEN, nombre), 'w', encoding='utf-8', newline='\n') as f:
        f.write('// Generado por herramientas/. No editar a mano.\n' + texto)


def png(ruta, w, h, rgb):
    """rgb: lista de w*h tuplas."""
    def t(n, d):
        return struct.pack('>I', len(d)) + n + d + struct.pack('>I', zlib.crc32(n + d))
    crudo = b''.join(b'\0' + bytes(c for p in rgb[y * w:(y + 1) * w] for c in p) for y in range(h))
    open(ruta, 'wb').write(b'\x89PNG\r\n\x1a\n' + t(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
                           + t(b'IDAT', zlib.compress(crudo)) + t(b'IEND', b''))


def rgb15(c, transparente=False):
    r, g, b = (max(0, min(255, int(v))) >> 3 for v in c)
    if transparente:
        return 0
    v = r | g << 5 | b << 10
    return v if v else 0x8000 | 0  # negro opaco: bit STP sin color


def empacar4(indices):
    """Índices 0..15 a palabras de 32 bits (8 píxeles por palabra, el primero en los bits bajos)."""
    palabras = []
    for i in range(0, len(indices), 8):
        v = 0
        for j, x in enumerate(indices[i:i + 8]):
            v |= x << (4 * j)
        palabras.append(v)
    return palabras
