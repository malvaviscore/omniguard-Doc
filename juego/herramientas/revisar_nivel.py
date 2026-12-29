"""Comprueba sobre el mapa que un nivel se puede terminar, con las medidas reales de Beto.

    python revisar_nivel.py [niveles/01_primero.txt ...]     (sin argumentos, todos)

Recorre las celdas desde el inicio y revisa: casilleros, mapaches, credencial y la vuelta a la patrulla
con el mapache en brazos. Es una cota de alcance, no juega: no sabe de miradas, puertas cerradas (las da
por abiertas si algo las manda) ni plataformas en marcha.
"""
import glob
import os
import sys

import zonas_carga
from gen_niveles import CEL, NIVELES, SOLIDOS, Error, Nivel
import zonas_carga

# En pasos de altura (0,25 m)
CAMINA = 2          # con un mapache en brazos: salto corto, sin colgarse
SALTA = 5           # salto de 1,25 m
CUELGA = 7          # salta, se cuelga y trepa: 1,75 m
CAJON = 4           # alto de un cajón
FOSO_MAX = 3        # celdas que se cruzan corriendo
PARED = ('MURO', 'REJA')
HUECO = ('FOSO', 'AGUA')
LADOS = ((1, 0), (-1, 0), (0, 1), (0, -1))


class Mapa:
    def __init__(self, n):
        self.n = n
        self.enlaces = [g for _, m in zonas_carga.cargar() if hasattr(m, 'enlaces') for g in m.enlaces(n)]
        self.piso = {}
        tapadas = set()
        for o in n.obj:
            if o['tipo'] in SOLIDOS and o['tipo'] not in ('tarima',):
                tapadas.add((int(o['x']), int(o['z'])))
        for z in range(n.H):
            for x in range(n.W):
                m = n.mat(x, z)
                if m not in PARED and m not in HUECO and (x, z) not in tapadas:
                    self.piso[(x, z)] = n.alt[z][x]
        for o in n.obj:         # plataformas: se sube a ellas en cualquier punto del recorrido
            if o['tipo'] == 'plataforma':
                lado = int(o['p'].get('lado', 2))
                x0, x1 = sorted((o['x'], float(o['p'].get('hasta_x', o['x']))))
                z0, z1 = sorted((o['z'], float(o['p'].get('hasta_z', o['z']))))
                for z in range(int(z0), int(z1) + lado):
                    for x in range(int(x0), int(x1) + lado):
                        if (x, z) in self.piso:
                            self.piso[(x, z)] = int(o['p']['arriba'])
        for o in n.obj:         # puentes: se camina por arriba
            if o['tipo'] == 'puente':
                for dz in range(int(o['p'].get('ancho', 1))):
                    for dx in range(int(o['p'].get('largo', 1))):
                        self.piso[(int(o['x']) + dx, int(o['z']) + dz)] = int(o['p']['arriba'])
        for _, z in zonas_carga.cargar():      # lo que una zona hace transitable (balsas, globos...)
            if hasattr(z, 'revisar'):
                z.revisar(n, self.piso)

    def vecinos(self, c, h, sube, saltos):
        x, z = c
        for grupo in self.enlaces:      # balanzas y ascensores de zona: de cualquier piso a cualquiera
            if c in grupo or any(abs(x - a) + abs(z - b) == 1 for a, b in grupo):
                for d in grupo:
                    for dx, dz in LADOS + ((0, 0),):
                        e = (d[0] + dx, d[1] + dz)
                        if e in self.piso and e != c:
                            yield e
        for dx, dz in LADOS:
            d = (x + dx, z + dz)
            if d in self.piso:
                if self.piso[d] - h <= sube:
                    yield d
            elif saltos:        # saltar un foso o el agua
                for k in range(2, FOSO_MAX + 2):
                    e = (x + dx * k, z + dz * k)
                    medio = [(x + dx * i, z + dz * i) for i in range(1, k)]
                    if not all(self.n.dentro(*m) and self.n.mat(*m) in HUECO for m in medio):
                        break
                    if e in self.piso and self.piso[e] - h <= 1:
                        yield e

    def alcance(self, desde, sube, saltos=True, cajones=()):
        """Celdas a las que se llega desde «desde». «cajones»: lugares donde puede haber un cajón de escalón."""
        visto = {desde}
        cola = [desde]
        while cola:
            c = cola.pop()
            h = self.piso[c]
            sig = list(self.vecinos(c, h, sube, saltos))
            if sube >= SALTA:           # lo que suma cada zona (vapor, resortes…): zonas/*.py, «alcance»
                for _, z in zonas_carga.cargar():
                    if hasattr(z, 'alcance'):
                        z.alcance(self, c, h, sig)
                sig = [d for d in sig if d in self.piso]
            if sube >= SALTA:
                for dx, dz in LADOS:
                    k = (c[0] + dx, c[1] + dz)
                    if k in cajones and self.piso[k] + CAJON - h <= SALTA:
                        for ex, ez in LADOS:
                            t = (k[0] + ex, k[1] + ez)
                            if t in self.piso and self.piso[t] - (self.piso[k] + CAJON) <= CUELGA:
                                sig.append(t)
            for d in sig:
                if d not in visto:
                    visto.add(d)
                    cola.append(d)
        return visto

    def cajones(self, desde):
        """Dónde puede quedar cada cajón: se empuja o se arrastra por piso parejo (o hacia abajo)."""
        pie = self.alcance(desde, CUELGA)
        lugares = set()
        for o in self.n.obj:
            if o['tipo'] != 'cajon':
                continue
            inicio = (int(o['x']), int(o['z']))
            visto, cola = {inicio}, [inicio]
            while cola:
                c = cola.pop()
                for dx, dz in LADOS:
                    d = (c[0] + dx, c[1] + dz)
                    atras, adelante = (c[0] - dx, c[1] - dz), (c[0] + 2 * dx, c[1] + 2 * dz)
                    if d in visto or d not in self.piso or self.piso[d] > self.piso[c]:
                        continue
                    empuja = atras in pie and self.piso[atras] == self.piso[c]
                    arrastra = d in pie and adelante in self.piso and self.piso[adelante] == self.piso[d]
                    if empuja or arrastra:
                        visto.add(d)
                        cola.append(d)
            lugares |= visto
        return lugares


