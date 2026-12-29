// Generado por herramientas/. No editar a mano.
#pragma once
#include <stdint.h>
typedef struct { uint16_t cp; uint8_t u, v, w; int8_t dx; uint8_t avance; } Signo;
#define FUENTE_ALTO_TEXTURA 160
#define FUENTE_SIGNOS 113
#define FUENTE0_ALTO 14
#define FUENTE0_ARRIBA 3
#define FUENTE0_MAYUS 9
#define FUENTE1_ALTO 21
#define FUENTE1_ARRIBA 4
#define FUENTE1_MAYUS 14
extern const Signo fuente_signos[2][FUENTE_SIGNOS];
extern const uint32_t fuente_pix[];
