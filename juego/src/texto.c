#include "video.h"
#include "texto.h"
#include "generado/fuente.h"

static const uint8_t colores[C_TOTAL][3] = {
    {236, 240, 250}, {142, 152, 178}, {88, 134, 255}, {255, 186, 48}, {255, 78, 78}, {66, 226, 128},
    {166, 196, 255}, {24, 28, 44}, {1, 1, 3},
};
static uint16_t cluts[C_TOTAL];
static uint16_t pagina;
static int capa_actual = CAPA_TEXTO;

void texto_iniciar(void)
{
    static uint16_t pal[C_TOTAL * 16] __attribute__((aligned(4)));
    int c, i;
    for (c = 0; c < C_TOTAL; c++) {
        for (i = 0; i < 16; i++) {
            int f = 70 + i * 16, r, g, b;          // 256 = color pleno
            if (f > 256) f = 256;
            r = colores[c][0] * f >> 8; g = colores[c][1] * f >> 8; b = colores[c][2] * f >> 8;
            pal[c * 16 + i] = (i < 3) ? 0 : (uint16_t)((r >> 3) | (g >> 3) << 5 | (b >> 3) << 10);
            if (i >= 3 && !pal[c * 16 + i]) pal[c * 16 + i] = 0x0400;
        }
        video_subir(32 + c * 16, 480, 16, 1, &pal[c * 16]);
        cluts[c] = getClut(32 + c * 16, 480);
    }
    video_subir(768, 0, 64, FUENTE_ALTO_TEXTURA, fuente_pix);
    pagina = getTPage(0, 0, 768, 0);
}

static int leer(const char **s)
{
    const uint8_t *p = (const uint8_t *)*s;
    int c = *p++;
    if (c >= 0xc0 && *p) c = ((c & 0x1f) << 6) | (*p++ & 0x3f);
    *s = (const char *)p;
    return c;
}

static const Signo *buscar(int cp, int tam)
{
    int i;
    if (cp >= 32 && cp <= 126) return &fuente_signos[tam][cp - 32];
    for (i = 95; i < FUENTE_SIGNOS; i++)
        if (fuente_signos[tam][i].cp == cp) return &fuente_signos[tam][i];
    return &fuente_signos[tam]['?' - 32];
}

int texto_largo(const char *s)
{
    int n = 0;
    while (*s) { leer(&s); n++; }
    return n;
}

static int ancho_hasta(const char *s, const char *fin, int tam)
{
    int w = 0;
    while (s < fin && *s) w += buscar(leer(&s), tam)->avance;
    return w;
}

int texto_ancho(const char *s, int tam)
{
    int w = 0;
    while (*s) w += buscar(leer(&s), tam)->avance;
    return w;
}

void texto_capa(int capa) { capa_actual = capa; }

static int dibujar(int x, int y, const char *s, const char *fin, int color, int tam, int capa, int letras)
{
    int alto = tam ? FUENTE1_ALTO : FUENTE0_ALTO;
    int arriba = tam ? FUENTE1_ARRIBA : FUENTE0_ARRIBA;
    DR_TPAGE *t;
    y -= arriba;
    while (s < fin && *s && letras-- > 0) {
        const Signo *g = buscar(leer(&s), tam);
        if (g->w) {
            SPRT *p = video_reservar(sizeof(SPRT));
            if (!p) break;
            setSprt(p);
            setRGB0(p, 128, 128, 128);
            setXY0(p, x + g->dx, y);
            setWH(p, g->w, alto);
            setUV0(p, g->u, g->v);
            p->clut = cluts[color];
            video_agregar(capa, p);
        }
        x += g->avance;
    }
    t = video_reservar(sizeof(DR_TPAGE));
    if (t) {
        setDrawTPage(t, 0, 1, pagina);
        video_agregar(capa, t);
    }
    return x;
}

static const char *fin_de(const char *s)
{
    while (*s) s++;
    return s;
}

int texto(int x, int y, const char *s, int color, int tam)
{
    int r = dibujar(x, y, s, fin_de(s), color, tam, capa_actual, 9999);
    capa_actual = CAPA_TEXTO;
    return r;
}

void texto_centrado(int cx, int y, const char *s, int color, int tam)
{
    texto(cx - texto_ancho(s, tam) / 2, y, s, color, tam);
}

void texto_derecha(int x, int y, const char *s, int color, int tam)
{
    texto(x - texto_ancho(s, tam), y, s, color, tam);
}

void texto_sombra(int x, int y, const char *s, int color, int tam)
{
    int capa = capa_actual;
    dibujar(x, y, s, fin_de(s), color, tam, capa, 9999);
    dibujar(x + 1, y + 1, s, fin_de(s), C_SOMBRA, tam, capa + 1, 9999);
    capa_actual = CAPA_TEXTO;
}

int texto_parrafo(int x, int y, int ancho, const char *s, int color, int letras)
{
    int lineas = 0, capa = capa_actual;
    capa_actual = CAPA_TEXTO;
    while (*s) {
        const char *fin = s, *p = s;
        // avanzar palabra por palabra mientras entre
        while (*p) {
            while (*p == ' ') p++;
            while (*p && *p != ' ' && *p != '\n') p++;
            if (ancho_hasta(s, p, T_NORMAL) > ancho && fin != s) break;
            fin = p;
            if (*p == '\n') break;
        }
        if (letras > 0) dibujar(x, y + lineas * LINEA_NORMAL, s, fin, color, T_NORMAL, capa, letras);
        while (s < fin) { leer(&s); letras--; }
        lineas++;
        if (*s == '\n') { s++; letras--; }
        while (*s == ' ') { s++; letras--; }
    }
    return lineas;
}

void texto_grande(int cx, int y, const char *s, int color, int escala)
{
    int x = cx - (texto_ancho(s, T_TITULO) * escala >> 9), capa = capa_actual;
    y -= FUENTE1_ARRIBA * escala >> 8;
    while (*s) {
        const Signo *g = buscar(leer(&s), T_TITULO);
        if (g->w) {
            POLY_FT4 *p = video_reservar(sizeof(POLY_FT4));
            int w = g->w * escala >> 8, h = FUENTE1_ALTO * escala >> 8, x0 = x + (g->dx * escala >> 8);
            if (!p) break;
            setPolyFT4(p);
            setRGB0(p, 128, 128, 128);
            setXY4(p, x0, y, x0 + w, y, x0, y + h, x0 + w, y + h);
            setUV4(p, g->u, g->v, g->u + g->w, g->v, g->u, g->v + FUENTE1_ALTO, g->u + g->w, g->v + FUENTE1_ALTO);
            p->tpage = pagina;
            p->clut = cluts[color];
            video_agregar(capa, p);
        }
        x += g->avance * escala >> 8;
    }
    capa_actual = CAPA_TEXTO;
}
