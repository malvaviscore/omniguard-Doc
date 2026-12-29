// Nivel 14 «Turno al revés» (secreto). Se maneja un mapache en el patio del nivel 1 ampliado y hay que llevar
// cinco sándwiches a la madriguera. Hace de guardia Beto, con las reglas de Don Tejón (tejon.c con otro cuerpo), y
// Vigi gira una cámara con cono propio. El mapache trepa las rejas y pasa por los huecos; el guardia, no.
#include <psxpad.h>
#include "consola.h"
#include "hud.h"
#include "final.h"
#include "juego.h"
#include "beto.h"
#include "nivel.h"
#include "tejon.h"
#include "camara.h"
#include "fisica.h"
#include "mando.h"
#include "texto.h"
#include "sonido.h"
#include "guardado.h"
#include "generado/sonidos.h"

#define SANDWICHES 5
#define RADIO 70
#define ALTO_M 260
#define OIDO 1024               // lo que se oye trepar una reja
#define VISTA_CAM (6 * 256)
#define MEDIO_CAM 270

static const TejonPapel papel = { 380, 150, MODELO_GALLETA, SFX_SILBATO, 255, 238, 150 };

// a la vista de las pruebas
int g_robados14, g_lleva14, g_trepa14, g_cam14, g_cam14_det, g_cam14_alarmas;

static int lleva, robados, entregado[SANDWICHES];           // lleva: cuál, o -1
static int obj_san[SANDWICHES], obj_den, obj_mirador;
static int trepa, dura, hueco, empuje, reap_vistas, det, espera_cam, t_nivel14, fin;
static int x0, y0, z0, x1, y1, z1, cima;
static Figura vecino;                                       // Beto en el remate

static const Objeto *ob(int i) { return &g_niv->objetos[i]; }

static void publicar(void)
{
    g_robados14 = robados; g_lleva14 = lleva + 1; g_trepa14 = trepa; g_cam14_det = det;
}

static void soltar(const char *aviso)
{
    if (lleva >= 0 && aviso) juego_aviso(aviso, 120);
    lleva = -1;
    trepa = empuje = 0;
}

// ---------------------------------------------------------------- el mapache

static int hay_hueco(int x, int z)
{
    int i;
    for (i = 0; i < g_niv->n_objetos; i++) {
        const Objeto *o = ob(i);
        if (o->tipo == OBJ_HUECO && ABS(o->x - x) < 150 && ABS(o->z - z) < 150) return i;
    }
    return -1;
}

static void poner(int x, int y, int z)
{
    beto.x = x; beto.y = y; beto.z = z;
    beto.fx = x << 4; beto.fy = y << 4; beto.fz = z << 4;
}

// ¿Hay una reja delante con suelo libre del otro lado? Empieza a pasarla.
static int empezar_reja(int ax, int az)
{
    int d, visto = 0, px = beto.x + ax * (RADIO + 60), pz = beto.z + az * (RADIO + 60), h;
    if (nivel_material(px, pz) != MAT_REJA) { empuje = 0; return 0; }
    h = hay_hueco(px, pz) >= 0;
    empuje++;
    if (!(mando.nuevo & PAD_CROSS) && empuje < (h ? 4 : 12)) return 0;
    for (d = 64; d < 900; d += 32) {
        int x = beto.x + ax * d, z = beto.z + az * d;
        if (nivel_material(x, z) == MAT_REJA) { visto = d; continue; }
        if (!visto) continue;
        x = beto.x + ax * (d + RADIO + 30); z = beto.z + az * (d + RADIO + 30);
        y1 = nivel_piso(x, z);
        if (nivel_material(x, z) == MAT_REJA || y1 > beto.y + 96 || fisica_solido(x, y1 + 100, z, RADIO)) return 0;
        x0 = beto.x; y0 = beto.y; z0 = beto.z; x1 = x; z1 = z;
        cima = nivel_piso(beto.x + ax * visto, beto.z + az * visto) + 40;
        hueco = h;
        dura = h ? 18 : 30;
        trepa = 1; empuje = 0;
        beto.giro = beto.giro_visto = angulo_de(ax * 256, az * 256) & 4095;
        mando.nuevo &= ~PAD_CROSS;
        beto.pedido = 0;
        if (!h) { sonido_efecto(SFX_TREPA, 90, 0); juego_ruido(beto.x, beto.y, beto.z, OIDO); }
        return 1;
    }
    return 0;
}

