# -*- coding: utf-8 -*-
"""Plantilla de PowerPoint OmniGuard: patrón de diapositivas, tema y 7 diseños."""
import os, copy
from lxml import etree
from pptx import Presentation
from pptx.util import Emu
from pptx.opc.constants import RELATIONSHIP_TYPE as RT
from common import *

NSD = ('xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
       'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"')
IN = 914400
E = lambda v: int(round(v * IN))
A = ASSETS

def X(s):
    return etree.fromstring(s.replace('<ROOT', '<ROOT'), parser=etree.XMLParser(remove_blank_text=True))

def wrap(frag):
    return etree.fromstring(f'<root {NSD}>{frag}</root>')[0]

_id = [100]
def nid():
    _id[0] += 1
    return _id[0]

def xfrm(x, y, w, h):
    return f'<a:xfrm><a:off x="{E(x)}" y="{E(y)}"/><a:ext cx="{E(w)}" cy="{E(h)}"/></a:xfrm>'

def glow(x, y, w, h, corner='tl', k=1.0, name='Degradé rojo'):
    fr = 'l="0" t="0" r="100000" b="100000"' if corner == 'tl' else 'l="100000" t="100000" r="0" b="0"'
    a = int((20000 if corner == 'tl' else 12000) * k)
    return wrap(f'<p:sp><p:nvSpPr><p:cNvPr id="{nid()}" name="{name}"/><p:cNvSpPr/><p:nvPr userDrawn="1"/></p:nvSpPr><p:spPr>{xfrm(x,y,w,h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
                f'<a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:srgbClr val="FF1F3D"><a:alpha val="{a}"/></a:srgbClr></a:gs><a:gs pos="60000"><a:srgbClr val="FF1F3D"><a:alpha val="0"/></a:srgbClr></a:gs>'
                f'<a:gs pos="100000"><a:srgbClr val="FF1F3D"><a:alpha val="0"/></a:srgbClr></a:gs></a:gsLst><a:path path="circle"><a:fillToRect {fr}/></a:path></a:gradFill><a:ln><a:noFill/></a:ln></p:spPr>'
                f'<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="es-AR"/></a:p></p:txBody></p:sp>')

def rect(x, y, w, h, fill, name='Barra', alpha=None):
    al = f'<a:alpha val="{alpha}"/>' if alpha else ''
    return wrap(f'<p:sp><p:nvSpPr><p:cNvPr id="{nid()}" name="{name}"/><p:cNvSpPr/><p:nvPr userDrawn="1"/></p:nvSpPr><p:spPr>{xfrm(x,y,w,h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
                f'<a:solidFill><a:srgbClr val="{fill}">{al}</a:srgbClr></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="es-AR"/></a:p></p:txBody></p:sp>')

def pic(part, path, x, y, w, h, name, descr=''):
    _, rid = part.get_or_add_image_part(path)
    return wrap(f'<p:pic><p:nvPicPr><p:cNvPr id="{nid()}" name="{name}" descr="{esc(descr or name)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr userDrawn="1"/></p:nvPicPr>'
                f'<p:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{xfrm(x,y,w,h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>')

def ph(typ, idx, name, x, y, w, h, prompt, rpr='', ppr='', body='', fill=None, extra_ph=''):
    t = f'type="{typ}" ' if typ else ''
    fl = f'<a:solidFill><a:srgbClr val="{fill}"/></a:solidFill>' if fill else ''
    return wrap(f'<p:sp><p:nvSpPr><p:cNvPr id="{nid()}" name="{name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph {t}idx="{idx}"{extra_ph}/></p:nvPr></p:nvSpPr>'
                f'<p:spPr>{xfrm(x,y,w,h)}{fl}</p:spPr><p:txBody><a:bodyPr {body}><a:normAutofit/></a:bodyPr><a:lstStyle>{ppr}</a:lstStyle><a:p><a:r><a:rPr lang="es-AR" {rpr}/><a:t>{esc(prompt)}</a:t></a:r></a:p></p:txBody></p:sp>')

