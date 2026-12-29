// Pantalla 320x240 con dos cuadros en VRAM, tabla de ordenamiento, buffer de primitivas con límite y
// recorte contra el plano cercano y los bordes (no quedan huecos ni polígonos gigantes).
// VRAM: cuadros en (0,0) y (0,240); texturas en x 640..767; letras en 768; escudo en 832; paletas en y 480..511.
#include "generado/sonidos.h"
#include <psxetc.h>
#include <psxapi.h>
#include <inline_c.h>
#include <hwregs_c.h>
#include "video.h"
#include "mando.h"
#include "generado/texturas.h"

#define BYTES_PRIM (120 * 1024)
#define CERCA 112         // debe ser mayor que FOCO / 2 para que el GTE no desborde la división
#define FOCO 200

extern const uint32_t escudo_pix[];
extern const uint16_t escudo_clut[];

static DISPENV disp[2];
static DRAWENV draw[2];
static uint32_t ot[2][OT_N];
// Las primitivas ocupan la memoria de las muestras de sonido, que sobran en cuanto se cargan en el SPU: ahorra 240 KB.
// No se puede dibujar nada antes de sonido_iniciar() ni volver a cargar las muestras después.
_Static_assert(SONIDO_BYTES >= 2 * BYTES_PRIM, "las muestras deben alcanzar para los dos bufers de primitivas");
#define prims ((uint32_t (*)[BYTES_PRIM / 4])sonido_datos)
uint8_t *video_libre, *video_tope;
uint32_t *video_ot;
#define libre video_libre
#define tope video_tope
static int b;
static int pal;
static volatile uint32_t vsyncs;
static uint32_t ultimo_vsync;
static void (*al_vsync)(void);
static volatile int suspendido = 1;     // hasta terminar la primera lectura de la tarjeta
static uint16_t hb_inicio, hb_dibujo;

volatile int g_tiempo_cuadro, g_tiempo_gpu, g_prims, g_descartados, g_cuadros_lentos, g_max_tiempo, g_max_bytes;

static Textura texturas[TEX_TOTAL];
static uint16_t escudo_tpage, escudo_paleta;

static struct { int xmin, xmax, ymin, ymax, cx, cy, h; } vent;
static MATRIX vista;
static struct { int desde, hasta, minimo, inverso; } niebla = { 3328, 7168, 160, 102 };

static void en_vsync(void)
{
    vsyncs++;
    if (suspendido) return;
    mando_vsync();
    if (al_vsync) al_vsync();
}

static void gpu_lista(void)
{
    g_tiempo_gpu = (uint16_t)(TIMER_VALUE(1) - hb_dibujo);
}

void video_subir(int x, int y, int w, int h, const void *datos)
{
    RECT r;
    setRECT(&r, x, y, w, h);
    LoadImage(&r, (const uint32_t *)datos);
    DrawSync(0);
}

static void cargar_texturas(void)
{
    int i;
    for (i = 0; i < TEX_TOTAL; i++) {
        int px = 640 + (i >> 4) * 64 + (i & 3) * 16, py = ((i >> 2) & 3) * 64;
        int cx = 0, cy = 480 + i;
        video_subir(px, py, 16, 64, &tex_pix[i * 512]);
        video_subir(cx, cy, 16, 1, &tex_clut[i * 16]);
        texturas[i].tpage = getTPage(0, 0, px, py);
        texturas[i].clut = getClut(cx, cy);
        texturas[i].u = (uint8_t)((i & 3) * 64);
        texturas[i].v = (uint8_t)(((i >> 2) & 3) * 64);
    }
    // escudo: 96x106 a 4 bits = 24 x 106 medias palabras (múltiplo de 16 palabras tras redondear a 112 filas)
    {
        static uint32_t tmp[24 * 112 / 2];
        for (i = 0; i < 24 * 106 / 2; i++) tmp[i] = escudo_pix[i];
        video_subir(832, 0, 24, 112, tmp);
    }
    video_subir(16, 480, 16, 1, escudo_clut);
    escudo_tpage = getTPage(0, 1, 832, 0);
    escudo_paleta = getClut(16, 480);
}

