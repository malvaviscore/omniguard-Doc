// El guardia a pie y la cámara que lo sigue (misiones de la bodega y del humo).
#pragma once
#include "video.h"
#include "modelos.h"

typedef struct {
    Persona p;
    Camara cam;
    int cam_giro, cam_dist;
    int resistencia, agotado;     // 0..1000
    int impulso;                  // cuadros de embestida corta
    int paso, fps;
} Peaton;

enum { PEATON_CORRE, PEATON_AGACHA };     // qué hace Cuadrado

void peaton_iniciar(Peaton *g, int x, int z, int giro, int fps);
int  peaton_mover(Peaton *g, int modo);   // devuelve 1 si va corriendo
void peaton_quieto(Peaton *g);
void peaton_camara(Peaton *g, int brusco);
