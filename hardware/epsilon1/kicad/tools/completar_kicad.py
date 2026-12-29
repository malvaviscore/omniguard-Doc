# -*- coding: utf-8 -*-
"""Completa los .kicad_pcb generados por generar_kicad.py (huellas oficiales, redes, hoja, relleno de zonas).

Ejecutar con el python de KiCad 10 DESPUES de generar_kicad.py:

    "C:\\Program Files\\KiCad\\10.0\\bin\\python.exe" completar_kicad.py            # ambas placas
    "C:\\Program Files\\KiCad\\10.0\\bin\\python.exe" completar_kicad.py principal

Que hace, sobre cada placa (es idempotente: se puede correr varias veces, pero lo normal es generar -> completar):
  a) Reemplaza cada huella aproximada por la oficial de la libreria estandar de KiCad 10 (o por la propia de
     lib/epsilon1.pretty, que crea crear_huellas_propias.py) segun su lib_id; conserva referencia, valor, cara, rotacion y
     el CENTRO de la pieza (las huellas oficiales no siempre tienen el origen en el centro), copia los campos del simbolo
     (Description, MPN, Fabricante, LCSC) y la ruta al simbolo (path) para la paridad esquematico-PCB.
  b) Asigna redes a los pads con el netlist oficial (kicad-cli sch export netlist), por referencia + numero de pad.
  c) Aplica POS_OVERRIDE (reubicaciones minimas por huellas oficiales mas grandes; ver tabla abajo y LEEME-kicad.md).
  d) Centra el contorno en la hoja A4 vertical (mueve TODO junto) y la pone en vertical.
  e) Rellena las zonas de cobre (GND In1.Cu en la principal, B.Cu en la frontal).
  f) Escribe informes/mapeo_huellas.md.
No rutea. Las pistas de la antena NFC de la frontal solo se trasladan.
"""
import os
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from collections import OrderedDict

import pcbnew

HERE = os.path.dirname(os.path.abspath(__file__))
KICAD = os.path.abspath(os.path.join(HERE, '..'))
STD_FP = os.environ.get('KICAD10_FOOTPRINT_DIR', r'C:\Program Files\KiCad\10.0\share\kicad\footprints')
KCLI = os.path.join(os.path.dirname(sys.executable), 'kicad-cli.exe')
V = pcbnew.VECTOR2I
mm = pcbnew.FromMM
tomm = pcbnew.ToMM

BOARDS = OrderedDict([
    ('principal', dict(name='epsilon1-principal', W=43.0, H=128.0)),
    ('frontal', dict(name='epsilon1-frontal', W=43.0, H=108.0)),
])
SHEET = (210.0, 297.0)   # A4 vertical (ancho, alto)

# Reubicaciones minimas (centro de la pieza en mm, coordenadas de placa con origen en la esquina sup. izq. del contorno).
# Motivo: la huella oficial es mas grande que la aproximada del generador o su cuerpo no entra donde dice el CSV.
#  (Las reubicaciones decididas hasta ahora viven en generar_kicad.py -> POS_FIX / FIXED_POS, para que generar+completar
#  sea reproducible y el generador coloque las piezas auxiliares con los mismos tamanos. Este diccionario queda para ajustes
#  puntuales posteriores sin tocar el generador.)
POS_OVERRIDE = {
    'principal': {},
    'frontal': {},
}

# Conectores placa-a-placa: el CENTRO es el de la matriz de pads (socket y header oficiales tienen cuerpos asimetricos
# distintos; lo que debe coincidir entre J5 y J10 es la matriz de pines).
CENTRO_POR_PADS = {'J5', 'J10'}

# Designadores que se mueven de serigrafia a Fab (tocan el borde de placa o se pisan con otra serigrafia/pads)
REF_A_FAB = {'U1', 'U3', 'J2', 'J3', 'J11', 'U10', 'Y1', 'Y10', 'D5', 'D6', 'D7'}

# Notas sobre el origen de cada huella (para el informe de mapeo)
FUENTE = {
    'epsilon1': 'PROPIA (kicad/lib/epsilon1.pretty)',
}


def lib_dir(nick):
    if nick == 'epsilon1':
        return os.path.join(KICAD, 'lib', 'epsilon1.pretty')
    return os.path.join(STD_FP, nick + '.pretty')