void video_iniciar(void)
{
    int i;
    ResetGraph(0);
    pal = GetVideoMode() == MODE_PAL;
    SetDispMask(0);
    for (i = 0; i < 2; i++) {
        SetDefDispEnv(&disp[i], 0, i ? ALTO : 0, ANCHO, ALTO);
        SetDefDrawEnv(&draw[i], 0, i ? 0 : ALTO, ANCHO, ALTO);
        if (pal) { disp[i].screen.y = 24; disp[i].screen.h = ALTO; }
        draw[i].isbg = 1;
        draw[i].dtd = 1;
        setRGB0(&draw[i], 5, 5, 5);
    }
    {   // limpiar los dos cuadros antes de mostrar nada
        static const uint32_t ceros[1];
        RECT r;
        FILL f;
        (void)ceros;
        setRECT(&r, 0, 0, ANCHO, ALTO * 2);
        setFill(&f);
        setRGB0(&f, 0, 0, 0);
        f.x0 = 0; f.y0 = 0; f.w = ANCHO; f.h = 496;
        DrawPrim((const uint32_t *)&f);
        DrawSync(0);
    }
    InitGeom();
    gte_SetGeomScreen(FOCO);
    gte_SetGeomOffset(ANCHO / 2, ALTO / 2);
    TIMER_CTRL(1) = 0x0100;          // contador 1 cuenta líneas horizontales
    cargar_texturas();
    video_pantalla_completa();
    b = 0;
    video_ot = ot[b];
    ClearOTagR(ot[b], OT_N);
    libre = (uint8_t *)prims[b];
    tope = libre + BYTES_PRIM - 64;
    DrawSyncCallback(gpu_lista);
    EnterCriticalSection();
    VSyncCallback(en_vsync);
    ExitCriticalSection();
}

int video_es_pal(void) { return pal; }
uint32_t video_vsyncs(void) { return vsyncs; }
void video_al_vsync(void (*f)(void)) { al_vsync = f; }
void video_vsync_suspender(int si) { suspendido = si; }
void video_esperar_listo(void) { DrawSync(0); }

void video_fondo(int r, int g, int bl)
{
    setRGB0(&draw[0], r, g, bl);
    setRGB0(&draw[1], r, g, bl);
}

void video_inicio_cuadro(void)
{
    hb_inicio = (uint16_t)TIMER_VALUE(1);
    g_prims = 0;
}

void video_fin_cuadro(void)
{
    static int primero = 1;
    int usado = (int)(libre - (uint8_t *)prims[b]);
    g_tiempo_cuadro = (uint16_t)(TIMER_VALUE(1) - hb_inicio);
    if (g_tiempo_cuadro > g_max_tiempo) g_max_tiempo = g_tiempo_cuadro;
    if (usado > g_max_bytes) g_max_bytes = usado;
    DrawSync(0);
    while (vsyncs - ultimo_vsync < 2) { }
    if (vsyncs - ultimo_vsync > 2) g_cuadros_lentos++;
    ultimo_vsync = vsyncs;
    PutDispEnv(&disp[b]);
    hb_dibujo = (uint16_t)TIMER_VALUE(1);
    DrawOTagEnv(&ot[b][OT_N - 1], &draw[b]);
    if (primero) { SetDispMask(1); primero = 0; }
    b ^= 1;
    video_ot = ot[b];
    ClearOTagR(ot[b], OT_N);
    libre = (uint8_t *)prims[b];
    tope = libre + BYTES_PRIM - 64;
}

void *video_reservar(int bytes)
{
    void *p;
    if (libre + bytes > tope) { g_descartados++; return NULL; }
    p = libre;
    libre += bytes;
    g_prims++;
    return p;
}

void video_agregar(int capa, void *prim)
{
    capa = ACOTAR(capa, 0, OT_N - 1);
    addPrim(&ot[b][capa], prim);
}

