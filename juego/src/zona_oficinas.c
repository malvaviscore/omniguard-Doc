// Zona Acceso · Oficinas (niveles 4 a 6): disfraz de mapache, puerta de dos placas, llave y cerradura, la fiesta de la
// banda y las balanzas (dos plataformas unidas por una soga).
#include <stddef.h>
#include <string.h>
#include "consola.h"
#include "zonas.h"
#include "juego.h"
#include "beto.h"
#include "tejon.h"
#include "mapache.h"
#include "aparatos.h"
#include "mecanismos.h"
#include "personajes.h"
#include "texto.h"
#include "sonido.h"
#include "escena.h"

extern const Escena escena_oficinas;

int g_disfraz, g_olfato, g_llave, g_comida, g_apagon;     // a la vista de las pruebas
int g_peso_a[2], g_peso_b[2], g_altura_a[2], g_balanza_libre[2];
int g_bailarin_x[8];

// Letrero flotante sobre un punto del mundo (y hacia arriba).
static void letrero(int x, int y, int z, const char *s, int color, int escala)
{
    Vert v;
    video_vertice(&v, x, -y, z);
    if (hay_panel() || v.z < 200 || v.z > 4200 || v.sx < 24 || v.sx > 296 || v.sy < 8 || v.sy > 210) return;
    texto_grande(v.sx, v.sy - 8, s, color, escala);
}

static const Objeto *objeto_de(int tipo)
{
    int i;
    for (i = 0; i < g_niv->n_objetos; i++)
        if (g_niv->objetos[i].tipo == tipo) return &g_niv->objetos[i];
    return NULL;
}

static int objeto_id(const char *id)
{
    int i;
    for (i = 0; i < g_niv->n_objetos; i++)
        if (!strcmp(g_niv->objetos[i].id, id)) return i;
    return -1;
}

static int junto(const Objeto *o, int radio)
{
    return distancia(o->x - beto.x, o->z - beto.z) < radio && ABS(o->y - beto.y) < 220;
}

// ================================================================ disfraz de mapache
static int disfraz_puesto, olfato;

static void disfraz_quitar(void)
{
    disfraz_puesto = olfato = 0;
    if (beto.fig.quien == MODELO_DISFRAZADO) beto.fig.quien = MODELO_BETO;
    g_disfraz = g_olfato = 0;
}

static void disfraz_usar(void)
{
    disfraz_puesto = !disfraz_puesto;
    beto.fig.quien = (uint8_t)(disfraz_puesto ? MODELO_DISFRAZADO : MODELO_BETO);
    juego_nube(beto.x, beto.y + 160, beto.z, 8, 8, MOTA_POLVO);
    juego_efecto_en(SFX_OBJETO, beto.x, beto.z, 90);
    juego_aviso(disfraz_puesto ? "Disfrazado. Camine despacio: no corra ni salte." : "Se quitó el disfraz.", 90);
}

// ¿Lo que hace ahora lo delata?
static int delatado(void)
{
    if (beto.estado == B_CORRE || !beto.en_suelo) return 1;
    if (mapache_en_brazos() >= 0 && !g_comida) return 1;         // lleva un mapache despierto
    return olfato >= 60;
}

static int disfraz_oculta(void)
{
    if (!disfraz_puesto || delatado()) return 0;
    return tejon.estado != T_PERSIGUE && tejon.estado != T_LANZA && tejon.estado != T_ATRAPA;
}

static void disfraz_paso(void)
{
    g_disfraz = disfraz_puesto;
    if (!disfraz_puesto) return;
    beto.fig.quien = MODELO_DISFRAZADO;                          // al reaparecer se vuelve a armar la figura
    // de cerca, Don Tejón olfatea: a los 2 s se da cuenta
    if (tejon.estado != T_AUSENTE && tejon.estado != T_DUERME && tejon.estado != T_ATRAPA && !g_resuelto
        && distancia(beto.x - tejon.x, beto.z - tejon.z) < 307 && ABS(beto.y - tejon.y) < 250) {
        if (!(olfato % 24)) juego_efecto_en(SFX_GRUNIDO, tejon.x, tejon.z, 70);
        if (++olfato >= 60) {
            tejon.det = 1100;
            tejon.ix = beto.x; tejon.iz = beto.z;
        }
        if (olfato > 75) olfato = 75;
    } else if (olfato) olfato--;
    g_olfato = olfato;
}

static void disfraz_dibujar(void)
{
    if (olfato > 4 && olfato < 60 && tejon.estado != T_AUSENTE)
        letrero(tejon.x, tejon.y + 900, tejon.z, (olfato & 16) ? "snif..." : "snif, snif", C_AMBAR, 320);
}

static void disfraz_icono(int x, int y)
{
    video_tri(x + 6, y + 14, x + 10, y + 4, x + 15, y + 12, 110, 116, 140, CAPA_ADORNO);
    video_tri(x + 28, y + 14, x + 24, y + 4, x + 19, y + 12, 110, 116, 140, CAPA_ADORNO);
    video_rect(x + 7, y + 11, 20, 18, 146, 150, 170, CAPA_ADORNO + 1);
    video_rect(x + 8, y + 15, 18, 7, 50, 42, 62, CAPA_ADORNO);
    video_rect(x + 11, y + 17, 3, 3, 250, 250, 246, CAPA_ADORNO - 1);
    video_rect(x + 20, y + 17, 3, 3, 250, 250, 246, CAPA_ADORNO - 1);
    if (disfraz_puesto) texto_derecha(310, y + 22, "puesto", C_BLANCO, T_NORMAL);
}

