# -*- coding: utf-8 -*-
"""Generador del proyecto KiCad 8 de EPSILON 1 (re-ejecutable).

Uso:  python -I generar_kicad.py
Lee ../../docs/EPSILON1-partes.csv y escribe ../principal, ../frontal y ../lib.
Fuente de verdad: docs/EPSILON1-diseno.md (pines sec.4/sec.4.1, ubicacion sec.6.4).
"""
import csv
import json
import math
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from kc_simbolos import SYMS, n, q, uid, snap, G, pin_geometry, FONT, FONT_H  # noqa: E402
from kc_huellas import GEOM, footprint  # noqa: E402
import kc_redes as R  # noqa: E402

KICAD = os.path.abspath(os.path.join(HERE, '..'))
CSV = os.path.abspath(os.path.join(KICAD, '..', 'docs', 'EPSILON1-partes.csv'))
ORG = (100.0, 100.0)  # origen de placa en la hoja (mm)

BOARDS = {
    'P': dict(key='principal', name='epsilon1-principal', W=43.0, H=128.0, layers=4,
              title='EPSILON 1 - Placa principal', nets=R.NETS_P,
              holes=[(39.5, 3.5), (3.5, 85.0), (40.0, 100.0), (14.5, 124.5)]),
    'F': dict(key='frontal', name='epsilon1-frontal', W=43.0, H=108.0, layers=2,
              title='EPSILON 1 - Placa frontal', nets=R.NETS_F,
              holes=[(39.5, 3.5), (3.5, 85.0), (40.0, 100.0)]),
}

# Reubicaciones minimas respecto del CSV por el tamano de las huellas OFICIALES (se documentan en LEEME-kicad.md):
#  U6-U8: courtyard oficial del SO-4 (8,89 mm) rotado 90 toca el anillo del agujero B -> y=77,4 (el CSV dice 80,0; antes 78,0)
FIXED_POS = {'U6': (6.0, 77.4), 'U7': (13.0, 77.4), 'U8': (20.0, 77.4),
             'H1': (39.5, 3.5), 'H2': (3.5, 85.0), 'H3': (40.0, 100.0), 'H4': (14.5, 124.5),
             'H11': (39.5, 3.5), 'H12': (3.5, 85.0), 'H13': (40.0, 100.0)}
EXTRA_POS = {'R40': (30.0, 73.8, 90, 'bottom'), 'R41': (20.0, 73.8, 90, 'bottom')}
# Rotaciones ajustadas a la orientacion de la huella OFICIAL (el CSV supone huellas genericas):
#  - K1 (G6K-2F-Y): la huella oficial tiene el eje largo (10 mm) en Y; el diseno lo quiere en X -> 90 grados.
#  - J1 (HR911105A): en la huella oficial la boca del jack mira a +Y; en cara trasera (espejo en X) 0 grados la deja hacia +Y
#    (el CSV dice 180, que la dejaria hacia -Y).
ROT_FIX = {'K1': 90.0, 'J1': 0.0}
# Reubicaciones (solo x,y; centro del courtyard oficial) respecto del CSV, para que quepan las huellas oficiales:
#  J1  x 34,5 -> 33,7: las lengüetas de blindaje del RJ45 oficial quedan a +-7,75 del centro y tocaban el borde de 43 mm.
#  PS1 x 17,5 -> 16,8: libra el courtyard del J1 (el PoE es DNP/opcional).  J2 x 5,5 -> 5,0 (libra el PS1).
#  J3  (5,5;119,0) -> (5,0;119,5): los courtyards oficiales de J2 (23,5 mm) y J3 (13,0 mm) se solapaban 0,25 mm.
#  J6  (39,0;122,0) -> (21,0;120,5): en (39;122) caia sobre los pads de LED del RJ45 (agujeros pasantes) -> junto al parlante.
#  J11 y 27,5 -> 28,25: los pads del conector FPC oficial estan 1,85 mm detras del origen y tocaban la ranura de 1,2 mm.
POS_FIX = {'J1': (33.7, 118.4), 'PS1': (16.8, 98.5), 'J2': (5.0, 101.0), 'J3': (5.0, 119.5), 'J6': (21.0, 120.5),
           'J11': (21.5, 28.25)}
ANCHOR = {}
for r_ in ['C1', 'C2', 'R5', 'C13', 'R21', 'R22', 'R23', 'R24', 'R25', 'R26', 'R27', 'R28', 'R29', 'C29', 'R30', 'R31']:
    ANCHOR[r_] = (12, 37)
for r_ in ['R6', 'C16', 'C17', 'C18', 'C19', 'C20', 'C21', 'C22', 'C23', 'FB1', 'R7', 'R8', 'R9', 'R10', 'C24', 'C25',
           'R11', 'R12']:
    ANCHOR[r_] = (31, 30)
ANCHOR['C14'] = (37, 9)
ANCHOR['C15'] = (37, 9)
for r_ in ['C4', 'C5']:
    ANCHOR[r_] = (22, 47)
for r_ in ['C6', 'R1', 'R2', 'C7', 'C8', 'R3', 'R4', 'C9', 'C10', 'C11']:
    ANCHOR[r_] = (30, 47)
for r_ in ['R13', 'R14', 'R15', 'D5', 'D6', 'D7', 'R16', 'R17', 'R18', 'C26', 'C27', 'C28']:
    ANCHOR[r_] = (13, 88)
ANCHOR['R19'] = ANCHOR['R20'] = (33, 66)
ANCHOR['C32'] = (12, 108)
ANCHOR['C30'] = ANCHOR['C31'] = (33, 110)
for r_ in ['L10', 'L11', 'C47', 'C48', 'C49', 'C50', 'C51', 'C52', 'R42', 'C53']:
    ANCHOR[r_] = (30, 75)
for r_ in ['C42', 'C43', 'C44', 'C45', 'C46', 'C54', 'R44']:
    ANCHOR[r_] = (14, 76)
ANCHOR['C40'] = ANCHOR['C41'] = (6, 76)
for r_ in ['C55', 'C56', 'C57', 'C58', 'C59', 'R46', 'R47', 'C62', 'C65']:
    ANCHOR[r_] = (21.5, 29)
ANCHOR['C63'] = (9, 12)
ANCHOR['C64'] = (21.5, 27.5)

