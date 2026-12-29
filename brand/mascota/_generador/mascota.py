"""Genera la mascota de OmniGuard ("Vigi") en pixel art: SVG por pose y paleta + vista previa HTML.

Uso:  python mascota.py            (escribe en ../svg y ../vista-previa.html)

Cada pose es una grilla de caracteres (16 x 18), centrada en un lienzo de 20 x 20 con decoraciones. Leyenda:
  .  vacío            O  contorno          B  cuerpo (acento)
  b  sombra cuerpo    L  brillo cuerpo     W  blanco (ojo)
  P  pupila           A  luz de antena     !  aviso (alerta)
  z  zeta (dormido)   s  brillo pupila
"""
from pathlib import Path

BASE = [
    ".......AA.......",
    ".......OO.......",
    "..OOOOOOOOOOOO..",
    ".OBBBBBBBBBBBBO.",
    ".OBLLBBBBBBBBBO.",
    ".OBLBBWWWWBBBBO.",
    ".OBBBWWPPWWBBBO.",
    "OOBBBWPsPPWBBBOO",
    "OOBBBWPPPPWBBBOO",
    ".OBBBWWPPWWBBBO.",
    ".OBBBBWWWWBBBBO.",
    ".OBBBBBBBBBBBBO.",
    "..ObBBBBBBBBbO..",
    "...ObBBBBBBbO...",
    "....ObBBBBbO....",
    ".....ObBBbO.....",
    "......ObbO......",
    ".......OO.......",
]


def with_rows(grid, changes):
    g = list(grid)
    for i, row in changes.items():
        g[i] = row
    return g


EYE_OPEN = {5: ".OBLBBWWWWBBBBO.", 6: ".OBBBWWPPWWBBBO.", 7: "OOBBBWPsPPWBBBOO", 8: "OOBBBWPPPPWBBBOO", 9: ".OBBBWWPPWWBBBO.", 10: ".OBBBBWWWWBBBBO."}

POSES = {
    # Vigilando: ojo-lente abierto, luz verde.
    "vigilando": BASE,
    # Feliz / todo en orden: ojo cerrado en arco.
    "feliz": with_rows(BASE, {
        5: ".OBLBBBBBBBBBBO.",
        6: ".OBBBBWWWWBBBBO.",
        7: "OOBBBWBBBBWBBBOO",
        8: "OOBBBBBBBBBBBBOO",
        9: ".OBBBBBBBBBBBBO.",
        10: ".OBBBBBBBBBBBBO.",
    }),
    # Alerta: pupila pequeña, luz roja y avisos a los lados.
    "alerta": with_rows(BASE, {
        5: ".OBLBBWWWWBBBBO.",
        6: ".OBBBWWWWWWBBBO.",
        7: "OOBBBWWPPWWBBBOO",
        8: "OOBBBWWPPWWBBBOO",
        9: ".OBBBWWWWWWBBBO.",
        10: ".OBBBBWWWWBBBBO.",
    }),
    # Buscando: mira hacia un lado (como recorriendo cámaras).
    "buscando": with_rows(BASE, {
        6: ".OBBBWPPPWWBBBO.",
        7: "OOBBBWPsPWWBBBOO",
        8: "OOBBBWPPPWWBBBOO",
        9: ".OBBBWWWWWWBBBO.",
    }),
    # Descansando: ojo cerrado en línea y zetas.
    "descansando": with_rows(BASE, {
        5: ".OBLBBBBBBBBBBO.",
        6: ".OBBBBBBBBBBBBO.",
        7: "OOBBBWWWWWWBBBOO",
        8: "OOBBBBBBBBBBBBOO",
        9: ".OBBBBBBBBBBBBO.",
        10: ".OBBBBBBBBBBBBO.",
    }),
}

PALETTES = {
    "azul": {"O": "#050505", "B": "#3D6BFF", "b": "#2448D8", "L": "#7C9AFF", "W": "#F0F1F4", "P": "#0A0A0C", "s": "#F0F1F4"},
    "rojo": {"O": "#050505", "B": "#FF1F3D", "b": "#B3122A", "L": "#FF8A99", "W": "#FFFFFF", "P": "#0A0A0C", "s": "#FFFFFF"},
}
# Colores con significado (iguales en ambas paletas).
LED = {"vigilando": "#22C55E", "feliz": "#22C55E", "buscando": "#F5B301", "alerta": "#FF3B30", "descansando": "#6B7280"}
EXTRA = {"!": "#FF3B30", "z": "#9EA1AA"}