static void disfraz_iniciar(void) { g_mapache_lejos = 2560; disfraz_puesto = olfato = 0; g_disfraz = g_olfato = 0; g_comida = 0; }

// ================================================================ llave y cerradura
static uint8_t abierta[OBJETOS_MAX];
static int tiene_llave;

static void llave_iniciar(int i, const Objeto *o) { (void)i; (void)o; tiene_llave = g_llave = 0; }

static void llave_paso(int i, const Objeto *o)
{
    (void)i;
    // cuelga alta: se descuelga saltando
    if (!tiene_llave && !beto.cargando && distancia(o->x - beto.x, o->z - beto.z) < 230
        && beto.y > o->y + 110 && beto.y < o->y + 500) {
        tiene_llave = g_llave = 1;
        sonido_efecto(SFX_CREDENCIAL, 110, 0);
        juego_aviso("¡Tiene la llave de la despensa!", 100);
        juego_nube(o->x, o->y + 420, o->z, 10, 8, MOTA_CHISPA);
    }
}

static void llave_dibujar(int i, const Objeto *o)
{
    (void)i;
    if (!tiene_llave) modelo_dibujar(MODELO_LLAVE, o->x, o->y + 430 + (seno(g_tiempo_nivel * 70) * 14 >> 12), o->z, o->giro, 0, 320);
}

static const char *llave_ayuda(int i, const Objeto *o)
{
    (void)i;
    return !tiene_llave && junto(o, 300) ? "La llave cuelga alta: salte (que no lo vea)." : NULL;
}

static void cerradura_iniciar(int i, const Objeto *o) { (void)o; abierta[i] = 0; }

static const char *cerradura_ayuda(int i, const Objeto *o)
{
    if (abierta[i] || !junto(o, 340)) return NULL;
    return tiene_llave ? "Cuadrado: abrir con la llave" : "Cerrada con llave.";
}

static int cerradura_usar(int i, const Objeto *o)
{
    if (abierta[i] || !junto(o, 340)) return 0;
    if (!tiene_llave) {
        sonido_efecto(SFX_ERROR, 80, 0);
        juego_aviso("Falta la llave: Vigi la vio colgada detrás de Don Tejón.", 100);
        return 1;
    }
    abierta[i] = 1;
    mecanismos_poner(i, 1);
    beto_accion(B_APARATO);
    juego_efecto_en(SFX_CERRADURA, o->x, o->z, 120);
    return 1;
}

static void cerradura_paso(int i, const Objeto *o) { (void)o; if (abierta[i]) mecanismos_poner(i, 1); }

// ================================================================ la banda que baila
#define BAILARINES 8
static struct { Figura fig; int x, y, z, moviendo, grito; } baila[BAILARINES];
static int n_baila;
static int8_t cual_baila[OBJETOS_MAX];
static int compas;

static void bailarin_iniciar(int i, const Objeto *o)
{
    int k, primero = 1;
    for (k = 0; k < i; k++) if (g_niv->objetos[k].tipo == OBJ_BAILARIN) primero = 0;
    if (primero) { n_baila = 0; compas = 0; }
    cual_baila[i] = -1;
    if (n_baila >= BAILARINES) return;
    k = n_baila++;
    cual_baila[i] = (int8_t)k;
    figura_iniciar(&baila[k].fig, MODELO_MAPACHE);
    baila[k].x = o->x; baila[k].y = o->y; baila[k].z = o->z;
    baila[k].grito = 0; baila[k].moviendo = 0;
}

// Compás de 4 s: quieto en un lado, paso al otro, quieto allí y vuelta.
static void bailarin_paso(int i, const Objeto *o)
{
    int k = cual_baila[i], f, u, x1, z1, d, giro_t;
    if (k < 0) return;
    if (!k) {
        compas++;
        if (!g_resuelto && !(compas % 60)) juego_efecto_en(SFX_PLACA, o->x, o->z, 55);
    }
    f = (compas + o->p[3] * 30) % 120;
    u = f < 40 ? 0 : f < 60 ? (f - 40) * 256 / 20 : f < 100 ? 256 : (120 - f) * 256 / 20;
    x1 = o->p[1] * 256 + 128; z1 = o->p[2] * 256 + 128;
    baila[k].moviendo = (f >= 40 && f < 60) || f >= 100;
    baila[k].x = o->x + (x1 - o->x) * u / 256;
    baila[k].z = o->z + (z1 - o->z) * u / 256;
    g_bailarin_x[k] = baila[k].x;
    figura_anim(&baila[k].fig, baila[k].moviendo ? ANIM_CAMINAR : ((compas / 60 + k) & 1) ? ANIM_ATRAPADO : ANIM_QUIETO);
    baila[k].fig.expr = EXPR_CONTENTA;
    if ((compas + k) & 1) figura_paso(&baila[k].fig, 420);       // animan en pasos alternados
    if (baila[k].grito) baila[k].grito--;

    // chocar con un bailarín: chilla y lo empuja
    d = distancia(beto.x - baila[k].x, beto.z - baila[k].z);
    if (d < 140 && ABS(beto.y - baila[k].y) < 200 && beto.estado != B_ATRAPADO && !g_resuelto) {
        int x, z;
        giro_t = d > 4 ? angulo_de(beto.x - baila[k].x, beto.z - baila[k].z) : beto.giro + 2048;
        x = baila[k].x + (seno(giro_t) * 142 >> 12);
        z = baila[k].z + (coseno(giro_t) * 142 >> 12);
        fisica_apartar(&x, &z, beto.y, RADIO_CUERPO, ALTO_CUERPO, -1);
        beto.x = x; beto.z = z; beto.fx = x << 4; beto.fz = z << 4;
        if (!baila[k].grito) {
            baila[k].grito = 60;
            juego_chillido(baila[k].x, baila[k].y, baila[k].z, 1536);
            juego_efecto_en(SFX_CHILLIDO, baila[k].x, baila[k].z, 110);
            juego_nube(baila[k].x, baila[k].y + 160, baila[k].z, 6, 8, MOTA_CHISPA);
            juego_aviso("¡Le pisó la cola!", 60);
        }
    }
}

