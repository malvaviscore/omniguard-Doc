// Mundo de celdas de 2 m escrito como texto. Lo comparten las misiones.
// Suelos: '.' concreto  ',' concreto con franja  ';' asfalto  ':' pasto  'o' baldosa  'S' salida (suelo)
// Sólidos: '#' muro  'B' ladrillo  'M' metal  'E' estantería (2,2 m)  'G' muro con portón  'X' muro con puerta
//          'V' reja (deja ver)  'H' tablero eléctrico
// Otros:   'P' portón que se puede cerrar   ' ' fuera del mapa
// La primera fila del texto es el norte. x crece al este, z al norte.
#pragma once
#include "video.h"

#define MAPA_MAX 48
#define ALTO_MURO 768          // 3 m
#define ALTO_ESTANTE 576       // 2,25 m
#define PORTONES_MAX 6
#define CAJAS_MAX 160

#define CEL(c) ((c) * CELDA + CELDA / 2)

typedef struct { int16_t x, z; uint8_t r, g, b, radio; } Lampara;   // x, z en unidades; radio en celdas/4
enum { OBJ_CAJAS, OBJ_ESCRITORIO, OBJ_MONITOR, OBJ_CAJON, OBJ_TARIMA, OBJ_TAMBOR, OBJ_CAMION, OBJ_MONTACARGA, OBJ_TABLERO,
       OBJ_TORNIQUETE, OBJ_PILAR, OBJ_CONTENEDOR, OBJ_CONTENEDOR_NS, OBJ_ARBOL, OBJ_POSTE, OBJ_EXTINTOR };
#define TEX_INVISIBLE 255     // cajas que solo chocan: las dibuja la misión
typedef struct { uint8_t tipo; int16_t x, z; } Objeto;

typedef struct {
    int ancho, alto;
    const char *const *filas;
    const Lampara *lamparas;
    int n_lamparas;
    const Objeto *objetos;
    int n_objetos;
    uint8_t ambiente[3];
    uint8_t exterior;
} Mapa;

typedef struct { int16_t x0, z0, x1, z1, alto; uint8_t textura, tapa; int16_t base; } Caja;
typedef struct { uint8_t cx, cz, cerrado, eje_x; int16_t anim; } Porton;   // anim: 0 abierto .. 256 cerrado

extern Porton portones[PORTONES_MAX];
extern int n_portones;

void mundo_cargar(const Mapa *m);
const Mapa *mundo_mapa(void);
int  mundo_ancho(void);
int  mundo_alto(void);
char mundo_celda(int cx, int cz);
int  mundo_solida(int cx, int cz);                       // no se puede caminar
int  mundo_tapa_vista(int cx, int cz);
int  mundo_libre(int cx, int cz);                        // se puede caminar (cuenta cajas)
void mundo_luz_en(int x, int z, int *r, int *g, int *b); // 128 = normal
void mundo_mover(int *x, int *z, int dx, int dz, int radio);
int  mundo_linea_libre(int x0, int z0, int x1, int z1);  // sin muros, estantes ni portones cerrados
int  mundo_camara_libre(int x0, int z0, int x1, int z1); // fracción 0..256 del tramo antes de chocar
void mundo_actualizar(void);
int  mundo_porton_en(int cx, int cz);
void mundo_dibujar(const Camara *c, int radio_celdas);
void mundo_detalle(int n);       // subdivisión máxima de cerca: 4, 2 (vistas chicas) o 1
void mundo_caja(const Camara *c, const Caja *k);
void mundo_cuadro_suelo(int x0, int z0, int x1, int z1, int r, int g, int b, int capa, int semi);

// Rutas por la cuadrícula, calculadas de a poco.
typedef struct {
    uint8_t previo[MAPA_MAX * MAPA_MAX];    // 0 sin visitar; 1..4 dirección desde la que se llegó; 5 origen
    uint16_t cola[MAPA_MAX * MAPA_MAX];
    int cabeza, fin, destino, origen, estado;   // estado: 0 buscando, 1 hallada, -1 no hay
    const uint8_t *evitar;                   // celdas prohibidas (opcional)
    int cruza_portones;                      // los portones cerrados no cortan el paso
} Busqueda;

typedef struct { uint8_t x[128], z[128]; int n, i; } Ruta;

void ruta_pedir(Busqueda *b, int x0, int z0, int x1, int z1, const uint8_t *evitar, int cruza_portones);
int  ruta_paso(Busqueda *b, int presupuesto);        // devuelve estado
void ruta_sacar(const Busqueda *b, Ruta *r);
