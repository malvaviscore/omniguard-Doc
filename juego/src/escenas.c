// Las tablas de las escenas. Cada zona puede sumar la suya aquí sin tocar el reproductor.
#include "escena.h"
#include "sonido.h"
#include <psxgte.h>

// ------------------------------------------------------------------ introducción: la banda entra de noche
// Escenario: el patio de la bodega (nivel 1). Actores: 0..2 mapaches, 3 Don Tejón, 4 Beto.
#define M MODELO_MAPACHE

static const PasoEscena pasos_intro[] = {
    { 0, E_ACTOR, 3, MODELO_TEJON, EC(20), EC(19), 2048, 0, 0, 0 },
    { 0, E_POSE, 3, ANIM_SENTADO, EXPR_NEUTRA, 0, 0, 0, 0, 0 },
    { 0, E_ACTOR, 4, MODELO_BETO, EC(29), EC(6), 2500, 0, 0, 0 },
    { 0, E_CAMARA, 0, EC(21), 1150, EC(12), 0, 310, 0, 0 },
    { 0, E_CAMARA, 0, EC(22), 850, EC(14), 0, 270, 170, 0 },
    { 0, E_MONITOR, 0, 0, 0, 0, 0, 0, 0, "CAM 1  Patio norte" },
    { 6, E_TEXTO, 0, 0, 0, 0, 0, 0, 84, "Parque Industrial Ejemplo, 23:41. Turno tranquilo. Demasiado tranquilo." },
    { 60, E_ACTOR, 0, M, EC(29), EC(22), 3072, 0, 0, 0 },
    { 60, E_ACTOR, 1, M, EC(30), EC(20), 3072, 0, 0, 0 },
    { 60, E_ACTOR, 2, M, EC(29), EC(24), 3072, 0, 0, 0 },
    { 60, E_IR, 0, EC(22), EC(20), ANIM_SIGILO, 0, 0, 110, 0 },
    { 66, E_IR, 1, EC(24), EC(19), ANIM_SIGILO, 0, 0, 114, 0 },
    { 72, E_IR, 2, EC(23), EC(22), ANIM_SIGILO, 0, 0, 114, 0 },
    { 98, E_TEXTO, 0, 0, 0, 0, 0, 0, 82, "Un momento... ¿quién anda ahí?" },
    { 190, E_CAMARA, 0, EC(23), 430, EC(16), 0, 180, 0, 0 },
    { 190, E_CAMARA, 0, EC(23), 400, EC(17), 0, 175, 100, 0 },
    { 190, E_MONITOR, 0, 0, 0, 0, 0, 0, 0, "CAM 2  Acercamiento" },
    { 192, E_GIRO, 0, 2048, 0, 0, 0, 0, 0, 0 },
    { 192, E_GIRO, 1, 2048, 0, 0, 0, 0, 0, 0 },
    { 192, E_GIRO, 2, 2048, 0, 0, 0, 0, 0, 0 },
    { 200, E_POSE, 0, ANIM_CELEBRAR, EXPR_CONTENTA, 0, 0, 0, 0, 0 },
    { 200, E_SONIDO, 0, SFX_RISA_BANDA, 110, 0, 0, 0, 0, 0 },
    { 204, E_TEXTO, 0, 0, 0, 0, 0, 0, 90, "La banda de mapaches. Pequeños, tercos y con un solo tema de conversación: comer." },
    { 206, E_POSE, 1, ANIM_QUIETO, EXPR_CONTENTA, 0, 0, 0, 0, 0 },
    { 298, E_CAMARA, 0, EC(21), 620, EC(14), 0, 200, 0, 0 },
    { 298, E_CAMARA, 0, EC(21), 540, EC(15), 0, 195, 100, 0 },
    { 298, E_MONITOR, 0, 0, 0, 0, 0, 0, 0, "CAM 3  Guardia" },
    { 298, E_IR, 0, EC(21), EC(19), ANIM_SIGILO, 0, 0, 56, 0 },
    { 302, E_IR, 1, EC(22), EC(18), ANIM_SIGILO, 0, 0, 60, 0 },
    { 306, E_IR, 2, EC(19), EC(20), ANIM_SIGILO, 0, 0, 70, 0 },
    { 306, E_SONIDO, 0, SFX_RONQUIDO, 120, 0, 0, 0, 0, 0 },
    { 310, E_TEXTO, 0, 0, 0, 0, 0, 0, 82, "Don Tejón, nuestro guardián, está descansando los ojos. Desde las ocho." },
    { 358, E_SONIDO, 0, SFX_RONQUIDO, 110, 0, 0, 0, 0, 0 },
    { 396, E_POSE, 3, ANIM_ATRAPADO, EXPR_ENOJADA, 0, 0, 0, 0, 0 },
    { 396, E_SONIDO, 0, SFX_GRUNIDO, 127, 0, 0, 0, 0, 0 },
    { 402, E_SONIDO, 0, SFX_CHILLIDO, 100, 0, 0, 0, 0, 0 },
    { 402, E_POSE, 0, ANIM_CORRER, EXPR_ASUSTADA, 0, 0, 0, 0, 0 },
    { 404, E_IR, 0, EC(27), EC(23), ANIM_CORRER, 0, 0, 40, 0 },
    { 404, E_IR, 1, EC(27), EC(15), ANIM_CORRER, 0, 0, 40, 0 },
    { 406, E_IR, 2, EC(17), EC(26), ANIM_CORRER, 0, 0, 40, 0 },
    { 446, E_POSE, 3, ANIM_SENTADO, EXPR_NEUTRA, 0, 0, 0, 0, 0 },
    { 450, E_CAMARA, 0, EC(30), 520, EC(2), 0, 240, 0, 0 },
    { 450, E_MONITOR, 0, 0, 0, 0, 0, 0, 0, "CAM 4  Ronda" },
    { 450, E_GIRO, 4, 2048, 0, 0, 0, 0, 0, 0 },
    { 454, E_TEXTO, 0, 0, 0, 0, 0, 0, 104, "Beto, le toca a usted. Yo vigilo las cámaras y le mando las alertas a la consola." },
    { 480, E_POSE, 4, ANIM_CELEBRAR, EXPR_CONTENTA, 0, 0, 0, 0, 0 },
    { 570, E_FIN, 0, 0, 0, 0, 0, 0, 0, 0 },
};

const Escena escena_intro = { 1, 1, TEMA_TITULO, 0, pasos_intro };
