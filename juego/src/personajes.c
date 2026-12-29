#include <inline_c.h>
#include <string.h>
#include "personajes.h"
#include "nivel.h"

#define MEZCLA_PASOS 4
#define SESGO_FIGURA (-20)

int g_figuras, g_triangulos_figuras;
int g_mapache_lejos = 2560;            // un nivel con muchos mapaches la baja

typedef struct { int16_t m[3][3]; int32_t p[3]; } Junta;    // en el mundo, con y hacia arriba

#define CONTORNO_HASTA 2304      // 9 m
#define CONTORNO_COSAS 1792      // 7 m: objetos
#define LEJOS_DESDE 2560         // 10 m: malla simple y sin contorno

#define sxy  ((uint32_t *)0x1f800000)          // memoria rápida del procesador
#define sxyc ((uint32_t *)0x1f800100)
static uint16_t ocultas[96];

// ---------------------------------------------------------------- animación

static const Clave *clave_de(const Figura *f, int k)
{
    const Animacion *a = &animaciones[f->quien][f->anim];
    return &claves[a->c0 + k];
}

static void calcular(Figura *f)
{
    const Animacion *a = &animaciones[f->quien][f->anim];
    const Clave *u = clave_de(f, f->clave), *v;
    int sig = f->clave + 1, w, i, k;
    if (sig >= a->n) sig = a->bucle ? 0 : a->n - 1;
    v = clave_de(f, sig);
    w = f->t / MAXIMO(u->dur, 1);                       // 0..256
    w = ACOTAR(w, 0, 256);
    for (i = 0; i < NJ; i++)
        for (k = 0; k < 3; k++) {
            int ang = u->ang[i][k] + (diferencia_angulo(u->ang[i][k], v->ang[i][k]) * w >> 8);
            if (f->mezcla) ang -= diferencia_angulo(f->desde[i][k], ang) * f->mezcla / (MEZCLA_PASOS + 1);
            f->ang[i][k] = (int16_t)ang;
        }
    {
        int dy = u->dy + ((v->dy - u->dy) * w >> 8), sy = u->sy + ((v->sy - u->sy) * w >> 8);
        if (f->mezcla) {
            dy -= (dy - f->desde_dy) * f->mezcla / (MEZCLA_PASOS + 1);
            sy -= (sy - f->desde_sy) * f->mezcla / (MEZCLA_PASOS + 1);
        }
        f->dy = (int16_t)dy;
        f->sy = (int16_t)sy;
    }
}

void figura_iniciar(Figura *f, int quien)
{
    f->quien = (uint8_t)quien;
    f->anim = ANIM_QUIETO;
    f->expr = EXPR_NEUTRA;
    f->clave = f->mezcla = 0;
    f->t = 0;
    f->parpadeo = (int)(azar() % 90);
    f->aplaste = 0;
    calcular(f);
}

void figura_reiniciar_anim(Figura *f, int anim)
{
    int i, k;
    for (i = 0; i < NJ; i++)
        for (k = 0; k < 3; k++) f->desde[i][k] = f->ang[i][k];
    f->desde_dy = f->dy;
    f->desde_sy = f->sy;
    f->anim = (uint8_t)anim;
    f->clave = 0;
    f->t = 0;
    f->mezcla = MEZCLA_PASOS;
}

void figura_anim(Figura *f, int anim)
{
    if (f->anim != anim) figura_reiniciar_anim(f, anim);
}

void figura_paso(Figura *f, int ritmo)
{
    const Animacion *a = &animaciones[f->quien][f->anim];
    int dur = MAXIMO(clave_de(f, f->clave)->dur, 1) << 8;
    f->parpadeo++;
    if (f->mezcla) f->mezcla--;
    if (f->aplaste) f->aplaste = f->aplaste * 3 / 4;
    f->t += ritmo;
    while (f->t >= dur) {
        if (!a->bucle && f->clave + 1 >= a->n) { f->t = dur; break; }
        f->t -= dur;
        f->clave = (uint8_t)((f->clave + 1) % a->n);
        dur = MAXIMO(clave_de(f, f->clave)->dur, 1) << 8;
    }
    calcular(f);
}

