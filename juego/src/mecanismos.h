// Placas, palancas, puertas, molinetes, cintas, casilleros, patrulla, credencial y el resto de lo que hay en un nivel.
// Para sumar uno: su tipo en nivel.h y gen_niveles.py, y su caso en paso() y dibujar().
#pragma once
#include "video.h"
#include "mapache.h"

#define OBJETOS_MAX 96

void mecanismos_iniciar(void);
void mecanismos_reponer(void);
void mecanismos_controles(void);                        // Cuadrado sobre palancas y casilleros
void mecanismos_paso(void);
void mecanismos_dibujar(void);
const char *mecanismos_ayuda(void);                     // qué se puede hacer acá, o NULL
const char *mecanismos_cartel(void);                    // texto del cartel o Vigi cercano, o NULL
void mecanismos_poner(int i, int activo);               // para los tipos de zona que son fuentes
int  mecanismos_en_patrulla(int x, int y, int z);
void mecanismos_guardar_en_patrulla(Mapache *m, int orden);
void mecanismos_mapache_soltado(Mapache *m);            // por si cayó en un cajón abierto
int  mecanismos_remoto(int i);                          // el objeto i se acciona desde la consola
void mecanismos_accionar(int i);
int  mecanismos_activo(int i);
int  mecanismos_forzado(int i);                         // lo accionado desde la consola (para las zonas)
