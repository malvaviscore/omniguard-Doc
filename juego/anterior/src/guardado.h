// Progreso en la tarjeta de la ranura 1. Nunca se formatea ni se borra: solo se crea o actualiza el archivo propio.
#pragma once
#include "comun.h"

#define MISIONES_MAX 4
enum { TARJETA_OK, TARJETA_NO, TARJETA_SIN_FORMATO, TARJETA_LLENA, TARJETA_ERROR };

typedef struct { uint8_t calificacion, libre; uint16_t tiempo; uint32_t puntaje; } Record;   // calificación: 0 nada, 1 C, 2 B, 3 A, 4 S
typedef struct {
    uint32_t marca;
    uint16_t version;
    uint8_t sonido, libre;
    Record record[MISIONES_MAX][2];     // [misión][dificultad]
    uint32_t suma;
} Progreso;

extern Progreso progreso;
extern int g_tarjeta;                   // último resultado de la tarjeta

void guardado_iniciar(void (*arrancar_mando)(void));   // el orden de arranque importa
void guardado_vacio(void);
int  guardado_cargar(void);             // deja el progreso vacío si no hay archivo válido
int  guardado_guardar(void);