def statictext(x, y, w, h, text, sz, color, font='+mn-lt', bold=False, algn='l', spc=0, caps=False, name='Texto'):
    return wrap(f'<p:sp><p:nvSpPr><p:cNvPr id="{nid()}" name="{name}"/><p:cNvSpPr txBox="1"/><p:nvPr userDrawn="1"/></p:nvSpPr><p:spPr>{xfrm(x,y,w,h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>'
                f'<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="{algn}"/><a:r><a:rPr lang="es-AR" sz="{sz}" b="{1 if bold else 0}" spc="{spc}"{" cap=\"all\"" if caps else ""}>'
                f'<a:solidFill><a:srgbClr val="{color}"/></a:solidFill><a:latin typeface="{font}"/></a:rPr><a:t>{esc(text)}</a:t></a:r></a:p></p:txBody></p:sp>')

def sldnum(idx=12):
    return wrap(f'<p:sp><p:nvSpPr><p:cNvPr id="{nid()}" name="Número de diapositiva"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldNum" sz="quarter" idx="{idx}"/></p:nvPr></p:nvSpPr>'
                f'<p:spPr>{xfrm(11.2,6.86,1.55,0.34)}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:fld id="{{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}}" type="slidenum"><a:rPr lang="es-AR"/><a:t>‹#›</a:t></a:fld><a:endParaRPr lang="es-AR"/></a:p></p:txBody></p:sp>')

GRP = ('<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>')
W, H = 13.333, 7.5
MJ = '<a:latin typeface="+mj-lt"/>'
TITLE_RPR = 'sz="4000" b="1" cap="all" spc="20"'

def set_cSld(el, name, shapes, bg=True, show_master=True):
    """Reemplaza el cSld de un elemento sldMaster/sldLayout."""
    old = el.find('{http://schemas.openxmlformats.org/presentationml/2006/main}cSld')
    c = wrap(f'<p:cSld name="{esc(name)}">' + ('<p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>' if bg else '')
             + f'<p:spTree>{GRP}</p:spTree></p:cSld>')
    tree = c.find('{http://schemas.openxmlformats.org/presentationml/2006/main}spTree')
    for s in shapes:
        tree.append(s)
    el.replace(old, c)

