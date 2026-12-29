# -*- coding: utf-8 -*-
"""Utilidades comunes: rutas, paleta, tema de Office y paquete OOXML."""
import os, re, uuid, zipfile
from xml.sax.saxutils import escape as _esc
from PIL import Image

import json, sys
HERE = os.path.dirname(os.path.abspath(__file__))
EDIT = os.path.dirname(HERE)
BRAND = os.path.dirname(EDIT)
# Paleta: --palette=red (por defecto) o --palette=blue; --out=<carpeta> cambia la raiz de salida (ver palettes.json)
def _arg(k):
    for a in sys.argv[1:]:
        if a.startswith('--' + k + '='): return a.split('=', 1)[1]
_ALLP = json.load(open(os.path.join(HERE, 'palettes.json'), encoding='utf8'))
PALETTE = _arg('palette') or os.environ.get('OG_PALETTE') or 'red'
_PP = _ALLP[PALETTE]
BLUE = PALETTE == 'blue'
OUTROOT = os.path.abspath(_arg('out')) if _arg('out') else os.path.join(BRAND, _PP['dir'])
OUT_EDIT = os.path.join(OUTROOT, 'editables')
NM_M = _PP['nmM']
VAR_MONO, VAR_INK = _PP['variants']['mono'], _PP['variants']['ink']  # nombres de las variantes monocromo y 1 tinta
sys.argv = [a for a in sys.argv if not (a.startswith('--palette=') or a.startswith('--out='))]
ASSETS = os.path.join(HERE, _PP['assets'])
FONTS = os.path.join(EDIT, 'photoshop', 'fuentes')
LOGOS = os.path.join(OUTROOT, 'logos', 'png')
CROPS = os.path.join(ASSETS, 'crops')

PAL = dict(_PP['PAL'])

def finish(path):
    """Con la paleta azul pasa el archivo Office recien generado por office_blue (colores y frases)."""
    if BLUE:
        import office_blue; office_blue.blueify(path)
    return path

def esc(s):
    return _esc(s, {'"': '&quot;'})

def img_size(path):
    with Image.open(path) as im:
        return im.size

def theme_xml(name='OmniGuard'):
    fmt = open(os.path.join(ASSETS, 'theme-fmtscheme.xml'), encoding='utf8').read()
    c = lambda k, v: f'<a:{k}><a:srgbClr val="{v}"/></a:{k}>'
    clr = ('<a:clrScheme name="OmniGuard">' + c('dk1', PAL['text']) + c('lt1', 'FFFFFF') + c('dk2', PAL['black'])
           + c('lt2', PAL['pearl']) + c('accent1', PAL['red']) + c('accent2', PAL['red2']) + c('accent3', PAL['red3'])
           + c('accent4', PAL['gray']) + c('accent5', PAL['graytext']) + c('accent6', PAL['grayoff'])
           + c('hlink', PAL['red2']) + c('folHlink', PAL['red3']) + '</a:clrScheme>')
    fonts = ('<a:fontScheme name="OmniGuard"><a:majorFont><a:latin typeface="Rajdhani"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>'
             '<a:minorFont><a:latin typeface="Segoe UI"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>')
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            f'<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="{name}"><a:themeElements>'
            + clr + fonts + fmt + '</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>')

def obfuscate_font(data: bytes, guid: str) -> bytes:
    key = bytes.fromhex(guid.replace('-', '').strip('{}'))[::-1]
    b = bytearray(data)
    for i in range(32):
        b[i] ^= key[i % 16]
    return bytes(b)

def new_guid():
    return '{' + str(uuid.uuid4()).upper() + '}'

class Pkg:
    """Paquete OPC mínimo."""
    def __init__(self):
        self.parts = {}      # nombre -> bytes
        self.ctypes = {}     # extensión o /partname -> content type
        self.rels = {}       # part -> list[(id, type, target, mode)]

    def add(self, name, data, ctype=None):
        if isinstance(data, str):
            data = data.encode('utf-8')
        self.parts[name] = data
        if ctype:
            self.ctypes['/' + name] = ctype

    def rel(self, part, rid, rtype, target, external=False):
        self.rels.setdefault(part, []).append((rid, rtype, target, external))

    def save(self, path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        ct = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
              '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
              '<Default Extension="xml" ContentType="application/xml"/>',
              '<Default Extension="png" ContentType="image/png"/>',
              '<Default Extension="jpeg" ContentType="image/jpeg"/>',
              '<Default Extension="odttf" ContentType="application/vnd.openxmlformats-officedocument.obfuscatedFont"/>']
        for k, v in self.ctypes.items():
            ct.append(f'<Override PartName="{k}" ContentType="{v}"/>')
        ct.append('</Types>')
        with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
            z.writestr('[Content_Types].xml', ''.join(ct))
            for part, lst in self.rels.items():
                d, f = os.path.split(part)
                rp = (d + '/' if d else '') + '_rels/' + f + '.rels'
                if part == '':
                    rp = '_rels/.rels'
                x = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">']
                for rid, t, tg, ext in lst:
                    x.append(f'<Relationship Id="{rid}" Type="{t}" Target="{esc(tg)}"' + (' TargetMode="External"' if ext else '') + '/>')
                x.append('</Relationships>')
                z.writestr(rp, ''.join(x))
            for n, d in self.parts.items():
                z.writestr(n, d)
        finish(path)
