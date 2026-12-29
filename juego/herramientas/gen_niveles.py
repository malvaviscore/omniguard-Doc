"""Convierte niveles/NN_nombre.txt en src/generado/nivel_NN.c con la malla ya preparada por sectores de 4x4.

  python gen_niveles.py                 (todos los niveles)
  python gen_niveles.py ruta.txt ...    (solo para revisar que no tengan errores, y generar esos)

Secciones del archivo: [datos], [suelo], [altura], [rampa], [objetos], [tejon], [camaras].
En [suelo], [altura] y [rampa] la primera fila es el norte (z mayor) y la primera columna el oeste.
Una línea de [objetos] es:  id tipo x z giro [clave=valor ...]   (x, z en celdas; admiten decimales).
"""
import glob, math, os, sys
from comun_gen import *

NIVELES = os.path.join(AQUI, '..', 'niveles')
ALTURAS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
PASO = 64           # unidades por paso de altura (0,25 m)
CEL = 256           # celda de 1 m
SECTOR = 4
MAX_LADO = 64
MAX_VERT_SECTOR = 1024

# letra: (nombre, color de la tapa, color del costado, sólido)
MATERIALES = {
    '.': ('CONCRETO', (192, 168, 128), (184, 122, 86)),
    'p': ('PASTO', (104, 180, 66), (164, 112, 70)),
    'g': ('GRAVA', (180, 154, 112), (150, 118, 88)),
    'l': ('LAMINA', (132, 154, 184), (104, 118, 144)),
    'm': ('MADERA', (206, 146, 80), (158, 102, 58)),
    'a': ('AGUA', (60, 156, 220), (120, 104, 96)),
    'f': ('FOSO', (38, 30, 56), (120, 96, 104)),
    'M': ('MURO', (232, 196, 128), (220, 108, 62)),
    'E': ('ESTANTE', (188, 132, 76), (132, 88, 56)),
    'r': ('REJA', (184, 174, 160), (168, 132, 116)),
    '^': ('CINTA', (72, 76, 94), (110, 100, 116)),
    'v': ('CINTA', (72, 76, 94), (110, 100, 116)),
    '<': ('CINTA', (72, 76, 94), (110, 100, 116)),
    '>': ('CINTA', (72, 76, 94), (110, 100, 116)),
}
ORDEN_MAT = ['CONCRETO', 'PASTO', 'GRAVA', 'LAMINA', 'MADERA', 'AGUA', 'FOSO', 'MURO', 'ESTANTE', 'REJA', 'CINTA']
DIRECCIONES = {'^': 1, '>': 2, 'v': 3, '<': 4}      # 0 = sin rampa o sin cinta

# normal de una cara (la consola la usa para descartar las de espaldas)
N_ARRIBA, N_XM, N_XN, N_ZM, N_ZN, N_RAMPA, N_ABAJO, N_DOBLE = range(8)
# tipo de cara (orden de dibujo y efectos)
C_SUELO, C_PARED, C_BORDE, C_AGUA, C_ADORNO, C_CINTA, C_RAMPA, C_REJA = range(8)

# el orden es el del enum OBJ_* de src/nivel.h
TIPOS_OBJ = ['cajon', 'puente', 'plataforma', 'punto', 'arbusto', 'arbol', 'cartel', 'estatua', 'flores', 'mapache',
             'placa', 'palanca', 'puerta', 'molinete', 'cinta', 'casillero', 'cajonabierto', 'patrulla', 'credencial', 'vigi',
             'silla', 'tambor', 'tarima', 'montacargas', 'pila', 'cono', 'maniqui']
# Propiedades de cada tipo y su lugar en p[]. p[0] es siempre el enlace; p[5], si se acciona desde la consola.
# Para sumar un aparato o mecanismo: agregarlo arriba y aquí.
PARAMETROS = {
    'puerta': {'largo': 1, 'eje': 2}, 'cinta': {'hasta_x': 1, 'hasta_z': 2, 'vuelve': 3}, 'casillero': {'aparato': 1, 'cantidad': 2},
}
VALORES = {'x': 0, 'z': 1, 'galletas': 0, 'ventilador': 1, 'caja': 2}
# Objetos que estorban: medio ancho, medio fondo y alto de su caja invisible (antes de girar).
SOLIDOS = {'tambor': (92, 92, 200), 'montacargas': (122, 165, 388), 'pila': (122, 92, 250), 'casillero': (112, 66, 380),
           'patrulla': (136, 256, 290), 'tarima': (118, 112, 60), 'palanca': (54, 44, 84), 'vigi': (30, 30, 260)}
DECORATIVOS = {'arbol', 'puente'}

# ---- lo que aportan las zonas
import zonas_carga

NUMERO_TIPO = {t: i for i, t in enumerate(TIPOS_OBJ)}
NUMERO_TIPO.update(dict(zonas_carga.tipos()))
TIPOS_OBJ = list(NUMERO_TIPO)
for _k, _v in zonas_carga.juntar('PARAMETROS').items():
    PARAMETROS[_k] = _v
VALORES.update(zonas_carga.juntar('VALORES'))
VALORES.update(dict(zonas_carga.aparatos()))
SOLIDOS.update(zonas_carga.juntar('SOLIDOS'))
BALDOSAS_ANCHAS = set(zonas_carga.juntar('BALDOSAS_ANCHAS'))   # láminas que se funden de a 2×2 (menos caras)
ALTERNOS = {}
VIDRIOS = ''.join(getattr(_m, 'VIDRIOS', '') for _n, _m in zonas_carga.cargar())      # rejas que son vidrieras
BASICOS = dict(MATERIALES)


