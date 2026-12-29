# -*- coding: utf-8 -*-
"""Genera el modelo 3D interactivo del prototipo (dos tiras de perforada + modulos reales).

Salida: epsilon1/prototipo/EPSILON1-prototipo-3d.html  (un solo archivo, se abre con doble clic, sin internet)
- Posiciones de cada pieza: las mismas de generar_perforada.py (plano y 3D no se desincronizan).
- Geometria de los modulos: tools/escena_3d.js
- three.js: se toma de epsilon1/3d/visor/vendor y se incrusta como data: URL.
Ejecutar:  python -I generar_3d.py
"""
import base64
import json
import os
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
import generar_perforada as gp  # noqa: E402

RAIZ = os.path.dirname(os.path.dirname(AQUI))
VENDOR = os.path.join(RAIZ, "3d", "visor", "vendor", "three")
SALIDA = os.path.join(os.path.dirname(AQUI), "EPSILON1-prototipo-3d.html")


def data_url(ruta):
    with open(ruta, "rb") as f:
        return "data:text/javascript;base64," + base64.b64encode(f.read()).decode("ascii")


datos = {
    "placas": {k: dict(cols=v["cols"], rows=v["rows"]) for k, v in gp.PLACAS.items()},
    "comps": [dict(ref=r, placa=d["placa"], desc=d["desc"], caja=d["caja"], elevado=d["elevado"],
                   pines=[list(p) for p in d["pines"]]) for r, d in gp.C.items()],
}
importmap = {"imports": {
    "three": data_url(os.path.join(VENDOR, "build", "three.module.js")),
    "three/addons/controls/OrbitControls.js": data_url(
        os.path.join(VENDOR, "examples", "jsm", "controls", "OrbitControls.js")),
}}
with open(os.path.join(AQUI, "escena_3d.js"), encoding="utf-8") as f:
    escena = f.read()

html = f"""<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8">
<title>EPSILON 1 — Prototipo en perforada (3D)</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
 html,body{{margin:0;height:100%;overflow:hidden;font-family:Segoe UI,Arial,sans-serif}}
 #panel{{position:fixed;top:12px;left:12px;background:rgba(255,255,255,.92);border-radius:10px;padding:12px 14px;
   box-shadow:0 2px 12px rgba(0,0,0,.15);max-width:330px;font-size:13px;line-height:1.4}}
 #panel h1{{font-size:15px;margin:0 0 6px}}
 #panel button{{margin:2px 2px 2px 0;padding:4px 9px;border:1px solid #bbb;border-radius:6px;background:#fff;cursor:pointer}}
 #panel button:hover{{background:#eef3ff}}
 #panel label{{display:block;margin-top:4px}}
 .nota{{color:#555;font-size:12px;margin-top:6px}}
</style>
<script type="importmap">{json.dumps(importmap)}</script>
</head><body>
<div id="panel">
 <h1>EPSILON 1 — Prototipo en placa perforada</h1>
 Dos tiras de 43 mm: <b>principal</b> (17×59) y <b>frontal</b> (17×46), unidas por cable plano 2×10.
 <div style="margin-top:6px">Vista:
  <button data-vista="iso">Isométrica</button><button data-vista="arriba">Arriba</button>
  <button data-vista="costado">Costado</button><button data-vista="abajo">Abajo</button></div>
 <label><input type="checkbox" id="modulos" checked> Mostrar módulos (sacalos para ver lo que va debajo)</label>
 <label><input type="checkbox" id="etiquetas" checked> Etiquetas</label>
 <div class="nota">Arrastrá para girar, rueda para zoom, botón derecho para mover.<br>
 Medidas reales en mm; posiciones iguales a <i>EPSILON1-perforada.svg</i>. Cableado por el lado de soldadura (no dibujado).</div>
</div>
<script>const DATA = {json.dumps(datos, ensure_ascii=False)};</script>
<script type="module">
{escena}
</script>
</body></html>
"""
with open(SALIDA, "w", encoding="utf-8") as f:
    f.write(html)
print(f"OK {SALIDA} ({os.path.getsize(SALIDA) / 1e6:.2f} MB)")
