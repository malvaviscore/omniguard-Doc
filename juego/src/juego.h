// El nivel en marcha: orquesta terreno, física, personajes, aparatos, mecanismos, cámara y efectos.
#pragma once
#include "video.h"

enum { MOTA_POLVO, MOTA_AGUA, MOTA_CHISPA, MOTA_MIGA };
enum { CAUSA_NADA, CAUSA_ATRAPADO, CAUSA_SANDIA, CAUSA_CARTON, CAUSA_AGUA };

void juego_iniciar(int indice);
void juego_paso(void);
void juego_dibujar(int con_ayudas);
void juego_volver_punto(void);          // pausa: regresa al punto de control y repone cajones y aparatos
void juego_punto(int x, int y, int z, int giro);   // punto de control puesto por una zona (cambio de etapa)

// --- para los personajes y mecanismos ---
void juego_ruido(int x, int y, int z, int radio);
void juego_chillido(int x, int y, int z, int radio);    // no pierde alcance con Don Tejón dormido               // lo oye Don Tejón y asusta mapaches
void juego_nube(int x, int y, int z, int cuantas, int fuerza, int clase);
void juego_aviso(const char *s, int cuadros);                   // texto abajo, unos segundos
void juego_ayuda(const char *s);            // ayuda de la zona para este cuadro; se ve si no hay un aviso
void juego_reaparecer(int causa);                               // Beto al punto de control
void juego_resuelto(void);                                      // ya no queda mapache por entregar
void juego_efecto_en(int sfx, int x, int z, int volumen);       // sonido según la distancia a Beto
// Un nivel puede retocar la cámara con que se dibuja (la de seguimiento no cambia). juego_iniciar lo quita.
extern void (*juego_vista)(Camara *c);
// Dibuja el mundo desde una cámara cualquiera (lo usa también la consola del nivel).
void juego_mundo(const Camara *c, int fx, int fy, int fz);
// Una caja con panel y contorno (cajones, puertas). Coordenadas con y hacia arriba.
void juego_caja(int x0, int y0, int z0, int x1, int y1, int z1, uint32_t marco, uint32_t panel, int tabla);

extern int g_nivel, g_punto, g_punto_x, g_punto_z, g_reapariciones, g_dentro_solido, g_fuera_mapa;
extern int g_atrapado, g_visto, g_causa, g_resuelto, g_credencial, g_tiempo_nivel, g_t_resuelto;
extern int g_remate_sigue;                 // la escena final del nivel sigue: el resultado espera
extern int g_insignias[16];             // bits: 1 resuelto, 2 sin ser visto, 4 credencial
