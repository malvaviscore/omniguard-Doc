// Tipos y cuentas en punto fijo compartidos. Ángulos: 4096 = una vuelta. Distancias: 256 = 1 m.
#pragma once
#include <stdint.h>
#include <stddef.h>

#define METRO 256
#define CELDA 512              // celda de 2 m

#define MINIMO(a, b) ((a) < (b) ? (a) : (b))
#define MAXIMO(a, b) ((a) > (b) ? (a) : (b))
#define ACOTAR(v, lo, hi) ((v) < (lo) ? (lo) : (v) > (hi) ? (hi) : (v))
#define ABS(a) ((a) < 0 ? -(a) : (a))

int seno(int a);
int coseno(int a);
int raiz(uint32_t v);
int distancia(int dx, int dz);
int angulo_de(int dx, int dz);         // 0 = +Z (norte), 1024 = +X
int diferencia_angulo(int a, int b);   // b - a en [-2048, 2048)
uint32_t azar(void);
void azar_semilla(uint32_t s);
int texto_numero(char *destino, int valor, int cifras);   // decimal con ceros a la izquierda; devuelve largo
char *texto_copiar(char *destino, const char *origen);     // devuelve el final
