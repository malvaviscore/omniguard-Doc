"""Saca los modelos del juego con más caras y los colores sin luz, ya en pose, para dibujar la portada (escena.js)."""
import json, math, os, sys
AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(AQUI, '..', 'herramientas'))
import gen_personajes as g
import gen_vigi as v

e0, t0, d0 = g.esferoide, g.tubo, g.disco
g.esferoide = lambda j, c, r, seg, an, *a, **k: e0(j, c, r, *((160, 100) if callable(a[0]) and seg == 8 else (max(28, seg * 4), max(16, an * 4))), *a, **k)
g.tubo = lambda j, p0, p1, r0, r1, lados, *a, **k: t0(j, p0, p1, r0, r1, 6 if lados == 6 and r0 > 250 else max(20, lados * 4), *a, **k)
g.disco = lambda j, c, rx, ry, n, *a, **k: d0(j, c, rx, ry, 28, *a, **k)
p0_ = g.parche
g.parche = lambda j, e, r, cx, cy, ax, ay, n, *a, **k: p0_(j, e, r, cx, cy, ax, ay, 40, *a, **k)
g.iluminar = lambda c, n, plano=False: (tuple(c), tuple(n), 1 if plano else 0)


def mult(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]


def rot(rx, ry, rz):
    s, c = math.sin, math.cos
    q = 2 * math.pi / 4096
    rx, ry, rz = rx * q, ry * q, rz * q
    X = [[1, 0, 0], [0, c(rx), s(rx)], [0, -s(rx), c(rx)]]
    Y = [[c(ry), 0, s(ry)], [0, 1, 0], [-s(ry), 0, c(ry)]]
    Z = [[c(rz), -s(rz), 0], [s(rz), c(rz), 0], [0, 0, 1]]
    return mult(mult(Y, X), Z)


def ap(m, p):
    return [sum(m[i][k] * p[k] for k in range(3)) for i in range(3)]


def exportar(modelo, pose=None, expr=g.NEUTRA, ojos=g.ABIERTOS):
    piezas, juntas = modelo if isinstance(modelo, tuple) else (modelo, None)
    M, T = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]]] * 12, [[0, 0, 0]] * 12
    sy = 1.0
    if juntas:
        ang, dy, sy, _ = pose
        sy /= 256
        M, T = [None] * 12, [None] * 12
        for i in range(12):
            r = rot(*ang[i])
            if i == 0:
                M[0], T[0] = r, [juntas[0][0], juntas[0][1] + dy, juntas[0][2]]
            else:
                p = g.PADRE[i]
                M[i] = mult(M[p], r)
                d = ap(M[p], juntas[i])
                T[i] = [T[p][k] + d[k] for k in range(3)]
    ancho = 1 + (1 - sy) * .5
    sal, con = [], []

    def punto(p, q):
        w = ap(M[p.junta], q)
        return [-(w[0] + T[p.junta][0]) * ancho, (w[1] + T[p.junta][1]) * sy, (w[2] + T[p.junta][2]) * ancho]
    for p in piezas:
        if p.mascara and not p.mascara & (expr | ojos):
            continue
        for (a, b, c), cols in p.tris:
            for i, (col, n, pl) in ((a, cols[0]), (c, cols[2]), (b, cols[1])):      # espejo en x: se invierte el orden
                q = punto(p, p.verts[i])
                m = ap(M[p.junta], n)
                sal += [round(x, 2) for x in q] + [round(-m[0], 3), round(m[1], 3), round(m[2], 3)] + [round(x / 255, 3) for x in col] + [p.sesgo, pl]
            if not p.flags & g.SIN_CONTORNO:
                for i in (a, c, b):
                    con += [round(x, 2) for x in punto(p, g.mas(p.verts[i], g.resta(p.contorno[i], p.verts[i]), .5))] + [p.sesgo]
    return {'t': sal, 'c': con}


def beto_portada():
    # sin las placas planas (canas, puntas del bigote, cejas y linterna): de cerca y en grande parecen papeles
    p, j = g.beto()
    plana = lambda q: q.tris[0][1][0][2] == 1
    return [q for q in p if not (plana(q) and q.tris[0][1][0][0] in ((172, 174, 184), (240, 204, 60)))], j