PCB_EXCL = {  # zonas prohibidas para auto-colocacion: (x0,y0,x1,y1,caras)
    'P': [(0, 0, 22, 7, 'both')],
    'F': [(1.5, 30, 41.5, 70, 'both'), (4.5, 63.5, 7.0, 72, 'both'), (5, 70.4, 31, 72.2, 'top'),
          (19.2, 70.4, 20.8, 72.2, 'both'), (29.2, 70.4, 30.8, 72.2, 'both'), (12.4, 22.4, 30.6, 25.2, 'both')],
}


# ------------------------------------------------------------------ CSV
def leer_partes():
    rows = []
    with open(CSV, encoding='utf-8-sig', newline='') as f:
        rd = csv.reader(f, delimiter=';')
        head = next(rd)
        for r in rd:
            if not r or not r[0].strip():
                continue
            d = dict(zip(head, r[:len(head)]))
            if len(r) > len(head):
                d['notas'] = ';'.join(r[len(head) - 1:])
            rows.append(d)
    parts = []
    for d in rows:
        if d['placa'] not in ('P', 'F'):
            continue
        cant = int(d['cant'])
        refs = [d['ref']]
        if cant > 1:
            m = re.search(r'([A-Z]+)(\d+)\s*-\s*[A-Z]*(\d+)', d['notas'])
            if not m:
                raise SystemExit('No puedo expandir %s (cant %s, nota %r)' % (d['ref'], cant, d['notas']))
            refs = ['%s%d' % (m.group(1), k) for k in range(int(m.group(2)), int(m.group(3)) + 1)]
            if len(refs) != cant:
                raise SystemExit('Expansion de %s da %d refs, cant=%d' % (d['ref'], len(refs), cant))
        for r in refs:
            p = dict(d)
            p['ref'] = r
            p['board'] = d['placa']
            p['dnp_b'] = d['dnp'].strip().upper() == 'DNP'
            p['x'] = float(d['x']) if d['x'].strip() else None
            p['y'] = float(d['y']) if d['y'].strip() else None
            p['rot'] = float(d['rot']) if d['rot'].strip() else 0.0
            p['side'] = d['cara'].strip()
            if r in FIXED_POS:
                p['x'], p['y'] = FIXED_POS[r]
                if not r.startswith('U'):
                    p['rot'] = 0.0
            if r in EXTRA_POS:
                p['x'], p['y'], p['rot'], p['side'] = EXTRA_POS[r]
            if r in ROT_FIX:
                p['rot'] = ROT_FIX[r]
            if r in POS_FIX:
                p['x'], p['y'] = POS_FIX[r]
            parts.append(p)
    parts = [p for p in parts if p['ref'] not in ('PCB1', 'PCB2', 'FER1')]
    return parts


def fp_of(p):
    """lib_id de footprint para el PCB."""
    f = p['footprint_kicad'].strip()
    if f in ('-', ''):
        return None
    return f


# ------------------------------------------------------------------ simbolos / redes
def resolve(ref, symname, spec):
    """Devuelve {num: net|None} para todos los pines del simbolo."""
    sym = SYMS[symname]
    res = {}
    if not sym.pins:
        return res
    if isinstance(spec, tuple):
        assert len(sym.pins) == 2, ref
        res = {'1': spec[0], '2': spec[1]}
        return res
    used = set()
    for p in sym.pins:
        k_num = '#' + p['number']
        if k_num in spec:
            res[p['number']] = spec[k_num]
            used.add(k_num)
        elif p['name'] in spec:
            res[p['number']] = spec[p['name']]
            used.add(p['name'])
        else:
            raise SystemExit('%s: pin %s (%s) sin red' % (ref, p['number'], p['name']))
    extra = set(spec) - used
    if extra:
        raise SystemExit('%s: claves de red no usadas: %s' % (ref, extra))
    return res


class Item:
    pass


def build_items(board, parts):
    """Construye los items de esquematico (simbolos) con tamano y bounding box."""
    items = []
    for p in parts:
        ref = p['ref']
        sname = R.sym_name(ref)
        sym = SYMS[sname]
        spec = board['nets'].get(ref)
        if sym.pins and spec is None:
            raise SystemExit('Falta conectividad para %s' % ref)
        nets = resolve(ref, sname, spec) if sym.pins else {}
        rot = 90 if sname in ('R', 'C', 'L', 'Fuse', 'D', 'SW_Push') else 0
        it = Item()
        it.part, it.ref, it.sym, it.nets, it.rot, it.group = p, ref, sym, nets, rot, p['grupo']
        # bounding box relativo al origen
        if rot == 90:
            xs, ys = [-sym.h - 1.0, sym.h + 1.0], [-4.5, 4.5]
        else:
            xs, ys = [-sym.w - 1.0, sym.w + 1.0], [-sym.h - 4.5, sym.h + 4.5]
        it.pins = []
        for pin in sym.pins:
            pt, lab = pin_geometry(sym, pin, (0, 0), rot)
            net = nets[pin['number']]
            ln = (len(net) * 1.0 + 2.0) if net else 2.5
            it.pins.append((pin, pt, lab, net))
            xs.append(pt[0])
            ys.append(pt[1])
            if lab == 0:
                xs.append(pt[0] + ln)
            elif lab == 180:
                xs.append(pt[0] - ln)
            elif lab == 90:
                ys.append(pt[1] - ln)
            else:
                ys.append(pt[1] + ln)
        it.bb = (min(xs) - 1, min(ys) - 1, max(xs) + 1, max(ys) + 1)
        it.w = it.bb[2] - it.bb[0]
        it.h = it.bb[3] - it.bb[1]
        items.append(it)
    return items


def shelf(items, maxw, gap=2.54):
    """Empaquetado por estantes. items con .w .h ; asigna .px .py relativos. Devuelve (W,H)."""
    x = y = rowh = 0.0
    W = 0.0
    for it in items:
        if x > 0 and x + it.w > maxw:
            x = 0.0
            y += rowh + gap
            rowh = 0.0
        it.px, it.py = x, y
        x += it.w + gap
        rowh = max(rowh, it.h)
        W = max(W, x - gap)
    return W, y + rowh


def columns(items, hcol, gap=2.54):
    """Flujo en columnas: llena hacia abajo hasta hcol y pasa a la columna siguiente."""
    cols = [[]]
    y = 0.0
    for it in items:
        if cols[-1] and y + it.h > hcol:
            cols.append([])
            y = 0.0
        cols[-1].append(it)
        y += it.h + gap
    x = 0.0
    H = 0.0
    for c in cols:
        cw = max(i.w for i in c)
        yy = 0.0
        for it in c:
            it.px, it.py = x, yy
            yy += it.h + gap
        H = max(H, yy - gap)
        x += cw + gap
    return x - gap, H


