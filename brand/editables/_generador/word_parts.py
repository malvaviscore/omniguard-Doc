# -*- coding: utf-8 -*-
"""Partes OOXML de Word: estilos, numeración, ajustes, encabezado/pie y helpers de contenido."""
import os
from common import *

NS = ('xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
      'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
      'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
      'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" '
      'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" '
      'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" '
      'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" '
      'xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" '
      'mc:Ignorable="w14 wp14"')
XMLH = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
RT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
RAJ = '<w:rFonts w:ascii="Rajdhani" w:hAnsi="Rajdhani" w:cs="Rajdhani"/>'
RAJM = '<w:rFonts w:ascii="Rajdhani Medium" w:hAnsi="Rajdhani Medium" w:cs="Rajdhani Medium"/>'

# ---------------------------------------------------------------- estilos
def styles_xml():
    P = PAL
    border = lambda c=P['rule'], sz=4: f'w:val="single" w:sz="{sz}" w:space="0" w:color="{c}"'
    s = [XMLH, f'<w:styles {NS}>',
         '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Segoe UI" w:eastAsia="Segoe UI" w:hAnsi="Segoe UI" w:cs="Segoe UI"/>'
         '<w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="es-AR" w:eastAsia="es-AR" w:bidi="ar-SA"/></w:rPr></w:rPrDefault>'
         '<w:pPrDefault><w:pPr><w:spacing w:after="200" w:line="312" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>']
    def pstyle(id, name, based='Normal', nxt=None, ppr='', rpr='', q=True, ui=None, link=None, custom=False):
        x = f'<w:style w:type="paragraph"{" w:customStyle=\"1\"" if custom else ""} w:styleId="{id}"><w:name w:val="{name}"/>'
        if based: x += f'<w:basedOn w:val="{based}"/>'
        if nxt: x += f'<w:next w:val="{nxt}"/>'
        if ui is not None: x += f'<w:uiPriority w:val="{ui}"/>'
        if q: x += '<w:qFormat/>'
        if ppr: x += f'<w:pPr>{ppr}</w:pPr>'
        if rpr: x += f'<w:rPr>{rpr}</w:rPr>'
        return x + '</w:style>'
    s.append(f'<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/>'
             f'<w:rPr><w:color w:val="{P["text"]}"/></w:rPr></w:style>')
    s.append('<w:style w:type="character" w:default="1" w:styleId="Fuentedeprrafopredeter"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/><w:unhideWhenUsed/></w:style>')
    s.append('<w:style w:type="table" w:default="1" w:styleId="Tablanormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/>'
             '<w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>')
    s.append('<w:style w:type="numbering" w:default="1" w:styleId="Sinlista"><w:name w:val="No List"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/></w:style>')
    # Título del documento y subtítulo
    s.append(pstyle('Ttulo', 'Title', nxt='Normal', ui=10,
                    ppr='<w:keepNext/><w:spacing w:before="0" w:after="120" w:line="240" w:lineRule="auto"/><w:contextualSpacing/>',
                    rpr=RAJ + f'<w:b/><w:bCs/><w:caps/><w:color w:val="{P["text"]}"/><w:spacing w:val="10"/><w:kern w:val="28"/><w:sz w:val="88"/><w:szCs w:val="88"/>'))
    s.append(pstyle('Subttulo', 'Subtitle', nxt='Normal', ui=11,
                    ppr='<w:spacing w:before="0" w:after="200" w:line="264" w:lineRule="auto"/>',
                    rpr=f'<w:color w:val="{P["graytext"]}"/><w:sz w:val="26"/><w:szCs w:val="26"/>'))
    # Títulos 1-3 numerados (multinivel numId 1)
    s.append(pstyle('Ttulo1', 'heading 1', nxt='Normal', ui=9,
                    ppr=f'<w:keepNext/><w:keepLines/><w:numPr><w:numId w:val="1"/></w:numPr><w:pBdr><w:bottom {border()}/></w:pBdr><w:spacing w:before="360" w:after="240" w:line="240" w:lineRule="auto"/><w:outlineLvl w:val="0"/>',
                    rpr=RAJ + f'<w:b/><w:bCs/><w:caps/><w:color w:val="{P["red2"]}"/><w:spacing w:val="10"/><w:sz w:val="40"/><w:szCs w:val="40"/>'))
    s.append(pstyle('Ttulo2', 'heading 2', nxt='Normal', ui=9,
                    ppr='<w:keepNext/><w:keepLines/><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr><w:spacing w:before="280" w:after="120" w:line="240" w:lineRule="auto"/><w:outlineLvl w:val="1"/>',
                    rpr=RAJ + f'<w:b/><w:bCs/><w:caps/><w:color w:val="{P["text"]}"/><w:spacing w:val="8"/><w:sz w:val="30"/><w:szCs w:val="30"/>'))
    s.append(pstyle('Ttulo3', 'heading 3', nxt='Normal', ui=9,
                    ppr='<w:keepNext/><w:keepLines/><w:numPr><w:ilvl w:val="2"/><w:numId w:val="1"/></w:numPr><w:spacing w:before="200" w:after="80" w:line="240" w:lineRule="auto"/><w:outlineLvl w:val="2"/>',
                    rpr=RAJM + f'<w:color w:val="{P["red2"]}"/><w:spacing w:val="10"/><w:sz w:val="26"/><w:szCs w:val="26"/>'))
    # Sobretítulo
    s.append(pstyle('Sobrettulo', 'Sobretítulo', nxt='Normal', custom=True,
                    ppr='<w:keepNext/><w:spacing w:before="0" w:after="60" w:line="240" w:lineRule="auto"/>',
                    rpr=RAJM + f'<w:caps/><w:color w:val="{P["red2"]}"/><w:spacing w:val="56"/><w:sz w:val="20"/><w:szCs w:val="20"/>'))
    # Lista con viñetas / numerada
    s.append(pstyle('Prrafodelista', 'List Paragraph', ui=34,
                    ppr='<w:numPr><w:numId w:val="2"/></w:numPr><w:spacing w:after="80"/><w:contextualSpacing w:val="0"/>'))
    s.append(pstyle('Listanumerada', 'Lista numerada', custom=True, based='Prrafodelista',
                    ppr='<w:numPr><w:numId w:val="3"/></w:numPr>'))
    # Cita / Nota
    s.append(pstyle('Cita', 'Quote', nxt='Normal', ui=29,
                    ppr=f'<w:pBdr><w:left w:val="single" w:sz="24" w:space="10" w:color="{P["red"]}"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="{P["pearl"]}"/><w:spacing w:before="160" w:after="200"/><w:ind w:left="284" w:right="284"/>',
                    rpr=f'<w:i/><w:iCs/><w:color w:val="{P["graytext"]}"/>'))
    s.append(pstyle('Nota', 'Nota', nxt='Normal', custom=True,
                    ppr=f'<w:pBdr><w:top {border()}/><w:left {border()}/><w:bottom {border()}/><w:right {border()}/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="{P["pearl"]}"/><w:spacing w:before="120" w:after="200" w:line="276" w:lineRule="auto"/><w:ind w:left="170" w:right="170"/>',
                    rpr='<w:sz w:val="18"/><w:szCs w:val="18"/>'))
    s.append(pstyle('Piedefigura', 'caption', nxt='Normal', ui=35,
                    ppr='<w:spacing w:before="60" w:after="240" w:line="240" w:lineRule="auto"/><w:jc w:val="center"/>',
                    rpr=RAJM + f'<w:caps/><w:color w:val="{P["graytext"]}"/><w:spacing w:val="20"/><w:sz w:val="17"/><w:szCs w:val="17"/>'))
    s.append(pstyle('Figura', 'Figura', custom=True, ppr='<w:keepNext/><w:spacing w:before="120" w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="center"/>'))
    s.append(pstyle('Textodetabla', 'Texto de tabla', custom=True, ppr='<w:spacing w:before="0" w:after="0" w:line="252" w:lineRule="auto"/>',
                    rpr='<w:sz w:val="18"/><w:szCs w:val="18"/>'))
    s.append(pstyle('Tablaencabezado', 'Tabla encabezado', custom=True, based='Textodetabla',
                    rpr=RAJ + '<w:b/><w:bCs/><w:caps/><w:color w:val="FFFFFF"/><w:spacing w:val="20"/><w:sz w:val="19"/><w:szCs w:val="19"/>'))
    # Encabezado / pie
    s.append(pstyle('Encabezado', 'header', ui=99, q=False,
                    ppr='<w:tabs><w:tab w:val="center" w:pos="4252"/><w:tab w:val="right" w:pos="8505"/></w:tabs><w:spacing w:after="0" w:line="240" w:lineRule="auto"/>',
                    rpr='<w:sz w:val="16"/><w:szCs w:val="16"/>'))
    s.append(pstyle('Piedepgina', 'footer', ui=99, q=False,
                    ppr='<w:tabs><w:tab w:val="center" w:pos="4252"/><w:tab w:val="right" w:pos="8505"/></w:tabs><w:spacing w:after="0" w:line="240" w:lineRule="auto"/>',
                    rpr=f'<w:color w:val="{P["graytext"]}"/><w:sz w:val="16"/><w:szCs w:val="16"/>'))
    # Índice
    s.append(pstyle('TtuloTDC', 'TOC Heading', nxt='Normal', ui=39,
                    ppr='<w:keepNext/><w:spacing w:before="0" w:after="240" w:line="240" w:lineRule="auto"/>',
                    rpr=RAJ + f'<w:b/><w:bCs/><w:caps/><w:color w:val="{P["text"]}"/><w:spacing w:val="10"/><w:sz w:val="56"/><w:szCs w:val="56"/>'))
    s.append(pstyle('TDC1', 'toc 1', nxt='Normal', ui=39, q=False,
                    ppr='<w:tabs><w:tab w:val="left" w:pos="480"/><w:tab w:val="right" w:leader="dot" w:pos="8505"/></w:tabs><w:spacing w:before="100" w:after="20" w:line="240" w:lineRule="auto"/>',
                    rpr=RAJ + '<w:b/><w:bCs/><w:caps/><w:spacing w:val="10"/><w:sz w:val="24"/><w:szCs w:val="24"/>'))
    s.append(pstyle('TDC2', 'toc 2', nxt='Normal', ui=39, q=False,
                    ppr='<w:tabs><w:tab w:val="left" w:pos="1000"/><w:tab w:val="right" w:leader="dot" w:pos="8505"/></w:tabs><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:left="480"/>'))
    s.append(pstyle('TDC3', 'toc 3', nxt='Normal', ui=39, q=False,
                    ppr='<w:tabs><w:tab w:val="left" w:pos="1600"/><w:tab w:val="right" w:leader="dot" w:pos="8505"/></w:tabs><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:left="1000"/>',
                    rpr='<w:sz w:val="18"/><w:szCs w:val="18"/>'))
    # Caracteres
    s.append(f'<w:style w:type="character" w:styleId="Hipervnculo"><w:name w:val="Hyperlink"/><w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:rPr><w:color w:val="{P["red2"]}"/><w:u w:val="single"/></w:rPr></w:style>')
    s.append(f'<w:style w:type="character" w:customStyle="1" w:styleId="Cdigo"><w:name w:val="Código"/><w:qFormat/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:color w:val="{P["red2"]}"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>')
    s.append(f'<w:style w:type="character" w:customStyle="1" w:styleId="Acento"><w:name w:val="Acento rojo"/><w:qFormat/><w:rPr><w:color w:val="{P["red2"]}"/></w:rPr></w:style>')
    s.append(f'<w:style w:type="character" w:styleId="Textodemarcadordeposicin"><w:name w:val="Placeholder Text"/><w:uiPriority w:val="99"/><w:semiHidden/><w:rPr><w:color w:val="{P["grayoff"]}"/></w:rPr></w:style>')
    s.append(f'<w:style w:type="character" w:styleId="Textoennegrita"><w:name w:val="Strong"/><w:uiPriority w:val="22"/><w:qFormat/><w:rPr><w:b/><w:bCs/></w:rPr></w:style>')
    # Tablas
    s.append(f'<w:style w:type="table" w:customStyle="1" w:styleId="TablaOmniGuard"><w:name w:val="Tabla OmniGuard"/><w:basedOn w:val="Tablanormal"/><w:uiPriority w:val="59"/><w:qFormat/>'
             f'<w:pPr><w:spacing w:after="0" w:line="252" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr>'
             f'<w:tblPr><w:tblStyleRowBandSize w:val="1"/><w:tblBorders><w:top {border()}/><w:bottom {border()}/><w:insideH {border()}/></w:tblBorders>'
             f'<w:tblCellMar><w:top w:w="70" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="70" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>'
             f'<w:tblStylePr w:type="firstRow"><w:rPr>{RAJ}<w:b/><w:bCs/><w:caps/><w:color w:val="FFFFFF"/><w:spacing w:val="20"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr>'
             f'<w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="{P["black"]}"/></w:tcPr></w:tblStylePr>'
             f'<w:tblStylePr w:type="band2Horz"><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="{P["pearl"]}"/></w:tcPr></w:tblStylePr>'
             f'<w:tblStylePr w:type="firstCol"><w:rPr><w:b/><w:bCs/></w:rPr></w:tblStylePr></w:style>')
    s.append('<w:style w:type="table" w:styleId="Tablaconcuadrcula"><w:name w:val="Table Grid"/><w:basedOn w:val="Tablanormal"/><w:uiPriority w:val="39"/>'
             '<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/></w:tblBorders></w:tblPr></w:style>')
    s.append('</w:styles>')
    return ''.join(s)

