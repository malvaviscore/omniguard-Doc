# -*- coding: utf-8 -*-
"""Geometria aproximada de huellas (courtyard + fab + pads cuando son estandar).

La geometria oficial se obtiene con "Herramientas -> Actualizar huellas desde la biblioteca".
Todas las dimensiones estan en mm, marco local de la huella (sin rotar).
"""
from kc_simbolos import n, q, uid


def chip(body, padx, pw, ph, crt):
    return dict(body=body, crt=crt, attr='smd',
                pads=[('1', 'roundrect', -padx, 0, pw, ph), ('2', 'roundrect', padx, 0, pw, ph)])


def sot23():
    return dict(body=(1.3, 2.9), crt=(3.85, 3.4), attr='smd',
                pads=[('1', 'roundrect', -0.9375, -0.95, 1.475, 0.6), ('2', 'roundrect', -0.9375, 0.95, 1.475, 0.6),
                      ('3', 'roundrect', 0.9375, 0, 1.475, 0.6)])


def sot23_5():
    return dict(body=(1.6, 2.9), crt=(4.1, 3.6), attr='smd',
                pads=[('1', 'roundrect', -1.1375, -0.95, 1.325, 0.6), ('2', 'roundrect', -1.1375, 0, 1.325, 0.6),
                      ('3', 'roundrect', -1.1375, 0.95, 1.325, 0.6), ('4', 'roundrect', 1.1375, 0.95, 1.325, 0.6),
                      ('5', 'roundrect', 1.1375, -0.95, 1.325, 0.6)])


def sot583_8():
    ys = [-0.75, -0.25, 0.25, 0.75]
    pads = [(str(i + 1), 'roundrect', -1.0, ys[i], 0.6, 0.3) for i in range(4)]
    pads += [(str(8 - i), 'roundrect', 1.0, ys[i], 0.6, 0.3) for i in range(4)]
    return dict(body=(1.6, 2.1), crt=(3.3, 2.6), attr='smd', pads=pads)


def so4():
    return dict(body=(4.4, 3.6), crt=(8.89, 4.19), attr='smd',
                pads=[('1', 'roundrect', -2.9, -1.27, 1.6, 1.4), ('2', 'roundrect', -2.9, 1.27, 1.6, 1.4),
                      ('3', 'roundrect', 2.9, 1.27, 1.6, 1.4), ('4', 'roundrect', 2.9, -1.27, 1.6, 1.4)])


def quad(npin_side, pitch, center, plen, pw, body, crt, ep=None):
    """Pads de un QFN/LQFP cuadrado: pin 1 arriba-izquierda, sentido antihorario."""
    pads = []
    span = (npin_side - 1) * pitch
    for i in range(npin_side):           # izquierda, arriba->abajo
        pads.append((str(i + 1), 'roundrect', -center, -span / 2 + i * pitch, plen, pw))
    for i in range(npin_side):           # abajo, izquierda->derecha
        pads.append((str(npin_side + i + 1), 'roundrect', -span / 2 + i * pitch, center, pw, plen))
    for i in range(npin_side):           # derecha, abajo->arriba
        pads.append((str(2 * npin_side + i + 1), 'roundrect', center, span / 2 - i * pitch, plen, pw))
    for i in range(npin_side):           # arriba, derecha->izquierda
        pads.append((str(3 * npin_side + i + 1), 'roundrect', span / 2 - i * pitch, -center, pw, plen))
    if ep:
        pads.append((str(4 * npin_side + 1), 'rect', 0, 0, ep, ep))
    return dict(body=body, crt=crt, attr='smd', pads=pads)


def cx(body, crt, attr='smd'):
    """Huella compleja: solo courtyard + fab (el usuario la reemplaza con la oficial)."""
    return dict(body=body, crt=crt, attr=attr, pads=[])


C0402 = chip((1.0, 0.5), 0.48, 0.56, 0.62, (1.86, 0.94))
C0603 = chip((1.6, 0.8), 0.775, 0.75, 0.9, (2.96, 1.46))

