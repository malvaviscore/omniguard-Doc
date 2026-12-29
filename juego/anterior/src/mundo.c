#pragma GCC optimize ("O3")
#include "mundo.h"
#include "generado/texturas.h"

Porton portones[PORTONES_MAX];
int n_portones;

static const Mapa *mapa;
static int W, H;
static char celdas[MAPA_MAX * MAPA_MAX];
static uint8_t luz[MAPA_MAX * MAPA_MAX][4][3];   // por celda, esquinas: (x0,z0) (x1,z0) (x1,z1) (x0,z1)
static uint8_t luz_centro[MAPA_MAX * MAPA_MAX][3];
static Caja cajas[CAJAS_MAX];
static int n_cajas;
static uint8_t bloqueada[MAPA_MAX * MAPA_MAX];

int mundo_ancho(void) { return W; }
int mundo_alto(void) { return H; }
const Mapa *mundo_mapa(void) { return mapa; }

char mundo_celda(int cx, int cz)
{
    if (cx < 0 || cz < 0 || cx >= W || cz >= H) return ' ';
    return celdas[cz * W + cx];
}

int mundo_porton_en(int cx, int cz)
{
    int i;
    for (i = 0; i < n_portones; i++)
        if (portones[i].cx == cx && portones[i].cz == cz) return i;
    return -1;
}

static int es_muro(char c)
{
    return c == '#' || c == 'B' || c == 'M' || c == 'E' || c == 'G' || c == 'X' || c == 'V' || c == 'H' || c == ' ';
}

int mundo_solida(int cx, int cz)
{
    char c = mundo_celda(cx, cz);
    if (es_muro(c)) return 1;
    if (c == 'P') {
        int p = mundo_porton_en(cx, cz);
        return p >= 0 && portones[p].cerrado;
    }
    return 0;
}

int mundo_tapa_vista(int cx, int cz)
{
    if (mundo_celda(cx, cz) == 'V') return 0;
    return mundo_solida(cx, cz);
}

int mundo_libre(int cx, int cz)
{
    if (mundo_solida(cx, cz)) return 0;
    return !bloqueada[cz * W + cx];
}

// ------------------------------------------------------------------ luz

static void luz_punto(int x, int z, uint8_t *o)
{
    int i, r = mapa->ambiente[0], g = mapa->ambiente[1], b = mapa->ambiente[2];
    for (i = 0; i < mapa->n_lamparas; i++) {
        const Lampara *l = &mapa->lamparas[i];
        int radio = l->radio * CELDA / 4;
        int dx = x - l->x, dz = z - l->z, d, f;
        if (dx > radio || dx < -radio || dz > radio || dz < -radio) continue;
        d = distancia(dx, dz);
        if (d >= radio) continue;
        f = 256 - d * 256 / radio;
        f = (f * f >> 8) * 3 / 4 + f / 4;
        if (!mapa->exterior && !mundo_linea_libre(x, z, l->x, l->z)) f = f / 5;
        r += l->r * f >> 8;
        g += l->g * f >> 8;
        b += l->b * f >> 8;
    }
    o[0] = (uint8_t)MINIMO(r, 235);
    o[1] = (uint8_t)MINIMO(g, 235);
    o[2] = (uint8_t)MINIMO(b, 245);
}

static void agregar_caja(int x, int z, int mx, int mz, int alto, int tex, int tapa, int base)
{
    Caja *k;
    if (n_cajas >= CAJAS_MAX) return;
    k = &cajas[n_cajas++];
    k->x0 = (int16_t)(x - mx); k->x1 = (int16_t)(x + mx);
    k->z0 = (int16_t)(z - mz); k->z1 = (int16_t)(z + mz);
    k->alto = (int16_t)alto; k->base = (int16_t)base;
    k->textura = (uint8_t)tex; k->tapa = (uint8_t)tapa;
}

