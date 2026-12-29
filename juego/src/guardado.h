// Progreso en la tarjeta de la ranura 1. Nunca se formatea ni se borra: solo se crea o actualiza el archivo propio.
#pragma once
#include "comun.h"

#define NIVELES_GUARDADOS 16            // 0 práctica, 1..12 zonas, 13 final, 14 secreto y uno libre
enum { INS_RESUELTO = 1, INS_SIN_SER_VISTO = 2, INS_CREDENCIAL = 4 };
enum { TARJETA_OK, TARJETA_NO, TARJETA_SIN_FORMATO, TARJETA_LLENA, TARJETA_ERROR };

typedef struct { uint8_t insignias, atrapado; uint16_t tiempo; } Record;      // tiempo: mejor, en segundos; 0 = sin marca
typedef struct {
    uint32_t marca;
    uint16_t version;
    uint8_t sonido, invertir;
    uint8_t ayuda, salto;               // salto: se saltó el patio de práctica
    uint16_t escenas;                   // bit por escena ya vista
    uint8_t ultimo, libre[3];           // ultimo: último nivel jugado
    Record nivel[NIVELES_GUARDADOS];
    uint8_t reserva[40];                // para lo que venga sin cambiar el formato
    uint32_t suma;
} Progreso;

extern Progreso progreso;
extern int g_tarjeta;                   // último resultado de la tarjeta

void guardado_iniciar(void (*arrancar_mando)(void));   // el orden de arranque importa
void guardado_vacio(void);
int  guardado_cargar(void);             // deja el progreso vacío si no hay archivo válido
int  guardado_guardar(void);
