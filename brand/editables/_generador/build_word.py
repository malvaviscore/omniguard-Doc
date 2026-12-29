# -*- coding: utf-8 -*-
"""Genera OmniGuard-Plantilla.dotx, OmniGuard-Manual-de-Marca.docx y OmniGuard-Hoja-Membretada.dotx."""
import os, sys, datetime
from PIL import Image, ImageDraw
from common import *
from word_parts import *

OUT = os.path.join(OUT_EDIT, 'word')
MOSAIC = os.path.join(ASSETS, 'cover-mosaic-a4-300dpi.png')
CT_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'
CT_DOTX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml'
MM = 36000

def crop(n): return os.path.join(CROPS, n + '.png')
def logo(n): return os.path.join(LOGOS, n + '.png')

# ------------------------------------------------------------ piezas de portada / índice / control
def cover(ctx, title, kicker, subtitle):
    """Imagen mosaico a página completa + bloque blanco (cuadro de texto editable) de 2 x 1,5 mosaicos."""
    bg = drawing_anchor_page(ctx, MOSAIC, 0, 0, 210 * MM, 297 * MM, 'Portada mosaico OmniGuard: patrones de circuito, puntos y líneas, escudo, cámara y logo', behind=True)
    bw, bh, by = 140 * MM, int(89.1 * MM), int(59.4 * MM)
    i = ctx.did()
    red = PAL['red2']
    content = (
        para(style='Sobrettulo', raw_runs=run(kicker), ppr='<w:spacing w:before="0" w:after="160"/>')
        + para(style='Ttulo', raw_runs=sdt_run('Título', title, 'title'))
        + para(style='Subttulo', raw_runs=run(subtitle), ppr=f'<w:pBdr><w:top w:val="single" w:sz="24" w:space="12" w:color="{PAL["red"]}"/></w:pBdr><w:spacing w:before="240" w:after="0"/>'))
    box = (f'<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="251660288" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">'
           f'<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>{by}</wp:posOffset></wp:positionV>'
           f'<wp:extent cx="{bw}" cy="{bh}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="{i}" name="Título de portada" descr="Bloque blanco con el título del documento (texto editable)"/><wp:cNvGraphicFramePr/>'
           f'<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/>'
           f'<wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{bw}" cy="{bh}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln><a:noFill/></a:ln></wps:spPr>'
           f'<wps:txbx><w:txbxContent>{content}</w:txbxContent></wps:txbx>'
           f'<wps:bodyPr rot="0" vert="horz" wrap="square" lIns="612000" tIns="108000" rIns="360000" bIns="108000" anchor="ctr" anchorCtr="0"><a:noAutofit/></wps:bodyPr></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice></mc:AlternateContent></w:r>')
    p = para(ppr='<w:spacing w:after="0"/>', raw_runs=bg + box + '<w:r><w:br w:type="page"/></w:r>')
    return ('<w:sdt><w:sdtPr><w:id w:val="-633716849"/><w:docPartObj><w:docPartGallery w:val="Cover Pages"/><w:docPartUnique/></w:docPartObj></w:sdtPr>'
            f'<w:sdtContent>{p}</w:sdtContent></w:sdt>')

def toc_page():
    return para('Índice', 'TtuloTDC', '<w:pageBreakBefore/>') + '@@TOC@@'