static void cargar_objetos(void)
{
    int i;
    n_cajas = 0;
    for (i = 0; i < mapa->n_objetos; i++) {
        const Objeto *o = &mapa->objetos[i];
        int x = o->x, z = o->z;
        switch (o->tipo) {
        case OBJ_CAJAS:
            agregar_caja(x - 60, z - 30, 100, 100, 200, TEX_CARTON, TEX_CARTON, 0);
            agregar_caja(x + 110, z + 60, 70, 70, 140, TEX_CARTON, TEX_CARTON, 0);
            agregar_caja(x - 50, z - 20, 72, 72, 150, TEX_CARTON, TEX_CARTON, 200);
            break;
        case OBJ_CAJON:
            agregar_caja(x, z, 110, 110, 220, TEX_MADERA, TEX_MADERA, 0);
            break;
        case OBJ_ESCRITORIO:
            agregar_caja(x, z, 190, 90, 190, TEX_MADERA, TEX_MADERA, 0);
            break;
        case OBJ_MONITOR:
            agregar_caja(x, z, 70, 14, 100, TEX_PANTALLAS, TEX_METAL, 196);
            break;
        case OBJ_TARIMA:
            agregar_caja(x, z, 170, 170, 50, TEX_MADERA, TEX_MADERA, 0);
            agregar_caja(x, z, 130, 130, 180, TEX_CARTON, TEX_CARTON, 50);
            break;
        case OBJ_TAMBOR:
            agregar_caja(x, z, 80, 80, 230, TEX_METAL, TEX_TECHO, 0);
            break;
        case OBJ_CAMION:
            agregar_caja(x - 300, z, 420, 230, 520, TEX_METAL, TEX_TECHO, 150);
            agregar_caja(x + 320, z, 170, 220, 430, TEX_PANTALLAS, TEX_METAL, 90);
            agregar_caja(x - 40, z, 560, 180, 110, TEX_TECHO, TEX_TECHO, 30);
            break;
        case OBJ_MONTACARGA:
            agregar_caja(x, z, 140, 110, 200, TEX_PORTON, TEX_METAL, 40);
            agregar_caja(x + 165, z, 16, 100, 450, TEX_METAL, TEX_METAL, 0);
            agregar_caja(x - 40, z, 70, 90, 180, TEX_TECHO, TEX_METAL, 240);
            break;
        case OBJ_TABLERO:
            agregar_caja(x, z, 160, 60, 460, TEX_TABLERO, TEX_METAL, 0);
            break;
        case OBJ_TORNIQUETE:
            agregar_caja(x - 200, z, 40, 190, 270, TEX_METAL, TEX_PANTALLAS, 0);
            agregar_caja(x + 200, z, 40, 190, 270, TEX_METAL, TEX_PANTALLAS, 0);
            break;
        case OBJ_CONTENEDOR:
            agregar_caja(x, z, 440, 190, 400, TEX_PORTON, TEX_METAL, 0);
            break;
        case OBJ_CONTENEDOR_NS:
            agregar_caja(x, z, 190, 440, 400, TEX_METAL, TEX_TECHO, 0);
            break;
        case OBJ_ARBOL:
            agregar_caja(x, z, 56, 56, 200, TEX_INVISIBLE, TEX_INVISIBLE, 0);
            break;
        case OBJ_POSTE:
            agregar_caja(x, z, 30, 30, 200, TEX_INVISIBLE, TEX_INVISIBLE, 0);
            break;
        case OBJ_EXTINTOR:
            break;
        case OBJ_PILAR:
            agregar_caja(x, z, 60, 60, ALTO_MURO, TEX_METAL, TEX_METAL, 0);
            break;
        }
    }
}

void mundo_cargar(const Mapa *m)
{
    int x, z, i;
    mapa = m;
    W = m->ancho; H = m->alto;
    n_portones = 0;
    for (z = 0; z < H; z++) {
        const char *fila = m->filas[H - 1 - z];
        for (x = 0; x < W; x++) {
            char c = fila[x];
            celdas[z * W + x] = c;
            if (c == 'P' && n_portones < PORTONES_MAX) {
                Porton *p = &portones[n_portones++];
                p->cx = (uint8_t)x; p->cz = (uint8_t)z; p->cerrado = 0; p->anim = 0; p->eje_x = 0;
            }
        }
    }
    for (i = 0; i < n_portones; i++) {       // el portón va a lo ancho del paso
        Porton *p = &portones[i];
        p->eje_x = (uint8_t)(es_muro(mundo_celda(p->cx - 1, p->cz)) && es_muro(mundo_celda(p->cx + 1, p->cz)));
    }
    cargar_objetos();
    for (i = 0; i < W * H; i++) bloqueada[i] = 0;
    for (i = 0; i < n_cajas; i++) {
        const Caja *k = &cajas[i];
        if (k->base > 100) continue;
        for (z = k->z0 / CELDA; z <= k->z1 / CELDA; z++)
            for (x = k->x0 / CELDA; x <= k->x1 / CELDA; x++) {
                int ox = MINIMO(k->x1, (x + 1) * CELDA) - MAXIMO(k->x0, x * CELDA);
                int oz = MINIMO(k->z1, (z + 1) * CELDA) - MAXIMO(k->z0, z * CELDA);
                // una celda queda cerrada a las rutas si la caja ocupa su centro
                int cx = CEL(x), cz = CEL(z);
                if (ox > 0 && oz > 0 && k->x0 < cx + 90 && k->x1 > cx - 90 && k->z0 < cz + 90 && k->z1 > cz - 90)
                    bloqueada[z * W + x] = 1;
            }
    }
    for (z = 0; z < H; z++)
        for (x = 0; x < W; x++) {
            int c = z * W + x, k;
            if (es_muro(celdas[c]) && celdas[c] != 'V') continue;
            for (k = 0; k < 4; k++) {
                int ex = (k == 1 || k == 2), ez = (k >= 2);
                luz_punto(x * CELDA + (ex ? CELDA - 20 : 20), z * CELDA + (ez ? CELDA - 20 : 20), luz[c][k]);
            }
            luz_punto(CEL(x), CEL(z), luz_centro[c]);
        }
}