static void paso_reja(void)
{
    int sube = hueco ? 0 : 9, baja = hueco ? 0 : 7, n = trepa++, k = ACOTAR(n - sube, 0, dura - sube - baja);
    int x = x0 + (x1 - x0) * k / (dura - sube - baja), z = z0 + (z1 - z0) * k / (dura - sube - baja), y = y0;
    if (!hueco) y = n < sube ? y0 + (cima - y0) * n / sube : n <= dura - baja ? cima : cima + (y1 - cima) * (n - dura + baja) / baja;
    poner(x, y, z);
    beto.vx = beto.vy = beto.vz = 0;
    beto.en_suelo = 0; beto.saltando = 0;
    beto.estado = B_TREPA;
    if (trepa > dura) {
        poner(x1, y1, z1);
        trepa = 0;
        beto.estado = B_QUIETO; beto.t = 0;
        beto.en_suelo = 1;
        beto.suelo_y = beto.cima = beto.sombra_y = y1;
    }
}

static int gancho(int cam_giro)
{
    int ex = mando.ejex, ey = -mando.ejey, a, s, c;
    if (trepa) { paso_reja(); return 0; }
    if (g_resuelto || !beto.en_suelo || beto.estado > B_CORRE || raiz((uint32_t)(ex * ex + ey * ey)) < 40) {
        empuje = 0;
        return -1;
    }
    a = cam_giro + angulo_de(ex, ey);
    s = seno(a); c = coseno(a);
    if (ABS(s) >= ABS(c) ? !empezar_reja(s > 0 ? 1 : -1, 0) : !empezar_reja(0, c > 0 ? 1 : -1)) return -1;
    paso_reja();
    return 0;
}

// Cámara más cerca y más baja: la de siempre, encogida hacia el mapache. En el remate, fija desde el sur.
static void vista(Camara *c)
{
    if (fin) {
        const Objeto *d = ob(obj_den);
        c->x = d->x - 256; c->z = d->z - 1300; c->y = -(d->y + 700); c->giro = 0; c->cabeceo = 270;
        return;
    }
    c->x = beto.x + (c->x - beto.x) * 7 / 10;
    c->z = beto.z + (c->z - beto.z) * 7 / 10;
    c->y = -beto.y + (c->y + beto.y) * 7 / 10;
}

// ---------------------------------------------------------------- nivel

void n14_iniciar(void)
{
    int i, n = 0;
    obj_den = obj_mirador = 0;
    for (i = 0; i < g_niv->n_objetos; i++) {
        int t = ob(i)->tipo;
        if (t == OBJ_SANDWICH && n < SANDWICHES) obj_san[n++] = i;
        else if (t == OBJ_MADRIGUERA) obj_den = i;
        else if (t == OBJ_MIRADOR) obj_mirador = i;
    }
    for (i = 0; i < SANDWICHES; i++) entregado[i] = 0;
    lleva = -1;
    robados = trepa = empuje = reap_vistas = det = espera_cam = t_nivel14 = fin = 0;
    g_cam14_alarmas = 0;
    beto_personaje(MODELO_LADRON, RADIO, ALTO_M);
    beto_colocar(beto.x, beto.y, beto.z, beto.giro);
    camara_iniciar(beto.x, beto.y, beto.z, beto.giro);
    figura_iniciar(&tejon.fig, MODELO_BETO);
    g_tejon_papel = &papel;
    g_tejon_medio = 300;                        // la linterna
    g_tejon_alcance = 9 * 256;
    nivel_alcance = 3072;                       // con las rejas y la cámara baja no hace falta ver más lejos
    beto_gancho = gancho;
    juego_vista = vista;
    publicar();
}

int n14_ruido(int x, int y, int z, int radio)
{
    (void)x; (void)y; (void)z;
    return radio * 3 / 4;                       // patas acolchadas
}

void n14_atrapar(void) { soltar("Beto recuperó ese sándwich. Los de la madriguera son suyos."); }