static void bailarin_dibujar(int i, const Objeto *o)
{
    int k = cual_baila[i], salto;
    (void)o;
    if (k < 0) return;
    salto = ABS(seno(compas * 136 + k * 500)) * (baila[k].moviendo ? 10 : 46) >> 12;
    {
        int giro = (baila[k].moviendo ? (baila[k].x > o->x + 40 ? 1024 : 3072) : (2048 + (seno(compas * 68 + k * 900) >> 3))) & 4095;
        int hondo = figura_profundidad(baila[k].x, baila[k].y, baila[k].z);
        if (hondo < 1100) {
            sombra_dibujar(baila[k].x, baila[k].y, baila[k].z, 66);
            figura_dibujar(&baila[k].fig, baila[k].x, baila[k].y + salto, baila[k].z, giro);
        } else modelo_dibujar(MODELO_BAILARIN_LEJOS, baila[k].x, baila[k].y + salto, baila[k].z, giro, 0, 256);
    }
}

// ================================================================ balanzas: dos plataformas unidas por una soga
#define BALANZAS 2
#define MEDIO_BALANZA 255
#define VEL_BALANZA 12
static struct { int obj, a, b, carga, arriba_a, palanca, base, volviendo, sonando; } bal[BALANZAS];
static int n_bal;
static int8_t cual_bal[OBJETOS_MAX];

static int poner_pieza(int x, int y, int z, int medio, int alto)
{
    Movil *m;
    if (n_moviles >= MOVILES_MAX) return -1;
    m = &moviles[n_moviles];
    memset(m, 0, sizeof(*m));
    m->tipo = MOV_ZONA;
    m->x = m->ox = x; m->y = m->oy = y; m->z = m->oz = z;
    m->medio = medio; m->alto = alto;
    return n_moviles++;
}

// Altura de la tapa de cada plataforma: cuando una baja, la otra sube.
static void colocar_balanza(int k)
{
    const Objeto *o = &g_niv->objetos[bal[k].obj];
    int bajo = o->y, alto = o->p[3] * PASO_ALTURA, tb = bajo + alto - bal[k].arriba_a;
    moviles[bal[k].a].y = bal[k].arriba_a - 64;
    moviles[bal[k].b].y = tb - 64;
    moviles[bal[k].carga].y = tb;
}

static void balanza_iniciar(int i, const Objeto *o)
{
    int k, bx = (o->p[1] + 1) * 256, bz = (o->p[2] + 1) * 256;
    for (k = 0; k < i; k++) if (g_niv->objetos[k].tipo == OBJ_BALANZA) break;
    if (k == i) n_bal = 0;
    cual_bal[i] = -1;
    if (n_bal >= BALANZAS || n_moviles + 3 > MOVILES_MAX) return;
    k = n_bal++;
    cual_bal[i] = (int8_t)k;
    bal[k].obj = i;
    bal[k].a = poner_pieza(o->x, o->y - 64, o->z, MEDIO_BALANZA, 64);
    bal[k].b = poner_pieza(bx, o->y - 64, bz, MEDIO_BALANZA, 64);
    bal[k].carga = poner_pieza(bx, o->y, bz, 236, 288);
    bal[k].arriba_a = o->y;                      // A empieza abajo y B (con su carga) arriba
    bal[k].palanca = bal[k].base = bal[k].volviendo = bal[k].sonando = 0;
    colocar_balanza(k);
}

static void balanza_reponer(int i, const Objeto *o)
{
    int k = cual_bal[i];
    if (k < 0) return;
    bal[k].arriba_a = o->y;
    bal[k].palanca = bal[k].volviendo = 0;
    bal[k].base = mecanismos_forzado(i);
    // si el punto de control está arriba, la de freno de mano queda como al subir: arriba y suelta (el freno está abajo)
    if (!o->p[5] && nivel_piso(g_punto_x, g_punto_z) >= o->p[3] * PASO_ALTURA - 8) {
        bal[k].arriba_a = o->p[3] * PASO_ALTURA;
        bal[k].palanca = 1;
    }
    colocar_balanza(k);
}

static int sobre_plataforma(int x, int y, int z, const Movil *p)
{
    int tapa = p->y + p->alto;
    return ABS(x - p->x) <= p->medio && ABS(z - p->z) <= p->medio && y >= tapa - 24 && y <= tapa + 24;
}