# ---------------------------------------------------------------- numeración
def numbering_xml():
    lv = lambda i, fmt, txt, ind, hang, ppr_style='', rpr='': (
        f'<w:lvl w:ilvl="{i}"><w:start w:val="1"/><w:numFmt w:val="{fmt}"/>{ppr_style}<w:lvlText w:val="{txt}"/><w:lvlJc w:val="left"/>'
        f'<w:pPr><w:ind w:left="{ind}" w:hanging="{hang}"/></w:pPr>{("<w:rPr>"+rpr+"</w:rPr>") if rpr else ""}</w:lvl>')
    x = [XMLH, f'<w:numbering {NS}>']
    # 0: títulos multinivel
    x.append('<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="multilevel"/>'
             + lv(0, 'decimal', '%1.', 567, 567, '<w:pStyle w:val="Ttulo1"/>')
             + lv(1, 'decimal', '%1.%2', 709, 709, '<w:pStyle w:val="Ttulo2"/>')
             + lv(2, 'decimal', '%1.%2.%3', 851, 851, '<w:pStyle w:val="Ttulo3"/>')
             + ''.join(lv(i, 'decimal', '.'.join(f'%{k+1}' for k in range(i + 1)), 1000 + 100 * i, 1000 + 100 * i) for i in range(3, 9))
             + '</w:abstractNum>')
    # 1: viñetas
    bl = ['▪', '–', '▪']
    x.append('<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>'
             + ''.join(lv(i, 'bullet', bl[i % 3], 425 + 425 * i, 283, '',
                          f'<w:rFonts w:ascii="Segoe UI" w:hAnsi="Segoe UI" w:cs="Segoe UI"/><w:color w:val="{PAL["red"]}"/>') for i in range(9))
             + '</w:abstractNum>')
    # 2: numerada
    x.append('<w:abstractNum w:abstractNumId="2"><w:multiLevelType w:val="hybridMultilevel"/>'
             + ''.join(lv(i, ['decimal', 'lowerLetter', 'lowerRoman'][i % 3], f'%{i+1}.', 425 + 425 * i, 340, '',
                          f'<w:b/><w:color w:val="{PAL["red2"]}"/>') for i in range(9))
             + '</w:abstractNum>')
    x.append('<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="2"/></w:num>')
    x.append('</w:numbering>')
    return ''.join(x)

