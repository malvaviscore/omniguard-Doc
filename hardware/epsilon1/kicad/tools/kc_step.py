# -*- coding: utf-8 -*-
"""Escritor minimo de STEP (AP214) para modelos 3D simples de EPSILON 1.

Solo poliedros convexos (cajas, prismas) con color. Unidades: mm. Marco del modelo de KiCad:
X a la derecha, Y hacia arriba (en la hoja del PCB Y crece hacia abajo, ojo), Z hacia arriba desde la placa.
"""
import math


def _f(v):
    s = ('%.6f' % v).rstrip('0').rstrip('.')
    return '0' if s in ('', '-0') else s


def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _norm(a):
    l = math.sqrt(a[0] ** 2 + a[1] ** 2 + a[2] ** 2)
    return (a[0] / l, a[1] / l, a[2] / l), l


def box(x0, y0, z0, x1, y1, z1, color):
    """Caja: devuelve (verts, faces, color); caras con orden antihorario visto desde afuera."""
    v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
         (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    f = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]
    return v, f, color


def prism(poly, z0, z1, color):
    """Prisma recto sobre un poligono convexo (lista (x,y) antihoraria), de z0 a z1."""
    n = len(poly)
    v = [(x, y, z0) for x, y in poly] + [(x, y, z1) for x, y in poly]
    f = [list(range(n - 1, -1, -1)), list(range(n, 2 * n))]
    for i in range(n):
        j = (i + 1) % n
        f.append([i, j, n + j, n + i])
    return v, f, color


def cylinder(cx, cy, r, z0, z1, color, seg=24):
    poly = [(cx + r * math.cos(2 * math.pi * k / seg), cy + r * math.sin(2 * math.pi * k / seg)) for k in range(seg)]
    return prism(poly, z0, z1, color)


class _St:
    def __init__(self):
        self.n = 0
        self.L = []

    def add(self, s):
        self.n += 1
        self.L.append('#%d=%s;' % (self.n, s))
        return self.n