void mundo_luz_en(int x, int z, int *r, int *g, int *b)
{
    int cx = x / CELDA, cz = z / CELDA, fx, fz, k, o[3];
    const uint8_t (*l)[3];
    cx = ACOTAR(cx, 0, W - 1); cz = ACOTAR(cz, 0, H - 1);
    l = (const uint8_t (*)[3])luz[cz * W + cx];
    fx = ACOTAR((x - cx * CELDA) * 256 / CELDA, 0, 256);
    fz = ACOTAR((z - cz * CELDA) * 256 / CELDA, 0, 256);
    for (k = 0; k < 3; k++) {
        int a = l[0][k] + (((int)l[1][k] - l[0][k]) * fx >> 8);
        int d = l[3][k] + (((int)l[2][k] - l[3][k]) * fx >> 8);
        o[k] = a + ((d - a) * fz >> 8);
    }
    *r = o[0]; *g = o[1]; *b = o[2];
}

// ------------------------------------------------------------------ choques y vista

static int choca_rect(int x, int z, int radio, int x0, int z0, int x1, int z1, int *ex, int *ez)
{
    int px = ACOTAR(x, x0, x1), pz = ACOTAR(z, z0, z1);
    int dx = x - px, dz = z - pz, d;
    if (dx > radio || dx < -radio || dz > radio || dz < -radio) return 0;
    if (!dx && !dz) {       // centro dentro: salir por el lado más cercano
        int a = x - x0, b = x1 - x, c = z - z0, e = z1 - z;
        int m = MINIMO(MINIMO(a, b), MINIMO(c, e));
        *ex = *ez = 0;
        if (m == a) *ex = -(a + radio); else if (m == b) *ex = b + radio;
        else if (m == c) *ez = -(c + radio); else *ez = e + radio;
        return 1;
    }
    d = distancia(dx, dz);
    if (d >= radio || !d) return 0;
    *ex = dx * (radio - d) / d;
    *ez = dz * (radio - d) / d;
    return 1;
}

static void resolver(int *x, int *z, int radio)
{
    int cx = *x / CELDA, cz = *z / CELDA, i, j, ex, ez;
    for (j = cz - 1; j <= cz + 1; j++)
        for (i = cx - 1; i <= cx + 1; i++)
            if (mundo_solida(i, j) &&
                choca_rect(*x, *z, radio, i * CELDA, j * CELDA, (i + 1) * CELDA, (j + 1) * CELDA, &ex, &ez)) {
                *x += ex; *z += ez;
            }
    for (i = 0; i < n_cajas; i++) {
        const Caja *k = &cajas[i];
        if (k->base > 100) continue;
        if (choca_rect(*x, *z, radio, k->x0, k->z0, k->x1, k->z1, &ex, &ez)) { *x += ex; *z += ez; }
    }
}

void mundo_mover(int *x, int *z, int dx, int dz, int radio)
{
    int pasos = 1 + (MAXIMO(ABS(dx), ABS(dz)) / 40), i;
    for (i = 0; i < pasos; i++) {
        *x += dx / pasos;
        *z += dz / pasos;
        resolver(x, z, radio);
    }
}

int mundo_linea_libre(int x0, int z0, int x1, int z1)
{
    int dx = x1 - x0, dz = z1 - z0;
    int n = 1 + MAXIMO(ABS(dx), ABS(dz)) / 96, i;
    for (i = 1; i < n; i++) {
        int x = x0 + dx * i / n, z = z0 + dz * i / n;
        if (mundo_tapa_vista(x / CELDA, z / CELDA)) return 0;
    }
    return 1;
}

