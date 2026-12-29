// Personajes y objetos redondos: piezas rígidas con su matriz del GTE, contorno negro y poses interpoladas.
#pragma once
#include "video.h"
#include "generado/personajes_malla.h"

enum { EXPR_NEUTRA = 1, EXPR_CONTENTA = 2, EXPR_ASUSTADA = 4, EXPR_ENOJADA = 8 };

typedef struct {
    uint8_t quien;              // MODELO_BETO, MODELO_TEJON o MODELO_MAPACHE
    uint8_t anim, expr;
    uint8_t clave, mezcla;      // clave actual; pasos que faltan de la transición
    int t;                      // tiempo dentro de la clave, en 256avos de paso
    int parpadeo;               // cuenta de pasos
    int aplaste;                // golpe de aplastar o estirar que se va apagando (256 = sin cambio, se suma)
    int16_t desde[NJ][3];       // pose al cambiar de animación
    int16_t desde_dy, desde_sy;
    int16_t ang[NJ][3];         // pose actual
    int16_t dy, sy;
} Figura;

void figura_iniciar(Figura *f, int quien);
void figura_anim(Figura *f, int anim);              // cambia con una transición corta (no reinicia si ya está)
void figura_reiniciar_anim(Figura *f, int anim);
void figura_paso(Figura *f, int ritmo);             // un paso de lógica; ritmo 256 = velocidad normal
int  figura_termino(const Figura *f);               // animación sin bucle ya en su última pose
// (x, y, z) del suelo bajo los pies, y hacia arriba.
void figura_dibujar(const Figura *f, int x, int y, int z, int giro);
// Objeto de una sola junta. «variante» elige entre piezas alternativas (EXPR_*); 0 = ninguna.
void modelo_dibujar(int modelo, int x, int y, int z, int giro, int variante, int escala);
void modelo_rueda(int modelo, int x, int y, int z, int giro, int alabeo);
void sombra_dibujar(int x, int y, int z, int radio);
int  figura_profundidad(int x, int y, int z);       // profundidad en la cámara de un punto del mundo

extern int g_figuras, g_triangulos_figuras, g_mapache_lejos;
extern int g_cosas_lejos, g_cosas_contorno;   // hasta dónde se dibujan los objetos y su contorno