def write_step(path, name, solids):
    """solids: lista de (verts, faces, (r,g,b)). Escribe un STEP con un producto y colores."""
    st = _St()
    add = st.add
    app_ctx = add("APPLICATION_CONTEXT('core data for automotive mechanical design processes')")
    add("APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#%d)" % app_ctx)
    lu = add("(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))")
    au = add("(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))")
    su = add("(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())")
    unc = add("UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),#%d,'distance_accuracy_value','confusion accuracy')" % lu)
    ctx = add("(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#%d))"
              "GLOBAL_UNIT_ASSIGNED_CONTEXT((#%d,#%d,#%d))REPRESENTATION_CONTEXT('Context3D','3D Context with UNIT and UNCERTAINTY'))"
              % (unc, lu, au, su))
    org = add("CARTESIAN_POINT('',(0.,0.,0.))")
    dz = add("DIRECTION('',(0.,0.,1.))")
    dx = add("DIRECTION('',(1.,0.,0.))")
    ax0 = add("AXIS2_PLACEMENT_3D('',#%d,#%d,#%d)" % (org, dz, dx))
    breps = []
    styled = []
    for (verts, faces, col) in solids:
        vp = []
        for (x, y, z) in verts:
            cp = add("CARTESIAN_POINT('',(%s,%s,%s))" % (_f(x), _f(y), _f(z)))
            vp.append(add("VERTEX_POINT('',#%d)" % cp))
        edges = {}   # (a,b) ordenado -> (id, a_dir, b_dir)
        face_ids = []
        for fc in faces:
            oes = []
            for k in range(len(fc)):
                a, b = fc[k], fc[(k + 1) % len(fc)]
                key = (min(a, b), max(a, b))
                if key not in edges:
                    d, ln = _norm(_sub(verts[b], verts[a]))
                    pa = add("CARTESIAN_POINT('',(%s,%s,%s))" % tuple(_f(c) for c in verts[a]))
                    dr = add("DIRECTION('',(%s,%s,%s))" % tuple(_f(c) for c in d))
                    ve = add("VECTOR('',#%d,%s)" % (dr, _f(ln)))
                    li = add("LINE('',#%d,#%d)" % (pa, ve))
                    ec = add("EDGE_CURVE('',#%d,#%d,#%d,.T.)" % (vp[a], vp[b], li))
                    edges[key] = (ec, a, b)
                ec, ea, eb = edges[key]
                oes.append(add("ORIENTED_EDGE('',*,*,#%d,%s)" % (ec, '.T.' if (a == ea and b == eb) else '.F.')))
            loop = add("EDGE_LOOP('',(%s))" % ','.join('#%d' % o for o in oes))
            bound = add("FACE_OUTER_BOUND('',#%d,.T.)" % loop)
            v0, v1, v2 = verts[fc[0]], verts[fc[1]], verts[fc[2]]
            nrm, _ = _norm(_cross(_sub(v1, v0), _sub(v2, v1)))
            rd, _ = _norm(_sub(v1, v0))
            pl_o = add("CARTESIAN_POINT('',(%s,%s,%s))" % tuple(_f(c) for c in v0))
            pl_n = add("DIRECTION('',(%s,%s,%s))" % tuple(_f(c) for c in nrm))
            pl_r = add("DIRECTION('',(%s,%s,%s))" % tuple(_f(c) for c in rd))
            pl_a = add("AXIS2_PLACEMENT_3D('',#%d,#%d,#%d)" % (pl_o, pl_n, pl_r))
            plane = add("PLANE('',#%d)" % pl_a)
            face_ids.append(add("ADVANCED_FACE('',(#%d),#%d,.T.)" % (bound, plane)))
        shell = add("CLOSED_SHELL('',(%s))" % ','.join('#%d' % i for i in face_ids))
        sol = add("MANIFOLD_SOLID_BREP('%s',#%d)" % (name, shell))
        breps.append(sol)
        c = add("COLOUR_RGB('',%s,%s,%s)" % tuple(_f(x) for x in col))
        f1 = add("FILL_AREA_STYLE_COLOUR('',#%d)" % c)
        f2 = add("FILL_AREA_STYLE('',(#%d))" % f1)
        f3 = add("SURFACE_STYLE_FILL_AREA(#%d)" % f2)
        f4 = add("SURFACE_SIDE_STYLE('',(#%d))" % f3)
        f5 = add("SURFACE_STYLE_USAGE(.BOTH.,#%d)" % f4)
        f6 = add("PRESENTATION_STYLE_ASSIGNMENT((#%d))" % f5)
        styled.append(add("STYLED_ITEM('color',(#%d),#%d)" % (f6, sol)))
    shp = add("ADVANCED_BREP_SHAPE_REPRESENTATION('',(#%d,%s),#%d)" % (ax0, ','.join('#%d' % b for b in breps), ctx))
    pctx = add("PRODUCT_CONTEXT('',#%d,'mechanical')" % app_ctx)
    prod = add("PRODUCT('%s','%s','',(#%d))" % (name, name, pctx))
    pdf = add("PRODUCT_DEFINITION_FORMATION('','',#%d)" % prod)
    pdc = add("PRODUCT_DEFINITION_CONTEXT('part definition',#%d,'design')" % app_ctx)
    pd = add("PRODUCT_DEFINITION('design','',#%d,#%d)" % (pdf, pdc))
    pds = add("PRODUCT_DEFINITION_SHAPE('','',#%d)" % pd)
    add("SHAPE_DEFINITION_REPRESENTATION(#%d,#%d)" % (pds, shp))
    add("MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(%s),#%d)" % (','.join('#%d' % s for s in styled), ctx))
    head = ["ISO-10303-21;", "HEADER;", "FILE_DESCRIPTION(('EPSILON 1 modelo simple (generado por script)'),'2;1');",
            "FILE_NAME('%s.step','2026-12-14T00:00:00',('epsilon1'),(''),'kc_step.py','','');" % name,
            "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 3 1 1 }'));", "ENDSEC;", "DATA;"]
    with open(path, 'w', encoding='ascii', newline='\n') as fh:
        fh.write('\n'.join(head + st.L + ['ENDSEC;', 'END-ISO-10303-21;']) + '\n')
