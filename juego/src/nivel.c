#pragma GCC optimize ("O3")
// Terreno y dibujo de la malla por sectores. Cada vértice de un sector se transforma una sola vez.
#include <inline_c.h>
#include "nivel.h"

#define CERCA 112
#define ALCANCE 5120            // 20 m; un nivel puede acortarlo con nivel_alcance
#define NIEBLA_DESDE 3328       // 13 m
#define NIEBLA_HASTA 7168
#define NIEBLA_FUERZA 120       // cuánto llega a taparse lo más lejano (de 256)
#define NIEBLA_TOPE ((NIEBLA_FUERZA << 12) / 256)
#define MAX_VERT_SECTOR 1024

// códigos de un vértice transformado
#define F_IZQ 1
#define F_DER 2
#define F_ARR 4
#define F_ABA 8
#define F_LENTO 16              // delante del plano cercano o demasiado lejos de la pantalla para la GPU

extern const Paleta paletas[];                  // generado/paletas.c

const Nivel *g_niv;
int nivel_alcance = ALCANCE;
int g_caras_dibujadas, g_caras_recortadas, g_sectores_vistos;
uint8_t g_luz_sector[SECTORES_MAX][3];
int g_luz_figuras, g_tinte;

// zona fija donde se abre el nivel en curso
static uint8_t altura[LADO_MAX * LADO_MAX], material[LADO_MAX * LADO_MAX], rampa[LADO_MAX * LADO_MAX];
static SVECTOR zona_verts[VERTS_MAX];
static uint8_t zona_tono[VERTS_MAX];
static Cara zona_caras[CARAS_MAX];
static uint16_t sector_v[SECTORES_MAX], sector_c[SECTORES_MAX];

// Vértices transformados del sector en curso. Si caben, van en la memoria rápida del procesador (1 KB).
typedef struct { uint32_t xy, col; uint16_t z; uint8_t cod, libre; } Trans;
#define EN_RAPIDA 85
static Trans grande[MAX_VERT_SECTOR];
static Trans *tv = grande;
static int beto_x, beto_y, beto_z, beto_capa;       // y en sentido del GTE (hacia abajo)
static int beto_px0, beto_px1, beto_py0, beto_py1;  // rectángulo que ocupa en la pantalla
static const Paleta *pal;

// ---------------------------------------------------------------- abrir un nivel

static struct { const uint8_t *p; int copia, desde, pos, banderas, bit; uint8_t ventana[4096]; } lz;

static int lz_byte(void)
{
    int b;
    if (!lz.copia) {
        if (lz.bit == 8) { lz.banderas = *lz.p++; lz.bit = 0; }
        if (lz.banderas >> lz.bit++ & 1) {
            int dist = lz.p[0] | (lz.p[1] & 15) << 8;
            lz.copia = (lz.p[1] >> 4) + 3;
            lz.p += 2;
            if (lz.copia == 18) lz.copia += *lz.p++;
            lz.desde = lz.pos - dist;
        }
    }
    if (lz.copia) { b = lz.ventana[lz.desde++ & 4095]; lz.copia--; }
    else b = *lz.p++;
    lz.ventana[lz.pos++ & 4095] = (uint8_t)b;
    return b;
}

static void lz_tramo(uint8_t *d, int n, int paso)
{
    for (; n > 0; n--, d += paso) *d = (uint8_t)lz_byte();
}

void nivel_luz_normal(void)
{
    int i;
    for (i = 0; i < SECTORES_MAX; i++) g_luz_sector[i][0] = g_luz_sector[i][1] = g_luz_sector[i][2] = 128;
}

int nivel_sector(int x, int z)
{
    int nsx = (g_niv->ancho + LADO_SECTOR - 1) / LADO_SECTOR;
    int s = (z >> 10) * nsx + (x >> 10);
    return ACOTAR(s, 0, SECTORES_MAX - 1);
}

// A oscuras quedan siluetas: figuras y cajas nunca bajan tanto como el piso.
uint32_t nivel_tenir(uint32_t c, const uint8_t *luz)
{
    int r = (c & 255) * MAXIMO(luz[0], 70) >> 7, g = (c >> 8 & 255) * MAXIMO(luz[1], 86) >> 7;
    int b = (c >> 16 & 255) * MAXIMO(luz[2], 130) >> 7;
    return (c & 0xff000000) | RGB(MINIMO(r, 255), MINIMO(g, 255), MINIMO(b, 255));
}

