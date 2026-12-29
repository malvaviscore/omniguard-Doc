// Generado por herramientas/. No editar a mano.
#pragma once
#include <stdint.h>
enum {SFX_PASO,SFX_SELECCION,SFX_ACEPTAR,SFX_ERROR,SFX_ALERTA,SFX_PORTON,SFX_CERRADURA,SFX_ATRAPADO,SFX_OBJETO,SFX_SIRENA,SFX_MOTOR,SFX_FUEGO,INS_COLCHON,INS_BAJO,INS_CAMPANA,INS_SOLISTA,INS_BOMBO,INS_CAJA,INS_PLATO,MUESTRAS_TOTAL};
#define INS_PRIMERO INS_COLCHON
#define INSTRUMENTOS_TOTAL 7
typedef struct { uint32_t desplazamiento; uint16_t paso_spu; } Muestra;
typedef struct { uint16_t adsr1, adsr2; uint32_t paso_por_hz; } Instrumento;
typedef struct { uint16_t paso; uint8_t instrumento, nota, volumen, duracion; } Nota;
typedef struct { const Nota *notas; uint16_t cantidad, pasos, cuadros_x256; uint8_t bucle; } Tema;
enum {TEMA_CONSOLA,TEMA_TENSION,TEMA_PERSECUCION,TEMA_VICTORIA,TEMA_DERROTA,TEMAS_TOTAL};
#define SONIDO_BYTES 76736
extern const uint32_t sonido_datos[];
extern const Muestra muestras[MUESTRAS_TOTAL];
extern const Instrumento instrumentos[INSTRUMENTOS_TOTAL];
extern const Tema temas[TEMAS_TOTAL];
extern const uint32_t paso_nota[128];
