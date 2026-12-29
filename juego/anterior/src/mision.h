// Contrato común de las misiones. Para agregar una: un archivo mision_*.c y una línea en la tabla de main.c.
#pragma once
#include "video.h"
#include "guardado.h"

enum { MIS_SIGUE, MIS_GANADA, MIS_PERDIDA };
enum { MOD_VIDEO, MOD_ACCESO, MOD_ALARMAS, MOD_MAPAS };

typedef struct { int x, y, w, h; } Rect;

typedef struct {
    int puntaje;
    int tiempo;             // segundos empleados
    int calificacion;       // 0 nada, 1 C .. 4 S
    const char *detalle[3]; // líneas del resultado
    int n_detalle;
    const char *comentario; // lo que dice Vigi
} Resultado;

typedef struct {
    const char *id, *modulo;
    int icono;              // MOD_*
    int prioridad;
    const char *titulo, *lugar;
    const char *const *lineas_vigi;   // cómo presenta la alerta en la consola
    int n_lineas;
    const char *objetivo;
    const char *tiempo[2];  // lo que hay para lograrlo, normal y nocturno
    const char *const *controles;     // pares: botón, acción
    int n_controles;
    // Si iniciar es NULL la misión figura "En preparación".
    void (*iniciar)(int dificultad);
    int  (*actualizar)(void);
    void (*dibujar)(void);
    void (*vista_previa)(const Rect *r, int t);
    void (*terminar)(Resultado *res);
} Mision;

// Memoria de trabajo de la misión en curso: se reparte con un solo puntero y se vacía al empezar otra.
#define ARENA_BYTES (48 * 1024)
extern uint32_t g_arena[ARENA_BYTES / 4];

extern const Mision mision_intruso, mision_acceso, mision_humo, mision_perimetro;