void nivel_cargar(int indice)
{
    int i, k, n, v0 = 0, c0 = 0;
    const Nivel *nv = niveles[indice];
    g_niv = nv;
    pal = &paletas[nv->paleta];
    lz.p = nv->datos; lz.copia = lz.pos = 0; lz.bit = 8;
    n = nv->ancho * nv->alto;
    lz_tramo(altura, n, 1);
    lz_tramo(material, n, 1);
    lz_tramo(rampa, n, 1);
    for (k = 0; k < 3; k++) {
        int16_t *d = &zona_verts[0].vx + k;
        lz_tramo((uint8_t *)d, nv->n_verts, sizeof(SVECTOR));
        lz_tramo((uint8_t *)d + 1, nv->n_verts, sizeof(SVECTOR));
        for (i = 0, n = 0; i < nv->n_verts; i++) { n = (n + d[i * 4]) & 0xffff; d[i * 4] = (int16_t)n; }
    }
    lz_tramo(zona_tono, nv->n_verts, 1);
    for (i = 0; i < nv->n_caras; i++) {
        int a = lz_byte();
        zona_caras[i].normal = (uint8_t)(a & 7);
        zona_caras[i].tipo = (uint8_t)(a >> 3);
    }
    for (k = 0; k < 4; k++) {
        lz_tramo((uint8_t *)&zona_caras[0].v[k], nv->n_caras, sizeof(Cara));
        lz_tramo((uint8_t *)&zona_caras[0].v[k] + 1, nv->n_caras, sizeof(Cara));
    }
    for (i = 0; i < nv->n_sectores; i++) {
        Cara *c = &zona_caras[c0];
        int f, sig = 0;
        sector_v[i] = (uint16_t)v0;
        sector_c[i] = (uint16_t)c0;
        for (f = 0; f < nv->sectores[i].nc[2]; f++, c++)
            for (k = 0; k < 4; k++) {
                c->v[k] = (uint16_t)(c->v[k] + sig);
                if (c->v[k] + 1 > sig) sig = c->v[k] + 1;
            }
        v0 += nv->sectores[i].nv[2];
        c0 += nv->sectores[i].nc[2];
    }
    nivel_luz_normal();
    g_luz_figuras = g_tinte = 0;
}

int nivel_piso_celda(int cx, int cz, int x, int z)
{
    int i, h, d, a, f;
    if ((unsigned)cx >= g_niv->ancho || (unsigned)cz >= g_niv->alto) return ALTURA_FUERA;
    i = cz * g_niv->ancho + cx;
    h = altura[i] * PASO_ALTURA;
    d = rampa[i] & 15;
    if (!d) return h;
    x = ACOTAR(x - (cx << 8), 0, 256);
    z = ACOTAR(z - (cz << 8), 0, 256);
    switch (d) {
    case DIR_N: a = altura[i + g_niv->ancho]; f = z; break;
    case DIR_S: a = altura[i - g_niv->ancho]; f = 256 - z; break;
    case DIR_E: a = altura[i + 1]; f = x; break;
    default:    a = altura[i - 1]; f = 256 - x; break;
    }
    return h + ((a * PASO_ALTURA - h) * f >> 8);
}

int nivel_piso(int x, int z) { return nivel_piso_celda(x >> 8, z >> 8, x, z); }

int nivel_material(int x, int z)
{
    int cx = x >> 8, cz = z >> 8;
    if ((unsigned)cx >= g_niv->ancho || (unsigned)cz >= g_niv->alto) return MAT_MURO;
    return material[cz * g_niv->ancho + cx];
}

int nivel_cinta(int x, int z)
{
    int cx = x >> 8, cz = z >> 8;
    if ((unsigned)cx >= g_niv->ancho || (unsigned)cz >= g_niv->alto) return DIR_NADA;
    return rampa[cz * g_niv->ancho + cx] >> 4;
}