int figura_termino(const Figura *f)
{
    const Animacion *a = &animaciones[f->quien][f->anim];
    return !a->bucle && f->clave + 1 >= a->n;
}

// ---------------------------------------------------------------- matrices

static void __attribute__((optimize("O2"))) multiplicar(const int16_t a[3][3], const int16_t b[3][3], int16_t o[3][3])
{
    int i;
    for (i = 0; i < 3; i++) {
        int x = a[i][0], y = a[i][1], z = a[i][2];
        o[i][0] = (int16_t)((x * b[0][0] + y * b[1][0] + z * b[2][0]) >> 12);
        o[i][1] = (int16_t)((x * b[0][1] + y * b[1][1] + z * b[2][1]) >> 12);
        o[i][2] = (int16_t)((x * b[0][2] + y * b[1][2] + z * b[2][2]) >> 12);
    }
}

// R = Ry(girar) * Rx(cabecear) * Rz(abrir), en el espacio del personaje (y arriba), ya desarrollada.
static void __attribute__((optimize("O2"))) rotacion(int rx, int ry, int rz, int16_t o[3][3])
{
    int sx = seno(rx), cx = coseno(rx), sy = seno(ry), cy = coseno(ry), sz = seno(rz), cz = coseno(rz);
    int a = sx * sz >> 12, b = sx * cz >> 12;
    o[0][0] = (int16_t)((cy * cz - sy * a) >> 12);
    o[0][1] = (int16_t)((-cy * sz - sy * b) >> 12);
    o[0][2] = (int16_t)(sy * cx >> 12);
    o[1][0] = (int16_t)(cx * sz >> 12);
    o[1][1] = (int16_t)(cx * cz >> 12);
    o[1][2] = (int16_t)sx;
    o[2][0] = (int16_t)((-sy * cz - cy * a) >> 12);
    o[2][1] = (int16_t)((sy * sz - cy * b) >> 12);
    o[2][2] = (int16_t)(cy * cx >> 12);
}

// Pasa al espacio de la cámara una matriz del mundo (y arriba) y la carga en el GTE.
static void cargar(const Junta *j)
{
    const MATRIX *v = video_vista();
    MATRIX m;
    int16_t f[3][3];
    int i, k;
    int32_t p[3] = { j->p[0], -j->p[1], j->p[2] };
    for (k = 0; k < 3; k++) { f[0][k] = j->m[0][k]; f[1][k] = (int16_t)-j->m[1][k]; f[2][k] = j->m[2][k]; }
    multiplicar(v->m, f, m.m);
    for (i = 0; i < 3; i++)
        m.t[i] = v->t[i] + (int32_t)((v->m[i][0] * p[0] + v->m[i][1] * p[1] + v->m[i][2] * p[2]) >> 12);
    EN_MEMORIA(&m);
    gte_SetRotMatrix(&m);
    gte_SetTransMatrix(&m);
}

int figura_profundidad(int x, int y, int z)
{
    const MATRIX *v = video_vista();
    return v->t[2] + ((v->m[2][0] * x - v->m[2][1] * y + v->m[2][2] * z) >> 12);
}

static void restaurar(void)
{
    const MATRIX *v = video_vista();
    gte_SetRotMatrix(v);
    gte_SetTransMatrix(v);
}

// ---------------------------------------------------------------- piezas

static void transformar(const SVECTOR *v, int n, uint32_t *o)
{
    int i;
    for (i = 0; i + 2 < n; i += 3) {
        gte_ldv3(&v[i], &v[i + 1], &v[i + 2]);
        gte_rtpt();
        gte_stsxy3(&o[i], &o[i + 1], &o[i + 2]);
    }
    for (; i < n; i++) {
        gte_ldv0(&v[i]);
        gte_rtps();
        gte_stsxy(&o[i]);
    }
}