int mundo_camara_libre(int x0, int z0, int x1, int z1)
{
    int dx = x1 - x0, dz = z1 - z0, i, margen = 70;
    int n = 24;
    for (i = 1; i <= n; i++) {
        int x = x0 + dx * i / n, z = z0 + dz * i / n;
        if (mundo_solida((x - margen) / CELDA, (z - margen) / CELDA) || mundo_solida((x + margen) / CELDA, (z - margen) / CELDA) ||
            mundo_solida((x - margen) / CELDA, (z + margen) / CELDA) || mundo_solida((x + margen) / CELDA, (z + margen) / CELDA))
            return (i - 1) * 256 / n;
    }
    return 256;
}

void mundo_actualizar(void)
{
    int i;
    for (i = 0; i < n_portones; i++) {
        Porton *p = &portones[i];
        int meta = p->cerrado ? 256 : 0;
        if (p->anim < meta) p->anim = (int16_t)MINIMO(p->anim + 20, meta);
        if (p->anim > meta) p->anim = (int16_t)MAXIMO(p->anim - 20, meta);
    }
}

// ------------------------------------------------------------------ dibujo

typedef struct { int x, y, z, r, g, b; } Punto;

// La malla de subdivisión vive en la memoria rápida del procesador (1 KB).
#define MALLA ((Vert *)0x1f800000)
_Static_assert(25 * sizeof(Vert) <= 1024, "la malla no entra en la memoria rapida");

// Los vértices intermedios de un borde compartido con una cara menos subdividida se llevan a la recta que
// dibuja esa vecina: así no quedan rendijas entre las dos.
static void coser(Vert *m, int desde, int salto, int n, int vecino)
{
    int k, paso;
    if (!vecino || vecino >= n) return;
    paso = n / vecino;
    for (k = 1; k < n; k++) {
        int k0 = k - k % paso;
        Vert *v = &m[desde + k * salto], *a = &m[desde + k0 * salto], *b = &m[desde + (k0 + paso) * salto];
        if (k == k0 || ((v->fuera | a->fuera | b->fuera) & 1)) continue;
        v->sx = (int16_t)(a->sx + (b->sx - a->sx) * (k - k0) / paso);
        v->sy = (int16_t)(a->sy + (b->sy - a->sy) * (k - k0) / paso);
    }
}

// Cuadrilátero a-b (arriba o borde lejano), d-c, subdividido en n x n (1, 2 o 4) con la textura de v0 a v1.
// bordes: subdivisión de la cara vecina en cada lado (arriba, derecha, abajo, izquierda); NULL si no hay.
static void cara_dividida(const Punto *a, const Punto *b, const Punto *c, const Punto *d, int tex, int n, int capa,
                          int v0, int v1, const uint8_t *bordes)
{
    Vert *m = MALLA;
    int i, j, k = n >> 1;                 // desplazamiento: n = 1, 2, 4 -> 0, 1, 2
    if (n == 4) {                         // si las cuatro esquinas quedan del mismo lado afuera, no se subdivide
        video_vertice(&m[0], a->x, a->y, a->z); video_vertice(&m[1], b->x, b->y, b->z);
        video_vertice(&m[2], c->x, c->y, c->z); video_vertice(&m[3], d->x, d->y, d->z);
        if (m[0].fuera & m[1].fuera & m[2].fuera & m[3].fuera) return;
    }
    for (j = 0; j <= n; j++) {
        int x, y, z, r, g, bl, dx, dy, dz, dr, dg, db, ix, iy, iz, ir, ig, ib;
        Vert *v = &m[j * (n + 1)];
        int tv = v0 + ((j * (v1 - v0)) >> k);
#define MEZCLA(p, q) ((p) + ((((q) - (p)) * j) >> k))
        x = MEZCLA(a->x, d->x); y = MEZCLA(a->y, d->y); z = MEZCLA(a->z, d->z);
        r = MEZCLA(a->r, d->r); g = MEZCLA(a->g, d->g); bl = MEZCLA(a->b, d->b);
        ix = MEZCLA(b->x, c->x); iy = MEZCLA(b->y, c->y); iz = MEZCLA(b->z, c->z);
        ir = MEZCLA(b->r, c->r); ig = MEZCLA(b->g, c->g); ib = MEZCLA(b->b, c->b);
#undef MEZCLA
        dx = (ix - x) >> k; dy = (iy - y) >> k; dz = (iz - z) >> k;
        dr = (ir - r) >> k; dg = (ig - g) >> k; db = (ib - bl) >> k;
        for (i = 0; i <= n; i++, v++) {
            video_vertice(v, x, y, z);
            video_color(v, r, g, bl);
            v->u = (int16_t)((i * 64) >> k);
            v->v = (int16_t)tv;
            x += dx; y += dy; z += dz; r += dr; g += dg; bl += db;
        }
    }
    if (bordes) {
        coser(m, 0, 1, n, bordes[0]);
        coser(m, n, n + 1, n, bordes[1]);
        coser(m, n * (n + 1), 1, n, bordes[2]);
        coser(m, 0, n + 1, n, bordes[3]);
    }
    for (j = 0; j < n; j++) {
        const Vert *q = &m[j * (n + 1)];
        for (i = 0; i < n; i++, q++) {
            const Vert *p0 = q, *p1 = q + 1, *p2 = q + n + 2, *p3 = q + n + 1;
            if (p0->fuera & p1->fuera & p2->fuera & p3->fuera) continue;
            video_cara4(p0, p1, p2, p3, tex, capa ? capa : video_capa_z((p0->z + p1->z + p2->z + p3->z) >> 2));
        }
    }
}