void nivel_cinta_invertir(int cx0, int cz0, int cx1, int cz1)
{
    static const uint8_t opuesta[5] = { DIR_NADA, DIR_S, DIR_O, DIR_N, DIR_E };
    int x, z;
    for (z = MINIMO(cz0, cz1); z <= MAXIMO(cz0, cz1) && z < g_niv->alto; z++)
        for (x = MINIMO(cx0, cx1); x <= MAXIMO(cx0, cx1) && x < g_niv->ancho; x++) {
            uint8_t *r = &rampa[z * g_niv->ancho + x];
            *r = (uint8_t)((*r & 15) | opuesta[*r >> 4] << 4);
        }
}

void nivel_niebla_color(int z, int *r, int *g, int *b)
{
    int f;
    if (z <= NIEBLA_DESDE) return;
    f = (z - NIEBLA_DESDE) * NIEBLA_FUERZA / (NIEBLA_HASTA - NIEBLA_DESDE);
    f = MINIMO(f, NIEBLA_FUERZA);
    *r += ((int)(pal->horizonte & 255) - *r) * f >> 8;
    *g += ((int)(pal->horizonte >> 8 & 255) - *g) * f >> 8;
    *b += ((int)(pal->horizonte >> 16 & 255) - *b) * f >> 8;
}

// Una pared que Beto tiene delante (él está del mismo lado que la cámara) nunca puede taparlo: se manda detrás.
int nivel_capa_pared(int capa, int capa_max, int normal, int plano)
{
    int delante;
    switch (normal) {
    case N_XM: delante = beto_x >= plano; break;
    case N_XN: delante = beto_x <= plano; break;
    case N_ZM: delante = beto_z >= plano; break;
    case N_ZN: delante = beto_z <= plano; break;
    case N_ABAJO: delante = beto_y >= plano; break;
    default:   delante = beto_y <= plano + 8; break;         // tapa: Beto está encima
    }
    if (delante) {
        int c = beto_capa;
        if (c > capa) capa = MINIMO(c, capa_max);
    }
    return capa;
}

// ---------------------------------------------------------------- cielo

typedef struct { int16_t ang, ancho, alto; uint8_t clase; } Silueta;

static const Silueta lejos[] = {        // lomas, edificios y el tanque de agua del parque
    {0, 420, 30, 0}, {330, 300, 20, 0}, {700, 520, 38, 0}, {1180, 340, 24, 0}, {1600, 460, 34, 0}, {2100, 380, 22, 0},
    {2520, 500, 40, 0}, {3000, 320, 26, 0}, {3420, 480, 32, 0}, {3820, 340, 22, 0},
    {120, 90, 40, 1}, {230, 60, 56, 1}, {900, 120, 34, 1}, {1010, 44, 62, 1}, {1420, 100, 46, 2}, {1900, 70, 38, 1},
    {2300, 130, 30, 1}, {2420, 50, 66, 2}, {2900, 90, 44, 1}, {3250, 56, 58, 1}, {3650, 140, 32, 1},
};
static const int16_t nubes[][3] = { {150, 56, 30}, {820, 80, 22}, {1500, 44, 36}, {2200, 70, 26}, {2750, 40, 20}, {3500, 62, 32} };

static void elipse(int cx, int cy, int rx, int ry, int r, int g, int b, int capa)
{
    static const int8_t p[8][2] = { {64, 0}, {45, 45}, {0, 64}, {-45, 45}, {-64, 0}, {-45, -45}, {0, -64}, {45, -45} };
    int i;
    for (i = 0; i < 8; i++) {
        int j = (i + 1) & 7;
        video_tri(cx, cy, cx + (p[i][0] * rx >> 6), cy + (p[i][1] * ry >> 6),
                  cx + (p[j][0] * rx >> 6), cy + (p[j][1] * ry >> 6), r, g, b, capa);
    }
}

#define C3(v) (int)((v) & 255), (int)((v) >> 8 & 255), (int)((v) >> 16 & 255)

