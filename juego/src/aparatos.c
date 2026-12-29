#include <psxpad.h>
#include "aparatos.h"
#include "juego.h"
#include "beto.h"
#include "mapache.h"
#include "mando.h"
#include "sonido.h"
#include "texto.h"
#include "personajes.h"
#include "zonas.h"

#define OLOR 1280               // 5 m
#define CORRIENTE 3584          // 14 m
#define MEDIO_ANCHO 192

typedef struct { int16_t x, y, z; uint8_t hay; } Galleta;

int g_aparato, g_galletas, g_vent_estado, g_caja;       // ventilador: 0 no lo tiene, 1 en la mano, 2 puesto
static int tiene_galletas, tiene_caja;
static uint8_t tiene_zona[AP_MAXIMO];
static Galleta galletas[GALLETAS_MAX];
static int vx, vy, vz, vgiro, vlargo, sosteniendo, cambio, t;

void aparatos_iniciar(void)
{
    int i;
    for (i = 0; i < GALLETAS_MAX; i++) galletas[i].hay = 0;
    g_aparato = g_galletas = g_vent_estado = g_caja = 0;
    tiene_galletas = tiene_caja = sosteniendo = t = 0;
    for (i = 0; i < AP_MAXIMO; i++) {
        const AparatoZona *z = zona_aparato(i);
        tiene_zona[i] = 0;
        if (z && z->iniciar) z->iniciar();
    }
}

void aparatos_reponer(void)
{
    int i;
    for (i = 0; i < GALLETAS_MAX; i++) galletas[i].hay = 0;
    if (tiene_galletas) g_galletas = PAQUETE;
    if (g_vent_estado == 2) g_vent_estado = 1;
    g_caja = 0;
    for (i = 0; i < AP_MAXIMO; i++) {
        const AparatoZona *z = zona_aparato(i);
        if (z && z->reponer) z->reponer();
    }
}

int aparatos_tiene(int c)
{
    return c == AP_GALLETAS ? tiene_galletas : c == AP_VENTILADOR ? g_vent_estado != 0 : c == AP_CAJA ? tiene_caja : tiene_zona[c];
}

const char *aparatos_nombre(int c)
{
    static const char *const nombre[3] = { "Galletas. Círculo deja una.", "Ventilador. Círculo lo deja.",
                                           "Caja con patas. Círculo la pone y la saca." };
    const AparatoZona *z = zona_aparato(c);
    return c < 3 ? nombre[c] : z ? z->aviso : "";
}

int aparatos_dar(int cual, int cantidad)
{
    if (cual == AP_GALLETAS) {
        int n = cantidad ? cantidad : PAQUETE;
        if (tiene_galletas && g_galletas >= n) return 0;
        tiene_galletas = 1; g_galletas = n;
    } else if (cual == AP_VENTILADOR) {
        if (g_vent_estado) return 0;
        g_vent_estado = 1;
    } else if (cual == AP_CAJA) {
        if (tiene_caja) return 0;
        tiene_caja = 1;
    } else {
        if (tiene_zona[cual]) return 0;
        tiene_zona[cual] = 1;
    }
    g_aparato = cual;
    return 1;
}

int aparatos_con_caja(void) { return g_caja; }

int aparatos_oculto(void)
{
    int i;
    if (g_caja && beto.en_suelo && distancia(beto.vx, beto.vz) < 30) return 1;
    for (i = AP_TOTAL; i < AP_MAXIMO; i++) {
        const AparatoZona *z = zona_aparato(i);
        if (tiene_zona[i] && z && z->oculta && z->oculta()) return 1;
    }
    return 0;
}

// Posición a lo largo y a lo ancho de la corriente.
static int en_corriente(int x, int z, int *largo)
{
    int dx = x - vx, dz = z - vz, s = seno(vgiro), c = coseno(vgiro);
    int a = (dx * s + dz * c) >> 12, l = (dx * c - dz * s) >> 12;
    if (largo) *largo = a;
    return g_vent_estado == 2 && a > 0 && a < vlargo && ABS(l) < MEDIO_ANCHO;
}