static int nivel_max = 4;
void mundo_detalle(int n) { nivel_max = n; }

static int division(const Camara *c, int x, int z)
{
    int dx = x - c->x, dz = z - c->z;
    int d = MAXIMO(ABS(dx), ABS(dz)) + (MINIMO(ABS(dx), ABS(dz)) >> 1);
    if (d < CELDA * 7 / 8) return nivel_max;
    if (d < CELDA * 2) return MINIMO(2, nivel_max);
    return 1;
}

// Subdivisión de la celda abierta vecina; 0 si no hay celda abierta.
static int nivel_vecino(const Camara *cam, int x, int z)
{
    char c = mundo_celda(x, z);
    if (c == ' ' || (es_muro(c) && c != 'V')) return 0;
    return division(cam, CEL(x), CEL(z));
}

static void punto(Punto *p, int x, int y, int z, const uint8_t *l, int f)
{
    p->x = x; p->y = y; p->z = z;
    p->r = l[0] * f >> 8; p->g = l[1] * f >> 8; p->b = l[2] * f >> 8;
}

// Cara vertical de la celda abierta (ox,oz) hacia el vecino en la dirección d (0 este, 1 norte, 2 oeste, 3 sur).
static void cara_muro(const Camara *cam, int ox, int oz, int d, int tex, int y_abajo, int y_arriba, int v0)
{
    static const int8_t e0[4][2] = { {1, 1}, {0, 1}, {0, 0}, {1, 0} };   // esquina izquierda mirando hacia la cara
    static const int8_t e1[4][2] = { {1, 0}, {1, 1}, {0, 1}, {0, 0} };
    static const int8_t li[4][2] = { {2, 1}, {3, 2}, {0, 3}, {1, 0} };
    int c = oz * W + ox, x0, z0, x1, z1, n, f;
    Punto a, b, cc, dd;
    x0 = (ox + e0[d][0]) * CELDA; z0 = (oz + e0[d][1]) * CELDA;
    x1 = (ox + e1[d][0]) * CELDA; z1 = (oz + e1[d][1]) * CELDA;
    f = (d & 1) ? 248 : 216;                       // las caras este y oeste, un poco más oscuras
    {   // los muros altos se pierden en la oscuridad del techo
        int fa = y_arriba <= -ALTO_MURO ? f >> 4 : f * 3 >> 2;
        punto(&a, x0, y_arriba, z0, luz[c][li[d][0]], fa);
        punto(&b, x1, y_arriba, z1, luz[c][li[d][1]], fa);
    }
    punto(&cc, x1, y_abajo, z1, luz[c][li[d][1]], f);
    punto(&dd, x0, y_abajo, z0, luz[c][li[d][0]], f);
    n = division(cam, CEL(ox), CEL(oz));       // la misma que su piso
    {
        uint8_t bordes[4] = { 0, 0, 0, 0 };
        if (n > 1) {
            int dx = e0[d][0] - e1[d][0], dz = e0[d][1] - e1[d][1];
            bordes[3] = (uint8_t)nivel_vecino(cam, ox + dx, oz + dz);
            bordes[1] = (uint8_t)nivel_vecino(cam, ox - dx, oz - dz);
        }
        cara_dividida(&a, &b, &cc, &dd, tex, n, 0, v0, 64, bordes);
    }
}

static int textura_muro(char c)
{
    switch (c) {
    case 'B': return TEX_LADRILLO;
    case 'M': return TEX_METAL;
    case 'E': return TEX_ESTANTERIA;
    case 'G': return TEX_PORTON;
    case 'X': return TEX_SALIDA;
    case 'V': return TEX_REJA;
    case 'H': return TEX_TABLERO;
    }
    return TEX_MURO;
}

static int textura_piso(char c)
{
    switch (c) {
    case ',': return TEX_PISO_FRANJA;
    case ';': return TEX_ASFALTO;
    case ':': return TEX_PASTO;
    case 'o': return TEX_BALDOSA;
    }
    return TEX_CONCRETO;
}

