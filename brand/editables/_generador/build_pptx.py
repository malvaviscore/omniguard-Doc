# -*- coding: utf-8 -*-
"""Genera OmniGuard-Plantilla.potx y OmniGuard-Manual-de-Marca.pptx."""
import os, re, zipfile, shutil, copy
from lxml import etree
from pptx.util import Emu, Pt, Inches
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.oxml.ns import qn
from common import *
import pptx_template as T

OUT = os.path.join(OUT_EDIT, 'powerpoint')
IN = 914400
crop = lambda n: os.path.join(CROPS, n + '.png')
lg = lambda n: os.path.join(LOGOS, n + '.png')
PL = lambda n: os.path.join(OUTROOT, 'plantillas', n)
RED, RED2, BLK, GR, TXT = 'FF1F3D', 'B3001B', '050505', 'A89A9C', 'F2EDED'

def rgb(h): return RGBColor.from_string(h)

def style_run(r, size=None, bold=None, color=None, font=None, caps=None, spc=None, italic=None):
    f = r.font
    if size: f.size = Pt(size)
    if bold is not None: f.bold = bold
    if italic is not None: f.italic = italic
    if color: f.color.rgb = rgb(color)
    rPr = r._r.get_or_add_rPr()
    if caps: rPr.set('cap', 'all')
    if spc is not None: rPr.set('spc', str(spc))
    if font:
        for t in rPr.findall(qn('a:latin')): rPr.remove(t)
        lat = etree.SubElement(rPr, qn('a:latin')); lat.set('typeface', font)

def add_runs(par, text, **kw):
    """Marcado: {{texto}} = acento rojo; **texto** = negrita."""
    for tok in re.split(r'(\{\{.+?\}\}|\*\*.+?\*\*)', text):
        if not tok: continue
        r = par.add_run()
        k = dict(kw)
        if tok.startswith('{{'): tok = tok[2:-2]; k['color'] = RED
        elif tok.startswith('**'): tok = tok[2:-2]; k['bold'] = True
        r.text = tok
        style_run(r, **k)

def textbox(slide, x, y, w, h, paras, size=16, color=TXT, font=None, bold=None, anchor='t', align=None, caps=None, spc=None, space_after=6, line=None, bullets=False):
    tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame; tf.word_wrap = True
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    tf.vertical_anchor = {'t': MSO_ANCHOR.TOP, 'm': MSO_ANCHOR.MIDDLE, 'b': MSO_ANCHOR.BOTTOM}[anchor]
    if isinstance(paras, str): paras = [paras]
    for i, t in enumerate(paras):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        if align: p.alignment = align
        p.space_after = Pt(space_after)
        if line: p.line_spacing = line
        if bullets:
            pPr = p._p.get_or_add_pPr(); pPr.set('marL', '285750'); pPr.set('indent', '-285750')
            bc = etree.SubElement(pPr, qn('a:buClr')); sc = etree.SubElement(bc, qn('a:srgbClr')); sc.set('val', RED)
            bf = etree.SubElement(pPr, qn('a:buFont')); bf.set('typeface', 'Segoe UI')
            bu = etree.SubElement(pPr, qn('a:buChar')); bu.set('char', '▪')
        add_runs(p, t, size=size, color=color, font=font, bold=bold, caps=caps, spc=spc)
    return tb

def rect(slide, x, y, w, h, fill, line=None, name=None, round_=False):
    from pptx.enum.shapes import MSO_SHAPE
    s = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE if round_ else MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
    if round_: s.adjustments[0] = 0.04
    if fill: s.fill.solid(); s.fill.fore_color.rgb = rgb(fill)
    else: s.fill.background()
    if line: s.line.color.rgb = rgb(line); s.line.width = Pt(0.75)
    else: s.line.fill.background()
    s.shadow.inherit = False
    if name: s.name = name
    return s

def picture(slide, path, x, y, w=None, h=None, name=None, descr=None):
    p = slide.shapes.add_picture(path, Inches(x), Inches(y), Inches(w) if w else None, Inches(h) if h else None)
    if name: p.name = name
    p._element.nvPicPr.cNvPr.set('descr', descr or name or os.path.basename(path))
    return p

def set_title(slide, text):
    t = slide.shapes.title
    tf = t.text_frame; p = tf.paragraphs[0]
    for tok in re.split(r'(\{\{.+?\}\})', text):
        if not tok: continue
        r = p.add_run()
        if tok.startswith('{{'): r.text = tok[2:-2]; r.font.color.rgb = rgb(RED)
        else: r.text = tok

def fill_ph(slide, idx, text):
    for s in slide.placeholders:
        if s.placeholder_format.idx == idx:
            tf = s.text_frame; p = tf.paragraphs[0]
            add_runs(p, text)
            return s