int ventilador_sopla(int x, int z) { return en_corriente(x, z, NULL); }

void ventilador_empuje(int x, int z, int *dx, int *dz)
{
    if (!en_corriente(x, z, NULL)) return;
    *dx += seno(vgiro) * 5 >> 12;
    *dz += coseno(vgiro) * 5 >> 12;
}

int galletas_olor(int x, int y, int z)
{
    int i, mejor = -1, md = 1 << 30, am, mia = en_corriente(x, z, &am);
    for (i = 0; i < GALLETAS_MAX; i++) {
        const Galleta *g = &galletas[i];
        int d, ag;
        if (!g->hay || ABS(g->y - y) > 400) continue;
        d = distancia(g->x - x, g->z - z);
        // cerca, o viento abajo de una galleta que está en la corriente
        if (d > OLOR && !(mia && en_corriente(g->x, g->z, &ag) && am > ag && am - ag <= CORRIENTE)) continue;
        if (d < md) { md = d; mejor = i; }
    }
    return mejor;
}

int galletas_hay(int i, int *x, int *z)
{
    if (i < 0 || !galletas[i].hay) return 0;
    *x = galletas[i].x; *z = galletas[i].z;
    return 1;
}

void galletas_quitar(int i) { if (i >= 0) galletas[i].hay = 0; }

// La galleta que un mapache está comiendo no se la puede quitar Beto.
int galletas_libre(int i)
{
    int k;
    for (k = 0; k < n_mapaches; k++)
        if (mapaches[k].estado == M_GALLETA && mapaches[k].galleta == i) return 0;
    return 1;
}

static int delante(int d, int *x, int *z)
{
    *x = beto.x + (seno(beto.giro) * d >> 12);
    *z = beto.z + (coseno(beto.giro) * d >> 12);
    if (nivel_piso(*x, *z) > beto.y + 70 || nivel_material(*x, *z) == MAT_AGUA || nivel_material(*x, *z) == MAT_FOSO) {
        *x = beto.x; *z = beto.z;
    }
    return suelo_en(*x, *z, beto.y + 64, 20, NULL);
}

static void usar(void)
{
    int x, z, y, i;
    if (!aparatos_tiene(g_aparato)) return;
    if (g_aparato == AP_GALLETAS) {
        if (!g_galletas) { juego_aviso("No quedan galletas: reponga en el casillero.", 90); sonido_efecto(SFX_ERROR, 70, 0); return; }
        for (i = 0; i < GALLETAS_MAX && galletas[i].hay; i++) {}
        if (i == GALLETAS_MAX) return;
        y = delante(120, &x, &z);
        galletas[i].x = (int16_t)x; galletas[i].y = (int16_t)y; galletas[i].z = (int16_t)z; galletas[i].hay = 1;
        g_galletas--;
        beto_accion(B_APARATO);
        juego_efecto_en(SFX_GALLETA, x, z, 100);
    } else if (g_aparato == AP_VENTILADOR) {
        if (g_vent_estado == 2) { juego_aviso("Recoja el ventilador con Cuadrado para moverlo.", 90); return; }
        y = delante(150, &x, &z);
        vx = x; vy = y; vz = z;
        vgiro = ((beto.giro + 512) / 1024 * 1024) & 4095;        // queda derecho sobre la rejilla
        g_vent_estado = 2;
        beto_accion(B_APARATO);
        juego_efecto_en(SFX_CERRADURA, x, z, 80);
    } else if (g_aparato >= AP_TOTAL) {
        const AparatoZona *z = zona_aparato(g_aparato);
        if (z && z->usar) z->usar();
    } else {
        if (mapache_en_brazos() >= 0) { juego_aviso("No se puede poner la caja con un mapache en brazos.", 90); return; }
        g_caja = !g_caja;
        juego_efecto_en(SFX_OBJETO, beto.x, beto.z, 70);
        juego_nube(beto.x, beto.y + 100, beto.z, 5, 6, MOTA_POLVO);
    }
}