def build_template():
    prs = Presentation()
    prs.slide_width, prs.slide_height = Emu(12192000), Emu(6858000)
    master = prs.slide_master
    me = master._element
    P = '{http://schemas.openxmlformats.org/presentationml/2006/main}'
    # --- tema
    for rel in master.part.rels.values():
        if rel.reltype == RT.THEME:
            rel.target_part._blob = theme_xml('OmniGuard').encode('utf-8')
    # --- mapa de colores oscuro
    cm = me.find(P + 'clrMap')
    for k, v in dict(bg1='dk2', tx1='lt2', bg2='dk1', tx2='lt1').items():
        cm.set(k, v)
    # --- estilos de texto
    body_lvls = ''
    sizes = [2000, 1800, 1600, 1400, 1400]
    bullets = ['▪', '–', '▪', '–', '▪']
    for i in range(5):
        body_lvls += (f'<a:lvl{i+1}pPr marL="{285750 + i*342900}" indent="-285750" algn="l"><a:lnSpc><a:spcPct val="110000"/></a:lnSpc><a:spcBef><a:spcPts val="{800 if i==0 else 400}"/></a:spcBef>'
                      f'<a:buClr><a:schemeClr val="accent1"/></a:buClr><a:buFont typeface="Segoe UI"/><a:buChar char="{bullets[i]}"/>'
                      f'<a:defRPr sz="{sizes[i]}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl{i+1}pPr>')
    tx = wrap(f'<p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPct val="0"/></a:spcBef><a:buNone/>'
              f'<a:defRPr {TITLE_RPR} kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill>{MJ}</a:defRPr></a:lvl1pPr></p:titleStyle>'
              f'<p:bodyStyle>{body_lvls}</p:bodyStyle>'
              f'<p:otherStyle><a:defPPr><a:defRPr lang="es-AR"/></a:defPPr><a:lvl1pPr marL="0" algn="l"><a:defRPr sz="1800" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:otherStyle></p:txStyles>')
    me.replace(me.find(P + 'txStyles'), tx)
    # --- patrón
    logo = os.path.join(LOGOS, 'horizontal-oscuro-2048.png')
    sn = wrap(f'<p:sp><p:nvSpPr><p:cNvPr id="{nid()}" name="Número de diapositiva"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldNum" sz="quarter" idx="4"/></p:nvPr></p:nvSpPr>'
              f'<p:spPr>{xfrm(11.2,6.86,1.55,0.34)}</p:spPr><p:txBody><a:bodyPr lIns="0" rIns="0" anchor="ctr"/><a:lstStyle><a:lvl1pPr algn="r"><a:defRPr sz="1400" b="0" spc="100"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:latin typeface="Rajdhani Medium"/></a:defRPr></a:lvl1pPr></a:lstStyle>'
              f'<a:p><a:fld id="{{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}}" type="slidenum"><a:rPr lang="es-AR"/><a:t>‹#›</a:t></a:fld><a:endParaRPr lang="es-AR"/></a:p></p:txBody></p:sp>')
    ftr = wrap(f'<p:sp><p:nvSpPr><p:cNvPr id="{nid()}" name="Pie de página"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="ftr" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr>'
               f'<p:spPr>{xfrm(4.6,6.86,4.1,0.34)}</p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="1000"><a:solidFill><a:srgbClr val="A89A9C"/></a:solidFill></a:defRPr></a:lvl1pPr></a:lstStyle><a:p><a:endParaRPr lang="es-AR"/></a:p></p:txBody></p:sp>')
    title_m = ph('title', 0, 'Título', 0.6, 0.45, 12.1, 1.0, 'Título de la diapositiva', body='anchor="ctr"')
    body_m = ph('body', 1, 'Texto', 0.6, 1.7, 12.1, 4.8, 'Texto de nivel 1')
    shapes = [glow(0, 0, W, H, 'tl'), glow(0, 0, W, H, 'br'), rect(0.6, 6.78, 12.13, 0.012, 'FF1F3D', 'Filete', 35000),
              pic(master.part, logo, 0.6, 6.86, 1.12, 0.30, 'Logo OmniGuard'), title_m, body_m, ftr, sn]
    set_cSld(me, 'Patrón OmniGuard', shapes)
    # --- diseños: conservar 7 y quitar el resto
    layouts = list(prs.slide_layouts)
    for l in layouts[7:]:
        prs.slide_layouts.remove(l)
    L = list(prs.slide_layouts)
    shield = os.path.join(A, 'escudo-gigante.png'); circ = os.path.join(A, 'circuito-esquina.png'); neon = os.path.join(A, 'escudo-neon.png')
    logo_big = os.path.join(LOGOS, 'horizontal-oscuro-2048.png')
    def conf(layout, name, typ, shapes, show_master=True):
        el = layout._element
        set_cSld(el, name, shapes)
        if typ: el.set('type', typ)
        elif 'type' in el.attrib: del el.attrib['type']
        el.set('preserve', '1')
        if not show_master: el.set('showMasterSp', '0')
        elif 'showMasterSp' in el.attrib: del el.attrib['showMasterSp']
        layout._name = name
    redsmall = 'sz="1400" b="0" cap="all" spc="280"'
    # 1 Portada
    lp = L[0].part
    conf(L[0], 'Portada', 'title', [
        glow(0, 0, W, H, 'tl', 1.1), glow(0, 0, W, H, 'br', 1.0),
        pic(lp, shield, 8.0, -0.55, 7.35, 8.3, 'Escudo gigante'), pic(lp, circ, 0, 4.4, 6.5, 3.1, 'Circuito'),
        pic(lp, logo_big, 0.9, 0.7, 2.95, 0.79, 'Logo OmniGuard'),
        ph('body', 13, 'Sobretítulo', 0.9, 2.55, 8.5, 0.4, 'Presentación · 2026', rpr=redsmall, ppr=f'<a:lvl1pPr marL="0" indent="0"><a:buNone/><a:defRPr {redsmall}><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:latin typeface="Rajdhani Medium"/></a:defRPr></a:lvl1pPr>', body='lIns="0" anchor="ctr"'),
        ph('ctrTitle', 0, 'Título', 0.9, 3.0, 8.8, 2.1, 'Título de la presentación', ppr=f'<a:lvl1pPr><a:defRPr sz="6000"/></a:lvl1pPr>', body='lIns="0" anchor="t"'),
        ph('subTitle', 1, 'Subtítulo', 0.9, 5.2, 7.6, 0.95, 'Subtítulo o descripción breve del contenido', ppr='<a:lvl1pPr marL="0" indent="0"><a:buNone/><a:defRPr sz="2000"><a:solidFill><a:srgbClr val="A89A9C"/></a:solidFill></a:defRPr></a:lvl1pPr>', body='lIns="0"'),
        ph('body', 14, 'Autor', 0.9, 6.55, 6.5, 0.4, 'Nombre Apellido · Cargo / Área', ppr='<a:lvl1pPr marL="0" indent="0"><a:buNone/><a:defRPr sz="1400"><a:solidFill><a:srgbClr val="A89A9C"/></a:solidFill></a:defRPr></a:lvl1pPr>', body='lIns="0" anchor="ctr"'),
        statictext(9.1, 6.55, 3.4, 0.4, 'omniguard.cl', 1800, 'FF1F3D', 'Rajdhani Medium', algn='r', spc=100, name='Sitio web')], show_master=False)
    # 2 Separador de sección
    lp = L[1].part
    conf(L[1], 'Separador de sección', 'secHead', [
        glow(0, 0, W, H, 'tl', 1.1), glow(0, 0, W, H, 'br', 1.0), pic(lp, neon, 8.7, 1.25, 4.0, 4.44, 'Escudo neón'),
        pic(lp, logo_big, 0.6, 6.86, 1.12, 0.30, 'Logo OmniGuard'), rect(0.6, 2.3, 0.09, 3.1, 'FF1F3D', 'Barra roja'),
        ph('body', 13, 'Número de sección', 0.95, 2.2, 4, 1.3, '01', rpr='sz="8000" b="1"', ppr='<a:lvl1pPr marL="0" indent="0"><a:buNone/><a:defRPr sz="8000" b="1"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr>', body='lIns="0" anchor="b"'),
        ph('title', 0, 'Título', 0.95, 3.55, 7.6, 1.3, 'Título de la sección', ppr='<a:lvl1pPr><a:defRPr sz="5400"/></a:lvl1pPr>', body='lIns="0" anchor="t"'),
        ph('body', 1, 'Descripción', 0.95, 4.85, 7.2, 0.9, 'Descripción breve de la sección', ppr='<a:lvl1pPr marL="0" indent="0"><a:buNone/><a:defRPr sz="2000"><a:solidFill><a:srgbClr val="A89A9C"/></a:solidFill></a:defRPr></a:lvl1pPr>', body='lIns="0"')], show_master=False)
    # 3 Título y contenido
    conf(L[2], 'Título y contenido', 'obj', [
        ph('title', 0, 'Título', 0.6, 0.45, 12.1, 1.0, 'Título de la diapositiva', body='anchor="ctr"'),
        ph('body', 1, 'Contenido', 0.6, 1.7, 12.1, 4.8, 'Texto de nivel 1'), sldnum(12)])
    # 4 Dos columnas
    conf(L[3], 'Dos columnas', 'twoObj', [
        ph('title', 0, 'Título', 0.6, 0.45, 12.1, 1.0, 'Título de la diapositiva', body='anchor="ctr"'),
        ph('body', 1, 'Columna izquierda', 0.6, 1.7, 5.85, 4.8, 'Texto de la columna izquierda', ppr='<a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr>'),
        ph('body', 2, 'Columna derecha', 6.85, 1.7, 5.85, 4.8, 'Texto de la columna derecha', ppr='<a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr>'), sldnum(12)])
    # 5 Imagen con texto
    picph = wrap(f'<p:sp><p:nvSpPr><p:cNvPr id="{nid()}" name="Marcador de imagen"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="pic" idx="1"/></p:nvPr></p:nvSpPr>'
                 f'<p:spPr>{xfrm(0.6,0.9,5.7,5.6)}<a:solidFill><a:srgbClr val="1A1416"/></a:solidFill></p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle><a:lvl1pPr marL="0" indent="0" algn="ctr"><a:buNone/><a:defRPr sz="1400"><a:solidFill><a:srgbClr val="A89A9C"/></a:solidFill></a:defRPr></a:lvl1pPr></a:lstStyle>'
                 f'<a:p><a:r><a:rPr lang="es-AR"/><a:t>Insertá una imagen</a:t></a:r></a:p></p:txBody></p:sp>')
    conf(L[4], 'Imagen con texto', 'picTx', [picph,
        ph('title', 0, 'Título', 6.7, 0.9, 6.0, 1.5, 'Título', ppr='<a:lvl1pPr><a:defRPr sz="3600"/></a:lvl1pPr>', body='anchor="b"'),
        ph('body', 2, 'Texto', 6.7, 2.6, 6.0, 3.9, 'Texto descriptivo', ppr='<a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr>'), sldnum(12)])
    # 6 Solo título
    conf(L[5], 'Solo título', 'titleOnly', [ph('title', 0, 'Título', 0.6, 0.45, 12.1, 1.0, 'Título de la diapositiva', body='anchor="ctr"'), sldnum(12)])
    # 7 Cierre / contacto
    lp = L[6].part
    ct = 'sz="1800" b="0" spc="60"'
    def line(idx, name, y, prompt):
        return ph('body', idx, name, 0.95, y, 6.2, 0.5, prompt, ppr=f'<a:lvl1pPr marL="0" indent="0"><a:buNone/><a:defRPr {ct}><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="Rajdhani Medium"/></a:defRPr></a:lvl1pPr>', body='lIns="0" anchor="ctr"')
    conf(L[6], 'Cierre / contacto', None, [
        glow(0, 0, W, H, 'tl', 1.1), glow(0, 0, W, H, 'br', 1.0), pic(lp, neon, 8.7, 1.25, 4.0, 4.44, 'Escudo neón'),
        pic(lp, logo_big, 0.95, 0.7, 2.95, 0.79, 'Logo OmniGuard'),
        ph('title', 0, 'Título', 0.95, 1.9, 7.4, 2.0, 'Todo bajo control.', ppr='<a:lvl1pPr><a:defRPr sz="6600"/></a:lvl1pPr>', body='lIns="0" anchor="ctr"'),
        rect(0.95, 4.05, 1.1, 0.05, 'FF1F3D', 'Filete'),
        line(13, 'Nombre', 4.35, 'Nombre Apellido · Cargo / Área'), line(14, 'Teléfono', 4.9, '+56 9 0000 0000'), line(15, 'Correo', 5.45, 'nombre@omniguard.cl'),
        rect(0.95, 6.1, 3.6, 0.55, 'FF1F3D', 'Botón web'),
        ph('body', 16, 'Sitio web', 0.95, 6.1, 3.6, 0.55, 'omniguard.cl',
           ppr='<a:lvl1pPr marL="0" indent="0" algn="ctr"><a:buNone/><a:defRPr sz="1800" b="1" spc="100"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr>', body='anchor="ctr"')], show_master=False)
    for l in L:
        # nombres visibles en la galería
        pass
    return prs