def build_toc(headings, data):
    """Entradas del índice generadas (como las crea Word) con números de página medidos por COM; F9 las regenera."""
    begin = ('<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h \\z \\u </w:instrText></w:r>'
             '<w:r><w:fldChar w:fldCharType="separate"/></w:r>')
    end = '<w:r><w:fldChar w:fldCharType="end"/></w:r>'
    if not data or len(data) != len(headings):
        return ('<w:p><w:pPr><w:pStyle w:val="TDC1"/></w:pPr>' + begin +
                '<w:r><w:t>Hacé clic derecho sobre el índice y elegí «Actualizar campo» (o presioná F9) para generarlo.</w:t></w:r>' + end + '</w:p>')
    ps = []
    for i, ((lvl, text, bm), d) in enumerate(zip(headings, data)):
        pre = begin if i == 0 else ''
        plain = text.replace('**', '').replace('`', '').replace('{{', '').replace('}}', '')
        link = (f'<w:hyperlink w:anchor="{bm}" w:history="1"><w:r><w:rPr><w:noProof/></w:rPr><w:t>{esc(d["num"])}</w:t></w:r><w:r><w:rPr><w:noProof/></w:rPr><w:tab/></w:r>'
                f'<w:r><w:rPr><w:noProof/></w:rPr><w:t>{esc(plain)}</w:t></w:r><w:r><w:rPr><w:noProof/><w:webHidden/></w:rPr><w:tab/></w:r>'
                f'<w:r><w:rPr><w:noProof/><w:webHidden/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:noProof/><w:webHidden/></w:rPr><w:instrText xml:space="preserve"> PAGEREF {bm} \\h </w:instrText></w:r>'
                f'<w:r><w:rPr><w:noProof/><w:webHidden/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:noProof/><w:webHidden/></w:rPr><w:t>{d["page"]}</w:t></w:r>'
                f'<w:r><w:rPr><w:noProof/><w:webHidden/></w:rPr><w:fldChar w:fldCharType="end"/></w:r></w:hyperlink>')
        ps.append(f'<w:p><w:pPr><w:pStyle w:val="TDC{lvl}"/></w:pPr>{pre}{link}</w:p>')
    ps.append(f'<w:p>{end}</w:p>')
    return ''.join(ps)

NOTICE = ('La presente documentación es propiedad de OmniGuard y tiene carácter confidencial. No podrá reproducirse, almacenarse ni transmitirse, '
          'total o parcialmente, por ningún medio, ni cederse a terceros sin la autorización previa y por escrito de OmniGuard. '
          'El incumplimiento de estas limitaciones será perseguido conforme a la ley.')

def control_doc(title, date, author, desc, version, template=False):
    lab = lambda t: para(style='Textodetabla', ppr='<w:jc w:val="right"/>', raw_runs=run(t + ':', RAJM + f'<w:caps/><w:color w:val="{PAL["graytext"]}"/><w:spacing w:val="20"/><w:sz w:val="19"/>'))
    val = lambda rr: para(style='Textodetabla', raw_runs=rr)
    plc = lambda a, v: sdt_run(a, v, None, '', placeholder=True)
    rows = [('NOMBRE DEL DOCUMENTO', sdt_run('Título', title, 'title')),
            ('FECHA', plc('Fecha', date) if template else run(date)),
            ('AUTOR', sdt_run('Autor', author, 'creator') if not template else sdt_run('Autor', author, 'creator')),
            ('DESCRIPCIÓN', plc('Descripción', desc) if template else run(desc)),
            ('VERSIONES', plc('Versión', version) if template else run(version))]
    w1, w2 = 3500, 5005
    trs = []
    for k, (l, v) in enumerate(rows):
        b = f'<w:bottom w:val="single" w:sz="4" w:space="0" w:color="{PAL["rule"]}"/>'
        trs.append(tr([tc(lab(l), w1, borders=b), tc(val(v), w2, borders=b)], height=420))
    t1 = (f'<w:tbl><w:tblPr><w:tblW w:w="{w1+w2}" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="{PAL["rule"]}"/></w:tblBorders>'
          f'<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="0000"/></w:tblPr>'
          f'<w:tblGrid><w:gridCol w:w="{w1}"/><w:gridCol w:w="{w2}"/></w:tblGrid>{"".join(trs)}</w:tbl>')
    bd = (f'<w:left w:val="single" w:sz="36" w:space="0" w:color="{PAL["red"]}"/><w:right w:val="single" w:sz="36" w:space="0" w:color="{PAL["red"]}"/>')
    mar = '<w:left w:w="255" w:type="dxa"/><w:right w:w="255" w:type="dxa"/>'
    t2 = table([tr([tc(para(NOTICE, 'Textodetabla', '<w:spacing w:before="120" w:after="120" w:line="276" w:lineRule="auto"/><w:jc w:val="both"/>'), TEXT_W, borders=bd, mar=mar)])],
               [TEXT_W], style='Tablanormal', look='0000')
    return h(1, 'Control de documento', page_break=True) + para('', ppr='<w:spacing w:after="120"/>') + t1 + para('', ppr='<w:spacing w:after="360"/>') + t2