def text_item(lines, size=1.27):
    it = Item()
    it.kind = 'text'
    it.lines = lines
    it.size = size
    it.w = max(len(l) for l in lines) * size * 0.85 + 2
    it.h = len(lines) * size * 1.55 + 2
    return it


def esc_text(lines):
    return '\\n'.join(l.replace('\\', '\\\\').replace('"', '\\"') for l in lines)


# ------------------------------------------------------------------ esquematico
def generar_sch(bkey, board, parts, notas_extra):
    items = build_items(board, parts)
    groups = {}
    for it in items:
        groups.setdefault(it.group, []).append(it)
    if bkey == 'P':
        tb = text_item(['TABLA DE PINES ESP32-WROVER-E (diseno sec.4)',
                        'GPIO   Senal            Dir  Notas / strapping'] +
                       ['%-6s %-16s %-4s %s' % r for r in R.ESP_TABLE] +
                       ['', 'Strapping: GPIO0 (boot), GPIO2, GPIO5, GPIO12 (MTDI, bajo=3.3V flash),',
                        'GPIO15 (MTDO). GPIO6-11 flash, GPIO16/17 PSRAM: no usar.',
                        'espefuse.py set_flash_voltage 3.3V para anular strap de GPIO12.'], 1.0)
    else:
        tb = text_item(notas_extra, 1.0)
    tb.group = 'NOTAS'
    tb.px = tb.py = 0.0
    PW = 395.0

    def armar(hcol):
        blocks = []
        for g, its in groups.items():
            its.sort(key=lambda i: (0 if len(i.sym.pins) > 2 else 1, -i.h))
            W, H = columns(its, hcol)
            blocks.append(dict(name=g, items=its, bw=max(W, 30), bh=H + 8))
        blocks.append(dict(name='NOTAS', items=[tb], bw=tb.w, bh=tb.h + 8))
        blocks.sort(key=lambda b: -b['bh'])
        pageitems = [type('B', (), dict(w=b['bw'], h=b['bh'], blk=b))() for b in blocks]
        W, H = shelf(pageitems, PW, 6.0)
        return pageitems, H

    best = min(range(40, 200, 5), key=lambda hc: armar(hc)[1])
    pageitems, H = armar(best)
    X0, Y0 = 12.0, 22.0
    root = uid('sch', bkey, 'root')
    L = []
    L.append('(kicad_sch')
    L.append('\t(version 20231120)')
    L.append('\t(generator "eeschema")')
    L.append('\t(generator_version "8.0")')
    L.append('\t(uuid %s)' % q(root))
    L.append('\t(paper "A3")')
    L.append('\t(title_block (title %s) (date "2026-12-08") (rev "A") (company "OmniControl - EPSILON 1") '
             '(comment 1 "Generado por tools/generar_kicad.py desde docs/EPSILON1-diseno.md y EPSILON1-partes.csv") '
             '(comment 2 "Conectividad por etiquetas de red; ver LEEME-kicad.md"))' % q(board['title']))
    used = sorted({it.sym.name for it in items})
    L.append('\t(lib_symbols')
    for nm in used:
        L.append(SYMS[nm].emit())
    L.append('\t)')
    body = []
    sch_uuid = {}
    for pb in pageitems:
        b = pb.blk
        bx, by = X0 + pb.px, Y0 + pb.py
        body.append('\t(text %s (exclude_from_sim no) (at %s %s 0) (effects (font (size 2.54 2.54)) (justify left bottom)) (uuid %s))'
                    % (q('== %s ==' % b['name']), n(snap(bx)), n(snap(by + 4)), q(uid('sch', bkey, 'hd', b['name']))))
        for it in b['items']:
            ix, iy = bx + it.px, by + 8 + it.py
            if getattr(it, 'kind', '') == 'text':
                body.append('\t(text %s (exclude_from_sim no) (at %s %s 0) (effects (font (size %s %s)) (justify left top)) (uuid %s))'
                            % (q('\n'.join(it.lines)), n(snap(ix)), n(snap(iy)), n(it.size), n(it.size),
                               q(uid('sch', bkey, 'tx', 'notas'))))
                continue
            ox = snap(ix - it.bb[0])
            oy = snap(iy - it.bb[1])
            su = uid('sch', bkey, it.ref)
            sch_uuid[it.ref] = su
            p = it.part
            fpl = fp_of(p) or ''
            props = [('Reference', it.ref, None), ('Value', p['valor'], None)]
            sym = it.sym
            if it.rot == 90:
                rpos = (ox, oy - 3.81)
                vpos = (ox, oy + 3.81)
            else:
                rpos = (ox, oy - sym.h - 2.54)
                vpos = (ox, oy + sym.h + 2.54)
            rpos = (snap(rpos[0]), snap(rpos[1]))
            vpos = (snap(vpos[0]), snap(vpos[1]))
            rj = 'left' if (sym.name == 'Q_NPN') else None
            body.append('\t(symbol (lib_id %s) (at %s %s %s) (unit 1)' % (q('epsilon1:' + sym.name), n(ox), n(oy), n(it.rot)))
            body.append('\t\t(exclude_from_sim no) (in_bom yes) (on_board %s) (dnp %s)'
                        % ('yes' if fpl else 'no',          # ANT1 (antena = pistas) no tiene huella
                           'yes' if p['dnp_b'] else 'no'))
            body.append('\t\t(uuid %s)' % q(su))
            body.append('\t\t(property "Reference" %s (at %s %s 0) %s)' % (q(it.ref), n(rpos[0]), n(rpos[1]), FONT))
            body.append('\t\t(property "Value" %s (at %s %s 0) %s)' % (q(p['valor']), n(vpos[0]), n(vpos[1]), FONT))
            body.append('\t\t(property "Footprint" %s (at %s %s 0) %s)' % (q(fpl), n(ox), n(oy), FONT_H))
            body.append('\t\t(property "Datasheet" "" (at %s %s 0) %s)' % (n(ox), n(oy), FONT_H))
            body.append('\t\t(property "Description" %s (at %s %s 0) %s)' % (q(p['descripcion']), n(ox), n(oy), FONT_H))
            body.append('\t\t(property "MPN" %s (at %s %s 0) %s)' % (q(p['mpn']), n(ox), n(oy), FONT_H))
            body.append('\t\t(property "Fabricante" %s (at %s %s 0) %s)' % (q(p['fabricante']), n(ox), n(oy), FONT_H))
            body.append('\t\t(property "LCSC" %s (at %s %s 0) %s)' % (q(p['lcsc']), n(ox), n(oy), FONT_H))
            for pin in sym.pins:
                body.append('\t\t(pin %s (uuid %s))' % (q(pin['number']), q(uid('sch', bkey, it.ref, 'pin', pin['number']))))
            body.append('\t\t(instances (project %s (path %s (reference %s) (unit 1))))' % (
                q(board['name']), q('/' + root), q(it.ref)))
            body.append('\t)')
            for (pin, pt, lab, net) in it.pins:
                pos = pin_geometry(sym, pin, (ox, oy), it.rot)[0]
                if net is None:
                    body.append('\t(no_connect (at %s %s) (uuid %s))' % (
                        n(pos[0]), n(pos[1]), q(uid('sch', bkey, it.ref, 'nc', pin['number']))))
                else:
                    # Etiquetas GLOBALES: el nombre de red queda "GND", "+3V3"... (las locales de la hoja raiz darian
                    # "/GND", y no coincidirian con los patrones de netclass ni con los nombres del PCB).
                    just = 'right' if lab in (180, 270) else 'left'
                    body.append('\t(global_label %s (shape passive) (at %s %s %s) (fields_autoplaced yes)'
                                ' (effects (font (size 1.27 1.27)) (justify %s)) (uuid %s)'
                                ' (property "Intersheetrefs" "${INTERSHEET_REFS}" (at %s %s 0)'
                                ' (effects (font (size 1.27 1.27)) (justify %s) hide)))' % (
                                    q(net), n(pos[0]), n(pos[1]), n(lab), just,
                                    q(uid('sch', bkey, it.ref, 'lab', pin['number'])),
                                    n(pos[0]), n(pos[1]), just))
    L += body
    L.append('\t(sheet_instances (path "/" (page "1")))')
    L.append(')')
    return '\n'.join(L) + '\n', sch_uuid