// ---------------------------------------------------------------- 3D

void video_ventana(int x, int y, int w, int h, int foco)
{
    vent.cx = x + w / 2;
    vent.cy = y + h / 2;
    vent.h = foco;
    vent.xmin = x; vent.xmax = x + w;
    vent.ymin = y; vent.ymax = y + h;
    gte_SetGeomScreen(foco);
    gte_SetGeomOffset(vent.cx, vent.cy);
}

void video_pantalla_completa(void)
{
    video_ventana(0, 0, ANCHO, ALTO, FOCO);
    vent.xmin = -48; vent.xmax = ANCHO + 48;    // margen: la GPU recorta al cuadro
    vent.ymin = -48; vent.ymax = ALTO + 48;
}

void video_margen(int mx, int my)
{
    vent.xmin -= mx; vent.xmax += mx;
    vent.ymin -= my; vent.ymax += my;
}

void video_camara(const Camara *c)
{
    MATRIX m;
    int s, co, sp, cp;
    s = seno(c->giro); co = coseno(c->giro);
    sp = seno(c->cabeceo); cp = coseno(c->cabeceo);
    m.m[0][0] = co;              m.m[0][1] = 0;   m.m[0][2] = -s;
    m.m[1][0] = -(s * sp >> 12); m.m[1][1] = cp;  m.m[1][2] = -(co * sp >> 12);
    m.m[2][0] = s * cp >> 12;    m.m[2][1] = sp;  m.m[2][2] = co * cp >> 12;
    // la traslación va en la matriz: los vértices se cargan en coordenadas del mundo (hasta ±32767)
    m.t[0] = -((m.m[0][0] * c->x + m.m[0][1] * c->y + m.m[0][2] * c->z) >> 12);
    m.t[1] = -((m.m[1][0] * c->x + m.m[1][1] * c->y + m.m[1][2] * c->z) >> 12);
    m.t[2] = -((m.m[2][0] * c->x + m.m[2][1] * c->y + m.m[2][2] * c->z) >> 12);
    vista = m;
    EN_MEMORIA(&m);
    gte_SetRotMatrix(&m);
    gte_SetTransMatrix(&m);
}

const MATRIX *video_vista(void) { return &vista; }

static inline int codigo(int x, int y, int z)
{
    int f = 0, hx, hy;
    if (z < CERCA) f |= 1;
    hx = x * vent.h; hy = y * vent.h;
    if (hx < (vent.xmin - vent.cx) * z) f |= 2;
    if (hx > (vent.xmax - vent.cx) * z) f |= 4;
    if (hy < (vent.ymin - vent.cy) * z) f |= 8;
    if (hy > (vent.ymax - vent.cy) * z) f |= 16;
    return f;
}

void video_vertice(Vert *v, int x, int y, int z)
{
    uint32_t xy = ((uint32_t)x & 0xffff) | ((uint32_t)y << 16);
    int pz, sx, sy;
    // a los registros del GTE y de vuelta a la estructura, sin pasar por la pila
    __asm__ volatile ("mtc2 %0, $0; mtc2 %1, $1" : : "r" (xy), "r" (z));
    gte_rtps();
    __asm__ volatile ("swc2 $14, 12(%0); swc2 $25, 0(%0); swc2 $26, 4(%0); swc2 $27, 8(%0)" : : "r" (v) : "memory");
    pz = v->z;
    if (pz >= CERCA) {
        sx = v->sx; sy = v->sy;
        v->fuera = (uint8_t)((sx < vent.xmin ? 2 : 0) | (sx > vent.xmax ? 4 : 0) | (sy < vent.ymin ? 8 : 0) | (sy > vent.ymax ? 16 : 0));
    } else v->fuera = (uint8_t)codigo(v->x, v->y, pz);
}

void video_niebla(int desde, int hasta, int minimo)
{
    niebla.desde = desde;
    niebla.hasta = hasta > desde ? hasta : desde + 1;
    niebla.minimo = minimo;
    niebla.inverso = ((256 - minimo) << 12) / (niebla.hasta - niebla.desde);
}

