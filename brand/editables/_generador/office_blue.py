# -*- coding: utf-8 -*-
"""Pasa a la paleta azul los paquetes Office (docx/dotx/pptx/potx) ya generados.
Los generadores de Word y PowerPoint llevan muchos colores y frases en el propio codigo; en vez de duplicarlos se
reemplazan aqui, en una sola pasada: (1) colores de 6 cifras (mapa de palettes.json + extras), (2) frases del texto.
Solo se usa con --palette=blue; con la roja no se llama."""
import re, zipfile, shutil, os, json

HERE = os.path.dirname(os.path.abspath(__file__))
_P = json.load(open(os.path.join(HERE, 'palettes.json'), encoding='utf8'))['blue']

COL = {a[1:].upper(): b[1:].upper() for a, b in _P['map']}
COL.update({  # colores propios de las plantillas Office (bordes, paneles) y la fila de alarma (unico uso del rojo)
    '3A2A2D': '2E2E33', '2A1D20': '26262A', '120D0E': '121214', 'E3DEDF': 'DCDDE1', 'FF2BD6': 'FF1F3D', 'C2189F': 'B3001B',
    '2A3036': '26272B',
})

# frase completa (texto de una celda o un parrafo) -> reemplazo
EXACT = {
    'Rojo neón': 'Azul vivo', 'Rojo marca': 'Azul marca', 'Rojo oscuro': 'Azul profundo', 'Negro': 'Negro',
    'Alarma': 'Alarma / error / acceso denegado', 'Superficie': 'Panel', 'Texto oscuro': 'Texto oscuro', 'Gris cálido': 'Texto suave sobre negro',
    'Barra roja': 'Barra azul', 'Degradé rojo': 'Degradé azul',
}
# subcadenas (se aplican en orden)
SUB = [
    ('Paleta secundaria (neutros cálidos)', 'Paleta secundaria (negros y grises neutros)'),
    ('Aa**Aa**', 'Aa**Aa**'),
    ('La marca es negra con acentos rojos, no roja.', 'La marca es negra con acentos azules, no azul plena. El rojo no es color de marca: queda reservado solo para alarmas, errores y accesos denegados.'),
    ('La marca es negra con acentos rojos.', 'La marca es negra con acentos azules. El rojo no es color de marca: queda reservado solo para alarmas, errores y accesos denegados.'),
    ('Regla 70 / 20 / 10: la marca es negra con acentos rojos, no roja. En versión clara, el 70 % pasa a blanco perla y el negro se usa para texto. El rojo se reserva para el logo, un titular y una llamada a la acción.',
     'Regla 70 / 20 / 10: la marca es negra con acentos azules, no azul plena. En versión clara, el 70 % pasa a blanco perla y el negro se usa para texto. El azul vivo se reserva para el logo, un titular y una llamada a la acción. El rojo no es color de marca: queda reservado solo para alarmas, errores y accesos denegados.'),
    ('El rojo se reserva para el logo, un titular y una llamada a la acción.', 'El azul vivo se reserva para el logo, un titular y una llamada a la acción.'),
    ('En versión clara, el 70 % pasa a blanco perla y el negro se usa para texto.', 'En versión clara, el 70 % pasa a blanco perla y el negro se usa para texto.'),
    ('Verde, ámbar y magenta no forman parte de la identidad', 'Verde y ámbar no forman parte de la identidad; el rojo tampoco es de marca (solo alarmas, errores y accesos denegados)'),
    ('el rojo neón (#FF1F3D) es más luminoso', 'el azul vivo (#3D6BFF) es más luminoso'),
    ('el rojo neón es más luminoso', 'el azul vivo es más luminoso'),
    ('(185 C ≈ #E4002B, 200 C ≈ #BA0C2F, Black 6 C ≈ #101820): ninguno reproduce el neón de pantalla', ' (no son equivalencias exactas): ninguno reproduce el brillo de pantalla'),
    ('Negro para texto: K 100 %.', 'Texto sobre claro: #16171A.'),
    ('Rojo para fondos claros y texto sobre blanco', 'Azul para fondos claros y texto sobre blanco'),
    ('Es el rojo de la interfaz oscura.', 'Es el azul de la interfaz oscura.'),
    ('Sombras y degradés del rojo, estados de error en tema claro.', 'Sombras y degradés del azul, tramos oscuros de bandas y mosaicos.'),
    ('Fondo principal de la marca. Para texto, K 100 %.', 'Fondo principal de la marca. Para texto sobre claro: #16171A.'),
    ('«GUARD» en rojo', '«GUARD» en azul'), ('monocromo negro', 'monocromo negro'), ('1 tinta roja', '1 tinta azul'), ('con solo tinta roja', 'con solo tinta azul'),
    ('el monocromo negro o blanco', 'el monocromo negro o blanco'), ('sobre fondo negro', 'sobre fondo negro'),
    ('Oscuro sobre negro con degradé rojo', 'Oscuro sobre negro con degradé azul'), ('Oscuro sobre negro', 'Oscuro sobre negro'),
    ('Blanco sobre rojo marca', 'Blanco sobre azul marca'), ('Negro sobre gris claro', 'Negro sobre gris claro'), ('velo negro', 'velo negro'),
    ('una palabra en rojo', 'una palabra en azul'), ('espaciado 0,28 em, rojo', 'espaciado 0,28 em, azul'), ('currentColor: rojo', 'currentColor: azul'),
    ('Sobre fondo negro', 'Sobre fondo negro'), ('sobre fondo negro', 'sobre fondo negro'),
    ('Negro #050505 con dos radiales rojos', 'Negro #050505 con dos radiales azules'),
    ('rojo #FF1F3D', 'azul #3D6BFF'), ('mantené el rojo pleno', 'mantené el azul pleno'), ('detalle rojo', 'detalle azul'), ('fondo negro', 'fondo negro'),
    ('cargo en rojo', 'cargo en azul'), ('filete rojo', 'filete azul'), ('banda roja', 'banda azul'), ('gama roja o neutra', 'gama azul o neutra'),
    ('franja inferior negra', 'franja inferior negra'), ('gris cálido', 'gris suave'), ('negro, rojo neón, rojo oscuro', 'negro, azul vivo, azul profundo'),
    ('degradé rojo', 'degradé azul'), ('radiales rojos', 'radiales azules'), ('acento rojo', 'acento azul'), ('Acento rojo', 'Acento azul'),
    ('rojo neón', 'azul vivo'), ('Rojo neón', 'Azul vivo'), ('Franja roja', 'Franja azul'), ('Filete rojo', 'Filete azul'),
    ('Variantes: `oscuro`, `claro`, `blanco`, `negro`, `rojo`', 'Variantes: `oscuro`, `claro`, `blanco`, `negro`, `azul`'),
    ('255 · 31 · 61', '61 · 107 · 255'), ('0 / 88 / 76 / 0', '76 / 58 / 0 / 0'), ('185 C (aprox.)', '2727 C (aprox.)'),
    ('179 · 0 · 27', '36 · 72 · 216'), ('0 / 100 / 85 / 30', '83 / 67 / 0 / 15'), ('200 C (aprox.)', '2728 C (aprox.)'),
    ('139 · 0 · 0', '27 · 47 · 154'), ('0 / 100 / 100 / 45', '82 / 70 / 0 / 40'),
    ('246 · 244 · 244', '245 · 245 · 246'), ('0 / 1 / 1 / 4', '0 / 0 / 0 / 4'),
    ('12 · 8 · 9', '12 · 12 · 14'), ('0 / 33 / 25 / 95', '0 / 0 / 14 / 95'), ('26 · 20 · 22', '22 · 23 · 26'), ('0 / 23 / 15 / 90', '15 / 12 / 0 / 90'),
    ('242 · 237 · 237', '240 · 241 · 244'), ('0 / 2 / 2 / 5', '2 / 1 / 0 / 4'), ('168 · 154 · 156', '158 · 161 · 170'), ('0 / 8 / 7 / 34', '7 / 5 / 0 / 33'),
    ('107 · 95 · 97', '95 · 97 · 104'), ('0 / 11 / 9 / 58', '9 / 7 / 0 / 59'), ('122 · 117 · 119', '123 · 126 · 134'), ('0 / 4 / 2 / 52', '8 / 6 / 0 / 47'),
    ('70 % negro', '70 % negro'), ('Negro #', 'Negro #'),
    ('Versión 1.0 · 2026', 'Versión 1.0 · 2026 · Variante azul'),
]
_ESC = lambda s: s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')

_hex = re.compile(r'(?<![0-9A-Fa-f])([0-9A-Fa-f]{6})(?![0-9A-Fa-f])')
def _col(m):
    h = m.group(1); to = COL.get(h.upper())
    if not to: return h
    return to.lower() if h.islower() else to
_txt = re.compile(r'(<(?:w|a):t(?: [^>]*)?>)([^<]*)(</(?:w|a):t>)')
def _text(m):
    s = m.group(2)
    # el XML escapa & < >; las frases no los llevan, asi que se comparan tal cual
    if s in EXACT: s = EXACT[s]
    for a, b in SUB: s = s.replace(a, b)
    return m.group(1) + s + m.group(3)

def blueify(path):
    tmp = path + '.tmp'
    with zipfile.ZipFile(path) as zi, zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zo:
        for it in zi.infolist():
            d = zi.read(it.filename)
            if it.filename.endswith('.xml') or it.filename.endswith('.rels'):
                x = d.decode('utf8')
                if not it.filename.startswith('[') and '/theme/' not in it.filename or True:
                    x = _hex.sub(_col, x) if it.filename.endswith('.xml') else x
                x = _txt.sub(_text, x)
                d = x.encode('utf8')
            zo.writestr(it, d)
    shutil.move(tmp, path)
