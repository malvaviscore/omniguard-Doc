// Zona final: el nivel 13 (final_tejon.c) y el 14 secreto (final_reves.c, que completa su fila y sus tipos).
#include <stddef.h>
#include "final.h"

static const TipoObjeto tipos[] = {
    { OBJ_TRAMPILLA, 1, -1, 0, NULL, trampilla_reponer, NULL, trampilla_dibujar, NULL, NULL },
    { OBJ_RELOJG, 0, -1, 0, NULL, NULL, NULL, relojg_dibujar, relojg_ayuda, relojg_usar },
    { OBJ_GATERA, 0, MODELO_GATERA, 0, gatera_iniciar, NULL, NULL, NULL, NULL, NULL },
    { OBJ_CAMA, 0, MODELO_CAMA, 0, NULL, NULL, NULL, NULL, NULL, NULL },
    { OBJ_MUNECO, 0, MODELO_MUNECO, 340, NULL, NULL, NULL, NULL, NULL, NULL },
    { OBJ_PILAR, 0, MODELO_PILAR, 0, NULL, NULL, NULL, NULL, NULL, NULL },
    { OBJ_TURBINA, 0, -1, 130, NULL, NULL, NULL, turbina_dibujar, NULL, NULL, turbina_accionar },
    { OBJ_COJINES, 0, MODELO_COJINES, 120, NULL, NULL, NULL, NULL, NULL, NULL },
    { OBJ_FAROL, 0, MODELO_FAROL, 0, NULL, NULL, NULL, NULL, NULL, NULL },
    { OBJ_HUECO, 0, MODELO_HUECO, 0, NULL, NULL, NULL, NULL, hueco_ayuda, NULL },
    { OBJ_SANDWICH, 0, -1, 0, NULL, NULL, NULL, sandwich_dibujar, sandwich_ayuda, NULL },
    { OBJ_MADRIGUERA, 0, MODELO_MADRIGUERA, 0, NULL, NULL, NULL, NULL, NULL, NULL },
    { OBJ_MIRADOR, 0, MODELO_MIRADOR, 60, NULL, NULL, NULL, mirador_dibujar, NULL, NULL },
};

// una fila por nivel (iniciar, paso, dibujar, al_atrapar, remate, escena, ruido)
static const GanchosNivel ganchos[] = {
    { 13, n13_iniciar, n13_paso, n13_dibujar, NULL, n13_remate, NULL },
    { 14, n14_iniciar, n14_paso, n14_dibujar, n14_atrapar, n14_remate, NULL, n14_ruido },
};

const Zona zona_final = { tipos, sizeof(tipos) / sizeof(tipos[0]), NULL, 0, ganchos, sizeof(ganchos) / sizeof(ganchos[0]) };
