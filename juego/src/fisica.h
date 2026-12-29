// Colisiones: el terreno de alturas, las cajas fijas (puentes, rejas) y las móviles (cajones, plataformas).
// El cuerpo es un cilindro. Las posiciones van en unidades del mundo (256 = 1 m) con y hacia arriba.
#pragma once
#include "nivel.h"

#define RADIO_CUERPO 72
#define ALTO_CUERPO 400
#define SUBE_SOLO 64            // escalón que se sube sin saltar
#define APOYO_BORDE 40          // se puede estar parado con el centro hasta esto fuera del borde
#define MOVILES_MAX 24
#define MEDIO_CAJON 127
#define ALTO_CAJON 256

enum { MOV_CAJON, MOV_PLATAFORMA, MOV_ZONA };     // MOV_ZONA: la mueve y la dibuja su zona
enum { CAJ_QUIETO, CAJ_CAE, CAJ_PERDIDO };

typedef struct {
    uint8_t tipo, estado, sostenido;    // sostenido: Beto lo está empujando o arrastrando
    uint8_t metal : 1;                  // cajón de metal: no se empuja a mano y en el agua queda de apoyo
    uint8_t de_zona : 1;                // lo mueve una zona (grúa, globos): la física no lo toca
    int x, y, z;                        // centro en x,z; y = cara de abajo
    int medio, alto;
    int ox, oy, oz;                     // origen (reaparece ahí)
    int bx, bz, vel, espera, t, sentido; // plataforma: destino y recorrido
    int vy, dx, dz;                     // desplazamiento del último paso
} Movil;
_Static_assert(sizeof(Movil) == 72, "los guiones de prueba leen moviles[] con este tamaño");

typedef struct {
    int y;              // altura del apoyo
    int material;
    int movil;          // índice del móvil que sostiene, o -1
} Apoyo;

extern Movil moviles[MOVILES_MAX];
extern int n_moviles;

// Cajas que el nivel cambia en juego (puertas). Abierta: x0 = x1 = -10000.
#define PUERTAS_MAX 8
extern CajaFija puertas[PUERTAS_MAX];
extern int n_puertas;

void fisica_iniciar(void);                              // toma cajones y plataformas del nivel
void fisica_reponer(void);                              // cajones a su origen
void fisica_paso(void);
int  suelo_en(int x, int z, int y, int radio, Apoyo *a);    // apoyo más alto que no supere y + SUBE_SOLO
// Saca un cilindro de las paredes; devuelve 1 si tuvo que moverlo. «ignorar»: móvil que no cuenta.
int  fisica_apartar(int *x, int *z, int y, int radio, int alto, int ignorar);
int  fisica_libre(int x, int z, int medio, int y, int alto, int ignorar);   // hueco cuadrado sin nada sólido
int  fisica_techo(int x, int z, int radio, int y);      // cara inferior más baja sobre la cabeza
int  fisica_en_caja(int x, int y, int z, int margen);  // solo cajas fijas y móviles
int  fisica_solido(int x, int y, int z, int margen);    // el punto está dentro de algo sólido (cámara y pruebas)
int  fisica_borde(int x, int z, int y_desde, int *material);   // altura del obstáculo en el punto (terreno o caja)
