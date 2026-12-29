"""Carga herramientas/zonas/*.py. Cada zona puede definir (todo opcional):

    TIPOS       lista de tipos de objeto nuevos            -> OBJ_<NOMBRE> en src/generado/zonas.h
    PARAMETROS  tipo -> {propiedad: lugar en p[1..4]}
    VALORES     palabra -> número, para las propiedades
    SOLIDOS     tipo -> (medio ancho, medio fondo, alto) de su caja de colisión
    MATERIALES  letra -> (material de src/nivel.h, color de tapa, color de costado[, color alterno])
    PALETAS     nombre -> (cielo, horizonte, suelo, loma, edificio, techo, interior)
    APARATOS    lista de aparatos nuevos                   -> AP_<NOMBRE>
    modelos(g)  -> [(nombre, [piezas])]                    -> MODELO_<NOMBRE>   (g es gen_personajes)
    figuras(g)  -> [(nombre, (piezas, juntas), poses)]     -> MODELO_<NOMBRE>, animadas
"""
import importlib

ZONAS = ['bodega', 'oficinas', 'planta', 'perimetro', 'final']
TIPOS_POR_ZONA, APARATOS_POR_ZONA = 16, 4
BASE_TIPO, BASE_APARATO = 40, 4


def cargar():
    return [(n, importlib.import_module('zonas.' + n)) for n in ZONAS]


def tipos():
    """[(nombre, número)] de todos los tipos de zona."""
    r = []
    for k, (n, m) in enumerate(cargar()):
        lista = getattr(m, 'TIPOS', [])
        assert len(lista) <= TIPOS_POR_ZONA, n
        r += [(t, BASE_TIPO + TIPOS_POR_ZONA * k + i) for i, t in enumerate(lista)]
    return r


def aparatos():
    r = []
    for k, (n, m) in enumerate(cargar()):
        lista = getattr(m, 'APARATOS', [])
        assert len(lista) <= APARATOS_POR_ZONA, n
        r += [(t, BASE_APARATO + APARATOS_POR_ZONA * k + i) for i, t in enumerate(lista)]
    return r


def juntar(atributo):
    d = {}
    for n, m in cargar():
        nuevo = getattr(m, atributo, {})
        for k in nuevo:
            assert k not in d, f'{n}: {atributo} repite «{k}»'
        d.update(nuevo)
    return d
