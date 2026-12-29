// Beto: todos sus movimientos. El control es relativo a la cámara.
#pragma once
#include "fisica.h"
#include "personajes.h"

enum { B_QUIETO, B_SIGILO, B_CAMINA, B_CORRE, B_SALTA, B_CAE, B_ATERRIZA, B_CUELGA, B_TREPA, B_EMPUJA, B_CARGA, B_LANZA,
       B_APARATO, B_ESCONDIDO, B_ATRAPADO, B_CELEBRA, B_SENTADO, B_HUNDE, B_ESTADOS };

typedef struct {
    int x, y, z;            // en unidades del mundo, y hacia arriba
    int fx, fy, fz;         // lo mismo en dieciseisavos
    int vx, vy, vz;         // dieciseisavos por paso
    int giro, giro_visto;
    int estado, t;          // t: pasos en el estado actual
    int en_suelo, material;
    int apoyo_movil;
    int suelo_y;            // último suelo pisado (lo sigue la cámara)
    int sombra_y;           // suelo real bajo los pies
    int margen;             // pasos para saltar después de dejar el borde
    int pedido;             // salto pedido antes de caer
    int saltando;           // se puede cortar soltando Equis
    int cima;               // altura máxima de la caída (para saber si cayó de muy alto)
    int borde_x, borde_z, borde_y, borde_dx, borde_dz;
    int cajon;              // el que empuja
    int eje_x, eje_z;       // dirección al cajón
    int cargando;           // lleva un mapache en brazos (lo maneja quien lo entrega)
    int forzado;            // la velocidad horizontal la puso una zona en este paso (patines, imán)
    int sin_dibujo;         // lo dibuja una zona (va en un vehículo)
    Figura fig;
} Beto;

extern Beto beto;
extern int g_beto_x, g_beto_y, g_beto_z, g_beto_estado, g_beto_giro, g_beto_en_suelo, g_beto_cargando, g_beto_salto_max;

// Cambia el personaje que se maneja (p. ej. MODELO_MAPACHE); se llama antes de beto_iniciar. Las animaciones que
// el modelo no tenga caen en las que sí.
void beto_personaje(int modelo, int radio, int alto);
void beto_iniciar(int x, int z, int giro);
void beto_colocar(int x, int y, int z, int giro);
// cam_giro: hacia dónde mira la cámara. Devuelve eventos (EV_*).
int  beto_paso(int cam_giro);
// Acciones con animación propia (lanzar, usar aparato, atrapado, celebra) que pide el nivel.
void beto_accion(int estado);
void beto_dibujar(void);
// Gancho de zona, al empezar cada paso: puede tocar la velocidad (con «forzado») o reemplazar el movimiento
// entero devolviendo los eventos (>= 0). Con -1 sigue el movimiento normal. juego_iniciar lo quita.
extern int (*beto_gancho)(int cam_giro);

enum { EV_SALTO = 1, EV_ATERRIZA = 2, EV_GOLPE = 4, EV_HUNDE = 8, EV_PASO = 16, EV_TREPA = 32, EV_CUELGA = 64, EV_REAPARECE = 128 };
