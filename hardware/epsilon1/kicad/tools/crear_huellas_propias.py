# -*- coding: utf-8 -*-
"""Crea la libreria de huellas propia kicad/lib/epsilon1.pretty y sus modelos 3D (STEP).

Ejecutar con el python de KiCad 10 (modulo pcbnew):
    "C:\\Program Files\\KiCad\\10.0\\bin\\python.exe" crear_huellas_propias.py

Huellas propias (lo que NO existe en las librerias estandar de KiCad 10):
  - ESP32-WROVER-E   derivada de RF_Module:ESP32-WROOM-32E (mismos pads, cuerpo 18,0 x 31,4). A VERIFICAR contra el plano de Espressif.
  - Silvertel_Ag9905MT_THT   pads/pines de la hoja de datos Ag9900M/MT (Silvertel V2.4, abril 2020), cuerpo 14,00 x 21,19 x 13,35. A VERIFICAR.
  - OLED_096_Panel   solo mecanica (panel 26,70 x 19,26 x 1,45 con area activa 21,74 x 10,86), sin pads.
Modelos 3D simples (cajas) en kicad/lib/epsilon1.3dshapes/*.step, generados con kc_step.py.
"""
import os
import sys

import pcbnew

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from kc_step import box, write_step  # noqa: E402

KICAD = os.path.abspath(os.path.join(HERE, '..'))
PRETTY = os.path.join(KICAD, 'lib', 'epsilon1.pretty')
SHAPES = os.path.join(KICAD, 'lib', 'epsilon1.3dshapes')
STD_FP = os.path.join(os.environ.get('KICAD10_FOOTPRINT_DIR', r'C:\Program Files\KiCad\10.0\share\kicad\footprints'))
MODEL_VAR = '${KIPRJMOD}/../lib/epsilon1.3dshapes/'

mm = pcbnew.FromMM
V = pcbnew.VECTOR2I
IO = pcbnew.PCB_IO_KICAD_SEXPR()


def _trasladar_y_limpiar(fp, capas_borrar, dx, dy):
    """Traslada pads y graficos (dx,dy en mm) y borra los graficos de las capas dadas.
    (Se recolectan las listas antes de borrar: despues de Remove() el wrapper SWIG de Pads() deja de iterar.)"""
    pads = list(fp.Pads())
    gfx = list(fp.GraphicalItems())
    borrar = []
    for p in pads:
        p.Move(V(mm(dx), mm(dy)))
    for g in gfx:
        if g.GetClass() != 'PCB_SHAPE':
            continue
        if g.GetLayer() in capas_borrar:
            borrar.append(g)
        else:
            g.Move(V(mm(dx), mm(dy)))
    return borrar


def _rect(fp, x0, y0, x1, y1, layer, w=0.1):
    s = pcbnew.PCB_SHAPE(fp)
    s.SetShape(pcbnew.SHAPE_T_RECT)
    s.SetStart(V(mm(x0), mm(y0)))
    s.SetEnd(V(mm(x1), mm(y1)))
    s.SetLayer(layer)
    s.SetWidth(mm(w))
    s.SetFilled(False)
    fp.Add(s)
    return s


def _linea(fp, x0, y0, x1, y1, layer, w=0.1):
    s = pcbnew.PCB_SHAPE(fp)
    s.SetShape(pcbnew.SHAPE_T_SEGMENT)
    s.SetStart(V(mm(x0), mm(y0)))
    s.SetEnd(V(mm(x1), mm(y1)))
    s.SetLayer(layer)
    s.SetWidth(mm(w))
    fp.Add(s)


def _modelo(fp, nombre):
    fp.Models().clear()
    m = pcbnew.FP_3DMODEL()
    m.m_Filename = MODEL_VAR + nombre + '.step'
    m.m_Scale = pcbnew.VECTOR3D(1, 1, 1)
    m.m_Rotation = pcbnew.VECTOR3D(0, 0, 0)
    m.m_Offset = pcbnew.VECTOR3D(0, 0, 0)
    fp.Add3DModel(m)


def _cargar(lib, nombre):
    fp = IO.FootprintLoad(os.path.join(STD_FP, lib + '.pretty'), nombre)
    if fp is not None and not hasattr(fp, 'Pads'):
        fp = pcbnew.Cast_to_FOOTPRINT(fp)
    if fp is None:
        raise SystemExit('No existe %s:%s' % (lib, nombre))
    return fp