def add_sldnum(slide):
    lay = slide.slide_layout
    for s in lay.placeholders:
        if s.placeholder_format.type is not None and 'SLIDE_NUMBER' in str(s.placeholder_format.type):
            slide.shapes._spTree.append(copy.deepcopy(s._element))
            return

def cell_border(cell, color='3A2A2D', w=6350):
    tcPr = cell._tc.get_or_add_tcPr()
    for tag in ('a:lnL', 'a:lnR', 'a:lnT', 'a:lnB'):
        for e in tcPr.findall(qn(tag)): tcPr.remove(e)
    for tag in ('a:lnL', 'a:lnR', 'a:lnT', 'a:lnB'):
        ln = etree.SubElement(tcPr, qn(tag)); ln.set('w', str(w if tag in ('a:lnB', 'a:lnT') else 0))
        if tag in ('a:lnB', 'a:lnT'):
            sf = etree.SubElement(ln, qn('a:solidFill')); c = etree.SubElement(sf, qn('a:srgbClr')); c.set('val', color)
        else:
            etree.SubElement(ln, qn('a:noFill'))
    # los bordes deben ir antes del relleno
    fills = [e for e in tcPr if e.tag in (qn('a:solidFill'), qn('a:noFill'))]
    for f in fills:
        tcPr.remove(f); tcPr.append(f)

def table(slide, x, y, widths, rows, size=12, row_h=0.4, header=True, swatch_cols=(), name='Tabla', head_h=None):
    """rows: listas de str o ('#HEX',) para celdas de muestra de color."""
    n, m = len(rows), len(widths)
    gs = slide.shapes.add_table(n, m, Inches(x), Inches(y), Inches(sum(widths)), Inches(row_h * n))
    gs.name = name
    tbl = gs.table
    tblPr = tbl._tbl.tblPr
    for a in ('firstRow', 'bandRow'): tblPr.attrib.pop(a, None)
    sid = tblPr.find(qn('a:tableStyleId'))
    if sid is not None: tblPr.remove(sid)
    for j, w in enumerate(widths): tbl.columns[j].width = Inches(w)
    for i, r in enumerate(rows):
        tbl.rows[i].height = Inches(head_h if (i == 0 and header and head_h) else row_h)
        for j, v in enumerate(r):
            c = tbl.cell(i, j)
            c.margin_left = c.margin_right = Inches(0.1); c.margin_top = c.margin_bottom = Inches(0.04)
            c.vertical_anchor = MSO_ANCHOR.MIDDLE
            hd = header and i == 0
            if isinstance(v, tuple):
                c.fill.solid(); c.fill.fore_color.rgb = rgb(v[0]); cell_border(c); continue
            c.fill.solid(); c.fill.fore_color.rgb = rgb('1A1416' if hd else ('0C0809' if i % 2 else '120D0E'))
            tf = c.text_frame; tf.word_wrap = True
            p = tf.paragraphs[0]
            if hd: add_runs(p, str(v), size=size - 1, bold=True, color=RED, font='+mj-lt', caps=True, spc=60)
            else: add_runs(p, str(v), size=size, color=TXT)
            cell_border(c)
    return gs

def logo_tile(slide, x, y, w, h, bg, logo_name, label, label_color='FFFFFF', glow_=False, border=None):
    r = rect(slide, x, y, w, h, bg, line=border, name='Fondo ' + label)
    if glow_:
        pass
    lw = w * 0.74
    ratio = 3.74 if logo_name.startswith('horizontal') else (0.81 if logo_name.startswith('escudo') else (0.78 if logo_name.startswith('vertical') else 4.35))
    lh = lw / ratio
    if lh > h * 0.55: lh = h * 0.55; lw = lh * ratio
    picture(slide, lg(logo_name + '-2048'), x + (w - lw) / 2, y + (h - 0.35 - lh) / 2 + 0.02, w=lw, name='Logo ' + logo_name, descr='Logo ' + logo_name)
    textbox(slide, x + 0.12, y + h - 0.32, w - 0.24, 0.24, label, size=8.5, color=label_color, font='+mj-lt', bold=True, caps=True, spc=60, anchor='m')

def new_slide(prs, layout_name):
    lay = [l for l in prs.slide_layouts if l.name == layout_name][0]
    return prs.slides.add_slide(lay)

