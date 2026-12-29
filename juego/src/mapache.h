// La banda: comen, huelen galletas, se asustan, se dejan cargar y pesan.
#pragma once
#include "video.h"
#include "personajes.h"
#include "ruta.h"

#define MAPACHES_MAX 9

enum { M_COME, M_SIGUE, M_GALLETA, M_SUSTO, M_VUELVE, M_QUIETO, M_BRAZOS, M_VUELA, M_ATURDIDO, M_CAJON, M_ENTREGADO };

typedef struct {
    Figura fig;
    Ruta ruta;
    int x, y, z, giro;
    int estado, t;
    int casa_x, casa_z, casa_giro;
    int vx, vy, vz;                 // lanzado
    int galleta;                    // la que sigue o come
    int atascado;
} Mapache;

extern Mapache mapaches[MAPACHES_MAX];
extern int n_mapaches;
extern int g_mapache_x, g_mapache_z, g_mapache_estado, g_entregados;

void mapaches_iniciar(void);            // toma los objetos «mapache» del nivel
void mapaches_controles(void);          // antes de Beto: agarrar, soltar y lanzar
void mapaches_paso(void);
void mapaches_dibujar(void);
void mapache_beto_atrapado(void);       // el que Beto llevaba vuelve a su sitio
int  mapache_en_brazos(void);
int  mapache_a_mano(void);              // índice del que se puede agarrar, o -1
void mapache_soltar_en_casa(Mapache *m);
