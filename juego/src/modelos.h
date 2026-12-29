// Vigi (los personajes del nivel están en personajes.h).
#pragma once
#include "video.h"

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
