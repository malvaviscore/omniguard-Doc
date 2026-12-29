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

void marcador(int y, const char *s, int color)
{
    int w = texto_ancho(s, T_NORMAL);
    texto_derecha(308, y, s, color, T_NORMAL);
    video_rect_semi(308 - w - 4, y - 3, w + 8, 14, 10, 14, 30, CAPA_PANEL, 0);
}

static void rombo(int x, int y, int r, int cr, int cg, int cb, int capa)
{
    video_tri(x - r, y, x + r, y, x, y - r, cr, cg, cb, capa);
    video_tri(x - r, y, x + r, y, x, y + r, cr * 3 / 4, cg * 3 / 4, cb * 3 / 4, capa);
}

void insignia(int x, int y, int radio, int cual, int tiene, int capa)
{
    int r = radio, m = r / 2;
    if (!tiene) {                       // apagada: solo el contorno
        rombo(x, y, r - 1, 18, 24, 46, capa);
        rombo(x, y, r, 62, 74, 114, capa + 1);
        return;
    }
    // el dibujo de adentro: tilde, ojo o tarjeta (lo que se agrega primero queda al frente)
    if (cual == 0) {
        video_linea(x - m, y, x - m / 3, y + m / 2, 60, 30, 0, capa);
        video_linea(x - m / 3, y + m / 2, x + m, y - m / 2, 60, 30, 0, capa);
        if (r >= 8) {
            video_linea(x - m, y + 1, x - m / 3, y + m / 2 + 1, 60, 30, 0, capa);
            video_linea(x - m / 3, y + m / 2 + 1, x + m, y - m / 2 + 1, 60, 30, 0, capa);
        }
    } else if (cual == 1) {
        video_rect(x - 1, y - 1, 2, 2, 20, 10, 40, capa);
        video_linea(x - m - 1, y + m / 2, x + m + 1, y - m / 2, 120, 30, 30, capa);
        rombo(x, y, m, 250, 250, 255, capa);
    } else {
        video_rect(x - m + 1, y - 1, m, 2, 40, 60, 140, capa);
        video_rect(x - m, y - m / 2 - 1, m * 2, m + 2, 250, 250, 255, capa);
    }
    rombo(x, y, r - 1, cual == 0 ? 255 : cual == 1 ? 130 : 110, cual == 0 ? 204 : cual == 1 ? 120 : 214,
          cual == 0 ? 50 : cual == 1 ? 255 : 130, capa + 1);
    rombo(x, y, r + 1, 255, 240, 190, capa + 2);
}