void nivel_cielo(const Camara *c, int t)
{
    int hor = 120 - 200 * seno(c->cabeceo) / MAXIMO(coseno(c->cabeceo), 1), i;
    hor = ACOTAR(hor, -40, 200);
    {
        int r = pal->horizonte & 255, g = pal->horizonte >> 8 & 255, b = pal->horizonte >> 16 & 255;
        gte_SetFarColor(r, g, b);
    }
    video_degradado(0, hor - 170, 320, 170, pal->cielo, pal->horizonte, CAPA_FONDO);
    if (hor - 170 > 0) video_rect(0, 0, 320, hor - 170, C3(pal->cielo), CAPA_FONDO);
    video_rect(0, hor, 320, 240 - hor, C3(pal->suelo), CAPA_FONDO);
    if (!pal->interior)
        for (i = 0; i < (int)(sizeof(nubes) / sizeof(nubes[0])); i++) {
            int d = diferencia_angulo(c->giro, (nubes[i][0] + (t >> 3)) & 4095);
            int x = 160 + d * 201 / 652, y = hor - nubes[i][1] - 30, a = nubes[i][2];
            if (ABS(d) > 700) continue;
            elipse(x, y, a, a / 3, 248, 250, 255, OT_N - 2);
            elipse(x + a / 5, y - a / 5, a / 2, a / 3, 255, 255, 255, OT_N - 2);
        }
    for (i = 0; i < (int)(sizeof(lejos) / sizeof(lejos[0])); i++) {
        const Silueta *s = &lejos[i];
        int d = diferencia_angulo(c->giro, s->ang);
        int x = 160 + d * 201 / 652, w = s->ancho * 201 / 652, h = s->alto;
        if (ABS(d) > 900) continue;
        if (s->clase == 0) {
            if (!pal->interior) elipse(x, hor + 4, w / 2, h, C3(pal->loma), OT_N - 2);
            else video_rect(x - w / 4, hor - h - 30, w / 2, h + 30, C3(pal->loma), OT_N - 2);
        } else {
            video_rect(x - w / 2, hor - h, w, h + 6, C3(pal->edificio), OT_N - 3);
            if (s->clase == 2) video_tri(x - w / 2, hor - h, x + w / 2, hor - h, x, hor - h - 12, C3(pal->techo), OT_N - 3);
            else {
                video_rect(x - w / 4, hor - h + 8, w / 2 + 1, 3, 226, 236, 250, OT_N - 4);
                if (h > 40) video_rect(x - w / 4, hor - h + 18, w / 2 + 1, 3, 226, 236, 250, OT_N - 4);
            }
        }
    }
}

// ---------------------------------------------------------------- malla
// El lazo de caras debe caber en la caché de instrucciones (4 KB): nada de funciones grandes en línea.

// Una sola pasada: tres vértices por vez, del GTE a registros y de ahí a las tablas.
static inline __attribute__((always_inline)) void vertice(Trans *o, uint32_t xy, int z, uint32_t c)
{
    int x = (int16_t)xy, y = (int32_t)xy >> 16, f = 0;
    if (((unsigned)x >= 320) | ((unsigned)y >= 240) | (z < CERCA)) {      // lo común: dentro de la pantalla
        if ((unsigned)x >= 320) f = x < 0 ? F_IZQ : F_DER;
        if ((unsigned)y >= 240) f |= y < 0 ? F_ARR : F_ABA;
        if (z < CERCA || (unsigned)(x + 320) > 960 || (unsigned)(y + 130) > 500) f |= F_LENTO;
    }
    o->xy = xy;
    o->z = (uint16_t)z;
    o->cod = (uint8_t)f;
    if (z > NIEBLA_DESDE) {
        int p = (z - NIEBLA_DESDE) * NIEBLA_TOPE / (NIEBLA_HASTA - NIEBLA_DESDE);
        uint32_t in = c | 0x38000000, sal;
        p = MINIMO(p, NIEBLA_TOPE);
        __asm__ volatile ("mtc2 %1, $8; mtc2 %2, $6; nop; cop2 0x0780010; mfc2 %0, $22; nop" : "=r" (sal) : "r" (p), "r" (in));
        c = sal & 0xffffff;
    }
    o->col = c;
}

static void __attribute__((noinline, optimize("O2"))) transformar(const SVECTOR *v, const uint8_t *tono, int n, const uint32_t *tonos)
{
    int i;
    Trans *o = tv;
    for (i = 0; i < n; i += 3, v += 3, tono += 3, o += 3) {
        uint32_t a, b, c, za, zb, zc;
        gte_ldv3(&v[0], &v[1], &v[2]);
        gte_rtpt();
        __asm__ volatile ("mfc2 %0, $12; mfc2 %1, $13; mfc2 %2, $14; mfc2 %3, $17; mfc2 %4, $18; mfc2 %5, $19; nop"
                          : "=r" (a), "=r" (b), "=r" (c), "=r" (za), "=r" (zb), "=r" (zc));
        vertice(o, a, za, tonos[tono[0]]);
        vertice(o + 1, b, zb, tonos[tono[1]]);
        vertice(o + 2, c, zc, tonos[tono[2]]);
    }
}