def usar_materiales(numero):
    """Letras de piso del nivel: las básicas y las de todas las zonas; si dos zonas usan la misma, vale la del nivel."""
    propia = 'final' if numero >= 13 else zonas_carga.ZONAS[max(numero - 1, 0) // 3]
    MATERIALES.clear()
    for k in [k for k in ALTERNOS if k not in BASICOS]:
        del ALTERNOS[k]
    for n, m in sorted(zonas_carga.cargar(), key=lambda z: z[0] != propia):
        for k, v in getattr(m, 'MATERIALES', {}).items():
            assert k not in BASICOS, f'{n}: letra de piso reservada: {k}'
            if k not in MATERIALES:
                MATERIALES[k] = v[:3]
                if len(v) > 3:
                    ALTERNOS[k] = v[3]
    MATERIALES.update(BASICOS)

# (cielo, horizonte y bruma, bajo el horizonte, loma, edificio, techo, interior)
TABLA_PALETAS = {
    'dia': ((58, 120, 214), (188, 222, 244), (128, 156, 112), (134, 184, 170), (128, 156, 196), (196, 112, 108), 0),
    'atardecer': ((96, 70, 152), (255, 190, 134), (150, 112, 100), (150, 108, 150), (112, 84, 128), (202, 100, 92), 0),
    'oficina': ((196, 214, 226), (236, 234, 222), (168, 160, 150), (206, 210, 214), (176, 196, 210), (150, 170, 190), 1),
    'planta': ((30, 62, 72), (96, 140, 138), (84, 80, 84), (58, 92, 96), (150, 96, 60), (220, 150, 70), 1),
}
TABLA_PALETAS.update(zonas_carga.juntar('PALETAS'))

LUZ = (-0.42, 0.80, -0.44)
MAX_VERTS, MAX_CARAS = 20000, 8192
PALETAS = list(TABLA_PALETAS)


def comprimir(d):
    """LZ sencillo: un byte de banderas cada 8 elementos; 1 = copia (12 bits de distancia, 4 de largo, más un byte si 15)."""
    out = bytearray()
    i, n = 0, len(d)
    ultimas = {}
    banderas, bit = None, 8

    def apuntar(j):
        if j + 3 <= n:
            ultimas.setdefault(d[j:j + 3], []).append(j)
    while i < n:
        if bit == 8:
            banderas, bit = len(out), 0
            out.append(0)
        mejor, dist = 0, 0
        for j in reversed(ultimas.get(d[i:i + 3], [])[-48:]):
            if i - j > 4095:
                break
            k = 0
            while i + k < n and k < 273 and d[j + k] == d[i + k]:
                k += 1
            if k > mejor:
                mejor, dist = k, i - j
        if mejor >= 3:
            out[banderas] |= 1 << bit
            largo = min(mejor - 3, 15)
            out += bytes((dist & 255, dist >> 8 | largo << 4))
            if largo == 15:
                out.append(mejor - 18)
            for j in range(i, i + mejor):
                apuntar(j)
            i += mejor
        else:
            out.append(d[i])
            apuntar(i)
            i += 1
        bit += 1
    return bytes(out)


def descomprimir(c, n):
    out = bytearray()
    i, b, bit = 0, 0, 8
    while len(out) < n:
        if bit == 8:
            b, bit, i = c[i], 0, i + 1
        if b >> bit & 1:
            dist = c[i] | (c[i + 1] & 15) << 8
            largo = (c[i + 1] >> 4) + 3
            i += 2
            if largo == 18:
                largo += c[i]
                i += 1
            for _ in range(largo):
                out.append(out[-dist])
        else:
            out.append(c[i])
            i += 1
        bit += 1
    return bytes(out)


class Error(Exception):
    pass


def hash01(a, b, c=0):
    h = (a * 374761393 + b * 668265263 + c * 1274126177) & 0xffffffff
    h = ((h ^ (h >> 13)) * 1103515245) & 0xffffffff
    return ((h >> 8) & 0xffff) / 65535.0


def suave(x, z, escala, semilla):
    fx, fz = x / escala, z / escala
    x0, z0 = math.floor(fx), math.floor(fz)
    tx, tz = fx - x0, fz - z0
    tx, tz = tx * tx * (3 - 2 * tx), tz * tz * (3 - 2 * tz)
    a = hash01(x0, z0, semilla) * (1 - tx) + hash01(x0 + 1, z0, semilla) * tx
    b = hash01(x0, z0 + 1, semilla) * (1 - tx) + hash01(x0 + 1, z0 + 1, semilla) * tx
    return a * (1 - tz) + b * tz


def luz(n):
    d = sum(a * b for a, b in zip(n, LUZ))
    return 0.70 + 0.36 * max(0.0, d)


def tono(color, f, calido=0.0):
    r, g, b = color
    return (max(0, min(255, int(r * f + calido * 9))), max(0, min(255, int(g * f + calido * 3))),
            max(0, min(255, int(b * f - calido * 6))))


class Nivel:
    def __init__(self, ruta):
        self.ruta = ruta
        nombre = os.path.basename(ruta)
        if len(nombre) < 6 or not nombre[:2].isdigit() or nombre[2] != '_':
            raise Error(f'{nombre}: el nombre debe ser NN_algo.txt')
        self.num = int(nombre[:2])
        usar_materiales(self.num)
        self.nombre_archivo = nombre
        secciones = {}
        actual = None
        for i, linea in enumerate(open(ruta, encoding='utf-8').read().split('\n'), 1):
            s = linea.rstrip()
            if not s.strip() or s.lstrip().startswith('#'):
                continue
            if s.startswith('[') and s.endswith(']'):
                actual = s[1:-1]
                if actual not in ('datos', 'suelo', 'altura', 'rampa', 'objetos', 'tejon', 'camaras'):
                    self.fallo(f'sección desconocida [{actual}] en la línea {i}')
                secciones[actual] = []
                continue
            if actual is None:
                self.fallo(f'línea {i} fuera de toda sección')
            secciones[actual].append(s)
        for s in ('datos', 'suelo', 'altura'):
            if s not in secciones:
                self.fallo(f'falta la sección [{s}]')
        self.datos = {}
        for s in secciones['datos']:
            if '=' not in s:
                self.fallo(f'[datos]: falta «=» en «{s}»')
            k, v = s.split('=', 1)
            self.datos[k.strip()] = v.strip()

        suelo = secciones['suelo']
        self.W, self.H = len(suelo[0]), len(suelo)
        if self.W > MAX_LADO or self.H > MAX_LADO:
            self.fallo(f'mapa de {self.W}x{self.H}: el máximo es {MAX_LADO}x{MAX_LADO}')
        rampa = secciones.get('rampa') or ['.' * self.W] * self.H
        for sec, filas in (('suelo', suelo), ('altura', secciones['altura']), ('rampa', rampa)):
            if len(filas) != self.H:
                self.fallo(f'[{sec}] tiene {len(filas)} filas y [suelo] tiene {self.H}')
            for i, f in enumerate(filas):
                if len(f) != self.W:
                    self.fallo(f'[{sec}] fila {i + 1}: {len(f)} columnas y deben ser {self.W}')
        # a partir de aquí las filas van de sur (z=0) a norte
        self.suelo = list(reversed(suelo))
        self.rampa = list(reversed(rampa))
        alt = list(reversed(secciones['altura']))
        self.alt = []
        for z in range(self.H):
            fila = []
            for x in range(self.W):
                if alt[z][x] not in ALTURAS:
                    self.fallo(f'[altura] carácter «{alt[z][x]}» en x={x} z={z}')
                if self.suelo[z][x] not in MATERIALES:
                    self.fallo(f'[suelo] letra «{self.suelo[z][x]}» desconocida en x={x} z={z}')
                if self.rampa[z][x] not in '.^v<>':
                    self.fallo(f'[rampa] carácter «{self.rampa[z][x]}» en x={x} z={z}')
                fila.append(ALTURAS.index(alt[z][x]))
            self.alt.append(fila)
        self.validar_rampas()
        self.leer_objetos(secciones.get('objetos', []))
        self.tejon = [s.split() for s in secciones.get('tejon', [])]
        self.camaras = [s.split() for s in secciones.get('camaras', [])]

    def fallo(self, texto):
        raise Error(f'{os.path.basename(self.ruta)}: {texto}')

    def mat(self, x, z):
        return MATERIALES[self.suelo[z][x]][0]

    def dentro(self, x, z):
        return 0 <= x < self.W and 0 <= z < self.H

    def validar_rampas(self):
        for z in range(self.H):
            for x in range(self.W):
                d = self.rampa[z][x]
                if d == '.':
                    continue
                dx, dz = {'^': (0, 1), 'v': (0, -1), '>': (1, 0), '<': (-1, 0)}[d]
                if not self.dentro(x + dx, z + dz):
                    self.fallo(f'rampa en x={x} z={z} sube hacia fuera del mapa')
                if self.alt[z + dz][x + dx] <= self.alt[z][x]:
                    self.fallo(f'rampa en x={x} z={z}: la celda vecina no es más alta')

    def esquinas(self, x, z):
        """Alturas (en unidades) de las esquinas SO, SE, NE, NO de la celda."""
        h = self.alt[z][x] * PASO
        d = self.rampa[z][x]
        if d == '.':
            return [h, h, h, h]
        dx, dz = {'^': (0, 1), 'v': (0, -1), '>': (1, 0), '<': (-1, 0)}[d]
        a = self.alt[z + dz][x + dx] * PASO
        return {'^': [h, h, a, a], 'v': [a, a, h, h], '>': [h, a, a, h], '<': [a, h, h, a]}[d]

    def altura_en(self, x, z):
        """x, z en unidades."""
        cx, cz = int(x // CEL), int(z // CEL)
        if not self.dentro(cx, cz):
            return 0
        so, se, ne, no = self.esquinas(cx, cz)
        fx, fz = (x - cx * CEL) / CEL, (z - cz * CEL) / CEL
        return int(so * (1 - fx) * (1 - fz) + se * fx * (1 - fz) + ne * fx * fz + no * (1 - fx) * fz)

    def leer_objetos(self, lineas):
        self.obj = []
        ids = set()
        for s in lineas:
            p = s.split()
            if len(p) < 5:
                self.fallo(f'[objetos]: «{s}» debe ser: id tipo x z giro [clave=valor]')
            ident, tipo = p[0], p[1]
            if ident in ids:
                self.fallo(f'id repetido: {ident}')
            ids.add(ident)
            if tipo not in TIPOS_OBJ:
                self.fallo(f'objeto {ident}: tipo «{tipo}» desconocido')
            props = {}
            for kv in p[5:]:
                if '=' not in kv:
                    self.fallo(f'objeto {ident}: propiedad «{kv}» sin «=»')
                k, v = kv.split('=', 1)
                props[k] = v
            x, z, giro = float(p[2]), float(p[3]), int(p[4])
            if tipo not in DECORATIVOS:
                if not self.dentro(int(x), int(z)):
                    self.fallo(f'objeto {ident} fuera del mapa')
                if self.mat(int(x), int(z)) in ('MURO', 'REJA') and tipo != 'hueco':        # el hueco va EN la reja
                    self.fallo(f'objeto {ident} dentro de un muro (x={p[2]} z={p[3]})')
            self.obj.append(dict(id=ident, tipo=tipo, x=x, z=z, giro=giro, p=props))
        for o in self.obj:
            for k in ('enlace',):
                if k in o['p'] and o['p'][k] not in ids:
                    self.fallo(f'objeto {o["id"]}: enlace a un id inexistente «{o["p"][k]}»')
        for o in self.obj:
            v = o['p'].get('aparato')
            if v is not None and v not in VALORES:
                self.fallo(f'objeto {o["id"]}: aparato desconocido «{v}»')
        if len(self.obj) > 96:
            self.fallo('demasiados objetos: el máximo es 96')
        if sum(o['tipo'] == 'mapache' for o in self.obj) > 9:
            self.fallo('demasiados mapaches: el máximo es 9')
        if sum(o['tipo'] == 'puerta' for o in self.obj) > 8:
            self.fallo('demasiadas puertas: el máximo es 8')
        if 'inicio' not in self.datos:
            self.fallo('[datos]: falta inicio = x z giro')
        ix, iz = [float(a) for a in self.datos['inicio'].split()[:2]]
        if not self.dentro(int(ix), int(iz)) or self.mat(int(ix), int(iz)) in ('MURO', 'REJA', 'FOSO', 'AGUA'):
            self.fallo('el inicio no está sobre un suelo')

    # ------------------------------------------------------------- malla
    def ordenar_sectores(self):
        """Primero lo que se ve siempre, después los bordes y al final los adornos: de lejos se dibuja solo el principio."""
        rango = lambda c: 2 if c[2] == C_ADORNO else 1 if c[2] == C_BORDE else 0
        for s in self.sectores:
            caras = sorted(s['c'], key=rango)
            nuevos, indice, lista = [], {}, []
            cortes_v, cortes_c = [], []
            for r in range(3):
                for ids, normal, tipo in caras:
                    if rango((ids, normal, tipo)) != r:
                        continue
                    nids = []
                    for i in ids:
                        if i not in indice:
                            indice[i] = len(nuevos)
                            nuevos.append(s['v'][i])
                        nids.append(indice[i])
                    lista.append((nids, normal, tipo))
                cortes_v.append(len(nuevos))
                cortes_c.append(len(lista))
            s['v'], s['c'], s['cv'], s['cc'] = nuevos, lista, cortes_v, cortes_c

    def cara(self, pts, cols, normal, tipo):
        cx = sum(p[0] for p in pts) / 4
        cz = sum(p[2] for p in pts) / 4
        sx = min(max(int(cx // (CEL * SECTOR)), 0), self.nsx - 1)
        sz = min(max(int(cz // (CEL * SECTOR)), 0), self.nsz - 1)
        sec = self.sectores[sz * self.nsx + sx]
        ids = []
        for p, c in zip(pts, cols):
            c = tuple(min(255, (v + 4) // 9 * 9) for v in c)     # colores escalonados: comparten vértices y paleta
            clave = (int(p[0]), int(p[1]), int(p[2]), c)
            if clave not in sec['indice']:
                sec['indice'][clave] = len(sec['v'])
                sec['v'].append(clave)
            ids.append(sec['indice'][clave])
        sec['c'].append((ids, normal, tipo))

    def sombra_esquina(self, i, j, h):
        """Cuántas de las 4 celdas que tocan el punto (i, j) quedan más altas que h."""
        n = 0
        for x, z, k in ((i - 1, j - 1, 2), (i, j - 1, 3), (i, j, 0), (i - 1, j, 1)):
            if self.dentro(x, z) and self.esquinas(x, z)[k] > h + PASO:
                n += 1
        return n

    def color_suelo(self, mat_letra, i, j, h, cel=None):
        """Color de un vértice de tapa en la esquina (i, j) de la rejilla."""
        nombre, base, _ = MATERIALES[mat_letra]
        if mat_letra in ALTERNOS and cel is not None and (cel[0] + cel[1]) % 2:
            base = ALTERNOS[mat_letra]
        f = 1.0
        calido = 0.0
        if nombre == 'PASTO':
            f *= 0.84 + 0.30 * suave(i, j, 2.3, 7) + 0.08 * (hash01(i, j, 3) - .5)
            calido = (suave(i, j, 3.1, 11) - .5) * 2.4
        elif nombre == 'GRAVA':
            f *= 0.86 + 0.28 * hash01(i, j, 5)
        elif nombre in ('CONCRETO', 'REJA'):
            f *= 0.91 + 0.14 * suave(i, j, 2.1, 9) + 0.09 * (hash01(i // 2, j // 2, 4) - .5)
            calido = (suave(i, j, 5.0, 13) - .5) * 1.3
        elif nombre == 'MADERA':
            f *= 0.94 + 0.12 * hash01(i, j, 8)
        elif nombre == 'AGUA':
            f *= 0.90 + 0.22 * suave(i, j, 1.7, 21)
        ao = self.sombra_esquina(i, j, h)
        f *= (1.0, 0.82, 0.72, 0.66, 0.62)[ao]
        return tono(base, f * min(1.0, luz((0, 1, 0))), calido)

    def baldosa(self, letra, x, z):
        """Alternancia de tono por tabla o lámina. El resto del suelo varía solo por vértice: así las caras vecinas
        comparten vértices (el vértice es lo más caro de la consola)."""
        nombre = MATERIALES[letra][0]
        if nombre == 'MADERA':
            return 1.0 if x % 2 == 0 else 0.84
        if nombre == 'LAMINA':
            return 1.08 if z % 2 == 0 else 0.90
        return 1.0

    def plana(self, x, z):
        return self.rampa[z][x] == '.'

    def tapas(self):
        hecho = [[False] * self.W for _ in range(self.H)]
        for z in range(self.H):
            for x in range(self.W):
                if hecho[z][x]:
                    continue
                letra = self.suelo[z][x]
                nombre = MATERIALES[letra][0]
                if not self.plana(x, z):
                    self.tapa_rampa(x, z)
                    hecho[z][x] = True
                    continue
                w = d = 1
                if nombre == 'MADERA':
                    opciones = [(1, 2)]
                elif nombre == 'LAMINA' and letra not in BALDOSAS_ANCHAS:
                    opciones = [(2, 1)]
                elif nombre == 'CINTA' or letra in ALTERNOS:
                    opciones = []
                else:
                    opciones = [(2, 2), (2, 1), (1, 2)]
                for aw, ad in opciones:
                    if x % aw or z % ad or not self.se_une(x, z, aw, ad, hecho):
                        continue
                    w, d = aw, ad
                    break
                for a in range(w):
                    for b in range(d):
                        hecho[z + b][x + a] = True
                h = self.alt[z][x] * PASO
                pts = [(x * CEL, -h, (z + d) * CEL), ((x + w) * CEL, -h, (z + d) * CEL),
                       ((x + w) * CEL, -h, z * CEL), (x * CEL, -h, z * CEL)]
                esq = [(x, z + d), (x + w, z + d), (x + w, z), (x, z)]
                f = self.baldosa(letra, x, z)
                cols = [tono(self.color_suelo(letra, i, j, h, (x, z)), f) for i, j in esq]
                tipo = C_AGUA if nombre == 'AGUA' else C_CINTA if nombre == 'CINTA' else C_SUELO
                if nombre == 'FOSO':
                    cols = [MATERIALES[letra][1]] * 4
                self.cara(pts, cols, N_ARRIBA, tipo)
                self.adornos(x, z, w, d, letra, h)

    def se_une(self, x, z, w, d, hecho):
        if x + w > self.W or z + d > self.H:
            return False
        for a in range(w):
            for b in range(d):
                if (hecho[z + b][x + a] or not self.plana(x + a, z + b) or self.suelo[z + b][x + a] != self.suelo[z][x]
                        or self.alt[z + b][x + a] != self.alt[z][x]):
                    return False
        # los puntos intermedios no deben tener una sombra distinta de la que da la interpolación
        h = self.alt[z][x] * PASO
        s = lambda i, j: self.sombra_esquina(i, j, h)
        if w == 2 and (2 * s(x + 1, z) != s(x, z) + s(x + 2, z) or 2 * s(x + 1, z + d) != s(x, z + d) + s(x + 2, z + d)):
            return False
        if d == 2 and (2 * s(x, z + 1) != s(x, z) + s(x, z + 2) or 2 * s(x + w, z + 1) != s(x + w, z) + s(x + w, z + 2)):
            return False
        return True

    def tapa_rampa(self, x, z):
        letra = self.suelo[z][x]
        so, se, ne, no = self.esquinas(x, z)
        d = self.rampa[z][x]
        # franjas antideslizantes: cuatro bandas a lo ancho de la subida
        for k in range(4):
            a, b = k / 4, (k + 1) / 4
            f = 1.10 if k % 2 == 0 else 0.90

            def punto(u, v):
                h = so * (1 - u) * (1 - v) + se * u * (1 - v) + ne * u * v + no * (1 - u) * v
                return ((x + u) * CEL, -h, (z + v) * CEL)
            if d in '^v':
                pts = [punto(0, b), punto(1, b), punto(1, a), punto(0, a)]
            else:
                pts = [punto(a, 1), punto(b, 1), punto(b, 0), punto(a, 0)]
            base = tono(MATERIALES[letra][1], f * min(1.0, luz((0, 1, 0))))
            self.cara(pts, [base] * 4, N_RAMPA, C_RAMPA)

    def adornos(self, x, z, w, d, letra, h):
        nombre = MATERIALES[letra][0]
        for a in range(w):
            for b in range(d):
                cx, cz = x + a, z + b
                r = hash01(cx, cz, 31)
                px = cx * CEL + 50 + int(hash01(cx, cz, 32) * 156)
                pz = cz * CEL + 50 + int(hash01(cx, cz, 33) * 156)
                if nombre == 'PASTO' and r < 0.07:          # matita
                    c1, c2 = (44, 126, 40), (128, 214, 76)
                    for dx, alto in ((-14, 36), (14, 50)):
                        pts = [(px + dx - 3, -h - alto, pz), (px + dx + 3, -h - alto + 4, pz), (px + dx + 10, -h, pz),
                               (px + dx - 10, -h, pz)]
                        self.cara(pts, [c2, c2, c1, c1], N_DOBLE, C_ADORNO)
                elif nombre == 'PASTO' and r > 0.96:        # flor
                    c = (255, 226, 70) if r > 0.98 else (250, 250, 244)
                    pts = [(px, -h - 3, pz + 17), (px + 17, -h - 3, pz), (px, -h - 3, pz - 17), (px - 17, -h - 3, pz)]
                    self.cara(pts, [c] * 4, N_ARRIBA, C_ADORNO)
                elif nombre == 'GRAVA':
                    for k in range(1):
                        qx = cx * CEL + 30 + int(hash01(cx, cz, 40 + k) * 190)
                        qz = cz * CEL + 30 + int(hash01(cx, cz, 50 + k) * 190)
                        t = 12 + int(hash01(cx, cz, 60 + k) * 12)
                        c = (214, 196, 158) if k else (126, 102, 80)
                        pts = [(qx - t, -h - 3, qz + t // 2), (qx + t // 2, -h - 3, qz + t),
                               (qx + t, -h - 3, qz - t // 2), (qx - t // 2, -h - 3, qz - t)]
                        self.cara(pts, [c] * 4, N_ARRIBA, C_ADORNO)

    def perfil(self, x, z, lado):
        """Alturas de la celda en los dos extremos de un borde, recorrido en orden de x o z creciente."""
        so, se, ne, no = self.esquinas(x, z)
        return {'E': (se, ne), 'O': (so, no), 'N': (no, ne), 'S': (so, se)}[lado]

    def paredes(self):
        lados = {'E': (1, 0, 'O', N_XM, (1, 0, 0)), 'O': (-1, 0, 'E', N_XN, (-1, 0, 0)),
                 'N': (0, 1, 'S', N_ZM, (0, 0, 1)), 'S': (0, -1, 'N', N_ZN, (0, 0, -1))}
        hechas = set()
        for lado, (dx, dz, opuesto, normal, vn) in lados.items():
            for z in range(self.H):
                for x in range(self.W):
                    w = self.pared_de(x, z, lado, dx, dz, opuesto)
                    if not w or (x, z, lado) in hechas:
                        continue
                    largo = 1
                    paso = (0, 1) if lado in 'EO' else (1, 0)
                    x2, z2 = x + paso[0], z + paso[1]
                    pos = z if lado in 'EO' else x
                    if pos % 2 == 0 and self.dentro(x2, z2) and self.suelo[z2][x2] == self.suelo[z][x]:
                        w2 = self.pared_de(x2, z2, lado, dx, dz, opuesto)
                        if w2 and w2 == w and w[0] == w[1] and w[2] == w[3]:
                            largo = 2
                            hechas.add((x2, z2, lado))
                    self.pared(x, z, lado, largo, w, normal, vn)

    def pared_de(self, x, z, lado, dx, dz, opuesto):
        nx, nz = x + dx, z + dz
        if not self.dentro(nx, nz):
            return None                     # el borde exterior del mapa no se ve
        a0, a1 = self.perfil(x, z, lado)
        b0, b1 = self.perfil(nx, nz, opuesto)
        if a0 <= b0 and a1 <= b1:
            return None
        return (a0, a1, min(a0, b0), min(a1, b1))

    def pared(self, x, z, lado, largo, w, normal, vn):
        letra = self.suelo[z][x]
        nombre, tapa, costado = MATERIALES[letra]
        a0, a1, b0, b1 = w
        if lado in 'EO':
            fx = (x + 1) * CEL if lado == 'E' else x * CEL
            p0, p1 = (fx, z * CEL), (fx, (z + largo) * CEL)
        else:
            fz = (z + 1) * CEL if lado == 'N' else z * CEL
            p0, p1 = (x * CEL, fz), ((x + largo) * CEL, fz)
        # orden en pantalla: izquierda y derecha vistos desde afuera
        izq, der = ((p0, a0, b0), (p1, a1, b1)) if lado in 'ES' else ((p1, a1, b1), (p0, a0, b0))
        alto = max(a0 - b0, a1 - b1)
        tramos = max(1, (alto + 767) // 768)
        k_luz = luz(vn)
        base_ext = max(1, max(a0, a1))
        for t in range(tramos):
            u, v = t / tramos, (t + 1) / tramos      # de arriba hacia abajo

            def alt(ext, q):
                return ext[1] - (ext[1] - ext[2]) * q
            pts = [(izq[0][0], -alt(izq, u), izq[0][1]), (der[0][0], -alt(der, u), der[0][1]),
                   (der[0][0], -alt(der, v), der[0][1]), (izq[0][0], -alt(izq, v), izq[0][1])]
            var = 1.0
            if nombre == 'ESTANTE' and t % 2:
                var *= 0.85
            fs = [1.05 - 0.22 * u, 1.05 - 0.22 * u, 1.05 - 0.22 * v, 1.05 - 0.22 * v]
            if t == tramos - 1:
                fs[2] *= 0.80
                fs[3] *= 0.80
            if nombre == 'FOSO' or min(b0, b1) <= 4 * PASO:     # paredes de foso: se oscurecen hacia abajo
                prof = lambda h: 0.30 + 0.70 * max(0, min(1, h / base_ext)) ** 1.6
                fs = [f * prof(-p[1]) for f, p in zip(fs, pts)]
            cols = [tono(costado, f * var * k_luz) for f in fs]
            self.cara(pts, cols, normal, C_PARED)
        self.labio(letra, lado, izq, der, a0, a1, b0, b1)

    def labio(self, letra, lado, izq, der, a0, a1, b0, b1):
        """Borde claro sobre la tapa: así se lee dónde se puede saltar o caer."""
        if min(a0 - b0, a1 - b1) < PASO * 2:
            return
        nombre, tapa, _ = MATERIALES[letra]
        g = 44 if nombre == 'MURO' else 32
        dx, dz = {'E': (-g, 0), 'O': (g, 0), 'N': (0, -g), 'S': (0, g)}[lado]
        c = tono((255, 244, 200) if nombre not in ('PASTO',) else (178, 232, 92), 1.0)
        c2 = tono(c, 0.86)
        # de afuera (borde) hacia adentro, con el mismo sentido que una tapa
        e0, e1 = (izq[0][0], -izq[1] - 3, izq[0][1]), (der[0][0], -der[1] - 3, der[0][1])
        i0, i1 = (e0[0] + dx, e0[1], e0[2] + dz), (e1[0] + dx, e1[1], e1[2] + dz)
        self.cara([i0, i1, e1, e0], [c2, c2, c, c], N_ARRIBA if a0 == a1 else N_RAMPA, C_BORDE)

    def caja_malla(self, x0, y0, z0, x1, y1, z1, letra):
        """Caja fija (puentes): las seis caras, en tramos de 2 m como mucho."""
        _, tapa, costado = MATERIALES[letra]
        nx = max(1, (x1 - x0 + 511) // 512)
        nz = max(1, (z1 - z0 + 511) // 512)
        xs = [x0 + (x1 - x0) * i // nx for i in range(nx + 1)]
        zs = [z0 + (z1 - z0) * i // nz for i in range(nz + 1)]
        for i in range(nx):
            for j in range(nz):
                a, b, c, d = xs[i], xs[i + 1], zs[j], zs[j + 1]
                t = tono(tapa, 1.0 if (i + j) % 2 == 0 else 0.86)
                self.cara([(a, -y1, d), (b, -y1, d), (b, -y1, c), (a, -y1, c)], [t] * 4, N_ARRIBA, C_SUELO)
                t = tono(costado, 0.55)
                self.cara([(a, -y0, c), (b, -y0, c), (b, -y0, d), (a, -y0, d)], [t] * 4, N_ABAJO, C_PARED)
                l = tono((250, 236, 190), 1.0)
                for z_, adentro, normal_ in ((c, 24, 0), (d, -24, 0)):
                    if (z_ == z0 and j == 0 and adentro > 0) or (z_ == z1 and j == nz - 1 and adentro < 0):
                        self.cara([(a, -y1 - 3, max(z_, z_ + adentro)), (b, -y1 - 3, max(z_, z_ + adentro)),
                                   (b, -y1 - 3, min(z_, z_ + adentro)), (a, -y1 - 3, min(z_, z_ + adentro))],
                                  [l] * 4, N_ARRIBA, C_BORDE)
        for normal, vn in ((N_ZN, (0, 0, -1)), (N_ZM, (0, 0, 1))):
            for i in range(nx):
                a, b = xs[i], xs[i + 1]
                z = z0 if normal == N_ZN else z1
                if normal == N_ZM:
                    a, b = b, a
                c1, c2 = tono(costado, 1.1 * luz(vn)), tono(costado, 0.8 * luz(vn))
                self.cara([(a, -y1, z), (b, -y1, z), (b, -y0, z), (a, -y0, z)], [c1, c1, c2, c2], normal, C_PARED)
        for normal, vn in ((N_XN, (-1, 0, 0)), (N_XM, (1, 0, 0))):
            for j in range(nz):
                a, b = zs[j], zs[j + 1]
                x = x0 if normal == N_XN else x1
                if normal == N_XN:
                    a, b = b, a
                c1, c2 = tono(costado, 1.1 * luz(vn)), tono(costado, 0.8 * luz(vn))
                self.cara([(x, -y1, a), (x, -y1, b), (x, -y0, b), (x, -y0, a)], [c1, c1, c2, c2], normal, C_PARED)

    def rejas(self):
        metal, punta = (74, 90, 122), (232, 196, 70)
        for z in range(self.H):
            for x in range(self.W):
                if self.mat(x, z) != 'REJA':
                    continue
                h = self.alt[z][x] * PASO
                # va a lo largo de x si la vecina este u oeste es reja o muro
                eje_x = any(self.dentro(x + d, z) and self.mat(x + d, z) in ('REJA', 'MURO') for d in (-1, 1))

                def tabla(u0, u1, y0, y1, c):
                    if eje_x:
                        zz = z * CEL + 128
                        pts = [(x * CEL + u0, -h - y1, zz), (x * CEL + u1, -h - y1, zz), (x * CEL + u1, -h - y0, zz),
                               (x * CEL + u0, -h - y0, zz)]
                    else:
                        xx = x * CEL + 128
                        pts = [(xx, -h - y1, z * CEL + u0), (xx, -h - y1, z * CEL + u1), (xx, -h - y0, z * CEL + u1),
                               (xx, -h - y0, z * CEL + u0)]
                    self.cara(pts, [c, c, tono(c, .7), tono(c, .7)], N_DOBLE, C_REJA)
                if self.suelo[z][x] in VIDRIOS:      # vidriera: marco de aluminio, zócalo y dos reflejos
                    alu, brillo = (132, 146, 176), (196, 232, 250)
                    tabla(0, 14, 0, 440, alu)
                    tabla(0, 256, 0, 74, (104, 120, 160))
                    tabla(0, 256, 424, 448, alu)
                    tabla(70, 92, 250, 390, brillo)
                    tabla(112, 122, 200, 340, brillo)
                else:
                    for u in (20, 84, 148, 212):
                        tabla(u, u + 20, 0, 430, metal)
                        tabla(u, u + 20, 430, 466, punta)
                    tabla(0, 256, 90, 112, metal)
                    tabla(0, 256, 370, 392, metal)
                if eje_x:
                    self.cajas.append((x * CEL, h, z * CEL + 104, x * CEL + 256, h + 512, z * CEL + 152, 'REJA'))
                else:
                    self.cajas.append((x * CEL + 104, h, z * CEL, x * CEL + 152, h + 512, z * CEL + 256, 'REJA'))

    def montar(self):
        usar_materiales(self.num)
        self.nsx = (self.W + SECTOR - 1) // SECTOR
        self.nsz = (self.H + SECTOR - 1) // SECTOR
        self.sectores = [dict(v=[], c=[], indice={}) for _ in range(self.nsx * self.nsz)]
        self.cajas = []
        self.tapas()
        self.paredes()
        self.rejas()
        for o in self.obj:
            if o['tipo'] == 'puente':
                p = o['p']
                x0, z0 = int(o['x'] * CEL), int(o['z'] * CEL)
                y1 = int(p['arriba']) * PASO
                caja = (x0, y1 - int(p.get('grosor', 1)) * PASO, z0, x0 + int(p.get('largo', 1)) * CEL, y1,
                        z0 + int(p.get('ancho', 1)) * CEL)
                letra = p.get('material', 'm')
                if letra not in MATERIALES:
                    self.fallo(f'objeto {o["id"]}: material «{letra}» desconocido')
                self.caja_malla(*caja, letra)
                self.cajas.append(caja + (MATERIALES[letra][0],))
            elif o['tipo'] in SOLIDOS:      # solo colisión: el modelo se dibuja aparte
                mx, mz, alto = SOLIDOS[o['tipo']]
                if o['giro'] % 2048 == 1024:
                    mx, mz = mz, mx
                x, z = int(o['x'] * CEL + CEL / 2), int(o['z'] * CEL + CEL / 2)
                y = self.altura_en(x, z)
                self.cajas.append((x - mx, y, z - mz, x + mx, y + alto, z + mz, 'MADERA'))
        self.ordenar_sectores()
        for i, s in enumerate(self.sectores):
            if len(s['v']) > MAX_VERT_SECTOR:
                self.fallo(f'el sector {i} tiene {len(s["v"])} vértices; el máximo es {MAX_VERT_SECTOR}')

    # ------------------------------------------------------------- salida
    def objeto_c(self, o):
        p, t = o['p'], o['tipo']
        x, z = int(o['x'] * CEL + CEL / 2), int(o['z'] * CEL + CEL / 2)
        if t == 'puente':
            x, z = int(o['x'] * CEL), int(o['z'] * CEL)
        y = self.altura_en(x, z) if t != 'puente' and 0 <= x < self.W * CEL and 0 <= z < self.H * CEL else \
            int(p.get('arriba', 0)) * PASO
        if t == 'arbol':
            y = int(p.get('arriba', 12)) * PASO
        a = [0] * 6
        texto = '0'
        a[0] = next((i for i, d in enumerate(self.obj) if d['id'] == p.get('enlace')), -1)
        for clave, i in PARAMETROS.get(t, {}).items():
            v = p.get(clave, '0')
            a[i] = VALORES[v] if v in VALORES else int(float(v))
        if t == 'puerta' and not a[1]:
            a[1] = 1
        a[5] = int(p.get('remoto', 0))
        if t == 'plataforma':
            a = [int(float(p['hasta_x']) * CEL + 128), int(float(p['hasta_z']) * CEL + 128), int(p.get('lado', 2)) * CEL // 2,
                 int(p.get('grosor', 1)) * PASO, int(p.get('vel', 8)), int(p.get('espera', 45))]
            y = int(p['arriba']) * PASO - a[3]
        elif t == 'estatua':
            quien = {'beto': 0, 'tejon': 1, 'mapache': 2}
            if p.get('quien') not in quien:
                self.fallo(f'objeto {o["id"]}: quien= debe ser beto, tejon o mapache')
            a[0] = quien[p['quien']]
            a[1] = 0
            if 'hasta_x' in p:
                a[1], a[2], a[3] = 1, int(float(p['hasta_x']) * CEL + 128), int(float(p['hasta_z']) * CEL + 128)
        elif t in ('cartel', 'vigi'):
            texto = '"%s"' % p.get('texto', '').replace('_', ' ').replace('"', "'")
        return '{"%s", OBJ_%s, %d, %d, %d, %d, {%s}, %s}' % (o['id'], t.upper(), x, y, z, o['giro'] & 4095,
                                                            ','.join(map(str, a)), texto)

    def escribir(self):
        usar_materiales(self.num)
        n = f'{self.num:02d}'
        paleta = {}
        nverts, ncaras, secs = [], [], []
        for s in self.sectores:
            secs.append(s)
        for s in self.sectores:
            for v in s['v']:
                paleta.setdefault(v[3], len(paleta))
        if len(paleta) > 256:          # demasiados tonos: se juntan los más parecidos
            usos = {}
            for s in self.sectores:
                for v in s['v']:
                    usos[v[3]] = usos.get(v[3], 0) + 1
            elegidos = sorted(usos, key=lambda c: -usos[c])[:256]
            paleta = {c: i for i, c in enumerate(elegidos)}
            for c in usos:
                if c not in paleta:
                    paleta[c] = paleta[min(elegidos, key=lambda e: sum((a - b) ** 2 for a, b in zip(c, e)))]
        alt, mat, ram = bytearray(), bytearray(), bytearray()
        for z in range(self.H):
            for x in range(self.W):
                alt.append(self.alt[z][x])
                m = self.mat(x, z)
                mat.append(ORDEN_MAT.index(m))
                d = self.rampa[z][x]
                if m == 'CINTA':
                    if d != '.':
                        self.fallo(f'x={x} z={z}: una cinta no puede ser rampa')
                    ram.append(DIRECCIONES[self.suelo[z][x]] << 4)
                else:
                    ram.append(DIRECCIONES.get(d, 0))
        # el orden de este flujo es el que lee nivel_cargar()
        flujo = bytearray(alt + mat + ram)
        verts = []
        for s in self.sectores:
            verts.extend(s['v'])
        for k in range(3):                      # x, y, z como diferencias, separando byte bajo y alto
            ant = 0
            dif = []
            for v in verts:
                dif.append((v[k] - ant) & 0xffff)
                ant = v[k]
            flujo += bytes(d & 255 for d in dif) + bytes(d >> 8 for d in dif)
        flujo += bytes(paleta[v[3]] for v in verts)
        caras = [c for s in self.sectores for c in s['c']]
        flujo += bytes(c[1] | c[2] << 3 for c in caras)
        difs = [[] for _ in range(4)]
        for s in self.sectores:
            sig = 0
            for ids, _, _ in s['c']:
                for k in range(4):
                    difs[k].append((ids[k] - sig) & 0xffff)
                    sig = max(sig, ids[k] + 1)
        for k in range(4):
            flujo += bytes(d & 255 for d in difs[k]) + bytes(d >> 8 for d in difs[k])
        comp = comprimir(bytes(flujo))
        assert descomprimir(comp, len(flujo)) == bytes(flujo)
        if len(verts) > MAX_VERTS or len(caras) > MAX_CARAS:
            self.fallo(f'{len(verts)} vértices y {len(caras)} caras: el máximo es {MAX_VERTS} y {MAX_CARAS}')

        for s in self.sectores:
            if s['v']:
                xs, ys, zs = [[p[k] for p in s['v']] for k in range(3)]
                cx, cy, cz = (min(xs) + max(xs)) // 2, (min(ys) + max(ys)) // 2, (min(zs) + max(zs)) // 2
                semi = [(max(a) - min(a)) // 2 + 1 for a in (xs, ys, zs)]
            else:
                cx = cy = cz = 0
                semi = [0, 0, 0]
            nverts.append('{{%d,%d,%d},{%d,%d,%d},%d,%d,%d,%d}' % (*s['cv'], *s['cc'], cx, cy, cz, int(math.hypot(*semi)) + 1))
        lista = lambda nombre, tipo, datos, por: (f'static const {tipo} {nombre}[] = {{\n' +
                                                 ',\n'.join(','.join(datos[i:i + por]) for i in range(0, len(datos), por))
                                                 + '\n};\n') if datos else f'static const {tipo} {nombre}[1];\n'
        ix, iz, ig = self.datos['inicio'].split()
        ix, iz = int(float(ix) * CEL + 128), int(float(iz) * CEL + 128)
        c = '#include "../nivel.h"\n#include "zonas.h"\n'
        c += lista('datos', 'uint8_t', [str(b) for b in comp], 32)
        tonos = [None] * (max(paleta.values()) + 1)
        for col, i in paleta.items():
            if tonos[i] is None:
                tonos[i] = col
        c += lista('tonos', 'uint32_t', [f'0x{r | g << 8 | b << 16:06x}' for r, g, b in tonos], 8)
        c += lista('sectores', 'Sector', nverts, 3)
        c += lista('cajas', 'CajaFija', ['{%d,%d,%d,%d,%d,%d,MAT_%s}' % k for k in self.cajas], 1)
        c += lista('objetos', 'Objeto', [self.objeto_c(o) for o in self.obj], 1)
        puestos = []
        for t in self.tejon:
            if t[0] == 'puesto' and len(t) >= 5:
                puestos.append('{%d,%d,%d,%d,%d}' % (int(float(t[1]) * CEL + 128), int(float(t[2]) * CEL + 128), int(t[3]), int(t[4]),
                                                     1 if t[5:] == ['duerme'] else 0))
            else:
                self.fallo('[tejon]: cada línea es «puesto x z giro pasos [duerme]»')
        c += lista('puestos', 'Puesto', puestos, 4)
        cams = []
        for t in self.camaras:
            if len(t) < 7:
                self.fallo('[camaras]: id x z altura giro cabeceo nombre')
            cams.append('{%d,%d,%d,%d,%d,"%s"}' % (int(float(t[1]) * CEL + 128), int(t[3]) * PASO, int(float(t[2]) * CEL + 128),
                                                   int(t[4]), int(t[5]), ' '.join(t[6:])))
        c += lista('camaras', 'CamaraFija', cams, 1)
        nombre = self.datos.get('nombre', 'Sin nombre').replace('"', "'")
        limpio = lambda k: '"%s"' % self.datos.get(k, '').replace('"', "'")
        textos = limpio('objetivo') + ', { ' + ', '.join(limpio('pista%d' % i) for i in (1, 2, 3)) + ' }'
        pal = self.datos.get('paleta', 'dia')
        if pal not in PALETAS:
            self.fallo(f'paleta desconocida «{pal}» (hay: {", ".join(PALETAS)})')
        c += (f'const Nivel nivel_{n} = {{ "{nombre}", {self.num}, {int(self.datos.get("modulo", 0))}, '
              f'{self.W}, {self.H}, {PALETAS.index(pal)}, {self.nsx * self.nsz}, {len(self.obj)}, {len(self.cajas)}, {len(puestos)}, '
              f'{len(cams)}, {ix}, {iz}, {int(ig)}, {len(verts)}, {len(caras)}, datos, tonos, sectores, cajas, objetos, puestos, camaras, '
              f'{textos}, {int(self.datos.get("carton", 0))}, {int(float(self.datos.get("vista", 11)) * CEL)} }};\n')
        guardar(f'nivel_{n}.c', c)
        total = len(comp) + 4 * len(tonos) + 12 * len(nverts) + 14 * len(self.cajas) + 28 * len(self.obj)
        print(f'nivel {n} «{nombre}» {self.W}x{self.H}: {len(caras)} caras, {len(verts)} vértices, {len(tonos)} tonos; '
              f'en el programa {total / 1024:.1f} KB ({len(flujo) / 1024:.0f} KB sin comprimir)')


def main():
    rutas = sys.argv[1:] or sorted(glob.glob(NIVELES + '/*.txt'))
    if not rutas:
        sys.exit('no hay niveles en ' + NIVELES)
    try:
        niveles = [Nivel(r) for r in rutas]
        nums = [n.num for n in niveles]
        if len(set(nums)) != len(nums):
            raise Error('hay dos niveles con el mismo número')
        for n in niveles:
            n.montar()
            n.escribir()
    except Error as e:
        sys.exit(f'error de nivel: {e}')
    if not sys.argv[1:]:
        c = '#include "../nivel.h"\n' + ''.join(f'extern const Nivel nivel_{n.num:02d};\n' for n in niveles)
        c += 'const Nivel *const niveles[] = { ' + ', '.join(f'&nivel_{n.num:02d}' for n in niveles) + ' };\n'
        c += f'const int niveles_total = {len(niveles)};\n'
        guardar('niveles.c', c)
        h = '// Generado por gen_niveles.py: números de los tipos de objeto y aparatos de las zonas.\n#pragma once\n'
        h += ''.join(f'#define OBJ_{t.upper()} {i}\n' for t, i in zonas_carga.tipos())
        h += ''.join(f'#define AP_{t.upper()} {i}\n' for t, i in zonas_carga.aparatos())
        guardar('zonas.h', h)
        rgb = lambda c: 'RGB(%d, %d, %d)' % c
        c = '#include "../nivel.h"\nconst Paleta paletas[] = {\n' + ''.join(
            '    { %s, %d },\n' % (', '.join(rgb(q) for q in v[:6]), v[6]) for v in TABLA_PALETAS.values()) + '};\n'
        guardar('paletas.c', c)
        sobran = set(glob.glob(os.path.join(GEN, 'nivel_*.c'))) - {os.path.join(GEN, f'nivel_{n.num:02d}.c') for n in niveles}
        for f in sobran:
            os.remove(f)


if __name__ == '__main__':
    main()