// Cuánto pesa lo que hay sobre la plataforma p (Beto 2, mapache 1, cajón 2). Con d, además lo mueve.
static int cargado(int p, int d)
{
    const Movil *pl = &moviles[p];
    int i, peso = 0, encima_de_cajon = 0;
    for (i = 0; i < n_moviles; i++) {
        Movil *m = &moviles[i];
        if (m->tipo != MOV_CAJON || m->estado != CAJ_QUIETO || !sobre_plataforma(m->x, m->y, m->z, pl)) continue;
        peso += 2;
        if (beto.en_suelo && beto.apoyo_movil == i) encima_de_cajon = 1;
        m->y += d;
    }
    for (i = 0; i < n_mapaches; i++) {
        Mapache *m = &mapaches[i];
        if (m->estado == M_BRAZOS || m->estado == M_ENTREGADO || m->estado == M_VUELA
            || !sobre_plataforma(m->x, m->y, m->z, pl)) continue;
        peso += 1;
        m->y += d;
    }
    if (beto.en_suelo && (encima_de_cajon || sobre_plataforma(beto.x, beto.y, beto.z, pl))) {
        peso += 2 + (beto.cargando ? 1 : 0);
        beto.y += d; beto.fy = beto.y << 4; beto.suelo_y += d; beto.cima = beto.y;
    }
    return peso;
}

// ¿Hay algo debajo de la plataforma p que impida bajarla hasta que su tapa quede en «tapa»?
static int algo_debajo(int p, int tapa)
{
    const Movil *pl = &moviles[p];
    int i, piso = tapa - 64, ahora = pl->y;
    if (beto.y < ahora - 8 && beto.y + ALTO_CUERPO > piso && beto.y < piso + 40
        && ABS(beto.x - pl->x) < pl->medio + 60 && ABS(beto.z - pl->z) < pl->medio + 60) return 1;
    for (i = 0; i < n_moviles; i++) {
        const Movil *m = &moviles[i];
        if (m->tipo != MOV_CAJON || m->estado == CAJ_PERDIDO) continue;
        if (m->y < ahora - 8 && m->y + m->alto > piso && m->y < piso + 40
            && ABS(m->x - pl->x) < pl->medio + m->medio - 8 && ABS(m->z - pl->z) < pl->medio + m->medio - 8) return 1;
    }
    return 0;
}

static void balanza_paso(int i, const Objeto *o)
{
    int k = cual_bal[i], bajo, alto, pa, pb, libre, d = 0;
    if (k < 0) return;
    bajo = o->y; alto = o->p[3] * PASO_ALTURA;
    pa = cargado(bal[k].a, 0);
    pb = cargado(bal[k].b, 0) + o->p[4];
    libre = bal[k].palanca ^ (mecanismos_forzado(i) != bal[k].base);
    if (bal[k].volviendo) {
        d = -VEL_BALANZA;
        if (bal[k].arriba_a <= bajo) { bal[k].volviendo = 0; d = 0; }
    } else if (libre) d = pa > pb ? -VEL_BALANZA : pa < pb ? VEL_BALANZA : 0;
    d = ACOTAR(bal[k].arriba_a + d, bajo, alto) - bal[k].arriba_a;       // hasta los topes
    if (d < 0 && algo_debajo(bal[k].a, bal[k].arriba_a + d)) d = 0;
    if (d > 0 && algo_debajo(bal[k].b, bajo + alto - bal[k].arriba_a - d)) d = 0;
    if (d) {
        cargado(bal[k].a, d);
        cargado(bal[k].b, -d);
        bal[k].arriba_a += d;
        colocar_balanza(k);
        if (!(bal[k].sonando % 9)) juego_efecto_en(SFX_CERRADURA, o->x, o->z, 50);
        bal[k].sonando++;
    } else if (bal[k].sonando) {                 // llegó: golpe que se oye
        bal[k].sonando = 0;
        juego_efecto_en(SFX_PORTON, o->x, o->z, 100);
        juego_ruido(o->x, bajo, o->z, 1024);
    }
    g_peso_a[k] = pa; g_peso_b[k] = pb; g_altura_a[k] = bal[k].arriba_a; g_balanza_libre[k] = libre;
}

static void soga(int x, int y0, int y1, int z)
{
    Vert a, b;
    video_vertice(&a, x, -y0, z);
    video_vertice(&b, x, -y1, z);
    if (a.z < 250 || b.z < 250 || a.z > 4400) return;
    video_linea_3d(&a, &b, video_capa_z(MINIMO(a.z, b.z) + 40), 92, 70, 52, 0);
}

static void plataforma_dibujar(const Movil *p, uint32_t color)
{
    int tapa = p->y + p->alto;
    juego_caja(p->x - p->medio + 8, tapa - 40, p->z - p->medio + 8, p->x + p->medio - 8, tapa + 6, p->z + p->medio - 8,
               color, RGB(122, 132, 158), 0);
}

