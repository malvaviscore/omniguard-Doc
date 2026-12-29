// Efectos, bucles y música en el SPU. Todo lo que escribe en el SPU ocurre en la interrupción de cuadro.
#pragma once
#include "generado/sonidos.h"

enum { SON_TODO, SON_EFECTOS, SON_NADA, SON_MODOS };
enum { BUCLE_MOTOR, BUCLE_SIRENA, BUCLE_FUEGO, BUCLE_AMBIENTE, BUCLES_TOTAL };
enum { TENSION_CALMA, TENSION_SOSPECHA, TENSION_CAZA };

void sonido_iniciar(void);
void sonido_modo(int m);
void sonido_efecto(int id, int volumen, int paneo);          // volumen 0..127, paneo -127..127
void sonido_bucle(int canal, int id, int volumen, int paneo, int tono);   // volumen 0 apaga; tono en % (100 normal)
void sonido_musica(int tema);                                // -1: silencio
void sonido_tension(int nivel);                              // capas del tema en curso: TENSION_*
void sonido_pausa(int si);                                   // detiene la música donde está (tarjeta de memoria)
void sonido_callar(void);                                    // apaga bucles (pausa, salida de misión)
int  sonido_de_paso(int material);                           // SFX_PASO_* según MAT_* del piso
void sonido_tick(void);

extern int g_musica, g_tension;