static void elegir(int paso)
{
    int i, c = g_aparato;
    for (i = 0; i < AP_MAXIMO; i++) {
        c = (c + paso + AP_MAXIMO) % AP_MAXIMO;
        if (aparatos_tiene(c)) { g_aparato = c; sonido_efecto(SFX_SELECCION, 90, 0); return; }
    }
}

void aparatos_controles(void)
{
    int libre = beto.en_suelo && (beto.estado == B_QUIETO || beto.estado == B_SIGILO || beto.estado == B_CAMINA
                                  || beto.estado == B_CORRE || beto.estado == B_ESCONDIDO || beto.estado == B_ATERRIZA);
    int i;
    if (beto.estado == B_CARGA || mapache_en_brazos() >= 0) { sosteniendo = 0; return; }
    if ((mando.nuevo & PAD_CIRCLE) && libre) { sosteniendo = 1; cambio = 0; }
    if (sosteniendo) {
        // con Círculo apretado, izquierda y derecha cambian de aparato y Beto no camina
        if (mando.nuevo & PAD_LEFT) { elegir(-1); cambio = 1; }
        if (mando.nuevo & PAD_RIGHT) { elegir(1); cambio = 1; }
        if (mando.puesto & PAD_CIRCLE) { if (mando.puesto & (PAD_LEFT | PAD_RIGHT)) mando.ejex = mando.ejey = 0; }
        else { sosteniendo = 0; if (!cambio && libre) usar(); }
    }
    if ((mando.nuevo & PAD_SQUARE) && libre && mapache_a_mano() < 0) {
        for (i = 0; i < GALLETAS_MAX; i++) {
            Galleta *g = &galletas[i];
            if (g->hay && galletas_libre(i) && distancia(g->x - beto.x, g->z - beto.z) < 170 && ABS(g->y - beto.y) < 100) {
                g->hay = 0; g_galletas++;
                sonido_efecto(SFX_OBJETO, 80, 0);
                mando.nuevo &= ~PAD_SQUARE;
                return;
            }
        }
        if (g_vent_estado == 2 && distancia(vx - beto.x, vz - beto.z) < 270 && ABS(vy - beto.y) < 120) {
            g_vent_estado = 1; g_aparato = AP_VENTILADOR;
            sonido_efecto(SFX_CERRADURA, 80, 0);
            mando.nuevo &= ~PAD_SQUARE;
        }
    }
}

void aparatos_paso(void)
{
    int i;
    t++;
    for (i = AP_TOTAL; i < AP_MAXIMO; i++) {
        const AparatoZona *z = zona_aparato(i);
        if (z && z->paso) z->paso();
    }
    if (g_vent_estado == 2) {       // la corriente llega hasta la primera pared
        int l, y = vy + 100;
        for (l = 128; l < CORRIENTE; l += 128) {
            int x = vx + (seno(vgiro) * l >> 12), z = vz + (coseno(vgiro) * l >> 12);
            if (nivel_material(x, z) != MAT_REJA && (nivel_piso(x, z) > y || fisica_en_caja(x, y, z, 0))) break;
        }
        vlargo = l - 64;
    } else vlargo = 0;
}