LABELS = {"vigilando": "Vigilando", "feliz": "Todo en orden", "alerta": "Alerta", "buscando": "Buscando", "descansando": "Descansando"}


DECOR = {
    # Signos de exclamación a ambos lados (columna 2 y 17): barra, hueco, punto.
    "alerta": {(2, y): "!" for y in (2, 3, 4, 6)} | {(17, y): "!" for y in (2, 3, 4, 6)},
    # Una zeta de 5 x 5 (la diagonal ocupa 3 píxeles para que se lea como Z).
    "descansando": {**{(x, 0): "z" for x in range(15, 20)}, (18, 1): "z", (17, 2): "z", (16, 3): "z", **{(x, 4): "z" for x in range(15, 20)}},
}


def canvas(pose):
    """Grilla 16x18 centrada en un lienzo 20x20 (2 de margen a los lados y arriba) con sus decoraciones."""
    base = POSES[pose]
    for r in base:
        assert len(r) == 16, (pose, r)
    g = [list("." * 20) for _ in range(20)]
    for y, row in enumerate(base):
        for x, c in enumerate(row):
            if c != ".":
                g[y + 2][x + 2] = c
    for (x, y), c in DECOR.get(pose, {}).items():
        if g[y][x] == ".":
            g[y][x] = c
    return ["".join(r) for r in g]


def svg(pose, pal, px=8):
    grid = canvas(pose)
    colors = {**PALETTES[pal], **EXTRA, "A": LED[pose]}
    w, h = 20, len(grid)
    rects = []
    for y, row in enumerate(grid):
        x = 0
        while x < w:
            c = row[x]
            if c == ".":
                x += 1
                continue
            run = 1
            while x + run < w and row[x + run] == c:
                run += 1
            rects.append(f'<rect x="{x}" y="{y}" width="{run}" height="1" fill="{colors[c]}"/>')
            x += run
    title = f"Vigi, mascota de OmniGuard ({LABELS[pose].lower()})"
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w * px}" height="{h * px}" '
        f'shape-rendering="crispEdges" role="img" aria-label="{title}"><title>{title}</title>' + "".join(rects) + "</svg>"
    )


def main():
    root = Path(__file__).resolve().parent.parent
    out = root / "svg"
    out.mkdir(parents=True, exist_ok=True)
    cards = {p: [] for p in PALETTES}
    for pal in PALETTES:
        for pose in POSES:
            s = svg(pose, pal)
            (out / f"vigi-{pose}-{pal}.svg").write_text(s, encoding="utf-8")
            cards[pal].append(f'<figure>{s}<figcaption>{LABELS[pose]}<br><code>vigi-{pose}-{pal}.svg</code></figcaption></figure>')
    sizes = "".join(svg("vigilando", "azul", px) for px in (2, 3, 4, 8))
    html = f"""<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Vigi · mascota de OmniGuard</title>
<style>body{{font-family:Segoe UI,system-ui,sans-serif;background:#0d0f14;color:#e8eef8;margin:28px}}h1{{font-size:22px;margin:0 0 4px}}
h2{{font-size:15px;color:#9fb3d1;margin:26px 0 10px}}p{{color:#9fb3d1;font-size:13px;margin:0}}
.row{{display:flex;gap:18px;flex-wrap:wrap}}figure{{margin:0;background:#161a22;border:1px solid #262c38;border-radius:12px;padding:16px 18px;text-align:center}}
figcaption{{font-size:13px;margin-top:8px}}code{{font-size:11px;color:#7a8496}}.sz{{display:flex;gap:22px;align-items:end}}
.light{{background:#f4f5f8;color:#111}}.light figure{{background:#fff;border-color:#e2e5ea}}</style></head><body>
<h1>Vigi</h1><p>Mascota de OmniGuard: un escudo guardián con el ojo-lente del logo. La luz de la antena cambia según el estado.</p>
<h2>Paleta azul</h2><div class="row">{''.join(cards['azul'])}</div>
<h2>Paleta roja</h2><div class="row">{''.join(cards['rojo'])}</div>
<h2>Tamaños (20 × 20 px base)</h2><div class="sz">{sizes}</div>
</body></html>"""
    (root / "vista-previa.html").write_text(html, encoding="utf-8")
    print(f"{len(POSES) * len(PALETTES)} SVG en {out}")


if __name__ == "__main__":
    main()