def sect_pr(hdr_rid, ftr_rid, top=1417, bottom=1417, left=1701, right=1701, hdr=567, ftr=720, title_pg=True):
    return (f'<w:sectPr><w:headerReference w:type="default" r:id="{hdr_rid}"/><w:footerReference w:type="default" r:id="{ftr_rid}"/>'
            f'<w:pgSz w:w="11906" w:h="16838" w:code="9"/><w:pgMar w:top="{top}" w:right="{right}" w:bottom="{bottom}" w:left="{left}" w:header="{hdr}" w:footer="{ftr}" w:gutter="0"/>'
            f'<w:cols w:space="720"/>{"<w:titlePg/>" if title_pg else ""}<w:docGrid w:linePitch="360"/></w:sectPr>')

def core_xml(title, subject, creator, desc, keywords=''):
    now = '2026-12-09T09:00:00Z'
    return (XMLH + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" '
            'xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
            f'<dc:title>{esc(title)}</dc:title><dc:subject>{esc(subject)}</dc:subject><dc:creator>{esc(creator)}</dc:creator><cp:keywords>{esc(keywords)}</cp:keywords>'
            f'<dc:description>{esc(desc)}</dc:description><cp:lastModifiedBy>{esc(creator)}</cp:lastModifiedBy>'
            f'<dcterms:created xsi:type="dcterms:W3CDTF">{now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">{now}</dcterms:modified></cp:coreProperties>')

def app_xml():
    return (XMLH + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">'
            '<Application>Microsoft Office Word</Application><Company>OmniGuard</Company><AppVersion>16.0000</AppVersion></Properties>')

