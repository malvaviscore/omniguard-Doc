#!/usr/bin/env python
"""Chequeo basico de sintaxis para epsilon1_carcasa.scad (OpenSCAD no esta instalado).

Verifica:
  1. balance de (), [] y {} (ignorando comentarios y cadenas), con linea del primer error;
  2. que todo modulo/funcion invocado este definido en el archivo o sea un builtin conocido;
  3. que las sentencias de asignacion de nivel superior terminen en ';'.
No reemplaza compilar con OpenSCAD: es solo una red de seguridad.
Uso: python verificar_scad.py [archivo.scad]
"""
import re
import sys
from pathlib import Path

BUILTINS = {
    # 2D / 3D / transformaciones / booleanas
    "square", "circle", "polygon", "text", "offset", "projection",
    "cube", "sphere", "cylinder", "polyhedron", "linear_extrude", "rotate_extrude",
    "translate", "rotate", "scale", "mirror", "multmatrix", "color", "resize",
    "hull", "minkowski", "union", "difference", "intersection", "render", "children",
    "echo", "assert", "import", "surface", "let",
    # funciones matematicas / de lista
    "abs", "sign", "sin", "cos", "tan", "acos", "asin", "atan", "atan2", "floor",
    "round", "ceil", "ln", "log", "pow", "sqrt", "exp", "min", "max", "norm",
    "cross", "len", "concat", "lookup", "str", "chr", "rands", "search", "version",
    "is_undef", "is_list", "is_num", "is_bool", "is_string",
    # palabras clave que preceden a '('
    "for", "if", "else", "module", "function", "each", "intersection_for",
}


def limpiar(src):
    """Quita comentarios y cadenas conservando saltos de linea."""
    out, i, n = [], 0, len(src)
    while i < n:
        c = src[i]
        if src.startswith("//", i):
            while i < n and src[i] != "\n":
                i += 1
        elif src.startswith("/*", i):
            j = src.find("*/", i + 2)
            j = n if j < 0 else j + 2
            out.append("\n" * src.count("\n", i, j))
            i = j
        elif c == '"':
            i += 1
            while i < n and src[i] != '"':
                if src[i] == "\\":
                    i += 1
                i += 1
            i += 1
            out.append('""')
        else:
            out.append(c)
            i += 1
    return "".join(out)


def balance(txt):
    pares = {")": "(", "]": "[", "}": "{"}
    pila, linea, errores = [], 1, []
    for ch in txt:
        if ch == "\n":
            linea += 1
        elif ch in "([{":
            pila.append((ch, linea))
        elif ch in ")]}":
            if not pila or pila[-1][0] != pares[ch]:
                errores.append(f"linea {linea}: '{ch}' sin apertura correspondiente")
                if pila:
                    pila.pop()
            else:
                pila.pop()
    for ch, ln in pila:
        errores.append(f"linea {ln}: '{ch}' sin cerrar")
    return errores


def llamadas(txt):
    errores = []
    definidos = set(re.findall(r"\b(?:module|function)\s+([A-Za-z_]\w*)", txt))
    for m in re.finditer(r"\b([A-Za-z_]\w*)\s*\(", txt):
        nombre = m.group(1)
        if nombre in BUILTINS or nombre in definidos:
            continue
        linea = txt.count("\n", 0, m.start()) + 1
        errores.append(f"linea {linea}: '{nombre}(' no esta definido ni es builtin conocido")
    return errores, definidos


def punto_y_coma(txt):
    """Asignaciones de nivel superior (profundidad 0) deben terminar en ';'."""
    errores, prof, i, n, linea = [], 0, 0, len(txt), 1
    ini, ini_linea = 0, 1
    while i < n:
        c = txt[i]
        if c == "\n":
            linea += 1
        if c in "([{":
            prof += 1
        elif c in ")]}":
            prof -= 1
            if c == "}" and prof == 0:
                ini, ini_linea = i + 1, linea
        elif c == ";" and prof == 0:
            ini, ini_linea = i + 1, linea
        elif c == "=" and prof == 0:
            # asignacion de nivel superior (descarta ==, <=, >=, !=)
            prev = txt[i - 1] if i else ""
            nxt = txt[i + 1] if i + 1 < n else ""
            if prev not in "=<>!" and nxt != "=":
                j, p2 = i, 0
                while j < n:
                    cj = txt[j]
                    if cj in "([{":
                        p2 += 1
                    elif cj in ")]}":
                        p2 -= 1
                    elif cj == ";" and p2 == 0:
                        break
                    j += 1
                resto = txt[i + 1:j]
                # si dentro hay una sentencia nueva sin ';' (asignacion siguiente) es error
                if re.search(r"\n\s*[A-Za-z_]\w*\s*=(?!=)", resto):
                    errores.append(f"linea {linea}: asignacion sin ';' (continua en otra asignacion)")
                i = j
                ini, ini_linea = j + 1, linea
                continue
        i += 1
    return errores


def main():
    ruta = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).with_name("epsilon1_carcasa.scad")
    txt = limpiar(ruta.read_text(encoding="utf-8"))
    errores = balance(txt)
    e2, definidos = llamadas(txt)
    errores += e2
    errores += punto_y_coma(txt)
    print(f"Archivo: {ruta}")
    print(f"Modulos/funciones definidos: {len(definidos)}")
    for t in ("(", "[", "{"):
        c = {"(": ")", "[": "]", "{": "}"}[t]
        print(f"  {t}{c}: {txt.count(t)} / {txt.count(c)}")
    if errores:
        print("ERRORES:")
        for e in errores:
            print("  -", e)
        sys.exit(1)
    print("OK: delimitadores balanceados, llamadas resueltas, asignaciones con ';'")


if __name__ == "__main__":
    main()