void video_color(Vert *v, int r, int g, int bl)
{
    int z = v->z;
    if (z > niebla.desde) {
        int f, fb;
        if (z >= niebla.hasta) f = niebla.minimo;
        else f = 256 - ((z - niebla.desde) * niebla.inverso >> 12);
        fb = f + ((256 - f) * 3 >> 3);   // a lo lejos queda el azul
        r = r * f >> 8; g = g * f >> 8; bl = bl * fb >> 8;
    }
    v->r = (uint8_t)MINIMO(r, 255);
    v->g = (uint8_t)MINIMO(g, 255);
    v->b = (uint8_t)MINIMO(bl, 255);
}

int video_capa_z(int z)
{
    int c = CAPA_MUNDO + (z >> 3);
    return ACOTAR(c, CAPA_MUNDO, OT_N - 5);
}

int video_visible(const Vert *v) { return v->fuera == 0; }

static inline int plano(const Vert *v, int k)
{
    switch (k) {
    case 0: return v->z - CERCA;
    case 1: return v->x * vent.h - (vent.xmin - vent.cx) * v->z;
    case 2: return (vent.xmax - vent.cx) * v->z - v->x * vent.h;
    case 3: return v->y * vent.h - (vent.ymin - vent.cy) * v->z;
    default: return (vent.ymax - vent.cy) * v->z - v->y * vent.h;
    }
}

static void interpolar(Vert *o, const Vert *a, const Vert *c, int da, int db)
{
    int den = da - db, t;
    if (den > (1 << 20)) t = da / (den >> 10);
    else if (den) t = (da << 10) / den;
    else t = 0;
    t = ACOTAR(t, 0, 1024);
    o->x = a->x + ((c->x - a->x) * t >> 10);
    o->y = a->y + ((c->y - a->y) * t >> 10);
    o->z = a->z + ((c->z - a->z) * t >> 10);
    o->u = (int16_t)(a->u + ((c->u - a->u) * t >> 10));
    o->v = (int16_t)(a->v + ((c->v - a->v) * t >> 10));
    o->r = (uint8_t)(a->r + ((c->r - a->r) * t >> 10));
    o->g = (uint8_t)(a->g + ((c->g - a->g) * t >> 10));
    o->b = (uint8_t)(a->b + ((c->b - a->b) * t >> 10));
}

// Recorta en coordenadas de cámara y proyecta los vértices nuevos. Devuelve la cantidad (0 si no queda nada).
static int recortar(const Vert *v, int n, Vert *sal, int fuera)
{
    Vert t[2][12];
    int i, k, cual = 0;
    for (i = 0; i < n; i++) t[0][i] = v[i];
    for (k = 0; k < 5; k++) {
        Vert *a = t[cual], *c = t[cual ^ 1];
        int m = 0;
        if (!(fuera & (1 << k))) continue;
        for (i = 0; i < n && m < 10; i++) {
            const Vert *p = &a[i], *q = &a[i + 1 == n ? 0 : i + 1];
            int dp = plano(p, k), dq = plano(q, k);
            if (dp >= 0) c[m++] = *p;
            if ((dp >= 0) != (dq >= 0)) { interpolar(&c[m], p, q, dp, dq); m++; }
        }
        n = m;
        cual ^= 1;
        if (n < 3) return 0;
    }
    for (i = 0; i < n; i++) {
        int z = MAXIMO(t[cual][i].z, CERCA);
        sal[i] = t[cual][i];
        sal[i].sx = (int16_t)(vent.cx + sal[i].x * vent.h / z);
        sal[i].sy = (int16_t)(vent.cy + sal[i].y * vent.h / z);
    }
    return n;
}

#define UV(c) ((uint8_t)((c) > 63 ? 63 : (c) < 0 ? 0 : (c)))