GEOM = {
    'Resistor_SMD:R_0402_1005Metric': C0402,
    'Capacitor_SMD:C_0402_1005Metric': C0402,
    'Resistor_SMD:R_0603_1608Metric': C0603,
    'Capacitor_SMD:C_0603_1608Metric': C0603,
    'Inductor_SMD:L_0603_1608Metric': C0603,
    'Capacitor_SMD:C_0805_2012Metric': chip((2.0, 1.25), 0.95, 1.0, 1.45, (3.36, 1.96)),
    'Capacitor_SMD:C_1206_3216Metric': chip((3.2, 1.6), 1.475, 1.125, 1.75, (4.6, 2.3)),
    'Fuse:Fuse_1812_4532Metric': chip((4.5, 3.2), 2.0, 1.8, 3.4, (6.3, 3.9)),
    'Inductor_SMD:L_1008_2520Metric': chip((2.5, 2.0), 1.1, 1.0, 1.9, (3.8, 2.5)),
    'Inductor_SMD:L_Sunlord_SWPA4030S': cx((4.0, 4.0), (4.69, 4.59)),
    'Diode_SMD:D_SOD-123': chip((2.7, 1.6), 1.65, 0.9, 1.2, (5.0, 2.2)),
    'Diode_SMD:D_SMA': chip((4.3, 2.6), 2.0, 2.5, 1.8, (7.0, 3.8)),
    'Diode_SMD:D_SMB': chip((4.6, 3.6), 2.15, 2.5, 2.3, (7.3, 4.9)),
    'Package_TO_SOT_SMD:SOT-23': sot23(),
    'Package_TO_SOT_SMD:SOT-23-5': sot23_5(),
    'Package_TO_SOT_SMD:SOT-583-8': sot583_8(),
    'Package_SO:SO-4_4.4x3.6mm_P2.54mm': so4(),
    'Package_QFP:LQFP-48_7x7mm_P0.5mm': quad(12, 0.5, 4.175, 1.5, 0.3, (7.0, 7.0), (10.4, 10.4)),
    'Package_DFN_QFN:HVQFN-32-1EP_5x5mm_P0.5mm_EP3.1x3.1mm': quad(8, 0.5, 2.45, 0.8, 0.3, (5.0, 5.0), (6.2, 6.2), 3.1),
    'Package_DFN_QFN:TQFN-16-1EP_3x3mm_P0.5mm_EP1.23x1.23mm': quad(4, 0.5, 1.4625, 0.875, 0.25, (3.0, 3.0), (4.0, 4.0), 1.23),
    'Crystal:Crystal_SMD_3225-4Pin_3.2x2.5mm': dict(
        body=(3.2, 2.5), crt=(4.1, 3.3), attr='smd',
        pads=[('1', 'roundrect', -1.1, 0.8, 1.4, 1.15), ('2', 'roundrect', 1.1, 0.8, 1.4, 1.15),
              ('3', 'roundrect', 1.1, -0.8, 1.4, 1.15), ('4', 'roundrect', -1.1, -0.8, 1.4, 1.15)]),
    # --- complejas: courtyard + fab
    # Los lib_id son los DEFINITIVOS (huellas oficiales de KiCad 10 o epsilon1.pretty). La geometria de abajo es solo un
    # sustituto (courtyard/fab del tamano de la huella oficial) para colocar; completar_kicad.py la reemplaza.
    'epsilon1:ESP32-WROVER-E': cx((18.0, 31.4), (19.0, 32.35)),
    'Connector_RJ:RJ45_Hanrun_HR911105A_Horizontal': cx((15.9, 21.3), (19.09, 22.39), 'through_hole'),
    'epsilon1:Silvertel_Ag9905MT_THT': cx((14.0, 21.19), (14.5, 21.69), 'through_hole'),
    'Relay_SMD:Relay_DPDT_Omron_G6K-2F-Y': cx((6.5, 10.0), (9.39, 10.59)),
    'Connector_Phoenix_MC:PhoenixContact_MCV_1,5_6-G-3.5_1x06_P3.50mm_Vertical': cx((21.0, 7.0), (23.49, 8.34), 'through_hole'),
    'Connector_Phoenix_MC:PhoenixContact_MCV_1,5_3-G-3.5_1x03_P3.50mm_Vertical': cx((10.5, 7.0), (12.99, 8.34), 'through_hole'),
    'Button_Switch_THT:SW_PUSH_6mm_H13mm': cx((6.0, 6.0), (9.59, 7.59), 'through_hole'),
    'Connector_PinSocket_1.27mm:PinSocket_2x10_P1.27mm_Vertical_SMD': cx((5.6, 14.0), (6.79, 13.79)),
    'Connector_PinHeader_1.27mm:PinHeader_2x10_P1.27mm_Vertical_SMD': cx((5.6, 14.0), (8.67, 13.79)),
    'Connector_JST:JST_SH_SM02B-SRSS-TB_1x02-1MP_P1.00mm_Horizontal': cx((5.0, 3.8), (5.89, 6.65)),
    'Connector_PinHeader_1.27mm:PinHeader_1x06_P1.27mm_Vertical': cx((2.5, 8.0), (3.19, 8.72), 'through_hole'),
    'Connector_FFC-FPC:Hirose_FH12-30S-0.5SH_1x30-1MP_P0.50mm_Horizontal': cx((18.0, 4.0), (21.19, 7.99)),
    'Sensor_Audio:InvenSense_ICS-43434-6_3.5x2.65mm': cx((3.5, 2.65), (3.25, 4.09)),
    'LED_SMD:LED_WS2812B-2020_PLCC4_2.0x2.0mm': cx((2.0, 2.0), (3.13, 2.59)),
    'Button_Switch_SMD:SW_SPST_TL3342': cx((5.1, 5.1), (8.59, 6.09)),
    'epsilon1:OLED_096_Panel': cx((26.7, 19.26), (27.2, 19.76)),
    'MountingHole:MountingHole_2.7mm_M2.5': dict(body=(2.7, 2.7), crt=(5.0, 5.0), attr='through_hole', pads=[], hole=2.7),
}

