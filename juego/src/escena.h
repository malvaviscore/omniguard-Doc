// Escenas cortas con el propio motor, hechas solo con tablas: actores, poses, caminos, cámara, textos y sonidos.
// Para agregar una: escribir su tabla de pasos (ver escena_intro en escenas.c), declarar su Escena y llamar a
// escena_empezar() con ella; main.c la reproduce en la pantalla P_ESCENA con escena_pantalla_de().
#pragma once
#include "video.h"
#include "personajes.h"

#define ACTORES_MAX 8

// qué hace cada paso (t: paso de lógica en que empieza; 30 por segundo)
enum {
    E_ACTOR,        // a modelo, b x, c z, d giro            aparece (o se recoloca) el actor
    E_QUITAR,       //                                       desaparece
    E_IR,           // a x, b z, c animación; dur            camina hasta ahí mirando hacia donde va
    E_GIRO,         // a giro                                se da vuelta (con su velocidad)
    E_POSE,         // a animación, b expresión (EXPR_*)
    E_CAMARA,       // a x, b altura sobre el suelo, c z, d giro, e cabeceo (+ mira abajo); dur: 0 corta, si no, se desliza
    E_TEXTO,        // texto; dur                            habla Vigi
    E_MONITOR,      // texto: nombre de la cámara (NULL lo quita)
    E_SONIDO,       // a SFX_*, b volumen
    E_FIN,
};

typedef struct {
    uint16_t t;
    uint8_t que, actor;
    int16_t a, b, c, d, e;
    uint16_t dur;
    const char *texto;
} PasoEscena;

typedef struct {
    uint8_t nivel;              // número del nivel que sirve de escenario
    uint8_t noche;              // 1: cielo nocturno y luz azul
    uint8_t musica;             // TEMA_*
    uint8_t bit;                // bit de progreso.escenas que la marca como vista
    const PasoEscena *pasos;
} Escena;

#define EC(c) ((int16_t)((c) * 256 + 128))      // celda del nivel a unidades del mundo

extern const Escena escena_intro, escena_planta, escena_perimetro;

void escena_empezar(const Escena *e);
int  escena_paso(void);                 // un paso de lógica; 1 cuando terminó
void escena_dibujar(void);
extern int g_escena_t;                  // a la vista de las pruebas