static inline void vert_gt(uint8_t *col, int16_t *xy, uint8_t *uv, const Vert *p, const Textura *t)
{
    col[0] = p->r; col[1] = p->g; col[2] = p->b;
    xy[0] = p->sx; xy[1] = p->sy;
    uv[0] = (uint8_t)(t->u + UV(p->u));
    uv[1] = (uint8_t)(t->v + UV(p->v));
}

static void emitir(const Vert *a, const Vert *bb, const Vert *c, const Vert *d, int textura, int capa)
{
    if (textura >= 0) {
        const Textura *t = &texturas[textura];
        if (d) {
            POLY_GT4 *p = video_reservar(sizeof(POLY_GT4));
            if (!p) return;
            setPolyGT4(p);
            vert_gt(&p->r0, &p->x0, &p->u0, a, t);
            vert_gt(&p->r1, &p->x1, &p->u1, bb, t);
            vert_gt(&p->r2, &p->x2, &p->u2, d, t);
            vert_gt(&p->r3, &p->x3, &p->u3, c, t);
            setcode(p, 0x3c);
            p->clut = t->clut; p->tpage = t->tpage;
            video_agregar(capa, p);
        } else {
            POLY_GT3 *p = video_reservar(sizeof(POLY_GT3));
            if (!p) return;
            setPolyGT3(p);
            vert_gt(&p->r0, &p->x0, &p->u0, a, t);
            vert_gt(&p->r1, &p->x1, &p->u1, bb, t);
            vert_gt(&p->r2, &p->x2, &p->u2, c, t);
            setcode(p, 0x34);
            p->clut = t->clut; p->tpage = t->tpage;
            video_agregar(capa, p);
        }
    } else {
        if (d) {
            POLY_G4 *p = video_reservar(sizeof(POLY_G4));
            if (!p) return;
            setPolyG4(p);
            setRGB0(p, a->r, a->g, a->b); setRGB1(p, bb->r, bb->g, bb->b);
            setRGB2(p, d->r, d->g, d->b); setRGB3(p, c->r, c->g, c->b);
            setXY4(p, a->sx, a->sy, bb->sx, bb->sy, d->sx, d->sy, c->sx, c->sy);
            video_agregar(capa, p);
        } else {
            POLY_G3 *p = video_reservar(sizeof(POLY_G3));
            if (!p) return;
            setPolyG3(p);
            setRGB0(p, a->r, a->g, a->b); setRGB1(p, bb->r, bb->g, bb->b); setRGB2(p, c->r, c->g, c->b);
            setXY3(p, a->sx, a->sy, bb->sx, bb->sy, c->sx, c->sy);
            video_agregar(capa, p);
        }
    }
}

void video_cara(const Vert *v, int n, int textura, int capa)
{
    Vert r[12];
    int i, o = v[0].fuera, y = v[0].fuera;
    for (i = 1; i < n; i++) { o |= v[i].fuera; y &= v[i].fuera; }
    if (y) return;
    if (!o) {
        emitir(&v[0], &v[1], &v[2], n == 4 ? &v[3] : NULL, textura, capa);
        return;
    }
    n = recortar(v, n, r, o);
    for (i = 1; i + 1 < n; i += 2)
        emitir(&r[0], &r[i], &r[i + 1], i + 2 < n ? &r[i + 2] : NULL, textura, capa);
}

void video_cara4(const Vert *a, const Vert *b, const Vert *c, const Vert *d, int textura, int capa)
{
    int o = a->fuera | b->fuera | c->fuera | d->fuera;
    if (!o) { emitir(a, b, c, d, textura, capa); return; }
    if (a->fuera & b->fuera & c->fuera & d->fuera) return;
    {
        Vert v[4];
        v[0] = *a; v[1] = *b; v[2] = *c; v[3] = *d;
        video_cara(v, 4, textura, capa);
    }
}

