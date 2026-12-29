# -*- coding: utf-8 -*-
"""Verificacion del proyecto KiCad EPSILON 1 (usa kiutils).

Uso:  python -I verificar.py      (codigo de salida 0 = sin ERRORES; los AVISOS se imprimen)

NOTA (KiCad 10): esta verificacion por geometria (kiutils) fue escrita para el esqueleto sin KiCad. Con KiCad 10 instalado
la verificacion de referencia es tools\\informes.ps1 (ERC + DRC con paridad esquematico-PCB) y tools\\verificar_b2b.py. Se
actualizaron aqui solo las tablas de pines (PIN_EXPECT_*) a los pinouts oficiales; NO se ejecuto (kiutils no esta instalado) y
no entiende las etiquetas globales ni las huellas oficiales.
"""
import glob
import json
import math
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
KICAD = os.path.abspath(os.path.join(HERE, '..'))
DOCS = os.path.abspath(os.path.join(KICAD, '..', 'docs'))
sys.dont_write_bytecode = True

from kiutils.schematic import Schematic          # noqa: E402
from kiutils.board import Board                  # noqa: E402
from kiutils.symbol import SymbolLib             # noqa: E402

ERR, WARN, INFO = [], [], []


def err(m):
    ERR.append(m)


def warn(m):
    WARN.append(m)


def info(m):
    INFO.append(m)


def balanced(path):
    txt = open(path, encoding='utf-8').read()
    depth, instr, esc = 0, False, False
    for ch in txt:
        if instr:
            if esc:
                esc = False
            elif ch == '\\':
                esc = True
            elif ch == '"':
                instr = False
            continue
        if ch == '"':
            instr = True
        elif ch == '(':
            depth += 1
        elif ch == ')':
            depth -= 1
            if depth < 0:
                return False
    return depth == 0 and not instr


UUID_RE = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')


def check_uuids(path):
    txt = open(path, encoding='utf-8').read()
    ids = re.findall(r'\(uuid "([^"]*)"\)', txt)
    bad = [u for u in ids if not UUID_RE.match(u)]
    if bad:
        err('%s: UUID invalidos: %s' % (os.path.basename(path), bad[:3]))
    seen, dup = set(), set()
    for u in ids:
        (dup if u in seen else seen).add(u)
    if dup:
        err('%s: UUID duplicados: %s' % (os.path.basename(path), list(dup)[:3]))
    return len(ids)


def rot_pt(px, py, rot):
    """Punto de libreria -> offset en hoja (Y invertida, rot CCW en grados)."""
    xs, ys = px, -py
    c = round(math.cos(math.radians(rot)))
    s = round(math.sin(math.radians(rot)))
    return xs * c + ys * s, -xs * s + ys * c


def key(x, y):
    return (round(x, 2), round(y, 2))


def prop(s, k):
    return next((p.value for p in s.properties if p.key == k), None)


def netlist(sch, tag):
    libs = {s.libId: s for s in sch.libSymbols}
    labels = {}
    for lb in sch.labels:
        labels.setdefault(key(lb.position.X, lb.position.Y), []).append(lb.text)
    ncs = {key(nc.position.X, nc.position.Y) for nc in sch.noConnects}
    pins, pinpos, refs = {}, {}, {}
    for s in sch.schematicSymbols:
        ref = prop(s, 'Reference')
        refs[ref] = s
        lib = libs.get(s.libId)
        if lib is None:
            err('%s: simbolo %s sin definicion en lib_symbols (%s)' % (tag, s.libId, ref))
            continue
        rot = s.position.angle or 0
        for u in lib.units:
            for p in u.pins:
                dx, dy = rot_pt(p.position.X, p.position.Y, rot)
                k = key(s.position.X + dx, s.position.Y + dy)
                if k in pinpos:
                    err('%s: pines %s.%s y %s.%s en la misma posicion %s' % (tag, ref, p.number, pinpos[k][0], pinpos[k][1], k))
                pinpos[k] = (ref, p.number)
                labs = labels.get(k, [])
                nc = k in ncs
                if nc and labs:
                    err('%s: %s.%s tiene no_connect Y etiqueta' % (tag, ref, p.number))
                if not nc and not labs:
                    err('%s: pin conectado sin etiqueta %s.%s (%s) en %s' % (tag, ref, p.number, p.name, k))
                if len(set(labs)) > 1:
                    err('%s: %s.%s con etiquetas distintas %s' % (tag, ref, p.number, labs))
                pins[(ref, p.number)] = None if nc else (labs[0] if labs else '?')
    for k, labs in labels.items():
        if k not in pinpos:
            err('%s: etiqueta huerfana %s en %s' % (tag, labs, k))
    for k in ncs:
        if k not in pinpos:
            err('%s: no_connect huerfano en %s' % (tag, k))
    return pins, refs


