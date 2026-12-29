// Efectos, bucles y música en el SPU. Todo lo que escribe en el SPU ocurre en la interrupción de cuadro.
#pragma once
#include "generado/sonidos.h"

enum { SON_TODO, SON_EFECTOS, SON_NADA, SON_MODOS };
enum { BUCLE_MOTOR, BUCLE_SIRENA, BUCLE_FUEGO, BUCLES_TOTAL };

void sonido_iniciar(void);
void sonido_modo(int m);
void sonido_efecto(int id, int volumen, int paneo);          // volumen 0..127, paneo -127..127
void sonido_bucle(int canal, int id, int volumen, int paneo, int tono);   // volumen 0 apaga; tono en % (100 normal)
void sonido_musica(int tema);                                // -1: silencio
void sonido_callar(void);                                    // apaga bucles (pausa, salida de misión)
void sonido_tick(void);

extern int g_musica;