MIRROR_LAYER = {'F.Cu': 'B.Cu', 'F.Paste': 'B.Paste', 'F.Mask': 'B.Mask', 'F.SilkS': 'B.SilkS', 'F.Fab': 'B.Fab',
                'F.CrtYd': 'B.CrtYd'}


def footprint(ref, value, lib_id, side, x, y, rot, sch_uuid, key, dnp=False, extra_pads=None, descr=''):
    """Devuelve el s-expression de un footprint KiCad 8. side: 'top' | 'bottom'."""
    g = GEOM[lib_id]
    bot = (side == 'bottom')

    def L(layer):
        return MIRROR_LAYER[layer] if bot else layer

    mir = ' (justify mirror)' if bot else ''
    cw, ch = g['crt']
    bw, bh = g['body']
    out = []
    out.append('\t(footprint %s' % q(lib_id))
    out.append('\t\t(layer %s)' % q(L('F.Cu')))
    out.append('\t\t(uuid %s)' % q(uid('pcb', key, ref)))
    out.append('\t\t(at %s %s %s)' % (n(x), n(y), n(rot)) if rot else '\t\t(at %s %s)' % (n(x), n(y)))
    if descr:
        out.append('\t\t(descr %s)' % q(descr))
    ty = ch / 2 + 0.7
    out.append('\t\t(property "Reference" %s (at 0 %s %s) (layer %s) (uuid %s) (effects (font (size 0.8 0.8) (thickness 0.12))%s))'
               % (q(ref), n(-ty), n(-rot % 360 if rot else 0), q(L('F.SilkS')), q(uid('pcbp', key, ref, 'r')), mir))
    out.append('\t\t(property "Value" %s (at 0 %s %s) (layer %s) (uuid %s) (effects (font (size 0.7 0.7) (thickness 0.1))%s))'
               % (q(value), n(ty), n(-rot % 360 if rot else 0), q(L('F.Fab')), q(uid('pcbp', key, ref, 'v')), mir))
    out.append('\t\t(property "Footprint" %s (at 0 0 0) (layer %s) hide (uuid %s) (effects (font (size 1.27 1.27))))'
               % (q(lib_id), q(L('F.Fab')), q(uid('pcbp', key, ref, 'f'))))
    out.append('\t\t(property "Datasheet" "" (at 0 0 0) (layer %s) hide (uuid %s) (effects (font (size 1.27 1.27))))'
               % (q(L('F.Fab')), q(uid('pcbp', key, ref, 'd'))))
    out.append('\t\t(property "Description" "" (at 0 0 0) (layer %s) hide (uuid %s) (effects (font (size 1.27 1.27))))'
               % (q(L('F.Fab')), q(uid('pcbp', key, ref, 'e'))))
    out.append('\t\t(path %s)' % q('/' + sch_uuid))
    attr = g['attr']
    if dnp:
        attr += ' dnp'
    if lib_id.startswith('MountingHole'):
        attr = 'exclude_from_pos_files exclude_from_bom'
    out.append('\t\t(attr %s)' % attr)
    # fab
    out.append('\t\t(fp_rect (start %s %s) (end %s %s) (stroke (width 0.1) (type default)) (fill none) (layer %s) (uuid %s))'
               % (n(-bw / 2), n(-bh / 2), n(bw / 2), n(bh / 2), q(L('F.Fab')), q(uid('pcbg', key, ref, 'fab'))))
    # courtyard
    out.append('\t\t(fp_rect (start %s %s) (end %s %s) (stroke (width 0.05) (type default)) (fill none) (layer %s) (uuid %s))'
               % (n(-cw / 2), n(-ch / 2), n(cw / 2), n(ch / 2), q(L('F.CrtYd')), q(uid('pcbg', key, ref, 'crt'))))
    # marca de pin 1 (fab)
    out.append('\t\t(fp_line (start %s %s) (end %s %s) (stroke (width 0.1) (type default)) (layer %s) (uuid %s))'
               % (n(-bw / 2), n(-bh / 2), n(-bw / 2 + min(bw, bh) / 4), n(-bh / 2), q(L('F.Fab')), q(uid('pcbg', key, ref, 'p1'))))
    for (num, shape, px, py, pw, ph) in g['pads']:
        pxx = -px if bot else px
        lay = ('"B.Cu" "B.Paste" "B.Mask"' if bot else '"F.Cu" "F.Paste" "F.Mask"')
        extra = ' (roundrect_rratio 0.25)' if shape == 'roundrect' else ''
        out.append('\t\t(pad %s smd %s (at %s %s) (size %s %s) (layers %s)%s (uuid %s))'
                   % (q(num), shape, n(pxx), n(py), n(pw), n(ph), lay, extra, q(uid('pcbpad', key, ref, num))))
    if 'hole' in g:
        d = g['hole']
        out.append('\t\t(pad "" np_thru_hole circle (at 0 0) (size %s %s) (drill %s) (layers "*.Cu" "*.Mask") (uuid %s))'
                   % (n(d), n(d), n(d), q(uid('pcbpad', key, ref, 'np'))))
    for (dia, px, py, tag) in (extra_pads or []):
        out.append('\t\t(pad "" np_thru_hole circle (at %s %s) (size %s %s) (drill %s) (layers "*.Cu" "*.Mask") (uuid %s))'
                   % (n(-px if bot else px), n(py), n(dia), n(dia), n(dia), q(uid('pcbpad', key, ref, tag))))
    out.append('\t)')
    return '\n'.join(out)
