#include "comun.h"

extern const int16_t tabla_seno[1025];
static uint32_t semilla = 0x4f6d6e69;

int seno(int a)
{
    a &= 4095;
    if (a < 1024) return tabla_seno[a];
    if (a < 2048) return tabla_seno[2048 - a];
    if (a < 3072) return -tabla_seno[a - 2048];
    return -tabla_seno[4096 - a];
}

int coseno(int a) { return seno(a + 1024); }

int raiz(uint32_t v)
{
    uint32_t r = 0, b = 1u << 30;
    while (b > v) b >>= 2;
    while (b) {
        if (v >= r + b) { v -= r + b; r = (r >> 1) + b; }
        else r >>= 1;
        b >>= 2;
    }
    return (int)r;
}

int distancia(int dx, int dz) { return raiz((uint32_t)(dx * dx + dz * dz)); }

int angulo_de(int dx, int dz)
{
    int ax = ABS(dx), az = ABS(dz), a, r;
    if (!ax && !az) return 0;
    r = ax < az ? (ax << 10) / az : (az << 10) / ax;
    a = (r >> 1) + ((178 * r >> 10) * (1024 - r) >> 10);
    if (ax > az) a = 1024 - a;
    if (dz < 0) a = 2048 - a;
    if (dx < 0) a = 4096 - a;
    return a & 4095;
}

int diferencia_angulo(int a, int b) { return ((b - a + 2048) & 4095) - 2048; }

void azar_semilla(uint32_t s) { semilla = s | 1; }

uint32_t azar(void)
{
    semilla ^= semilla << 13;
    semilla ^= semilla >> 17;
    semilla ^= semilla << 5;
    return semilla;
}

int texto_numero(char *d, int valor, int cifras)
{
    char t[12];
    int n = 0, i = 0;
    if (valor < 0) { d[i++] = '-'; valor = -valor; }
    do { t[n++] = (char)('0' + valor % 10); valor /= 10; } while (valor && n < 11);
    while (n < cifras) t[n++] = '0';
    while (n) d[i++] = t[--n];
    d[i] = 0;
    return i;
}

char *texto_copiar(char *d, const char *o)
{
    while (*o) *d++ = *o++;
    *d = 0;
    return d;
}