def settings_xml(is_template=False):
    return (XMLH + f'<w:settings {NS}><w:zoom w:percent="100"/><w:embedTrueTypeFonts/>'
            '<w:defaultTabStop w:val="709"/><w:hyphenationZone w:val="425"/><w:characterSpacingControl w:val="doNotCompress"/>'
            '<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>'
            '<w:compatSetting w:name="overrideTableStyleFontSizeAndJustification" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/>'
            '<w:compatSetting w:name="enableOpenTypeFeatures" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/>'
            '<w:compatSetting w:name="doNotFlipMirrorIndents" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/></w:compat>'
            '<w:themeFontLang w:val="es-AR"/><w:decimalSymbol w:val=","/><w:listSeparator w:val=";"/></w:settings>')

def font_table_xml(embeds):
    """embeds: {familia: {'Regular': (rid, key), 'Bold': (rid, key)}}"""
    x = [XMLH, f'<w:fonts {NS}>']
    for name, alt, fam, emb in [
        ('Segoe UI', 'Arial', 'swiss', {}), ('Rajdhani', 'Segoe UI', 'swiss', embeds.get('Rajdhani', {})),
        ('Rajdhani Medium', 'Segoe UI', 'swiss', embeds.get('Rajdhani Medium', {})), ('Consolas', 'Courier New', 'modern', {}),
        ('Arial', None, 'swiss', {})]:
        x.append(f'<w:font w:name="{name}">' + (f'<w:altName w:val="{alt}"/>' if alt else '') + f'<w:charset w:val="00"/><w:family w:val="{fam}"/><w:pitch w:val="variable"/>')
        for k, tag in (('Regular', 'embedRegular'), ('Bold', 'embedBold')):
            if k in emb:
                x.append(f'<w:{tag} r:id="{emb[k][0]}" w:fontKey="{emb[k][1]}"/>')
        x.append('</w:font>')
    x.append('</w:fonts>')
    return ''.join(x)