ESP_GPIO_PAD = {36: 4, 39: 5, 34: 6, 35: 7, 32: 8, 33: 9, 25: 10, 26: 11, 27: 12, 14: 13, 12: 14, 13: 16,
                15: 23, 2: 24, 0: 25, 4: 26, 16: 27, 17: 28, 5: 29, 18: 30, 19: 31, 21: 33, 3: 34, 1: 35,
                22: 36, 23: 37, 'EN': 3}
ESP_EXPECT = {0: 'BTN_FUNC', 1: 'U0TXD', 2: 'AMP_SD', 3: 'U0RXD', 4: 'W5500_INT', 5: 'SPI_CS_W5500', 12: 'RELAY',
              13: 'PN512_IRQ', 14: 'LED_DATA_3V3', 15: 'SPI_CS_PN512', 18: 'SPI_SCK', 19: 'SPI_MISO',
              21: 'I2C_SDA', 22: 'I2C_SCL', 23: 'SPI_MOSI', 25: 'I2S_WS', 26: 'I2S_BCLK', 27: 'I2S_DOUT',
              32: 'I2S_DIN', 33: 'BTN_CALL', 34: 'IN1', 35: 'IN2', 36: 'IN3', 39: 'TAMPER', 'EN': 'RESET',
              16: None, 17: None}
# Pinouts alineados con los simbolos/huellas oficiales de KiCad 10 (W5500: 32 SCSn, 33 SCLK, 34 MISO, 35 MOSI, 36 INTn,
# 37 RSTn; MAX98357A: 14 LRCLK, 16 BCLK; PN512: 24 NSS, 25 MISO, 26 MOSI, 27 SCK; ICS-43434: 1 WS, 4 SCK, 6 SD; WS2812B-2020: 3 DIN)
PIN_EXPECT_P = [('U2', '32', 'SPI_CS_W5500'), ('U2', '33', 'SPI_SCK'), ('U2', '34', 'SPI_MISO'),
                ('U2', '35', 'SPI_MOSI'), ('U2', '36', 'W5500_INT'), ('U2', '37', 'RESET'),
                ('U5', '1', 'I2S_DOUT'), ('U5', '4', 'AMP_SD'), ('U5', '16', 'I2S_BCLK'), ('U5', '14', 'I2S_WS'),
                ('U9', '2', 'LED_DATA_3V3'), ('U9', '4', 'LED_DATA'), ('U6', '4', 'IN1'), ('U7', '4', 'IN2'),
                ('U8', '4', 'IN3'), ('Q1', '1', 'RELAY_B'), ('R19', '1', 'RELAY'), ('SW3', '1', 'TAMPER'),
                ('J3', '1', 'RELAY_NO'), ('J3', '2', 'RELAY_COM'), ('J3', '3', 'RELAY_NC'),
                ('J2', '1', '+12V'), ('J2', '3', 'IN1_BORN'), ('D2', '1', 'VIN_PROT'), ('F1', '1', '+12V'),
                ('R13', '1', 'VIN_PROT'), ('R5', '2', 'RESET')]
PIN_EXPECT_F = [('U10', '24', 'SPI_CS_PN512'), ('U10', '27', 'SPI_SCK'), ('U10', '26', 'SPI_MOSI'),
                ('U10', '25', 'SPI_MISO'), ('U10', '23', 'PN512_IRQ'), ('U10', '6', 'RESET'),
                ('MK1', '4', 'I2S_BCLK'), ('MK1', '1', 'I2S_WS'), ('MK1', '6', 'I2S_DIN'),
                ('D10', '3', 'LED_DATA'), ('SW1', '1', 'BTN_CALL'), ('SW2', '1', 'BTN_FUNC'),
                ('J11', '18', 'I2C_SCL'), ('J11', '19', 'I2C_SDA'), ('J11', '20', 'I2C_SDA'),
                ('J11', '11', '+3V3'), ('J11', '12', 'GND'), ('ANT1', '1', 'ANT_A'), ('ANT1', '2', 'ANT_B'),
                ('R44', '1', '+3V3'), ('U10', '1', 'GND')]


