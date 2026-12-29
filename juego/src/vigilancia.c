#include <psxpad.h>
#include "vigilancia.h"
#include "juego.h"
#include "nivel.h"
#include "beto.h"
#include "tejon.h"
#include "mapache.h"
#include "mecanismos.h"
#include "mando.h"
#include "texto.h"
#include "sonido.h"
#include "hud.h"
#include "zonas.h"

int g_camara_nivel;
static int mostrando, t;

void vigilancia_entrar(void)
{
    if (g_camara_nivel >= g_niv->n_camaras) g_camara_nivel = 0;
    mostrando = t = 0;
    sonido_efecto(SFX_ACEPTAR, 90, 0);
}

static void punto(int x, int z, int r, int g, int b, int lado)
{
    int alto = g_niv->alto * 2;
    video_rect(8 + (x >> 7) - lado / 2, 232 - alto + alto - (z >> 7) - lado / 2, lado, lado, r, g, b, CAPA_ADORNO);
}

// Plano chico: paredes, agua, Beto, los mapaches y Don Tejón con su mirada.
static void plano(void)
{
    int x, z, i, w = g_niv->ancho, h = g_niv->alto;
    punto(beto.x, beto.z, 90, 160, 255, 4);
    for (i = 0; i < n_mapaches; i++) punto(mapaches[i].x, mapaches[i].z, 255, 190, 60, 3);
    if (tejon.estado != T_AUSENTE) {
        int k, px = 8 + (tejon.x >> 7), pz = 232 - (tejon.z >> 7);
        punto(tejon.x, tejon.z, 255, 80, 70, 5);
        for (k = -1; k <= 1; k += 2) {
            int a = tejon.giro + k * 398;
            if (tejon.estado != T_DUERME && !g_tejon_ciego) video_linea(px, pz, px + (seno(a) * 22 >> 12), pz - (coseno(a) * 22 >> 12), 255, 110, 90, CAPA_ADORNO);
        }
    }
    for (i = 0; i < g_niv->n_objetos; i++)
        if (g_niv->objetos[i].tipo == OBJ_PATRULLA) punto(g_niv->objetos[i].x, g_niv->objetos[i].z, 255, 255, 255, 5);
    // el terreno, por tramos de cada fila
    for (z = 0; z < h; z++) {
        int desde = 0, clase = 0;
        for (x = 0; x <= w; x++) {
            int c = 0;
            if (x < w) {
                int m = nivel_material((x << 8) + 128, (z << 8) + 128);
                c = m == MAT_MURO || m == MAT_ESTANTE || m == MAT_REJA ? 1 : m == MAT_AGUA || m == MAT_FOSO ? 2 : m == MAT_CINTA ? 3 : 0;
            }
            if (c != clase) {
                if (clase) video_rect(8 + desde * 2, 232 - z * 2 - 2, (x - desde) * 2, 2, clase == 1 ? 90 : clase == 2 ? 30 : 110,
                                      clase == 1 ? 150 : clase == 2 ? 90 : 110, clase == 1 ? 130 : clase == 2 ? 170 : 60, CAPA_PANEL);
                desde = x; clase = c;
            }
        }
    }
    video_rect(8, 232 - h * 2, w * 2, h * 2, 8, 24, 22, CAPA_PANEL + 1);
}

int vigilancia_cuadro(int pasos)
{
    const CamaraFija *f;
    Camara c;
    int i, remoto = -1;
    t++;
    if (!g_niv->n_camaras) return 1;
    if (mostrando) {                    // lo accionado se ve un segundo, con el juego en marcha
        for (; pasos > 0; pasos--) { juego_paso(); mostrando--; }
        if (mostrando <= 0) return 1;
    } else {
        if (mando.nuevo & (PAD_LEFT | PAD_L1)) { g_camara_nivel = (g_camara_nivel + g_niv->n_camaras - 1) % g_niv->n_camaras; sonido_efecto(SFX_SELECCION, 90, 0); }
        if (mando.nuevo & (PAD_RIGHT | PAD_R1)) { g_camara_nivel = (g_camara_nivel + 1) % g_niv->n_camaras; sonido_efecto(SFX_SELECCION, 90, 0); }
    }
    f = &g_niv->camaras[g_camara_nivel];
    c.x = f->x; c.y = -f->y; c.z = f->z; c.giro = f->giro; c.cabeceo = f->cabeceo;
    video_pantalla_completa();
    if (zona_nivel(g_niv->num)->camara) zona_nivel(g_niv->num)->camara(1);
    juego_mundo(&c, beto.x, beto.y, beto.z);
    if (zona_nivel(g_niv->num)->camara) zona_nivel(g_niv->num)->camara(0);
    tejon_senales();
    // ¿hay algo a la vista que se accione a distancia?
    for (i = 0; i < g_niv->n_objetos; i++) {
        const Objeto *o = &g_niv->objetos[i];
        Vert v;
        if (!mecanismos_remoto(i)) continue;
        video_vertice(&v, o->x, -(o->y + 200), o->z);
        if (v.z < 200 || v.sx < 16 || v.sx > 304 || v.sy < 30 || v.sy > 200) continue;
        remoto = i;
        if ((t & 16) || mostrando) video_marco(v.sx - 14, v.sy - 14, 28, 28, 90, 255, 160, CAPA_TEXTO);
        break;
    }
    // marco de cámara, nombre y hora
    video_marco(4, 4, 312, 232, 61, 107, 255, CAPA_ADORNO);
    video_rect_semi(4, 4, 312, 22, 6, 10, 22, CAPA_PANEL, 0);
    texto(12, 10, f->nombre, C_BLANCO, T_NORMAL);
    {
        char h[16];
        int s = 9 * 60 + 41 + g_tiempo_nivel / 30, n;
        n = texto_numero(h, (22 + s / 3600) % 24, 2);
        h[n++] = ':';
        n += texto_numero(h + n, (s / 60) % 60, 2);
        h[n++] = ':';
        texto_numero(h + n, s % 60, 2);
        texto_derecha(308, 10, h, C_CELESTE, T_NORMAL);
    }
    if ((t / 16) & 1) video_rect(150, 11, 6, 6, 255, 60, 60, CAPA_ADORNO);
    texto(160, 10, "EN VIVO", C_GRIS, T_NORMAL);
    video_rayas(4, 26, 312, 210, 4, 10, 30, 40, CAPA_PANEL, 2);
    plano();
    if (!mostrando) {
        const char *s = "Izq./der.: cámara     Círculo: volver";
        texto_derecha(308, 220, s, C_BLANCO, T_NORMAL);
        video_rect_semi(308 - texto_ancho(s, T_NORMAL) - 6, 216, texto_ancho(s, T_NORMAL) + 10, 17, 6, 10, 22, CAPA_PANEL, 0);
        if (remoto >= 0) {                              // en su propia línea, para no tapar el plano
            const char *e = "Equis: accionar";
            texto_derecha(308, 200, e, C_BLANCO, T_NORMAL);
            video_rect_semi(308 - texto_ancho(e, T_NORMAL) - 6, 196, texto_ancho(e, T_NORMAL) + 10, 17, 6, 10, 22, CAPA_PANEL, 0);
        }
        if (remoto >= 0 && (mando.nuevo & PAD_CROSS)) { mecanismos_accionar(remoto); mostrando = 30; }
        else if (mando.nuevo & (PAD_CIRCLE | PAD_TRIANGLE)) { sonido_efecto(SFX_SELECCION, 80, 0); return 1; }
    }
    return 0;
}
