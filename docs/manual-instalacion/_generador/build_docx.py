# Genera un .docx a partir de la plantilla OmniGuard (.dotx) y un contenido estructurado.
# Uso: python build_docx.py <plantilla.dotx> <contenido.py> <salida.docx> [carpeta_de_capturas]
import os, re, struct, sys, zipfile, runpy, datetime
from xml.sax.saxutils import escape

tpl_path, content_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
CAPS = sys.argv[4] if len(sys.argv) > 4 else None
C = runpy.run_path(content_path)
META = C['META']; BODY = C['BODY']; HISTORY = C['HISTORY']

zin = zipfile.ZipFile(tpl_path)
files = {n: zin.read(n) for n in zin.namelist() if not n.endswith('/')}
doc = files['word/document.xml'].decode('utf-8')
numbering = files['word/numbering.xml'].decode('utf-8')
styles = files['word/styles.xml'].decode('utf-8')
ACCENT = re.search(r'w:styleId="Ttulo1".*?<w:color w:val="([0-9A-Fa-f]{6})"', styles, re.S).group(1)

def esc(s): return escape(s, {'"': '&quot;'})

# ---- inline: **negrita**, `código`, *cursiva*
TOK = re.compile(r'(\*\*.+?\*\*|`.+?`|\*[^*]+?\*)')
def runs(text, base_rpr=''):
    out = []
    for part in TOK.split(text):
        if not part: continue
        if part.startswith('**'):
            out.append(f'<w:r><w:rPr>{base_rpr}<w:b/><w:bCs/></w:rPr><w:t xml:space="preserve">{esc(part[2:-2])}</w:t></w:r>')
        elif part.startswith('`'):
            out.append(f'<w:r><w:rPr><w:rStyle w:val="Cdigo"/>{base_rpr}</w:rPr><w:t xml:space="preserve">{esc(part[1:-1])}</w:t></w:r>')
        elif part.startswith('*') and len(part) > 2:
            out.append(f'<w:r><w:rPr>{base_rpr}<w:i/><w:iCs/></w:rPr><w:t xml:space="preserve">{esc(part[1:-1])}</w:t></w:r>')
        else:
            rpr = f'<w:rPr>{base_rpr}</w:rPr>' if base_rpr else ''
            out.append(f'<w:r>{rpr}<w:t xml:space="preserve">{esc(part)}</w:t></w:r>')
    return ''.join(out)

def para(text, style=None, extra_ppr='', base_rpr=''):
    ppr = (f'<w:pStyle w:val="{style}"/>' if style else '') + extra_ppr
    return f'<w:p><w:pPr>{ppr}</w:pPr>{runs(text, base_rpr)}</w:p>'

bm = [100]
def heading(level, text, page_break=False, numbered=True):
    bm[0] += 1
    pb = '<w:pageBreakBefore/>' if page_break else ''
    if not numbered: pb += '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="0"/></w:numPr>'
    return (f'<w:p><w:pPr><w:pStyle w:val="Ttulo{level}"/>{pb}</w:pPr>'
            f'<w:bookmarkStart w:id="{bm[0]}" w:name="_Toc9{bm[0]:06d}"/>{runs(text)}<w:bookmarkEnd w:id="{bm[0]}"/></w:p>')

# Listas numeradas: cada lista reinicia en 1 con una instancia nueva de numeración.
abs_numbered = re.search(r'<w:num w:numId="3"[^>]*><w:abstractNumId w:val="(\d+)"', numbering).group(1)
next_num = [100]
new_nums = []
def steps(items):
    next_num[0] += 1
    nid = next_num[0]
    new_nums.append(f'<w:num w:numId="{nid}"><w:abstractNumId w:val="{abs_numbered}"/>'
                    f'<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>')
    return ''.join(f'<w:p><w:pPr><w:pStyle w:val="Listanumerada"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="{nid}"/></w:numPr></w:pPr>{runs(t)}</w:p>' for t in items)

def bullets(items):
    return ''.join(para(t, 'Prrafodelista') for t in items)

