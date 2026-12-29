// Rutas sobre la rejilla para Don Tejón y los mapaches. La búsqueda se reparte en varios pasos.
#pragma once
#include "fisica.h"

#define RUTA_MAX 96

typedef struct {
    uint16_t celdas[RUTA_MAX];      // de la siguiente a la de llegada
    int n, i;
    int pendiente;                  // hay una búsqueda pedida
    int dx, dz;                     // destino pedido
} Ruta;

void ruta_iniciar(void);
void ruta_paso(void);                                               // avanza la búsqueda en curso
void ruta_pedir(Ruta *r, int x, int z, int dx, int dz);             // desde (x, z) hasta (dx, dz)
void ruta_cancelar(Ruta *r);
// Punto hacia el que caminar ahora. Devuelve 0 si ya llegó (o no hay camino y está pegado al destino).
int  ruta_siguiente(Ruta *r, int x, int z, int *tx, int *tz);
int  ruta_transitable(int cx, int cz);                              // se puede estar parado en la celda
int  ruta_recta(int x0, int z0, int x1, int z1);                    // se puede ir en línea recta