static void dibujar_piso(const Camara *cam, int x, int z, int tex)
{
    int c = z * W + x, x0 = x * CELDA, z0 = z * CELDA, n;
    Punto a, b, cc, d;
    punto(&a, x0, 0, z0 + CELDA, luz[c][3], 256);
    punto(&b, x0 + CELDA, 0, z0 + CELDA, luz[c][2], 256);
    punto(&cc, x0 + CELDA, 0, z0, luz[c][1], 256);
    punto(&d, x0, 0, z0, luz[c][0], 256);
    n = division(cam, x0 + CELDA / 2, z0 + CELDA / 2);
    {
        uint8_t bordes[4] = { 0, 0, 0, 0 };
        if (n > 1) {
            bordes[0] = (uint8_t)nivel_vecino(cam, x, z + 1);
            bordes[1] = (uint8_t)nivel_vecino(cam, x + 1, z);
            bordes[2] = (uint8_t)nivel_vecino(cam, x, z - 1);
            bordes[3] = (uint8_t)nivel_vecino(cam, x - 1, z);
        }
        cara_dividida(&a, &b, &cc, &d, tex, n, CAPA_PISO, 0, 64, bordes);
    }
}

static void dibujar_porton(const Camara *cam, const Porton *p)
{
    int x0 = p->cx * CELDA, z0 = p->cz * CELDA, c = p->cz * W + p->cx;
    int caida = 150 + ((ALTO_MURO - 150) * p->anim >> 8);   // recogido arriba cuando está abierto
    int ax, az, bx, bz, i;
    Punto a, b, cc, d;
    if (p->eje_x) { ax = x0; bx = x0 + CELDA; az = bz = z0 + CELDA / 2; }
    else { az = z0; bz = z0 + CELDA; ax = bx = x0 + CELDA / 2; }
    punto(&a, ax, -ALTO_MURO, az, luz_centro[c], 220);
    punto(&b, bx, -ALTO_MURO, bz, luz_centro[c], 220);
    punto(&cc, bx, -ALTO_MURO + caida, bz, luz_centro[c], 270);
    punto(&d, ax, -ALTO_MURO + caida, az, luz_centro[c], 270);
    cara_dividida(&a, &b, &cc, &d, TEX_PORTON, division(cam, x0 + CELDA / 2, z0 + CELDA / 2), 0, 64 - (caida * 64 / ALTO_MURO), 64, NULL);
    for (i = 0; i < 2; i++) {   // guías laterales, marcan dónde hay un portón
        Vert q[4];
        int gx = i ? bx : ax, gz = i ? bz : az;
        int hx = p->eje_x ? (i ? -30 : 30) : 0, hz = p->eje_x ? 0 : (i ? -30 : 30);
        int k;
        video_vertice(&q[0], gx, -ALTO_MURO, gz);
        video_vertice(&q[1], gx + hx, -ALTO_MURO, gz + hz);
        video_vertice(&q[2], gx + hx, 0, gz + hz);
        video_vertice(&q[3], gx, 0, gz);
        for (k = 0; k < 4; k++) video_color(&q[k], 210, 150, 40);
        video_cara(q, 4, -1, video_capa_z((q[0].z + q[2].z) >> 1) - 2);
    }
}

void mundo_caja(const Camara *cam, const Caja *k)
{
    int y1 = -(k->base), y0 = -(k->base + k->alto);
    int mx = (k->x0 + k->x1) / 2, mz = (k->z0 + k->z1) / 2;
    int l[3], n, cara;
    uint8_t lz[3];
    Punto a, b, c, d;
    mundo_luz_en(mx, mz, &l[0], &l[1], &l[2]);
    lz[0] = (uint8_t)l[0]; lz[1] = (uint8_t)l[1]; lz[2] = (uint8_t)l[2];
    n = division(cam, mx, mz);
    n = MINIMO(n, 2);
    for (cara = 0; cara < 4; cara++) {
        int ax, az, bx, bz, f;
        switch (cara) {
        case 0: if (cam->x <= k->x1) continue; ax = k->x1; az = k->z1; bx = k->x1; bz = k->z0; f = 208; break;
        case 1: if (cam->z <= k->z1) continue; ax = k->x0; az = k->z1; bx = k->x1; bz = k->z1; f = 244; break;
        case 2: if (cam->x >= k->x0) continue; ax = k->x0; az = k->z0; bx = k->x0; bz = k->z1; f = 208; break;
        default: if (cam->z >= k->z0) continue; ax = k->x1; az = k->z0; bx = k->x0; bz = k->z0; f = 244; break;
        }
        punto(&a, ax, y0, az, lz, f);
        punto(&b, bx, y0, bz, lz, f);
        punto(&c, bx, y1, bz, lz, f * 3 >> 2);
        punto(&d, ax, y1, az, lz, f * 3 >> 2);
        cara_dividida(&a, &b, &c, &d, k->textura, n, 0, 0, 64, NULL);
    }
    if (cam->y < y0) {
        punto(&a, k->x0, y0, k->z1, lz, 280);
        punto(&b, k->x1, y0, k->z1, lz, 280);
        punto(&c, k->x1, y0, k->z0, lz, 280);
        punto(&d, k->x0, y0, k->z0, lz, 280);
        cara_dividida(&a, &b, &c, &d, k->tapa, n, 0, 0, 64, NULL);
    }
}

