// Búsqueda a lo ancho sobre las celdas, con diagonales. Un solo área de trabajo: las búsquedas hacen cola.
#include "ruta.h"

#define POR_PASO 56
#define COLA_MAX 16

static uint8_t de[LADO_MAX * LADO_MAX];         // 0 sin visitar; 1..8 dirección por la que se llegó; 9 origen
static uint16_t cola[LADO_MAX * LADO_MAX];
static int cabeza, fin, meta, origen, mejor, mejor_d;
static Ruta *actual, *espera[COLA_MAX];
static int n_espera;
static uint8_t libre[LADO_MAX * LADO_MAX];      // caché de ruta_transitable, se rehace en cada búsqueda

static const int8_t vx[8] = { 0, 1, 0, -1, 1, 1, -1, -1 };
static const int8_t vz[8] = { 1, 0, -1, 0, 1, -1, -1, 1 };

// Sobre foso o agua se camina si hay un puente o un tablón.
static int altura_celda(int cx, int cz)
{
    int x = (cx << 8) + 128, z = (cz << 8) + 128, h = nivel_piso_celda(cx, cz, x, z), m = nivel_material(x, z);
    if (m == MAT_AGUA || m == MAT_FOSO) h = suelo_en(x, z, 4000, 0, NULL);
    return h;
}

int ruta_transitable(int cx, int cz)
{
    int m, x, z, h;
    if ((unsigned)cx >= g_niv->ancho || (unsigned)cz >= g_niv->alto) return 0;
    x = (cx << 8) + 128; z = (cz << 8) + 128;
    m = nivel_material(x, z);
    if (m == MAT_MURO || m == MAT_ESTANTE || m == MAT_REJA) return 0;
    h = altura_celda(cx, cz);
    if ((m == MAT_AGUA || m == MAT_FOSO) && h <= nivel_piso(x, z) + 8) return 0;
    return fisica_libre(x, z, 70, h + 8, 300, -1);
}

static int celda_libre(int cx, int cz)
{
    int i = cz * g_niv->ancho + cx;
    if ((unsigned)cx >= g_niv->ancho || (unsigned)cz >= g_niv->alto) return 0;
    if (!libre[i]) libre[i] = ruta_transitable(cx, cz) ? 2 : 1;
    return libre[i] == 2;
}

// Entre dos celdas vecinas se sube o baja hasta 0,5 m, medido sobre el borde que comparten.
static int pasa(int cx, int cz, int nx, int nz)
{
    int bx = ((cx + nx) << 7) + 128, bz = ((cz + nz) << 7) + 128;
    int a, b;
    if (!celda_libre(nx, nz)) return 0;
    a = nivel_piso_celda(cx, cz, bx, bz);
    b = nivel_piso_celda(nx, nz, bx, bz);
    {
        int m0 = nivel_material((cx << 8) + 128, (cz << 8) + 128), m1 = nivel_material((nx << 8) + 128, (nz << 8) + 128);
        if (m0 == MAT_AGUA || m0 == MAT_FOSO) a = altura_celda(cx, cz);
        if (m1 == MAT_AGUA || m1 == MAT_FOSO) b = altura_celda(nx, nz);
    }
    return ABS(a - b) <= 2 * PASO_ALTURA;
}

int ruta_recta(int x0, int z0, int x1, int z1)
{
    int d = distancia(x1 - x0, z1 - z0), n = d / 96 + 1, i, h = nivel_piso(x0, z0);
    for (i = 1; i <= n; i++) {
        int x = x0 + (x1 - x0) * i / n, z = z0 + (z1 - z0) * i / n, y = nivel_piso(x, z);
        if (ABS(y - h) > 100) return 0;
        h = y;
        if (!ruta_transitable(x >> 8, z >> 8)) return 0;
    }
    return 1;
}

void ruta_iniciar(void) { actual = NULL; n_espera = 0; }

void ruta_cancelar(Ruta *r)
{
    int i;
    if (actual == r) actual = NULL;
    for (i = 0; i < n_espera; i++)
        if (espera[i] == r) { espera[i] = espera[--n_espera]; break; }
    r->pendiente = r->n = r->i = 0;
}

void ruta_pedir(Ruta *r, int x, int z, int dx, int dz)
{
    ruta_cancelar(r);
    r->dx = dx; r->dz = dz;
    // sin obstáculos en el medio no hace falta buscar
    if (ruta_recta(x, z, dx, dz) || n_espera >= COLA_MAX) return;
    r->pendiente = 1;
    r->celdas[0] = (uint16_t)((z >> 8) * g_niv->ancho + (x >> 8));      // de dónde sale
    espera[n_espera++] = r;
}

static void empezar(Ruta *r)
{
    int i, w = g_niv->ancho, n = w * g_niv->alto;
    for (i = 0; i < n; i++) de[i] = libre[i] = 0;
    origen = r->celdas[0];
    meta = ACOTAR(r->dz >> 8, 0, g_niv->alto - 1) * w + ACOTAR(r->dx >> 8, 0, w - 1);
    cabeza = 0; fin = 1; cola[0] = (uint16_t)origen; de[origen] = 9;
    mejor = origen; mejor_d = 1 << 30;
    actual = r;
}

static void terminar(void)
{
    int w = g_niv->ancho, c = mejor, largo = 0, i;
    static uint16_t camino[LADO_MAX * 8];
    while (c != origen && largo < (int)(sizeof(camino) / 2)) {
        int d = de[c] - 1;
        camino[largo++] = (uint16_t)c;
        c -= vz[d] * w + vx[d];
    }
    actual->n = MINIMO(largo, RUTA_MAX);
    for (i = 0; i < actual->n; i++) actual->celdas[i] = camino[largo - 1 - i];
    actual->i = 0;
    actual->pendiente = 0;
    actual = NULL;
}

void ruta_paso(void)
{
    int k, w, n = POR_PASO;
    if (!actual) {
        if (!n_espera) return;
        empezar(espera[0]);
        for (k = 1; k < n_espera; k++) espera[k - 1] = espera[k];
        n_espera--;
    }
    w = g_niv->ancho;
    while (n-- > 0 && cabeza < fin) {
        int c = cola[cabeza++], cx = c % w, cz = c / w;
        int d = ABS(cx - meta % w) + ABS(cz - meta / w);
        if (d < mejor_d) { mejor_d = d; mejor = c; }        // si no se llega, lo más cerca posible
        if (c == meta) { terminar(); return; }
        for (k = 0; k < 8; k++) {
            int nx = cx + vx[k], nz = cz + vz[k], ni = nz * w + nx;
            if ((unsigned)nx >= (unsigned)w || (unsigned)nz >= g_niv->alto || de[ni]) continue;
            if (!pasa(cx, cz, nx, nz)) continue;
            // en diagonal no se cortan esquinas
            if (k >= 4 && (!pasa(cx, cz, nx, cz) || !pasa(cx, cz, cx, nz))) continue;
            de[ni] = (uint8_t)(k + 1);
            cola[fin++] = (uint16_t)ni;
        }
    }
    if (cabeza >= fin) terminar();
}

int ruta_siguiente(Ruta *r, int x, int z, int *tx, int *tz)
{
    int w = g_niv->ancho;
    if (r->pendiente) return -1;                            // todavía buscando
    while (r->i < r->n) {
        int c = r->celdas[r->i];
        *tx = ((c % w) << 8) + 128;
        *tz = ((c / w) << 8) + 128;
        if (distancia(*tx - x, *tz - z) > 110) return 1;
        r->i++;
    }
    *tx = r->dx; *tz = r->dz;
    return distancia(*tx - x, *tz - z) > 48;
}