def _guardar(fp, nombre, descr, tags, borrar=()):
    # Remove() va al final: despues de borrar, el wrapper SWIG del footprint pierde Pads()/Models()
    for g in borrar:
        fp.Remove(g)
    fp.SetFPID(pcbnew.LIB_ID('', nombre))
    fp.SetLibDescription(descr)
    fp.SetKeywords(tags)
    fp.SetPosition(V(0, 0))
    fp.SetOrientationDegrees(0)
    IO.FootprintSave(PRETTY, fp)


def esp32_wrover_e():
    dy = 2.9   # WROVER-E es 5,9 mm mas largo que WROOM-32E; pads identicos respecto del borde inferior
    fp = _cargar('RF_Module', 'ESP32-WROOM-32E')
    borrar = _trasladar_y_limpiar(fp, [pcbnew.F_Fab, pcbnew.F_CrtYd], 0, dy)
    # cuerpo 18,0 x 31,4 centrado en el origen (borde inferior en y=+15,7)
    _rect(fp, -9.0, -15.7, 9.0, 15.7, pcbnew.F_Fab, 0.1)
    # courtyard: cuerpo + pads (que sobresalen 0,45 abajo) + 0,25
    _rect(fp, -9.5, -15.95, 9.5, 16.4, pcbnew.F_CrtYd, 0.05)
    # zona de antena (solo documental, Dwgs.User)
    _rect(fp, -9.0, -15.7, 9.0, -15.7 + 6.8, pcbnew.Dwgs_User, 0.1)
    _modelo(fp, 'ESP32-WROVER-E')
    fp.SetValue('ESP32-WROVER-E')
    fp.Reference().Move(V(0, mm(dy)))
    fp.Value().Move(V(0, mm(dy)))
    _guardar(fp, 'ESP32-WROVER-E',
             'Espressif ESP32-WROVER-E 18.0 x 31.4 mm (derivada de ESP32-WROOM-32E; pads iguales respecto del borde inferior; A VERIFICAR contra el plano Espressif)',
             'ESP32 WROVER-E module', borrar)


def ag9905mt():
    """Escrita como texto (.kicad_mod). Pads segun la hoja de datos Ag9900M/MT (misma geometria de pines que
    la huella oficial Converter_DCDC_Silvertel_Ag99xxLP_THT, pero con cuerpo de 13,35 mm de alto)."""
    cx, cy = 5.69, 9.335   # centro del cuerpo respecto del pin 1
    pads = [('1', 0.0, 0.0), ('2', 0.0, 2.54), ('3', 0.0, 16.13), ('4', 0.0, 18.67),
            ('5', 11.38, 18.67), ('6', 11.38, 16.13), ('7', 11.38, 2.54), ('8', 11.38, 0.0)]
    L = ['(footprint "Silvertel_Ag9905MT_THT"', '\t(version 20240108)', '\t(generator "epsilon1_tools")',
         '\t(generator_version "8.0")', '\t(layer "F.Cu")',
         '\t(descr "Silvertel Ag9905MT (familia Ag9900M/MT, hoja de datos V2.4): 8 pines, paso 2,54, columnas a 11,38 mm, '
         '13,57 mm entre grupos; cuerpo 14,00 x 21,19 x 13,35 mm. Origen en el centro del cuerpo. A VERIFICAR con el plano del fabricante.")',
         '\t(tags "DCDC PoE 802.3af Silvertel Ag9905MT")',
         '\t(property "Reference" "REF**" (at 0 -12.3 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))',
         '\t(property "Value" "Silvertel_Ag9905MT_THT" (at 0 12.3 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))',
         '\t(attr through_hole)']
    for (layer, w, x0, y0, x1, y1) in [('F.Fab', 0.1, -7.0, -10.595, 7.0, 10.595), ('F.SilkS', 0.12, -7.2, -10.795, 7.2, 10.795),
                                        ('F.CrtYd', 0.05, -7.25, -10.845, 7.25, 10.845)]:
        L.append('\t(fp_rect (start %s %s) (end %s %s) (stroke (width %s) (type default)) (fill none) (layer "%s"))'
                 % (x0, y0, x1, y1, w, layer))
    L.append('\t(fp_line (start -7.2 -10.795) (end -5.2 -10.795) (stroke (width 0.25) (type default)) (layer "F.SilkS"))')
    for (num, px, py) in pads:
        shape = 'roundrect' if num == '1' else 'circle'
        extra = ' (roundrect_rratio 0.25)' if num == '1' else ''
        L.append('\t(pad "%s" thru_hole %s (at %s %s) (size 2 2) (drill 1.12) (layers "*.Cu" "*.Mask")%s)'
                 % (num, shape, round(px - cx, 3), round(py - cy, 3), extra))
    L.append('\t(model "%sSilvertel_Ag9905MT.step" (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0)))' % MODEL_VAR)
    L.append(')')
    with open(os.path.join(PRETTY, 'Silvertel_Ag9905MT_THT.kicad_mod'), 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(L) + '\n')


