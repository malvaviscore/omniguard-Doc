# -*- coding: utf-8 -*-
"""Verifica que J5 (principal, hembra) y J10 (frontal, macho) coincidan pad a pad en coordenadas de placa.
Ejecutar con el python de KiCad 10:  "C:\\Program Files\\KiCad\\10.0\\bin\\python.exe" verificar_b2b.py
Imprime, por pin, la posicion (x;y respecto del borde sup. izq. del contorno) en cada placa y la diferencia.
"""
import os
import sys

import pcbnew

HERE = os.path.dirname(os.path.abspath(__file__))
KICAD = os.path.abspath(os.path.join(HERE, '..'))


def pads(key, name, ref):
    b = pcbnew.LoadBoard(os.path.join(KICAD, key, name + '.kicad_pcb'))
    lefts = [g.GetBoundingBox().GetLeft() for g in b.GetDrawings() if g.GetLayer() == pcbnew.Edge_Cuts]
    tops = [g.GetBoundingBox().GetTop() for g in b.GetDrawings() if g.GetLayer() == pcbnew.Edge_Cuts]
    x0, y0 = min(lefts) + pcbnew.FromMM(0.05), min(tops) + pcbnew.FromMM(0.05)
    fp = b.FindFootprintByReference(ref)
    return {p.GetNumber(): (pcbnew.ToMM(p.GetPosition().x - x0), pcbnew.ToMM(p.GetPosition().y - y0)) for p in fp.Pads()}


def main():
    a = pads('principal', 'epsilon1-principal', 'J5')
    c = pads('frontal', 'epsilon1-frontal', 'J10')
    mal = 0
    for n in sorted(a, key=int):
        dx, dy = c[n][0] - a[n][0], c[n][1] - a[n][1]
        # tolerancia 0,2 mm en Y: los lands del socket (+-1,80) y del header (+-1,95) oficiales difieren; los ejes de pin coinciden
        ok = abs(dx) < 0.05 and abs(dy) < 0.2
        mal += 0 if ok else 1
        print('pin %2s  J5 (%6.2f;%7.2f)  J10 (%6.2f;%7.2f)  d=(%5.2f;%5.2f) %s' % (n, a[n][0], a[n][1], c[n][0], c[n][1], dx, dy, 'ok' if ok else 'NO'))
    print('Pines desalineados:', mal)
    return mal


if __name__ == '__main__':
    sys.exit(1 if main() else 0)