def assemble(path, body, *, template, title, subject, creator, desc, doc_date, code, hdr=True, extra=None,
             margins=None, header_override=None, footer_override=None, title_pg=True, keywords=''):
    pkg = Pkg()
    mainct = CT_DOTX if template else CT_DOCX
    ctx = Ctx(pkg, 'word/document.xml')
    HEADINGS.clear()
    body_xml = body(ctx)
    import json
    tj = os.path.join(HERE, 'toc_' + os.path.basename(path) + '.json')
    body_xml = body_xml.replace('@@TOC@@', build_toc(list(HEADINGS), json.load(open(tj, encoding='utf8')) if os.path.exists(tj) else None))
    hctx = Ctx(pkg, 'word/header1.xml'); hctx.rid = 50
    fctx = Ctx(pkg, 'word/footer1.xml'); fctx.rid = 60
    hx = header_override(hctx) if header_override else header_xml(hctx, title, doc_date, code)
    fx = footer_override(fctx) if footer_override else footer_xml(fctx, title)
    m = margins or {}
    sect = sect_pr('rIdH1', 'rIdF1', title_pg=title_pg, **m)
    doc = XMLH + f'<w:document {NS}><w:body>{body_xml}{sect}</w:body></w:document>'
    pkg.add('word/document.xml', doc, mainct)
    pkg.add('word/styles.xml', styles_xml(), 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml')
    pkg.add('word/numbering.xml', numbering_xml(), 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml')
    pkg.add('word/settings.xml', settings_xml(template), 'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml')
    pkg.add('word/theme/theme1.xml', theme_xml(), 'application/vnd.openxmlformats-officedocument.theme+xml')
    pkg.add('word/header1.xml', hx, 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml')
    pkg.add('word/footer1.xml', fx, 'application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml')
    # fuentes incrustadas (Rajdhani, OFL) para que el documento se vea bien sin instalarla
    embeds = {}; n = 0
    for fam, files in (('Rajdhani', {'Regular': 'Rajdhani-Regular.ttf', 'Bold': 'Rajdhani-Bold.ttf'}), ('Rajdhani Medium', {'Regular': 'Rajdhani-Medium.ttf'})):
        embeds[fam] = {}
        for style, fn in files.items():
            n += 1; guid = new_guid()
            data = obfuscate_font(open(os.path.join(FONTS, fn), 'rb').read(), guid)
            pkg.add(f'word/fonts/font{n}.odttf', data)
            pkg.rel('word/fontTable.xml', f'rIdFont{n}', RT + 'font', f'fonts/font{n}.odttf')
            embeds[fam][style] = (f'rIdFont{n}', guid)
    pkg.add('word/fontTable.xml', font_table_xml(embeds), 'application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml')
    pkg.add('docProps/core.xml', core_xml(title, subject, creator, desc, keywords), 'application/vnd.openxmlformats-package.core-properties+xml')
    pkg.add('docProps/app.xml', app_xml(), 'application/vnd.openxmlformats-officedocument.extended-properties+xml')
    pkg.rel('', 'rId1', RT + 'officeDocument', 'word/document.xml')
    pkg.rel('', 'rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml')
    pkg.rel('', 'rId3', RT + 'extended-properties', 'docProps/app.xml')
    for rid, t, tg in (('rId1', 'styles', 'styles.xml'), ('rId2', 'numbering', 'numbering.xml'), ('rId3', 'settings', 'settings.xml'),
                       ('rId4', 'theme', 'theme/theme1.xml'), ('rId5', 'fontTable', 'fontTable.xml'),
                       ('rIdH1', 'header', 'header1.xml'), ('rIdF1', 'footer', 'footer1.xml')):
        pkg.rel('word/document.xml', rid, RT + t, tg)
    pkg.save(path)
    return path

# ============================================================ PLANTILLA
def body_template(ctx):
    b = [cover(ctx, '[Nombre del documento]', 'OMNIGUARD · SEGURIDAD ELECTRÓNICA', 'Subtítulo del documento · Versión 1.0'),
         toc_page(),
         control_doc('[Nombre del documento]', '[AAAA-MM-DD]', '[Autor]', '[Descripción breve del documento]', '[1.0]', template=True),
         h(1, 'Introducción', True),
         para('Este documento tiene por objetivo… Reemplazá este texto por el contenido real. El estilo **Normal** usa Segoe UI de 10 pt, color #1A1416, con interlineado de 1,3 y 10 pt de espacio posterior.'),
         h(1, 'Desarrollo'), h(2, 'Subsección de ejemplo'),
         para('Los títulos se numeran solos (Título 1, 2 y 3) y alimentan el índice. Aplicá los estilos desde la galería de estilos; no formatees a mano.'),
         h(3, 'Detalle de tercer nivel'),
         para('Texto de ejemplo con énfasis en **negrita**, *cursiva* y {{acento rojo}}. Código o rutas: `carpeta/archivo.ext`.'),
         para('Lista con viñetas:'),
         bullets(['Primer elemento de la lista.', 'Segundo elemento, con un texto algo más largo que ocupa más de una línea para ver cómo se alinean las líneas siguientes.', 'Tercer elemento.']),
         para('Lista numerada:'),
         bullets(['Paso uno.', 'Paso dos.', 'Paso tres.'], 'Listanumerada'),
         para('Cita o nota destacada: usá el estilo Cita para llamados importantes.', 'Cita'),
         para('Nota: el estilo Nota sirve para aclaraciones breves, en letra más chica y fondo perla.', 'Nota'),
         para('Tabla con el estilo **Tabla OmniGuard** (encabezado negro, filas alternas en blanco perla):'),
         simple_table(['Concepto', 'Descripción', 'Valor'], [['Ejemplo A', 'Descripción de la fila A.', '10'], ['Ejemplo B', 'Descripción de la fila B.', '20'], ['Ejemplo C', 'Descripción de la fila C.', '30']], [2200, 4505, 1800]),
         figure(ctx, logo('horizontal-claro-2048'), 80, 'Pie de figura: texto descriptivo de la imagen', 'Logo horizontal de OmniGuard'),
         h(1, 'Enlaces de interés'), para('https://omniguard.cl')]
    return ''.join(b)

def build_template():
    return assemble(os.path.join(OUT, 'OmniGuard-Plantilla.dotx'), body_template, template=True, title='[Nombre del documento]', subject='[Asunto del documento]',
                    creator='[Autor]', desc='Plantilla de documento OmniGuard', doc_date='[AAAA-MM-DD]', code='[CÓDIGO] R1.0', keywords='OmniGuard; plantilla')

# ============================================================ HOJA MEMBRETADA
def build_letterhead():
    # filete rojo superior (degradé) 210 x 4 mm
    bar = os.path.join(ASSETS, f'filete-{NM_M}.png')
    if not os.path.exists(bar):
        W, H = 2480, 47
        im = Image.new('RGB', (W, H)); d = ImageDraw.Draw(im)
        c0, c1 = tuple(int(PAL['red'][i:i+2], 16) for i in (0, 2, 4)), tuple(int(PAL['red2'][i:i+2], 16) for i in (0, 2, 4))
        for x in range(W):
            t = x / (W - 1); d.line([(x, 0), (x, H)], fill=tuple(int(c0[i] + (c1[i] - c0[i]) * t) for i in range(3)))
        im.save(bar)
    def body(ctx):
        anchor = drawing_anchor_page(ctx, bar, 0, 0, 210 * MM, 4 * MM, 'Filete rojo superior', behind=True)
        g = f'<w:color w:val="{PAL["graytext"]}"/>'
        b = [para(style='Normal', ppr='<w:spacing w:after="0"/>', raw_runs=anchor),
             para('Ciudad, 00 de mes de 0000', ppr='<w:spacing w:before="0" w:after="480"/>', rpr=g),
             para('**Nombre del destinatario**', ppr='<w:spacing w:after="0"/>'), para('Empresa / Institución', ppr='<w:spacing w:after="0"/>'), para('Dirección', ppr='<w:spacing w:after="480"/>'),
             para('Asunto de la {{comunicación}}', 'Ttulo2', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="0"/></w:numPr><w:spacing w:before="0" w:after="200"/>'),
             para('Estimado/a:'),
             para('Aquí va el cuerpo de la carta. Este texto es de ejemplo y se reemplaza por el contenido real. Usá la tipografía Segoe UI (o Arial como alternativa) a 10 pt con interlineado 1,6, en color #1A1416.'),
             para('Mantené los márgenes de 20 mm a cada lado y no coloques texto sobre el encabezado ni sobre el pie de página.'),
             para('Saludos cordiales,', ppr='<w:spacing w:after="720"/>'),
             para('**Nombre Apellido**', ppr='<w:spacing w:after="0"/>'), para('Cargo / Área', rpr=g)]
        return ''.join(b)
    def header(ctx):
        g = f'<w:color w:val="{PAL["graytext"]}"/><w:sz w:val="16"/>'
        logo_r = drawing_inline(ctx, logo('horizontal-claro-2048'), int(13 * 3.74 * MM), 'Logo OmniGuard', height_emu=int(13 * MM))
        left = para(style='Encabezado', raw_runs=logo_r)
        right = ''.join(para(style='Encabezado', ppr='<w:jc w:val="right"/>', raw_runs=run(t, g)) for t in ['Calle Ejemplo 0000, Ciudad, País', '+56 9 0000 0000', 'nombre@omniguard.cl'])
        w1, w2 = 4800, 4800
        t = (f'<w:tbl><w:tblPr><w:tblW w:w="{w1+w2}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="0000"/></w:tblPr>'
             f'<w:tblGrid><w:gridCol w:w="{w1}"/><w:gridCol w:w="{w2}"/></w:tblGrid>{tr([tc(left, w1), tc(right, w2)])}</w:tbl>')
        rule = para(style='Encabezado', ppr=f'<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="8" w:color="{PAL["rule"]}"/></w:pBdr><w:spacing w:before="120" w:after="0"/>')
        return XMLH + f'<w:hdr {NS}>{t}{rule}</w:hdr>'
    def footer(ctx):
        g = f'<w:color w:val="{PAL["graytext"]}"/><w:sz w:val="16"/>'
        esc_r = drawing_inline(ctx, logo('escudo-claro-512'), int(6.4 * MM), 'Escudo OmniGuard', height_emu=int(6.4 * 109 / 88 * MM))
        p = para(style='Piedepgina', ppr=f'<w:pBdr><w:top w:val="single" w:sz="4" w:space="8" w:color="{PAL["rule"]}"/></w:pBdr><w:tabs><w:tab w:val="clear" w:pos="4252"/><w:tab w:val="right" w:pos="9638"/></w:tabs>',
                 raw_runs=run('omniguard.cl', f'<w:b/><w:color w:val="{PAL["red2"]}"/><w:sz w:val="16"/>') + run('     +56 9 0000 0000     nombre@omniguard.cl', g) + '<w:r><w:tab/></w:r>' + esc_r)
        return XMLH + f'<w:ftr {NS}>{p}</w:ftr>'
    return assemble(os.path.join(OUT, 'OmniGuard-Hoja-Membretada.dotx'), body, template=True, title='Carta', subject='Hoja membretada A4', creator='[Autor]',
                    desc='Hoja membretada A4 de OmniGuard', doc_date='', code='', header_override=header, footer_override=footer, title_pg=False,
                    margins=dict(top=2381, bottom=1700, left=1134, right=1134, hdr=907, ftr=567), keywords='OmniGuard; membrete')

if __name__ == '__main__':
    which = sys.argv[1:] or ['template', 'letterhead', 'manual']
    if 'template' in which: print(build_template())
    if 'letterhead' in which: print(build_letterhead())
    if 'manual' in which:
        import manual_content
        print(manual_content.build_manual(sys.modules[__name__]))