void video_liso4(const Vert *a, const Vert *b, const Vert *c, const Vert *d, uint32_t color, int capa)
{
    if (!(a->fuera | b->fuera | c->fuera | d->fuera)) {
        POLY_F4 *p = video_reservar(sizeof(POLY_F4));
        if (!p) return;
        setPolyF4(p);
        setRGB0(p, color, color >> 8, color >> 16);
        setXY4(p, a->sx, a->sy, b->sx, b->sy, d->sx, d->sy, c->sx, c->sy);
        video_agregar(capa, p);
    } else if (!(a->fuera & b->fuera & c->fuera & d->fuera)) {
        Vert v[4];
        int i;
        v[0] = *a; v[1] = *b; v[2] = *c; v[3] = *d;
        for (i = 0; i < 4; i++) { v[i].r = (uint8_t)color; v[i].g = (uint8_t)(color >> 8); v[i].b = (uint8_t)(color >> 16); }
        video_cara(v, 4, -1, capa);
    }
}

static void modo_mezcla(int capa, int modo)
{
    DR_TPAGE *t = video_reservar(sizeof(DR_TPAGE));
    if (!t) return;
    setDrawTPage(t, 0, 1, getTPage(0, modo, 640, 0));
    video_agregar(capa, t);
}

void video_cara_semi(const Vert *v, int n, int capa, int modo)
{
    Vert r[12];
    int i, o = v[0].fuera, y = v[0].fuera;
    for (i = 1; i < n; i++) { o |= v[i].fuera; y &= v[i].fuera; }
    if (y) return;
    if (o) { n = recortar(v, n, r, o); v = r; }
    for (i = 1; i + 1 < n; i++) {
        POLY_G3 *p = video_reservar(sizeof(POLY_G3));
        if (!p) return;
        setPolyG3(p);
        setSemiTrans(p, 1);
        setRGB0(p, v[0].r, v[0].g, v[0].b);
        setRGB1(p, v[i].r, v[i].g, v[i].b);
        setRGB2(p, v[i + 1].r, v[i + 1].g, v[i + 1].b);
        setXY3(p, v[0].sx, v[0].sy, v[i].sx, v[i].sy, v[i + 1].sx, v[i + 1].sy);
        video_agregar(capa, p);
        modo_mezcla(capa, modo);
    }
}

void video_linea_3d(const Vert *a, const Vert *c, int capa, int r, int g, int bl, int semi)
{
    LINE_F2 *p;
    if (a->fuera || c->fuera) return;
    p = video_reservar(sizeof(LINE_F2));
    if (!p) return;
    setLineF2(p);
    setSemiTrans(p, semi);
    setRGB0(p, r, g, bl);
    setXY2(p, a->sx, a->sy, c->sx, c->sy);
    video_agregar(capa, p);
}

// ---------------------------------------------------------------- 2D

void video_rect(int x, int y, int w, int h, int r, int g, int bl, int capa)
{
    TILE *p;
    if (w <= 0 || h <= 0) return;
    p = video_reservar(sizeof(TILE));
    if (!p) return;
    setTile(p);
    setRGB0(p, r, g, bl);
    setXY0(p, x, y);
    setWH(p, w, h);
    video_agregar(capa, p);
}

void video_rect_semi(int x, int y, int w, int h, int r, int g, int bl, int capa, int modo)
{
    TILE *p;
    if (w <= 0 || h <= 0) return;
    p = video_reservar(sizeof(TILE));
    if (!p) return;
    setTile(p);
    setSemiTrans(p, 1);
    setRGB0(p, r, g, bl);
    setXY0(p, x, y);
    setWH(p, w, h);
    video_agregar(capa, p);
    modo_mezcla(capa, modo);
}

void video_quad(const int16_t *xy, uint32_t c0, uint32_t c1, int capa, int semi)
{
    POLY_G4 *p = video_reservar(sizeof(POLY_G4));
    if (!p) return;
    setPolyG4(p);
    setSemiTrans(p, semi);
    setRGB0(p, c0, c0 >> 8, c0 >> 16); setRGB1(p, c0, c0 >> 8, c0 >> 16);
    setRGB2(p, c1, c1 >> 8, c1 >> 16); setRGB3(p, c1, c1 >> 8, c1 >> 16);
    setXY4(p, xy[0], xy[1], xy[2], xy[3], xy[4], xy[5], xy[6], xy[7]);
    video_agregar(capa, p);
    if (semi) modo_mezcla(capa, semi - 1);
}