static int arbusto_encima(void)
{
    int i;
    for (i = 0; i < g_niv->n_objetos; i++) {
        const Objeto *o = ob(i);
        if (o->tipo == OBJ_ARBUSTO && ABS(o->x - beto.x) < 140 && ABS(o->z - beto.z) < 140) return 1;
    }
    return 0;
}

static int giro_camara(const Objeto *o) { return (o->giro + (seno(t_nivel14 * 14) * 900 >> 12)) & 4095; }

static void camara_de_vigi(void)
{
    const Objeto *o = ob(obj_mirador);
    int dx = beto.x - o->x, dz = beto.z - o->z, d = distancia(dx, dz), i, ve;
    g_cam14 = giro_camara(o);
    if (espera_cam) { espera_cam--; return; }
    ve = d < VISTA_CAM && d > 90 && ABS(diferencia_angulo(g_cam14, angulo_de(dx, dz))) < MEDIO_CAM && !arbusto_encima();
    for (i = 1; ve && i < 8; i++) {
        int x = o->x + dx * i / 8, z = o->z + dz * i / 8;
        if (nivel_material(x, z) != MAT_REJA && nivel_piso(x, z) > beto.y + 260) ve = 0;
    }
    det = ve ? det + 60 : MAXIMO(0, det - 25);
    if (det >= 1000) {
        det = 0; espera_cam = 180;
        g_visto++; g_cam14_alarmas++;
        sonido_efecto(SFX_ALERTA, 110, 0);
        juego_aviso("Vigi: lo vi, intruso. Aviso a Beto.", 110);
        tejon_oir(beto.x, beto.y, beto.z, 30000);
    }
}

void n14_paso(void)
{
    const Objeto *den = ob(obj_den);
    int i;
    t_nivel14++;
    if (g_reapariciones != reap_vistas) {       // atrapado, golpeado o «volver al punto»
        reap_vistas = g_reapariciones;
        soltar(0);
    }
    if (g_resuelto) { publicar(); return; }
    camara_de_vigi();
    if (tejon.estado == T_ATRAPA) { publicar(); return; }
    if (lleva < 0) {
        for (i = 0; i < SANDWICHES; i++) {
            const Objeto *o = ob(obj_san[i]);
            if (entregado[i] || distancia(o->x - beto.x, o->z - beto.z) > 180 || ABS(o->y - beto.y) > 200) continue;
            lleva = i;
            sonido_efecto(SFX_OBJETO, 110, 0);
            juego_aviso(robados ? "Otro en las patas. A la madriguera." : "Primer sándwich. Llévelo a la madriguera, intruso.", 110);
            break;
        }
    } else if (distancia(den->x - beto.x, den->z - beto.z) < 300 && beto.en_suelo) {
        entregado[lleva] = 1;
        lleva = -1;
        robados++;
        sonido_efecto(SFX_MORDISCO, 120, 0);
        if (robados >= SANDWICHES) {
            juego_resuelto();
            juego_aviso("Cinco sándwiches. Turno al revés cumplido.", 120);
        } else {
            juego_punto(den->x, den->y, den->z - 256, 3072);
            juego_aviso("Guardado en la madriguera. Ese ya no se lo quitan.", 100);
        }
    }
    publicar();
}

const char *sandwich_ayuda(int i, const Objeto *o)
{
    (void)o;
    if (lleva < 0 || (lleva < SANDWICHES && obj_san[lleva] == i)) return NULL;
    for (int k = 0; k < SANDWICHES; k++)
        if (obj_san[k] == i && !entregado[k]) return "Las patas alcanzan para uno: deje ese en la madriguera.";
    return NULL;
}

const char *hueco_ayuda(int i, const Objeto *o)
{
    (void)i; (void)o;
    return "Hueco: empuje hacia él para pasar sin ruido.";
}

