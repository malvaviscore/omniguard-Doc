// Escena final: la banda y Don Tejón duermen en la patrulla, Beto y Vigi (antena verde) cierran el turno.
// Escenario: el nivel 13. Actores: 0 Don Tejón, 1..3 mapaches, 4 Beto. La patrulla y Vigi son objetos del nivel.
#include "final.h"
#include "sonido.h"
#include "generado/personajes_malla.h"
#include "generado/sonidos.h"

#define M MODELO_MAPACHE

// La patrulla está en la celda (38, 19) mirando al norte; se la ve de costado, desde el oeste. El quinto número de
// E_ACTOR sube al actor sobre el techo.
#define PX EC(38)
#define PZ EC(19)
#define TECHO 240

static const PasoEscena pasos_final[] = {
    { 0, E_ACTOR, 0, MODELO_TEJON, PX, PZ, 3072, TECHO, 0, 0 },
    { 0, E_ACTOR, 1, M, PX - 80, PZ - 190, 2800, TECHO, 0, 0 },
    { 0, E_ACTOR, 2, M, PX - 80, PZ + 190, 3350, TECHO, 0, 0 },
    { 0, E_ACTOR, 3, M, PX - 150, PZ + 10, 3072, TECHO + 30, 0, 0 },
    { 0, E_POSE, 0, ANIM_ESCONDIDO, EXPR_CONTENTA, 0, 0, 0, 0, 0 },
    { 0, E_POSE, 1, ANIM_ESCONDIDO, EXPR_NEUTRA, 0, 0, 0, 0, 0 },
    { 0, E_POSE, 2, ANIM_ESCONDIDO, EXPR_NEUTRA, 0, 0, 0, 0, 0 },
    { 0, E_POSE, 3, ANIM_ESCONDIDO, EXPR_NEUTRA, 0, 0, 0, 0, 0 },
    { 0, E_CAMARA, 0, EC(33), 640, PZ, 1024, 230, 0, 0 },
    { 0, E_CAMARA, 0, EC(34), 560, PZ, 1024, 220, 150, 0 },
    { 6, E_TEXTO, 0, 0, 0, 0, 0, 0, 96, "Don Tejón, dormido en la patrulla. Y abrazando a los intrusos." },
    { 20, E_SONIDO, 0, SFX_RONQUIDO, 127, 0, 0, 0, 0, 0 },
    { 90, E_SONIDO, 0, SFX_RONQUIDO, 110, 0, 0, 0, 0, 0 },
    { 150, E_CAMARA, 0, EC(35), 540, EC(17), 640, 200, 0, 0 },
    { 150, E_CAMARA, 0, EC(36), 500, EC(17), 570, 195, 110, 0 },
    { 152, E_TEXTO, 0, 0, 0, 0, 0, 0, 100, "La banda completa. Sin un rasguño. Con muchas migas." },
    { 180, E_SONIDO, 0, SFX_RISITA, 100, 0, 0, 0, 0, 0 },
    { 270, E_ACTOR, 4, MODELO_BETO, EC(34), EC(15), 1024, 0, 0, 0 },
    { 270, E_IR, 4, EC(36), EC(17), ANIM_CAMINAR, 0, 0, 80, 0 },
    { 270, E_CAMARA, 0, EC(33), 560, EC(16), 800, 205, 0, 0 },
    { 270, E_CAMARA, 0, EC(34), 520, EC(16), 800, 200, 120, 0 },
    { 276, E_TEXTO, 0, 0, 0, 0, 0, 0, 110, "Turno cerrado, Beto. Mi antena está verde. Hacía tiempo." },
    { 360, E_GIRO, 4, 2900, 0, 0, 0, 0, 0, 0 },
    { 370, E_POSE, 4, ANIM_CELEBRAR, EXPR_CONTENTA, 0, 0, 0, 0, 0 },
    { 380, E_SONIDO, 0, SFX_PUNTO, 110, 0, 0, 0, 0, 0 },
    { 396, E_CAMARA, 0, EC(33), 700, PZ, 1024, 260, 150, 0 },
    { 400, E_TEXTO, 0, 0, 0, 0, 0, 0, 110, "Y usted, a descansar. Alguien tiene que despertar a Don Tejón... mañana." },
    { 470, E_SONIDO, 0, SFX_RONQUIDO, 127, 0, 0, 0, 0, 0 },
    { 540, E_FIN, 0, 0, 0, 0, 0, 0, 0, 0 },
};

const Escena escena_final = { 13, 0, TEMA_CREDITOS, BIT_JUEGO_TERMINADO, pasos_final };
