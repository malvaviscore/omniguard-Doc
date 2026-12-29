// Escena de entrada a la zona Perímetro (se ve una vez, antes del nivel 10). Escenario: el nivel 10.
// Actores: 0 el mapache pescador (en el islote), 1 Don Tejón, 2 Beto.
#include "escena.h"
#include "sonido.h"
#include "generado/personajes_malla.h"
#include "generado/sonidos.h"

#define M MODELO_MAPACHE

static const PasoEscena pasos_perimetro[] = {
    { 0, E_ACTOR, 0, M, EC(18), EC(20), 2048, 0, 0, 0 },
    { 0, E_ACTOR, 1, MODELO_TEJON, EC(14), EC(12), 0, 0, 0, 0 },
    { 0, E_POSE, 0, ANIM_USAR, EXPR_CONTENTA, 0, 0, 0, 0, 0 },
    { 0, E_POSE, 1, ANIM_ESCONDIDO, EXPR_NEUTRA, 0, 0, 0, 0, 0 },
    { 0, E_CAMARA, 0, EC(18), 900, EC(10), 0, 330, 0, 0 },
    { 0, E_CAMARA, 0, EC(18), 560, EC(14), 0, 250, 100, 0 },
    { 0, E_MONITOR, 0, 0, 0, 0, 0, 0, 0, "CAM 9  Canal" },
    { 6, E_TEXTO, 0, 0, 0, 0, 0, 0, 100, "Perímetro. Un mapache pesca en el islote desde temprano." },
    { 70, E_SONIDO, 0, SFX_AGUA, 110, 0, 0, 0, 0, 0 },
    { 112, E_TEXTO, 0, 0, 0, 0, 0, 0, 80, "Pescó una bota. Está muy orgulloso." },
    { 118, E_POSE, 0, ANIM_CELEBRAR, EXPR_CONTENTA, 0, 0, 0, 0, 0 },
    { 122, E_SONIDO, 0, SFX_RISITA, 110, 0, 0, 0, 0, 0 },
    { 195, E_ACTOR, 2, MODELO_BETO, EC(9), EC(12), 1024, 0, 0, 0 },
    { 195, E_CAMARA, 0, EC(12), 520, EC(8), 0, 300, 0, 0 },
    { 195, E_CAMARA, 0, EC(12), 470, EC(9), 0, 300, 110, 0 },
    { 195, E_IR, 2, EC(11), EC(12), ANIM_CAMINAR, 0, 0, 45, 0 },
    { 202, E_TEXTO, 0, 0, 0, 0, 0, 0, 110, "Y Don Tejón cuida la orilla. A su manera. No lo moleste." },
    { 230, E_SONIDO, 0, SFX_RONQUIDO, 120, 0, 0, 0, 0, 0 },
    { 270, E_GIRO, 2, 2048, 0, 0, 0, 0, 0, 0 },
    { 280, E_POSE, 2, ANIM_CELEBRAR, EXPR_CONTENTA, 0, 0, 0, 0, 0 },
    { 330, E_FIN, 0, 0, 0, 0, 0, 0, 0, 0 },
};

const Escena escena_perimetro = { 10, 0, TEMA_PERIMETRO, 4, pasos_perimetro };