def tabla_b2b():
    md = open(os.path.join(DOCS, 'EPSILON1-diseno.md'), encoding='utf-8').read()
    sec = md.split('### 4.1', 1)[1].split('### 4.2', 1)[0]
    exp = {}
    for ln in sec.splitlines():
        m = re.match(r'^\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|\s*$', ln)
        if m:
            exp[int(m.group(1))] = m.group(2).split()[0]
            exp[int(m.group(3))] = m.group(4).split()[0]
    return exp


def verif_sch(path, tag, expects, esp, jref, b2b):
    sch = Schematic.from_file(path)
    if sch.version != 20231120:
        err('%s: version %s != 20231120' % (tag, sch.version))
    if sch.paper.paperSize != 'A3':
        err('%s: hoja %s != A3' % (tag, sch.paper.paperSize))
    pins, refs = netlist(sch, tag)
    nets = {}
    for (ref, num), net in pins.items():
        if net:
            nets.setdefault(net, []).append('%s.%s' % (ref, num))
    info('%s: %d simbolos, %d pines, %d redes, %d no_connect' % (
        tag, len(refs), len(pins), len(nets), sum(1 for v in pins.values() if v is None)))
    off = 0
    for s in sch.schematicSymbols:
        for v in (s.position.X, s.position.Y):
            if abs(v / 1.27 - round(v / 1.27)) > 1e-3:
                off += 1
    if off:
        err('%s: %d coordenadas de simbolo fuera de grilla 1,27' % (tag, off))
    for s in sch.schematicSymbols:
        ref = prop(s, 'Reference')
        if ref in ('J7', 'PS1') and not s.dnp:
            err('%s: %s deberia ser DNP' % (tag, ref))
        for fld in ('MPN', 'Fabricante', 'LCSC', 'Footprint', 'Datasheet'):
            if prop(s, fld) is None:
                err('%s: %s sin campo %s' % (tag, ref, fld))
    single = sorted(k for k, v in nets.items() if len(v) == 1)
    if single:
        warn('%s: redes con un solo pin (opcionales/pendientes): %s' % (tag, ', '.join(
            '%s[%s]' % (k, nets[k][0]) for k in single)))
    if esp:
        for gp, pad in ESP_GPIO_PAD.items():
            net = pins.get(('U1', str(pad)))
            if net != ESP_EXPECT[gp]:
                err('%s: ESP32 GPIO%s (pad %d) -> %r, esperado %r' % (tag, gp, pad, net, ESP_EXPECT[gp]))
        for pad in list(range(17, 23)) + [27, 28, 32]:
            if pins.get(('U1', str(pad))) is not None:
                err('%s: ESP32 pad %d deberia ser no_connect' % (tag, pad))
        for pad in (1, 15, 38, 39):
            if pins.get(('U1', str(pad))) != 'GND':
                err('%s: ESP32 pad %d deberia ser GND' % (tag, pad))
        if pins.get(('U1', '2')) != '+3V3':
            err('%s: ESP32 pad 2 deberia ser +3V3' % tag)
        lib = {s.libId: s for s in sch.libSymbols}['epsilon1:ESP32_WROVER_E']
        names = {p.number: p.name for u in lib.units for p in u.pins}
        for gp, pad in ESP_GPIO_PAD.items():
            if isinstance(gp, int) and gp not in (36, 39, 1, 3) and names[str(pad)] != 'IO%d' % gp:
                err('%s: nombre de pad %d = %s, esperado IO%d' % (tag, pad, names[str(pad)], gp))
        info('%s: 25 senales de la tabla sec.4 verificadas contra GPIO/pad del ESP32' % tag)
    for (r, p, net) in expects:
        if pins.get((r, p)) != net:
            err('%s: %s.%s -> %r, esperado %r' % (tag, r, p, pins.get((r, p)), net))
    for k in range(1, 21):
        got = pins.get((jref, str(k)))
        if got != b2b[k]:
            err('%s: %s pin %d = %r, sec.4.1 dice %r' % (tag, jref, k, got, b2b[k]))
    info('%s: %s coincide con sec.4.1 (20 pines)' % (tag, jref))
    return sch, pins, refs, nets


