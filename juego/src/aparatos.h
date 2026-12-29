// Los aparatos que manda Vigi: galletas, ventilador y caja con patas. Para sumar otro: un AP_ nuevo y su caso
// en usar(), en el dibujo y en el ícono.
#pragma once
#include "video.h"

enum { AP_GALLETAS, AP_VENTILADOR, AP_CAJA, AP_TOTAL };
#define GALLETAS_MAX 8
#define PAQUETE 5

extern int g_aparato, g_galletas, g_vent_estado, g_caja;

void aparatos_iniciar(void);
void aparatos_reponer(void);                    // al volver al punto de control por la pausa
void aparatos_controles(void);                  // Círculo y Cuadrado
void aparatos_paso(void);
void aparatos_dibujar(void);
void aparatos_icono(void);                      // abajo a la derecha
int  aparatos_dar(int cual, int cantidad);      // desde un casillero; 0 si ya lo tiene
int  aparatos_tiene(int cual);
const char *aparatos_nombre(int cual);

int  aparatos_con_caja(void);
int  aparatos_oculto(void);                     // caja puesta y quieta
int  galletas_olor(int x, int y, int z);        // índice de la galleta que se huele desde ahí, o -1
int  galletas_hay(int i, int *x, int *z);
void galletas_quitar(int i);
int  galletas_libre(int i);             // ningún mapache la está comiendo
int  ventilador_sopla(int x, int z);            // el punto está dentro de la corriente
void ventilador_empuje(int x, int z, int *dx, int *dz);