static void __attribute__((noinline)) tenir(int n, const uint8_t *luz)
{
    int i;
    for (i = 0; i < n; i++) {
        uint32_t c = tv[i].col;
        int r = (c & 255) * luz[0] >> 7, g = (c >> 8 & 255) * luz[1] >> 7, b = (c >> 16 & 255) * luz[2] >> 7;
        tv[i].col = RGB(MINIMO(r, 255), MINIMO(g, 255), MINIMO(b, 255));
    }
}

// Camino lento: la cara cruza el plano cercano o se sale demasiado; pasa por el recorte.
static void __attribute__((noinline)) recortada(const SVECTOR *verts, const Cara *c, int capa)
{
    static const uint8_t orden[4] = { 0, 1, 2, 3 };
    Vert v[4];
    int k;
    for (k = 0; k < 4; k++) {
        int i = c->v[orden[k]];
        const SVECTOR *p = &verts[i];
        video_vertice(&v[k], p->vx, p->vy, p->vz);
        v[k].r = (uint8_t)tv[i].col; v[k].g = (uint8_t)(tv[i].col >> 8); v[k].b = (uint8_t)(tv[i].col >> 16);
        v[k].u = v[k].v = 0;
    }
    g_caras_recortadas++;
    video_cara4(&v[0], &v[1], &v[2], &v[3], -1, capa);
}

static void __attribute__((noinline)) agua(const SVECTOR *verts, const Cara *c, uint32_t *color, int t)
{
    int k;
    for (k = 0; k < 4; k++) {
        const SVECTOR *q = &verts[c->v[k]];
        int o = seno((q->vx + q->vz) * 5 + t * 70) * 22 >> 12;
        color[k] = RGB(ACOTAR((int)(color[k] & 255) + o, 0, 255), ACOTAR((int)(color[k] >> 8 & 255) + o, 0, 255),
                       ACOTAR((int)(color[k] >> 16 & 255) + o, 0, 255));
    }
}

static int __attribute__((noinline)) se_cruza(uint32_t a, uint32_t b, uint32_t c, uint32_t d)
{
    int xa = (int16_t)a, xb = (int16_t)b, xc = (int16_t)c, xd = (int16_t)d;
    int ya = (int32_t)a >> 16, yb = (int32_t)b >> 16, yc = (int32_t)c >> 16, yd = (int32_t)d >> 16;
    return MINIMO(MINIMO(xa, xb), MINIMO(xc, xd)) <= beto_px1 && MAXIMO(MAXIMO(xa, xb), MAXIMO(xc, xd)) >= beto_px0
        && MINIMO(MINIMO(ya, yb), MINIMO(yc, yd)) <= beto_py1 && MAXIMO(MAXIMO(ya, yb), MAXIMO(yc, yd)) >= beto_py0;
}

// Orden de cada clase de cara: cuánto se manda hacia atrás y hasta qué distancia se dibuja.
static const int8_t sesgo_clase[8] = { 48, 8, 20, 48, 6, 48, 40, 0 };
static const uint16_t lejos_clase[8] = { 9999, 9999, 9999, 9999, 9999, 9999, 9999, 5000 };