def corners(fp, g):
    a = fp.position.angle or 0
    c, s = round(math.cos(math.radians(a)), 6), round(math.sin(math.radians(a)), 6)
    pts = []
    for (x, y) in ((g.start.X, g.start.Y), (g.end.X, g.start.Y), (g.end.X, g.end.Y), (g.start.X, g.end.Y)):
        pts.append((fp.position.X + x * c + y * s, fp.position.Y - x * s + y * c))
    return pts


def crt_box(fp):
    layer = 'F.CrtYd' if fp.layer == 'F.Cu' else 'B.CrtYd'
    xs, ys = [], []
    for g in fp.graphicItems:
        if getattr(g, 'layer', None) == layer and hasattr(g, 'start') and hasattr(g, 'end'):
            for (x, y) in corners(fp, g):
                xs.append(x)
                ys.append(y)
    return (min(xs), min(ys), max(xs), max(ys)) if xs else None


OVERHANG_OK = {'J1': 1.5}


def verif_pcb(path, tag, W, H, sch_refs, csvparts, sch_fp, copper_layers):
    b = Board.from_file(path)
    if b.version != 20240108:
        err('%s: version %s != 20240108' % (tag, b.version))
    ox, oy = 100.0, 100.0
    xs, ys = [], []
    for g in b.graphicItems:
        if getattr(g, 'layer', '') == 'Edge.Cuts':
            for pt in (getattr(g, 'start', None), getattr(g, 'end', None)):
                if pt is not None:
                    xs.append(pt.X)
                    ys.append(pt.Y)
    bx0, by0, bx1, by1 = min(xs), min(ys), max(xs), max(ys)
    if abs(bx0 - ox) > 0.01 or abs(by0 - oy) > 0.01 or abs(bx1 - bx0 - W) > 0.01 or abs(by1 - by0 - H) > 0.01:
        err('%s: contorno %.2fx%.2f en (%.2f,%.2f), esperado %.1fx%.1f en (100,100)' % (
            tag, bx1 - bx0, by1 - by0, bx0, by0, W, H))
    else:
        info('%s: contorno Edge.Cuts %.1f x %.1f en (%.0f,%.0f) OK' % (tag, W, H, ox, oy))
    ncu = len([l for l in b.layers if l.name.endswith('.Cu')])
    if ncu != copper_layers:
        err('%s: %d capas de cobre, esperado %d' % (tag, ncu, copper_layers))
    seen, boxes, holes = {}, {'F.Cu': [], 'B.Cu': []}, []
    for fp in b.footprints:
        ref = fp.properties.get('Reference')
        if ref in seen:
            err('%s: referencia duplicada %s' % (tag, ref))
        seen[ref] = fp
        bb = crt_box(fp)
        if bb is None:
            err('%s: %s sin courtyard' % (tag, ref))
            continue
        if not any(getattr(g, 'layer', None) in ('F.Fab', 'B.Fab') for g in fp.graphicItems):
            err('%s: %s sin capa Fab' % (tag, ref))
        x0, y0, x1, y1 = bb
        over = max(bx0 - x0, by0 - y0, x1 - bx1, y1 - by1)
        if over > 0.005:
            if over <= OVERHANG_OK.get(ref, 0):
                info('%s: %s sobresale %.2f mm del contorno (aceptado por diseno, sec.6.4)' % (tag, ref, over))
            else:
                err('%s: %s fuera del contorno por %.2f mm' % (tag, ref, over))
        is_hole = str(fp.libId).startswith('MountingHole')
        if is_hole:
            holes.append((ref, fp.position.X, fp.position.Y))
        for f in (['F.Cu', 'B.Cu'] if is_hole else [fp.layer]):
            boxes[f].append((ref, bb, is_hole))
    for ref, lib in sch_fp.items():
        if lib and ref not in seen:
            err('%s: %s (esquematico) sin footprint' % (tag, ref))
    for ref, fp in seen.items():
        if ref not in sch_refs:
            err('%s: footprint %s sin simbolo' % (tag, ref))
        elif sch_fp.get(ref) and sch_fp[ref] != str(fp.libId):
            err('%s: %s lib_id %s != esquematico %s' % (tag, ref, fp.libId, sch_fp[ref]))
        if not fp.path or not str(fp.path).startswith('/'):
            err('%s: %s sin path al simbolo' % (tag, ref))
    nfix = 0
    for p in csvparts:
        if p['x'] is None or p['ref'] not in seen or p['ref'].startswith('H'):
            continue
        fp = seen[p['ref']]
        nfix += 1
        if abs(fp.position.X - (ox + p['x'])) > 0.01 or abs(fp.position.Y - (oy + p['y'])) > 0.01:
            err('%s: %s en (%.2f,%.2f), CSV (%.2f,%.2f)' % (tag, p['ref'], fp.position.X - ox, fp.position.Y - oy, p['x'], p['y']))
        if p['side'] and fp.layer != ('B.Cu' if p['side'] == 'bottom' else 'F.Cu'):
            err('%s: %s en capa %s, CSV %s' % (tag, p['ref'], fp.layer, p['side']))
        if abs(((fp.position.angle or 0) - p['rot']) % 360) > 0.01:
            err('%s: %s rot %s, CSV %s' % (tag, p['ref'], fp.position.angle, p['rot']))
    info('%s: %d footprints, %d con posicion del CSV verificadas' % (tag, len(seen), nfix))
    # solapes de courtyard (misma cara)
    pairs = {}
    for face, lst in boxes.items():
        for i in range(len(lst)):
            for j in range(i + 1, len(lst)):
                (ra, a, ha), (rb, c, hb) = lst[i], lst[j]
                if ha and hb:
                    continue
                dx = min(a[2], c[2]) - max(a[0], c[0])
                dy = min(a[3], c[3]) - max(a[1], c[1])
                if dx > 0.01 and dy > 0.01:
                    pairs[(ra, rb)] = (face, dx, dy)
    for (ra, rb), (face, dx, dy) in sorted(pairs.items()):
        warn('%s: SOLAPE courtyard %s/%s (%s) %.2f x %.2f mm' % (tag, ra, rb, face, dx, dy))
    info('%s: %d solapes de courtyard en la misma cara' % (tag, len(pairs)))
    # agujeros: circulo Ø2,7 + anillo de separador Ø5 (r=2,5) contra courtyards de ambas caras
    nh = 0
    for (href, hx, hy) in holes:
        nh += 1
        for face, lst in boxes.items():
            for (ref, bb, ish) in lst:
                if ish:
                    continue
                cx = min(max(hx, bb[0]), bb[2])
                cy = min(max(hy, bb[1]), bb[3])
                if math.hypot(hx - cx, hy - cy) < 2.5 - 0.005:
                    err('%s: agujero %s (%.1f;%.1f) con anillo d5 se solapa con %s (%s)' % (
                        tag, href, hx - ox, hy - oy, ref, face))
        if not (hx - 2.5 >= bx0 and hx + 2.5 <= bx1 and hy - 2.5 >= by0 and hy + 2.5 <= by1):
            warn('%s: anillo del agujero %s sale del contorno' % (tag, href))
    info('%s: %d agujeros d2,7 (+ anillo d5) sin solape con courtyards de ninguna cara' % (tag, nh)
         if not any(('agujero' in e and e.startswith(tag)) for e in ERR) else '%s: agujeros CON SOLAPES' % tag)
    return b, seen, holes