def build():
    prs = T.build_template()
    # ---------------- plantilla .potx
    potx_pptx = os.path.join(OUT, '_tmp_template.pptx')
    os.makedirs(OUT, exist_ok=True)
    prs.core_properties.title = 'Plantilla OmniGuard'; prs.core_properties.author = 'OmniGuard'; prs.core_properties.subject = 'Plantilla de presentación 16:9'
    prs.save(potx_pptx)
    potx = os.path.join(OUT, 'OmniGuard-Plantilla.potx')
    with zipfile.ZipFile(potx_pptx) as zi, zipfile.ZipFile(potx, 'w', zipfile.ZIP_DEFLATED) as zo:
        for it in zi.infolist():
            d = zi.read(it.filename)
            if it.filename == '[Content_Types].xml':
                d = d.replace(b'presentationml.presentation.main+xml', b'presentationml.template.main+xml')
            zo.writestr(it, d)
    os.remove(potx_pptx)

    # ---------------- manual .pptx (desde la misma plantilla)
    prs = T.build_template()
    prs.core_properties.title = 'Manual de marca OmniGuard'; prs.core_properties.author = 'Equipo de marca OmniGuard'; prs.core_properties.subject = 'Identidad visual de OmniGuard'
    S = lambda n: new_slide(prs, n)

    # 1 portada
    s = S('Portada'); set_title(s, 'Manual de {{marca}}'); fill_ph(s, 13, 'Identidad visual · Versión 1.0 · 2026')
    fill_ph(s, 1, 'Guía de uso del logo, el color, la tipografía y las aplicaciones de OmniGuard, plataforma de seguridad electrónica.'); fill_ph(s, 14, 'Equipo de marca OmniGuard')
    # 2 contenido
    s = S('Título y contenido'); set_title(s, '{{Contenido}}'); add_sldnum(s)
    b = [p for p in s.placeholders if p.placeholder_format.idx == 1][0]
    items = ['01  Esencia de marca', '02  Logo', '03  Color', '04  Tipografía', '05  Iconografía', '06  Elementos gráficos', '07  Aplicaciones', '08  Anexo: archivos de la marca']
    tf = b.text_frame
    for i, t in enumerate(items):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph(); add_runs(p, t)
    # 3 esencia
    s = S('Dos columnas'); set_title(s, 'Qué es {{OmniGuard}}'); add_sldnum(s)
    fill_ph(s, 1, 'OmniGuard es una plataforma de seguridad electrónica que reúne en un solo lugar el **video**, el **control de acceso**, las **alarmas** y la **automatización**.')
    l = [p for p in s.placeholders if p.placeholder_format.idx == 1][0].text_frame
    for t in ['Una única plataforma para ver, decidir y actuar, con una interfaz clara y datos en tiempo real.', 'Menos herramientas dispersas, más control y una respuesta más rápida ante cada evento. «Omni»: todo; «guard»: guardián de los accesos, el video y las alarmas.']:
        add_runs(l.add_paragraph(), t)
    r = [p for p in s.placeholders if p.placeholder_format.idx == 2][0]; r._element.getparent().remove(r._element)
    y = 1.75
    for nm, tx in [('Profesional', 'Claro y directo. Sin jerga innecesaria ni exageraciones.'), ('Tecnológico', 'Preciso y actual. Habla de estados, eventos y datos.'), ('Confiable', 'Sobrio, sin alarmismo. Transmite calma y dominio de la situación.')]:
        rect(s, 6.85, y, 5.85, 1.2, '0C0809', line='2A1D20', name='Tarjeta ' + nm)
        rect(s, 6.85, y, 0.06, 1.2, RED, name='Acento')
        textbox(s, 7.1, y + 0.15, 5.4, 0.35, nm, size=18, color=RED, font='+mj-lt', bold=True, caps=True, spc=40)
        textbox(s, 7.1, y + 0.55, 5.4, 0.6, tx, size=14, color=TXT)
        y += 1.4
    textbox(s, 0.6, 6.15, 12.1, 0.4, 'Redacción: oraciones cortas, verbos de acción, sin signos de exclamación y sin mayúsculas sostenidas fuera de títulos.', size=12, color=GR)
    # 4 eslogan
    s = S('Solo título'); set_title(s, 'Eslogan y {{alternativas}}'); add_sldnum(s)
    rect(s, 0.6, 1.75, 6.6, 4.2, '0C0809', line='2A1D20', name='Panel eslogan')
    textbox(s, 0.95, 2.05, 5.9, 0.35, 'Eslogan sugerido', size=12, color=GR, font='Rajdhani Medium', caps=True, spc=280)
    textbox(s, 0.95, 2.6, 5.9, 2.0, ['Todo bajo', '{{control.}}'], size=64, color='FFFFFF', font='+mj-lt', bold=True, caps=True, space_after=0, line=0.9)
    textbox(s, 0.95, 4.75, 5.9, 0.9, 'Breve y afirmativo: resume la promesa de la marca. Funciona como cierre de piezas y como titular.', size=14, color=GR)
    textbox(s, 7.7, 1.85, 5.0, 0.4, 'Alternativas', size=14, color=RED, font='Rajdhani Medium', caps=True, spc=200)
    textbox(s, 7.7, 2.45, 5.0, 3.0, ['«Seguridad integrada, sin puntos ciegos.»', '«Toda tu seguridad, en una sola plataforma.»'], size=20, color=TXT, space_after=18, bullets=True)
    # 5 separador logo
    def sep(num, title, desc):
        s = S('Separador de sección'); fill_ph(s, 13, num); set_title(s, title); fill_ph(s, 1, desc); return s
    sep('02', '{{Logo}}', 'Versiones, construcción, zona de protección, tamaños mínimos y usos.')
    # 6 versiones
    s = S('Solo título'); set_title(s, 'Versiones del {{logo}}'); add_sldnum(s)
    tw, th = 3.95, 2.1; gx = 0.125
    tiles = [(BLK, 'horizontal-oscuro', 'Horizontal · principal · fondo oscuro', None), ('FFFFFF', 'horizontal-claro', 'Horizontal · fondo claro', '3A2A2D'), (BLK, 'vertical-oscuro', 'Vertical · fondo oscuro', None),
             (BLK, 'escudo-oscuro', 'Escudo · ícono, avatar, favicon', None), (BLK, 'wordmark-oscuro', 'Wordmark · solo texto', None), ('FFFFFF', 'vertical-claro', 'Vertical · fondo claro', '3A2A2D')]
    for i, (bg, nm, lab, bd) in enumerate(tiles):
        x = 0.6 + (i % 3) * (tw + gx); y = 1.65 + (i // 3) * (th + 0.15)
        logo_tile(s, x, y, tw, th, bg, nm, lab, label_color='1A1416' if bg == 'FFFFFF' else 'FFFFFF', border=bd or '2A1D20')
    textbox(s, 0.6, 6.2, 12.1, 0.5, 'Cinco variantes por versión: fondo oscuro, fondo claro, monocromo blanco, monocromo negro y 1 tinta roja (logos/svg y PNG de 512 y 2048 px).', size=12, color=GR)
    # 7 construcción
    s = S('Imagen con texto'); set_title(s, 'Construcción y {{proporciones}}'); add_sldnum(s)
    ph = [p for p in s.placeholders if p.placeholder_format.idx == 1][0]
    ph._element.getparent().remove(ph._element)
    picture(s, crop('construccion'), 0.6, 1.0, h=5.5, name='Construcción del escudo', descr='Escudo con cuadrícula y cotas 4,4 X por 5,45 X')
    bt = [p for p in s.placeholders if p.placeholder_format.idx == 2][0].text_frame
    for i, t in enumerate(['**X** = radio del anillo del lente (20 u).', 'Escudo: 4,4 X de ancho × 5,45 X de alto; trazo de 8 u.', 'Lente: anillo de 4 u y punto de 7,5 u de radio.', 'Separación escudo–texto: 1,2 X.', 'Wordmark: OMNI en Rajdhani 700 y GUARD en Rajdhani 500, mayúsculas, espaciado 0,0375 em.', 'Vertical: separación de 0,9 X.', 'Solo de referencia: no redibujes el logo.']):
        p = bt.paragraphs[0] if i == 0 else bt.add_paragraph(); add_runs(p, t, size=15)
    # 8 zona de protección
    s = S('Solo título'); set_title(s, 'Zona de protección y {{tamaños mínimos}}'); add_sldnum(s)
    picture(s, crop('proteccion'), 0.6, 1.65, w=6.3, name='Zona de protección', descr='Logo con zona de protección de 1 X')
    textbox(s, 0.6, 3.95, 6.3, 1.2, '**Zona de protección:** margen igual a **1 X** (radio del lente) en los cuatro lados. Nada puede invadirla.', size=14)
    textbox(s, 0.6, 5.0, 6.3, 1.4, 'Las mayúsculas del wordmark no deben medir menos de **2,3 mm** impresas ni **9 px** en pantalla. Por debajo, usá solo el escudo.', size=14, color=GR)
    table(s, 7.2, 1.7, [1.5, 1.8, 1.15], [['Versión', 'Impreso', 'Pantalla'], ['Horizontal', '30 mm de ancho', '120 px'], ['Vertical', '22 mm de ancho', '90 px'], ['Escudo', '8 mm de alto', '24 px'], ['Wordmark', '22 mm de ancho', '90 px']], size=12, row_h=0.5, name='Tamaños mínimos')
    textbox(s, 7.2, 4.5, 4.45, 1.6, 'Tamaños recomendados: tarjeta, horizontal de 54 mm. Hoja membretada, 13 mm de alto. Firma de correo, 180 px. Redes: avatar con el escudo sobre fondo negro.', size=13, color=GR)
    # 9 usos correctos
    s = S('Solo título'); set_title(s, 'Usos {{correctos}}'); add_sldnum(s)
    tw, th = 2.95, 2.2
    ok = [(BLK, 'horizontal-oscuro', 'Oscuro sobre negro #050505', 'FFFFFF'), ('0C0809', 'horizontal-oscuro', 'Oscuro sobre negro con degradé rojo', 'FFFFFF'), ('FFFFFF', 'horizontal-claro', 'Claro sobre blanco', '1A1416'), ('F6F4F4', 'horizontal-claro', 'Claro sobre blanco perla #F6F4F4', '1A1416'),
          ('B3001B', 'horizontal-blanco', 'Blanco sobre rojo marca #B3001B', 'FFFFFF'), ('E3DEDF', f'horizontal-{VAR_MONO}', 'Negro sobre gris claro', '1A1416'), ('FFFFFF', f'horizontal-{VAR_INK}', '1 tinta roja sobre blanco', '1A1416'), ('2A2E33', 'horizontal-blanco', 'Sobre foto: solo con velo negro ≥ 70 %', 'FFFFFF')]
    for i, (bg, nm, lab, lc) in enumerate(ok):
        x = 0.6 + (i % 4) * (tw + 0.1); y = 1.6 + (i // 4) * (th + 0.12)
        logo_tile(s, x, y, tw, th, bg, nm, lab, label_color=lc, border='3A2A2D')
    textbox(s, 0.6, 6.2, 12.1, 0.5, 'Elegí la variante según el fondo y mantené siempre un contraste alto. En una tinta usá el monocromo negro o blanco; con solo tinta roja, la variante «1 tinta roja».', size=12, color=GR)
    # 10 usos incorrectos
    s = S('Solo título'); set_title(s, 'Usos {{incorrectos}}'); add_sldnum(s)
    picture(s, crop('usos-incorrectos'), 0.6, 1.6, w=8.6, name='Usos incorrectos', descr='Ocho ejemplos de usos incorrectos del logo')
    textbox(s, 9.6, 1.7, 3.1, 4.2, ['No estirar ni deformar', 'No rotar ni inclinar', 'No cambiar los colores', 'No agregar sombras', 'No aplicar efectos ajenos', 'No usar sobre fondos ruidosos', 'No reescribir con otra tipografía', 'No usar con bajo contraste'], size=15, space_after=8, bullets=True)
    # 11 separador color
    sep('03', '{{Color}}', 'Paleta principal, secundarios, proporción de uso y colores de estado.')
    # 12 paleta principal
    s = S('Solo título'); set_title(s, 'Paleta {{principal}}'); add_sldnum(s)
    rows = [['Muestra', 'Color', 'HEX', 'RGB', 'CMYK', 'Pantone']]
    pal = [('FF1F3D', 'Rojo neón', '#FF1F3D', '255 · 31 · 61', '0 / 88 / 76 / 0', '185 C (aprox.)'), ('B3001B', 'Rojo marca', '#B3001B', '179 · 0 · 27', '0 / 100 / 85 / 30', '200 C (aprox.)'),
           ('8B0000', 'Rojo oscuro', '#8B0000', '139 · 0 · 0', '0 / 100 / 100 / 45', '—'), ('050505', 'Negro', '#050505', '5 · 5 · 5', '60 / 40 / 40 / 100', 'Black 6 C (aprox.)'), ('F6F4F4', 'Blanco perla', '#F6F4F4', '246 · 244 · 244', '0 / 1 / 1 / 4', '—')]
    for h_, n, hx, rg, cm, pt in pal: rows.append([(h_,), n, hx, rg, cm, pt])
    table(s, 0.6, 1.65, [1.2, 2.2, 1.6, 2.1, 2.6, 2.4], rows, size=13, row_h=0.62, head_h=0.45, name='Paleta principal')
    textbox(s, 0.6, 5.55, 12.1, 1.1, '**Importante:** los valores CMYK son una conversión aproximada desde RGB; el rojo neón es más luminoso que lo que se logra con tintas y en impresión se verá más apagado. Los Pantone son referencias visuales cercanas. Pedí una prueba de imprenta (proof). Negro para texto: K 100 %.', size=12, color=GR)
    # 13 secundaria + proporción
    s = S('Solo título'); set_title(s, 'Paleta {{secundaria}} y proporción'); add_sldnum(s)
    sec = [('0C0809', 'Superficie', '#0C0809', '12 · 8 · 9', '0 / 33 / 25 / 95'), ('1A1416', 'Texto oscuro', '#1A1416', '26 · 20 · 22', '0 / 23 / 15 / 90'), ('F2EDED', 'Texto claro', '#F2EDED', '242 · 237 · 237', '0 / 2 / 2 / 5'),
           ('A89A9C', 'Gris cálido', '#A89A9C', '168 · 154 · 156', '0 / 8 / 7 / 34'), ('6B5F61', 'Gris texto (claro)', '#6B5F61', '107 · 95 · 97', '0 / 11 / 9 / 58'), ('7A7577', 'Gris apagado', '#7A7577', '122 · 117 · 119', '0 / 4 / 2 / 52')]
    rows = [['Muestra', 'Color', 'HEX', 'RGB', 'CMYK']] + [[(a,), b, c, d, e] for a, b, c, d, e in sec]
    table(s, 0.6, 1.6, [1.0, 2.0, 1.2, 1.7, 1.9], rows, size=12, row_h=0.46, head_h=0.4, name='Paleta secundaria')
    textbox(s, 0.6, 5.2, 7.8, 0.4, 'Proporción de uso 70 / 20 / 10', size=14, color=RED, font='Rajdhani Medium', caps=True, spc=100)
    for x, w_, f_, t_, tc in [(0.6, 5.46, BLK, '70 % negro', TXT), (6.06, 1.56, 'D9D2D3', '20 % gris / blanco', '1A1416'), (7.62, 0.78, RED, '10 %', 'FFFFFF')]:
        r = rect(s, x, 5.65, w_, 0.55, f_, line='3A2A2D', name='Proporción ' + t_)
        tf = r.text_frame; tf.margin_left = tf.margin_right = 0; add_runs(tf.paragraphs[0], t_, size=10, bold=True, color=tc); tf.paragraphs[0].alignment = PP_ALIGN.CENTER
    textbox(s, 8.9, 1.65, 3.8, 4.4, ['La marca es negra con acentos rojos, no roja.', 'En versión clara, el 70 % pasa a blanco perla y el negro se usa para texto.', 'El rojo se reserva para el logo, un titular y una llamada a la acción.'], size=15, space_after=12, bullets=True)
    # 14 estados
    s = S('Solo título'); set_title(s, 'Colores de {{estado}}'); add_sldnum(s)
    est = [('En línea', '39FF14', '1F9D3A'), ('Falla', 'FFB020', 'C77700'), ('Alarma', 'FF2BD6', 'C2189F'), ('Apagado', '7A7577', '8A8587'), ('Desconocido', '6F7684', '8B93A1')]
    rows = [['Estado', 'Oscuro', 'HEX', 'Claro', 'HEX']] + [[n, (d,), '#' + d, (l,), '#' + l] for n, d, l in est]
    table(s, 0.6, 1.7, [2.2, 1.1, 1.6, 1.1, 1.6], rows, size=14, row_h=0.62, head_h=0.45, name='Colores de estado')
    rect(s, 8.7, 1.7, 4.0, 3.4, '0C0809', line='2A1D20', name='Aviso'); rect(s, 8.7, 1.7, 0.06, 3.4, RED, name='Acento')
    textbox(s, 9.0, 1.95, 3.5, 3.0, ['Solo para la interfaz', '**Verde, ámbar y magenta no forman parte de la identidad:** indican el estado de dispositivos y eventos dentro de la aplicación. No los uses en el logo, en impresos ni en piezas de marketing.'], size=14, space_after=10)
    # 15 sep tipografía -> usar Dos columnas
    s = S('Dos columnas'); set_title(s, '{{Tipografía}}'); add_sldnum(s)
    for pid in (1, 2):
        p_ = [p for p in s.placeholders if p.placeholder_format.idx == pid][0]; p_._element.getparent().remove(p_._element)
    rect(s, 0.6, 1.65, 5.85, 4.7, '0C0809', line='2A1D20', name='Panel Rajdhani')
    textbox(s, 0.9, 1.85, 5.2, 0.3, 'Títulos y marca · Rajdhani', size=11, color=GR, font='Rajdhani Medium', caps=True, spc=200)
    textbox(s, 0.9, 2.2, 5.2, 1.3, 'Aa{{Aa}}', size=72, color='FFFFFF', font='+mj-lt', bold=True, space_after=0)
    textbox(s, 0.9, 3.6, 5.2, 0.8, ['ABCDEFGHIJKLMNÑOPQRSTUVWXYZ', '{{abcdefghijklmnñopqrstuvwxyz 0123456789}}'], size=15, color=TXT, font='+mj-lt', bold=True, space_after=2)
    textbox(s, 0.9, 4.6, 5.2, 1.6, 'Pesos 700 Bold (títulos, «OMNI») y 500 Medium (subtítulos, «GUARD»). Licencia SIL Open Font License 1.1: libre para uso comercial e impreso; Google Fonts o @fontsource/rajdhani.', size=12, color=GR)
    rect(s, 6.85, 1.65, 5.85, 4.7, 'F6F4F4', name='Panel Segoe UI')
    textbox(s, 7.15, 1.85, 5.2, 0.3, 'Texto · Segoe UI', size=11, color='6B5F61', font='Rajdhani Medium', caps=True, spc=200)
    tb = textbox(s, 7.15, 2.2, 5.2, 1.3, 'Aa**Aa**', size=72, color='1A1416', font='Segoe UI', space_after=0)
    textbox(s, 7.15, 3.6, 5.2, 0.8, ['ABCDEFGHIJKLMNÑOPQRSTUVWXYZ', 'abcdefghijklmnñopqrstuvwxyz 0123456789'], size=14, color='1A1416', font='Segoe UI', space_after=2)
    textbox(s, 7.15, 4.6, 5.2, 1.6, 'Tipografía de sistema de la aplicación (13 px), instalada en Windows. Fuera de Windows o al compartir archivos: Inter (libre, OFL); último recurso, Arial. Cifras y códigos: Consolas.', size=12, color='6B5F61')
    # 16 jerarquía
    s = S('Solo título'); set_title(s, 'Jerarquía {{tipográfica}}'); add_sldnum(s)
    rows = [['Nivel', 'Tipografía', 'Tamaño (impreso / pantalla)', 'Estilo'], ['Título', 'Rajdhani 700', '28–48 pt / 32–64 px', 'Mayúsculas, interlineado 0,95; una palabra en rojo'], ['Subtítulo', 'Rajdhani 700', '14–20 pt / 20–28 px', 'Mayúsculas, espaciado 0,04 em'],
            ['Sobretítulo', 'Rajdhani 500', '8–11 pt / 12–16 px', 'Mayúsculas, espaciado 0,28 em, rojo'], ['Cuerpo de texto', 'Segoe UI / Inter 400', '9–11 pt / 13–16 px', 'Interlineado 1,4–1,6; color #1A1416 o #F2EDED'], ['Pie y notas', 'Segoe UI / Inter 400', '7–8 pt / 11–12 px', 'Color #6B5F61 (claro) o #A89A9C (oscuro)']]
    table(s, 0.6, 1.7, [2.4, 2.4, 3.0, 4.3], rows, size=14, row_h=0.66, head_h=0.5, name='Jerarquía tipográfica')
    # 17 iconografía
    s = S('Solo título'); set_title(s, 'Iconos en {{línea}}'); add_sldnum(s)
    picture(s, crop('iconos'), 0.6, 1.6, w=7.2, name='Iconos', descr='Iconos de la aplicación y complementarios')
    picture(s, crop('camara-bullet'), 8.7, 1.6, w=3.0, name='Cámara bullet', descr='Ícono de cámara bullet sobre cuadrícula')
    textbox(s, 8.2, 4.8, 4.5, 0.8, '**Cámara bullet:** cuerpo cilíndrico horizontal con visera, lente al frente y brazo de montaje.', size=12, color=GR)
    textbox(s, 0.6, 5.85, 12.1, 0.9, ['**Cuadrícula** 24 × 24 con 2 u de margen · **Trazo** 1,5 u sin relleno · **Terminaciones** redondeadas', '**Color** currentColor: rojo #FF1F3D (oscuro), #B3001B (claro) o color de estado · **Tamaños** 16, 18, 24 y 40 px'], size=12, color=TXT, space_after=4)
    # 18 elementos gráficos
    s = S('Solo título'); set_title(s, 'Elementos {{gráficos}}'); add_sldnum(s)
    picture(s, crop('elementos-graficos'), 0.6, 1.55, w=12.1, name='Elementos gráficos', descr='Brillo neón, líneas de circuito y fondo con degradé')
    for i, (t, d) in enumerate([('Brillo neón', 'Valor de la interfaz: 0 0 12px rgba(255,31,61,.75). Solo sobre fondo oscuro y en un único elemento por pieza.'),
                                ('Líneas de circuito', 'Trazo fino de 1,5 u con quiebres a 45° y nodos; opacidad de 30 a 45 %. No pasan detrás de bloques de texto.'),
                                ('Fondo con degradé', 'Negro #050505 con dos radiales rojos en esquinas opuestas; escudo gigante al 10–15 %, recortado por el borde.')]):
        x = 0.6 + i * 4.1
        textbox(s, x, 5.55, 3.9, 0.3, t, size=15, color=RED, font='+mj-lt', bold=True, caps=True, spc=40)
        textbox(s, x, 5.9, 3.9, 0.9, d, size=11.5, color=TXT)
    # 19 sep aplicaciones
    sep('07', '{{Aplicaciones}}', 'Tarjeta, firma, papelería, presentaciones, redes, credencial, ploteo y roll-up.')
    # 20 tarjeta y firma
    s = S('Solo título'); set_title(s, 'Tarjeta y firma de {{correo}}'); add_sldnum(s)
    picture(s, crop('tarjeta-frente'), 0.6, 1.6, w=4.7, name='Tarjeta frente', descr='Frente de la tarjeta')
    picture(s, crop('tarjeta-dorso'), 5.6, 1.6, w=4.7, name='Tarjeta dorso', descr='Dorso de la tarjeta')
    picture(s, crop('firma-correo'), 0.6, 4.35, w=5.0, name='Firma de correo', descr='Firma de correo')
    textbox(s, 6.2, 4.45, 6.5, 2.2, ['Tarjeta 90 × 50 mm o 85 × 55 mm, sangrado 3 mm, texto a más de 4 mm del corte.', 'Papel couché mate 350 g, laminado mate y barniz sectorizado opcional sobre el escudo.', 'Firma: tabla simple, logo de 180 px, nombre en negrita, cargo en rojo #B3001B, máximo cuatro líneas.'], size=13, space_after=8, bullets=True)
    # 21 papelería
    s = S('Solo título'); set_title(s, 'Papelería y {{presentaciones}}'); add_sldnum(s)
    picture(s, crop('hoja-membretada'), 0.6, 1.5, h=5.2, name='Hoja membretada', descr='Hoja membretada A4')
    picture(s, PL('portada-16x9.png'), 5.6, 1.6, w=7.1, name='Portada 16:9', descr='Portada de presentación')
    textbox(s, 5.6, 5.75, 7.1, 1.0, 'Hoja: logo claro a 13 mm de alto, filete rojo superior y pie con web, teléfono y correo. Presentación: fondo negro con degradé, título en Rajdhani 700 mayúsculas con una palabra en rojo, escudo gigante al 13 % y circuito a baja opacidad.', size=12, color=GR)
    # 22 redes y credencial
    s = S('Solo título'); set_title(s, 'Redes sociales y {{credencial}}'); add_sldnum(s)
    picture(s, PL('post-1080x1080.png'), 0.6, 1.6, h=3.6, name='Post', descr='Post cuadrado')
    picture(s, PL('story-1080x1920.png'), 4.4, 1.5, h=5.2, name='Story', descr='Story vertical')
    picture(s, crop('credencial'), 7.5, 1.5, h=5.2, name='Credencial', descr='Credencial')
    textbox(s, 10.95, 1.7, 1.8, 4.5, ['Un solo mensaje por pieza.', 'Titular Rajdhani 700, una palabra en rojo.', 'Story: zonas seguras de 250 px arriba y abajo.', 'Credencial 54 × 86 mm.'], size=12, color=TXT, space_after=8, bullets=True)
    textbox(s, 0.6, 5.3, 3.5, 0.5, 'Post 1080 × 1080 px', size=11, color=GR, font='Rajdhani Medium', caps=True, spc=100)
    # 23 ploteo y roll-up
    s = S('Solo título'); set_title(s, 'Ploteo de vehículo y {{roll-up}}'); add_sldnum(s)
    picture(s, crop('ploteo'), 0.6, 1.6, w=8.2, name='Ploteo', descr='Furgón con la marca')
    picture(s, crop('rollup'), 9.7, 1.5, h=5.2, name='Roll-up', descr='Roll-up 85 × 200 cm')
    textbox(s, 0.6, 5.1, 8.4, 1.6, ['**Vehículo:** carrocería blanca, logo claro en el panel de carga, franja inferior negra con filete rojo y web en Rajdhani 700. Respetá la zona de protección.', '**Roll-up** 85 × 200 cm: logo vertical arriba, titular en el tercio central y web sobre banda roja; dejá libres los 20 cm inferiores.'], size=13, space_after=8)
    # 24 archivos
    s = S('Solo título'); set_title(s, 'Archivos de la {{marca}}'); add_sldnum(s)
    rows = [['Carpeta', 'Contenido'], ['logos/svg', 'Vectores (20 archivos): escudo, wordmark, horizontal y vertical en cinco variantes'], ['logos/png', 'Fondo transparente, 512 y 2048 px de ancho (40 archivos)'], ['manual', 'Manual de marca en HTML y PDF'],
            ['tarjetas', 'Tarjetas 90 × 50 y 85 × 55 mm con sangrado, SVG y HTML editable'], ['plantillas', 'Firma de correo, hoja membretada, portada 16:9, post y story'], ['editables', 'Plantillas y manual en Word, PowerPoint y Photoshop (esta carpeta)']]
    table(s, 0.6, 1.7, [2.6, 9.5], rows, size=14, row_h=0.62, head_h=0.45, name='Archivos de la marca')
    # 25 cierre
    s = S('Cierre / contacto')
    set_title(s, 'Todo bajo {{control.}}'); fill_ph(s, 13, 'Nombre Apellido · Cargo / Área'); fill_ph(s, 14, '+56 9 0000 0000'); fill_ph(s, 15, 'nombre@omniguard.cl'); fill_ph(s, 16, 'omniguard.cl')
    out = os.path.join(OUT, 'OmniGuard-Manual-de-Marca.pptx')
    prs.save(out)
    finish(potx); finish(out)
    return potx, out, len(prs.slides)

if __name__ == '__main__':
    print(build())