static int contorno_hasta = CONTORNO_HASTA;
int g_cosas_lejos = 4000, g_cosas_contorno = CONTORNO_COSAS;   // un nivel muy poblado los acorta
static const uint8_t *tinte;            // luz del sector del objeto en curso, o NULL (lo normal)

static void elegir_tinte(int x, int z)
{
    const uint8_t *l;
    tinte = NULL;
    if (!g_tinte) return;
    l = g_luz_sector[nivel_sector(x, z)];
    if (l[0] != 128 || l[1] != 128 || l[2] != 128) tinte = l;
}

// Repasa los triángulos con color recién escritos (los del contorno ya son negros).
static void __attribute__((noinline)) tenir_prims(uint32_t *w, const uint32_t *fin)
{
    for (; w < fin; w += 7) {
        w[1] = nivel_tenir(w[1], tinte);
        w[3] = nivel_tenir(w[3], tinte);
        w[5] = nivel_tenir(w[5], tinte);
    }
}

static void __attribute__((optimize("O2"))) pieza(const Pieza *pz, int sesgo)
{
    SVECTOR c = { pz->cx, pz->cy, pz->cz, 0 };     // la matriz ya invierte el eje y
    int32_t hondo;
    int capa, i, n_oc = 0, contorno = !(pz->flags & PIEZA_SIN_CONTORNO);
    const Triangulo *t = &malla_tris[pz->t0], *q;
    uint32_t *ot, *w, *tope;
    EN_MEMORIA(&c);
    gte_ldv0(&c);
    gte_rtps();
    gte_stsz(&hondo);
    if (hondo < 150) return;
    {   // pieza entera fuera de la pantalla: ni se transforma
        uint32_t s;
        int sx, sy, m = 40000 / hondo + 8;
        gte_stsxy(&s);
        sx = (int16_t)s; sy = (int32_t)s >> 16;
        if (sx < -m || sx > 320 + m || sy < -m || sy > 240 + m) return;
    }
    if (hondo > contorno_hasta || tinte) contorno = 0;  // de lejos o a oscuras no se ve y cuesta vértices
    capa = video_capa_z(hondo + pz->sesgo + sesgo);
    transformar(&malla_verts[pz->v0], pz->nv, sxy);
    if (contorno) transformar(&malla_contorno[pz->v0], pz->nv, sxyc);
    ot = &video_ot[capa];
    w = (uint32_t *)video_libre;
    tope = (uint32_t *)video_tope;
    for (i = 0, q = t; i < pz->nt; i++, q++) {
        int32_t cruz;
        uint32_t a = sxy[q->a], b = sxy[q->b], d = sxy[q->c];
        gte_ldsxy3(a, b, d);
        gte_nclip();
        gte_stopz(&cruz);
        if (cruz > 0) {
            if (w + 7 > tope) { g_descartados++; break; }
            w[0] = (*ot & 0xffffff) | 0x06000000;
            w[1] = q->color[0] | 0x30000000; w[2] = a;
            w[3] = q->color[1];              w[4] = b;
            w[5] = q->color[2];              w[6] = d;
            *ot = (uint32_t)w & 0xffffff;
            w += 7;
        } else if (contorno) ocultas[n_oc++] = (uint16_t)i;
    }
    if (tinte && !(pz->mascara & 16)) tenir_prims((uint32_t *)video_libre, w);     // los ojos abiertos brillan
    g_triangulos_figuras += i - (contorno ? n_oc : 0);
    g_prims += i - (contorno ? n_oc : 0);
    // el contorno se agrega al final de la misma posición: se dibuja antes, así queda detrás de su pieza
    for (i = 0; i < n_oc; i++) {
        q = &t[ocultas[i]];
        if (w + 5 > tope) { g_descartados++; break; }
        w[0] = (*ot & 0xffffff) | 0x04000000;
        w[1] = 0x20000000 | 0x0e0608; w[2] = sxyc[q->a]; w[3] = sxyc[q->b]; w[4] = sxyc[q->c];
        *ot = (uint32_t)w & 0xffffff;
        w += 5;
    }
    g_triangulos_figuras += i;
    g_prims += i;
    video_libre = (uint8_t *)w;
}

