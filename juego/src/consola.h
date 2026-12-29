// Pantallas fuera del nivel: título, consola OmniGuard, instrucciones, pausa, resultado, opciones y créditos.
#pragma once
#include "video.h"
#include "guardado.h"

extern int g_pantalla;
enum { P_TITULO, P_CONSOLA, P_OPCIONES, P_JUEGO, P_PAUSA, P_VITRINA, P_GUARDANDO, P_CAMARA, P_RESULTADO,
       P_INSTRUCCIONES, P_CONTROLES, P_ESCENA, P_CREDITOS };
// Hay un panel sobre el nivel: los letreros del mundo no se escriben, porque quedarían encima.
static inline int hay_panel(void) { return g_pantalla == P_PAUSA || g_pantalla == P_RESULTADO || g_pantalla == P_CONTROLES; }
enum { ACC_NADA, ACC_SI, ACC_VOLVER, ACC_OPCIONES, ACC_GUARDAR, ACC_REINICIAR, ACC_SALIR, ACC_PUNTO, ACC_VITRINA,
       ACC_CONTROLES, ACC_INTRO, ACC_CREDITOS };

extern int g_seleccion;             // número del nivel marcado en la consola
extern int g_pestana;               // zona a la vista, 0..3
extern int g_total_insignias;
extern const char *g_nota;          // aviso breve de la tarjeta (o NULL)
extern int g_nota_t;

void consola_entrar(void);
void consola_sincronizar(void);     // las insignias guardadas pasan al juego
// Anota en el progreso lo conseguido en el nivel recién resuelto.
void consola_anotar_resultado(int num);

int  pantalla_titulo(void);
int  pantalla_consola(void);        // ACC_SI: jugar g_seleccion
void instrucciones_entrar(void);
int  pantalla_instrucciones(void);
int  pantalla_opciones(void);       // ACC_VOLVER al salir, ACC_GUARDAR si cambió algo
void pantalla_pausa_entrar(void);
int  pantalla_pausa(void);
void controles_entrar(void);
int  pantalla_controles(void);
void resultado_entrar(int num);
int  pantalla_resultado(void);      // al resolver: insignias de a una y comentario de Vigi
void creditos_entrar(void);
int  pantalla_creditos(void);
void pantalla_aviso_mando(void);
void pantalla_guardando(const char *texto_central);
void pantalla_nota(void);           // dibuja g_nota si corresponde
void vitrina_entrar(void);
int  pantalla_vitrina(void);        // personajes de cerca (pruebas)