void mundo_cuadro_suelo(int x0, int z0, int x1, int z1, int r, int g, int b, int capa, int semi)
{
    Vert q[4];
    int i;
    video_vertice(&q[0], x0, -2, z1);
    video_vertice(&q[1], x1, -2, z1);
    video_vertice(&q[2], x1, -2, z0);
    video_vertice(&q[3], x0, -2, z0);
    for (i = 0; i < 4; i++) { q[i].r = (uint8_t)r; q[i].g = (uint8_t)g; q[i].b = (uint8_t)b; q[i].u = q[i].v = 0; }
    if (semi) video_cara_semi(q, 4, capa, semi - 1);
    else video_cara(q, 4, -1, capa);
}

void mundo_dibujar(const Camara *cam, int radio)
{
    int s = seno(cam->giro), co = coseno(cam->giro);
    int ccx = cam->x / CELDA, ccz = cam->z / CELDA, x, z, i, d;
    static const int8_t vx[4] = { 1, 0, -1, 0 }, vz[4] = { 0, 1, 0, -1 };

    for (z = MAXIMO(ccz - radio, 0); z <= MINIMO(ccz + radio, H - 1); z++) {
        for (x = MAXIMO(ccx - radio, 0); x <= MINIMO(ccx + radio, W - 1); x++) {
            int dx = CEL(x) - cam->x, dz = CEL(z) - cam->z;
            int adelante = (s * dx + co * dz) >> 12, lado = (co * dx - s * dz) >> 12;
            char c = celdas[z * W + x];
            if (adelante < -CELDA || ABS(lado) > adelante * 7 / 8 + CELDA + CELDA / 2) continue;
            if (adelante > radio * CELDA) continue;
            if (es_muro(c) && c != 'V') continue;
            if (c == 'V') { dibujar_piso(cam, x, z, TEX_ASFALTO); }
            else dibujar_piso(cam, x, z, textura_piso(c));
            // caras de los vecinos sólidos, vistas desde esta celda
            for (d = 0; d < 4; d++) {
                int nx = x + vx[d], nz = z + vz[d];
                char m = mundo_celda(nx, nz);
                int plano;
                if (!es_muro(m) || m == ' ') continue;
                plano = d == 0 ? (x + 1) * CELDA : d == 1 ? (z + 1) * CELDA : d == 2 ? x * CELDA : z * CELDA;
                if (d == 0 ? cam->x >= plano : d == 1 ? cam->z >= plano : d == 2 ? cam->x <= plano : cam->z <= plano) continue;
                if (m == 'E') cara_muro(cam, x, z, d, TEX_ESTANTERIA, 0, -ALTO_ESTANTE, 0);
                else if (m == 'V') cara_muro(cam, x, z, d, TEX_REJA, 0, -ALTO_ESTANTE, 0);
                else cara_muro(cam, x, z, d, textura_muro(m), 0, -ALTO_MURO, 0);
            }
        }
    }
    // tapas de las estanterías y muro que asoma por encima de ellas
    for (z = MAXIMO(ccz - radio, 0); z <= MINIMO(ccz + radio, H - 1); z++) {
        for (x = MAXIMO(ccx - radio, 0); x <= MINIMO(ccx + radio, W - 1); x++) {
            int dx, dz, adelante, lado, c = z * W + x;
            const uint8_t *l = NULL;
            if (celdas[c] != 'E') continue;
            dx = CEL(x) - cam->x; dz = CEL(z) - cam->z;
            adelante = (s * dx + co * dz) >> 12; lado = (co * dx - s * dz) >> 12;
            if (adelante < -CELDA || adelante > radio * CELDA || ABS(lado) > adelante + CELDA * 3 / 2) continue;
            for (d = 0; d < 4; d++) {
                int nx = x + vx[d], nz = z + vz[d];
                char m = mundo_celda(nx, nz);
                if (!es_muro(m) && nx >= 0 && nz >= 0 && nx < W && nz < H) { l = luz_centro[nz * W + nx]; break; }
            }
            if (!l) continue;
            if (cam->y < -ALTO_ESTANTE) {
                Punto a, b, cc, dd;
                int x0 = x * CELDA, z0 = z * CELDA;
                punto(&a, x0, -ALTO_ESTANTE, z0 + CELDA, l, 190);
                punto(&b, x0 + CELDA, -ALTO_ESTANTE, z0 + CELDA, l, 190);
                punto(&cc, x0 + CELDA, -ALTO_ESTANTE, z0, l, 190);
                punto(&dd, x0, -ALTO_ESTANTE, z0, l, 190);
                cara_dividida(&a, &b, &cc, &dd, TEX_CARTON, MINIMO(division(cam, CEL(x), CEL(z)), 2), 0, 0, 64, NULL);
            }
        }
    }
    for (i = 0; i < n_cajas; i++) {
        const Caja *k = &cajas[i];
        if (k->textura == TEX_INVISIBLE) continue;
        int dx = (k->x0 + k->x1) / 2 - cam->x, dz = (k->z0 + k->z1) / 2 - cam->z;
        int adelante = (s * dx + co * dz) >> 12, lado = (co * dx - s * dz) >> 12;
        if (adelante < -CELDA || adelante > radio * CELDA || ABS(lado) > adelante + CELDA * 2) continue;
        mundo_caja(cam, k);
    }
    for (i = 0; i < n_portones; i++) {
        int dx = CEL(portones[i].cx) - cam->x, dz = CEL(portones[i].cz) - cam->z;
        int adelante = (s * dx + co * dz) >> 12, lado = (co * dx - s * dz) >> 12;
        if (adelante < -CELDA || adelante > radio * CELDA || ABS(lado) > adelante + CELDA * 2) continue;
        dibujar_porton(cam, &portones[i]);
    }
}

