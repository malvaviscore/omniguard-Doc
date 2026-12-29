// Escena de entrada a la zona Planta (se ve una vez, antes del nivel 7). Escenario: el nivel 7.
// Actores: 0 y 1 mapaches, 2 Don Tejón con antifaz, 3 Beto.
#include "escena.h"
#include "sonido.h"
#include "generado/personajes_malla.h"
#include "generado/sonidos.h"

#define M MODELO_MAPACHE

static const PasoEscena pasos_planta[] = {
    { 0, E_ACTOR, 0, M, EC(5), EC(8), 1024, 0, 0, 0 },
    { 0, E_ACTOR, 1, M, EC(3), EC(7), 1024, 0, 0, 0 },
    { 0, E_ACTOR, 2, MODELO_TEJON_ANTIFAZ, EC(14), EC(6), 3072, 0, 0, 0 },
    { 0, E_POSE, 2, ANIM_ESCONDIDO, EXPR_NEUTRA, 0, 0, 0, 0, 0 },
    { 0, E_CAMARA, 0, EC(8), 700, EC(1), 0, 270, 0, 0 },
    { 0, E_CAMARA, 0, EC(9), 560, EC(2), 0, 240, 100, 0 },
    { 0, E_MONITOR, 0, 0, 0, 0, 0, 0, 0, "CAM 8  Nave de chapa" },
    { 6, E_TEXTO, 0, 0, 0, 0, 0, 0, 90, "La Planta. Piso de chapa: cada paso es un concierto." },
    { 10, E_IR, 0, EC(10), EC(8), ANIM_CAMINAR, 0, 0, 80, 0 },
    { 16, E_IR, 1, EC(8), EC(7), ANIM_CAMINAR, 0, 0, 80, 0 },
    { 24, E_SONIDO, 0, SFX_PASO_LAMINA, 127, 0, 0, 0, 0, 0 },
    { 40, E_SONIDO, 0, SFX_PASO_LAMINA, 127, 0, 0, 0, 0, 0 },
    { 56, E_SONIDO, 0, SFX_PASO_LAMINA, 127, 0, 0, 0, 0, 0 },
    { 72, E_SONIDO, 0, SFX_CHAPA, 120, 0, 0, 0, 0, 0 },
    { 105, E_CAMARA, 0, EC(13), 460, EC(2), 100, 200, 0, 0 },
    { 105, E_CAMARA, 0, EC(14), 420, EC(3), 0, 195, 100, 0 },
    { 110, E_TEXTO, 0, 0, 0, 0, 0, 0, 90, "Don Tejón vino a dormir la siesta. Trajo antifaz." },
    { 150, E_SONIDO, 0, SFX_RONQUIDO, 120, 0, 0, 0, 0, 0 },
    { 205, E_ACTOR, 3, MODELO_BETO, EC(3), EC(3), 1024, 0, 0, 0 },
    { 205, E_CAMARA, 0, EC(7), 500, EC(0), 3900, 220, 0, 0 },
    { 205, E_CAMARA, 0, EC(7), 460, EC(0), 3800, 210, 110, 0 },
    { 205, E_IR, 3, EC(6), EC(4), ANIM_CAMINAR, 0, 0, 45, 0 },
    { 212, E_TEXTO, 0, 0, 0, 0, 0, 0, 110, "No ve nada, Beto. Lo malo: oye todo. Hasta sus rodillas." },
    { 260, E_GIRO, 3, 2048, 0, 0, 0, 0, 0, 0 },
    { 268, E_POSE, 3, ANIM_ATRAPADO, EXPR_ASUSTADA, 0, 0, 0, 0, 0 },
    { 330, E_FIN, 0, 0, 0, 0, 0, 0, 0, 0 },
};

const Escena escena_planta = { 7, 0, TEMA_PLANTA, 3, pasos_planta };