static void __attribute__((noinline, optimize("O2"))) caras_sector(const SVECTOR *verts, const Cara *c, int nc,
                                                                   const Camara *cam, int t)
{
    const Trans *const base = tv;
    for (; nc > 0; nc--, c++) {
        int n = c->normal, tipo = c->tipo, a = c->v[0], b = c->v[1], e = c->v[2], d = c->v[3];
        int z, zmax, za, zb, ze, zd, capa, ca, cb, ce, cd, plano = 0, delante;
        const SVECTOR *p = &verts[a];
        uint32_t color[4];
        const Trans *ta, *tb, *te, *td;
        switch (n) {                    // de espaldas: fuera enseguida
        case N_ARRIBA: plano = p->vy; if (cam->y >= plano) continue; break;
        case N_XM: plano = p->vx; if (cam->x <= plano) continue; break;
        case N_XN: plano = p->vx; if (cam->x >= plano) continue; break;
        case N_ZM: plano = p->vz; if (cam->z <= plano) continue; break;
        case N_ZN: plano = p->vz; if (cam->z >= plano) continue; break;
        case N_ABAJO: plano = p->vy; if (cam->y <= plano) continue; break;
        }
        ta = &base[a]; tb = &base[b]; te = &base[e]; td = &base[d];
        ca = ta->cod; cb = tb->cod; ce = te->cod; cd = td->cod;
        if (ca & cb & ce & cd & (F_IZQ | F_DER | F_ARR | F_ABA)) continue;
        za = ta->z; zb = tb->z; ze = te->z; zd = td->z;
        zmax = MAXIMO(MAXIMO(za, zb), MAXIMO(ze, zd));
        z = (za + zb + ze + zd) >> 2;
        if (zmax < CERCA || z > lejos_clase[tipo] || z > nivel_alcance) continue;
        // tapas y suelos por su punto más lejano; paredes y cosas paradas por el centro
        if (n == N_ARRIBA || n == N_RAMPA) z = zmax;
        capa = CAPA_MUNDO + ((z + sesgo_clase[tipo]) >> 3);
        if (tipo == C_BORDE && (n == N_ARRIBA || n == N_RAMPA)) capa -= 3;
        // una cara que Beto tiene delante (del mismo lado que la cámara) no puede taparlo: se manda detrás de él
        delante = 0;
        switch (n) {
        case N_XM: delante = beto_x >= plano; break;
        case N_XN: delante = beto_x <= plano; break;
        case N_ZM: delante = beto_z >= plano; break;
        case N_ZN: delante = beto_z <= plano; break;
        }
        // ... pero solo si se cruzan en la pantalla: si no, lo que hay detrás del muro (el cono) se vería a través
        if (delante && beto_capa > capa && se_cruza(ta->xy, tb->xy, te->xy, td->xy)) capa = MINIMO(beto_capa, CAPA_MUNDO + ((zmax + 24) >> 3));
        capa = ACOTAR(capa, CAPA_MUNDO, OT_N - 5);
        color[0] = ta->col; color[1] = tb->col; color[2] = te->col; color[3] = td->col;
        if (tipo == C_AGUA_) agua(verts, c, color, t);
        if ((ca | cb | ce | cd) & F_LENTO) { recortada(verts, c, capa); continue; }
        if (n == N_RAMPA) {
            int x0 = (int16_t)ta->xy, y0 = (int32_t)ta->xy >> 16;
            if (((int16_t)tb->xy - x0) * (((int32_t)td->xy >> 16) - y0) - (((int32_t)tb->xy >> 16) - y0) * ((int16_t)td->xy - x0) <= 0)
                continue;
        }
        {
            uint32_t *w = (uint32_t *)video_libre;
            if (video_libre + sizeof(POLY_G4) > video_tope) { g_descartados++; return; }
            video_libre += sizeof(POLY_G4);
            w[1] = color[0] | 0x38000000; w[2] = ta->xy;
            w[3] = color[1];              w[4] = tb->xy;
            w[5] = color[3];              w[6] = td->xy;
            w[7] = color[2];              w[8] = te->xy;
            w[0] = (video_ot[capa] & 0xffffff) | 0x08000000;
            video_ot[capa] = (uint32_t)w & 0xffffff;
            g_caras_dibujadas++;
            g_prims++;
        }
    }
}