# ------------------------------------------------------------------ PCB
def rot_rect(w, h, rot):
    r = int(round(rot)) % 180
    return (h, w) if r == 90 else (w, h)


class Placer:
    def __init__(self, W, H, excl):
        self.W, self.H = W, H
        self.rects = {'top': [], 'bottom': []}
        self.excl = {'top': [], 'bottom': []}
        for (x0, y0, x1, y1, f) in excl:
            for face in (('top', 'bottom') if f == 'both' else (f,)):
                self.excl[face].append((x0, y0, x1, y1))
        self.cand = sorted(((dx * 0.5, dy * 0.5) for dx in range(-120, 121) for dy in range(-160, 161)),
                           key=lambda t: t[0] ** 2 + t[1] ** 2)

    def add(self, face, cx, cy, w, h):
        self.rects[face].append((cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2))

    def add_excl(self, face, r):
        self.excl[face].append(r)

    def free(self, face, cx, cy, w, h, gap=0.2):
        x0, y0, x1, y1 = cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2
        if x0 < 0.5 or y0 < 0.5 or x1 > self.W - 0.5 or y1 > self.H - 0.5:
            return False
        for (a, b, c, d) in self.rects[face] + self.excl[face]:
            if x0 < c + gap and x1 > a - gap and y0 < d + gap and y1 > b - gap:
                return False
        return True

    def find(self, face, w, h, ax, ay):
        for dx, dy in self.cand:
            cx, cy = round(ax + dx, 2), round(ay + dy, 2)
            if self.free(face, cx, cy, w, h):
                return cx, cy
        raise SystemExit('Sin lugar para pieza %.1fx%.1f cerca de %s,%s' % (w, h, ax, ay))


def colocar(bkey, board, parts):
    """Devuelve lista de dicts de footprint con posicion."""
    pl = Placer(board['W'], board['H'], PCB_EXCL[bkey])
    out = []
    fixed, auto = [], []
    for p in parts:
        lib = fp_of(p)
        if lib is None:
            continue
        if lib not in GEOM:
            raise SystemExit('Sin geometria para %s (%s)' % (p['ref'], lib))
        side = p['side'] or 'top'
        if p['x'] is not None:
            fixed.append(p)
        else:
            auto.append(p)
    for (hx, hy) in board['holes']:
        for face in ('top', 'bottom'):
            pl.add_excl(face, (hx - 2.7, hy - 2.7, hx + 2.7, hy + 2.7))
    for p in fixed:
        lib = fp_of(p)
        g = GEOM[lib]
        w, h = rot_rect(g['crt'][0], g['crt'][1], p['rot'])
        side = p['side'] or 'top'
        pl.add(side, p['x'], p['y'], w, h)
        if g['attr'] == 'through_hole' and not lib.startswith('MountingHole'):
            pl.add('bottom' if side == 'top' else 'top', p['x'], p['y'], w, h)
        out.append(dict(p=p, lib=lib, side=side, x=p['x'], y=p['y'], rot=p['rot']))
    # auto: por orden de aparicion en CSV
    for p in auto:
        lib = fp_of(p)
        g = GEOM[lib]
        side = p['side'] or 'top'
        w, h = g['crt']
        anc = ANCHOR.get(p['ref'])
        if anc is None:
            raise SystemExit('Sin ancla para %s' % p['ref'])
        cx, cy = pl.find(side, w, h, anc[0], anc[1])
        pl.add(side, cx, cy, w, h)
        out.append(dict(p=p, lib=lib, side=side, x=cx, y=cy, rot=0.0))
    return out


def gl(x0, y0, x1, y1, layer, key, w=0.1, typ='default'):
    return '\t(gr_line (start %s %s) (end %s %s) (stroke (width %s) (type %s)) (layer %s) (uuid %s))' % (
        n(x0 + ORG[0]), n(y0 + ORG[1]), n(x1 + ORG[0]), n(y1 + ORG[1]), n(w), typ, q(layer), q(uid('pcbl', key)))


def grect(x0, y0, x1, y1, layer, key, w=0.1, typ='default'):
    return '\t(gr_rect (start %s %s) (end %s %s) (stroke (width %s) (type %s)) (fill none) (layer %s) (uuid %s))' % (
        n(x0 + ORG[0]), n(y0 + ORG[1]), n(x1 + ORG[0]), n(y1 + ORG[1]), n(w), typ, q(layer), q(uid('pcbr', key)))