# ---------------------------------------------------------------- helpers de contenido
class Ctx:
    """Contador de ids de dibujo y gestor de relaciones de imágenes para una parte."""
    def __init__(self, pkg, part):
        self.pkg, self.part, self.n = pkg, part, 0
        self.imgs = {}
        self.rid = 0
    def image(self, path):
        if path in self.imgs:
            return self.imgs[path]
        base = os.path.basename(path)
        name = 'word/media/' + base
        if name not in self.pkg.parts:
            self.pkg.add(name, open(path, 'rb').read())
        self.rid += 1
        rid = f'rId{100 + self.rid}'
        self.pkg.rel(self.part, rid, RT + 'image', 'media/' + base)
        self.imgs[path] = rid
        return rid
    def did(self):
        self.n += 1
        return self.n

def run(text, rpr='', raw=False):
    t = text if raw else esc(text)
    return f'<w:r>{("<w:rPr>"+rpr+"</w:rPr>") if rpr else ""}<w:t xml:space="preserve">{t}</w:t></w:r>'

def inline(text, base_rpr=''):
    """Marcado mínimo: **negrita**, *cursiva*, `código`, {{rojo}}."""
    import re
    out = []
    for tok in re.split(r'(\*\*.+?\*\*|\*.+?\*|`.+?`|\{\{.+?\}\})', text):
        if not tok: continue
        if tok.startswith('**'): out.append(run(tok[2:-2], base_rpr + '<w:b/><w:bCs/>'))
        elif tok.startswith('`'): out.append(run(tok[1:-1], '<w:rStyle w:val="Cdigo"/>'))
        elif tok.startswith('{{'): out.append(run(tok[2:-2], base_rpr + '<w:rStyle w:val="Acento"/>'))
        elif tok.startswith('*'): out.append(run(tok[1:-1], base_rpr + '<w:i/><w:iCs/>'))
        else: out.append(run(tok, base_rpr))
    return ''.join(out)

