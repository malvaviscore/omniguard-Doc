// Zona final, nivel 13 «Don Tejón»: lo que comparten final_tejon.c, final_escena.c y zona_final.c.
#pragma once
#include "zonas.h"
#include "escena.h"

#define BIT_JUEGO_TERMINADO 15          // de progreso.escenas: se ganó el nivel 13 (0 introducción, 2 Oficinas)

extern const Escena escena_final;       // final_escena.c

void marca(const int *xz, int y, int r, int g, int b);      // rombo translúcido en el suelo (final_tejon.c)

// ganchos y objetos del nivel 14 (final_reves.c)
void n14_iniciar(void);
void n14_paso(void);
void n14_dibujar(void);
void n14_atrapar(void);
int  n14_remate(int t);
int  n14_ruido(int x, int y, int z, int radio);
void sandwich_dibujar(int i, const Objeto *o);
const char *sandwich_ayuda(int i, const Objeto *o);
const char *hueco_ayuda(int i, const Objeto *o);
void mirador_dibujar(int i, const Objeto *o);
extern int g_jefe_tension;              // capa de música que pide el jefe (main.c la toma en el nivel 13)

// ganchos del nivel 13
void n13_iniciar(void);
void n13_paso(void);
void n13_dibujar(void);
int  n13_remate(int t);

// objetos de la guarida
void trampilla_dibujar(int i, const Objeto *o);
void trampilla_reponer(int i, const Objeto *o);
void gatera_iniciar(int i, const Objeto *o);
void relojg_dibujar(int i, const Objeto *o);
const char *relojg_ayuda(int i, const Objeto *o);
int  relojg_usar(int i, const Objeto *o);
void turbina_dibujar(int i, const Objeto *o);
void turbina_accionar(int i, const Objeto *o);