def oled_096_panel():
    """Solo mecanica (sin pads). Texto .kicad_mod."""
    L = ['(footprint "OLED_096_Panel"', '\t(version 20240108)', '\t(generator "epsilon1_tools")',
         '\t(generator_version "8.0")', '\t(layer "F.Cu")',
         '\t(descr "Panel OLED 0.96in 128x64 SSD1306 (solo mecanico, sin pads): vidrio 26.70 x 19.26 x 1.45, '
         'area activa 21.74 x 10.86 centrada; el FPC sale por el borde +Y de la hoja")',
         '\t(tags "OLED 0.96 panel mecanico")',
         '\t(property "Reference" "DS**" (at 0 -11.2 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))',
         '\t(property "Value" "OLED_096_Panel" (at 0 11.2 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))',
         '\t(attr smd exclude_from_pos_files)']
    for (layer, w, x0, y0, x1, y1) in [('F.Fab', 0.1, -13.35, -9.63, 13.35, 9.63), ('F.Fab', 0.1, -10.87, -5.43, 10.87, 5.43),
                                        ('F.SilkS', 0.12, -13.5, -9.78, 13.5, 9.78), ('F.CrtYd', 0.05, -13.6, -9.88, 13.6, 9.88)]:
        L.append('\t(fp_rect (start %s %s) (end %s %s) (stroke (width %s) (type default)) (fill none) (layer "%s"))'
                 % (x0, y0, x1, y1, w, layer))
    L.append('\t(model "%sOLED_096_Panel.step" (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0)))' % MODEL_VAR)
    L.append(')')
    with open(os.path.join(PRETTY, 'OLED_096_Panel.kicad_mod'), 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(L) + '\n')


# ---------------------------------------------------------------- modelos 3D (STEP)
def modelos():
    os.makedirs(SHAPES, exist_ok=True)
    # Marco del modelo: X derecha, Y arriba (= -y de la hoja), Z arriba desde la placa.
    pcb = (0.10, 0.25, 0.12)
    shield = (0.78, 0.78, 0.80)
    # ESP32-WROVER-E: PCB del modulo 0,8 mm + blindaje 2,5 mm (total 3,3). Antena arriba en hoja (= +Y modelo).
    write_step(os.path.join(SHAPES, 'ESP32-WROVER-E.step'), 'ESP32-WROVER-E', [
        box(-9.0, -15.7, 0.0, 9.0, 15.7, 0.8, pcb),
        box(-8.5, -15.7, 0.8, 8.5, 8.9, 3.3, shield),
    ])
    # Ag9905MT: cuerpo 14,00 x 21,19 x 13,35 (encapsulado plastico negro) con base elevada 0,5
    write_step(os.path.join(SHAPES, 'Silvertel_Ag9905MT.step'), 'Silvertel_Ag9905MT', [
        box(-7.0, -10.595, 0.5, 7.0, 10.595, 13.85, (0.10, 0.10, 0.12)),
        box(-6.0, -9.0, 13.85, 6.0, 9.0, 13.9, (0.85, 0.85, 0.85)),   # etiqueta
    ])
    # OLED 0,96": vidrio 26,70 x 19,26 x 1,2 y polarizador/area activa; hoja Y abajo -> modelo Y arriba (FPC sale por -Y modelo)
    write_step(os.path.join(SHAPES, 'OLED_096_Panel.step'), 'OLED_096_Panel', [
        box(-13.35, -9.63, 0.0, 13.35, 9.63, 1.2, (0.05, 0.05, 0.08)),
        box(-10.87, -5.43, 1.2, 10.87, 5.43, 1.45, (0.0, 0.0, 0.0)),
    ])


def main():
    os.makedirs(PRETTY, exist_ok=True)
    esp32_wrover_e()
    ag9905mt()
    oled_096_panel()
    modelos()
    print('Huellas en', PRETTY)
    print('Modelos en', SHAPES)


if __name__ == '__main__':
    main()
