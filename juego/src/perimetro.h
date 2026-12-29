// Zona Mapas · Perímetro (niveles 10 a 12): lo que comparten sus archivos.
#pragma once
#include <stddef.h>
#include <psxpad.h>
#include "zonas.h"
#include "juego.h"
#include "beto.h"
#include "camara.h"
#include "tejon.h"
#include "mapache.h"
#include "mecanismos.h"
#include "aparatos.h"
#include "mando.h"
#include "sonido.h"
#include "texto.h"
#include "hud.h"
#include "personajes.h"
#include "ruta.h"

#define CEL(c) ((c) * 256 + 128)

// ---- viento (nivel 12). Devuelve cuánto arrastra por paso en ese punto.
void viento_en(int x, int y, int z, int *dx, int *dy, int *dz);
int  viento_rumbo(void);                        // ángulo hacia el que sopla

extern int g_planea;                            // sombrilla abierta (zona_planta.c)

// ---- río: imán, cajones de metal, balsa, grúa y jaula (perimetro_rio.c)
void rio_iniciar_nivel(void);
void rio_paso(void);
void rio_dibujar(void);
void balsa_iniciar(int i, const Objeto *o);
void balsa_reponer(int i, const Objeto *o);
void balsa_dibujar(int i, const Objeto *o);
void cajonm_iniciar(int i, const Objeto *o);
void cajonm_reponer(int i, const Objeto *o);
void grua_iniciar(int i, const Objeto *o);
void grua_accionar(int i, const Objeto *o);
void jaula_iniciar(int i, const Objeto *o);
void jaula_dibujar(int i, const Objeto *o);
void iman_dibujar(void);
void iman_icono(int x, int y);
void iman_usar(void);

// ---- ronda: batería, vehículo, carrito y patines (perimetro_ronda.c)
void ronda_iniciar_nivel(void);
void ronda_paso(void);
void ronda_dibujar(void);
void bateria_iniciar(int i, const Objeto *o);
void bateria_dibujar(int i, const Objeto *o);
const char *bateria_ayuda(int i, const Objeto *o);
int  bateria_usar(int i, const Objeto *o);
void rondin_iniciar(int i, const Objeto *o);
void rondin_reponer(int i, const Objeto *o);
const char *rondin_ayuda(int i, const Objeto *o);
int  rondin_usar(int i, const Objeto *o);
void carrito_iniciar(int i, const Objeto *o);
void patines_usar(void);
void patines_dibujar(void);
void patines_icono(int x, int y);

// ---- aire: viento, mangas y globos (perimetro_aire.c)
void aire_iniciar_nivel(void);
void aire_paso(void);
void aire_dibujar(void);
void aire_reponer(void);
const char *manga_ayuda(int i, const Objeto *o);
int manga_usar(int i, const Objeto *o);
void manga_dibujar(int i, const Objeto *o);
void globocred_iniciar(int i, const Objeto *o);
void globocred_paso(int i, const Objeto *o);
void globocred_dibujar(int i, const Objeto *o);
void globos_usar(void);
void globos_reponer(void);
void globos_icono(int x, int y);

// Texto abajo (o arriba) con su fondo, para ayudas propias.
