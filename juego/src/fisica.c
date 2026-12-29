#include "fisica.h"

CajaFija puertas[PUERTAS_MAX];
int n_puertas;
// Índice por celda de las cajas fijas del nivel: solo se miran las que quedan a menos de ALCANCE_INDICE de la celda.
#define POR_CELDA 4
#define ALCANCE_INDICE 200
#define MUCHAS 255              // más de POR_CELDA: se recorren todas
static uint8_t indice[LADO_MAX * LADO_MAX][POR_CELDA], indice_n[LADO_MAX * LADO_MAX];

// Deja en *l las cajas que pueden tocar un círculo de radio r en (x, z) y devuelve cuántas; *l nulo = todas, en orden.
static inline int candidatas(int x, int z, int r, const uint8_t **l)
{
    int cx = x >> 8, cz = z >> 8, i;
    *l = NULL;
    if (r > 128 || (unsigned)cx >= g_niv->ancho || (unsigned)cz >= g_niv->alto) return g_niv->n_cajas;
    i = cz * g_niv->ancho + cx;
    if (indice_n[i] == MUCHAS) return g_niv->n_cajas;
    *l = indice[i];
    return indice_n[i];
}

static void indexar(void)
{
    int i, cx, cz, w = g_niv->ancho, h = g_niv->alto;
    for (i = 0; i < w * h; i++) indice_n[i] = 0;
    for (i = 0; i < g_niv->n_cajas; i++) {
        const CajaFija *c = &g_niv->cajas[i];
        int x0 = MAXIMO((c->x0 - ALCANCE_INDICE) >> 8, 0), x1 = MINIMO((c->x1 + ALCANCE_INDICE) >> 8, w - 1);
        int z0 = MAXIMO((c->z0 - ALCANCE_INDICE) >> 8, 0), z1 = MINIMO((c->z1 + ALCANCE_INDICE) >> 8, h - 1);
        for (cz = z0; cz <= z1; cz++)
            for (cx = x0; cx <= x1; cx++) {
                int k = cz * w + cx;
                if (indice_n[k] == MUCHAS) continue;
                if (indice_n[k] == POR_CELDA || i >= 256) indice_n[k] = MUCHAS;
                else indice[k][indice_n[k]++] = (uint8_t)i;
            }
    }
}

// Caja número i de las candidatas («lista», «nl»), contando después las puertas.
#define N_CAJAS (nl + n_puertas)
#define CAJA(i) ((i) < nl ? &g_niv->cajas[lista ? lista[i] : (i)] : &puertas[(i) - nl])

Movil moviles[MOVILES_MAX];
int n_moviles;

void fisica_iniciar(void)
{
    int i;
    indexar();
    n_moviles = 0;
    for (i = 0; i < g_niv->n_objetos && n_moviles < MOVILES_MAX; i++) {
        const Objeto *o = &g_niv->objetos[i];
        Movil *m = &moviles[n_moviles];
        if (o->tipo != OBJ_CAJON && o->tipo != OBJ_PLATAFORMA) continue;
        m->tipo = o->tipo == OBJ_CAJON ? MOV_CAJON : MOV_PLATAFORMA;
        m->metal = m->de_zona = 0;
        m->estado = CAJ_QUIETO;
        m->sostenido = 0;
        m->x = m->ox = o->x; m->y = m->oy = o->y; m->z = m->oz = o->z;
        m->medio = MEDIO_CAJON; m->alto = ALTO_CAJON;
        if (m->tipo == MOV_PLATAFORMA) {
            m->bx = o->p[0]; m->bz = o->p[1];
            m->medio = o->p[2]; m->alto = o->p[3]; m->vel = o->p[4]; m->espera = o->p[5];
        }
        m->t = 0; m->sentido = 1; m->vy = m->dx = m->dz = 0;
        n_moviles++;
    }
}

void fisica_reponer(void)
{
    int i;
    for (i = 0; i < n_moviles; i++) {
        Movil *m = &moviles[i];
        if (m->tipo != MOV_CAJON) continue;
        m->x = m->ox; m->y = m->oy; m->z = m->oz;
        m->estado = CAJ_QUIETO; m->vy = 0; m->t = 0; m->sostenido = 0; m->de_zona = 0;
    }
}

