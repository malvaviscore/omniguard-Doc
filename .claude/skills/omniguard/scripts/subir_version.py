#!/usr/bin/env python3
"""Cambia el número de versión de OmniGuard en los archivos que lo llevan, sin BOM y sin tocar nada más.

Uso: python subir_version.py X.Y.Z [--ver]      (--ver muestra lo que haría, sin escribir)
"""
import json
import re
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding='utf-8')
sys.stderr.reconfigure(encoding='utf-8')
OMNI = Path(__file__).resolve().parents[4] / 'omnicontrol'
# Archivo -> cuántas veces aparece la versión propia (las primeras; el resto del lock son dependencias).
ARCHIVOS = {'desktop/package.json': 1, 'desktop/package-lock.json': 2, 'nvr-agent/package.json': 1}


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if len(args) != 1 or not re.fullmatch(r'\d+\.\d+\.\d+', args[0]):
        sys.exit(__doc__)
    nueva = args[0]
    actual = json.loads((OMNI / 'desktop/package.json').read_text('utf-8-sig'))['version']
    if tuple(map(int, nueva.split('.'))) <= tuple(map(int, actual.split('.'))):
        sys.exit(f'La versión actual es {actual}: {nueva} no es posterior.')
    cambios = []
    for nombre, veces in ARCHIVOS.items():
        ruta = OMNI / nombre
        texto = ruta.read_bytes().decode('utf-8-sig')
        nuevo, n = re.subn(rf'("version":\s*"){re.escape(actual)}"', rf'\g<1>{nueva}"', texto, count=veces)
        d = json.loads(nuevo)
        propias = [d['version']] + ([d['packages']['']['version']] if 'packages' in d else [])
        if n != veces or set(propias) != {nueva}:
            sys.exit(f'{nombre}: no se encontró {actual} donde se esperaba. No se cambió nada.')
        cambios.append((ruta, nuevo))
    for ruta, nuevo in cambios:
        if '--ver' not in sys.argv:
            ruta.write_bytes(nuevo.encode('utf-8'))
        print(f'{ruta.relative_to(OMNI)}: {actual} -> {nueva}')
    if '--ver' in sys.argv:
        print('Solo muestra: no se escribió nada.')


main()