def para(text='', style=None, ppr='', rpr='', raw_runs=None):
    pp = (f'<w:pStyle w:val="{style}"/>' if style else '') + ppr
    body = raw_runs if raw_runs is not None else inline(text, rpr)
    return f'<w:p>{("<w:pPr>"+pp+"</w:pPr>") if pp else ""}{body}</w:p>'

HEADINGS = []
def h(level, text, page_break=False):
    bm = f'_Toc9{len(HEADINGS)+1:06d}'
    HEADINGS.append((level, text, bm))
    n = len(HEADINGS)
    return (f'<w:p><w:pPr><w:pStyle w:val="Ttulo{level}"/>{"<w:pageBreakBefore/>" if page_break else ""}</w:pPr>'
            f'<w:bookmarkStart w:id="{n}" w:name="{bm}"/>{inline(text)}<w:bookmarkEnd w:id="{n}"/></w:p>')

def pagebreak():
    return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'

def bullets(items, style='Prrafodelista'):
    return ''.join(para(i, style) for i in items)

def drawing_inline(ctx, path, width_emu, descr, height_emu=None):
    w, hh = img_size(path)
    if height_emu is None:
        height_emu = int(width_emu * hh / w)
    rid = ctx.image(path); i = ctx.did()
    return (f'<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="{width_emu}" cy="{height_emu}"/>'
            f'<wp:docPr id="{i}" name="Imagen {i}" descr="{esc(descr)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>'
            f'<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="{i}" name="{os.path.basename(path)}" descr="{esc(descr)}"/><pic:cNvPicPr/></pic:nvPicPr>'
            f'<pic:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
            f'<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{width_emu}" cy="{height_emu}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>')