static void balanza_dibujar(int i, const Objeto *o)
{
    int k = cual_bal[i], lado, j, alto, polea;
    const Movil *p[2];
    if (k < 0) return;
    alto = o->p[3] * PASO_ALTURA;
    polea = alto + 760;
    p[0] = &moviles[bal[k].a]; p[1] = &moviles[bal[k].b];
    // lejos no se distingue: no gasta cuadro
    if (figura_profundidad(p[0]->x, p[0]->y, p[0]->z) > 3400 && figura_profundidad(p[1]->x, p[1]->y, p[1]->z) > 3400) return;
    for (j = 0; j < 2; j++) {
        int tapa = p[j]->y + p[j]->alto;
        char t[12];
        if (figura_profundidad(p[j]->x, tapa, p[j]->z) < 3200) plataforma_dibujar(p[j], j ? RGB(90, 150, 220) : RGB(236, 188, 48));
        for (lado = -1; lado <= 1; lado += 2) soga(p[j]->x + lado * 200, tapa + (j ? 288 : 0), polea, p[j]->z + 200);
        if (distancia(p[j]->x - beto.x, p[j]->z - beto.z) < 1800) {
            texto_copiar(texto_copiar(t, "PESO "), "");
            texto_numero(t + 5, j ? g_peso_b[k] : g_peso_a[k], 1);
            letrero(p[j]->x, tapa + (j ? 470 : 90), p[j]->z - 150, t, j ? C_CELESTE : C_AMBAR, 256);
        }
    }
    if (figura_profundidad(moviles[bal[k].carga].x, moviles[bal[k].carga].y, moviles[bal[k].carga].z) < 3500)
    juego_caja(moviles[bal[k].carga].x - 236, moviles[bal[k].carga].y, moviles[bal[k].carga].z - 236,
               moviles[bal[k].carga].x + 236, moviles[bal[k].carga].y + 288, moviles[bal[k].carga].z + 236,
               RGB(120, 70, 40), RGB(204, 136, 70), 1);
    // viga de la polea
    for (j = 0; j < 3; j++) {
        Vert u, w;
        video_vertice(&u, MINIMO(p[0]->x, p[1]->x) - 60, -(polea + j * 14), p[0]->z + 200);
        video_vertice(&w, MAXIMO(p[0]->x, p[1]->x) + 60, -(polea + j * 14), p[0]->z + 200);
        if (u.z > 250 && w.z > 250) video_linea_3d(&u, &w, video_capa_z(MINIMO(u.z, w.z) + 40), 92, 96, 130, 0);
    }
}

static int balanza_de(const Objeto *o) { return o->p[0] >= 0 ? cual_bal[o->p[0]] : -1; }

static const char *freno_ayuda(int i, const Objeto *o)
{
    int k = balanza_de(o);
    (void)i;
    if (k < 0 || !junto(o, 300)) return NULL;
    return bal[k].palanca ? "Cuadrado: poner el freno" : "Cuadrado: soltar el freno de la soga";
}

static int freno_usar(int i, const Objeto *o)
{
    int k = balanza_de(o);
    (void)i;
    if (k < 0 || !junto(o, 300)) return 0;
    bal[k].palanca ^= 1;
    bal[k].volviendo = 0;
    beto_accion(B_APARATO);
    juego_efecto_en(SFX_PALANCA, o->x, o->z, 110);
    juego_aviso(bal[k].palanca ? "Freno suelto: baja la que más pesa." : "Freno puesto.", 80);
    return 1;
}

static void freno_dibujar(int i, const Objeto *o)
{
    int k = balanza_de(o);
    (void)i;
    modelo_dibujar(MODELO_FRENO, o->x, o->y, o->z, o->giro + (k >= 0 && bal[k].palanca ? 2048 : 0), 0, 256);
}

static const char *manivela_ayuda(int i, const Objeto *o)
{
    (void)i;
    return junto(o, 280) ? "Cuadrado: manivela (vuelve la soga al principio)" : NULL;
}

static int manivela_usar(int i, const Objeto *o)
{
    int k = balanza_de(o);
    (void)i;
    if (k < 0 || !junto(o, 280)) return 0;
    bal[k].volviendo = 1;
    bal[k].palanca = 0;
    bal[k].base = mecanismos_forzado(bal[k].obj);
    beto_accion(B_APARATO);
    juego_efecto_en(SFX_PALANCA, o->x, o->z, 110);
    juego_aviso("La soga vuelve a su sitio y queda frenada.", 90);
    return 1;
}

// ================================================================ nivel 4: Puerta para dos
static int salida4, sin_peso, paso4;

static void n4_iniciar(void) { salida4 = objeto_id("salida"); sin_peso = paso4 = 0; }

static void n4_paso(void)
{
    const Objeto *s;
    int i, dentro = 0, adentro = -1;
    paso4++;
    // la galleta retiene el doble: 12 s
    for (i = 0; i < n_mapaches; i++)
        if (mapaches[i].estado == M_GALLETA && paso4 % 3 && mapaches[i].t > 0) mapaches[i].t--;
    // el que come junto a una placa termina de acomodarse encima (si no, quedaba a medias y no pesaba)
    for (i = 0; i < n_mapaches; i++) {
        Mapache *m = &mapaches[i];
        int k;
        if (m->estado != M_GALLETA) continue;
        for (k = 0; k < g_niv->n_objetos; k++) {
            const Objeto *o = &g_niv->objetos[k];
            if (o->tipo != OBJ_PLACA || distancia(o->x - m->x, o->z - m->z) > 210) continue;
            m->x += ACOTAR(o->x - m->x, -6, 6);
            m->z += ACOTAR(o->z - m->z, -6, 6);
        }
    }
    if (salida4 < 0 || g_resuelto) return;
    // si los dos cajones quedaron afuera con la puerta cerrada, el de la mudanza devuelve uno
    s = &g_niv->objetos[salida4];
    for (i = 0; i < n_moviles; i++) {
        const Movil *m = &moviles[i];
        if (m->tipo != MOV_CAJON || m->oz < 11 * 256) continue;      // el de la recepción no cuenta
        if (m->x < s->x + 128 || m->estado != CAJ_QUIETO) dentro++;
        if (m->ox < s->x) adentro = i;
    }
    if (!dentro && !mecanismos_activo(salida4) && adentro >= 0) {
        if (++sin_peso > 150) {
            moviles[adentro].estado = CAJ_PERDIDO; moviles[adentro].t = 0;
            sin_peso = 0;
            juego_aviso("Vigi: el de la mudanza le devuelve un cajón adentro.", 150);
        }
    } else sin_peso = 0;
}