def gtxt(txt, x, y, layer, key, size=1.0, rot=0):
    return '\t(gr_text %s (at %s %s %s) (layer %s) (uuid %s) (effects (font (size %s %s) (thickness 0.15))))' % (
        q(txt), n(x + ORG[0]), n(y + ORG[1]), n(rot), q(layer), q(uid('pcbt', key)), n(size), n(size))


def garc(s, m, e, layer, key, w=0.1):
    return '\t(gr_arc (start %s %s) (mid %s %s) (end %s %s) (stroke (width %s) (type default)) (layer %s) (uuid %s))' % (
        n(s[0] + ORG[0]), n(s[1] + ORG[1]), n(m[0] + ORG[0]), n(m[1] + ORG[1]), n(e[0] + ORG[0]), n(e[1] + ORG[1]),
        n(w), q(layer), q(uid('pcba', key)))


def poly_zone(x0, y0, x1, y1):
    return '(polygon (pts (xy %s %s) (xy %s %s) (xy %s %s) (xy %s %s)))' % (
        n(x0 + ORG[0]), n(y0 + ORG[1]), n(x1 + ORG[0]), n(y0 + ORG[1]), n(x1 + ORG[0]), n(y1 + ORG[1]),
        n(x0 + ORG[0]), n(y1 + ORG[1]))


def contorno(W, H, r=1.0):
    a = r - r * math.sqrt(0.5)
    o = []
    o.append(gl(r, 0, W - r, 0, 'Edge.Cuts', 'e1'))
    o.append(gl(W, r, W, H - r, 'Edge.Cuts', 'e2'))
    o.append(gl(W - r, H, r, H, 'Edge.Cuts', 'e3'))
    o.append(gl(0, H - r, 0, r, 'Edge.Cuts', 'e4'))
    o.append(garc((0, r), (a, a), (r, 0), 'Edge.Cuts', 'a1'))
    o.append(garc((W - r, 0), (W - a, a), (W, r), 'Edge.Cuts', 'a2'))
    o.append(garc((W, H - r), (W - a, H - a), (W - r, H), 'Edge.Cuts', 'a3'))
    o.append(garc((r, H), (a, H - a), (0, H - r), 'Edge.Cuts', 'a4'))
    return o


def cotas(bkey, W, H, holes):
    o = []
    k = 'dim' + bkey
    # ancho
    o.append(gl(0, -5, W, -5, 'Dwgs.User', k + 'w'))
    o.append(gl(0, -6.5, 0, -3.5, 'Dwgs.User', k + 'w0'))
    o.append(gl(W, -6.5, W, -3.5, 'Dwgs.User', k + 'w1'))
    o.append(gtxt('%s mm' % ('43,0'), W / 2, -7, 'Dwgs.User', k + 'wt'))
    o.append(gl(W + 5, 0, W + 5, H, 'Dwgs.User', k + 'h'))
    o.append(gl(W + 3.5, 0, W + 6.5, 0, 'Dwgs.User', k + 'h0'))
    o.append(gl(W + 3.5, H, W + 6.5, H, 'Dwgs.User', k + 'h1'))
    o.append(gtxt('%s mm' % ('%.1f' % H).replace('.', ','), W + 8.5, H / 2, 'Dwgs.User', k + 'ht', 1.0, 90))
    for i, (hx, hy) in enumerate(holes):
        o.append(gl(hx - 2, hy, hx + 2, hy, 'Dwgs.User', k + 'hx%d' % i, 0.05))
        o.append(gl(hx, hy - 2, hx, hy + 2, 'Dwgs.User', k + 'hy%d' % i, 0.05))
        tx = hx + 3.2 if hx < W / 2 else hx - 3.2
        o.append(gtxt('H%d d2,7 (%s;%s)' % (i + 1, ('%.1f' % hx).replace('.', ','), ('%.1f' % hy).replace('.', ',')),
                      tx, hy + (5 if hy < H / 2 else -5), 'Dwgs.User', k + 'ht%d' % i, 0.8))
    return o


