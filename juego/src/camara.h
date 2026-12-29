// Cámara que sigue por detrás: se puede girar siempre, no atraviesa paredes y no salta con cada salto.
#pragma once
#include "fisica.h"

extern Camara camara;                   // lista para video_camara (y hacia abajo)
extern int g_cam_x, g_cam_y, g_cam_z, g_cam_giro, g_cam_dentro, g_cam_tapado, g_cam_tapado_max, g_cam_dist;

int  camara_mando(void);                // rumbo para leer la palanca (ver camara.c)
void camara_iniciar(int x, int y, int z, int giro);
extern int camara_vehiculo;             // 1: más lejana y baja, y se acomoda detrás de «mira»
// (x, y, z) pies de Beto; suelo_y: último suelo pisado; mira: hacia dónde va; andando: 1 si se mueve.
void camara_paso(int x, int y, int z, int suelo_y, int mira, int andando, int quieto);