def antena_checks(b, tag):
    segs = [s for s in b.traceItems if s.__class__.__name__ == 'Segment']
    vias = [s for s in b.traceItems if s.__class__.__name__ == 'Via']
    fcu = [s for s in segs if s.layer == 'F.Cu' and s.net == 2 or (s.layer == 'F.Cu' and s.net == 3)]
    bcu = [s for s in segs if s.layer == 'B.Cu']
    ring = [s for s in segs if s.layer == 'F.Cu' and s.start.Y - 100 < 70 and s.end.Y - 100 < 70]
    xs = [v - 100 for s in ring for v in (s.start.X, s.end.X)]
    ys = [v - 100 for s in ring for v in (s.start.Y, s.end.Y)]
    ext = (min(xs) - 0.25, max(xs) + 0.25, min(ys) - 0.25, max(ys) + 0.25)
    if not (abs(ext[0] - 3.5) < 0.01 and abs(ext[1] - 39.5) < 0.01 and abs(ext[2] - 32) < 0.01 and abs(ext[3] - 68) < 0.01):
        err('%s: antena extension %s != x 3,5-39,5 y 32-68' % (tag, ext))
    w = {s.width for s in segs}
    if w != {0.5}:
        err('%s: ancho de pista %s != 0,5' % (tag, w))
    if len(vias) < 2 or len(bcu) < 1:
        err('%s: cruce por B.Cu incompleto' % tag)
    vx = sorted({round(s.start.X - 100, 2) for s in ring if abs(s.start.X - s.end.X) < 1e-6 and s.start.X - 100 < 20})
    gaps = sorted({round(vx[i + 1] - vx[i] - 0.5, 2) for i in range(len(vx) - 1)})
    if gaps != [0.5]:
        err('%s: separacion entre vueltas %s != 0,5' % (tag, gaps))
    nturn = len([s for s in ring if abs(s.start.Y - s.end.Y) < 1e-6 and s.start.Y - 100 > 50])
    info('%s: antena NFC %.1fx%.1f mm, %d tramos F.Cu en espiral (%d lados inferiores=vueltas), %d tramo B.Cu, %d vias, pista 0,5, sep. %s' % (
        tag, ext[1] - ext[0], ext[3] - ext[2], len(ring), nturn, len(bcu), len(vias), gaps))