def code(lines):
    out = []
    n = len(lines)
    for i, l in enumerate(lines):
        bdr = ''
        top = '<w:top w:val="single" w:sz="4" w:space="4" w:color="DCDDE1"/>' if i == 0 else ''
        bot = '<w:bottom w:val="single" w:sz="4" w:space="4" w:color="DCDDE1"/>' if i == n - 1 else ''
        bdr = f'<w:pBdr>{top}<w:left w:val="single" w:sz="4" w:space="4" w:color="DCDDE1"/>{bot}<w:right w:val="single" w:sz="4" w:space="4" w:color="DCDDE1"/></w:pBdr>'
        after = '160' if i == n - 1 else '0'
        before = '80' if i == 0 else '0'
        keep = '<w:keepNext/>' if i < n - 1 else ''
        out.append(f'<w:p><w:pPr>{keep}{bdr}<w:shd w:val="clear" w:color="auto" w:fill="F5F5F6"/>'
                   f'<w:spacing w:before="{before}" w:after="{after}" w:line="240" w:lineRule="auto"/><w:ind w:left="170" w:right="170"/></w:pPr>'
                   f'<w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:color w:val="16171A"/><w:sz w:val="17"/><w:szCs w:val="17"/></w:rPr>'
                   f'<w:t xml:space="preserve">{esc(l) if l else " "}</w:t></w:r></w:p>')
    return ''.join(out)