static int fuera_de_cuadro(int x, int y, int z, int radio)
{
    Vert v;
    int margen;
    video_vertice(&v, x, -y, z);
    if (v.z < -radio || v.z > 6400) return 1;
    if (v.z < 200) return 0;
    margen = radio * 200 / v.z + 16;
    return v.sx < -margen || v.sx > 320 + margen || v.sy < -margen || v.sy > 240 + margen;
}

void figura_dibujar(const Figura *f, int x, int y, int z, int giro)
{
    static Junta j[NJ];
    const Modelo *m = &modelos[f->quien];
    int hondo;
    int16_t yaw[3][3], rot[3][3], base[3][3];
    int i, k, ojos, sy, sx, cargada = -1;
    if (fuera_de_cuadro(x, y + 200, z, 500)) return;
    g_figuras++;
    elegir_tinte(x, z);
    // de lejos se usa una malla simple sin contorno (mismas juntas y poses)
    hondo = figura_profundidad(x, y + 100, z);
    if (hondo > (f->quien == MODELO_MAPACHE ? g_mapache_lejos : LEJOS_DESDE) && f->quien < 3) m = &modelos[MODELO_BETO_LEJOS + f->quien];
    // aplastar y estirar: lo que se gana en alto se pierde de ancho
    sy = f->sy + f->aplaste;
    sx = 256 + ((256 - sy) >> 1);
    rotacion(0, giro, 0, yaw);
    for (i = 0; i < 3; i++) {
        base[i][0] = (int16_t)(yaw[i][0] * sx >> 8);
        base[i][1] = (int16_t)(yaw[i][1] * sy >> 8);
        base[i][2] = (int16_t)(yaw[i][2] * sx >> 8);
    }
    for (i = 0; i < NJ; i++) {
        const Junta *p = i ? &j[junta_padre[i]] : NULL;
        const int16_t (*bm)[3] = i ? (const int16_t (*)[3])p->m : (const int16_t (*)[3])base;
        int o[3] = { m->junta[i][0], m->junta[i][1] + (i ? 0 : f->dy), m->junta[i][2] };
        for (k = 0; k < 3; k++)
            j[i].p[k] = (i ? p->p[k] : (k == 0 ? x : k == 1 ? y : z)) + ((bm[k][0] * o[0] + bm[k][1] * o[1] + bm[k][2] * o[2]) >> 12);
        if (f->ang[i][0] | f->ang[i][1] | f->ang[i][2]) {
            rotacion(f->ang[i][0], f->ang[i][1], f->ang[i][2], rot);
            multiplicar(bm, (const int16_t (*)[3])rot, j[i].m);
        } else memcpy(j[i].m, bm, sizeof j[i].m);             // muchas juntas no giran
    }
    ojos = (f->parpadeo % 96) < 4 || (f->anim == ANIM_ATRAPADO && f->quien == MODELO_BETO)
           || (f->anim == ANIM_ESCONDIDO && f->quien != MODELO_BETO) ? 32 : 16;     // dormidos
    for (i = 0; i < m->np; i++) {
        const Pieza *pz = &malla_piezas[m->p0 + i];
        if ((pz->mascara & 15) && !(pz->mascara & f->expr)) continue;
        if ((pz->mascara & 48) && !(pz->mascara & ojos)) continue;
        if (pz->junta != cargada) { cargada = pz->junta; cargar(&j[cargada]); }
        pieza(pz, SESGO_FIGURA);
    }
    restaurar();
}