void sandwich_dibujar(int i, const Objeto *o)
{
    int k;
    for (k = 0; k < SANDWICHES && obj_san[k] != i; k++) {}
    if (k == SANDWICHES) return;
    if (entregado[k]) {                         // apilados junto a la madriguera
        const Objeto *d = ob(obj_den);
        modelo_dibujar(MODELO_SANDWICH, d->x + (k - 2) * 80, d->y + 20 + (k & 1) * 70, d->z + 40, k * 700, 0, 200);
    } else if (k == lleva) {
        modelo_dibujar(MODELO_SANDWICH, beto.x, beto.y + 330, beto.z, beto.giro, 0, 200);
    } else {
        sombra_dibujar(o->x, o->y, o->z, 80);
        modelo_dibujar(MODELO_SANDWICH, o->x, o->y + 60 + (seno(t_nivel14 * 120) * 24 >> 12), o->z, t_nivel14 * 30, 0, 256);
    }
}

// El cono de la cámara de Vigi: cuatro gajos en el suelo que se cortan en los muros.
void mirador_dibujar(int i, const Objeto *o)
{
    int k, l, a = giro_camara(o), x[5], z[5], xz[8];
    int r = espera_cam ? 255 : det ? 255 : 40, g = espera_cam ? 50 : det ? 170 : 190, b = espera_cam ? 40 : det ? 20 : 255;
    (void)i;
    if (g_resuelto || figura_profundidad(o->x, o->y, o->z) > 3800 + VISTA_CAM) return;
    for (k = 0; k < 5; k++) {
        int s = seno(a - MEDIO_CAM + k * MEDIO_CAM / 2), c = coseno(a - MEDIO_CAM + k * MEDIO_CAM / 2);
        for (l = 256; l < VISTA_CAM; l += 256) {
            int px = o->x + (s * l >> 12), pz = o->z + (c * l >> 12);
            if (nivel_material(px, pz) != MAT_REJA && nivel_piso(px, pz) > o->y + 130) break;
        }
        l = MINIMO(l, VISTA_CAM) - 60;
        x[k] = o->x + (s * l >> 12); z[k] = o->z + (c * l >> 12);
    }
    for (k = 0; k < 4; k++) {
        xz[0] = o->x; xz[1] = o->z;
        xz[2] = x[k]; xz[3] = z[k];
        xz[4] = x[k + 1]; xz[5] = z[k + 1];
        xz[6] = (o->x + x[k]) / 2; xz[7] = (o->z + z[k]) / 2;
        marca(xz, o->y, r / 4, g / 4, b / 4);
    }
}

static void rotulo(int y, const char *s, int color)
{
    int w = texto_ancho(s, T_NORMAL) + 16;
    texto_centrado(160, y + 4, s, color, T_NORMAL);
    video_rect_semi(160 - w / 2, y, w, 18, 6, 10, 16, CAPA_PANEL, 0);
}

void n14_dibujar(void)
{
    char s[24];
    if (fin) {
        const Objeto *d = ob(obj_den);
        sombra_dibujar(d->x - 2 * 256, d->y, d->z, 70);
        figura_dibujar(&vecino, d->x - 2 * 256, d->y, d->z, 1024);
        if (fin > 15 && fin < 75) rotulo(34, "Beto: ¿Alguien vio mi almuerzo?", C_BLANCO);
        if (fin >= 75 && !hay_panel()) rotulo(34, "Vigi: no voy a declarar en contra mía.", C_CELESTE);
        return;
    }
    if (g_pantalla != P_JUEGO) return;
    {
        char *p = texto_copiar(s, "Sándwiches ");
        p += texto_numero(p, robados, 1);
        texto_copiar(p, " de 5");
    }
    marcador(12, s, C_BLANCO);
    if (lleva >= 0) marcador(26, "Uno en las patas", C_AMBAR);
    if (g_credencial) marcador(lleva >= 0 ? 40 : 26, "Credencial de Beto", C_VERDE);
}

// Beto se queda sin almuerzo.
int n14_remate(int t)
{
    if (t <= 1) {
        fin = 0;
        figura_iniciar(&vecino, MODELO_BETO);
        tejon.estado = T_AUSENTE;
    }
    fin++;
    if (fin == 20) sonido_efecto(SFX_GRUNIDO, 110, 0);
    if (fin == 50) figura_anim(&vecino, ANIM_SENTADO);
    if (fin == 80) sonido_efecto(SFX_RISITA, 120, 0);
    figura_paso(&vecino, 256);
    return fin < 140;
}
