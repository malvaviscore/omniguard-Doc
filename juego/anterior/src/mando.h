// Mando del puerto 1, digital o con palancas, a través del controlador de la BIOS.
#pragma once
#include <psxpad.h>
#include "comun.h"

typedef struct {
    uint16_t puesto, nuevo, repetido;  // bits PAD_*: apretado, recién apretado, con repetición para menús
    int ejex, ejey;                    // -127..127 (palanca izquierda o cruceta); y positiva = hacia abajo
    int conectado;
} Mando;

extern Mando mando;
void mando_iniciar(void);       // prepara los buffers; arrancar() después de preparar la tarjeta
void mando_arrancar(void);
void mando_leer(void);
void mando_vsync(void);    // lo llama la interrupción de cuadro
void mando_tragar(void);   // ignora lo que esté apretado hasta que se suelte
