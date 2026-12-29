#!/usr/bin/env python3
"""Arma la copia de OmniGuard que se sube a GitHub y revisa que no lleve claves ni datos.

  python omnicontrol/tools/github/exportar.py            (destino: C:/Users/<usuario>/GitHub/omniguard)
  python omnicontrol/tools/github/exportar.py <destino>

Solo copia y borra dentro del destino; no hace commit ni sube nada. Si encuentra algo sensible, termina con error.
"""
import fnmatch, os, re, shutil, sys
from pathlib import Path

OMNI = Path(__file__).resolve().parents[2]
BASE = OMNI.parent
DEST = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.home() / 'GitHub' / 'omniguard'

# Origen -> carpeta del repositorio. Las que dependen entre sí conservan su nombre y quedan juntas en la raíz.
APP = 'server client shared desktop nvr-agent local-server packaging deploy deploy-nvr tools sitio brand docs juego'.split()
MAPA = [(OMNI / d, d) for d in APP] + [
    (OMNI / '_pendiente', 'pendiente'),
    (BASE / 'epsilon1', 'hardware/epsilon1'),
    (BASE / 'omnicontrol-deploy' / 'omnicontrol', 'historico/omnicontrol-1.0'),
    (BASE / '.claude/skills/omniguard', '.claude/skills/omniguard'),
]
SUELTOS = [
    (OMNI / 'tools/github/README-repositorio.md', 'README.md'),
    (OMNI / 'README.md', 'README-tecnico.md'),
    (OMNI / 'package.json', 'package.json'),
    (OMNI / 'package-lock.json', 'package-lock.json'),
    (OMNI / 'EPSILON 1.png', 'hardware/epsilon1/docs/diagrama-original.png'),
    (BASE / 'DEPLOY_omnicontrol.md', 'historico/DEPLOY-omnicontrol-1.0.md'),
    (BASE / 'CLAUDE.md', 'CLAUDE.md'),
    (BASE / '.claude/agents/implementer.md', '.claude/agents/implementer.md'),
    (BASE / '.claude/agents/Explore.md', '.claude/agents/Explore.md'),
    # La plantilla de la firma va con datos de ejemplo, no con los del usuario.
    (OMNI / 'brand/OmniGuard-Rojo/plantillas/firma-correo.html', 'brand/plantillas/firma-correo.html'),
]
# Rutas (relativas al repositorio) que no se suben.
FUERA = [
    '*/data', 'sitio/datos', 'desktop/release', 'desktop/dist-renderer', 'client/dist', 'packaging/cache', 'packaging/staging*',
    'local-server/bin', 'tools/onvif-sim/bin', 'tools/licencias/dist', 'juego/pcsx-redux*',
    'brand/OmniGuard-Azul', 'brand/OmniGuard-Rojo',  # paquetes de entrega: duplicados e instaladores
    'docs/seguridad',  # auditoría con fallas todavía abiertas
]
CARPETAS = {'node_modules', '.git', '__pycache__', '.vite'}
ARCHIVOS = ['*.ogkey', 'OmniGuard-*.pub', '*.lic', '*.req', '.env', '.env.*', '.secret', '*.db', '*.db-*', '*.sqlite*', '*.log',
            '*.pem', '*.key', '*.crt', '*.pfx', '*.p12', '*.exe', '*.dll', '*.tar', '*.tar.gz', '*.zip', '*.7z', 'Thumbs.db', 'desktop.ini']
LIMITE = 50 * 1024 * 1024

SENSIBLE = {
    'clave privada': re.compile(r'-----BEGIN [A-Z ]*PRIVATE KEY-----\s*[A-Za-z0-9+/=\s]{100,}'),
    'token': re.compile(r'\b(eyJ[A-Za-z0-9_-]{60}|gh[pousr]_\w{30,}|github_pat_\w{30,}|sk-[A-Za-z0-9_-]{24,}|xox[bp]-[\w-]{20,}|AIza[\w-]{35}|AKIA[A-Z0-9]{16}|tskey-[\w-]{15,})'),
    'correo personal': re.compile(r'(?i)[\w-]@(hotmail|outlook|live|yahoo|icloud)\.\w'),
}


