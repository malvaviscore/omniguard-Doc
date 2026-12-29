// Reproductor de escenas: recorre una tabla de pasos y dibuja el escenario con nivel.h y los actores con
// personajes.h. No toca la física ni las reglas del juego.
#include "escena.h"
#include "nivel.h"
#include "juego.h"
#include "fichas.h"
#include "modelos.h"
#include "texto.h"
#include "sonido.h"
#include "comun.h"
#include "zonas.h"

typedef struct {
    Figura fig;
    int activo, x, y, z, giro, giro_objetivo;
    int x0, z0, x1, z1, t0, dur, anim_al_llegar;
} Actor;

int g_escena_t;

static const Escena *esc;
static const PasoEscena *siguiente;
static Actor actores[ACTORES_MAX];
static int cam[5], cam0[5], cam1[5], cam_t0, cam_dur;
static int base_y;                      // suelo del escenario: las alturas de cámara se miden desde aquí
static const char *habla, *monitor;
static int habla_t0, habla_dur, terminada;

void escena_empezar(const Escena *e)
{
    int i, idx = nivel_indice(e->nivel);
    esc = e;
    siguiente = e->pasos;
    g_escena_t = terminada = 0;
    habla = monitor = 0;
    cam_dur = 0;
    for (i = 0; i < 5; i++) cam[i] = 0;
    for (i = 0; i < ACTORES_MAX; i++) actores[i].activo = 0;
    nivel_cargar(idx >= 0 ? idx : 0);
    base_y = nivel_piso(g_niv->ini_x, g_niv->ini_z);
    if (e->noche)
        for (i = 0; i < SECTORES_MAX; i++) { g_luz_sector[i][0] = 62; g_luz_sector[i][1] = 70; g_luz_sector[i][2] = 122; }
}

static void aplicar(const PasoEscena *p)
{
    Actor *a = &actores[p->actor < ACTORES_MAX ? p->actor : 0];
    int i;
    switch (p->que) {
    case E_ACTOR:
        figura_iniciar(&a->fig, p->a);
        a->activo = 1; a->x = p->b; a->z = p->c; a->y = nivel_piso(a->x, a->z) + p->e;    // e: subido a algo
        a->giro = a->giro_objetivo = p->d; a->dur = 0;
        break;
    case E_QUITAR: a->activo = 0; break;
    case E_IR:
        a->x0 = a->x; a->z0 = a->z; a->x1 = p->a; a->z1 = p->b;
        a->t0 = g_escena_t; a->dur = MAXIMO(p->dur, 1); a->anim_al_llegar = ANIM_QUIETO;
        a->giro_objetivo = angulo_de(a->x1 - a->x0, a->z1 - a->z0) & 4095;
        figura_anim(&a->fig, p->c);
        break;
    case E_GIRO: a->giro_objetivo = p->a; break;
    case E_POSE:
        figura_reiniciar_anim(&a->fig, p->a);
        a->fig.expr = (uint8_t)p->b;
        break;
    case E_CAMARA: {
        const int16_t v[5] = { p->a, p->b, p->c, p->d, p->e };
        cam_dur = p->dur; cam_t0 = g_escena_t;
        for (i = 0; i < 5; i++) {
            cam0[i] = cam[i]; cam1[i] = v[i];
            if (!p->dur) cam[i] = v[i];
        }
        break;
    }
    case E_TEXTO: habla = p->texto; habla_t0 = g_escena_t; habla_dur = p->dur; break;
    case E_MONITOR: monitor = p->texto; break;
    case E_SONIDO: sonido_efecto(p->a, p->b, 0); break;
    case E_FIN: terminada = 1; break;
    }
}

int escena_paso(void)
{
    int i, k;
    if (terminada) return 1;
    while (!terminada && siguiente->t <= g_escena_t) aplicar(siguiente++);
    if (cam_dur) {
        int u = MINIMO(g_escena_t - cam_t0, cam_dur);
        for (i = 0; i < 5; i++) {
            int d = i == 3 ? diferencia_angulo(cam0[i], cam1[i]) : cam1[i] - cam0[i];
            cam[i] = cam0[i] + d * u / cam_dur;
        }
    }
    for (i = 0; i < ACTORES_MAX; i++) {
        Actor *a = &actores[i];
        if (!a->activo) continue;
        if (a->dur) {
            k = MINIMO(g_escena_t - a->t0, a->dur);
            a->x = a->x0 + (a->x1 - a->x0) * k / a->dur;
            a->z = a->z0 + (a->z1 - a->z0) * k / a->dur;
            a->y = nivel_piso(a->x, a->z);
            if (k >= a->dur) { a->dur = 0; figura_anim(&a->fig, a->anim_al_llegar); }
        }
        a->giro = (a->giro + ACOTAR(diferencia_angulo(a->giro, a->giro_objetivo), -220, 220)) & 4095;
        figura_paso(&a->fig, 256);
    }
    g_escena_t++;
    return terminada;
}