void video_degradado(int x, int y, int w, int h, uint32_t arriba, uint32_t abajo, int capa)
{
    int16_t q[8] = { x, y, x + w, y, x, y + h, x + w, y + h };
    video_quad(q, arriba, abajo, capa, 0);
}

void video_marco(int x, int y, int w, int h, int r, int g, int bl, int capa)
{
    video_rect(x, y, w, 1, r, g, bl, capa);
    video_rect(x, y + h - 1, w, 1, r, g, bl, capa);
    video_rect(x, y + 1, 1, h - 2, r, g, bl, capa);
    video_rect(x + w - 1, y + 1, 1, h - 2, r, g, bl, capa);
}

// Muchas líneas semitransparentes con un solo cambio de modo (antes era un paquete de modo por línea).
void video_rayas(int x, int y, int w, int h, int paso, int r, int g, int bl, int capa, int modo)
{
    int i;
    for (i = y; i < y + h; i += paso) {
        TILE *p = video_reservar(sizeof(TILE));
        if (!p) break;
        setTile(p);
        setSemiTrans(p, 1);
        setRGB0(p, r, g, bl);
        setXY0(p, x, i);
        setWH(p, w, 1);
        video_agregar(capa, p);
    }
    modo_mezcla(capa, modo);       // agregado al final: se ejecuta primero
}

void video_panel(int x, int y, int w, int h, int capa)
{
    video_marco(x, y, w, h, 34, 48, 92, capa);
    video_rect(x + 1, y + 1, w - 2, 1, 26, 36, 66, capa);
    video_degradado(x + 1, y + 1, w - 2, h - 2, RGB(16, 21, 38), RGB(9, 11, 20), capa);
}

void video_linea(int x0, int y0, int x1, int y1, int r, int g, int bl, int capa)
{
    LINE_F2 *p = video_reservar(sizeof(LINE_F2));
    if (!p) return;
    setLineF2(p);
    setRGB0(p, r, g, bl);
    setXY2(p, x0, y0, x1, y1);
    video_agregar(capa, p);
}

void video_tri(int x0, int y0, int x1, int y1, int x2, int y2, int r, int g, int bl, int capa)
{
    POLY_F3 *p = video_reservar(sizeof(POLY_F3));
    if (!p) return;
    setPolyF3(p);
    setRGB0(p, r, g, bl);
    setXY3(p, x0, y0, x1, y1, x2, y2);
    video_agregar(capa, p);
}

void video_halo(int x, int y, int radio, int r, int g, int bl, int capa)
{
    int i;
    for (i = 0; i < 10; i++) {
        int a = i * 4096 / 10, c = (i + 1) * 4096 / 10;
        POLY_G3 *p = video_reservar(sizeof(POLY_G3));
        if (!p) return;
        setPolyG3(p);
        setSemiTrans(p, 1);
        setRGB0(p, r, g, bl); setRGB1(p, 0, 0, 0); setRGB2(p, 0, 0, 0);
        setXY3(p, x, y, x + (seno(a) * radio >> 12), y + (coseno(a) * radio >> 12),
               x + (seno(c) * radio >> 12), y + (coseno(c) * radio >> 12));
        video_agregar(capa, p);
        modo_mezcla(capa, 1);
    }
}

void video_escudo(int x, int y, int w, int h, int brillo, int capa)
{
    POLY_FT4 *p = video_reservar(sizeof(POLY_FT4));
    if (!p) return;
    setPolyFT4(p);
    setRGB0(p, brillo, brillo, brillo);
    setXY4(p, x, y, x + w, y, x, y + h, x + w, y + h);
    setUV4(p, 0, 0, 95, 0, 0, 105, 95, 105);
    p->tpage = escudo_tpage;
    p->clut = escudo_paleta;
    video_agregar(capa, p);
}
