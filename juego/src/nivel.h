// Nivel: datos que prepara herramientas/gen_niveles.py, consultas sobre el terreno y dibujo de la malla.
// Coordenadas del mundo: x al este, z al norte, altura «y» hacia ARRIBA (256 = 1 m). Para el GTE la altura
// cambia de signo (las mallas ya vienen así).
#pragma once
#include <psxgte.h>
#include "video.h"

#define TAM_CELDA 256           // celda de 1 m
#define PASO_ALTURA 64          // un paso de altura: 0,25 m
#define LADO_SECTOR 4
#define ALTURA_FUERA 4096       // fuera del mapa todo es pared
#define LADO_MAX 64
#define VERTS_MAX 20000         // los mismos límites que gen_niveles.py
#define CARAS_MAX 8192
#define SECTORES_MAX 256

enum { MAT_CONCRETO, MAT_PASTO, MAT_GRAVA, MAT_LAMINA, MAT_MADERA, MAT_AGUA, MAT_FOSO, MAT_MURO, MAT_ESTANTE,
       MAT_REJA, MAT_CINTA };
enum { DIR_NADA, DIR_N, DIR_E, DIR_S, DIR_O };
// Normal de una cara y clase (deciden el descarte y el orden de dibujo).
enum { N_ARRIBA, N_XM, N_XN, N_ZM, N_ZN, N_RAMPA, N_ABAJO, N_DOBLE };
enum { C_SUELO, C_PARED, C_BORDE, C_AGUA_, C_ADORNO, C_CINTA_, C_RAMPA, C_REJA_ };
enum { OBJ_CAJON, OBJ_PUENTE, OBJ_PLATAFORMA, OBJ_PUNTO, OBJ_ARBUSTO, OBJ_ARBOL, OBJ_CARTEL, OBJ_ESTATUA, OBJ_FLORES,
       OBJ_MAPACHE, OBJ_PLACA, OBJ_PALANCA, OBJ_PUERTA, OBJ_MOLINETE, OBJ_CINTA, OBJ_CASILLERO, OBJ_CAJONABIERTO,
       OBJ_PATRULLA, OBJ_CREDENCIAL, OBJ_VIGI, OBJ_SILLA, OBJ_TAMBOR, OBJ_TARIMA, OBJ_MONTACARGAS, OBJ_PILA, OBJ_CONO,
       OBJ_MANIQUI };

typedef struct { uint16_t v[4]; uint8_t normal, tipo; } Cara;
// nv/nc: vértices y caras acumulados de lo principal, +bordes, +adornos. Centro y radio de su esfera.
typedef struct { uint16_t nv[3], nc[3]; int16_t cx, cy, cz, radio; } Sector;
typedef struct { int16_t x0, y0, z0, x1, y1, z1; uint8_t material; } CajaFija;     // y hacia arriba
typedef struct { const char *id; uint8_t tipo; int16_t x, y, z; uint16_t giro; int16_t p[6]; const char *texto; } Objeto;
typedef struct { int16_t x, z; uint16_t giro, cuadros; uint8_t duerme; } Puesto;
typedef struct { int16_t x, y, z; uint16_t giro, cabeceo; const char *nombre; } CamaraFija;

typedef struct {
    uint32_t cielo, horizonte, suelo;       // degradado, color de la bruma y lo que se ve bajo el horizonte
    uint32_t loma, edificio, techo;
    uint8_t interior;                       // sin nubes ni lomas: paredes con ventanas
} Paleta;

typedef struct {
    const char *nombre;
    uint8_t num, modulo, ancho, alto, paleta;
    uint16_t n_sectores, n_objetos, n_cajas, n_puestos, n_camaras;
    int16_t ini_x, ini_z;
    uint16_t ini_giro;
    uint16_t n_verts, n_caras;
    const uint8_t *datos;           // rejillas y malla comprimidas; nivel_cargar() las abre en una zona fija
    const uint32_t *tonos;          // paleta de colores de vértice
    const Sector *sectores;
    const CajaFija *cajas;
    const Objeto *objetos;
    const Puesto *puestos;
    const CamaraFija *camaras;
    const char *objetivo, *pistas[3];
    uint8_t carton;                 // Don Tejón de cartón (patio de práctica): gira sobre un poste y no persigue
    int16_t vista;                  // alcance de la vista de Don Tejón (11 m si el nivel no dice otra cosa)
} Nivel;

extern const Nivel *const niveles[];
extern const int niveles_total;
extern const Nivel *g_niv;

void nivel_cargar(int indice);
extern int nivel_alcance;               // hasta dónde se dibuja el terreno; un nivel muy abierto puede acortarlo
// Altura del terreno (sin cajas) en un punto; ALTURA_FUERA si está fuera del mapa.
int  nivel_piso(int x, int z);
int  nivel_piso_celda(int cx, int cz, int x, int z);    // altura de esa celda en el punto, acotado a la celda
int  nivel_material(int x, int z);
int  nivel_cinta(int x, int z);                         // DIR_* (DIR_NADA si no es cinta)
void nivel_cinta_invertir(int cx0, int cz0, int cx1, int cz1);      // cambia el sentido de las cintas del rectángulo

// --- dibujo ---
// Se llama con la cámara ya puesta (video_camara). foco_z es la profundidad de Beto y (fx, fy, fz) su
// posición: las paredes que no pueden taparlo se ordenan detrás de él.
void nivel_dibujar(const Camara *c, int fx, int fy, int fz, int foco_z, int t);
void nivel_cielo(const Camara *c, int t);
int  nivel_capa_pared(int capa_propia, int capa_max, int normal, int plano);   // misma regla para cajas móviles
void nivel_niebla_color(int z, int *r, int *g, int *b);

// Luz de cada sector de 4x4 m, cambiable en ejecución (128 = normal). Vale para el terreno.
extern uint8_t g_luz_sector[SECTORES_MAX][3];
void nivel_luz_normal(void);
int  nivel_sector(int x, int z);
// El nivel pide que figuras, objetos y cajas tomen la luz de su sector (lo apaga nivel_cargar).
extern int g_luz_figuras, g_tinte;         // g_tinte: lo mismo, solo mientras se dibuja el mundo
uint32_t nivel_tenir(uint32_t color, const uint8_t *luz);

extern int g_caras_dibujadas, g_caras_recortadas, g_sectores_vistos;