// dos luces sobre la puerta de salida: una por placa
static void n4_dibujar(void)
{
    const Objeto *s;
    int i, k = 0;
    if (salida4 < 0) return;
    s = &g_niv->objetos[salida4];
    for (i = 0; i < g_niv->n_objetos && k < 2; i++) {
        const Objeto *o = &g_niv->objetos[i];
        Vert v;
        int l, on;
        if (o->tipo != OBJ_PLACA || o->p[0] != salida4) continue;
        video_vertice(&v, s->x, -(s->y + 700), s->z - 30 + k * 300);
        k++;
        if (v.z < 250 || v.z > 4000 || v.fuera) continue;
        on = mecanismos_activo(i);
        l = 2200 / v.z + 3;
        video_rect(v.sx - l / 2, v.sy - l / 2, l, l, on ? 80 : 240, on ? 250 : 70, on ? 120 : 60, video_capa_z(v.z - 120));
        video_rect(v.sx - l / 2 - 2, v.sy - l / 2 - 2, l + 4, l + 4, 24, 20, 36, video_capa_z(v.z - 110));
    }
}

// ================================================================ nivel 5: Uno más de la banda
#define CICLO_TORTA 1200        // 40 s
#define APAGON 1020             // los últimos 6 s a oscuras
static int comia_antes, reloj5;

static void n5_iniciar(void) { g_mapache_lejos = 1450; comia_antes = 0; reloj5 = 0; g_comida = g_apagon = 0; }

static void n5_paso(void)
{
    int f;
    reloj5++;
    if (n_mapaches) {
        Mapache *m = &mapaches[0];
        if (m->estado == M_GALLETA && (reloj5 & 3) == 0 && m->t > 0) m->t--;      // la galleta dura 8 s
        if (m->estado == M_BRAZOS) {
            if (comia_antes) { g_comida = 240; juego_aviso("Mastica tranquilo: tiene 8 segundos.", 90); }
            if (g_comida && !--g_comida) {
                juego_chillido(m->x, m->y, m->z, 1536);
                juego_efecto_en(SFX_CHILLIDO, m->x, m->z, 120);
                juego_aviso("¡Se terminó la galleta! Suéltelo y deje otra.", 110);
            }
        } else g_comida = 0;
        comia_antes = m->estado == M_GALLETA;
    }
    if (g_resuelto) { g_apagon = 0; return; }
    f = reloj5 % CICLO_TORTA;
    if (f == APAGON - 90) juego_aviso("Vigi: ¡viene la torta! Van a apagar las luces.", 90);
    if (f == APAGON) { g_apagon = 1; sonido_efecto(SFX_PALANCA, 110, 0); }
    if (f == 0 && g_apagon) { g_apagon = 0; sonido_efecto(SFX_PALANCA, 110, 0); }
    if (g_apagon && tejon.estado != T_PERSIGUE && tejon.estado != T_LANZA) { tejon.det = 0; tejon.ve = 0; }
}

static void n5_dibujar(void)
{
    const Objeto *o = objeto_de(OBJ_TORTA);
    int i;
    if (g_comida && n_mapaches && mapaches[0].estado == M_BRAZOS) {
        static const char *const s[9] = { "", "1", "2", "3", "4", "5", "6", "7", "8" };
        letrero(beto.x, beto.y + 640, beto.z, s[MINIMO((g_comida + 29) / 30, 8)], g_comida > 75 ? C_VERDE : C_ROJO, 420);
    }
    // el apagón es un velo sobre el mundo (mucho más barato que volver a teñir la malla)
    if (g_apagon) video_rect_semi(0, 0, 320, 240, 150, 140, 90, CAPA_MODELO_FIN, 2);
    if (g_apagon && o)                      // las velas brillan en la oscuridad
        for (i = -1; i <= 1; i++) {
            Vert v;
            video_vertice(&v, o->x + i * 24, -(o->y + 352), o->z);
            if (v.z > 200 && !v.fuera) video_halo(v.sx, v.sy, 2400 / v.z + 3, 255, 190, 70, CAPA_MODELO);
        }
}

static void n5_al_atrapar(void) { disfraz_quitar(); g_comida = 0; comia_antes = 0; if (g_apagon) { g_apagon = 0; reloj5 = 0; } }

// ================================================================ nivel 6: Ascensor sin servicio
static int16_t caida[MOVILES_MAX];
static int aire_y, en_aire;
static int16_t fuera_de_piso[MOVILES_MAX];      // pasos que lleva un cajón en un piso que no es el suyo
static int16_t altura_antes[MOVILES_MAX];

static void n6_iniciar(void)
{
    int i;
    for (i = 0; i < MOVILES_MAX; i++) caida[i] = fuera_de_piso[i] = 0;
    en_aire = 0;
}