def tejon_portada():
    # párpados inclinados: en la portada está enojado
    p, j = g.tejon()
    for q in p:
        if q.tris[0][1][0][0] == (92, 80, 108):
            q.verts = [(x, y - (62 - abs(x)) * .55 + 4 + (8 if y > 110 else 0), z) for x, y, z in q.verts]
    return p, j


P = g.pose
H = g.humanoide()
TJ = g.poses_tejon(H)
MP = g.poses_mapache(H)
import zonas_carga
zonas = {}
for _, z in zonas_carga.cargar():
    if hasattr(z, 'modelos'):
        zonas.update(z.modelos(g))

beto_corre = P(3, dy=6, sy=258, torso=(14, -8), cabeza=(-12, -14, 4), mi=78, pi=-40, md=-38, pd=-86,
               bi=(58, 0, 6), bd=(58, 0, 6), ai=(52, 0, -16), ad=(52, 0, -16))
tejon_garra = P(5, sy=262, torso=(16, 0, 0), cabeza=(6, 4, -5), mi=10, md=-8, bi=(148, 0, 34), bd=(136, 0, 40), ai=(46, 0, 10), ad=(54, 0, 10))
mapache_corre = P(3, dy=10, sy=262, torso=(16, 10), cabeza=(-14, -16, 6), mi=62, pi=-24, md=-46, pd=-60,
                  bi=(150, 0, 16), bd=(150, 0, 16), ai=20, ad=20, cola=(-10, 24, 0))
mapache_burla = P(3, dy=26, sy=268, torso=(-8, -8), cabeza=(-10, 16, 10), mi=46, pi=-60, md=-14, pd=-50,
                  bi=(40, 0, 60), bd=(166, 0, 24), ai=30, ad=10, cola=(-6, -30, 0))
mapache_colgado = P(3, sy=272, torso=(-6, 6), cabeza=(-14, -22, 8), mi=30, pi=-30, md=-14, pd=-40,
                    bi=(172, 0, 8), bd=(168, 0, 8), ai=4, ad=4, cola=(0, 26, 0))
mapache_sentado = P(3, dy=-30, torso=(6, -10), cabeza=(6, 20, 8), mi=92, pi=-50, md=84, pd=-66,
                    bi=(56, 0, 6), bd=(60, 0, 6), ai=(74, 0, -26), ad=(74, 0, -26), cola=(-30, 34, 0))
esc = {
    'beto': exportar(beto_portada(), beto_corre, g.ASUSTADA),
    'tejon': exportar(tejon_portada(), tejon_garra, g.ENOJADA),
    'cargado': exportar(g.mapache(), P(3, torso=(-6, 0), cabeza=(-8, 22, 8), mi=60, pi=-20, md=30, pd=-60, bi=(120, 0, 34), bd=(60, 0, 40), ai=20, ad=30, cola=(0, -40, 0)), g.CONTENTA),
    'corre': exportar(g.mapache(), mapache_corre, g.CONTENTA),
    'burla': exportar(g.mapache(), mapache_burla, g.CONTENTA),
    'colgado': exportar(g.mapache(), mapache_colgado, g.CONTENTA),
    'sentado': exportar(g.mapache(), mapache_sentado, g.CONTENTA),
    'galleta': exportar(g.galleta()), 'pila': exportar(g.pila()), 'patrulla': exportar(g.patrulla()),
    'cono': exportar(g.cono_vial()), 'tambor': exportar(g.tambor()), 'sandia': exportar(g.sandia()),
    'globos': exportar(zonas['globos']),
}
print(sorted(zonas))
v.montar()
vig = []
for a, b, c, gr in v.tris:
    n = v.GRUPOS[gr]
    if n in ('ARCO', 'PARPADO'):
        continue
    for i in (a, b, c):
        x, y, z = v.verts[i]
        if n == 'BRAZO_DER':
            an = .75
            x, y, z = .70 + x * math.cos(an) - y * math.sin(an), .02 + x * math.sin(an) + y * math.cos(an), z + .1
        vig += [round(x, 4), round(y, 4), round(z, 4)] + [round(q / 255, 3) for q in v.cols[i]]
esc['vigi'] = vig
open(os.path.join(AQUI, 'modelos.js'), 'w').write('const MODELOS=' + json.dumps(esc, separators=(',', ':')) + ';')
print({k: len(x['t']) // 33 if isinstance(x, dict) else len(x) // 18 for k, x in esc.items()})
