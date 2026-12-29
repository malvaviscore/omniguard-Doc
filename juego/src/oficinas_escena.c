// Escena de entrada a la zona Oficinas (se ve una vez, antes del nivel 4). Escenario: el nivel 4.
// Actores: 0 y 1 mapaches, 2 Don Tejón, 3 Beto.
#include "escena.h"
#include "sonido.h"
#include "generado/personajes_malla.h"
#include "generado/sonidos.h"

#define M MODELO_MAPACHE

static const PasoEscena pasos_oficinas[] = {
    { 0, E_ACTOR, 0, M, EC(12), EC(14), 1024, 0, 0, 0 },
    { 0, E_ACTOR, 1, M, EC(11), EC(15), 1024, 0, 0, 0 },
    { 0, E_ACTOR, 2, MODELO_TEJON, EC(20), EC(14), 3072, 0, 0, 0 },
    { 0, E_POSE, 2, ANIM_ESCONDIDO, EXPR_NEUTRA, 0, 0, 0, 0, 0 },
    { 0, E_CAMARA, 0, EC(12), 1350, EC(7), 0, 420, 0, 0 },
    { 0, E_CAMARA, 0, EC(13), 1050, EC(9), 0, 370, 120, 0 },
    { 0, E_MONITOR, 0, 0, 0, 0, 0, 0, 0, "CAM 5  Oficinas" },
    { 6, E_TEXTO, 0, 0, 0, 0, 0, 0, 90, "Oficinas, cerradas por hoy. Alguien no leyó el cartel de la puerta." },
    { 20, E_IR, 0, EC(16), EC(14), ANIM_CAMINAR, 0, 0, 90, 0 },
    { 26, E_IR, 1, EC(15), EC(15), ANIM_CAMINAR, 0, 0, 90, 0 },
    { 30, E_SONIDO, 0, SFX_RISA_BANDA, 100, 0, 0, 0, 0, 0 },
    { 110, E_CAMARA, 0, EC(20), 420, EC(10), 0, 200, 0, 0 },
    { 110, E_CAMARA, 0, EC(20), 380, EC(11), 0, 195, 100, 0 },
    { 112, E_MONITOR, 0, 0, 0, 0, 0, 0, 0, "CAM 6  Pasillo" },
    { 112, E_SONIDO, 0, SFX_RONQUIDO, 120, 0, 0, 0, 0, 0 },
    { 116, E_TEXTO, 0, 0, 0, 0, 0, 0, 84, "Don Tejón llegó primero. Para cuidar, dice. Acostado." },
    { 176, E_SONIDO, 0, SFX_RONQUIDO, 100, 0, 0, 0, 0, 0 },
    { 205, E_ACTOR, 3, MODELO_BETO, EC(4), EC(3), 0, 0, 0, 0 },
    { 205, E_CAMARA, 0, EC(9), 480, EC(1), 3700, 210, 0, 0 },
    { 205, E_CAMARA, 0, EC(8), 440, EC(1), 3650, 200, 110, 0 },
    { 205, E_MONITOR, 0, 0, 0, 0, 0, 0, 0, "CAM 7  Recepción" },
    { 205, E_IR, 3, EC(6), EC(5), ANIM_CAMINAR, 0, 0, 40, 0 },
    { 212, E_TEXTO, 0, 0, 0, 0, 0, 0, 100, "Beto: puertas, pesos, disfraces y un ascensor roto. Lo de siempre." },
    { 260, E_GIRO, 3, 2048, 0, 0, 0, 0, 0, 0 },
    { 270, E_POSE, 3, ANIM_CELEBRAR, EXPR_CONTENTA, 0, 0, 0, 0, 0 },
    { 320, E_FIN, 0, 0, 0, 0, 0, 0, 0, 0 },
};

const Escena escena_oficinas = { 4, 0, TEMA_OFICINAS, 2, pasos_oficinas };