def cerca(celdas, o, radio=1.5):
    x, z = o['x'], o['z']
    return [c for c in celdas if (c[0] - x) ** 2 + (c[1] - z) ** 2 <= radio * radio]


def revisar(ruta):
    n = Nivel(ruta)
    m = Mapa(n)
    ix, iz = [int(float(a)) for a in n.datos['inicio'].split()[:2]]
    if (ix, iz) not in m.piso:
        return ['el inicio no está sobre el piso']
    cajones = m.cajones((ix, iz))
    libre = m.alcance((ix, iz), CUELGA, cajones=cajones)
    fallos = []
    patrullas = [o for o in n.obj if o['tipo'] == 'patrulla']
    for o in n.obj:
        t = o['tipo']
        if t == 'mapache' and not cerca(libre, o) and any(d['tipo'] == 'tablon' for d in n.obj):
            continue            # está del otro lado del tablón: se lo atrae con galletas y viento
        if t in ('casillero', 'mapache', 'credencial', 'palanca') and not cerca(libre, o):
            fallos.append(f'no se llega a {o["id"]} ({t})')
        if t == 'mapache' and patrullas and cerca(libre, o):
            vuelta = m.alcance(cerca(libre, o)[0], CAMINA, saltos=False)
            cajon_abierto = any(d['tipo'] == 'cajonabierto' for d in n.obj)
            if not any(cerca(vuelta, p, 2.0) for p in patrullas) and not cajon_abierto:
                fallos.append(f'con {o["id"]} en brazos no se llega a la patrulla')
    if any(o['tipo'] == 'mapache' for o in n.obj) and not patrullas:
        fallos.append('hay mapaches y no hay patrulla')
    return fallos


def main():
    rutas = sys.argv[1:] or sorted(glob.glob(NIVELES + '/*.txt'))
    mal = 0
    for r in rutas:
        try:
            fallos = revisar(r)
        except Error as e:
            fallos = [str(e)]
        print(os.path.basename(r) + ': ' + ('se puede terminar' if not fallos else '; '.join(fallos)))
        mal += bool(fallos)
    sys.exit(1 if mal else 0)


if __name__ == '__main__':
    main()