def drawing_anchor_page(ctx, path, x_emu, y_emu, w_emu, h_emu, descr, behind=True, z=251658240):
    rid = ctx.image(path); i = ctx.did()
    return (f'<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="{z}" behindDoc="{1 if behind else 0}" locked="0" layoutInCell="1" allowOverlap="1">'
            f'<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>{x_emu}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>{y_emu}</wp:posOffset></wp:positionV>'
            f'<wp:extent cx="{w_emu}" cy="{h_emu}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="{i}" name="Imagen {i}" descr="{esc(descr)}"/>'
            f'<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>'
            f'<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="{i}" name="{os.path.basename(path)}" descr="{esc(descr)}"/><pic:cNvPicPr/></pic:nvPicPr>'
            f'<pic:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
            f'<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{w_emu}" cy="{h_emu}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>')

def figure(ctx, path, width_mm, caption, descr=None):
    emu = int(width_mm * 36000)
    return (para(style='Figura', raw_runs=drawing_inline(ctx, path, emu, descr or caption))
            + caption_p(caption))

def fig_row(ctx, items, widths):
    """Varias figuras en una fila (tabla sin bordes). items: (ruta, ancho_mm, pie[, descr])."""
    cells = []
    for it, w in zip(items, widths):
        path, mm, cap = it[:3]
        descr = it[3] if len(it) > 3 else cap
        cells.append(tc(para(style='Figura', raw_runs=drawing_inline(ctx, path, int(mm * 36000), descr)) + caption_p(cap), w, valign='top'))
    return table([tr(cells)], widths, style='Tablanormal', look='0000') + para('', ppr='<w:spacing w:after="60"/>')

def caption_p(text):
    fld = lambda instr, res: ('<w:r><w:fldChar w:fldCharType="begin"/></w:r>'
                              f'<w:r><w:instrText xml:space="preserve"> {instr} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>'
                              f'<w:r><w:t>{res}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>')
    return para(style='Piedefigura', raw_runs=run('Figura ') + fld('SEQ Figura \\* ARABIC', '1') + run(': ' + text))