// Cada cajón hace falta en su piso: si termina en otro (bajó o subió en una plataforma) y Beto lo deja, el de la
// mudanza lo devuelve a los 5 s. Sin esto se podía quedar sin contrapeso arriba y sin forma de subirlo.
static void n6_mudanza(int i)
{
    Movil *m = &moviles[i];
    int lejos = ABS(beto.y - m->y) > 512 || distancia(beto.x - m->x, beto.z - m->z) > 512;
    int se_mueve = m->y != altura_antes[i];         // viajando en una plataforma todavía no terminó
    altura_antes[i] = (int16_t)m->y;
    if (m->estado != CAJ_QUIETO || m->sostenido || se_mueve || ABS(m->y - m->oy) <= 512 || !lejos) {
        fuera_de_piso[i] = 0;
        return;
    }
    if (++fuera_de_piso[i] < 150) return;
    // no aparecerle encima a Beto ni a otro cajón
    if ((ABS(beto.y - m->oy) < 512 && distancia(beto.x - m->ox, beto.z - m->oz) < 384)
        || !fisica_libre(m->ox, m->oz, m->medio - 8, m->oy, m->alto, i)) return;
    fuera_de_piso[i] = 0;
    m->estado = CAJ_PERDIDO; m->t = 0;
    juego_aviso("Vigi: el de la mudanza devuelve el cajón a su piso.", 110);
}

static void n6_paso(void)
{
    int i;
    for (i = 0; i < n_moviles; i++) {
        Movil *m = &moviles[i];
        if (m->tipo != MOV_CAJON) continue;
        n6_mudanza(i);
        if (m->estado == CAJ_CAE && !caida[i]) caida[i] = (int16_t)m->y;
        else if (m->estado != CAJ_CAE && caida[i]) {
            int alto = caida[i] - m->y;
            caida[i] = 0;
            if (alto > 100) {
                juego_efecto_en(SFX_GOLPE, m->x, m->z, 120);
                juego_ruido(m->x, m->y, m->z, 2560);
                juego_nube(m->x, m->y, m->z, 8, 10, MOTA_POLVO);
            }
            if (alto > 512 && m->estado == CAJ_QUIETO) {        // se cayó de un piso: vuelve a su sitio
                m->estado = CAJ_PERDIDO; m->t = 0;
                juego_aviso("El cajón se cayó de piso: vuelve a su sitio.", 100);
            }
        }
    }
    // los aterrizajes despiertan
    if (!beto.en_suelo) {
        if (!en_aire) { en_aire = 1; aire_y = beto.y; }
        aire_y = MAXIMO(aire_y, beto.y);
    } else if (en_aire) {
        en_aire = 0;
        if (aire_y - beto.y > 150) juego_ruido(beto.x, beto.y, beto.z, 2048);
    }
}

// ================================================================ remates
static Figura actor;
static int remate_x, remate_y, remate_z, remate_giro;

static void remate_empezar(int modelo, int anim, int expr, int lado)
{
    const Objeto *p = objeto_de(OBJ_PATRULLA);
    figura_iniciar(&actor, modelo);
    figura_reiniciar_anim(&actor, anim);
    actor.expr = (uint8_t)expr;
    remate_giro = angulo_de(beto.x - (p ? p->x : beto.x), beto.z - (p ? p->z : beto.z - 1));
    remate_x = beto.x + (seno(remate_giro + lado) * 320 >> 12);
    remate_z = beto.z + (coseno(remate_giro + lado) * 320 >> 12);
    fisica_apartar(&remate_x, &remate_z, beto.y, 100, 500, -1);
    remate_y = suelo_en(remate_x, remate_z, beto.y + 64, 0, NULL);
}

// Nivel 4: los dos saltan sobre la patrulla y tocan la sirena.
static int n4_remate(int t)
{
    const Objeto *p = objeto_de(OBJ_PATRULLA);
    int i;
    for (i = 0; p && i < n_mapaches; i++) {
        mapaches[i].y = p->y + 236 + (ABS(seno(t * 150 + i * 1024)) * 190 >> 12);
        mapaches[i].giro = (t * 90 + i * 2048) & 4095;
    }
    if (p && (t % 34) == 8) {
        sonido_efecto(SFX_RISITA, 120, 0);
        juego_nube(p->x, p->y + 420, p->z, 10, 12, MOTA_CHISPA);
    }
    return t < 130;
}

// Nivel 5: Don Tejón se suma a la fiesta.
static int n5_remate(int t)
{
    if (t == 2) {
        tejon.estado = T_AUSENTE;
        remate_empezar(MODELO_TEJON, ANIM_ATRAPADO, EXPR_CONTENTA, 900);
        sonido_efecto(SFX_RISA_BANDA, 120, 0);
    }
    if (t > 2) figura_paso(&actor, 256);
    if (t > 2 && !(t % 6))
        juego_nube(remate_x + (int)(azar() % 500) - 250, remate_y + 500, remate_z + (int)(azar() % 500) - 250, 3, 6, MOTA_CHISPA);
    return t < 150;
}

// Nivel 6: Don Tejón, dormido de pie, anuncia la planta baja.
static int n6_remate(int t)
{
    if (t == 2) {
        tejon.estado = T_AUSENTE;
        remate_empezar(MODELO_TEJON, ANIM_QUIETO, EXPR_NEUTRA, 900);
        sonido_efecto(SFX_PUNTO, 120, 0);
    }
    if (t == 66) { figura_reiniciar_anim(&actor, ANIM_ESCONDIDO); sonido_efecto(SFX_RONQUIDO, 127, 0); }
    if (t > 2) figura_paso(&actor, 256);
    return t < 150;
}