def generar_pcb(bkey, board, parts, sch_uuid):
    W, H = board['W'], board['H']
    placed = colocar(bkey, board, parts)
    L = []
    L.append('(kicad_pcb')
    L.append('\t(version 20240108)')
    L.append('\t(generator "pcbnew")')
    L.append('\t(generator_version "8.0")')
    L.append('\t(general (thickness 1.6) (legacy_teardrops no))')
    L.append('\t(paper "A4")')
    L.append('\t(title_block (title %s) (date "2026-12-08") (rev "A") (company "OmniControl - EPSILON 1"))' % q(board['title']))
    L.append('\t(layers')
    L.append('\t\t(0 "F.Cu" signal)')
    if board['layers'] == 4:
        L.append('\t\t(1 "In1.Cu" power)')
        L.append('\t\t(2 "In2.Cu" power)')
    L.append('\t\t(31 "B.Cu" signal)')
    for (num, nm, ty, alias) in [(32, 'B.Adhes', 'user', 'B.Adhesive'), (33, 'F.Adhes', 'user', 'F.Adhesive'),
                                 (34, 'B.Paste', 'user', None), (35, 'F.Paste', 'user', None),
                                 (36, 'B.SilkS', 'user', 'B.Silkscreen'), (37, 'F.SilkS', 'user', 'F.Silkscreen'),
                                 (38, 'B.Mask', 'user', None), (39, 'F.Mask', 'user', None),
                                 (40, 'Dwgs.User', 'user', 'User.Drawings'), (41, 'Cmts.User', 'user', 'User.Comments'),
                                 (42, 'Eco1.User', 'user', 'User.Eco1'), (43, 'Eco2.User', 'user', 'User.Eco2'),
                                 (44, 'Edge.Cuts', 'user', None), (45, 'Margin', 'user', None),
                                 (46, 'B.CrtYd', 'user', 'B.Courtyard'), (47, 'F.CrtYd', 'user', 'F.Courtyard'),
                                 (48, 'B.Fab', 'user', None), (49, 'F.Fab', 'user', None)]:
        L.append('\t\t(%d %s %s%s)' % (num, q(nm), ty, (' ' + q(alias)) if alias else ''))
    L.append('\t)')
    L.append('\t(setup (pad_to_mask_clearance 0) (allow_soldermask_bridges_in_footprints no))')
    nets = [(0, '')]
    if bkey == 'P':
        nets += [(1, 'GND')]
    else:
        nets += [(1, 'GND'), (2, 'ANT_A'), (3, 'ANT_B')]
    for (i, nm) in nets:
        L.append('\t(net %d %s)' % (i, q(nm)))
    # footprints
    for e in placed:
        p = e['p']
        key = bkey
        fx, fy = e['x'] + ORG[0], e['y'] + ORG[1]
        extra = None
        if p['ref'] == 'MK1':
            extra = [(0.8, 0, 0, 'snd')]
        L.append(footprint(p['ref'], p['valor'], e['lib'], e['side'], fx, fy, e['rot'], sch_uuid[p['ref']], key,
                           p['dnp_b'], extra, p['descripcion']))
    # contorno
    L += contorno(W, H)
    if bkey == 'F':
        # ranura FPC 17,0 x 1,2 centrada (21,5; 23,8)
        cx, cy, sl, sw = 21.5, 23.8, 17.0, 1.2
        x0, x1 = cx - sl / 2 + sw / 2, cx + sl / 2 - sw / 2
        L.append(gl(x0, cy - sw / 2, x1, cy - sw / 2, 'Edge.Cuts', 'sl1'))
        L.append(gl(x1, cy + sw / 2, x0, cy + sw / 2, 'Edge.Cuts', 'sl2'))
        L.append(garc((x1, cy - sw / 2), (cx + sl / 2, cy), (x1, cy + sw / 2), 'Edge.Cuts', 'sla1'))
        L.append(garc((x0, cy + sw / 2), (cx - sl / 2, cy), (x0, cy - sw / 2), 'Edge.Cuts', 'sla2'))
    # cotas
    L += cotas(bkey, W, H, board['holes'])
    if bkey == 'P':
        L.append(grect(0, 0, 22, 7, 'Dwgs.User', 'kois', 0.1, 'dash'))
        L.append(gtxt('KEEP-OUT ANTENA ESP32 (x 0-22, y<=7, todas las capas)', 11, 9.0, 'Dwgs.User', 'kot', 0.6))
        L.append(grect(2.0, 0.9, 20.0, 32.3, 'Dwgs.User', 'u1o', 0.1))
        L.append(gtxt('U1 18,0x31,4 centro (11,0;16,6)', 11, 34.0, 'Dwgs.User', 'u1t', 0.6))
        L.append(gtxt('J1 sobresale 1 mm del borde inferior (HR911105A)', 21.5, 131, 'Dwgs.User', 'j1t', 0.7))
    else:
        L.append(grect(3.5, 32, 39.5, 68, 'Dwgs.User', 'ant', 0.1))
        L.append(gtxt('ANTENA NFC 36x36 (x 3,5-39,5; y 32-68) centro (21,5;50,0)', 21.5, 29.2, 'Dwgs.User', 'antt', 0.6))
        L.append(grect(1.5, 30, 41.5, 70, 'Dwgs.User', 'antk', 0.1, 'dash'))
        L.append(grect(1.5, 30, 41.5, 70, 'Dwgs.User', 'fer', 0.05, 'dot'))
        L.append(gtxt('Ferrita 40x40 (cara trasera) / keep-out 2 mm', 21.5, 71.0, 'Dwgs.User', 'fert', 0.6))
        L.append(grect(21.5 - 13.35, 12.6 - 9.63, 21.5 + 13.35, 12.6 + 9.63, 'Dwgs.User', 'oled', 0.1))
        L.append(gtxt('OLED 26,70x19,26 centro (21,5;12,6)', 21.5, 1.5, 'Dwgs.User', 'oledt', 0.7))
        L.append(gtxt('Ranura FPC 17,0x1,2 en (21,5;23,8)', 21.5, 20.2, 'Dwgs.User', 'slt', 0.7))
        L.append(gtxt('Agujero sonido d0,8 en MK1 (4,0;12,0)', 21.5, 17.0, 'Dwgs.User', 'snt', 0.6))
        # antena: espiral 3 vueltas, pista 0,5 / separacion 0,5 (paso 1,0), centro de pista inset 0,25
        L0, R0, T0, B0 = 3.75, 39.25, 32.25, 67.75
        pts = [(30.0, B0), (R0, B0), (R0, T0), (L0, T0), (L0, B0 - 1)]
        pts += [(R0 - 1, B0 - 1), (R0 - 1, T0 + 1), (L0 + 1, T0 + 1), (L0 + 1, B0 - 2)]
        pts += [(R0 - 2, B0 - 2), (R0 - 2, T0 + 2), (L0 + 2, T0 + 2), (L0 + 2, B0 - 3)]
        segs = []
        for i in range(len(pts) - 1):
            segs.append((pts[i], pts[i + 1], 'F.Cu', 2))
        inner = pts[-1]                       # (5.75, 64.75)
        yo = 71.2
        segs.append((inner, (inner[0], yo), 'B.Cu', 3))      # cruce por B.Cu
        segs.append(((inner[0], yo), (20.0, yo), 'F.Cu', 3))
        segs.append(((30.0, B0), (30.0, yo), 'F.Cu', 2))
        k = 0
        for (a, b, ly, net) in segs:
            k += 1
            L.append('\t(segment (start %s %s) (end %s %s) (width 0.5) (layer %s) (net %d) (uuid %s))' % (
                n(a[0] + ORG[0]), n(a[1] + ORG[1]), n(b[0] + ORG[0]), n(b[1] + ORG[1]), q(ly), net, q(uid('seg', k))))
        for k, (vx, vy, net) in enumerate([(inner[0], inner[1], 3), (inner[0], yo, 3), (20.0, yo, 3), (30.0, yo, 2)]):
            L.append('\t(via (at %s %s) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net %d) (uuid %s))' % (
                n(vx + ORG[0]), n(vy + ORG[1]), net, q(uid('via', k))))
        L.append(gtxt('ANT_A', 33, 72.5, 'Dwgs.User', 'tA', 0.6))
        L.append(gtxt('ANT_B', 14, 72.5, 'Dwgs.User', 'tB', 0.6))
    # zonas
    if bkey == 'P':
        L.append('\t(zone (net 1) (net_name "GND") (layer "In1.Cu") (uuid %s) (name "GND_In1") (hatch edge 0.5)'
                 ' (connect_pads yes (clearance 0.2)) (min_thickness 0.2) (filled_areas_thickness no)'
                 ' (fill (thermal_gap 0.3) (thermal_bridge_width 0.3)) %s)' % (q(uid('z', 'gnd')), poly_zone(0.3, 0.3, W - 0.3, H - 0.3)))
        L.append('\t(zone (net 0) (net_name "") (layers "F.Cu" "In1.Cu" "In2.Cu" "B.Cu") (uuid %s) (name "KO_ANT_ESP32") (hatch edge 0.5)'
                 ' (connect_pads (clearance 0)) (min_thickness 0.25) (filled_areas_thickness no)'
                 ' (keepout (tracks not_allowed) (vias not_allowed) (pads not_allowed) (copperpour not_allowed) (footprints allowed))'
                 ' (fill (thermal_gap 0.5) (thermal_bridge_width 0.5)) %s)' % (q(uid('z', 'ko')), poly_zone(0, 0, 22, 7)))
    else:
        L.append('\t(zone (net 1) (net_name "GND") (layer "B.Cu") (uuid %s) (name "GND_Bcu") (hatch edge 0.5)'
                 ' (connect_pads yes (clearance 0.2)) (min_thickness 0.2) (filled_areas_thickness no)'
                 ' (fill (thermal_gap 0.3) (thermal_bridge_width 0.3)) %s)' % (q(uid('z', 'gndf')), poly_zone(0.3, 0.3, W - 0.3, H - 0.3)))
        L.append('\t(zone (net 0) (net_name "") (layers "F.Cu" "B.Cu") (uuid %s) (name "KO_ANT_NFC") (hatch edge 0.5)'
                 ' (connect_pads (clearance 0)) (min_thickness 0.25) (filled_areas_thickness no)'
                 ' (keepout (tracks allowed) (vias allowed) (pads allowed) (copperpour not_allowed) (footprints allowed))'
                 ' (fill (thermal_gap 0.5) (thermal_bridge_width 0.5)) %s)' % (q(uid('z', 'kof')), poly_zone(1.5, 30, 41.5, 70)))
    L.append(')')
    return '\n'.join(L) + '\n'