// ------------------------------------------------------------------ rutas (anchura primero)

void ruta_pedir(Busqueda *b, int x0, int z0, int x1, int z1, const uint8_t *evitar, int cruza)
{
    int i;
    for (i = 0; i < W * H; i++) b->previo[i] = 0;
    b->origen = z0 * W + x0;
    b->destino = z1 * W + x1;
    b->evitar = evitar;
    b->cruza_portones = cruza;
    b->cabeza = 0;
    b->fin = 1;
    b->cola[0] = (uint16_t)b->origen;
    b->previo[b->origen] = 5;
    b->estado = (b->origen == b->destino) ? 1 : 0;
}

int ruta_paso(Busqueda *b, int presupuesto)
{
    static const int8_t vx[4] = { 1, 0, -1, 0 }, vz[4] = { 0, 1, 0, -1 };
    while (b->estado == 0 && presupuesto-- > 0) {
        int c, x, z, d;
        if (b->cabeza >= b->fin) { b->estado = -1; break; }
        c = b->cola[b->cabeza++];
        x = c % W; z = c / W;
        for (d = 0; d < 4; d++) {
            int nx = x + vx[d], nz = z + vz[d], n = nz * W + nx;
            if (nx < 0 || nz < 0 || nx >= W || nz >= H || b->previo[n]) continue;
            if (!mundo_libre(nx, nz) && !(b->cruza_portones && celdas[n] == 'P')) continue;
            if (b->evitar && b->evitar[n] && n != b->destino) continue;
            b->previo[n] = (uint8_t)(d + 1);
            b->cola[b->fin++] = (uint16_t)n;
            if (n == b->destino) { b->estado = 1; break; }
        }
    }
    return b->estado;
}

void ruta_sacar(const Busqueda *b, Ruta *r)
{
    static const int8_t vx[4] = { 1, 0, -1, 0 }, vz[4] = { 0, 1, 0, -1 };
    int c = b->destino, n = 0, i;
    r->n = r->i = 0;
    if (b->estado != 1) return;
    while (c != b->origen && n < 128) {
        int d = b->previo[c] - 1;
        r->x[n] = (uint8_t)(c % W);
        r->z[n] = (uint8_t)(c / W);
        n++;
        c -= vz[d] * W + vx[d];
    }
    for (i = 0; i < n / 2; i++) {
        uint8_t t = r->x[i]; r->x[i] = r->x[n - 1 - i]; r->x[n - 1 - i] = t;
        t = r->z[i]; r->z[i] = r->z[n - 1 - i]; r->z[n - 1 - i] = t;
    }
    r->n = n;
}