def main():
    files = sorted(glob.glob(os.path.join(KICAD, '**', '*.kicad_*'), recursive=True) +
                   glob.glob(os.path.join(KICAD, '**', 'sym-lib-table'), recursive=True))
    for f in files:
        rel = os.path.relpath(f, KICAD)
        if f.endswith('.kicad_pro'):
            json.load(open(f, encoding='utf-8'))
            info('%s: JSON valido' % rel)
            continue
        n0 = len(ERR)
        if not balanced(f):
            err('%s: parentesis NO balanceados' % rel)
        msg = 'parentesis balanceados'
        if f.endswith(('.kicad_sch', '.kicad_pcb', '.kicad_sym')):
            msg += ', %d UUID validos y unicos' % check_uuids(f)
        if len(ERR) == n0:
            info('%s: %s' % (rel, msg))
    lib = SymbolLib.from_file(os.path.join(KICAD, 'lib', 'epsilon1.kicad_sym'))
    libnames = {s.entryName for s in lib.symbols}
    info('lib/epsilon1.kicad_sym: %d simbolos cargados con kiutils' % len(libnames))
    b2b = tabla_b2b()
    if len(b2b) != 20:
        err('no pude leer la tabla sec.4.1 del documento (%d pines)' % len(b2b))
    sys.path.insert(0, HERE)
    import generar_kicad as G
    parts = G.leer_partes()
    res = {}
    for bkey, expects, esp, jref in (('P', PIN_EXPECT_P, True, 'J5'), ('F', PIN_EXPECT_F, False, 'J10')):
        board = G.BOARDS[bkey]
        d = os.path.join(KICAD, board['key'])
        tag = board['key']
        for ext in ('kicad_pro', 'kicad_dru'):
            if not os.path.exists(os.path.join(d, board['name'] + '.' + ext)):
                err('%s: falta .%s' % (tag, ext))
        stp = os.path.join(d, 'sym-lib-table')
        if not os.path.exists(stp) or '${KIPRJMOD}/../lib/epsilon1.kicad_sym' not in open(stp, encoding='utf-8').read():
            err('%s: sym-lib-table ausente o mal apuntado' % tag)
        sch, pins, refs, nets = verif_sch(os.path.join(d, board['name'] + '.kicad_sch'), tag, expects, esp, jref, b2b)
        for s in sch.libSymbols:
            if s.libId.split(':', 1)[1] not in libnames:
                err('%s: simbolo %s no esta en epsilon1.kicad_sym' % (tag, s.libId))
        bp = [p for p in parts if p['board'] == bkey]
        for p in bp:
            if p['ref'] not in refs:
                err('%s: parte del CSV sin simbolo: %s' % (tag, p['ref']))
                continue
            s = refs[p['ref']]
            if prop(s, 'Value') != p['valor']:
                err('%s: %s valor %r != CSV %r' % (tag, p['ref'], prop(s, 'Value'), p['valor']))
            exp_fp = '' if p['ref'] == 'DS1' else (G.fp_of(p) or '')
            if prop(s, 'Footprint') != exp_fp:
                err('%s: %s footprint %r != CSV %r' % (tag, p['ref'], prop(s, 'Footprint'), exp_fp))
        info('%s: %d partes del CSV (expandidas) con simbolo, valor y footprint coincidentes' % (tag, len(bp)))
        sch_fp = {r: prop(s, 'Footprint') for r, s in refs.items()}
        b, seen, holes = verif_pcb(os.path.join(d, board['name'] + '.kicad_pcb'), tag, board['W'], board['H'],
                                   set(refs), bp, sch_fp, board['layers'])
        res[bkey] = (sch, pins, b, holes)
        exp_h = sorted((round(x, 1), round(y, 1)) for x, y in board['holes'])
        got_h = sorted((round(x - 100, 1), round(y - 100, 1)) for _, x, y in holes)
        if exp_h != got_h:
            err('%s: agujeros %s != %s' % (tag, got_h, exp_h))
        pro = json.load(open(os.path.join(d, board['name'] + '.kicad_pro'), encoding='utf-8'))
        r = pro['board']['design_settings']['rules']
        for k, v in (('min_track_width', 0.15), ('min_clearance', 0.15), ('min_via_diameter', 0.6),
                     ('min_through_hole_diameter', 0.3), ('min_copper_edge_clearance', 0.3)):
            if abs(r[k] - v) > 1e-9:
                err('%s: .kicad_pro %s = %s != %s' % (tag, k, r[k], v))
        cls = {c['name']: c for c in pro['net_settings']['classes']}
        for nm, tw, cl in (('Default', None, None), ('POWER', 0.5, None), ('RELAY', 1.0, 2.0), ('ETH_DIFF', 0.2, None)):
            if nm not in cls:
                err('%s: falta netclass %s' % (tag, nm))
                continue
            if tw is not None and abs(cls[nm]['track_width'] - tw) > 1e-9:
                err('%s: netclass %s ancho %s' % (tag, nm, cls[nm]['track_width']))
            if cl is not None and abs(cls[nm]['clearance'] - cl) > 1e-9:
                err('%s: netclass %s clearance %s' % (tag, nm, cls[nm]['clearance']))
        info('%s: .kicad_pro con reglas 0,15/0,15/0,6-0,3/0,3 y netclasses %s' % (tag, sorted(cls)))
    nP = {v for (r, k), v in res['P'][1].items() if r == 'J5'}
    nF = {v for (r, k), v in res['F'][1].items() if r == 'J10'}
    if nP != nF:
        err('J5 y J10 usan redes distintas: %s' % (nP ^ nF))
    for (bk, jr) in (('P', 'J5'), ('F', 'J10')):
        cnt = {}
        for (r, k), v in res[bk][1].items():
            if v:
                cnt.setdefault(v, set()).add(r)
        for (r, k), v in res[bk][1].items():
            if r == jr and v and cnt[v] == {jr}:
                err('%s: red %s de %s no llega a ningun otro componente' % (bk, v, jr))
    info('J5 (principal) y J10 (frontal): %d redes identicas y con carga en ambas placas' % len(nP))
    antena_checks(res['F'][2], 'frontal')
    for bk, nm in (('P', 'KO_ANT_ESP32'), ('F', 'KO_ANT_NFC')):
        zs = [z.name for z in res[bk][2].zones]
        if nm not in zs:
            err('%s: falta zona %s' % (bk, nm))
    info('zonas: principal %s | frontal %s' % ([z.name for z in res['P'][2].zones], [z.name for z in res['F'][2].zones]))
    # agujero de sonido de MK1
    mk = [f for f in res['F'][2].footprints if f.properties.get('Reference') == 'MK1'][0]
    if not any(p.type == 'np_thru_hole' and abs(p.drill.diameter - 0.8) < 1e-6 for p in mk.pads):
        err('frontal: MK1 sin agujero NPTH d0,8')
    else:
        info('frontal: MK1 en (%.1f;%.1f) cara %s con NPTH d0,8 en su centro' % (
            mk.position.X - 100, mk.position.Y - 100, mk.layer))
    print('=' * 78)
    print('VERIFICACION EPSILON 1 (KiCad)')
    print('=' * 78)
    for m in INFO:
        print('[OK]    ' + m)
    for m in WARN:
        print('[AVISO] ' + m)
    for m in ERR:
        print('[ERROR] ' + m)
    print('-' * 78)
    print('Resumen: %d OK, %d avisos, %d errores' % (len(INFO), len(WARN), len(ERR)))
    return 1 if ERR else 0


if __name__ == '__main__':
    sys.exit(main())