def excluida(rel):
    return any(fnmatch.fnmatch(rel, p) for p in FUERA)


def copiar():
    vistos, grandes = set(), []

    def uno(src, rel):
        if src.stat().st_size > LIMITE:
            grandes.append(rel)
            return
        d = DEST / rel
        d.parent.mkdir(parents=True, exist_ok=True)
        b = src.read_bytes()
        if not d.exists() or d.read_bytes() != b:
            d.write_bytes(b)
        vistos.add(rel)

    for raiz, dentro in MAPA:
        if not raiz.is_dir():
            sys.exit(f'Falta {raiz}')
        for carpeta, subs, archivos in os.walk(raiz):
            r = Path(carpeta).relative_to(raiz).as_posix()
            rel = dentro if r == '.' else f'{dentro}/{r}'
            subs[:] = [s for s in subs if s not in CARPETAS and not excluida(f'{rel}/{s}')]
            # El cliente compilado de la versión 1.0 sí se conserva: es lo único que queda de esa interfaz.
            for a in archivos:
                src = Path(carpeta) / a
                if any(fnmatch.fnmatch(a.lower(), p.lower()) for p in ARCHIVOS) or src.stat().st_size == 0 and a.endswith('.test.js'):
                    continue
                uno(src, f'{rel}/{a}')
    for src, rel in SUELTOS:
        uno(src, rel)
    return vistos, grandes


def limpiar(vistos):
    """Quita del destino lo que ya no está en el proyecto. Solo si el destino es la copia de este script."""
    fijos = {'.gitignore', '.gitattributes'}
    for carpeta, subs, archivos in os.walk(DEST, topdown=False):
        rel = Path(carpeta).relative_to(DEST).as_posix()
        if rel == '.git' or rel.startswith('.git/'):
            continue
        for a in archivos:
            r = a if rel == '.' else f'{rel}/{a}'
            if r not in vistos and r not in fijos:
                (Path(carpeta) / a).unlink()
        if rel != '.' and not os.listdir(carpeta):
            os.rmdir(carpeta)


def revisar(vistos):
    malos = []
    for rel in sorted(vistos):
        b = (DEST / rel).read_bytes()
        if b'\0' in b[:4096]:
            continue
        t = b.decode('utf-8', 'ignore')
        malos += [f'{n}: {rel}' for n, x in SENSIBLE.items() if x.search(t)]
    return malos


if DEST.exists() and any(DEST.iterdir()) and not (DEST / '.git').is_dir():
    sys.exit(f'{DEST} ya tiene archivos y no es un repositorio. No se cambió nada.')
DEST.mkdir(parents=True, exist_ok=True)
vistos, grandes = copiar()
limpiar(vistos)
(DEST / '.gitattributes').write_text('# Los archivos se guardan tal cual: hay scripts de Linux (LF) y de Windows (CRLF).\n* -text\n', encoding='utf-8', newline='\n')
(DEST / '.gitignore').write_text('\n'.join(['node_modules/', 'dist-renderer/', 'release/', 'client/dist/', 'packaging/cache/', 'packaging/staging*/', 'data/', 'datos/', 'bin/', '__pycache__/',
                                            '*.ogkey', 'OmniGuard-*.pub', '*.lic', '*.req', '.env', '.secret', '*.db', '*.db-*', '*.log', '*.pem', '*.key', '*.pfx', '*.exe', '']), encoding='utf-8', newline='\n')
malos = revisar(vistos)
print(f'{len(vistos)} archivos, {sum((DEST / v).stat().st_size for v in vistos) / 1e6:.0f} MB en {DEST}')
for g in grandes:
    print('Omitido por tamaño:', g)
if malos:
    print('\nNO SUBIR. Revise:', *malos, sep='\n  ')
    sys.exit(1)
print('Sin claves ni correos personales.')