static void colocar_modelo(int modelo, int x, int y, int z, int giro, int alabeo, int variante, int escala)
{
    const Modelo *m = &modelos[modelo];
    Junta j;
    int i, k;
    if (figura_profundidad(x, y, z) > (modelo == MODELO_ARBOL ? g_cosas_lejos + 600 : g_cosas_lejos)) return;
    if (fuera_de_cuadro(x, y + 200, z, modelo == MODELO_ARBOL ? 600 : 250)) return;
    rotacion(0, giro, alabeo, j.m);
    for (i = 0; i < 3; i++)
        for (k = 0; k < 3; k++) j.m[i][k] = (int16_t)(j.m[i][k] * escala >> 8);
    j.p[0] = x; j.p[1] = y; j.p[2] = z;
    contorno_hasta = g_cosas_contorno;
    elegir_tinte(x, z);
    cargar(&j);
    for (i = 0; i < m->np; i++) {
        const Pieza *pz = &malla_piezas[m->p0 + i];
        if (pz->mascara && !(pz->mascara & variante)) continue;
        pieza(pz, 0);
    }
    contorno_hasta = CONTORNO_HASTA;
    restaurar();
}

void modelo_dibujar(int modelo, int x, int y, int z, int giro, int variante, int escala)
{
    colocar_modelo(modelo, x, y, z, giro, 0, variante, escala);
}

// Como modelo_dibujar, pero rodando sobre su eje de frente (aspas, molinetes).
void modelo_rueda(int modelo, int x, int y, int z, int giro, int alabeo)
{
    colocar_modelo(modelo, x, y, z, giro, alabeo, 0, 256);
}

// Octógono que oscurece el suelo: tres cuadriláteros y un solo cambio de modo de mezcla.
void sombra_dibujar(int x, int y, int z, int radio)
{
    static const int8_t p[8][2] = { {64, 0}, {45, 45}, {0, 64}, {-45, 45}, {-64, 0}, {-45, -45}, {0, -64}, {45, -45} };
    static const uint8_t cuad[3][4] = { {0, 1, 7, 2}, {7, 2, 6, 3}, {6, 3, 5, 4} };
    SVECTOR v[9];
    uint32_t xy[9];
    int i, hondo = figura_profundidad(x, y, z), capa;
    DR_TPAGE *modo;
    if (hondo < 300 || hondo > 5120) return;
    for (i = 0; i < 9; i++) {
        v[i].vx = (int16_t)(x + (p[i & 7][0] * radio >> 6));
        v[i].vy = (int16_t)(-y - 2);
        v[i].vz = (int16_t)(z + (p[i & 7][1] * radio >> 6));
    }
    EN_MEMORIA(v);
    for (i = 0; i < 9; i += 3) {
        gte_ldv3(&v[i], &v[i + 1], &v[i + 2]);
        gte_rtpt();
        gte_stsxy3(&xy[i], &xy[i + 1], &xy[i + 2]);
    }
    for (i = 0; i < 8; i++) {
        int sx = (int16_t)xy[i], sy = (int32_t)xy[i] >> 16;
        if (sx < -300 || sx > 620 || sy < -200 || sy > 440) return;
    }
    modo = video_reservar(sizeof(DR_TPAGE));
    if (!modo) return;
    capa = video_capa_z(hondo + 24);
    for (i = 0; i < 3; i++) {
        POLY_F4 *f = video_reservar(sizeof(POLY_F4));
        if (!f) break;
        setPolyF4(f);
        setSemiTrans(f, 1);
        setRGB0(f, 74, 74, 74);
        *(uint32_t *)&f->x0 = xy[cuad[i][0]]; *(uint32_t *)&f->x1 = xy[cuad[i][1]];
        *(uint32_t *)&f->x2 = xy[cuad[i][2]]; *(uint32_t *)&f->x3 = xy[cuad[i][3]];
        addPrim(&video_ot[capa], f);
    }
    setDrawTPage(modo, 0, 1, getTPage(0, 2, 0, 0));
    addPrim(&video_ot[capa], modo);          // entra última, así que se procesa antes que los tres
}
