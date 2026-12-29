#include "hud.h"

void aviso_poner(Aviso *a, const char *s, int cuadros)
{
    int i;
    for (i = 0; s[i] && i < (int)sizeof(a->texto) - 1; i++) a->texto[i] = s[i];
    a->texto[i] = 0;
    a->t = a->dur = cuadros;
    a->letras = 0;
}

void aviso_paso(Aviso *a)
{
    if (a->t > 0) { a->t--; a->letras += 2; }
}

int aviso_reciente(const Aviso *a, int cuadros) { return a->t > 0 && a->dur - a->t < cuadros; }

void aviso_dibujar(const Aviso *a, int y)
{
    int lineas;
    if (a->t <= 0) return;
    lineas = texto_parrafo(28, y + 6, 264, a->texto, C_BLANCO, a->letras);
    video_rect(16, y, 3, lineas * 12 + 8, 61, 107, 255, CAPA_ADORNO);
    video_rect_semi(19, y, 285, lineas * 12 + 8, 8, 10, 22, CAPA_PANEL, 0);
}

void reloj(char *d, int seg)
{
    int n = texto_numero(d, seg / 60, 1);
    d[n++] = ':';
    texto_numero(d + n, seg % 60, 2);
}

void cartel(const char *s, int color, int y)
{
    int w = texto_ancho(s, T_TITULO) + 24;
    texto_centrado(160, y + 8, s, color, T_TITULO);
    video_rect_semi(160 - w / 2, y, w, 30, 6, 10, 16, CAPA_PANEL, 0);
}

void barra(int x, int y, int ancho, int valor, int maximo, int r, int g, int b)
{
    video_rect(x, y, ACOTAR(valor, 0, maximo) * ancho / maximo, 4, r, g, b, CAPA_ADORNO);
    video_rect(x - 1, y - 1, ancho + 2, 6, 24, 30, 52, CAPA_PANEL);
}

char *fraccion_texto(char *d, const char *antes, int n, int de)
{
    d = texto_copiar(d, antes);
    d += texto_numero(d, n, 1);
    d = texto_copiar(d, " de ");
    d += texto_numero(d, de, 1);
    return d;
}
