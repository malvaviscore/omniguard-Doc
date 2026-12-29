// Personas articuladas y Vigi.
#pragma once
#include "video.h"

enum { ANIM_QUIETO, ANIM_CAMINAR, ANIM_CORRER, ANIM_AGACHADO, ANIM_ATRAPADO };
enum { ROPA_GUARDIA, ROPA_INTRUSO, ROPA_OPERARIO, ROPA_OFICINA, ROPA_VISITA, ROPA_PROPIA, ROPAS = ROPA_PROPIA + 6 };
enum { PELO_CORTO, PELO_LARGO, PELO_GORRA, PELO_CALVO };
typedef struct { uint8_t torso[3], chaleco[3], piernas[3], piel[3], cabeza[3], zapatos[3]; uint8_t pelo, gafas; } Ropa;

void modelos_vestir(int ropa, const Ropa *r);        // define una de las ropas propias (ROPA_PROPIA..)

typedef struct {
    int x, z, giro;
    int anim;
    int fase;       // avanza con el movimiento
    int ropa;
} Persona;

void modelos_persona(const Persona *p, int r, int g, int b);     // luz del lugar (128 = normal)
void modelos_sombra(int x, int z, int radio);
void modelos_vehiculo(int x, int z, int giro, int t);    // el vehículo de ronda, con su baliza

enum { CARA_NORMAL, CARA_FELIZ, CARA_PREOCUPADA };
typedef struct {
    int x, y;           // centro en pantalla
    int ancho;          // ancho aproximado en píxeles
    int cara;
    int mira_x, mira_y; // -256..256
    int antena_r, antena_g, antena_b;
    int saludo;         // 1: agita el brazo derecho
    int t;              // cuadros
} Vigi;

void modelos_vigi(const Vigi *v);