static void decorado(const Camara *c)
{
    int i;
    for (i = 0; i < g_niv->n_objetos; i++) {
        const Objeto *o = &g_niv->objetos[i];
        const TipoObjeto *tz = o->tipo >= 40 ? zona_tipo(o->tipo) : 0;      // adornos propios de una zona
        if (distancia(o->x - c->x, o->z - c->z) > 4800) continue;
        if (tz && tz->modelo >= 0) modelo_dibujar(tz->modelo, o->x, o->y, o->z, o->giro, 0, 256);
        switch (o->tipo) {
        case OBJ_VIGI: modelo_dibujar(MODELO_VIGI_FICHA, o->x, o->y, o->z, o->giro, 0, 256); break;
        case OBJ_ARBUSTO: modelo_dibujar(MODELO_ARBUSTO, o->x, o->y, o->z, o->giro + i * 700, 0, 256); break;
        case OBJ_ARBOL: modelo_dibujar(MODELO_ARBOL, o->x, o->y, o->z, i * 900, 0, 256); break;
        case OBJ_SILLA: modelo_dibujar(MODELO_SILLA, o->x, o->y, o->z, o->giro, 0, 256); break;
        case OBJ_TAMBOR: modelo_dibujar(MODELO_TAMBOR, o->x, o->y, o->z, o->giro, 0, 256); break;
        case OBJ_PILA: modelo_dibujar(MODELO_PILA, o->x, o->y, o->z, o->giro, 0, 256); break;
        case OBJ_TARIMA: modelo_dibujar(MODELO_TARIMA, o->x, o->y, o->z, o->giro, 0, 256); break;
        case OBJ_PATRULLA: sombra_dibujar(o->x, o->y, o->z, 260); modelo_dibujar(MODELO_PATRULLA, o->x, o->y, o->z, o->giro, 0, 256); break;
        case OBJ_CAJON: juego_caja(o->x - 128, o->y, o->z - 128, o->x + 128, o->y + 256, o->z + 128, RGB(96, 62, 40), RGB(150, 112, 68), 1); break;
        }
    }
}

static void noche(int t)
{
    static const int16_t estrellas[24][2] = { {12, 8}, {40, 30}, {66, 12}, {92, 42}, {118, 6}, {150, 24}, {177, 10},
        {203, 36}, {228, 16}, {262, 28}, {296, 9}, {310, 40}, {25, 48}, {80, 58}, {140, 50}, {190, 62}, {250, 52},
        {285, 64}, {56, 22}, {108, 30}, {168, 44}, {214, 7}, {276, 46}, {7, 34} };
    int i;
    for (i = 0; i < 24; i++)
        if (((t + i * 13) % 90) > 6) video_rect(estrellas[i][0], estrellas[i][1], 2, 2, 190, 204, 255, CAPA_FONDO - 1);
    for (i = 0; i < 16; i++) {          // la luna
        int a = i * 256, b = a + 256;
        video_tri(268, 34, 268 + (seno(a) * 13 >> 12), 34 + (coseno(a) * 13 >> 12),
                  268 + (seno(b) * 13 >> 12), 34 + (coseno(b) * 13 >> 12), 236, 236, 204, CAPA_FONDO - 2);
    }
    video_degradado(0, 0, 320, 160, RGB(8, 10, 34), RGB(32, 40, 92), CAPA_FONDO);
    video_rect(0, 160, 320, 80, 24, 28, 56, CAPA_FONDO);
}

void escena_dibujar(void)
{
    Camara c;
    int i, t = g_escena_t, fx, fz, d;
    c.x = cam[0]; c.y = -(base_y + cam[1]); c.z = cam[2]; c.giro = cam[3] & 4095; c.cabeceo = cam[4];
    // el punto que se mira: hacia donde apunta la cámara, a la altura del suelo
    fx = c.x + (seno(c.giro) * 1800 >> 12);
    fz = c.z + (coseno(c.giro) * 1800 >> 12);
    video_fondo(8, 10, 34);
    video_pantalla_completa();
    video_camara(&c);
    g_figuras = g_triangulos_figuras = 0;
    if (esc->noche) noche(t);
    else nivel_cielo(&c, t);
    nivel_dibujar(&c, fx, base_y, fz, figura_profundidad(fx, base_y + 180, fz), t);
    decorado(&c);
    for (i = 0; i < ACTORES_MAX; i++) {
        const Actor *a = &actores[i];
        if (!a->activo) continue;
        sombra_dibujar(a->x, a->y, a->z, a->fig.quien == MODELO_TEJON ? 210 : 70);
        figura_dibujar(&a->fig, a->x, a->y, a->z, a->giro);
    }
    // marco de cámara de seguridad
    if (monitor) {
        texto(14, 12, monitor, C_BLANCO, T_NORMAL);
        if ((t / 16) & 1) video_rect(168, 14, 6, 6, 255, 60, 60, CAPA_ADORNO);
        texto(178, 12, "REC", C_GRIS, T_NORMAL);
        video_marco(6, 6, 308, 228, 61, 107, 255, CAPA_ADORNO);
        video_rect_semi(6, 6, 308, 22, 6, 10, 22, CAPA_PANEL, 0);
        video_rayas(6, 30, 308, 202, 4, 14, 20, 30, CAPA_PANEL, 2);
    }
    texto_derecha(306, 12, "Start: saltar", C_CELESTE, T_NORMAL);
    d = t - habla_t0;
    if (habla && d < habla_dur) {
        Vigi v = { 0 };
        texto_parrafo(66, 188, 238, habla, C_BLANCO, d * 2);
        video_marco(12, 180, 296, 48, 61, 107, 255, CAPA_FONDO_UI);
        video_rect(13, 181, 294, 46, 10, 13, 28, CAPA_FONDO_UI + 1);
        v.x = 38; v.y = 204; v.ancho = 38; v.cara = CARA_NORMAL; v.saludo = d < 30;
        v.antena_r = 40; v.antena_g = 235; v.antena_b = 100; v.t = t * 2;
        modelos_vigi(&v);
    }
    if (t < 16) video_rect_semi(0, 0, 320, 240, 255 - t * 16, 255 - t * 16, 255 - t * 16, CAPA_AVISO, 2);
}
