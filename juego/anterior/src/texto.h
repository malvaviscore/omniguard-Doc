// Letras Rajdhani proporcionales de 4 bits. La coordenada y es la parte de arriba de las mayúsculas.
#pragma once

enum { T_NORMAL = 0, T_TITULO = 1 };
enum { C_BLANCO, C_GRIS, C_AZUL, C_AMBAR, C_ROJO, C_VERDE, C_CELESTE, C_OSCURO, C_SOMBRA, C_TOTAL };

#define LINEA_NORMAL 12
#define LINEA_TITULO 18

void texto_iniciar(void);
int  texto_ancho(const char *s, int tam);
int  texto(int x, int y, const char *s, int color, int tam);        // devuelve el x final
void texto_capa(int capa);                                          // capa de lo que sigue (vuelve sola a CAPA_TEXTO)
void texto_centrado(int cx, int y, const char *s, int color, int tam);
void texto_derecha(int x, int y, const char *s, int color, int tam);
void texto_sombra(int x, int y, const char *s, int color, int tam);
// Parte en líneas de ancho máximo; dibuja hasta "letras" signos. Devuelve la cantidad de líneas.
int  texto_parrafo(int x, int y, int ancho, const char *s, int color, int letras);
int  texto_largo(const char *s);
void texto_grande(int cx, int y, const char *s, int color, int escala);   // letras de título ampliadas (256 = 1x), centradas