def exportar_netlist(sch):
    out = os.path.join(tempfile.gettempdir(), os.path.basename(sch) + '.xml')
    r = subprocess.run([KCLI, 'sch', 'export', 'netlist', '--format', 'kicadxml', '-o', out, sch],
                       capture_output=True, text=True)
    if r.returncode != 0 or not os.path.exists(out):
        raise SystemExit('kicad-cli netlist fallo: %s %s' % (r.stdout, r.stderr))
    root = ET.parse(out).getroot()
    comps = {}
    for c in root.find('components'):
        d = {'value': (c.findtext('value') or ''), 'footprint': (c.findtext('footprint') or ''),
             'description': (c.findtext('description') or '')}
        flds = c.find('fields')
        d['fields'] = {f.get('name'): (f.text or '') for f in flds} if flds is not None else {}
        comps[c.get('ref')] = d
    padnet = {}
    nets = []
    for n in root.find('nets'):
        nm = n.get('name')
        nets.append(nm)
        for node in n.findall('node'):
            padnet[(node.get('ref'), node.get('pin'))] = nm
    return comps, padnet, nets


def cy_bbox_center(fp, layer):
    fp.BuildCourtyardCaches()
    bb = fp.GetCourtyard(layer).BBox()
    return bb.Centre()


# El KiCad instalado no trae algunos modelos 3D de huellas oficiales: se genera una caja simple (STEP propio, a partir del
# rectangulo F.Fab de la huella y esta altura en mm) en lib/epsilon1.3dshapes/auto_*.step y se enlaza en su lugar.
ALTURA_AUTO = {
    'RJ45_Hanrun_HR911105A_Horizontal': (13.5, (0.75, 0.75, 0.78)),
    'Fuse_1812_4532Metric': (1.8, (0.80, 0.70, 0.50)),
    'LED_WS2812B-2020_PLCC4_2.0x2.0mm': (0.84, (0.95, 0.95, 0.90)),
    'HVQFN-32-1EP_5x5mm_P0.5mm_EP3.1x3.1mm': (0.9, (0.10, 0.10, 0.10)),
    'TQFN-16-1EP_3x3mm_P0.5mm_EP1.23x1.23mm': (0.75, (0.10, 0.10, 0.10)),
}
informe_auto = set()
MARCA = 'completar_kicad.py aplicado'     # marca en el cajetin (comentario 9) para evitar correrlo dos veces sobre la misma placa
MODELOS_KICAD = os.environ.get('KICAD10_3DMODEL_DIR', r'C:\Program Files\KiCad\10.0\share\kicad\3dmodels')


def modelo_faltante(new, nick, name, layer_fab):
    """Si el modelo oficial no existe en esta instalacion, genera uno simple y lo enlaza. Devuelve el nombre o None."""
    ms = list(new.Models())
    if not ms:
        return None
    rutas = [m.m_Filename.replace('${KICAD10_3DMODEL_DIR}', MODELOS_KICAD) for m in ms]
    if all(os.path.exists(r) for r in rutas) or name not in ALTURA_AUTO:
        return None
    xs0, ys0, xs1, ys1 = [], [], [], []
    for g in new.GraphicalItems():
        if g.GetClass() == 'PCB_SHAPE' and g.GetLayer() == layer_fab:
            b = g.GetBoundingBox()
            xs0.append(tomm(b.GetLeft())), ys0.append(tomm(b.GetTop())), xs1.append(tomm(b.GetRight())), ys1.append(tomm(b.GetBottom()))
    if not xs0:
        return None
    h, col = ALTURA_AUTO[name]
    sys.path.insert(0, HERE)
    from kc_step import box, write_step
    d = os.path.join(KICAD, 'lib', 'epsilon1.3dshapes')
    os.makedirs(d, exist_ok=True)
    fn = 'auto_' + name
    # marco del modelo: Y hacia arriba (= -y de la huella)
    write_step(os.path.join(d, fn + '.step'), fn, [box(min(xs0), -max(ys1), 0.0, max(xs1), -min(ys0), h, col)])
    new.Models().clear()
    m = pcbnew.FP_3DMODEL()
    m.m_Filename = '${KIPRJMOD}/../lib/epsilon1.3dshapes/%s.step' % fn
    m.m_Scale = pcbnew.VECTOR3D(1, 1, 1)
    m.m_Rotation = pcbnew.VECTOR3D(0, 0, 0)
    m.m_Offset = pcbnew.VECTOR3D(0, 0, 0)
    new.Add3DModel(m)
    return fn


