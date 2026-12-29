// Don Tejón: ve en cono, oye, sospecha, persigue, busca y vuelve a su ronda.
#pragma once
#include "video.h"
#include "personajes.h"
#include "ruta.h"

enum { T_AUSENTE, T_DUERME, T_VIGILA, T_SOSPECHA, T_PERSIGUE, T_BUSCA, T_REGRESA, T_ATRAPA, T_LANZA };

typedef struct {
    Figura fig;
    Ruta ruta;
    int x, y, z, giro;
    int estado, t;
    int puesto, espera;
    int det;                        // 0..1000: cuánto lleva visto
    int ix, iz;                     // lugar que le interesa
    int perdido, atascado, recarga;
    int ve;                         // ve a Beto en este paso
} Tejon;

extern Tejon tejon;
extern int g_tejon_x, g_tejon_z, g_tejon_giro, g_tejon_estado, g_tejon_det, g_tejon_ve;
// Lo que un nivel puede cambiarle (tejon_iniciar los pone en 0): con antifaz no ve, solo oye y atrapa lo que
// toca; alcance y semiángulo de la vista (0: los de siempre), por ejemplo los de una linterna.
extern int g_tejon_ciego, g_tejon_alcance, g_tejon_medio;
// Para que otro haga de guardia (el turno al revés): a qué altura sostiene a quien atrapa, cuánto mide ese (en
// 360avos de Beto: los arbustos lo tapan entero), qué tira, su silbato y el color de su linterna. NULL: Don Tejón.
typedef struct { int16_t manos, blanco, proyectil, silbato; uint8_t r, g, b; } TejonPapel;
extern const TejonPapel *g_tejon_papel;

void tejon_iniciar(void);
void tejon_paso(void);
void tejon_oir(int x, int y, int z, int radio);
void tejon_dibujar(void);               // cuerpo, silla aparte
void tejon_cono(void);                  // en el suelo
void tejon_senales(void);               // ?, !, Zzz y la sandía
void tejon_reiniciar(void);             // vuelve a su puesto, sin sospechas