# ------------------------------------------------------------------ proyecto / reglas
def netclass(name, track, clr, via=0.6, drill=0.3, dp_w=0.2, dp_g=0.25):
    return {"bus_width": 12, "clearance": clr, "diff_pair_gap": dp_g, "diff_pair_via_gap": 0.25,
            "diff_pair_width": dp_w, "line_style": 0, "microvia_diameter": 0.3, "microvia_drill": 0.1,
            "name": name, "pcb_color": "rgba(0, 0, 0, 0.000)", "schematic_color": "rgba(0, 0, 0, 0.000)",
            "track_width": track, "via_diameter": via, "via_drill": drill, "wire_width": 6}


def generar_pro(bkey, board):
    classes = [netclass('Default', 0.2, 0.15),
               netclass('POWER', 0.5, 0.2),
               # RELAY: separacion de la propia clase 1,0 (los pads de J3 estan a 1,7 mm y los del rele a 1,4 mm entre si);
               # la separacion de 2 mm contra otras redes la impone la regla 'contactos_rele_2mm' del .kicad_dru.
               netclass('RELAY', 1.0, 1.0),
               netclass('ETH_DIFF', 0.2, 0.15, dp_w=0.2, dp_g=0.2)]
    pats = [('POWER', p) for p in ['+12V', 'VIN_PROT', 'VIN_F', '+5V', '+3V3', 'GND', 'AVDD3V3']]
    pats += [('RELAY', p) for p in ['RELAY_NO', 'RELAY_COM', 'RELAY_NC']]
    pats += [('ETH_DIFF', p) for p in ['ETH_TX*', 'ETH_RX*']]
    if bkey == 'F':
        classes.append(netclass('NFC_ANT', 0.5, 0.5))
        pats += [('NFC_ANT', 'ANT_A'), ('NFC_ANT', 'ANT_B')]
    pro = {
        "board": {
            "design_settings": {
                "defaults": {"board_outline_line_width": 0.1, "copper_line_width": 0.2, "copper_text_size_h": 1.5,
                             "copper_text_size_v": 1.5, "copper_text_thickness": 0.3, "other_line_width": 0.1,
                             "silk_line_width": 0.1, "silk_text_size_h": 1.0, "silk_text_size_v": 1.0,
                             "silk_text_thickness": 0.1},
                "diff_pair_dimensions": [{"gap": 0.0, "via_gap": 0.0, "width": 0.0}, {"gap": 0.2, "via_gap": 0.25, "width": 0.2}],
                "drc_exclusions": [],
                "meta": {"version": 2},
                "rule_severities": {},
                "rules": {"max_error": 0.005, "min_clearance": 0.15, "min_connection": 0.0,
                          "min_copper_edge_clearance": 0.3, "min_hole_clearance": 0.25, "min_hole_to_hole": 0.25,
                          "min_microvia_diameter": 0.2, "min_microvia_drill": 0.1, "min_resolved_spokes": 2,
                          "min_silk_clearance": 0.0, "min_text_height": 0.8, "min_text_thickness": 0.08,
                          "min_through_hole_diameter": 0.2, "min_track_width": 0.15, "min_via_annular_width": 0.15,
                          "min_via_diameter": 0.6, "use_height_for_length_calcs": True},
                "track_widths": [0.0, 0.15, 0.2, 0.25, 0.5, 1.0],
                "via_dimensions": [{"diameter": 0.0, "drill": 0.0}, {"diameter": 0.6, "drill": 0.3}],
                "zones_allow_external_fill": False,
                "zones_use_no_outline": True,
            },
            "layer_pairs": [],
        },
        "boards": [],
        "libraries": {"pinned_footprint_libs": [], "pinned_symbol_libs": []},
        "meta": {"filename": board['name'] + '.kicad_pro', "version": 1},
        "net_settings": {"classes": classes, "meta": {"version": 3}, "net_colors": None,
                         "netclass_assignments": None,
                         "netclass_patterns": [{"netclass": c, "pattern": p} for c, p in pats]},
        "pcbnew": {"last_paths": {"gencad": "", "idf": "", "netlist": "", "plot": "", "pos_files": "",
                                  "specctra_dsn": "", "step": "", "svg": "", "vrml": ""},
                   "page_layout_descr_file": ""},
        "schematic": {"drawing": {"default_line_thickness": 6.0, "default_text_size": 50.0, "label_size_ratio": 0.25,
                                  "pin_symbol_size": 25.0, "text_offset_ratio": 0.15},
                      "legacy_lib_dir": "", "legacy_lib_list": [], "meta": {"version": 1}},
        "sheets": [[uid('sch', bkey, 'root'), "Root"]],
        "text_variables": {},
    }
    return json.dumps(pro, indent=2) + '\n'