def reemplazar_huellas(board, comps, padnet, informe):
    old_list = list(board.GetFootprints())
    nuevos = []
    for old in old_list:
        ref = old.GetReference()
        lib_id = old.GetFPIDAsString()
        nick, name = lib_id.split(':', 1)
        new = pcbnew.FootprintLoad(lib_dir(nick), name)
        if new is None:
            raise SystemExit('Huella inexistente: %s (%s)' % (lib_id, ref))
        flipped = old.IsFlipped()
        theta = old.GetOrientationDegrees()
        c_old = old.GetPosition()
        auto = modelo_faltante(new, nick, name, pcbnew.F_Fab)       # antes de Add/Flip: coordenadas locales de la huella
        if auto:
            informe_auto.add(lib_id)
        board.Add(new)
        new.SetFPID(pcbnew.LIB_ID(nick, name))     # FootprintLoad devuelve el FPID sin el nombre de libreria
        new.SetReference(ref)
        new.SetValue(old.GetValue())
        new.SetPath(old.GetPath())
        new.SetDNP(old.IsDNP())
        # atributos: los de la huella oficial (smd / through_hole / exclude_from_pos_files) se conservan, pero "excluir de la
        # lista de materiales" debe coincidir con el simbolo (in_bom yes) -> las MountingHole oficiales lo traen activado
        new.SetAttributes(new.GetAttributes() & ~pcbnew.FP_EXCLUDE_FROM_BOM)
        # serigrafia: referencias de agujeros ocultas; en pasivos chicos van a Fab (evita silk sobre pads / sobre el borde)
        if nick == 'MountingHole':
            new.Reference().SetVisible(False)
        if flipped:
            new.Flip(V(0, 0), pcbnew.FLIP_DIRECTION_LEFT_RIGHT)     # queda B.Cu, orientacion 180
            new.SetOrientationDegrees(180.0 + theta)                # rot. del CSV aplicada sobre la pieza ya espejada
            layer = pcbnew.B_CrtYd
        else:
            new.SetOrientationDegrees(theta)
            layer = pcbnew.F_CrtYd
        if nick in ('Resistor_SMD', 'Capacitor_SMD', 'Inductor_SMD') or ref in REF_A_FAB:
            new.Reference().SetLayer(pcbnew.B_Fab if flipped else pcbnew.F_Fab)
        # conservar el CENTRO de la pieza (centro del courtyard) en la posicion del CSV
        if ref in CENTRO_POR_PADS:
            xs = [p.GetPosition().x for p in new.Pads()]
            ys = [p.GetPosition().y for p in new.Pads()]
            cc = V((min(xs) + max(xs)) // 2, (min(ys) + max(ys)) // 2)
        else:
            cc = cy_bbox_center(new, layer)
        new.SetPosition(V(c_old.x - cc.x, c_old.y - cc.y))
        if os.environ.get('EPS_DEBUG') and ref in ('J1', 'PS1', 'J6'):
            p1 = [p for p in new.Pads()][0]
            print('DBG', ref, 'flipped', flipped, 'theta', theta, 'c_old', tomm(c_old.x), tomm(c_old.y), 'cc', tomm(cc.x), tomm(cc.y),
                  'pos', tomm(new.GetPosition().x), tomm(new.GetPosition().y), 'ori', new.GetOrientationDegrees(), 'p1', tomm(p1.GetPosition().x))
        # campos del simbolo
        cd = comps.get(ref)
        if cd is None:
            raise SystemExit('%s no esta en el netlist' % ref)
        new.GetField('Description').SetText(cd['description'])
        for k in ('MPN', 'Fabricante', 'LCSC'):
            f = pcbnew.PCB_FIELD(new, new.GetNextFieldOrdinal(), k)
            f.SetText(cd['fields'].get(k, ''))
            f.SetVisible(False)
            f.SetLayer(pcbnew.B_Fab if flipped else pcbnew.F_Fab)
            new.Add(f)
        # redes
        for p in new.Pads():
            nm = padnet.get((ref, p.GetNumber()))
            if nm:
                ni = board.FindNet(nm)
                if ni is None:
                    ni = pcbnew.NETINFO_ITEM(board, nm)
                    board.Add(ni)
                p.SetNet(ni)
        nuevos.append((ref, new, lib_id))
        informe.setdefault(lib_id, []).append(ref)
    for old in old_list:
        board.Remove(old)
    return dict((r, f) for r, f, _ in nuevos)


def trasladar_todo(board, dx, dy):
    d = V(dx, dy)
    for fp in board.GetFootprints():
        fp.Move(d)
    for t in board.GetTracks():
        t.Move(d)
    for z in board.Zones():
        z.Move(d)
    for g in board.GetDrawings():
        g.Move(d)


def borde(board):
    """(izquierda, arriba) del contorno en nm (minimo de los bounding boxes de Edge.Cuts; incluye el ancho de linea)."""
    sh = [g for g in board.GetDrawings() if g.GetLayer() == pcbnew.Edge_Cuts]
    return min(g.GetBoundingBox().GetLeft() for g in sh), min(g.GetBoundingBox().GetTop() for g in sh)


def procesar(key, informe):
    cfg = BOARDS[key]
    d = os.path.join(KICAD, key)
    pcb = os.path.join(d, cfg['name'] + '.kicad_pcb')
    sch = os.path.join(d, cfg['name'] + '.kicad_sch')
    comps, padnet, nets = exportar_netlist(sch)
    board = pcbnew.LoadBoard(pcb)
    if board.GetTitleBlock().GetComment(8) == MARCA:
        raise SystemExit('%s ya fue procesada por completar_kicad.py (no es idempotente: las huellas oficiales tienen el origen\n'
                         'fuera del centro). Regenere primero con:  python -I generar_kicad.py  y vuelva a correr este script.' % pcb)
    board.GetTitleBlock().SetComment(8, MARCA)
    fps = reemplazar_huellas(board, comps, padnet, informe)
    # Zonas: asignar red por nombre
    for z in board.Zones():
        nm = z.GetNetname()
        if nm:
            ni = board.FindNet(nm)
            if ni is not None:
                z.SetNet(ni)
    # contorno -> origen de placa (esquina sup. izq. del contorno, descontando el ancho de linea 0,1)
    bl, bt = borde(board)
    x0 = bl + mm(0.05)
    y0 = bt + mm(0.05)
    # reubicaciones
    for ref, (cx, cy) in POS_OVERRIDE[key].items():
        fp = fps[ref]
        c = cy_bbox_center(fp, pcbnew.B_CrtYd if fp.IsFlipped() else pcbnew.F_CrtYd)
        fp.Move(V(x0 + mm(cx) - c.x, y0 + mm(cy) - c.y))
    # centrar en la hoja A4 vertical
    tx = mm(SHEET[0] / 2.0 - cfg['W'] / 2.0) - x0
    ty = mm(SHEET[1] / 2.0 - cfg['H'] / 2.0) - y0
    trasladar_todo(board, tx, ty)
    board.BuildConnectivity()
    pcbnew.SaveBoard(pcb, board)
    # hoja vertical (la API de PAGE_INFO no esta expuesta en python): editar el texto
    with open(pcb, encoding='utf-8') as f:
        t = f.read()
    if '(paper "A4" portrait)' not in t:
        t = t.replace('(paper "A4")', '(paper "A4" portrait)', 1)
    with open(pcb, 'w', encoding='utf-8', newline='\n') as f:
        f.write(t)
    # rellenar zonas con el motor real de reglas (incluye el .kicad_dru: 2 mm de los contactos del rele, etc.)
    r = subprocess.run([KCLI, 'pcb', 'drc', '--refill-zones', '--save-board', '--format', 'json', '-o',
                        os.path.join(tempfile.gettempdir(), 'drc_refill_%s.json' % key), pcb],
                       capture_output=True, text=True)
    if r.returncode != 0:
        print('AVISO: no se pudieron rellenar las zonas con kicad-cli: %s %s' % (r.stdout, r.stderr))
    print('%s: %d huellas reemplazadas, %d redes, trasladado (%.2f, %.2f) mm' % (
        key, len(fps), len(nets), tomm(tx), tomm(ty)))


def escribir_informe(informe):
    os.makedirs(os.path.join(KICAD, 'informes'), exist_ok=True)
    L = ['# Mapeo de huellas (generado por completar_kicad.py)', '',
         '| lib_id | origen | piezas (ambas placas) |', '|---|---|---|']
    for lid in sorted(informe):
        nick = lid.split(':')[0]
        origen = FUENTE.get(nick, 'oficial KiCad 10 (%s.pretty)' % nick)
        if lid in informe_auto:
            origen += '; modelo 3D oficial AUSENTE en esta instalacion -> caja simple `auto_*.step`'
        L.append('| `%s` | %s | %s |' % (lid, origen, ', '.join(informe[lid])))
    with open(os.path.join(KICAD, 'informes', 'mapeo_huellas.md'), 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(L) + '\n')


def main():
    keys = sys.argv[1:] or list(BOARDS)
    # (re)crear la libreria propia en un proceso aparte: pcbnew.FootprintLoad deja de funcionar si en el mismo proceso se usa PCB_IO
    r = subprocess.run([sys.executable, os.path.join(HERE, 'crear_huellas_propias.py')], capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit('crear_huellas_propias.py fallo: %s' % r.stderr[-800:])
    informe = OrderedDict()
    for k in keys:
        procesar(k, informe)
    escribir_informe(informe)


if __name__ == '__main__':
    sys.path.insert(0, HERE)
    main()
