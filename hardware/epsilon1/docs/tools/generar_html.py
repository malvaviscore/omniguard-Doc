# -*- coding: utf-8 -*-
"""Convierte EPSILON1-diseno.md a HTML autocontenido (CSS A4) con el plano SVG inline."""
import re
from pathlib import Path

DOCS = Path(__file__).resolve().parents[1]   # carpeta docs/
md = (DOCS / "EPSILON1-diseno.md").read_text(encoding="utf-8").splitlines()
svg = (DOCS / "EPSILON1-plano.svg").read_text(encoding="utf-8")
svg = re.sub(r"^<\?xml[^>]*\?>\s*", "", svg)
svg = re.sub(r'<svg ([^>]*?)width="1680" height="1188"', r"<svg \1", svg, count=1)


def esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def inline(s):
    # separar codigo `...` para no tocarlo
    partes = re.split(r"(`[^`]*`)", s)
    out = []
    for p in partes:
        if p.startswith("`") and p.endswith("`") and len(p) >= 2:
            out.append("<code>" + esc(p[1:-1]) + "</code>")
            continue
        p = esc(p)
        p = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", p)
        p = re.sub(r"(?<![\w*])\*([^*\s][^*]*?)\*(?![\w*])", r"<em>\1</em>", p)
        p = re.sub(r"(https?://[^\s;<]+)", r'<a href="\1">\1</a>', p)
        out.append(p)
    return "".join(out)


def split_row(line):
    cells, cur, tick = [], "", False
    line = line.strip()
    if line.startswith("|"):
        line = line[1:]
    if line.endswith("|"):
        line = line[:-1]
    for ch in line:
        if ch == "`":
            tick = not tick
        if ch == "|" and not tick:
            cells.append(cur.strip())
            cur = ""
        else:
            cur += ch
    cells.append(cur.strip())
    return cells


html = []
i, n = 0, len(md)
plano_insertado = False
PLANO = ('<section class="plano"><h2>Plano técnico (A3 horizontal, escala 1:1)</h2>'
         '<div class="svgwrap">' + svg + '</div></section>')

while i < n:
    ln = md[i]
    if ln.strip() == "":
        i += 1
        continue
    if ln.startswith("```"):
        buf = []
        i += 1
        while i < n and not md[i].startswith("```"):
            buf.append(md[i])
            i += 1
        i += 1
        # El diagrama del .md tiene los bordes derechos desalineados (lineas de 104 a 112
        # columnas): se alinean solo en el HTML, rellenando antes del borde de cierre.
        grupos = {}
        for k, l in enumerate(buf):
            if l and l[-1] in "│┐┘":
                grupos.setdefault(l.startswith(" "), []).append(k)
        for g, idxs in grupos.items():
            objetivo = max(len(buf[k]) for k in idxs)
            for k in idxs:
                l = buf[k]
                relleno = "─" if l[-1] in "┐┘" else " "
                buf[k] = l[:-1] + relleno * (objetivo - len(l)) + l[-1]
        celdas = ["".join("<i>%s</i>" % esc(c) for c in l) for l in buf]
        html.append("<pre>" + "\n".join(celdas) + "</pre>")
        continue
    m = re.match(r"^(#{1,6})\s+(.*)$", ln)
    if m:
        lvl = len(m.group(1))
        txt = m.group(2)
        if lvl == 2 and txt.startswith("7.") and not plano_insertado:
            html.append(PLANO)
            plano_insertado = True
        html.append(f"<h{lvl}>{inline(txt)}</h{lvl}>")
        i += 1
        continue
    if re.match(r"^---+\s*$", ln):
        html.append("<hr>")
        i += 1
        continue
    if ln.lstrip().startswith("|"):
        rows = []
        while i < n and md[i].lstrip().startswith("|"):
            rows.append(md[i])
            i += 1
        head = split_row(rows[0])
        body = [split_row(r) for r in rows[2:]]
        t = ["<table><thead><tr>" + "".join(f"<th>{inline(c)}</th>" for c in head) + "</tr></thead><tbody>"]
        for r in body:
            t.append("<tr>" + "".join(f"<td>{inline(c)}</td>" for c in r) + "</tr>")
        t.append("</tbody></table>")
        html.append("".join(t))
        continue
    if re.match(r"^\s*[-*]\s+", ln):
        items = []
        while i < n and re.match(r"^\s*[-*]\s+", md[i]):
            items.append(re.sub(r"^\s*[-*]\s+", "", md[i]))
            i += 1
        html.append("<ul>" + "".join(f"<li>{inline(x)}</li>" for x in items) + "</ul>")
        continue
    if re.match(r"^\s*\d+\.\s+", ln):
        items = []
        while i < n and re.match(r"^\s*\d+\.\s+", md[i]):
            items.append(re.sub(r"^\s*\d+\.\s+", "", md[i]))
            i += 1
        html.append("<ol>" + "".join(f"<li>{inline(x)}</li>" for x in items) + "</ol>")
        continue
    # parrafo
    buf = [ln]
    i += 1
    while i < n and md[i].strip() and not re.match(r"^(#|```|\||\s*[-*]\s|\s*\d+\.\s|---)", md[i]):
        buf.append(md[i])
        i += 1
    html.append("<p>" + inline("<br>".join(buf)).replace("&lt;br&gt;", "<br>") + "</p>")