DRU = {
    'P': '''(version 1)
# Reglas personalizadas EPSILON 1 - placa principal (ver docs/EPSILON1-diseno.md sec.7)

(rule "contactos_rele_2mm"
  (constraint clearance (min 2mm))
  (condition "A.NetClass == 'RELAY' && B.NetClass != 'RELAY'"))

(rule "rele_ancho_1mm"
  (constraint track_width (min 1mm))
  (condition "A.NetClass == 'RELAY'"))

(rule "potencia_ancho_0.5mm"
  (constraint track_width (min 0.5mm))
  (condition "A.NetClass == 'POWER'"))

(rule "eth_par_diferencial"
  (constraint diff_pair_gap (opt 0.2mm))
  (constraint diff_pair_uncoupled (max 5mm))
  (condition "A.NetClass == 'ETH_DIFF'"))

(rule "eth_sin_vias"
  (constraint disallow via)
  (condition "A.NetClass == 'ETH_DIFF'"))

(rule "keepout_antena_esp32"
  (constraint disallow track via pad zone)
  (condition "A.intersectsArea('KO_ANT_ESP32') && A.Type != 'Footprint' && A.Reference != 'U1'"))

(rule "borde_cobre_0.3"
  (constraint edge_clearance (min 0.3mm)))
''',
    'F': '''(version 1)
# Reglas personalizadas EPSILON 1 - placa frontal (ver docs/EPSILON1-diseno.md sec.7)

# Cobre ajeno a 2 mm de la antena DENTRO del area de la antena (x 1,5-41,5 / y 30-70); fuera de ella (zona de los terminales,
# R40/R41, vias de salida) basta 0,5 mm: ahi la proximidad es inherente a la red de adaptacion.
(rule "antena_nfc_cobre_exclusivo"
  (constraint clearance (min 2mm))
  (condition "A.NetClass == 'NFC_ANT' && B.NetClass != 'NFC_ANT' && B.Type != 'Zone' && B.insideArea('KO_ANT_NFC')"))

(rule "antena_nfc_vecinos"
  (constraint clearance (min 0.5mm))
  (condition "A.NetClass == 'NFC_ANT' && B.NetClass != 'NFC_ANT' && B.Type != 'Zone' && !B.insideArea('KO_ANT_NFC')"))

(rule "antena_nfc_ancho_0.5"
  (constraint track_width (min 0.5mm))
  (condition "A.NetClass == 'NFC_ANT'"))

(rule "relleno_fuera_de_antena"
  (constraint clearance (min 2mm))
  (condition "A.NetClass == 'NFC_ANT' && B.Type == 'Zone'"))

(rule "potencia_ancho_0.5mm"
  (constraint track_width (min 0.5mm))
  (condition "A.NetClass == 'POWER'"))

(rule "borde_cobre_0.3"
  (constraint edge_clearance (min 0.3mm)))
''',
}

SYMLIB_TABLE = '''(sym_lib_table
  (version 7)
  (lib (name "epsilon1")(type "KiCad")(uri "${KIPRJMOD}/../lib/epsilon1.kicad_sym")(options "")(descr "Simbolos EPSILON 1"))
)
'''

FPLIB_TABLE = '''(fp_lib_table
  (version 7)
  (lib (name "epsilon1")(type "KiCad")(uri "${KIPRJMOD}/../lib/epsilon1.pretty")(options "")(descr "Huellas propias EPSILON 1 (ESP32-WROVER-E, Ag9905MT, OLED 0.96 panel)"))
)
'''

NOTAS_F = ['NOTAS PLACA FRONTAL', '',
           'Antena NFC: espiral 36x36 mm, 3 vueltas, pista 0,5 / sep. 0,5, en F.Cu',
           '(creada como pistas en el PCB; ANT_A / ANT_B son sus terminales).',
           'Red de adaptacion/EMC: L10/L11 + C47/C48 (EMC), C49/C50 (serie),',
           'C51/C52 (paralelo), R40/R41 (Q). Valores de partida: SINTONIZAR CON VNA.',
           '',
           'OLED SSD1306 por FPC 30p (J11): BS0=0 BS1=1 BS2=0 -> I2C.',
           'D/C# (SA0) a GND -> direccion 0x3C. D1 y D2 unidos a SDA, D0 = SCL.',
           'RES# por RC (R47/C62). C65 (4,7 uF) en VCC (J11 pin 28).',
           '',
           'PN512: modo SPI con I2C=0 y EA=1 (R44 a 3V3). Verificar pinout HVQFN-32.',
           'RESET (EN del ESP32) va al pin NRSTPD.',
           'LED_DATA llega ya bufferizado a 5 V desde la placa principal (J10.16).']


def main():
    parts = leer_partes()
    os.makedirs(os.path.join(KICAD, 'lib'), exist_ok=True)
    # libreria de simbolos
    lib = ['(kicad_symbol_lib', '\t(version 20231120)', '\t(generator "kicad_symbol_editor")',
           '\t(generator_version "8.0")']
    for nm in sorted(SYMS):
        lib.append(SYMS[nm].emit(libprefix=''))
    lib.append(')')
    with open(os.path.join(KICAD, 'lib', 'epsilon1.kicad_sym'), 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(lib) + '\n')
    resumen = {}
    for bkey, board in BOARDS.items():
        bp = [p for p in parts if p['board'] == bkey]
        d = os.path.join(KICAD, board['key'])
        os.makedirs(d, exist_ok=True)
        sch, sch_uuid = generar_sch(bkey, board, bp, NOTAS_F)
        pcb = generar_pcb(bkey, board, bp, sch_uuid)
        files = {board['name'] + '.kicad_sch': sch, board['name'] + '.kicad_pcb': pcb,
                 board['name'] + '.kicad_pro': generar_pro(bkey, board),
                 board['name'] + '.kicad_dru': DRU[bkey], 'sym-lib-table': SYMLIB_TABLE,
                 'fp-lib-table': FPLIB_TABLE}
        for fn, content in files.items():
            with open(os.path.join(d, fn), 'w', encoding='utf-8', newline='\n') as f:
                f.write(content)
        resumen[board['key']] = (len(bp), len(sch_uuid))
    for k, v in resumen.items():
        print('%s: %d partes (%d simbolos)' % (k, v[0], v[1]))


if __name__ == '__main__':
    main()