TOTAL_W = 8505
def table(headers, rows, widths=None):
    ncol = len(headers)
    if widths is None:
        widths = [TOTAL_W // ncol] * ncol
    widths = [round(w * TOTAL_W / sum(widths)) for w in widths]
    widths[-1] += TOTAL_W - sum(widths)
    grid = ''.join(f'<w:gridCol w:w="{w}"/>' for w in widths)
    def cell(t, w, style, keep=False):
        paras = t.split('\n')
        kn = '<w:keepNext/>' if keep else ''
        ps = ''.join(f'<w:p><w:pPr><w:pStyle w:val="{style}"/>{kn}</w:pPr>{runs(x)}</w:p>' for x in paras)
        return f'<w:tc><w:tcPr><w:tcW w:w="{w}" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>{ps}</w:tc>'
    hdr = '<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>' + ''.join(cell(h, w, 'Tablaencabezado', True) for h, w in zip(headers, widths)) + '</w:tr>'
    body = ''.join('<w:tr><w:trPr><w:cantSplit/></w:trPr>' + ''.join(cell(str(c), w, 'Textodetabla', i < len(rows) - 1 and (len(rows) <= 7 or i in (0, len(rows) - 2))) for c, w in zip(r, widths)) + '</w:tr>' for i, r in enumerate(rows))
    return (f'<w:tbl><w:tblPr><w:tblStyle w:val="TablaOmniGuard"/><w:tblW w:w="{TOTAL_W}" w:type="dxa"/><w:tblLayout w:type="fixed"/>'
            f'<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>'
            f'<w:tblGrid>{grid}</w:tblGrid>{hdr}{body}</w:tbl><w:p><w:pPr><w:spacing w:before="0" w:after="160" w:line="20" w:lineRule="exact"/></w:pPr></w:p>')

# Figuras: ('fig', captura sin extensión, pie, ancho_cm opcional). El número lo pone Word (campo SEQ), igual que en la plantilla.
fig_n = [0]
fig_rels = []
MAX_W, MAX_H = TOTAL_W * 635, int(18.5 * 360000)
def image_size(data):
    if data[:4] == b'\x89PNG': return struct.unpack('>II', data[16:24])
    i = 2
    while i < len(data):
        marker, size = data[i + 1], struct.unpack('>H', data[i + 2:i + 4])[0]
        if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
            h, w = struct.unpack('>HH', data[i + 5:i + 9])
            return w, h
        i += 2 + size
    raise ValueError('imagen sin tamaño')

def figure(name, caption, width_cm=None):
    src = next(os.path.join(CAPS, name + e) for e in ('.png', '.jpeg') if os.path.exists(os.path.join(CAPS, name + e)))
    data = open(src, 'rb').read()
    w, h = image_size(data)
    cx = min(MAX_W, int(width_cm * 360000)) if width_cm else MAX_W
    cy = cx * h // w
    if cy > MAX_H: cx, cy = cx * MAX_H // cy, MAX_H
    fig_n[0] += 1
    n, rid, media = fig_n[0], f'rIdFig{fig_n[0]}', f'media/fig-{os.path.basename(src)}'
    files['word/' + media] = data
    fig_rels.append(f'<Relationship Id="{rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="{media}"/>')
    alt, oid = esc(caption), 1000 + n
    border = '<a:ln w="6350"><a:solidFill><a:srgbClr val="DCDDE1"/></a:solidFill></a:ln>'
    return (f'<w:p><w:pPr><w:pStyle w:val="Figura"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="{cx}" cy="{cy}"/>'
            f'<wp:docPr id="{oid}" name="Figura {n}" descr="{alt}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>'
            f'<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="{oid}" name="{esc(name)}" descr="{alt}"/><pic:cNvPicPr/></pic:nvPicPr>'
            f'<pic:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
            f'<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>{border}</pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
            f'<w:p><w:pPr><w:pStyle w:val="Piedefigura"/></w:pPr><w:r><w:t xml:space="preserve">Figura </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r>'
            f'<w:r><w:instrText xml:space="preserve"> SEQ Figura \\* ARABIC </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>{n}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>'
            f'<w:r><w:t xml:space="preserve">: {alt}</w:t></w:r></w:p>')

def render(block):
    kind = block[0]
    if kind == 'h1': return heading(1, block[1], page_break=True)
    if kind == 'h1u': return heading(1, block[1], page_break=True, numbered=False)
    if kind == 'h2': return heading(2, block[1])
    if kind == 'h2u': return heading(2, block[1], numbered=False)
    if kind == 'h3': return heading(3, block[1])
    if kind == 'p': return para(block[1])
    if kind == 'bullets': return bullets(block[1])
    if kind == 'steps': return steps(block[1])
    if kind == 'code': return code(block[1])
    if kind == 'fig': return figure(*block[1:])
    if kind == 'note':
        body = '<w:r><w:br/></w:r>'.join(runs(x) for x in block[1].split('\n'))
        return f'<w:p><w:pPr><w:pStyle w:val="Nota"/></w:pPr>{body}</w:p>'
    if kind == 'quote': return para(block[1], 'Cita')
    if kind == 'table': return table(block[1], block[2], block[3] if len(block) > 3 else None)
    raise ValueError(kind)

# ---- Portada, control de documento e índice: se reutilizan de la plantilla.
body_start = doc.index('<w:body>') + len('<w:body>')
intro_idx = doc.index('<w:p><w:pPr><w:pStyle w:val="Ttulo1"/><w:pageBreakBefore/></w:pPr><w:bookmarkStart w:id="2"')
sect_idx = doc.index('<w:sectPr>')
prefix = doc[body_start:intro_idx]
if 'toc_levels' in META: prefix = prefix.replace('TOC \\o "1-3"', f'TOC \\o "{META["toc_levels"]}"')

prefix = prefix.replace('OMNIGUARD · SEGURIDAD ELECTRÓNICA', esc(META['overline']))
prefix = prefix.replace('Subtítulo del documento · Versión 1.0', esc(META['subtitle']))
prefix = prefix.replace('[Nombre del documento]', esc(META['title']))
prefix = prefix.replace('[Autor]', esc(META['author']))
prefix = prefix.replace('<w:pStyle w:val="Ttulo1"/><w:pageBreakBefore/></w:pPr><w:bookmarkStart w:id="1"', '<w:pStyle w:val="Ttulo1"/><w:pageBreakBefore/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="0"/></w:numPr></w:pPr><w:bookmarkStart w:id="1"')
prefix = prefix.replace('Hacé clic derecho sobre el índice y elegí «Actualizar campo» (o presioná F9) para generarlo.', 'Índice: actualizar campo (F9).')
# Campos con marcador: se quita showingPlcHdr y el estilo de marcador.
def fill_placeholder(xml, alias, value):
    pat = re.compile(r'(<w:sdt><w:sdtPr><w:alias w:val="' + alias + r'"/>.*?)<w:showingPlcHdr/>(.*?<w:sdtContent>)<w:r><w:rPr><w:rStyle w:val="Textodemarcadordeposicin"/></w:rPr><w:t xml:space="preserve">[^<]*</w:t></w:r>', re.S)
    return pat.sub(lambda m: m.group(1) + m.group(2) + f'<w:r><w:t xml:space="preserve">{esc(value)}</w:t></w:r>', xml, count=1)
prefix = fill_placeholder(prefix, 'Fecha', META['date'])
prefix = fill_placeholder(prefix, 'Descripción', META['description'])
prefix = fill_placeholder(prefix, 'Versión', META['revision'])

hist = [('h2x', None)]
history_xml = (para('Historial de versiones', None, '<w:keepNext/><w:spacing w:before="240" w:after="120"/>',
                    '<w:rFonts w:ascii="Rajdhani" w:hAnsi="Rajdhani" w:cs="Rajdhani"/><w:b/><w:caps/><w:color w:val="' + ACCENT + '"/><w:sz w:val="26"/>')
               + table(['Revisión', 'Fecha', 'Versión OmniGuard', 'Comentarios'], HISTORY, [1100, 1500, 1700, 4205]))
# El historial va después de la tabla de control y antes del aviso de confidencialidad.
conf_idx = prefix.index('<w:p><w:pPr><w:spacing w:after="360"/></w:pPr></w:p>')
prefix = prefix[:conf_idx] + '<w:p><w:pPr><w:spacing w:after="120"/></w:pPr></w:p>' + history_xml + prefix[conf_idx:]

body_xml = ''.join(render(b) for b in BODY)
doc = doc[:body_start] + prefix + body_xml + doc[sect_idx:]
files['word/document.xml'] = doc.encode('utf-8')

if sum(b[0] == 'h1' for b in BODY) >= 20:  # con dos cifras el número del capítulo necesita más lugar
    numbering = numbering.replace('<w:ind w:left="567" w:hanging="567"/>', '<w:ind w:left="737" w:hanging="737"/>', 1)
if fig_rels:
    rels = files['word/_rels/document.xml.rels'].decode('utf-8')
    files['word/_rels/document.xml.rels'] = rels.replace('</Relationships>', ''.join(fig_rels) + '</Relationships>').encode('utf-8')

numbering = numbering.replace('</w:numbering>', ''.join(new_nums) + '</w:numbering>')
files['word/numbering.xml'] = numbering.encode('utf-8')

hdr = files['word/header1.xml'].decode('utf-8')
hdr = hdr.replace('[Nombre del documento]', esc(META['title'])).replace('[AAAA-MM-DD]', META['date'])
hdr = re.sub(r'\[C\S*DIGO\] R1\.0', esc(META['code']), hdr)
files['word/header1.xml'] = hdr.encode('utf-8')
ftr = files['word/footer1.xml'].decode('utf-8').replace('[Nombre del documento]', esc(META['title']))
files['word/footer1.xml'] = ftr.encode('utf-8')

ct = files['[Content_Types].xml'].decode('utf-8').replace('wordprocessingml.template.main+xml', 'wordprocessingml.document.main+xml')
files['[Content_Types].xml'] = ct.encode('utf-8')

now = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
core = files['docProps/core.xml'].decode('utf-8')
core = re.sub(r'<dc:title>.*?</dc:title>|<dc:title/>', f'<dc:title>{esc(META["title"])}</dc:title>', core)
if '<dc:title>' not in core:
    core = core.replace('</cp:coreProperties>', f'<dc:title>{esc(META["title"])}</dc:title></cp:coreProperties>')
core = re.sub(r'<dc:creator>.*?</dc:creator>', f'<dc:creator>{esc(META["author"])}</dc:creator>', core)
core = re.sub(r'<dcterms:modified([^>]*)>.*?</dcterms:modified>', lambda m: f'<dcterms:modified{m.group(1)}>{now}</dcterms:modified>', core)
files['docProps/core.xml'] = core.encode('utf-8')

with zipfile.ZipFile(out_path, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml', files.pop('[Content_Types].xml'))
    for n, data in files.items():
        z.writestr(n, data)
print('OK', out_path, 'bloques:', len(BODY), 'listas:', len(new_nums))