# SDT: control de contenido de texto, opcionalmente enlazado a propiedades del documento
CORE = '{6C3C8BC8-F283-45AE-878A-BAB7291924A1}'
_sid = [1000]
def sdt_run(alias, value, bind=None, rpr='', placeholder=False):
    _sid[0] += 1
    db = ''
    if bind:
        db = (f'<w:dataBinding w:prefixMappings="xmlns:ns0=\'http://purl.org/dc/elements/1.1/\' xmlns:ns1=\'http://schemas.openxmlformats.org/package/2006/metadata/core-properties\'" '
              f'w:xpath="/ns1:coreProperties[1]/ns0:{bind}[1]" w:storeItemID="{CORE}"/>')
    ph = '<w:showingPlcHdr/>' if placeholder else ''
    r = (rpr + ('<w:rStyle w:val="Textodemarcadordeposicin"/>' if placeholder else ''))
    return (f'<w:sdt><w:sdtPr><w:alias w:val="{esc(alias)}"/><w:tag w:val="{esc(alias)}"/><w:id w:val="{_sid[0]}"/>{ph}{db}<w:text/></w:sdtPr>'
            f'<w:sdtContent>{run(value, r)}</w:sdtContent></w:sdt>')

def field(instr, result, rpr=''):
    rp = f'<w:rPr>{rpr}</w:rPr>' if rpr else ''
    return (f'<w:r>{rp}<w:fldChar w:fldCharType="begin"/></w:r><w:r>{rp}<w:instrText xml:space="preserve"> {instr} </w:instrText></w:r>'
            f'<w:r>{rp}<w:fldChar w:fldCharType="separate"/></w:r><w:r>{rp}<w:t>{result}</w:t></w:r><w:r>{rp}<w:fldChar w:fldCharType="end"/></w:r>')

# ---------------------------------------------------------------- tablas
def tc(content, w, fill=None, vmerge=None, span=None, borders='', valign='center', mar=''):
    pr = f'<w:tcW w:w="{w}" w:type="dxa"/>'
    if span: pr += f'<w:gridSpan w:val="{span}"/>'
    if vmerge == 'restart': pr += '<w:vMerge w:val="restart"/>'
    elif vmerge == 'cont': pr += '<w:vMerge/>'
    if borders: pr += f'<w:tcBorders>{borders}</w:tcBorders>'
    if fill: pr += f'<w:shd w:val="clear" w:color="auto" w:fill="{fill}"/>'
    if mar: pr += f'<w:tcMar>{mar}</w:tcMar>'
    pr += f'<w:vAlign w:val="{valign}"/>'
    return f'<w:tc><w:tcPr>{pr}</w:tcPr>{content}</w:tc>'

def tr(cells, height=None, header=False, cant_split=True):
    pr = ''
    if cant_split: pr += '<w:cantSplit/>'
    if height: pr += f'<w:trHeight w:val="{height}"/>'
    if header: pr += '<w:tblHeader/>'
    return f'<w:tr>{("<w:trPr>"+pr+"</w:trPr>") if pr else ""}{"".join(cells)}</w:tr>'

def table(rows, widths, style='TablaOmniGuard', look='04A0', extra_pr=''):
    tw = sum(widths)
    grid = ''.join(f'<w:gridCol w:w="{w}"/>' for w in widths)
    return (f'<w:tbl><w:tblPr><w:tblStyle w:val="{style}"/><w:tblW w:w="{tw}" w:type="dxa"/>{extra_pr}<w:tblLayout w:type="fixed"/>'
            f'<w:tblLook w:val="{look}" w:firstRow="{1 if int(look,16)&0x20 else 0}" w:lastRow="0" w:firstColumn="{1 if int(look,16)&0x80 else 0}" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>'
            f'<w:tblGrid>{grid}</w:tblGrid>{"".join(rows)}</w:tbl>')

def cell_p(text, style='Textodetabla', ppr='', rpr=''):
    return para(text, style, ppr, rpr)

def simple_table(header, rows, widths, hdr_style='Tablaencabezado'):
    """header: lista de textos; rows: lista de listas de textos (admite marcado inline)."""
    out = [tr([tc(cell_p(t, hdr_style), w) for t, w in zip(header, widths)], header=True)] if header else []
    for k, r in enumerate(rows):
        kn = '<w:keepNext/>' if k < len(rows) - 1 else ''
        out.append(tr([tc(cell_p(t, ppr=kn), w) for t, w in zip(r, widths)]))
    return table(out, widths, look='04A0' if header else '0480') + para('', ppr='<w:spacing w:after="120"/>')