if not plano_insertado:
    html.append(PLANO)

css = """
@page { size: A4 portrait; margin: 14mm 12mm 16mm 12mm; }
@page plano { size: A3 landscape; margin: 8mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family: "Segoe UI", Arial, Helvetica, sans-serif; font-size: 9.6pt; line-height: 1.38; color: #111; margin: 0; }
h1 { font-size: 19pt; margin: 0 0 6pt; border-bottom: 2.5pt solid #0b3d7a; padding-bottom: 4pt; color: #0b3d7a; }
h2 { font-size: 13.5pt; margin: 16pt 0 5pt; color: #0b3d7a; border-bottom: .8pt solid #9ab; padding-bottom: 2pt; page-break-after: avoid; }
h3 { font-size: 11pt; margin: 11pt 0 4pt; color: #222; page-break-after: avoid; }
p { margin: 4pt 0; }
hr { border: 0; border-top: .6pt solid #999; margin: 8pt 0; }
ul, ol { margin: 4pt 0 4pt 16pt; padding: 0; }
li { margin: 1.5pt 0; }
code { font-family: Consolas, "Courier New", monospace; font-size: 8.6pt; background: #f0f2f5; padding: 0 2pt; border-radius: 2pt; }
a { color: #0b4aa0; text-decoration: none; word-break: break-all; }
table { border-collapse: collapse; width: 100%; margin: 6pt 0 8pt; font-size: 8.6pt; page-break-inside: auto; }
th, td { border: .7pt solid #444; padding: 2.2pt 4pt; vertical-align: top; text-align: left; }
th { background: #dfe7f1; font-weight: 600; }
tr { page-break-inside: avoid; }
tbody tr:nth-child(even) td { background: #f7f9fb; }
pre { font-family: "Courier New", Courier, monospace; font-variant-ligatures: none; font-size: 6.6pt; line-height: 1.15; border: .7pt solid #444;
      background: #fafafa; padding: 6pt 4pt; white-space: pre; overflow: hidden; page-break-inside: avoid; margin: 6pt 0; }
pre i { display: inline-block; width: 0.6em; text-align: center; font-style: normal; overflow: visible; }\nsection.plano { page: plano; page-break-before: always; page-break-after: always; }
section.plano h2 { margin-top: 0; }
.svgwrap svg { width: 360mm; height: auto; display: block; margin: 0 auto; border: .5pt solid #888; }
"""

doc = ("<!DOCTYPE html>\n<html lang=\"es\"><head><meta charset=\"utf-8\">"
       "<title>EPSILON 1 - Documento de diseño de hardware</title>"
       f"<style>{css}</style></head><body>\n" + "\n".join(html) + "\n</body></html>\n")
(DOCS / "EPSILON1-diseno.html").write_text(doc, encoding="utf-8")
print("html", (DOCS / "EPSILON1-diseno.html").stat().st_size)
