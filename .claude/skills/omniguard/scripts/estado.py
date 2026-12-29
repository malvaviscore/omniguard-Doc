#!/usr/bin/env python3
"""Estado real de OmniGuard. Solo lee: no instala, no cambia y no muestra secretos.

Uso: python estado.py [--raspberry]
"""
import hashlib
import json
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

sys.stdout.reconfigure(encoding='utf-8')
sys.stderr.reconfigure(encoding='utf-8')
OMNI = Path(__file__).resolve().parents[4] / 'omnicontrol'
PI = 'server@192.168.1.11'
AVISOS = []


def version_json(ruta):
    datos = ruta.read_bytes()
    if datos.startswith(b'\xef\xbb\xbf'):
        AVISOS.append(f'{ruta.relative_to(OMNI)} tiene BOM')
    return json.loads(datos.decode('utf-8-sig'))


def codigo():
    lock = version_json(OMNI / 'desktop/package-lock.json')
    versiones = {
        'desktop/package.json': version_json(OMNI / 'desktop/package.json')['version'],
        'desktop/package-lock.json': lock['version'],
        'desktop/package-lock.json (raíz)': lock['packages']['']['version'],
        'nvr-agent/package.json': version_json(OMNI / 'nvr-agent/package.json')['version'],
    }
    v = versiones['desktop/package.json']
    print(f'Código: {v}')
    if len(set(versiones.values())) > 1:
        AVISOS.append('versiones distintas: ' + ', '.join(f'{k} {x}' for k, x in versiones.items()))
    return v


def instaladores(v):
    for color in ('Azul', 'Rojo'):
        carpeta = OMNI / f'brand/OmniGuard-{color}/instalador'
        archivos = [f for f in carpeta.glob('*') if f.is_file()] if carpeta.is_dir() else []
        encontradas = sorted({m[0] for f in archivos if (m := re.search(r'\d+\.\d+\.\d+', f.name))})
        print(f'Instaladores {color}: {", ".join(encontradas) or "ninguno"}')
        if encontradas != [v]:
            AVISOS.append(f'instaladores {color}: se esperaba solo la {v}')
        for suma in carpeta.glob('*.sha256'):
            paquete = suma.with_suffix('')
            if not paquete.exists():
                AVISOS.append(f'{suma.name} sin su archivo')
                continue
            with paquete.open('rb') as f:
                real = hashlib.file_digest(f, 'sha256').hexdigest()
            if real != suma.read_text('utf-8-sig').split()[0].lower():
                AVISOS.append(f'{paquete.name} no coincide con su suma')


def ejecutar(orden, segundos=25):
    try:
        r = subprocess.run(orden, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=segundos)
        return r.stdout.strip() if r.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired):
        return None


def este_pc():
    if sys.platform != 'win32':
        return
    salida = ejecutar(['powershell', '-NoProfile', '-Command',
        "$e='C:\\Program Files\\OmniGuard\\OmniGuard.exe';"
        "if(Test-Path $e){(Get-Item $e).VersionInfo.ProductVersion}else{'no instalado'};"
        "$s=@(Get-Service OmniControl* -ErrorAction SilentlyContinue);"
        "if($s.Count){($s|%{$_.Name+' '+$_.Status}) -join ', '}else{'sin servicios (solo cliente)'}; exit 0"])
    print('Este PC: ' + (' · '.join(salida.splitlines()) if salida else 'no se pudo consultar'))


def raspberry():
    datos = ejecutar(['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', PI,
        'cat ~/omnicontrol/VERSION; echo; for s in omnicontrol mediamtx asterisk nftables omniguard-sitio omniguard-tunel omniguard-n8n; '
        'do echo "  $s $(systemctl is-active $s)"; done; '
        'mountpoint -q ~/omnicontrol/server/data/recordings && echo "  disco de grabaciones montado" || echo "  disco de grabaciones NO montado"; '
        'df -h ~/omnicontrol/server/data/recordings | awk \'NR==2{print "  libre " $4 " de " $2}\'; '
        'systemctl show omniguard-sitio -p Environment | grep -o "SITIO_URL=[^ ]*"'])
    if not datos:
        AVISOS.append('la Raspberry no respondió por SSH')
        return
    lineas = [x for x in datos.splitlines() if x.strip()]
    print('Raspberry: ' + lineas[0])
    for linea in lineas[1:]:
        if linea.startswith('SITIO_URL='):
            sitio(linea.split('=', 1)[1])
        else:
            print(linea)
            if ' inactive' in linea or ' failed' in linea or 'NO montado' in linea:
                AVISOS.append('Raspberry:' + linea)


def sitio(url):
    try:
        pedido = urllib.request.Request(url, headers={'ngrok-skip-browser-warning': '1', 'User-Agent': 'estado'})
        with urllib.request.urlopen(pedido, timeout=12) as r:
            print(f'Página web: {url} responde {r.status}')
    except OSError as e:
        AVISOS.append(f'la página web no responde ({e})')


if __name__ == '__main__':
    if not OMNI.is_dir():
        sys.exit(f'No se encontró {OMNI}')
    instaladores(codigo())
    este_pc()
    if '--raspberry' in sys.argv:
        raspberry()
    print('Avisos:' if AVISOS else 'Sin avisos.')
    for a in AVISOS:
        print(f'  - {a}')
