// Pantalla, tabla de ordenamiento, primitivas, texturas, proyección con recorte, luz y niebla.
#pragma once
#include <psxgpu.h>
#include <psxgte.h>
#include "comun.h"

#define ANCHO 320
#define ALTO 240
#define OT_N 2048

// Posiciones de la tabla de ordenamiento: el número menor queda al frente.
enum {
    CAPA_AVISO = 0,     // velos y avisos sobre todo
    CAPA_FRENTE = 1,
    CAPA_TEXTO = 2,
    CAPA_ADORNO = 4,
    CAPA_PANEL = 6,
    CAPA_MODELO = 8,    // Vigi: ocupa 8..63
    CAPA_MODELO_FIN = 63,
    CAPA_FONDO_UI = 66, // paneles detrás de Vigi
    CAPA_MUNDO = 72,    // 72.. según profundidad
    CAPA_CALCAS = OT_N - 4,
    CAPA_PISO = OT_N - 3,
    CAPA_FONDO = OT_N - 1,
};

typedef struct { int x, y, z, giro, cabeceo; } Camara;   // y negativa = altura

typedef struct {
    int32_t x, y, z;        // en coordenadas de la cámara
    int16_t sx, sy;
    uint8_t r, g, b, fuera; // color ya con niebla y código de recorte
    int16_t u, v;           // dentro de la textura, 0..64
} Vert;

typedef struct { uint16_t tpage, clut; uint8_t u, v; } Textura;

void video_iniciar(void);
void video_inicio_cuadro(void);
void video_fin_cuadro(void);
int  video_es_pal(void);
void video_fondo(int r, int g, int b);
uint32_t video_vsyncs(void);
void video_al_vsync(void (*f)(void));
void video_vsync_suspender(int si);      // durante las operaciones de la tarjeta de memoria
void video_esperar_listo(void);          // antes de una pausa larga (tarjeta de memoria)

// para los lazos que no pueden permitirse una llamada por polígono
extern uint8_t *video_libre, *video_tope;
extern uint32_t *video_ot;

void *video_reservar(int bytes);         // NULL si no queda lugar: el polígono se descarta
void video_agregar(int capa, void *prim);

// --- 3D ---
void video_camara(const Camara *c);
void video_ventana(int x, int y, int w, int h, int foco);   // recorte y centro de proyección
void video_pantalla_completa(void);
void video_margen(int mx, int my);     // tras video_ventana: deja que los polígonos salgan un poco (los tapan paneles)
void video_vertice(Vert *v, int x, int y, int z);            // punto del mundo (y hacia abajo)
const MATRIX *video_vista(void);                             // matriz de la cámara puesta, con su traslación
void video_niebla(int desde, int hasta, int minimo);
void video_color(Vert *v, int r, int g, int b);              // aplica la niebla según v->z
int  video_capa_z(int z);
void video_cara(const Vert *v, int n, int textura, int capa);    // polígono convexo, vértices en orden; textura < 0: color liso
void video_cara4(const Vert *a, const Vert *b, const Vert *c, const Vert *d, int textura, int capa);
void video_liso4(const Vert *a, const Vert *b, const Vert *c, const Vert *d, uint32_t color, int capa);
void video_cara_semi(const Vert *v, int n, int capa, int modo);
int  video_visible(const Vert *v);                               // dentro de la ventana y delante
void video_linea_3d(const Vert *a, const Vert *b, int capa, int r, int g, int bb, int semi);

// --- 2D ---
void video_rect(int x, int y, int w, int h, int r, int g, int b, int capa);
void video_rect_semi(int x, int y, int w, int h, int r, int g, int b, int capa, int modo); // 0 mitad, 1 suma, 2 resta
void video_degradado(int x, int y, int w, int h, uint32_t arriba, uint32_t abajo, int capa);
void video_marco(int x, int y, int w, int h, int r, int g, int b, int capa);
void video_rayas(int x, int y, int w, int h, int paso, int r, int g, int b, int capa, int modo);   // líneas de vigilancia
void video_panel(int x, int y, int w, int h, int capa);
void video_linea(int x0, int y0, int x1, int y1, int r, int g, int b, int capa);
void video_tri(int x0, int y0, int x1, int y1, int x2, int y2, int r, int g, int b, int capa);
void video_quad(const int16_t *xy, uint32_t c0, uint32_t c1, int capa, int semi);
void video_halo(int x, int y, int radio, int r, int g, int b, int capa);
void video_escudo(int x, int y, int w, int h, int brillo, int capa);
void video_subir(int x, int y, int w, int h, const void *datos);

// Las macros del GTE que cargan datos no declaran que leen memoria: sin esta barrera el compilador puede
// quitar las escrituras previas. Va antes de cada gte_ldv0, gte_SetRotMatrix y gte_SetTransMatrix.
#define EN_MEMORIA(p) __asm__ volatile ("" : : "r" (p) : "memory")

#define RGB(r, g, b) ((uint32_t)(r) | (uint32_t)(g) << 8 | (uint32_t)(b) << 16)

extern volatile int g_tiempo_cuadro, g_tiempo_gpu, g_prims, g_descartados, g_cuadros_lentos, g_max_tiempo, g_max_bytes;