static inline int solapa(const Movil *m, int x0, int z0, int x1, int z1)
{
    return m->x - m->medio < x1 && m->x + m->medio > x0 && m->z - m->medio < z1 && m->z + m->medio > z0;
}

static int movil_presente(const Movil *m) { return m->estado != CAJ_PERDIDO; }

// El apoyo más alto en el punto, sin superar el límite.
static int apoyo_punto(int x, int z, int limite, int ignorar, Apoyo *a)
{
    const uint8_t *lista;
    int nl = candidatas(x, z, 0, &lista);
    int i, y = nivel_piso(x, z), mat = nivel_material(x, z), mov = -1;
    if (y > limite) y = -ALTURA_FUERA;
    for (i = 0; i < N_CAJAS; i++) {
        const CajaFija *c = CAJA(i);
        if (x >= c->x0 && x < c->x1 && z >= c->z0 && z < c->z1 && c->y1 <= limite && c->y1 > y) {
            y = c->y1; mat = c->material; mov = -1;
        }
    }
    for (i = 0; i < n_moviles; i++) {
        const Movil *m = &moviles[i];
        int t = m->y + m->alto;
        if (i == ignorar || !movil_presente(m)) continue;
        if (ABS(x - m->x) <= m->medio && ABS(z - m->z) <= m->medio && t <= limite && t >= y) {
            y = t; mat = MAT_MADERA; mov = i;
        }
    }
    if (a) { a->y = y; a->material = mat; a->movil = mov; }
    return y;
}

int suelo_en(int x, int z, int y, int radio, Apoyo *a)
{
    static const int8_t dir[4][2] = { {1, 0}, {-1, 0}, {0, 1}, {0, -1} };
    Apoyo c, p;
    int i, lim = y + SUBE_SOLO;
    apoyo_punto(x, z, lim, -1, &c);
    if (radio && c.y < y - SUBE_SOLO) {             // parado en la orilla
        for (i = 0; i < 4; i++) {
            apoyo_punto(x + dir[i][0] * radio, z + dir[i][1] * radio, lim, -1, &p);
            if (p.y > c.y && p.y >= y - SUBE_SOLO && p.material != MAT_AGUA && p.material != MAT_FOSO) c = p;
        }
    }
    if (a) *a = c;
    return c.y;
}

// Círculo contra rectángulo: si se enciman, se saca por el camino más corto. Con «solo_cara» se ignoran las
// esquinas: así la junta entre dos celdas de una misma pared no traba al que se desliza por ella.
static int apartar_rect(int *px, int *pz, int x0, int z0, int x1, int z1, int r, int solo_cara)
{
    int cx = ACOTAR(*px, x0, x1), cz = ACOTAR(*pz, z0, z1);
    int dx = *px - cx, dz = *pz - cz;
    if (solo_cara && dx && dz) return 0;
    if (dx || dz) {
        int d2 = dx * dx + dz * dz, d;
        if (ABS(dx) >= r || ABS(dz) >= r || d2 >= (r - 1) * (r - 1)) return 0;
        d = raiz((uint32_t)d2);
        if (!d) d = 1;
        *px = cx + dx * r / d;
        *pz = cz + dz * r / d;
    } else {
        int a = *px - x0, b = x1 - *px, c = *pz - z0, e = z1 - *pz;
        int m = MINIMO(MINIMO(a, b), MINIMO(c, e));
        if (m == a) *px = x0 - r;
        else if (m == b) *px = x1 + r;
        else if (m == c) *pz = z0 - r;
        else *pz = z1 + r;
    }
    return 1;
}

