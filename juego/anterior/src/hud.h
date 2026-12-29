// Piezas de pantalla que comparten las misiones: aviso de Vigi, reloj y carteles.
#pragma once
#include "video.h"
#include "texto.h"

typedef struct { char texto[128]; int t, dur, letras; } Aviso;

void aviso_poner(Aviso *a, const char *s, int cuadros);
void aviso_paso(Aviso *a);                              // un paso de lógica
void aviso_dibujar(const Aviso *a, int y);              // recuadro a lo ancho de la pantalla
int  aviso_reciente(const Aviso *a, int cuadros);       // recién puesto: todavía no se leyó
void reloj(char *destino, int segundos);                // "m:ss"
void cartel(const char *s, int color, int y);           // cartel grande centrado
void barra(int x, int y, int ancho, int valor, int maximo, int r, int g, int b);
char *fraccion_texto(char *destino, const char *antes, int n, int de);   // "antes n de m"