TEXT_W = 8505  # ancho útil en twips (márgenes de 30 mm)

# ---------------------------------------------------------------- encabezado y pie del documento
def header_xml(ctx, title, doc_date, code):
    P = PAL
    logo = os.path.join(LOGOS, 'horizontal-claro-2048.png')
    hl = 340  # alto de fila
    dot = lambda pos: f'<w:{pos} w:val="dotted" w:sz="4" w:space="0" w:color="{P["grayoff"]}"/>'
    w1, w2 = 4300, 4205
    logo_p = para(style='Encabezado', ppr='<w:jc w:val="left"/>', raw_runs=drawing_inline(ctx, logo, int(46 * 36000), 'Logo OmniGuard'))
    c_logo = tc(logo_p, w1, vmerge='restart', valign='center')
    title_p = para(style='Encabezado', ppr='<w:ind w:left="170"/>',
                   raw_runs=sdt_run('Título', title, 'title', RAJ + '<w:b/><w:bCs/><w:caps/><w:color w:val="FFFFFF"/><w:spacing w:val="20"/><w:sz w:val="19"/><w:szCs w:val="19"/>'))
    gray = f'<w:color w:val="{P["graytext"]}"/>'
    r1 = tr([c_logo, tc(title_p, w2, fill=P['black'], borders=dot('bottom'))], height=hl)
    date_p = para(style='Encabezado', ppr='<w:ind w:left="170"/>',
                  raw_runs=run('FECHA: ', RAJM + gray + '<w:caps/><w:spacing w:val="10"/><w:sz w:val="17"/>') + run(doc_date, gray + '<w:sz w:val="17"/>'))
    r2 = tr([tc(para(style='Encabezado'), w1, vmerge='cont'), tc(date_p, w2, borders=dot('top') + dot('bottom'))], height=283)
    code_p = para(style='Encabezado', ppr='<w:ind w:left="170"/>',
                  raw_runs=run('CÓDIGO: ', RAJM + gray + '<w:caps/><w:spacing w:val="10"/><w:sz w:val="17"/>') + run(code, gray + '<w:sz w:val="17"/>'))
    r3 = tr([tc(para(style='Encabezado'), w1, vmerge='cont'), tc(code_p, w2, borders=dot('top') + dot('bottom'))], height=283)
    tbl = (f'<w:tbl><w:tblPr><w:tblW w:w="{w1+w2}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>'
           f'<w:tblLook w:val="0000"/></w:tblPr><w:tblGrid><w:gridCol w:w="{w1}"/><w:gridCol w:w="{w2}"/></w:tblGrid>{r1}{r2}{r3}</w:tbl>')
    return XMLH + f'<w:hdr {NS}>{tbl}{para(style="Encabezado", ppr="<w:spacing w:after=\"0\"/>")}</w:hdr>'

def footer_xml(ctx, title):
    P = PAL
    gray = f'<w:color w:val="{P["graytext"]}"/>'
    t = sdt_run('Título', title, 'title', RAJM + '<w:caps/><w:spacing w:val="20"/>' + gray + '<w:sz w:val="17"/>')
    pg = (run('PÁGINA ', RAJM + '<w:caps/><w:spacing w:val="20"/>' + gray + '<w:sz w:val="17"/>')
          + field('PAGE', '1', RAJM + gray + '<w:sz w:val="17"/>') + run(' DE ', RAJM + '<w:spacing w:val="20"/>' + gray + '<w:sz w:val="17"/>')
          + field('NUMPAGES', '1', RAJM + gray + '<w:sz w:val="17"/>'))
    p = para(style='Piedepgina', ppr=f'<w:pBdr><w:top w:val="single" w:sz="6" w:space="6" w:color="{P["red"]}"/></w:pBdr><w:tabs><w:tab w:val="clear" w:pos="4252"/><w:tab w:val="right" w:pos="8505"/></w:tabs>',
             raw_runs=t + '<w:r><w:tab/></w:r>' + pg)
    return XMLH + f'<w:ftr {NS}>{p}</w:ftr>'