int fisica_apartar(int *x, int *z, int y, int radio, int alto, int ignorar)
{
    const uint8_t *lista;
    int nl = candidatas(*x, *z, radio, &lista);
    int vuelta, movido = 0;
    for (vuelta = 0; vuelta < 3; vuelta++) {
        int i, cx, cz, pase, cambio = 0;
        int x0 = (*x - radio) >> 8, x1 = (*x + radio) >> 8, z0 = (*z - radio) >> 8, z1 = (*z + radio) >> 8;
        // primero las caras y después las esquinas
        for (pase = 0; pase < 2; pase++) {
        for (cz = z0; cz <= z1; cz++)
            for (cx = x0; cx <= x1; cx++) {
                int px = ACOTAR(*x, cx << 8, (cx << 8) + 255), pz = ACOTAR(*z, cz << 8, (cz << 8) + 255);
                if (nivel_piso_celda(cx, cz, px, pz) > y + SUBE_SOLO)
                    cambio |= apartar_rect(x, z, cx << 8, cz << 8, (cx << 8) + 256, (cz << 8) + 256, radio, !pase);
            }
        for (i = 0; i < N_CAJAS; i++) {
            const CajaFija *c = CAJA(i);
            if (c->y1 > y + SUBE_SOLO && c->y0 < y + alto)
                cambio |= apartar_rect(x, z, c->x0, c->z0, c->x1, c->z1, radio, !pase);
        }
        for (i = 0; i < n_moviles; i++) {
            const Movil *m = &moviles[i];
            if (i == ignorar || !movil_presente(m)) continue;
            if (m->y + m->alto > y + SUBE_SOLO && m->y < y + alto)
                cambio |= apartar_rect(x, z, m->x - m->medio, m->z - m->medio, m->x + m->medio, m->z + m->medio, radio, !pase);
        }
        }
        movido |= cambio;
        if (!cambio) break;
    }
    return movido;
}

int fisica_libre(int x, int z, int medio, int y, int alto, int ignorar)
{
    const uint8_t *lista;
    int nl = candidatas(x, z, medio, &lista);
    int i, cx, cz;
    int x0 = x - medio, x1 = x + medio, z0 = z - medio, z1 = z + medio;
    for (cz = z0 >> 8; cz <= (z1 - 1) >> 8; cz++)
        for (cx = x0 >> 8; cx <= (x1 - 1) >> 8; cx++) {
            int px = ACOTAR(x, cx << 8, (cx << 8) + 255), pz = ACOTAR(z, cz << 8, (cz << 8) + 255);
            if (nivel_piso_celda(cx, cz, px, pz) > y + 8) return 0;
        }
    for (i = 0; i < N_CAJAS; i++) {
        const CajaFija *c = CAJA(i);
        if (x0 < c->x1 && x1 > c->x0 && z0 < c->z1 && z1 > c->z0 && c->y1 > y + 8 && c->y0 < y + alto) return 0;
    }
    for (i = 0; i < n_moviles; i++) {
        const Movil *m = &moviles[i];
        if (i == ignorar || !movil_presente(m)) continue;
        if (solapa(m, x0, z0, x1, z1) && m->y + m->alto > y + 8 && m->y < y + alto) return 0;
    }
    return 1;
}

int fisica_techo(int x, int z, int radio, int y)
{
    const uint8_t *lista;
    int nl = candidatas(x, z, radio, &lista);
    int i, t = ALTURA_FUERA;
    for (i = 0; i < N_CAJAS; i++) {
        const CajaFija *c = CAJA(i);
        if (c->y0 >= y + SUBE_SOLO && c->y0 < t && x + radio > c->x0 && x - radio < c->x1 && z + radio > c->z0 && z - radio < c->z1)
            t = c->y0;
    }
    return t;
}

int fisica_solido(int x, int y, int z, int margen)
{
    static const int8_t dir[5][2] = { {0, 0}, {1, 0}, {-1, 0}, {0, 1}, {0, -1} };
    int k;
    for (k = 0; k < (margen ? 5 : 1); k++)
        if (nivel_piso(x + dir[k][0] * margen, z + dir[k][1] * margen) > y - margen) return 1;
    return fisica_en_caja(x, y, z, margen);
}

int fisica_en_caja(int x, int y, int z, int margen)
{
    const uint8_t *lista;
    int nl = candidatas(x, z, margen, &lista);
    int i;
    for (i = 0; i < N_CAJAS; i++) {
        const CajaFija *c = CAJA(i);
        if (x > c->x0 - margen && x < c->x1 + margen && z > c->z0 - margen && z < c->z1 + margen
            && y > c->y0 - margen && y < c->y1 + margen) return 1;
    }
    for (i = 0; i < n_moviles; i++) {
        const Movil *m = &moviles[i];
        if (!movil_presente(m)) continue;
        if (ABS(x - m->x) < m->medio + margen && ABS(z - m->z) < m->medio + margen
            && y > m->y - margen && y < m->y + m->alto + margen) return 1;
    }
    return 0;
}