void aparatos_dibujar(void)
{
    int i;
    for (i = 0; i < GALLETAS_MAX; i++) {
        const Galleta *g = &galletas[i];
        if (!g->hay) continue;
        sombra_dibujar(g->x, g->y, g->z, 52);
        modelo_dibujar(MODELO_GALLETA, g->x, g->y, g->z, i * 700, 0, 256);
    }
    if (g_vent_estado == 2) {
        int s = seno(vgiro), c = coseno(vgiro), k;
        sombra_dibujar(vx, vy, vz, 80);
        modelo_dibujar(MODELO_VENTILADOR, vx, vy, vz, vgiro, 0, 256);
        modelo_rueda(MODELO_HELICE, vx + (s * 6 >> 12), vy + 122, vz + (c * 6 >> 12), vgiro, t * 500);
        // rayas que avanzan
        for (k = 0; k * 384 < vlargo; k++) {
            int a = k * 384 + (t * 48) % 384, lado = ((k & 1) ? 90 : -90);
            Vert p[4];
            int j;
            if (a + 140 > vlargo) continue;
            for (j = 0; j < 4; j++) {
                int l = a + ((j == 1 || j == 2) ? 140 : 0), w = lado + ((j >= 2) ? 14 : -14);
                video_vertice(&p[j], vx + ((s * l + c * w) >> 12), -(vy + 110 + (k % 3) * 40), vz + ((c * l - s * w) >> 12));
                p[j].r = 150; p[j].g = 190; p[j].b = 220;
            }
            if (p[0].z > 200) video_cara_semi(p, 4, video_capa_z(p[0].z), 1);
        }
    }
    for (i = AP_TOTAL; i < AP_MAXIMO; i++) {
        const AparatoZona *z = zona_aparato(i);
        if (z && z->dibujar) z->dibujar();
    }
    if (g_caja) {
        modelo_dibujar(MODELO_CAJAPATAS, beto.x, beto.y + (distancia(beto.vx, beto.vz) > 30 ? ((t & 4) ? 14 : 0) : 0), beto.z,
                       beto.giro_visto, 0, 256);
    }
}

void aparatos_icono(void)
{
    int x = 278, y = 196;
    if (!aparatos_tiene(g_aparato)) return;
    if (g_aparato == AP_GALLETAS) {
        char n[8];
        video_rect(x + 8, y + 10, 16, 14, 232, 170, 86, CAPA_ADORNO);
        video_rect(x + 11, y + 13, 3, 3, 100, 60, 36, CAPA_ADORNO - 1);
        video_rect(x + 18, y + 18, 3, 3, 100, 60, 36, CAPA_ADORNO - 1);
        texto_numero(n, g_galletas, 1);
        texto(x + 26, y + 18, n, g_galletas ? C_BLANCO : C_ROJO, T_NORMAL);
    } else if (g_aparato == AP_VENTILADOR) {
        video_tri(x + 16, y + 16, x + 10, y + 5, x + 20, y + 6, 240, 90, 70, CAPA_ADORNO);
        video_tri(x + 16, y + 16, x + 28, y + 11, x + 27, y + 21, 246, 196, 60, CAPA_ADORNO);
        video_tri(x + 16, y + 16, x + 22, y + 27, x + 12, y + 26, 80, 170, 240, CAPA_ADORNO);
        video_tri(x + 16, y + 16, x + 4, y + 21, x + 5, y + 11, 110, 200, 100, CAPA_ADORNO);
        if (g_vent_estado == 2) texto_derecha(310, y + 22, "puesto", C_BLANCO, T_NORMAL);
    } else if (g_aparato >= AP_TOTAL) {
        const AparatoZona *z = zona_aparato(g_aparato);
        if (z && z->icono) z->icono(x, y);
    } else {
        video_rect(x + 8, y + 8, 18, 16, 206, 160, 100, CAPA_ADORNO);
        video_rect(x + 16, y + 8, 3, 16, 236, 214, 160, CAPA_ADORNO - 1);
        video_rect(x + 10, y + 24, 4, 5, 46, 56, 104, CAPA_ADORNO);
        video_rect(x + 20, y + 24, 4, 5, 46, 56, 104, CAPA_ADORNO);
    }
    video_rect_semi(x, y, 34, 34, 10, 14, 30, CAPA_PANEL, 0);
}