static void remate_dibujar(const char *a, const char *b)
{
    if (!g_resuelto || g_t_resuelto < 3) return;
    sombra_dibujar(remate_x, remate_y, remate_z, 190);
    figura_dibujar(&actor, remate_x, remate_y, remate_z, (remate_giro + 2048 + 4096 - 900) & 4095);
    if (g_t_resuelto > 8) letrero(remate_x, remate_y + 850, remate_z, g_t_resuelto < 70 ? a : b, C_AMBAR, 288);
}

static void n4_dibujar_todo(void)
{
    const Objeto *p = objeto_de(OBJ_PATRULLA);
    n4_dibujar();
    if (g_resuelto && g_t_resuelto > 8 && p) letrero(p->x, p->y + 760, p->z, g_t_resuelto < 70 ? "¡DOS POR UNO!" : "¡PIII-PIII!", C_AMBAR, 360);
}

static void n5_dibujar_todo(void) { n5_dibujar(); remate_dibujar("¿Hay torta?", "¡A bailar!"); }
static void n6_dibujar(void) { remate_dibujar("¡Planta baja!", "Zzz..."); }

// ================================================================ adornos
// Los muebles solo se dibujan cerca: de lejos casi no se ven y cuestan cuadro.
static void mueble(int modelo, const Objeto *o, int hasta)
{
    if (figura_profundidad(o->x, o->y + 150, o->z) < hasta) modelo_dibujar(modelo, o->x, o->y, o->z, o->giro, 0, 256);
}
#define MUEBLE(nombre, modelo, hasta) static void nombre(int i, const Objeto *o) { (void)i; mueble(modelo, o, hasta); }
MUEBLE(d_escritorio, MODELO_ESCRITORIO, 2300)
MUEBLE(d_maceta, MODELO_MACETA, 1800)
MUEBLE(d_sofa, MODELO_SOFA, 2400)
MUEBLE(d_mesa, MODELO_MESA_FIESTA, 2100)
MUEBLE(d_torta, MODELO_TORTA, 2300)
MUEBLE(d_expendedora, MODELO_EXPENDEDORA, 2400)
MUEBLE(d_torniquete, MODELO_TORNIQUETE, 2000)
MUEBLE(d_parlante, MODELO_PARLANTE, 1900)
MUEBLE(d_cuadro, MODELO_CUADRO, 1900)

// ================================================================ tablas
static const TipoObjeto tipos[] = {
    { OBJ_LLAVE, 0, -1, 0, llave_iniciar, NULL, llave_paso, llave_dibujar, llave_ayuda, NULL },
    { OBJ_CERRADURA, 1, MODELO_CERRADURA, 0, cerradura_iniciar, NULL, cerradura_paso, NULL, cerradura_ayuda, cerradura_usar },
    { OBJ_BALANZA, 0, -1, 0, balanza_iniciar, balanza_reponer, balanza_paso, balanza_dibujar, NULL, NULL },
    { OBJ_FRENO, 0, -1, 80, NULL, NULL, NULL, freno_dibujar, freno_ayuda, freno_usar },
    { OBJ_MANIVELA, 0, MODELO_MANIVELA, 80, NULL, NULL, NULL, NULL, manivela_ayuda, manivela_usar },
    { OBJ_BAILARIN, 0, -1, 0, bailarin_iniciar, NULL, bailarin_paso, bailarin_dibujar, NULL, NULL },
    { OBJ_ESCRITORIO, 0, -1, 0, NULL, NULL, NULL, d_escritorio, NULL, NULL },
    { OBJ_MACETA, 0, -1, 0, NULL, NULL, NULL, d_maceta, NULL, NULL },
    { OBJ_SOFA, 0, -1, 0, NULL, NULL, NULL, d_sofa, NULL, NULL },
    { OBJ_MESA_FIESTA, 0, -1, 0, NULL, NULL, NULL, d_mesa, NULL, NULL },
    { OBJ_TORTA, 0, -1, 0, NULL, NULL, NULL, d_torta, NULL, NULL },
    { OBJ_EXPENDEDORA, 0, -1, 0, NULL, NULL, NULL, d_expendedora, NULL, NULL },
    { OBJ_TORNIQUETE, 0, -1, 0, NULL, NULL, NULL, d_torniquete, NULL, NULL },
    { OBJ_PARLANTE, 0, -1, 0, NULL, NULL, NULL, d_parlante, NULL, NULL },
    { OBJ_CUADRO, 0, -1, 0, NULL, NULL, NULL, d_cuadro, NULL, NULL },
};

static const AparatoZona aparatos_of[] = {
    { AP_DISFRAZ, "Disfraz de mapache. Círculo lo pone y lo saca.", disfraz_iniciar, disfraz_quitar, disfraz_usar, disfraz_paso,
      disfraz_dibujar, disfraz_icono, disfraz_oculta },
};

static const GanchosNivel ganchos[] = {
    { 4, n4_iniciar, n4_paso, n4_dibujar_todo, NULL, n4_remate, &escena_oficinas },
    { 5, n5_iniciar, n5_paso, n5_dibujar_todo, n5_al_atrapar, n5_remate, NULL },
    { 6, n6_iniciar, n6_paso, n6_dibujar, NULL, n6_remate, NULL },
};

const Zona zona_oficinas = { tipos, sizeof(tipos) / sizeof(tipos[0]), aparatos_of, 1, ganchos, 3 };
