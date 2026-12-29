// Lo que la consola sabe de cada nivel aunque todavía no esté en el programa: nombres, aparatos y lo que dice Vigi.
#pragma once

#define ZONAS 4
#define NIVEL_PATIO 0
#define NIVEL_FINAL 13
#define NIVEL_SECRETO 14
#define NIVELES_JUEGO 15
#define NIVEL_PRUEBAS 99

typedef struct {
    const char *nombre, *objetivo, *aparatos;
    const char *presenta;       // Vigi en la consola
    const char *celebra;        // Vigi al resolver
} Ficha;

extern const Ficha fichas[NIVELES_JUEGO];
extern const char *const zonas_pestana[ZONAS], *const zonas_nombre[ZONAS];

int nivel_indice(int num);      // lugar en niveles[] o -1 si todavía no existe
int nivel_zona(int num);        // 1..4, o 0 (patio, final, secreto)