// Franjas que avanzan sobre las cintas.
static void __attribute__((noinline)) cintas(int sx, int sz, int t)
{
    int cx, cz;
    for (cz = sz * LADO_SECTOR; cz < (sz + 1) * LADO_SECTOR && cz < g_niv->alto; cz++)
        for (cx = sx * LADO_SECTOR; cx < (sx + 1) * LADO_SECTOR && cx < g_niv->ancho; cx++) {
            int i = cz * g_niv->ancho + cx, d = rampa[i] >> 4, k, h, fase;
            if (!d) continue;
            h = -(altura[i] * PASO_ALTURA) - 2;
            fase = (t * 9) & 127;
            for (k = 0; k < 2; k++) {
                int u = fase + k * 128, x = cx << 8, z = cz << 8, dx = 0, dz = 0, ux = 0, uz = 0;
                Vert v[4];
                int j;
                switch (d) {
                case DIR_E: x += u; z += 128; dx = 1; uz = 1; break;
                case DIR_O: x += 256 - u; z += 128; dx = -1; uz = 1; break;
                case DIR_N: z += u; x += 128; dz = 1; ux = 1; break;
                default:    z += 256 - u; x += 128; dz = -1; ux = 1; break;
                }
                video_vertice(&v[0], x - ux * 90, h, z - uz * 90);
                video_vertice(&v[1], x + dx * 56, h, z + dz * 56);
                video_vertice(&v[2], x + ux * 90, h, z + uz * 90);
                video_vertice(&v[3], x + dx * 4, h, z + dz * 4);
                if (v[1].z > nivel_alcance) continue;
                for (j = 0; j < 4; j++) { v[j].r = 255; v[j].g = 206; v[j].b = 60; }
                video_cara(v, 4, -1, video_capa_z(MAXIMO(v[0].z, v[2].z) + 14));
            }
        }
}

// ¿Queda la esfera del sector entera fuera de la vista? Deja en «hondo» la profundidad de su centro.
static int sector_fuera(const Sector *se, int *hondo)
{
    SVECTOR c = { se->cx, se->cy, se->cz, 0 };
    int32_t p[3];
    int x, y, z, r = se->radio;
    EN_MEMORIA(&c);
    gte_ldv0(&c);
    gte_rtps();
    gte_stlvnl(p);                          // centro en coordenadas de la cámara
    x = ABS(p[0]); y = ABS(p[1]); z = p[2];
    *hondo = z;
    if (z < -r || z > nivel_alcance + r / 2) return 1;
    z = MAXIMO(z, 0);
    // semiángulos 160/200 y 120/200 (normas 1,28 y 1,17)
    return x * 5 > z * 4 + r * 7 || y * 5 > z * 3 + r * 6;
}

void nivel_dibujar(const Camara *cam, int fx, int fy, int fz, int foco_z, int tiempo)
{
    int i, nsx = (g_niv->ancho + LADO_SECTOR - 1) / LADO_SECTOR;
    beto_x = fx; beto_y = -fy; beto_z = fz; beto_capa = video_capa_z(foco_z + 40);
    {   // con brazos, sombra y lo que lleve encima
        Vert v;
        int m;
        video_vertice(&v, fx, -fy - 200, fz);
        m = v.z < 300 ? 400 : 330 * 200 / v.z;
        beto_px0 = v.sx - m; beto_px1 = v.sx + m; beto_py0 = v.sy - m; beto_py1 = v.sy + m;
    }
    g_caras_dibujadas = g_caras_recortadas = g_sectores_vistos = 0;
    for (i = 0; i < g_niv->n_sectores; i++) {
        const Sector *se = &g_niv->sectores[i];
        int hondo, det;
        // descarte grueso sin cuentas: en un mapa grande la mayoría está lejos
        if (!se->nc[2] || ABS(se->cx - cam->x) > nivel_alcance + 1024 || ABS(se->cz - cam->z) > nivel_alcance + 1024
            || sector_fuera(se, &hondo)) continue;
        g_sectores_vistos++;
        det = hondo > nivel_alcance * 45 / 64 ? 0 : hondo > nivel_alcance * 26 / 64 ? 1 : 2;          // de lejos se dejan los adornos y después los bordes
        // el lazo escribe de a tres
        tv = ((se->nv[det] + 2) / 3 * 3 <= EN_RAPIDA) ? (Trans *)0x1f800000 : grande;
        transformar(zona_verts + sector_v[i], zona_tono + sector_v[i], se->nv[det], g_niv->tonos);
        if (g_luz_sector[i][0] != 128 || g_luz_sector[i][1] != 128 || g_luz_sector[i][2] != 128) tenir(se->nv[det], g_luz_sector[i]);
        caras_sector(zona_verts + sector_v[i], zona_caras + sector_c[i], se->nc[det], cam, tiempo);
        cintas(i % nsx, i / nsx, tiempo);
    }
}