int fisica_borde(int x, int z, int y_desde, int *material)
{
    const uint8_t *lista;
    int nl = candidatas(x, z, 0, &lista);
    int i, y = nivel_piso(x, z), mat = nivel_material(x, z);
    for (i = 0; i < N_CAJAS; i++) {
        const CajaFija *c = CAJA(i);
        if (x >= c->x0 && x < c->x1 && z >= c->z0 && z < c->z1 && c->y1 > y && c->y0 < y_desde + ALTO_CUERPO + 176
            && c->y1 > y_desde) { y = c->y1; mat = c->material; }
    }
    for (i = 0; i < n_moviles; i++) {
        const Movil *m = &moviles[i];
        if (!movil_presente(m) || m->tipo != MOV_CAJON) continue;
        if (ABS(x - m->x) <= m->medio && ABS(z - m->z) <= m->medio && m->y + m->alto > y) { y = m->y + m->alto; mat = MAT_MADERA; }
    }
    if (material) *material = mat;
    return y;
}

static void paso_plataforma(Movil *m)
{
    int tx, tz, x = m->x, z = m->z;
    m->dx = m->dz = 0;
    if (m->t > 0) { m->t--; return; }
    tx = m->sentido > 0 ? m->bx : m->ox;
    tz = m->sentido > 0 ? m->bz : m->oz;
    m->x += ACOTAR(tx - m->x, -m->vel, m->vel);
    m->z += ACOTAR(tz - m->z, -m->vel, m->vel);
    m->dx = m->x - x; m->dz = m->z - z;
    if (m->x == tx && m->z == tz) { m->sentido = -m->sentido; m->t = m->espera; }
}

static void paso_cajon(Movil *m, int i)
{
    Apoyo a;
    int centro_x = (m->x & ~255) + 128, centro_z = (m->z & ~255) + 128, x = m->x, z = m->z;
    m->dx = m->dz = 0;
    if (m->de_zona) return;
    if (m->estado == CAJ_PERDIDO) {             // cayó al agua o a un foso: vuelve a su sitio
        if (++m->t > 45) {
            m->x = m->ox; m->y = m->oy; m->z = m->oz;
            m->estado = CAJ_QUIETO; m->t = 0; m->vy = 0;
        }
        return;
    }
    apoyo_punto(m->x, m->z, m->y + 8, i, &a);
    if (m->estado == CAJ_QUIETO && a.y < m->y - 16) { m->estado = CAJ_CAE; m->vy = 0; m->sostenido = 0; }
    if (m->estado == CAJ_CAE) {
        m->x += ACOTAR(centro_x - m->x, -32, 32);        // cae derecho dentro de su celda
        m->z += ACOTAR(centro_z - m->z, -32, 32);
        m->vy = MAXIMO(m->vy - 6, -64);
        m->y += m->vy;
        apoyo_punto(m->x, m->z, m->y - m->vy + 8, i, &a);
        if (m->y <= a.y && m->x == centro_x && m->z == centro_z) {
            m->y = a.y;
            m->estado = ((a.material == MAT_AGUA && !m->metal) || a.material == MAT_FOSO) ? CAJ_PERDIDO : CAJ_QUIETO;
            m->t = 0;
        } else if (m->y < a.y) m->y = a.y;
    } else {
        if (a.movil >= 0 && moviles[a.movil].tipo == MOV_PLATAFORMA) {      // viaja con la plataforma
            m->x += moviles[a.movil].dx;
            m->z += moviles[a.movil].dz;
        } else if (!m->sostenido) {                                         // se acomoda en la rejilla
            int nx = m->x + ACOTAR(centro_x - m->x, -6, 6), nz = m->z + ACOTAR(centro_z - m->z, -6, 6);
            if ((nx != m->x || nz != m->z) && fisica_libre(nx, nz, m->medio, m->y, m->alto, i)) { m->x = nx; m->z = nz; }
        }
    }
    m->dx = m->x - x; m->dz = m->z - z;
}

void fisica_paso(void)
{
    int i;
    for (i = 0; i < n_moviles; i++)
        if (moviles[i].tipo == MOV_PLATAFORMA) paso_plataforma(&moviles[i]);
    for (i = 0; i < n_moviles; i++)
        if (moviles[i].tipo == MOV_CAJON) paso_cajon(&moviles[i], i);
}
